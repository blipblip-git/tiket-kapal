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
import { ambilMetodeAktif } from '@/lib/payment/layanan'
import { biayaAdminPenyewa } from '@/lib/payment/biayaAdmin'
import { kodeTermurah, ringkasMetodePublik } from '@/lib/payment/tarif'

const BATAS = 120
const JENDELA = 10 * 60 * 1000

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
      termurah: kodeTermurah(metode),
      metode,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
  )
}
