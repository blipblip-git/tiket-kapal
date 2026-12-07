// lib/nik.ts
// Aturan NIK (penjualan offline petugas/agen, penjualan online, dan tampilan):
//   - NIK TERSIMPAN UTUH di database (tabel public.pesanan_nik, 16 digit),
//     lewat RPC public.simpan_nik_penumpang() — lihat supabase/nik-aman.sql;
//   - yang DITAMPILKAN / DICETAK selalu versi tersamar:
//       layar  -> 1234XXXX5678XXXX  (4 digit awal & 4 digit tengah)
//       cetak  -> 1234XXXX5678XXXX  (manifest Syahbandar: format yang sama)
//       publik -> XXXXXXXXXXXX5678  (hanya 4 terakhir, e-tiket pembeli)
//     Format 4-4-4-4 ini permintaan pemilik (8 Des 2026). Format lama
//     (1234XXXXXXXX5678) tetap DIBACA apa adanya supaya data tersimpan lama
//     tidak berubah saat ditampilkan.
//   - hanya Superadmin yang boleh membuka NIK utuh, dan setiap pembukaan
//     tercatat di audit_log (API /api/superadmin/nik-asli).
//
// Kolom `pesanan.nik` menyimpan versi TERSAMAR LAYAR, jadi layar/laporan yang
// sudah ada tidak pernah menerima NIK mentah — termasuk lewat backup data.
//
// Kolom NIK offline statusnya OPSIONAL (sistem Syahbandar belum aktif penuh):
// kosong boleh, tetapi kalau diisi harus tepat 16 digit angka.


export const PANJANG_NIK = 16

/** Sisakan angka saja dan potong maksimal 16 digit (dipakai saat mengetik). */
export function bersihkanNik(nilai: unknown): string {
  return String(nilai ?? '').replace(/\D/g, '').slice(0, PANJANG_NIK)
}

/** NIK utuh 16 digit, atau null kalau belum lengkap. */
export function nikUtuh(nilai: unknown): string | null {
  const bersih = bersihkanNik(nilai)
  return bersih.length === PANJANG_NIK ? bersih : null
}

/**
 * NIK versi TERSAMAR LAYAR: 4 digit awal + XXXX + 4 digit tengah (ke-9..12) +
 * XXXX  ->  1234XXXX5678XXXX.
 *
 * Nilai yang sudah tersamar (mengandung X atau *) tidak ditambah informasinya:
 *   - 1234XXXX5678XXXX (format sekarang) -> apa adanya,
 *   - 1234XXXXXXXX5678 (format lama)     -> apa adanya (data tersimpan lama),
 *   - ****************1234 (data lama)   -> XXXXXXXXXXXX1234.
 * Mengembalikan '' kalau tidak ada angka sama sekali.
 */
export function maskNikLayar(nilai: unknown): string {
  const teks = String(nilai ?? '').trim()
  if (!teks) return ''

  const digit = teks.replace(/\D/g, '')

  if (/[*Xx]/.test(teks)) {
    if (/^\d{4}[*Xx]{4}\d{4}[*Xx]{4}$/.test(teks)) return teks
    if (/^\d{4}[*Xx]{8}\d{4}$/.test(teks)) return teks
    return 'X'.repeat(Math.max(16 - digit.length, 0)) + digit.slice(-4)
  }

  if (digit.length === PANJANG_NIK) {
    return `${digit.slice(0, 4)}XXXX${digit.slice(8, 12)}XXXX`
  }

  return 'X'.repeat(Math.max(16 - digit.length, 0)) + digit.slice(-4)
}

/**
 * NIK versi TERSAMAR CETAK (manifest Syahbandar): 1234XXXX5678XXXX.
 * Sejak 8 Des 2026 format layar & cetak SAMA, jadi fungsi ini tinggal
 * memanggil maskNikLayar (dipertahankan supaya pemanggil lama tetap jalan).
 */
export function maskNikCetak(nilai: unknown): string {
  return maskNikLayar(nilai)
}

/**
 * NIK siap simpan ke kolom `pesanan.nik` (versi TERSAMAR LAYAR):
 *   - kosong / belum lengkap -> null (kolom `nik` boleh kosong),
 *   - tepat 16 digit        -> 1234XXXX5678XXXX.
 * Kelengkapan NIK yang diisi dicek lebih dulu lewat `pesanNikTidakValid`
 * supaya penjual tidak menyimpan NIK setengah jadi.
 */
export function nikTersamar(nilai: unknown): string | null {
  const bersih = bersihkanNik(nilai)
  if (bersih.length !== PANJANG_NIK) return null
  return maskNikLayar(bersih)
}


/**
 * Pesan galat bila NIK diisi tetapi tidak 16 digit.
 * NIK kosong = boleh (opsional) -> tidak ada pesan.
 */
export function pesanNikTidakValid(nilai: unknown, sebutan: string): string | null {
  const bersih = bersihkanNik(nilai)
  if (!bersih || bersih.length === PANJANG_NIK) return null
  return `NIK ${sebutan} harus 16 digit angka (sekarang ${bersih.length} digit). Kalau belum ada KTP, kosongkan saja kolom NIK-nya.`
}

/**
 * Pesan galat untuk Nomor HP penjualan offline.
 * Nomor HP WAJIB: transaksi tidak boleh diproses kalau kosong.
 */
export function pesanNomorHpWajib(nilai: unknown): string | null {
  const digit = String(nilai ?? '').replace(/\D/g, '')
  if (!digit) return 'Nomor HP pembeli belum diisi. Transaksi offline tidak bisa diproses tanpa nomor HP.'
  if (digit.length < 8 || digit.length > 15) {
    return `Nomor HP yang diisi ${digit.length} digit. Nomor HP harus 8–15 digit angka.`
  }
  return null
}
