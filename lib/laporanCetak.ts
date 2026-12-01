// lib/laporanCetak.ts
// Helper kecil untuk bagian cetak (print) semua laporan:
//   - nomor halaman yang ringkas,
//   - kelas kolom uang supaya "Rp 1.000.000" tidak terpotong / turun baris.
//
// Aturan nomor halaman: TULIS ANGKANYA SAJA ("1", "2", "3", ...).
// Alasannya: kalau jumlah halaman dihitung dari data lalu ternyata tabel
// terpotong di printer, tulisan "dari 2" jadi salah. Angka urut tidak pernah
// berbohong: halaman pertama = 1, berikutnya 2, dst.

export function formatNomorHalaman(nomor: number): string {
  const halaman = Number.isFinite(nomor) ? Math.max(1, Math.trunc(nomor)) : 1
  return String(halaman)
}

// Kolom nominal: sekarang hanya dipakai lewat className, jadi cukup string.
export const KELAS_UANG = 'text-right whitespace-nowrap tabular-nums'

// Kolom teks yang boleh turun baris (nama daerah, keterangan, dsb).
export const KELAS_TEKS = 'text-left break-words'
