// app/api/publik/metode/route.ts
// Daftar metode pembayaran + BIAYA LAYANAN untuk satu transaksi online.
//
// Dipakai halaman /pembayaran SEBELUM pembeli memilih metode: pembeli melihat
// total tiap kanal (QRIS, VA, retail, e-wallet, transfer manual) lalu memilih
// yang paling murah. Nominal dasar dihitung dari database, bukan dikirim
// browser, supaya tidak bisa diakali:
//   dasar = (harga jadwal + biaya admin penyewa) x jumlah dewasa
// Biaya admin per penyewa diatur Superadmin (lib/payment/biayaAdmin.ts).

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { ambilMetodeAktif, ambilTarifMetode } from '@/lib/payment/layanan'
import { biayaAdminPenyewa } from '@/lib/payment/biayaAdmin'
import { kodeTermurah, ringkasMetodePublik, rincianTagihan } from '@/lib/payment/tarif'
import { catatanKanal, daftarKanalMidtrans, statusKanalEfektif } from '@/lib/payment/kanal'
import { checkoutPublikTerbuka, gatewaySiap, modeSandbox } from '@/lib/payment/gerbang'
import type { SupabaseClient } from '@supabase/supabase-js'

const BATAS = 120
const JENDELA = 10 * 60 * 1000

/** Satu baris kanal gateway untuk layar pembayaran (tanpa rahasia apa pun). */
type KanalPublik = {
  kode: string
  nama: string
  tipe: string
  /** 'active' = bisa dipilih sekarang, 'coming_soon' = tampil tapi mati. */
  status: 'active' | 'coming_soon'
  urutan: number
  /** Bentuk jawaban Midtrans (va / permata / echannel / qr / deeplink). */
  bentuk: string
  biayaLayanan: number
  total: number
  manual: boolean
  catatan: string | null
}

/**
 * Semua kanal Midtrans (aktif + segera hadir) beserta biaya layanannya.
 * Tarif diambil dari `metode_bayar` per kode kanal (mis. 'bni_va'), bukan dari
 * baris kategori lama, supaya harga di layar = harga yang ditagihkan
 * catatPembayaran saat tagihan dibuat.
 */
async function daftarKanal(
  admin: SupabaseClient,
  dasar: number,
  sandbox: boolean
): Promise<KanalPublik[]> {
  const semua = daftarKanalMidtrans()
  const tarif = await Promise.all(semua.map((k) => ambilTarifMetode(admin, k.kode)))
  return semua.map((k, i) => {
    const rincian = rincianTagihan(dasar, tarif[i])
    return {
      kode: k.kode,
      nama: k.nama,
      tipe: k.tipe,
      // Mode sandbox membuka kanal uji coba (QRIS) walau di production masih
      // `coming_soon` — lihat KANAL_UJI_SANDBOX di lib/payment/kanal.ts.
      status: statusKanalEfektif(k, sandbox),
      urutan: k.urutan,
      bentuk: k.midtrans.bentuk,
      biayaLayanan: rincian.biayaLayanan,
      total: rincian.total,
      manual: false,
      catatan: catatanKanal(k, sandbox),
    }
  })
}

