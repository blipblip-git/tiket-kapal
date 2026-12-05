// lib/nik.ts
// Aturan NIK (penjualan offline petugas/agen, penjualan online, dan tampilan):
//   - NIK TERSIMPAN UTUH di database (tabel public.pesanan_nik, 16 digit),
//     lewat RPC public.simpan_nik_penumpang() — lihat supabase/nik-aman.sql;
//   - yang DITAMPILKAN / DICETAK selalu versi tersamar:
//       layar  -> 1234XXXXXXXX9012  (4 digit depan & 4 digit belakang)
//       cetak  -> 1234XXXX9012XXXX  (manifest Syahbandar: kelompok ke-2 & ke-4)
//       publik -> XXXXXXXXXXXX9012  (hanya 4 terakhir, e-tiket pembeli)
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
 * NIK versi TERSAMAR LAYAR: 4 digit depan + 8 X + 4 digit belakang.
 * Nilai yang sudah tersamar (mengandung X atau *) tidak ditambah informasinya:
 *   - 1234XXXXXXXX9012 -> apa adanya,
 *   - ****************1234 (data lama) -> XXXXXXXXXXXX1234.
 * Mengembalikan '' kalau tidak ada angka sama sekali.
 */
export function maskNikLayar(nilai: unknown): string {
  const teks = String(nilai ?? '').trim()
  if (!teks) return ''

  const digit = teks.replace(/\D/g, '')

  if (/[*Xx]/.test(teks)) {
    if (/^\d{4}[*Xx]{8}\d{4}$/.test(teks)) return teks
    return 'X'.repeat(Math.max(16 - digit.length, 0)) + digit.slice(-4)
  }

  if (digit.length === PANJANG_NIK) {
    return `${digit.slice(0, 4)}XXXXXXXX${digit.slice(-4)}`
  }

  return 'X'.repeat(Math.max(16 - digit.length, 0)) + digit.slice(-4)
}

/**
 * NIK versi TERSAMAR CETAK (manifest Syahbandar): 1234XXXX9012XXXX.
 * Hanya bisa dibuat dari NIK utuh; kalau yang masuk sudah tersamar layar,
 * dikembalikan apa adanya (digit tengahnya memang sudah tidak diketahui).
 */
export function maskNikCetak(nilai: unknown): string {
  const teks = String(nilai ?? '').trim()
  if (!teks) return ''

  const digit = teks.replace(/\D/g, '')

  if (digit.length === PANJANG_NIK) {
    return `${digit.slice(0, 4)}XXXX${digit.slice(8, 12)}XXXX`
  }

  return maskNikLayar(teks)
}

/**
 * NIK siap simpan ke kolom `pesanan.nik` (versi TERSAMAR LAYAR):
 *   - kosong / belum lengkap -> null (kolom `nik` boleh kosong),
 *   - tepat 16 digit        -> 1234XXXXXXXX9012.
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
