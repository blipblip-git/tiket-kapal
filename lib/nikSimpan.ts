// lib/nikSimpan.ts
// Menyimpan NIK UTUH ke tabel tertutup public.pesanan_nik lewat RPC
// public.simpan_nik_penumpang() — satu-satunya jalan menulis NIK utuh.
//
// Kenapa dipisah dari lib/nik.ts: lib/nik.ts hanya berisi fungsi murni (dipakai
// uji node tanpa browser), sedangkan berkas ini butuh klien Supabase.
//
// Gagal menyimpan NIK utuh TIDAK boleh menggagalkan transaksi: NIK versi
// tersamar tetap tersimpan di kolom `pesanan.nik`, dan NIK utuh bisa menyusul
// (mis. database demo yang belum menjalankan supabase/nik-aman.sql).

import { supabase } from './supabase'
import { nikUtuh } from './nik'

export type NikPerPesanan = { id: string; nik?: string | null }

/**
 * Simpan NIK utuh untuk baris pesanan yang sudah ada.
 * Mengembalikan jumlah baris yang benar-benar tersimpan (0 kalau semua gagal).
 */
export async function simpanNikUtuh(daftar: NikPerPesanan[]): Promise<number> {
  const isi = daftar
    .map((d) => ({ id: String(d.id || ''), nik: nikUtuh(d.nik) }))
    .filter((d): d is { id: string; nik: string } => Boolean(d.id && d.nik))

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
