// app/api/admin/template-jadwal/route.ts
// Hapus satu baris Manajemen Jadwal (template_jadwal) BESERTA jadwal turunannya.
//
// Kenapa harus lewat server:
// - Penghapusan dari browser bisa ditolak kebijakan RLS TANPA pesan galat.
//   Akibatnya template hilang, tetapi jadwal harian yang sudah tergenerate
//   (mis. 15:20 SB Limex Kaltara) tetap muncul di /pilih-jadwal.
// - Server memakai service role, jadi jadwal mendatang + kursinya benar-benar
//   dibersihkan dan hasilnya bisa dilaporkan ke pengguna.

import { NextResponse } from 'next/server'
import { uuidValid, wajibAdmin } from '@/lib/serverAuth'
import { bersihkanJadwalTurunan } from '@/lib/bersihJadwal'

export async function DELETE(request: Request) {
  const auth = await wajibAdmin(request)
  if (!auth.ok) return auth.response
  const { admin, profile } = auth

  let body: { id?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const id = String(body.id ?? '').trim()
  if (!uuidValid(id)) {
    return NextResponse.json({ error: 'ID jadwal tidak valid.' }, { status: 400 })
  }

  try {
    // Pemilik template: Superadmin bebas, Admin Utama hanya tenant-nya sendiri.
    const { data: profil, error: errProfil } = await admin
      .from('profiles')
      .select('id, role, operator_id')
      .eq('id', profile.id)
      .maybeSingle()

    if (errProfil) throw new Error('Gagal memeriksa profil: ' + errProfil.message)

    const { data: template, error: errTemplate } = await admin
      .from('template_jadwal')
      .select('id, kapal_id, rute_asal, rute_tujuan, jam_berangkat, operator_id')
      .eq('id', id)
      .maybeSingle()

    if (errTemplate) throw new Error('Gagal membaca jadwal: ' + errTemplate.message)
    if (!template) {
      return NextResponse.json({ error: 'Jadwal ini sudah tidak ada. Muat ulang halaman.' }, { status: 404 })
    }

    const role = String((profil as any)?.role || profile.role || '').trim().toLowerCase()
    if (role !== 'superadmin') {
      const operatorId = String((profil as any)?.operator_id || (profil as any)?.id || profile.id)
      const pemilik = (template as any).operator_id ? String((template as any).operator_id) : ''
      if (pemilik && pemilik !== operatorId) {
        return NextResponse.json({ error: 'Jadwal ini milik penyewa lain.' }, { status: 403 })
      }
    }

    // 1. Bersihkan jadwal turunan lebih dulu (kursi + jadwal mendatang).
    //    Yang sudah ada penjualan hanya dinonaktifkan supaya tiket lama tetap sah.
    const hasil = await bersihkanJadwalTurunan(admin, {
      kapal_id: String((template as any).kapal_id),
      rute_asal: String((template as any).rute_asal || ''),
      rute_tujuan: String((template as any).rute_tujuan || ''),
      jam_berangkat: String((template as any).jam_berangkat || '')
    })

    if (hasil.gagal.length > 0) {
      return NextResponse.json({
        error: 'Jadwal tidak dihapus karena pembersihan jadwal turunan gagal: ' + hasil.gagal.join(' '),
        dihapus: hasil.dihapus,
        dinonaktifkan: hasil.dinonaktifkan
      }, { status: 500 })
    }

    // 2. Baru hapus template-nya.
    const { error: errHapus } = await admin.from('template_jadwal').delete().eq('id', id)
    if (errHapus) throw new Error('Gagal menghapus jadwal: ' + errHapus.message)

    return NextResponse.json({
      success: true,
      dihapus: hasil.dihapus,
      dinonaktifkan: hasil.dinonaktifkan
    })
  } catch (err) {
    console.error('API hapus template jadwal:', err)
    return NextResponse.json({
      error: err instanceof Error ? err.message : 'Gagal menghapus jadwal.'
    }, { status: 500 })
  }
}
