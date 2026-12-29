// lib/nikSimpan.ts
// Menyimpan NIK / NOMOR PASPOR UTUH ke tabel tertutup public.pesanan_nik lewat
// RPC public.simpan_nik_penumpang() — satu-satunya jalan menulis data identitas
// utuh. Sejak 29 Des 2026 paspor ikut disimpan di sini (kolom `jenis`),
// lihat supabase/identitas-paspor.sql.
//
// Kenapa dipisah dari lib/nik.ts: lib/nik.ts hanya berisi fungsi murni (dipakai
// uji node tanpa browser), sedangkan berkas ini butuh klien Supabase.
//
// Gagal menyimpan identitas utuh TIDAK boleh menggagalkan transaksi: versi
// tersamar tetap tersimpan di kolom `pesanan.nik`, dan versi utuh bisa menyusul
// setelah SQL (supabase/nik-aman.sql + supabase/identitas-paspor.sql) dijalankan
// di database itu.

import { supabase } from './supabase'
import { identitasUtuh, normalisasiJenisIdentitas, type JenisIdentitas } from './nik'

export type NikPerPesanan = { id: string; nik?: string | null; jenis?: string | null }

/**
 * Simpan identitas utuh (NIK 16 digit atau nomor paspor) untuk baris pesanan
 * yang sudah ada. Mengembalikan jumlah baris yang benar-benar tersimpan
 * (0 kalau semua gagal).
 */
export async function simpanNikUtuh(daftar: NikPerPesanan[]): Promise<number> {
  const isi = daftar
    .map((d) => {
      const jenis = normalisasiJenisIdentitas(d.jenis)
      return { id: String(d.id || ''), jenis, nik: identitasUtuh(jenis, d.nik) }
    })
    .filter((d): d is { id: string; jenis: JenisIdentitas; nik: string } => Boolean(d.id && d.nik))

  if (isi.length === 0) return 0

  try {
    const { data, error } = await supabase.rpc('simpan_nik_penumpang', { p_daftar: isi })
    if (error) {
      console.error('Gagal simpan NIK utuh:', error.message)
      return 0
    }
    return Number(data) || 0
  } catch (err) {
    console.error('Gagal simpan NIK utuh:', err)
    return 0
  }
}
