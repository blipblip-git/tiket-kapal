// app/api/publik/tagihan/route.ts
// Membuat TAGIHAN NYATA (Midtrans Core API) untuk pesanan online yang masih
// pending. Dipanggil halaman /pembayaran saat gateway aktif — menggantikan
// jalur simulasi "Saya Sudah Bayar" (/api/publik/bayar).
//
// Aturan main:
// 1. Nominal dihitung SERVER dari database: dasar = (jadwal.harga + biaya admin
//    penyewa) x jumlah penumpang dewasa. Browser tidak pernah mengirim harga.
// 2. Kepemilikan dibuktikan KODE TIKET tiap pesanan (lib/publikKode.ts).
// 3. Satu tagihan = satu jadwal (satu kapal) supaya wadah closing tidak campur.
// 4. IDEMPOTEN: kalau pesanan sudah punya tagihan pending, tagihan itu yang
//    dikembalikan — tidak menagih dua kali ke Midtrans. Beda kanal -> 409
//    (pembeli harus menyelesaikan / menunggu kedaluwarsa dulu, supaya tidak ada
//    dua tagihan hidup untuk tiket yang sama).
// 5. ENABLE_PUBLIC_CHECKOUT=false (bawaan) -> hanya tester internal yang
//    membawa header `x-checkout-preview` = CHECKOUT_PREVIEW_KEY.
//
// Pemakaian: POST { ids: [uuid...], kode: { [id]: kode_tiket }, metode: 'bni_va' }
//
// Pembagian dana (tagihan_split) dihitung di sini karena hanya route ini yang
// tahu harga jadwal + fee platform: pemilik dapat harga tiket murni, platform
// dapat biaya admin penyewa (lib/payment/biayaAdmin.ts).

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { ambilPetaKode, kodeTiketCocok } from '@/lib/publikKode'
import { ambilKanalMidtrans, kanalBolehDipakai } from '@/lib/payment/kanal'
import { bolehBuatTagihan, gatewaySiap, modeSandbox, peringatanEnv } from '@/lib/payment/gerbang'
import { biayaAdminPenyewa } from '@/lib/payment/biayaAdmin'
import { catatPembayaran } from '@/lib/payment/layanan'
import { infoTagihanPublik, type InfoTagihanPublik } from '@/lib/payment/infoPublik'
import type { PenerimaDana } from '@/lib/payment/types'

const BATAS = 30
const JENDELA = 10 * 60 * 1000

const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type BarisPesanan = {
  id: string
  status?: string | null
  waktu_expired?: string | null
  jadwal_id?: string | null
  kursi_id?: string | null
  is_balita?: boolean | null
  is_anak?: boolean | null
  kanal?: string | null
  kode_tiket?: string | null
  tagihan_id?: string | null
  nama_penumpang?: string | null
  nomor_hp?: string | null
}

type BarisJadwal = {
  harga?: number | string | null
  operator_id?: string | null
  kapal_id?: string | null
  rute_asal?: string | null
  rute_tujuan?: string | null
  tanggal?: string | null
  jam_berangkat?: string | null
}

