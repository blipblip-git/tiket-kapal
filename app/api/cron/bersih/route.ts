// app/api/cron/bersih/route.ts
// Housekeeping harian (Vercel Cron, 01:30 WITA = 17:30 UTC).
//
// Yang dikerjakan: satu panggilan RPC `bersih_harian` (supabase/bersih-harian.sql)
// yang membuang kursi jadwal lama, melepas kunci kursi kedaluwarsa, menutup
// pesanan online yang ditinggal pembeli, dan membuang penghitung `rate_limit`
// yang lebih tua dari 1 hari (V-SAMPAH-AUTO, 10 Des 2026).
//
// Kenapa jam 01:30 WITA: semua keberangkatan berangkat 08:40-15:20, loket tutup
// 17:00, dan masa bayar online 15 menit. Jendela ini paling sepi, jadi tidak
// bentrok dengan pembeli online (online tetap buka 24 jam).
//
// Kenapa satu RPC, bukan skrip REST: `scripts/bersih-kursi.mjs` mengirim ±1
// request per 100 baris. Di 8.000 kursi/hari itu tumbuh jadi ribuan request dan
// job bisa berjalan puluhan menit. Satu perintah SQL selesai dalam hitungan detik.
//
// Pengaman: CRON_SECRET. Kalau diset di Vercel, Vercel Cron mengirim header
// Authorization otomatis dan hanya header itu yang diterima. Kalau belum diset,
// penanda x-vercel-cron/user-agent vercel-cron dipakai sebagai cadangan (header
// itu bisa dipalsukan, jadi sebaiknya CRON_SECRET diisi). Tanpa keduanya
// endpoint menolak, supaya tidak bisa dipicu sembarang orang.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { lepasKunciKedaluwarsa } from '@/lib/segmen'

export const maxDuration = 60

// Retensi kursi lama. 180 hari aman untuk e-tiket cetak ulang (baris kursi yang
// dirujuk pesanan tetap dilindungi), tetapi kuota Free 500 MB hanya cukup untuk
// ±2.000 kursi/hari. Kalau volume naik, turunkan lewat env BERSIH_HARI (min 30).
const HARI = Math.max(30, Number(process.env.BERSIH_HARI) || 180)
// Batas baris per pemanggilan: job harian mengejar backlog bertahap, tidak
// pernah berubah menjadi operasi raksasa yang kena timeout.
const MAKS = Math.max(1, Number(process.env.BERSIH_MAKS) || 20000)

function diizinkan(request: Request): { ok: boolean; cara: string } {
  const rahasia = String(process.env.CRON_SECRET || '').trim()
  const otorisasi = String(request.headers.get('authorization') || '')

  // Kalau CRON_SECRET diset, HANYA header Authorization yang diterima. Penanda
  // `x-vercel-cron` sengaja tidak dipakai di cabang ini karena siapa pun bisa
  // mengirim header itu sendiri (sudah dibuktikan dengan `curl -H` dari laptop),
  // sehingga orang luar bisa memaksa housekeeping jalan kapan saja.
  // Vercel Cron otomatis mengirim `Authorization: Bearer $CRON_SECRET`.
  if (rahasia) {
    if (otorisasi === `Bearer ${rahasia}`) return { ok: true, cara: 'secret' }
    return { ok: false, cara: 'ditolak' }
  }

  // Rahasia belum diset: job tetap harus jalan, jadi penanda Vercel dipakai
  // sebagai cadangan. Celahnya sempit (lihat catatan di atas) dan tidak bisa
  // merusak data: kursi hanya dihapus kalau kosong DAN tidak dirujuk pesanan,
  // kunci hanya dilepas kalau memang sudah lewat masa bayar.
  const penanda = String(request.headers.get('x-vercel-cron') || '')
  const agen = String(request.headers.get('user-agent') || '').toLowerCase()
  if (penanda || agen.includes('vercel-cron')) return { ok: true, cara: 'vercel-cron' }

  return { ok: false, cara: 'ditolak' }
}

async function jalankan(request: Request) {
  const izin = diizinkan(request)
  if (!izin.ok) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 403 })
  }

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const url = new URL(request.url)
  const kering = url.searchParams.get('dry') === '1'
  const mulai = Date.now()

  const { data, error } = await admin.rpc('bersih_harian', {
    p_hari: HARI,
    p_maks: MAKS,
    p_jalankan: !kering
  })

  if (error) {
    // Fungsi SQL belum dipasang di database ini. Ini kondisi NYATA saat ini di
    // project REAL: skrip `supabase/bersih-harian.sql` harus dijalankan sekali di
    // SQL Editor Supabase (agent tidak punya jalur DDL ke REAL).
    //
    // Supaya cron tetap berguna, jalankan bagian yang bisa lewat REST: lepas
    // kunci online kedaluwarsa + tutup pesanan online yang ditinggal >1 hari.
    // Kursi jadwal lama TIDAK dibersihkan di jalur ini (butuh volume besar).
    const holdDilepas = kering ? 0 : await lepasKunciKedaluwarsa(admin, 1000)

    let pendingDibatalkan = 0
    if (!kering) {
      const batas = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { data: lawas } = await admin
        .from('pesanan')
        .select('id')
        .eq('status', 'pending')
        .eq('kanal', 'online')
        .not('waktu_expired', 'is', null)
        .lt('waktu_expired', batas)
        .limit(500)

      const ids = (lawas || []).map((r: { id?: string }) => String(r?.id || '')).filter(Boolean)
      if (ids.length > 0) {
        const { error: errBatal } = await admin.from('pesanan').update({ status: 'batal' }).in('id', ids)
        if (!errBatal) pendingDibatalkan = ids.length
      }
    }

    // Penghitung pembatas percobaan lama tetap dibersihkan walau fungsi SQL
    // `bersih_harian` belum dipasang di database ini (langkah 5 di
    // supabase/bersih-harian.sql). Kalau dibiarkan, kunci kedaluwarsa bisa
    // menumpuk berhari-hari seperti yang terjadi di REAL (55 baris sisa uji).
    let rateLimitLama = 0
    if (!kering) {
      const batasRate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { count } = await admin
        .from('rate_limit')
        .delete({ count: 'exact' })
        .lt('jendela_mulai', batasRate)
      rateLimitLama = count ?? 0
    }

    return NextResponse.json({
      ok: false,
      lengkap: false,
      rpc: 'belum-dipasang',
      pesan: error.message,
      perbaikan: 'Jalankan supabase/bersih-harian.sql di SQL Editor Supabase (project REAL).',
      hold_kedaluwarsa_dilepas: holdDilepas,
      pending_dibatalkan: pendingDibatalkan,
      rate_limit_lama_dihapus: rateLimitLama,
      ms: Date.now() - mulai
    })
  }

  return NextResponse.json({
    ok: true,
    cara: izin.cara,
    kering,
    hasil: data,
    ms: Date.now() - mulai
  })
}

// Vercel Cron memakai GET; POST disediakan untuk pemanggilan manual dari server.
export async function GET(request: Request) {
  return jalankan(request)
}

export async function POST(request: Request) {
  return jalankan(request)
}
