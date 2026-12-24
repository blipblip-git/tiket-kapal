// app/api/publik/kursi/route.ts
// Peta kursi publik (/kursi): nomor kursi yang SUDAH TERPAKAI untuk satu jadwal.
//
// Kenapa lewat server:
//  1. Kunci kursi milik pesanan online harus dilepas otomatis begitu lewat masa
//     bayar 15 menit. Pelepasan butuh service role — anon tidak boleh menghapus
//     `kursi_pakai` dan tidak boleh membaca `pesanan`. Dulu pembersihan
//     dijalankan browser sebagai anon (lib/supabase.ts:bersihkanPesananExpired)
//     sehingga selalu ditolak RLS, kursi yang ditinggal pembeli tetap "terisi"
//     sampai cron harian 01:30 WITA — pemandangan yang membingungkan pembeli.
//  2. Urutan benar: BERSIHKAN kedaluwarsa dulu, BARU hitung kursi terpakai.
//
// Pemakaian: GET /api/publik/kursi?jadwal=<uuid jadwal>

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { lepasKunciKedaluwarsa, nomorKursiTerpakai } from '@/lib/segmen'

const BATAS = 240
const JENDELA = 10 * 60 * 1000

const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-kursi')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, { status: 429 })
  }

  const id = String(new URL(request.url).searchParams.get('jadwal') || '').trim()
  if (!POLA_UUID.test(id)) {
    return NextResponse.json({ error: 'Jadwal tidak valid.' }, { status: 400 })
  }

  const { data: jadwal, error: errJadwal } = await admin
    .from('jadwal')
    .select('id, kapal_id, tanggal, jam_berangkat, rute_asal, rute_tujuan')
    .eq('id', id)
    .maybeSingle()

  if (errJadwal) {
    console.error('API publik/kursi (jadwal):', errJadwal.message)
    return NextResponse.json({ error: 'Gagal membaca jadwal.' }, { status: 500 })
  }
  if (!jadwal) {
    return NextResponse.json({ error: 'Jadwal tidak ditemukan.' }, { status: 404 })
  }

  // 1) Lepas kunci pesanan online yang sudah lewat 15 menit.
  const dilepas = await lepasKunciKedaluwarsa(admin)

  // 2) Hitung kursi terpakai per potongan jalan SETELAH pembersihan.
  const j = jadwal as {
    kapal_id?: string | null
    tanggal?: string | null
    jam_berangkat?: string | null
    rute_asal?: string | null
    rute_tujuan?: string | null
  }
  const hasil = await nomorKursiTerpakai(admin, {
    kapal_id: String(j.kapal_id || ''),
    tanggal: String(j.tanggal || ''),
    jam_berangkat: String(j.jam_berangkat || ''),
    rute_asal: String(j.rute_asal || ''),
    rute_tujuan: String(j.rute_tujuan || ''),
  })

  catatPermintaan(kunci, JENDELA)

  return NextResponse.json(
    {
      // aktif=false → tabel kursi_pakai belum ada (mode legacy, peta pakai kolom kursi.status)
      aktif: hasil.aktif,
      terpakai: Array.from(hasil.nomor),
      dilepas
    },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
