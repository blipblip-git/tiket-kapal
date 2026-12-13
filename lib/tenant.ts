// lib/tenant.ts
// Helper pemisah data antar penyewa (multi-tenant).
//
// Catatan penting:
// - `jadwal.operator_id` baru diisi belakangan, jadi jadwal lama bisa NULL.
// - Untuk data lama, pemilik ditentukan dari `kapal.operator_id` (armada kapal
//   sudah punya operator_id sejak awal multi-tenant).
// - Jangan pernah menganggap jadwal tanpa pemilik sebagai milik semua orang:
//   itulah yang membuat laporan PT Andalas bocor ke PT Limex.
import { supabase, type Profile } from './supabase'

/** ID operator (admin utama) yang mewakili profil yang sedang login. */
export function idOperator(profile: Profile | null | undefined): string | null {
  if (!profile) return null
  if (profile.role === 'superadmin') return null // superadmin melihat semua
  return profile.operator_id || profile.id
}

/** Tipe minimal data jadwal yang dibutuhkan untuk menentukan pemilik. */
export type JadwalPemilik = {
  operator_id?: string | null
  kapal_id?: string | null
} | null | undefined

/** Peta kapal_id -> operator_id (pemilik kapal). */
export async function ambilOperatorKapal(
  kapalIds: (string | null | undefined)[]
): Promise<Map<string, string | null>> {
  const peta = new Map<string, string | null>()
  const ids = [...new Set(kapalIds.filter(Boolean) as string[])]
  if (ids.length === 0) return peta

  const { data } = await supabase.from('kapal').select('id, operator_id').in('id', ids)
  data?.forEach((k: any) => peta.set(k.id, k.operator_id || null))
  return peta
}

/**
 * Pemilik sebuah jadwal.
 * Utamakan operator_id jadwal; kalau NULL (data lama), pakai pemilik kapal.
 */
export function pemilikJadwal(
  jadwal: JadwalPemilik,
  petaOperatorKapal?: Map<string, string | null>
): string | null {
  if (!jadwal) return null
  if (jadwal.operator_id) return jadwal.operator_id
  if (jadwal.kapal_id && petaOperatorKapal) return petaOperatorKapal.get(jadwal.kapal_id) || null
  return null
}

/**
 * Cek apakah jadwal milik operator yang sedang login.
 * `operatorId` NULL berarti superadmin (boleh lihat semua).
 */
export function cocokOperator(
  jadwal: JadwalPemilik,
  operatorId: string | null | undefined,
  petaOperatorKapal?: Map<string, string | null>
): boolean {
  if (!operatorId) return true
  return pemilikJadwal(jadwal, petaOperatorKapal) === operatorId
}

/**
 * Operator efektif dari sesi profil, dengan cadangan ke database.
 *
 * Sesi loket/agen lama bisa tersimpan sebelum `operator_id` ikut disimpan.
 * Kalau dibiarkan NULL, filter "hanya kapal sendiri" akan mengosongkan layar,
 * jadi datanya diambil ulang dari `profiles` (RLS mengizinkan membaca profil
 * sendiri). NULL = tanpa filter (superadmin / pemilik tidak diketahui).
 */
export async function operatorEfektif(
  profile: Profile | null | undefined
): Promise<string | null> {
  if (!profile) return null
  if (profile.role === 'superadmin') return null
  if (profile.operator_id) return profile.operator_id

  const { data } = await supabase
    .from('profiles')
    .select('operator_id, role')
    .eq('id', profile.id)
    .maybeSingle()

  if (data?.operator_id) return data.operator_id
  return data?.role === 'admin_utama' ? profile.id : null
}

/**
 * Daftar `kapal_id` milik satu operator.
 *
 * `operatorId` NULL (superadmin) → NULL, artinya TANPA filter.
 * Dipakai halaman penjualan supaya loket/agen hanya melihat kapal perusahaannya
 * sendiri: database (RLS `jadwal_izin`/`pesanan_izin`) memang menolak tiket
 * untuk kapal penyewa lain, jadi menampilkannya hanya membuat petugas memilih
 * jadwal yang pasti gagal dibayar.
 */
export async function ambilKapalOperator(
  operatorId: string | null | undefined
): Promise<string[] | null> {
  if (!operatorId) return null

  const { data } = await supabase.from('kapal').select('id').eq('operator_id', operatorId)
  return (data || []).map((k: any) => String(k.id))
}

/**
 * Pesan ramah untuk penolakan lintas penyewa dari database.
 *
 * RLS menolak tulisan ke `pesanan`/`kursi`/`pembayaran` milik operator lain
 * dengan "new row violates row-level security policy for table ..." (SQLSTATE
 * 42501). Pesan aslinya berbahasa Inggris dan tidak bisa ditindaklanjuti
 * petugas, jadi diterjemahkan. Selain kasus itu, kembalikan NULL supaya
 * pemanggil tetap memakai pesan aslinya.
 */
export function pesanTolakLintasPenyewa(pesan: string | null | undefined): string | null {
  if (!pesan) return null
  if (/row-level security|42501/i.test(pesan)) {
    return 'Jadwal ini milik operator lain. Anda hanya bisa menjual tiket kapal perusahaan Anda sendiri. Kembali, pilih jadwal kapal Anda, lalu coba lagi.'
  }
  return null
}
