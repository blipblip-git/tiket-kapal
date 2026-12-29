// app/api/superadmin/nik-asli/route.ts
// Satu-satunya pintu membuka NIK UTUH penumpang.
//
// Aturan (permintaan pemilik, 5 Des 2026):
//   - hanya SUPERADMIN aktif (sesi Supabase Auth) -> `wajibSuperadmin`,
//   - setiap pembukaan WAJIB tercatat di audit_log, ditulis di SERVER
//     (klien tidak bisa melewatinya). Kalau audit gagal, NIK TIDAK dibuka.
//
// NIK utuh hanya ada di tabel tertutup public.pesanan_nik (service role),
// jadi tidak pernah ikut terkirim ke browser lewat query biasa.

import { NextResponse } from 'next/server'
import { wajibSuperadmin, uuidValid } from '@/lib/serverAuth'
import { maskIdentitas } from '@/lib/nik'

export async function POST(request: Request) {
  const auth = await wajibSuperadmin(request)
  if (!auth.ok) return auth.response

  const { admin, profile } = auth

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const pesananId = String(body?.pesanan_id || '').trim()
  const alasan = String(body?.alasan || '').trim().slice(0, 200)

  if (!uuidValid(pesananId)) {
    return NextResponse.json({ error: 'Pesanan tidak valid.' }, { status: 400 })
  }

  // 1. Pastikan baris pesanannya ada (nama dipakai di catatan audit).
  const { data: pesananData, error: errPesanan } = await admin
    .from('pesanan')
    .select('id, nama_penumpang, nik, jenis_identitas')
    .eq('id', pesananId)
    .maybeSingle()

  if (errPesanan) {
    return NextResponse.json({ error: 'Gagal memeriksa pesanan: ' + errPesanan.message }, { status: 500 })
  }
  if (!pesananData) {
    return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
  }

  const pesanan = pesananData as {
    id: string
    nama_penumpang: string | null
    nik: string | null
    jenis_identitas: string | null
  }

  // 2. Catat audit LEBIH DULU. Gagal mencatat = NIK tidak dibuka (fail closed).
  const { error: errAudit } = await admin.from('audit_log').insert({
    petugas_id: profile.id,
    petugas_email: profile.nama || 'superadmin',
    aksi: 'lihat_nik_asli',
    detail: {
      pesanan_id: pesananId,
      nama_penumpang: pesanan.nama_penumpang || null,
      nik_tersamar: maskIdentitas(pesanan.nik, pesanan.jenis_identitas) || null,
      alasan: alasan || null,
    },
    operator_id: null,
  })

  if (errAudit) {
    return NextResponse.json(
      { error: 'NIK tidak dibuka karena catatan audit gagal disimpan: ' + errAudit.message },
      { status: 500 }
    )
  }

  // 3. Baca NIK utuh (tabel tertutup, hanya service role).
  const { data: baris, error: errNik } = await admin
    .from('pesanan_nik')
    .select('nik')
    .eq('pesanan_id', pesananId)
    .maybeSingle()

  if (errNik) {
    return NextResponse.json(
      {
        error:
          'Tabel NIK tertutup belum ada di database ini (jalankan supabase/nik-aman.sql): ' + errNik.message,
      },
      { status: 500 }
    )
  }

  if (!baris?.nik) {
    return NextResponse.json(
      {
        error:
          'NIK utuh penumpang ini belum tersimpan. Transaksi lama hanya menyimpan versi tersamar, jadi NIK lengkapnya memang tidak bisa dibuka.',
      },
      { status: 404 }
    )
  }

  return NextResponse.json({
    nik: String(baris.nik),
    nama: pesanan.nama_penumpang || null,
    tercatat_di_audit: true,
  })
}
