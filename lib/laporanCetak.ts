// lib/laporanCetak.ts
// Helper kecil untuk bagian cetak (print) semua laporan:
//   - nomor halaman yang ringkas,
//   - kelas kolom uang supaya "Rp 1.000.000" tidak terpotong / turun baris.
//
// Aturan nomor halaman: kalau laporan hanya 1 halaman, cukup "Halaman 1"
// (tidak perlu "dari 1"). Kalau lebih dari 1 halaman baru ditulis lengkap.

export function formatNomorHalaman(nomor: number, total: number): string {
  const halaman = Number.isFinite(nomor) ? Math.max(1, Math.trunc(nomor)) : 1
  const jumlah = Number.isFinite(total) ? Math.max(1, Math.trunc(total)) : 1
  return jumlah > 1 ? `Halaman ${halaman} dari ${jumlah}` : `Halaman ${halaman}`
}

// Kolom nominal: sekarang hanya dipakai lewat className, jadi cukup string.
export const KELAS_UANG = 'text-right whitespace-nowrap tabular-nums'

// Kolom teks yang boleh turun baris (nama daerah, keterangan, dsb).
export const KELAS_TEKS = 'text-left break-words'
