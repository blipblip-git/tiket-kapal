// lib/feePenyewa.ts
// FEE PER PENYEWA (pemilik kapal) - 2 angka di akun Admin Utama penyewa:
//
//   fee_online  -> biaya admin online per TIKET DEWASA. POTONGAN penjualan
//                  pemilik untuk tiket yang terjual lewat web (harga jadwal
//                  tetap harga pemilik; markup pembeli dicatat terpisah).
//   fee_offline -> fee platform offline per TIKET DEWASA, POTONGAN penjualan
//                  pemilik (Net = SALES - Fee Agen - Fee Offline).
//
// Keduanya dipakai TERPISAH sesuai kanal tiket (tidak pernah dijumlah):
//   NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE
//
// Aturan angka:
// - 0 / kosong = benar-benar 0. Tidak ada fallback ke tarif global
//   `pengaturan_platform` (tarif global hanya dipakai kalau kolom per penyewa
//   belum ada sama sekali di database lama).
// - Nilai dibatasi 0..BATAS_FEE supaya salah input tidak mengunci penjualan.
// - Semua pembacaan aman untuk DB lama: kolom belum ada -> tetap mengembalikan
//   angka dan tidak pernah melempar error.
//
// Sumber nilai per penyewa: baris `profiles` milik ADMIN UTAMA penyewa, yaitu
// `jadwal.operator_id`. Kolom `profiles.fee` TIDAK dipakai di sini karena kolom
// itu khusus fee/komisi AGEN.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

export type FeePenyewa = {
  /** Biaya admin online per tiket dewasa (menambah harga tiket web). */
  online: number
  /** Fee platform offline per tiket dewasa (potongan penjualan pemilik). */
  offline: number
  /** true = kolom fee_online/fee_offline sudah ada di database. */
  kolomAda: boolean
}

/** Batas atas kewajaran: salah input 5 juta tidak boleh mengunci penjualan. */
export const BATAS_FEE = 1_000_000

const KOSONG: FeePenyewa = { online: 0, offline: 0, kolomAda: false }

/** Bilangan bulat rupiah, 0..BATAS_FEE. */
export function rapikanFee(nilai: unknown): number {
  const n = Number(nilai)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(BATAS_FEE, Math.round(n))
}

let cekKolomPenyewa: boolean | null = null

/** Apakah kolom profiles.fee_online & fee_offline sudah ada? (cache per sesi) */
export async function feePenyewaKolomAda(client: SupabaseClient = supabase): Promise<boolean> {
  if (cekKolomPenyewa !== null) return cekKolomPenyewa
  const { error } = await client.from('profiles').select('fee_online, fee_offline').limit(1)
  cekKolomPenyewa = !error
  return cekKolomPenyewa
}

/**
 * Fee satu penyewa. `operatorId` = `jadwal.operator_id` (id akun Admin Utama
 * pemilik kapal), BUKAN id penjual.
 */
export async function ambilFeePenyewa(
  operatorId: string | null | undefined,
  client: SupabaseClient = supabase
): Promise<FeePenyewa> {
  const id = operatorId ? String(operatorId) : ''
  if (!id) return { ...KOSONG, kolomAda: await feePenyewaKolomAda(client) }

  if (await feePenyewaKolomAda(client)) {
    const { data, error } = await client
      .from('profiles')
      .select('fee_online, fee_offline')
      .eq('id', id)
      .maybeSingle()
    if (error || !data) return { online: 0, offline: 0, kolomAda: true }
    const baris = data as Record<string, unknown>
    return {
      online: rapikanFee(baris.fee_online),
      offline: rapikanFee(baris.fee_offline),
      kolomAda: true,
    }
  }

  // Database lama (kolom per penyewa belum ada): `profiles.fee` dulu dipakai
  // sebagai biaya admin online. Fee offline belum pernah diatur.
  const { data, error } = await client.from('profiles').select('fee').eq('id', id).maybeSingle()
  if (error || !data) return { ...KOSONG }
  return { online: rapikanFee((data as Record<string, unknown>).fee), offline: 0, kolomAda: false }
}

