// app/api/publik/cek-tiket/route.ts
// Cek tiket pembeli online TANPA login (halaman /cek-tiket).
//
// Kenapa lewat server, bukan RPC langsung dari browser:
//   - Versi lama bergantung pada fungsi database `publik_tiket_hp`. Kalau fungsi
//     itu belum/tidak terpasang di satu project, browser jatuh ke SELECT tabel
//     `pesanan` yang ditolak RLS → hasilnya array kosong TANPA error, sehingga
//     pembeli melihat "tidak ada tiket aktif" padahal tiketnya ada.
//   - Di sini service role membaca database, jadi hasilnya sama di REAL, DEMO,
//     dan lokal, tidak bergantung pada fungsi SQL maupun kunci anon yang bisa
//     diganti kapan saja.
//
// Pengaman: hanya HP + 4 digit terakhir NIK dewasa pemesan yang cocok dibuka
// (sama seperti janji di halaman), ditambah penjaga asal permintaan dan
// pembatas percobaan.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'

// Region fungsi diatur di vercel.json -> "regions": ["sin1"] (Singapura, satu
// region dengan database) supaya query berurutan di bawah tidak menunggu
// lintas benua.

const BATAS = 40
const JENDELA = 10 * 60 * 1000
/**
 * Masa bayar online (sama dengan `waktu_expired` yang ditulis /api/publik/pesan:
 * 15 menit). Dulu 10 menit → pembeli yang menutup halaman lalu membuka lagi
 * pada menit ke-11..15 tidak menemukan tiketnya ("Tidak ada tiket aktif"), dan
 * tombol "Lanjutkan Pembayaran" hilang padahal kursinya masih dikunci.
 */
const MENIT_BAYAR = 15

const KOLOM =
  'id, nama_penumpang, jenis_kelamin, nik, kode_tiket, status, waktu_pesan, waktu_expired, grup_transaksi_id, jadwal_id, is_balita, is_anak, induk_id'

type BarisPesanan = {
  id: string
  nama_penumpang: string | null
  jenis_kelamin: string | null
  nik: string | null
  kode_tiket: string | null
  status: string | null
  waktu_pesan: string | null
  waktu_expired: string | null
  grup_transaksi_id: string | null
  jadwal_id: string | null
  is_balita: boolean | null
  is_anak: boolean | null
  induk_id: string | null
  rute_asal?: string | null
  rute_tujuan?: string | null
  tanggal?: string | null
  jam_berangkat?: string | null
}

/** Buang semua karakter selain angka. */
function angka(nilai: unknown): string {
  return String(nilai ?? '').replace(/\D/g, '')
}

/** Kunci grup transaksi: baris lama bisa tanpa grup_transaksi_id. */
function kunciGrup(baris: BarisPesanan): string {
  return String(baris.grup_transaksi_id || baris.id)
}

/** Dewasa = bukan bayi dan bukan anak (> 3 th): pemilik NIK pemesan. */
function dewasa(baris: BarisPesanan): boolean {
  return !baris.is_balita && !baris.is_anak
}

/**
 * Tiket `pending` masih boleh dibuka/dibayar: pakai `waktu_expired` (batas
 * resmi dari /api/publik/pesan), kalau kolom itu kosong pakai `waktu_pesan`
 * + MENIT_BAYAR. Tiket yang masa bayarnya sudah lewat tidak ditampilkan
 * karena kursinya sudah dilepas sistem.
 */
function masihAktif(baris: BarisPesanan, sekarang: number): boolean {
  if (baris.status === 'paid') return true
  if (baris.status !== 'pending') return false
  const expired = Date.parse(String(baris.waktu_expired || ''))
  if (Number.isFinite(expired)) return expired > sekarang
  const waktu = Date.parse(String(baris.waktu_pesan || ''))
  return Number.isFinite(waktu) && waktu > sekarang - MENIT_BAYAR * 60 * 1000
}

/**
 * NIK tersamar (`8928XXXX8793XXXX`) atau paspor tersamar (`A1****67`) tidak
 * cocok kalau ekornya bukan 4 karakter huruf/angka. Ekor paspor bisa berisi
 * huruf (mis. A1234B67), jadi pemeriksanya alfanumerik, bukan angka saja.
 */
