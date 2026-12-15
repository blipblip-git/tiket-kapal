// lib/jamKerjaServer.ts
// Helper KHUSUS SERVER untuk jam kerja SYAHBANDAR.
//
// Jam kerja syahbandar disimpan di baris PLATFORM pengaturan_sistem
// (operator_id NULL), bukan di baris penyewa. Hanya Superadmin yang boleh
// mengubahnya; halaman penyewa /pengaturan mengedit baris penyewanya sendiri.
// Semua penulisan lewat service role (server), jadi tidak bergantung pada RLS
// pemanggil.
import type { SupabaseClient } from '@supabase/supabase-js'
import { JAM_MULAI_DEFAULT, JAM_SELESAI_DEFAULT } from './jamKerja'

export type JamSyahbandar = {
  jam_mulai_kerja: string
  jam_selesai_kerja: string
  auto_logout_aktif: boolean
  updated_at: string | null
  updated_by: string | null
  /** false = baris platform belum pernah disimpan (nilai yang tampil = bawaan). */
  tersimpan: boolean
}

/** Terima "06:00" / "06:00:00" / "06.00" → "06:00". Null kalau format tidak sah. */
export function rapikanJam(nilai: unknown): string | null {
  const cocok = /^(\d{1,2})[:.](\d{2})/.exec(String(nilai ?? '').trim())
  if (!cocok) return null
  const jam = Number(cocok[1])
  const menit = Number(cocok[2])
  if (!Number.isFinite(jam) || !Number.isFinite(menit)) return null
  if (jam < 0 || jam > 23 || menit < 0 || menit > 59) return null
  return `${String(jam).padStart(2, '0')}:${cocok[2]}`
}

export async function bacaJamSyahbandar(
  db: SupabaseClient
): Promise<{ data: JamSyahbandar | null; error: string | null }> {
  const { data, error } = await db
    .from('pengaturan_sistem')
    .select('jam_mulai_kerja, jam_selesai_kerja, auto_logout_aktif, updated_at, updated_by')
    .is('operator_id', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) return { data: null, error: error.message }

  if (!data) {
    return {
      data: {
        jam_mulai_kerja: JAM_MULAI_DEFAULT,
        jam_selesai_kerja: JAM_SELESAI_DEFAULT,
        auto_logout_aktif: true,
        updated_at: null,
        updated_by: null,
        tersimpan: false,
      },
      error: null,
    }
  }

  return {
    data: {
      jam_mulai_kerja: rapikanJam(data.jam_mulai_kerja) || JAM_MULAI_DEFAULT,
      jam_selesai_kerja: rapikanJam(data.jam_selesai_kerja) || JAM_SELESAI_DEFAULT,
      auto_logout_aktif: data.auto_logout_aktif !== false,
      updated_at: data.updated_at || null,
      updated_by: data.updated_by || null,
      tersimpan: true,
    },
    error: null,
  }
}

export async function simpanJamSyahbandar(
  db: SupabaseClient,
  input: { jam_mulai_kerja?: unknown; jam_selesai_kerja?: unknown; auto_logout_aktif?: unknown },
  updatedBy: string | null
): Promise<{ data: JamSyahbandar | null; error: string | null }> {
  const mulai = rapikanJam(input.jam_mulai_kerja)
  const selesai = rapikanJam(input.jam_selesai_kerja)

  if (!mulai || !selesai) {
    return { data: null, error: 'Format jam harus HH:MM (contoh 06:00).' }
  }
  if (mulai === selesai) {
    return { data: null, error: 'Jam mulai dan jam selesai tidak boleh sama.' }
  }

  const isi = {
    jam_mulai_kerja: mulai,
    jam_selesai_kerja: selesai,
    auto_logout_aktif: input.auto_logout_aktif !== false,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy,
  }

  // Cari baris platform (operator_id NULL) yang sudah ada.
  const { data: ada, error: errCari } = await db
    .from('pengaturan_sistem')
    .select('id')
    .is('operator_id', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (errCari) return { data: null, error: errCari.message }

  async function tulis(baris: typeof isi | Omit<typeof isi, 'updated_by'>) {
    if (ada?.id) {
      return (await db.from('pengaturan_sistem').update(baris).eq('id', ada.id)).error
    }
    return (await db.from('pengaturan_sistem').insert({ ...baris, operator_id: null })).error
  }

  let error = await tulis(isi)

  // Database demo lama mungkin belum punya kolom updated_by.
  if (error && /updated_by/i.test(error.message || '')) {
    const tanpaUpdatedBy = {
      jam_mulai_kerja: isi.jam_mulai_kerja,
      jam_selesai_kerja: isi.jam_selesai_kerja,
      auto_logout_aktif: isi.auto_logout_aktif,
      updated_at: isi.updated_at,
    }
    error = await tulis(tanpaUpdatedBy)
  }

  if (error) return { data: null, error: error.message }
  return bacaJamSyahbandar(db)
}
