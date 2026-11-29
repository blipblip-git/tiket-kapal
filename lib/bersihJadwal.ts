// lib/bersihJadwal.ts
// Pembersihan jadwal turunan saat kapal / template jadwal dihapus atau dinonaktifkan.
// Alasan: jadwal yang sudah digenerate untuk tanggal-tanggal mendatang TIDAK ikut
// hilang saat kapal/rutenya dihapus, sehingga kapal yang "sudah dihapus" masih
// muncul di pencarian tiket online. Semua penghapusan jadwal WAJIB lewat sini.

import type { SupabaseClient } from '@supabase/supabase-js'

export type TargetJadwal = {
  kapal_id: string
  rute_asal?: string
  rute_tujuan?: string
  jam_berangkat?: string
}

export type HasilBersihJadwal = {
  /** Jumlah jadwal mendatang yang benar-benar terhapus. */
  dihapus: number
  /** Jumlah jadwal yang sudah ada penjualan lalu dinonaktifkan. */
  dinonaktifkan: number
  /** Pesan galat (kalau ada). Kosong berarti semua berhasil. */
  gagal: string[]
}

/** Tanggal hari ini menurut WITA (UTC+8), format YYYY-MM-DD. */
const hariIniWITA = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().split('T')[0]

/** Ambil id jadwal mendatang yang cocok dengan target (kapal dan/atau rute & jam). */
async function ambilJadwalMendatang(
  sb: SupabaseClient,
  t: TargetJadwal
): Promise<{ ids: string[]; galat: string | null }> {
  let q = sb
    .from('jadwal')
    .select('id')
    .eq('kapal_id', t.kapal_id)
    .gte('tanggal', hariIniWITA())

  if (t.rute_asal) q = q.eq('rute_asal', t.rute_asal)
  if (t.rute_tujuan) q = q.eq('rute_tujuan', t.rute_tujuan)
  if (t.jam_berangkat) q = q.eq('jam_berangkat', t.jam_berangkat)

  const { data, error } = await q
  // RLS bisa menolak DELETE tanpa pesan galat, jadi pembacaan yang gagal harus
  // dilaporkan: kalau daftar jadwal tidak terbaca, jangan mengaku "sudah bersih".
  if (error) return { ids: [], galat: 'Gagal membaca jadwal turunan: ' + error.message }

  return { ids: (data || []).map((j: any) => String(j.id)), galat: null }
}

/** Jadwal yang sudah punya pesanan tidak boleh dihapus (tiket penumpang harus tetap sah). */
async function pisahkanTerjual(
  sb: SupabaseClient,
  ids: string[]
): Promise<{ hapus: string[]; nonaktif: string[]; galat: string | null }> {
  if (ids.length === 0) return { hapus: [], nonaktif: [], galat: null }

  const { data, error } = await sb.from('pesanan').select('jadwal_id').in('jadwal_id', ids)
  if (error) return { hapus: [], nonaktif: [], galat: 'Gagal memeriksa penjualan: ' + error.message }

  const terjual = new Set((data || []).map((p: any) => String(p.jadwal_id)))
  return {
    hapus: ids.filter((id) => !terjual.has(id)),
    nonaktif: ids.filter((id) => terjual.has(id)),
    galat: null,
  }
}

/**
 * Bersihkan jadwal mendatang milik kapal/rute yang dihapus:
 * - belum ada penjualan → kursinya + jadwalnya DIHAPUS
 * - sudah ada penjualan → status jadwal jadi 'nonaktif' (hilang dari pencarian,
 *   tiket lama tetap valid)
 *
 * Hasilnya dilaporkan apa adanya (termasuk galat). Pemanggil WAJIB memeriksa
 * `gagal` supaya tidak ada lagi kasus "template sudah dihapus tetapi jadwalnya
 * masih muncul di pilih jadwal".
 */
export async function bersihkanJadwalTurunan(
  sb: SupabaseClient,
  t: TargetJadwal
): Promise<HasilBersihJadwal> {
  const { ids, galat: galatBaca } = await ambilJadwalMendatang(sb, t)
  if (galatBaca) return { dihapus: 0, dinonaktifkan: 0, gagal: [galatBaca] }

  const cek = await pisahkanTerjual(sb, ids)
  // Kalau status penjualan tidak bisa dipastikan, JANGAN menghapus apa pun.
  if (cek.galat) return { dihapus: 0, dinonaktifkan: 0, gagal: [cek.galat] }

  const gagal: string[] = []
  let dihapus = 0
  let dinonaktifkan = 0

  if (cek.hapus.length > 0) {
    // Kursi dibersihkan dulu supaya tidak jadi data yatim (FK juga CASCADE).
    await sb.from('kursi').delete().in('jadwal_id', cek.hapus)
    const { error } = await sb.from('jadwal').delete().in('id', cek.hapus)
    if (error) gagal.push('Gagal menghapus jadwal: ' + error.message)
    else dihapus = cek.hapus.length
  }

  if (cek.nonaktif.length > 0) {
    const { error } = await sb.from('jadwal').update({ status: 'nonaktif' }).in('id', cek.nonaktif)
    if (error) gagal.push('Gagal menonaktifkan jadwal: ' + error.message)
    else dinonaktifkan = cek.nonaktif.length
  }

  return { dihapus, dinonaktifkan, gagal }
}

/**
 * Sinkron status jadwal mendatang saat template diaktifkan/dinonaktifkan.
 * Tanpa ini, rute yang dimatikan (bukan dihapus) tetap bisa dijual dari jadwal lama.
 */
export async function setStatusJadwalTurunan(
  sb: SupabaseClient,
  t: TargetJadwal,
  aktif: boolean
): Promise<number> {
  const { ids, galat: galatBaca } = await ambilJadwalMendatang(sb, t)
  if (galatBaca) return 0

  const { hapus, nonaktif, galat } = await pisahkanTerjual(sb, ids)
  if (galat) return 0

  // Saat diaktifkan lagi, jadwal yang belum terjual (termasuk yang tadi nonaktif) ikut hidup.
  const target = [...hapus, ...nonaktif]
  if (target.length === 0) return 0
  await sb.from('jadwal').update({ status: aktif ? 'aktif' : 'nonaktif' }).in('id', target)
  return target.length
}
