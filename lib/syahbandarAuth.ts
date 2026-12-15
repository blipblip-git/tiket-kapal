// lib/syahbandarAuth.ts
// Helper KHUSUS SERVER. Jangan di-import dari komponen client.
//
// Gerbang API untuk akun Syahbandar (Pimpinan & Petugas).
//
// Pembeda Pimpinan vs Petugas memakai kolom `profiles.dibuat_oleh`:
//   - NULL     -> PIMPINAN daerah. Dibuat Superadmin (Pusat Kontrol -> Akun
//                 Syahbandar, REAL maupun DEMO). Boleh membuat/mengelola akun
//                 petugas untuk daerahnya sendiri.
//   - terisi   -> PETUGAS buatan pimpinan (nilainya id pimpinan pembuatnya).
//                 Hanya bisa mencetak manifest, tidak boleh mengelola akun.
//
// Daerah tugas selalu diambil dari `profiles.lokasi` si pemanggil — tidak
// pernah dari body/URL — supaya pimpinan tidak bisa menyentuh daerah lain.
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buatClientAdmin, pesanServiceKeyKosong } from './serverAuth'

export type ProfilSyahbandar = {
  id: string
  nama: string | null
  role: string | null
  lokasi: string | null
  unit: string | null
  aktif: boolean | null
  dibuat_oleh: string | null
}

export type HasilPimpinanSyahbandar =
  | { ok: true; admin: SupabaseClient; profile: ProfilSyahbandar }
  | { ok: false; response: NextResponse }

const KOLOM_LENGKAP = 'id, nama, role, lokasi, unit, aktif, dibuat_oleh'
const KOLOM_DASAR = 'id, nama, role, lokasi, unit, aktif'

/** TRUE kalau error PostgREST karena kolom `dibuat_oleh` belum ada. */
export function kolomDibuatOlehBelumAda(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false
  return error.code === '42703' || /dibuat_oleh/i.test(error.message || '')
}

export const PESAN_SQL_PETUGAS =
  'Fitur Akun Petugas belum aktif di database ini. Jalankan supabase/syahbandar-petugas.sql di SQL Editor Supabase (sekali saja), lalu muat ulang halaman.'

/** Baca profil pemilik token Supabase Auth (id profil ATAU auth_user_id). */
async function ambilProfil(
  admin: SupabaseClient,
  userId: string
): Promise<{ profile: ProfilSyahbandar | null; error: string | null }> {
  const cari = async (kolom: 'id' | 'auth_user_id') => {
    const hasil = await admin.from('profiles').select(KOLOM_LENGKAP).eq(kolom, userId).maybeSingle()

    // Database lama belum punya kolom dibuat_oleh: anggap semua akun syahbandar
    // pimpinan (dibuat_oleh NULL). Pembuatan petugas tetap ditolak dengan pesan
    // yang menyuruh menjalankan SQL-nya.
    if (hasil.error && kolomDibuatOlehBelumAda(hasil.error)) {
      const ulang = await admin.from('profiles').select(KOLOM_DASAR).eq(kolom, userId).maybeSingle()
      return {
        data: ulang.data ? { ...(ulang.data as Omit<ProfilSyahbandar, 'dibuat_oleh'>), dibuat_oleh: null } : null,
        error: ulang.error
      }
    }
    return { data: hasil.data, error: hasil.error }
  }

  const langsung = await cari('id')
  if (langsung.error) return { profile: null, error: langsung.error.message }
  if (langsung.data) return { profile: langsung.data as ProfilSyahbandar, error: null }

  const viaAuth = await cari('auth_user_id')
  if (viaAuth.error) {
    // Kolom auth_user_id belum ada di database lama: anggap tidak ditemukan.
    if (/auth_user_id|does not exist|schema cache/i.test(viaAuth.error.message || '')) {
      return { profile: null, error: null }
    }
    return { profile: null, error: viaAuth.error.message }
  }

  return { profile: (viaAuth.data as ProfilSyahbandar | null) || null, error: null }
}

/**
 * Wajib sesi Supabase Auth milik PIMPINAN Syahbandar yang aktif dan sudah
 * punya daerah tugas. Petugas (dibuat_oleh terisi) ditolak 403.
 */
export async function wajibPimpinanSyahbandar(request: Request): Promise<HasilPimpinanSyahbandar> {
  const admin = buatClientAdmin()
  if (!admin) return { ok: false, response: pesanServiceKeyKosong() }

  const header = request.headers.get('authorization') || ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''

  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Akses ditolak. Sesi Syahbandar tidak ditemukan, silakan login ulang.' },
        { status: 401 }
      )
    }
  }

  const { data: userData, error: userError } = await admin.auth.getUser(token)
  if (userError || !userData?.user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Akses ditolak. Sesi Syahbandar tidak valid atau sudah kedaluwarsa.' },
        { status: 401 }
      )
    }
  }

  const { profile, error: profileError } = await ambilProfil(admin, userData.user.id)
  if (profileError) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Gagal memeriksa profil: ' + profileError }, { status: 500 })
    }
  }

  const role = (profile?.role || '').trim().toLowerCase()
  if (!profile || role !== 'syahbandar' || profile.aktif === false) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Akses ditolak. Hanya akun Syahbandar aktif yang boleh melakukan aksi ini.' },
        { status: 403 }
      )
    }
  }

  if (!String(profile.lokasi || '').trim()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Akun Syahbandar ini belum punya daerah tugas. Minta Superadmin mengisi daerahnya dulu.' },
        { status: 403 }
      )
    }
  }

  if (profile.dibuat_oleh) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Akses ditolak. Hanya Pimpinan Syahbandar daerah yang boleh mengelola akun petugas.' },
        { status: 403 }
      )
    }
  }

  return { ok: true, admin, profile }
}
