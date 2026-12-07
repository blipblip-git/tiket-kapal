// components/KolomPenumpang.tsx
// Kepala & sel tabel komposisi penumpang untuk SEMUA laporan penjualan
// (admin utama, petugas, agen). Bentuk terbaru (permintaan pemilik, 7 Des 2026):
//
//        DEWASA                          ANAK
//   L  |   P   |   T    |   > 3Th   |   < 3Th   |   T
//
// Arti kolom:
//  • DEWASA : penumpang dewasa. L/P dari isian jenis kelamin saat menjual,
//             T = jumlah seluruh dewasa (termasuk data lama tanpa isian L/P).
//  • ANAK   : SATU grup. > 3Th = anak yang bayar penuh & punya kursi sendiri,
//             < 3Th = bayi/balita (gratis, dipangku). T = jumlah keduanya.
//             Dulu ANAK dan BAYI ditulis sebagai dua kolom terpisah; sekarang
//             digabung supaya kepala tabel semua laporan sama persis.
//
// Kenapa dipusatkan di satu komponen: dulu setiap halaman menulis sendiri
// header & sel DEWASA/ANAK/BAYI, sehingga label dan warnanya berbeda-beda
// antar laporan. Sekarang cukup pakai komponen ini.
import type { HitungPenumpang } from '@/lib/ringkasanPenumpang'

/** Angka yang dicetak pada 6 kolom komposisi penumpang. */
export type AngkaPenumpang = {
  dewasaL: number
  dewasaP: number
  /** Jumlah seluruh dewasa (L + P + data lama tanpa L/P). */
  dewasaT: number
  /** Anak > 3 th (bayar penuh, kursi sendiri). */
  anak: number
  /** Bayi < 3 th (gratis, dipangku) — kolom `< 3Th`. */
  bayi: number
}

/** Jumlah sel yang dihasilkan grup DEWASA + ANAK (untuk colSpan / rowSpan). */
export const JUMLAH_KOLOM_PENUMPANG = 6

/** Susun angka tabel dari penghitung bersama (lib/ringkasanPenumpang). */
export function dariHitung(h: HitungPenumpang): AngkaPenumpang {
  // Dewasa tanpa isian L/P (data lama) digabung ke kolom L supaya L + P = T
  // dan TOTAL PENUMPANG di kotak rekap tetap cocok dengan tabel.
  const dewasaL = h.dewasaL + h.dewasaLain
  return { dewasaL, dewasaP: h.dewasaP, dewasaT: dewasaL + h.dewasaP, anak: h.anak, bayi: h.bayi }
}

/** Baris kepala lapis 1: grup DEWASA (3 kolom) & ANAK (3 kolom). */
export function KepalaGrupPenumpang({ kelas = '' }: { kelas?: string }) {
  return (
    <>
      <th className={kelas} colSpan={3}>DEWASA</th>
      <th className={kelas} colSpan={3}>ANAK</th>
    </>
  )
}

const LABEL_SUB = ['L', 'P', 'T', '> 3Th', '< 3Th', 'T'] as const

/** Baris kepala lapis 2: L | P | T | > 3Th | < 3Th | T. */
export function KepalaSubPenumpang({ kelas = '' }: { kelas?: string }) {
  return (
    <>
      {LABEL_SUB.map((label, idx) => (
        <th key={`${label}-${idx}`} className={kelas}>
          {label}
        </th>
      ))}
    </>
  )
}

/**
 * Enam sel isi tabel: DEWASA (L, P, T) lalu ANAK (> 3Th, < 3Th, T).
 *
 * `kelas` dipakai untuk border/padding tabel pemanggil; warna angka mengikuti
 * aturan laporan lain (dewasa biru, anak kuning, bayi hijau, total hitam).
 */
export function SelPenumpang({
  angka,
  kelas = '',
  rowSpan,
  kelasDewasa = 'font-bold text-blue-700',
  kelasAnak = 'font-bold text-amber-700',
  kelasBayi = 'font-bold text-emerald-700',
  kelasTotal = 'font-bold text-gray-900'
}: {
  angka: AngkaPenumpang
  kelas?: string
  rowSpan?: number
  kelasDewasa?: string
  kelasAnak?: string
  kelasBayi?: string
  kelasTotal?: string
}) {
  const totalAnak = angka.anak + angka.bayi
  const sel = (nilai: number, tambahan: string) => (
    <td rowSpan={rowSpan} className={`${kelas} ${tambahan}`.trim()}>
      {nilai}
    </td>
  )
  return (
    <>
      {sel(angka.dewasaL, kelasDewasa)}
      {sel(angka.dewasaP, kelasDewasa)}
      {sel(angka.dewasaT, kelasDewasa)}
      {sel(angka.anak, kelasAnak)}
      {sel(angka.bayi, kelasBayi)}
      {sel(totalAnak, kelasTotal)}
    </>
  )
}