function ambilIds(body: any): string[] {
  const ids = Array.isArray(body?.ids) ? body.ids : []
  return [...new Set(ids.map((x: any) => String(x)).filter((x: string) => POLA_UUID.test(x)))] as string[]
}

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-tagihan')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' },
      { status: 429 }
    )
  }

  for (const pesan of peringatanEnv()) console.warn('publik/tagihan:', pesan)

  // Saklar uang nyata (lib/payment/gerbang.ts). DEMO_MODE=true -> selalu 503,
  // jadi demo.lintasair.com tidak mungkin memanggil Midtrans.
  if (!gatewaySiap()) {
    return NextResponse.json(
      {
        error: 'Pembayaran online lewat gateway belum aktif di server ini.',
        mode: 'simulasi',
      },
      { status: 503 }
    )
  }

  const kunciPratinjau = request.headers.get('x-checkout-preview')
  if (!bolehBuatTagihan(kunciPratinjau)) {
    return NextResponse.json(
      {
        error:
          'Pembayaran online masih uji coba. Kunci uji coba belum diisi atau tidak cocok.',
        perluPratinjau: true,
      },
      { status: 403 }
    )
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const ids = ambilIds(body)
  if (ids.length === 0 || ids.length > 20) {
    return NextResponse.json({ error: 'Daftar pesanan tidak valid.' }, { status: 400 })
  }

  const kanal = ambilKanalMidtrans(typeof body?.metode === 'string' ? body.metode : '')
  if (!kanal) {
    return NextResponse.json({ error: 'Metode pembayaran tidak dikenal.' }, { status: 400 })
  }
  // Mode sandbox membuka kanal uji coba (QRIS) — KANAL_UJI_SANDBOX di
  // lib/payment/kanal.ts. Di production aturan lama tetap: hanya `active`.
  if (!kanalBolehDipakai(kanal.kode, modeSandbox())) {
    return NextResponse.json(
      {
        error: `${kanal.nama} belum aktif di Midtrans (${kanal.catatan || 'segera hadir'}). Pilih kanal lain.`,
      },
      { status: 400 }
    )
  }

  // Bukti pemilik tiket: kode tiket wajib cocok dengan yang tersimpan.
  const petaKode = ambilPetaKode(body)

  const { data: rows, error: errRows } = await admin
    .from('pesanan')
    .select(
      'id, status, waktu_expired, jadwal_id, kursi_id, is_balita, is_anak, kanal, kode_tiket, tagihan_id, nama_penumpang, nomor_hp'
    )
    .in('id', ids)

  if (errRows) {
    return NextResponse.json({ error: 'Gagal membaca pesanan: ' + errRows.message }, { status: 500 })
  }
  if (!rows || rows.length !== ids.length) {
    return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
  }

  const daftar = rows as unknown as BarisPesanan[]
  if (!kodeTiketCocok(daftar, petaKode)) {
    return NextResponse.json(
      { error: 'Kode tiket tidak cocok. Muat ulang halaman lalu coba lagi.' },
      { status: 403 }
    )
  }
  if (daftar.some((r) => String(r.status || '') === 'refund')) {
    return NextResponse.json({ error: 'Pesanan ini sudah direfund.' }, { status: 400 })
  }
  if (daftar.some((r) => String(r.status || '') === 'paid')) {
    return NextResponse.json(
      { error: 'Pesanan ini sudah dibayar. Muat ulang halaman untuk melihat e-tiket.' },
      { status: 400 }
    )
  }
  if (daftar.some((r) => String(r.status || '') !== 'pending')) {
    return NextResponse.json(
      { error: 'Pesanan sudah tidak aktif (dibatalkan / kedaluwarsa). Silakan pesan tiket lagi.' },
      { status: 400 }
    )
  }

  const jadwalIds = [...new Set(daftar.map((r) => String(r.jadwal_id || '')).filter(Boolean))]
  if (jadwalIds.length !== 1) {
    // Satu tagihan online hanya mencakup satu keberangkatan (satu kapal).
    return NextResponse.json(
      { error: 'Pesanan berasal dari jadwal berbeda. Selesaikan per keberangkatan.' },
      { status: 400 }
    )
  }

  const waktuExpiredMs = daftar
    .map((r) => (r.waktu_expired ? new Date(r.waktu_expired).getTime() : NaN))
    .filter((n) => Number.isFinite(n))
  const sisaMenit =
    waktuExpiredMs.length > 0 ? Math.floor((Math.min(...waktuExpiredMs) - Date.now()) / 60000) : 15
  if (waktuExpiredMs.length > 0 && sisaMenit < 3) {
    return NextResponse.json(
      { error: 'Waktu pembayaran hampir habis. Silakan pesan tiket lagi.' },
      { status: 400 }
    )
  }

  // IDEMPOTEN: jangan menagih dua kali kalau pesanan sudah punya tagihan hidup.
  const tagihanLamaIds = [...new Set(daftar.map((r) => String(r.tagihan_id || '')).filter(Boolean))]
  if (tagihanLamaIds.length === 1) {
    const { data: lama } = await admin
      .from('tagihan')
      .select('*')
      .eq('id', tagihanLamaIds[0])
      .maybeSingle()

    if (lama && String(lama.status || '') === 'pending') {
      const infoLama = infoTagihanPublik(lama)
      if (String(lama.metode_kode || '') === kanal.kode) {
        catatPermintaan(kunci, JENDELA)
        return NextResponse.json(
          { success: true, tagihan: infoLama },
          { headers: { 'Cache-Control': 'no-store' } }
        )
      }
      return NextResponse.json(
        {
          error: `Masih ada tagihan ${infoLama?.nama_kanal || 'kanal lain'} yang belum dibayar untuk pesanan ini. Selesaikan dulu atau tunggu kedaluwarsa.`,
          tagihan: infoLama,
        },
        { status: 409 }
      )
    }
  }

  const { data: jadwal, error: errJadwal } = await admin
    .from('jadwal')
    .select('harga, operator_id, kapal_id, rute_asal, rute_tujuan, tanggal, jam_berangkat')
    .eq('id', jadwalIds[0])
    .maybeSingle()

  if (errJadwal) {
    return NextResponse.json({ error: 'Gagal membaca jadwal: ' + errJadwal.message }, { status: 500 })
  }
  if (!jadwal) {
    return NextResponse.json({ error: 'Jadwal keberangkatan tidak ditemukan.' }, { status: 404 })
  }

  const barisJadwal = jadwal as unknown as BarisJadwal
  const hargaTiket = Math.max(0, Math.round(Number(barisJadwal.harga || 0)))
  const dewasa = daftar.filter((r) => !r.is_balita)

  if (hargaTiket <= 0) {
    return NextResponse.json(
      { error: 'Harga tiket jadwal ini belum diatur. Hubungi petugas.' },
      { status: 400 }
    )
  }
  if (dewasa.length === 0) {
    return NextResponse.json(
      { error: 'Pesanan hanya berisi balita (gratis), tidak perlu dibayar.' },
      { status: 400 }
    )
  }

  // Wadah transaksi: operator_id WAJIB sama dengan pemilik kapal, kalau tidak
  // trigger `cek_tagihan_kapal` (supabase/wadah-kapal.sql) menolak tagihan.
  const kapalId = barisJadwal.kapal_id ? String(barisJadwal.kapal_id) : null
  let kodeKapal: string | null = null
  let namaKapal: string | null = null
  let operatorId: string | null = barisJadwal.operator_id ? String(barisJadwal.operator_id) : null

  if (kapalId) {
    const { data: kapal } = await admin
      .from('kapal')
      .select('kode, nama, operator_id')
      .eq('id', kapalId)
      .maybeSingle()
    const barisKapal = kapal as
      | { kode?: string | null; nama?: string | null; operator_id?: string | null }
      | null
    if (barisKapal) {
      if (barisKapal.operator_id) operatorId = String(barisKapal.operator_id)
      kodeKapal = barisKapal.kode ? String(barisKapal.kode) : null
      namaKapal = barisKapal.nama ? String(barisKapal.nama) : null
    }
  }

  let namaPt: string | null = null
  if (operatorId) {
    const { data: prof } = await admin
      .from('profiles')
      .select('nama_perusahaan, nama')
      .eq('id', operatorId)
      .maybeSingle()
    const barisProf = prof as { nama_perusahaan?: string | null; nama?: string | null } | null
    namaPt = barisProf?.nama_perusahaan?.trim() || barisProf?.nama?.trim() || null
  }

  // Dasar = hak pemilik + fee platform (biaya layanan baru ditambahkan
  // catatPembayaran lewat rincianTagihan). Sama persis dengan /api/publik/metode.
  const adminFee = await biayaAdminPenyewa(admin, operatorId)
  const jumlahDewasa = dewasa.length
  const hakPemilik = hargaTiket * jumlahDewasa
  const feePlatform = Math.max(0, Math.round(adminFee.biaya)) * jumlahDewasa
  const dasar = hakPemilik + feePlatform

  // Pembagian dana WAJIB berjumlah = dasar (catatPembayaran menolak kalau beda).
  const penerima: PenerimaDana[] = []
  if (hakPemilik > 0) {
    penerima.push({ tipe: 'pemilik', id: operatorId, nama: namaPt, nominal: hakPemilik })
  }
  if (feePlatform > 0) {
    penerima.push({ tipe: 'platform', id: null, nama: 'Lintasair', nominal: feePlatform })
  }

  const rute = [barisJadwal.rute_asal, barisJadwal.rute_tujuan].filter(Boolean).join(' - ')
  const deskripsi = ['Tiket', namaKapal || 'kapal', rute, barisJadwal.tanggal || '']
    .filter(Boolean)
    .join(' ')
    .trim()

  const pembeli = dewasa[0]
  const metadata: Record<string, unknown> = {
    pesanan_ids: daftar.map((r) => r.id),
    jumlah_tiket: jumlahDewasa,
    nama_pembeli: pembeli?.nama_penumpang || null,
    nomor_hp: daftar.find((r) => r.nomor_hp)?.nomor_hp || null,
    jadwal_id: jadwalIds[0],
  }

  // Tagihan tidak boleh hidup lebih lama dari kunci kursi pembeli.
  const expiredMenit = Math.max(5, Math.min(60, sisaMenit || 15))

  let hasil
  try {
    hasil = await catatPembayaran(admin, {
      // Provider ditunjuk eksplisit: jangan bergantung pada env PAYMENT_PROVIDER.
      providerKode: 'midtrans',
      operatorId,
      metodeKode: kanal.kode,
      pesananIds: daftar.map((r) => r.id),
      kapalId,
      jadwalId: jadwalIds[0],
      kodeKapal,
      namaKapal,
      namaPt,
      dasar,
      penerima,
      deskripsi,
      expiredMenit,
      metadata,
    })
  } catch (err: any) {
    console.error('publik/tagihan: gagal membuat tagihan:', err?.message || err)
    return NextResponse.json(
      { error: 'Gagal membuat tagihan: ' + (err?.message || 'gateway menolak permintaan.') },
      { status: 502 }
    )
  }

  // Baca ulang baris tagihan supaya jawaban sama bentuknya dengan /api/publik/status.
  const { data: baris } = await admin.from('tagihan').select('*').eq('id', hasil.id).maybeSingle()

  const info: InfoTagihanPublik | null =
    infoTagihanPublik(baris) ||
    infoTagihanPublik({
      id: hasil.id,
      kode_bayar: hasil.kodeBayar,
      status: 'pending',
      pg_provider: 'midtrans',
      is_test: hasil.tagihan.isTest,
      metode_kode: kanal.kode,
      pg_channel: hasil.tagihan.kanal || kanal.kode,
      payment_type: hasil.tagihan.paymentType || null,
      va_bank: hasil.tagihan.vaBank || null,
      va_nomor: hasil.tagihan.vaNomor || null,
      bill_key: hasil.tagihan.billKey || null,
      biller_code: hasil.tagihan.billerCode || null,
      qr_string: hasil.tagihan.qrString || null,
      qr_url: hasil.tagihan.qrUrl || null,
      deeplink_url: hasil.tagihan.deeplinkUrl || null,
      instruksi: hasil.instruksi,
      dasar,
      biaya_layanan: hasil.biayaLayanan,
      total_tagih: hasil.total,
      expired_at: new Date(Date.now() + expiredMenit * 60 * 1000).toISOString(),
    })

  catatPermintaan(kunci, JENDELA)
  return NextResponse.json(
    { success: true, tagihan: info },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