function ambilIds(param: string | null): string[] {
  const ids = String(param || '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^[0-9a-f-]{36}$/i.test(x))
  return [...new Set(ids)].slice(0, 20)
}

export async function GET(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-metode')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' }, { status: 429 })
  }

  const ids = ambilIds(new URL(request.url).searchParams.get('pesanan'))
  if (ids.length === 0) {
    return NextResponse.json({ error: 'Daftar pesanan tidak valid.' }, { status: 400 })
  }

  const { data: rows, error: errRows } = await admin
    .from('pesanan')
    .select('id, jadwal_id, is_balita, status')
    .in('id', ids)

  if (errRows) {
    return NextResponse.json({ error: 'Gagal membaca pesanan: ' + errRows.message }, { status: 500 })
  }
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
  }

  type BarisPesanan = { jadwal_id?: string | null; is_balita?: boolean | null }
  const daftar = rows as BarisPesanan[]
  const jadwalIds = [...new Set(daftar.map((r) => String(r.jadwal_id || '')))]
  if (jadwalIds.length > 1) {
    // Satu tagihan online hanya mencakup satu keberangkatan.
    return NextResponse.json({ error: 'Pesanan berasal dari jadwal berbeda.' }, { status: 400 })
  }

  const { data: jadwal } = await admin
    .from('jadwal')
    .select('harga, operator_id')
    .eq('id', jadwalIds[0])
    .maybeSingle()

  const barisJadwal = (jadwal || null) as {
    harga?: number | string | null
    operator_id?: string | null
  } | null

  const harga = Math.max(0, Math.round(Number(barisJadwal?.harga || 0)))
  const dewasa = daftar.filter((r) => !r.is_balita).length

  // Biaya admin penyewa ditentukan pemilik jadwal (jadwal.operator_id), bukan
  // penjual, supaya harga online tetap milik pemilik kapal yang benar.
  const adminFee = await biayaAdminPenyewa(admin, barisJadwal?.operator_id || null)
  const dasar = (harga + adminFee.biaya) * dewasa

  const tarif = await ambilMetodeAktif(admin)
  // Versi publik: tanpa `settlementHari` (waktu pencairan dana bukan informasi
  // pembeli, lihat lib/payment/tarif.ts).
  const metode = ringkasMetodePublik(dasar, tarif)

  // GERBANG NYATA. gatewaySiap() = provider + server key + bukan DEMO.
  // - mode 'gateway'  -> halaman memakai `kanal` (Midtrans) dan membuat tagihan
  //                      nyata lewat POST /api/publik/tagihan.
  // - mode 'simulasi' -> perilaku lama: pilih metode lalu "Saya Sudah Bayar".
  // perluPratinjau = checkout publik masih dikunci (ENABLE_PUBLIC_CHECKOUT dan
  // ENABLE_SANDBOX_CHECKOUT bukan 'true'); tester harus memasukkan
  // CHECKOUT_PREVIEW_KEY di halaman. Di mode sandbox dengan
  // ENABLE_SANDBOX_CHECKOUT=true nilainya false: pembeli umum boleh mencoba
  // alur VA/QRIS sandbox tanpa kunci.
  const gateway = gatewaySiap()
  const sandbox = modeSandbox()
  const kanal = gateway ? await daftarKanal(admin, dasar, sandbox) : []
  const kanalBisa = kanal.filter((k) => k.status === 'active')

  catatPermintaan(kunci, JENDELA)

  // CACHE 60 DETIK: daftar metode bayar + biaya admin jarang berubah dalam satu
  // menit, sedangkan halaman Cari Tiket bisa dibuka ratusan kali. Header ini
  // membuat CDN Vercel menjawab tanpa menyentuh database; endpoint TULIS
  // (pesan/bayar/batal) tetap tanpa cache.
  return NextResponse.json(
    {
      dasar,
      harga,
      /** Biaya admin online per tiket dewasa (0 = gratis / saklar mati). */
      biayaAdmin: adminFee.biaya,
      biayaAdminTotal: adminFee.biaya * dewasa,
      sumberBiayaAdmin: adminFee.sumber,
      jumlahDewasa: dewasa,
      jumlahTiket: daftar.length,
      /** 'gateway' = bayar nyata lewat Midtrans; 'simulasi' = mode lama. */
      mode: gateway ? 'gateway' : 'simulasi',
      gatewaySiap: gateway,
      /** true = pembeli butuh kunci pratinjau untuk membuat tagihan nyata. */
      perluPratinjau: gateway && !checkoutPublikTerbuka(),
      /** true = gateway masih SANDBOX (uji coba, uang tidak ditarik). */
      sandbox,
      termurah: gateway ? kodeTermurah(kanalBisa) : kodeTermurah(metode),
      kanal,
      metode,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
  )
}
