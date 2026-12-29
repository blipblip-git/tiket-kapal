// lib/manifest.ts
// Pembantu data manifest: menerjemahkan baris RPC/SELECT menjadi BarisManifest
// dan mengambil nama operator untuk kepala manifest.

import { supabase } from './supabase'
import { lengkapiKodeInduk, type BarisManifest } from '@/components/ManifestPenumpang'
import { normalisasiJenisIdentitas } from './nik'

/** Nama operator dari profil pemilik (nama_perusahaan, cadangan: nama). */
export async function petaNamaOperator(
  ids: (string | null | undefined)[]
): Promise<Map<string, string>> {
  const unik = [...new Set(ids.filter(Boolean) as string[])]
  const peta = new Map<string, string>()
  if (unik.length === 0) return peta

  const { data } = await supabase
    .from('profiles')
    .select('id, nama_perusahaan, nama')
    .in('id', unik)

  ;(data || []).forEach((p: any) => {
    const nama = String(p.nama_perusahaan || p.nama || '').trim()
    if (nama) peta.set(String(p.id), nama)
  })
  return peta
}

/**
 * Baris pesanan (hasil RPC manifest maupun SELECT tabel) -> BarisManifest.
 * `kursi` tidak dipakai lagi di manifest, tetapi tetap diterima agar data lama
 * tidak error saat dipetakan.
 */
export function keBarisManifest(p: any): BarisManifest {
  return {
    id: String(p.id),
    nama: String(p.nama_penumpang || p.nama || ''),
    jenis_kelamin: p.jenis_kelamin ? String(p.jenis_kelamin).toUpperCase() : null,
    kode_tiket: String(p.kode_tiket || ''),
    kode_induk: null,
    nomor_hp: p.nomor_hp ? String(p.nomor_hp) : null,
    is_balita: Boolean(p.is_balita),
    // RPC manifest versi lama belum mengirim is_anak; kode ANK- dipakai
    // sebagai penanda cadangan supaya rekap ANAK/BAYI tetap benar.
    is_anak: p.is_balita ? false : p.is_anak !== undefined && p.is_anak !== null
      ? Boolean(p.is_anak)
      : /^ANK-/i.test(String(p.kode_tiket || '')),
    induk_id: p.induk_id ? String(p.induk_id) : null,
    grup_transaksi_id: p.grup_transaksi_id ? String(p.grup_transaksi_id) : null,
    waktu_boarding: p.waktu_boarding || null,
    // NIK / nomor paspor dari RPC manifest SUDAH tersamar (database yang
    // menyamarkan). Database yang belum menjalankan `supabase/nik-aman.sql`
    // -> kolom ini tidak ikut terkirim, jadi nilainya null dan layar
    // menampilkan "-". `jenis_identitas` baru ada setelah
    // `supabase/identitas-paspor.sql`; kalau belum ada, dianggap KTP.
    nik: p.nik ? String(p.nik) : null,
    nik_cetak: p.nik_cetak ? String(p.nik_cetak) : null,
    jenis_identitas: normalisasiJenisIdentitas(p.jenis_identitas),
  }
}

/** Petakan banyak baris sekaligus, lalu isi nomor tiket induk untuk balita. */
export function keDaftarManifest(rows: any[]): BarisManifest[] {
  return lengkapiKodeInduk(rows.map(keBarisManifest))
}

/**
 * Ambil baris manifest dari RPC `publik_manifest_jadwal` per halaman.
 * PostgREST membatasi 1000 baris per permintaan, sedangkan satu pelabuhan
 * bisa memiliki lebih dari itu dalam sehari.
 */
export async function ambilManifestJadwal(
  jadwalIds: string[]
): Promise<{ data: any[]; error: { message: string } | null }> {
  const ukuranHalaman = 1000
  const semua: any[] = []
  if (jadwalIds.length === 0) return { data: semua, error: null }

  for (let offset = 0; offset < 20000; offset += ukuranHalaman) {
    const { data, error } = await supabase.rpc('publik_manifest_jadwal', {
      p_jadwal_ids: jadwalIds,
      p_limit: ukuranHalaman,
      p_offset: offset,
    })
    if (error) return { data: semua, error }
    const baris = data || []
    semua.push(...baris)
    if (baris.length < ukuranHalaman) return { data: semua, error: null }
  }
  return { data: semua, error: null }
}
