// lib/nik.ts
// Aturan NIK untuk PENJUALAN OFFLINE (petugas loket & agen):
//   - statusnya OPSIONAL untuk sementara karena sistem Syahbandar belum aktif.
//     Kolomnya sudah disiapkan supaya nanti bisa langsung diwajibkan saat
//     manifes penumpang diminta Syahbandar;
//   - kalau diisi, isinya harus tepat 16 digit angka (15/17 digit = salah);
//   - yang disimpan ke database tetap versi tersamar (****************1234),
//     sama seperti penjualan online, supaya nomor KTP tidak tersebar lewat
//     layar petugas, backup data, atau laporan.
//
// Penjualan ONLINE (/form) tidak memakai aturan ini: NIK di sana tetap wajib.

export const PANJANG_NIK = 16

/** Sisakan angka saja dan potong maksimal 16 digit (dipakai saat mengetik). */
export function bersihkanNik(nilai: unknown): string {
  return String(nilai ?? '').replace(/\D/g, '').slice(0, PANJANG_NIK)
}

/**
 * NIK siap simpan:
 *   - kosong / belum lengkap  -> null (kolom `nik` memang boleh kosong),
 *   - tepat 16 digit          -> versi tersamar ****************1234.
 * Kelengkapan NIK yang diisi dicek lebih dulu lewat `pesanNikTidakValid`
 * supaya penjual tidak menyimpan NIK setengah jadi.
 */
export function nikTersamar(nilai: unknown): string | null {
  const bersih = bersihkanNik(nilai)
  if (bersih.length !== PANJANG_NIK) return null
  return `****************${bersih.slice(-4)}`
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