function nikCocokDariKolom(nik: string | null, nik4: string): boolean {
  const ekor = String(nik || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-4)
  return /^[A-Z0-9]{4}$/.test(ekor) && ekor === nik4
}

/** 4 karakter terakhir nomor identitas: huruf besar + angka saja. */
function alnum(nilai: unknown): string {
  return String(nilai ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export async function GET(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-cek-tiket')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.' },
      { status: 429 }
    )
  }

  const url = new URL(request.url)
  const hpMentah = angka(url.searchParams.get('hp'))
  // 4 karakter terakhir identitas pemesan: NIK (angka semua) atau 4 karakter
  // terakhir nomor paspor (bisa huruf + angka).
  const nik4 = alnum(url.searchParams.get('nik4')).slice(-4)

  if (!hpMentah) {
    return NextResponse.json({ error: 'Nomor HP wajib diisi.' }, { status: 400 })
  }
  if (nik4.length !== 4) {
    return NextResponse.json(
      { error: 'Masukkan 4 karakter terakhir NIK (KTP) atau nomor paspor pemesan.' },
      { status: 400 }
    )
  }

  // Nomor HP bisa tersimpan sebagai 0812..., 62812..., +62 812-..., atau 812...
  const kanonik = hpMentah.startsWith('62')
    ? '0' + hpMentah.slice(2)
    : hpMentah.startsWith('8')
      ? '0' + hpMentah
      : hpMentah
  const hp62 = '62' + kanonik.slice(1)
  // Ekor 10 digit dari bentuk 0... (bukan dari input mentah) supaya cocok untuk
  // nomor tersimpan "+62 812-5556-8073", "62812...", maupun "0812...".
  const ekor = kanonik.slice(-10)

  const filterHp = [
    'nomor_hp.eq.' + JSON.stringify(kanonik),
    'nomor_hp.eq.' + JSON.stringify(hp62),
    'nomor_hp.ilike.%' + ekor
  ].join(',')

  const sekarang = Date.now()

  // 1. Semua baris dengan nomor HP tersebut (dewasa, bayi, anak).
  const { data: kandidat, error: errKandidat } = await admin
    .from('pesanan')
    .select(KOLOM)
    .or(filterHp)
    .order('waktu_pesan', { ascending: false })
    .limit(80)

  if (errKandidat) {
    console.error('API cek-tiket gagal membaca pesanan:', errKandidat.message)
    return NextResponse.json({ error: 'Gagal membaca data tiket.' }, { status: 500 })
  }

  const aktif = ((kandidat || []) as unknown as BarisPesanan[]).filter((b) => masihAktif(b, sekarang))

  if (aktif.length === 0) {
    catatPermintaan(kunci, JENDELA)
    return NextResponse.json({ data: [] }, { headers: { 'Cache-Control': 'no-store' } })
  }

  // 2. Lengkapi satu grup transaksi: bayi/anak boleh tanpa nomor HP sendiri.
  const grupIds = [...new Set(aktif.map((b) => b.grup_transaksi_id).filter(Boolean))] as string[]
  const peta = new Map<string, BarisPesanan>(aktif.map((b) => [b.id, b]))

  if (grupIds.length > 0) {
    const { data: lainGrup } = await admin
      .from('pesanan')
      .select(KOLOM)
      .in('grup_transaksi_id', grupIds)

    for (const b of (lainGrup || []) as unknown as BarisPesanan[]) {
      if (masihAktif(b, sekarang)) peta.set(b.id, b)
    }
  }

  const semua = [...peta.values()]

  // 3. Verifikasi NIK pemesan (baris dewasa) pada tiap grup transaksi.
  const idDewasa = semua.filter(dewasa).map((b) => b.id)
  const nikUtuh = new Map<string, string>()

  if (idDewasa.length > 0) {
    const { data: barisNik } = await admin
      .from('pesanan_nik')
      .select('pesanan_id, nik')
      .in('pesanan_id', idDewasa)

    for (const n of (barisNik || []) as Array<{ pesanan_id?: string | null; nik?: string | null }>) {
      const id = String(n.pesanan_id || '')
      // Huruf besar + angka: paspor bisa berakhiran huruf.
      const utuh = alnum(n.nik)
      if (id && utuh.length >= 4) nikUtuh.set(id, utuh.slice(-4))
    }
  }

  const grupLolos = new Set<string>()
  for (const b of semua) {
    if (!dewasa(b)) continue
    if ((nikUtuh.get(b.id) || '') === nik4 || nikCocokDariKolom(b.nik, nik4)) {
      grupLolos.add(kunciGrup(b))
    }
  }

  const hasil = semua.filter((b) => grupLolos.has(kunciGrup(b)))

  if (hasil.length === 0) {
    catatPermintaan(kunci, JENDELA)
    return NextResponse.json({ data: [] }, { headers: { 'Cache-Control': 'no-store' } })
  }

  // 4. Info jadwal (rute, tanggal, jam) untuk kartu tiket.
  const jadwalIds = [...new Set(hasil.map((b) => b.jadwal_id).filter(Boolean))] as string[]
  const petaJadwal = new Map<string, BarisPesanan>()

  if (jadwalIds.length > 0) {
    const { data: barisJadwal } = await admin
      .from('jadwal')
      .select('id, rute_asal, rute_tujuan, tanggal, jam_berangkat')
      .in('id', jadwalIds)

    for (const j of (barisJadwal || []) as unknown as BarisPesanan[]) {
      petaJadwal.set(String(j.id), j)
    }
  }

  // 5. Urutan kartu di /cek-tiket: BELUM BAYAR (pending) selalu paling atas,
  //    baru LUNAS; di dalamnya pesanan TERBARU dulu (pakai waktu pesan paling
  //    akhir milik grup transaksi, supaya dewasa/balita/anak satu grup tetap
  //    berdempetan). Dulu urutannya waktu_pesan NAIK dan tidak melihat status,
  //    jadi tiket pending yang baru dibuat tenggelam di bawah tumpukan tiket
  //    lunas lama — pembeli mengira tiketnya tidak ada.
  const waktuGrup = new Map<string, number>()
  for (const b of hasil) {
    const w = Date.parse(String(b.waktu_pesan || ''))
    if (!Number.isFinite(w)) continue
    const kunciG = kunciGrup(b)
    waktuGrup.set(kunciG, Math.max(waktuGrup.get(kunciG) || 0, w))
  }
  const waktuGrupDari = (b: BarisPesanan) => waktuGrup.get(kunciGrup(b)) || 0

  const data = hasil
    .slice()
    .sort(
      (a, b) =>
        Number(a.status === 'paid') - Number(b.status === 'paid') ||
        waktuGrupDari(b) - waktuGrupDari(a) ||
        Number(Boolean(a.is_anak)) - Number(Boolean(b.is_anak)) ||
        String(a.induk_id || a.id).localeCompare(String(b.induk_id || b.id)) ||
        Number(Boolean(a.is_balita)) - Number(Boolean(b.is_balita)) ||
        String(a.waktu_pesan || '').localeCompare(String(b.waktu_pesan || ''))
    )
    .map((b) => {
      const j = petaJadwal.get(String(b.jadwal_id || ''))
      return {
        id: String(b.id),
        nama_penumpang: String(b.nama_penumpang || ''),
        jenis_kelamin: b.jenis_kelamin ? String(b.jenis_kelamin).toUpperCase() : null,
        kode_tiket: String(b.kode_tiket || ''),
        status: String(b.status || ''),
        waktu_pesan: String(b.waktu_pesan || ''),
        waktu_expired: b.waktu_expired ? String(b.waktu_expired) : null,
        grup_transaksi_id: String(b.grup_transaksi_id || b.id),
        jadwal_id: String(b.jadwal_id || ''),
        is_balita: Boolean(b.is_balita),
        is_anak: Boolean(b.is_anak),
        induk_id: b.induk_id ? String(b.induk_id) : null,
        rute_asal: j?.rute_asal ? String(j.rute_asal) : null,
        rute_tujuan: j?.rute_tujuan ? String(j.rute_tujuan) : null,
        tanggal: j?.tanggal ? String(j.tanggal) : null,
        jam_berangkat: j?.jam_berangkat ? String(j.jam_berangkat) : null
      }
    })

  catatPermintaan(kunci, JENDELA)
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
}