/** Satu baris fee penyewa untuk laporan / pengaturan Superadmin. */
export type FeePenyewaProfil = {
  id: string
  /** Nama tampil: nama_perusahaan kalau ada, kalau tidak nama akun. */
  nama: string
  online: number
  offline: number
}

/**
 * Daftar fee SEMUA penyewa (akun Admin Utama). Laporan platform memakainya
 * sebagai cadangan untuk tiket lama yang belum punya snapshot fee, supaya
 * angka tidak lagi memakai tarif global `pengaturan_platform`.
 */
export async function petaFeePenyewa(client: SupabaseClient = supabase): Promise<FeePenyewaProfil[]> {
  const pakaiKolom = await feePenyewaKolomAda(client)
  let baris: Record<string, unknown>[] = []

  if (pakaiKolom) {
    const { data, error } = await client
      .from('profiles')
      .select('id, nama, nama_perusahaan, fee_online, fee_offline')
      .eq('role', 'admin_utama')
    if (error || !data) return []
    baris = data as unknown as Record<string, unknown>[]
  } else {
    const { data, error } = await client
      .from('profiles')
      .select('id, nama, nama_perusahaan')
      .eq('role', 'admin_utama')
    if (error || !data) return []
    baris = data as unknown as Record<string, unknown>[]
  }

  return baris.map((p) => ({
    id: String(p.id || ''),
    nama: String(p.nama_perusahaan || p.nama || '').trim() || 'Penyewa',
    online: rapikanFee(p.fee_online),
    offline: rapikanFee(p.fee_offline),
  }))
}

/**
 * Simpan fee satu penyewa (dipakai Superadmin). Mengembalikan pesan error,
 * string kosong = berhasil. Kolom per penyewa wajib sudah ada.
 */
export async function simpanFeePenyewa(
  operatorId: string,
  fee: { online: number; offline: number },
  client: SupabaseClient = supabase
): Promise<string> {
  const id = String(operatorId || '').trim()
  if (!id) return 'Penyewa tidak dikenali.'
  if (!(await feePenyewaKolomAda(client))) {
    return 'Kolom fee_online/fee_offline belum ada. Jalankan supabase/fee-penyewa.sql dulu.'
  }

  const { error } = await client
    .from('profiles')
    .update({ fee_online: rapikanFee(fee.online), fee_offline: rapikanFee(fee.offline) })
    .eq('id', id)

  if (error) return 'Gagal menyimpan fee penyewa: ' + error.message
  return ''
}

/**
 * Peta fee online untuk banyak penyewa sekaligus (halaman publik / laporan).
 * Memakai RPC publik `publik_fee_online` supaya pembeli tidak perlu akses tabel
 * profiles. Kalau RPC belum ada, kembalikan peta kosong (harga tampil apa
 * adanya) - halaman tidak boleh error.
 */
export async function petaFeeOnline(
  operatorIds: (string | null | undefined)[],
  client: SupabaseClient = supabase
): Promise<{ [operatorId: string]: number }> {
  const ids = Array.from(new Set(operatorIds.map((x) => String(x || '')).filter(Boolean)))
  if (ids.length === 0) return {}

  const { data, error } = await client.rpc('publik_fee_online', { p_operator_ids: ids })
  if (!error && Array.isArray(data)) {
    const peta: { [operatorId: string]: number } = {}
    ;(data as { operator_id: string; fee_online: number | string }[]).forEach((b) => {
      if (b?.operator_id) peta[b.operator_id] = rapikanFee(b.fee_online)
    })
    return peta
  }

  // RPC belum ada: baca langsung (berhasil hanya kalau RLS mengizinkan).
  const { data: baris, error: errBaris } = await client
    .from('profiles')
    .select('id, fee_online')
    .in('id', ids)
  if (errBaris || !baris) return {}
  const peta: { [operatorId: string]: number } = {}
  ;(baris as { id: string; fee_online: number | null }[]).forEach((b) => {
    if (b?.id) peta[b.id] = rapikanFee(b.fee_online)
  })
  return peta
}
