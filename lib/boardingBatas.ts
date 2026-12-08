// lib/boardingBatas.ts
//
// ATURAN MURNI jendela waktu scan boarding — tanpa React, tanpa Supabase.
// Dipisah dari lib/boarding.ts supaya bisa diuji langsung dengan Node
// (lihat scripts/uji-boarding.mjs) dan dipakai halaman /scan maupun /pengaturan.
//
// ATURAN PEMILIK KAPAL — JANGAN DIUBAH TANPA IZIN:
//   * Scan dibuka 30 menit SEBELUM jam berangkat (boleh diatur).
//   * Toleransi boarding MAKSIMAL 5 MENIT sesudah jam berangkat.
//     Angka lebih besar (mis. 120 menit) DITOLAK dan dipaksa turun ke 5,
//     baik oleh kode ini maupun oleh check constraint di database.
//
// Jadi kalau penumpang discan setelah jam berangkat + 5 menit, boarding-nya
// MEMANG ditolak — itu aturan, bukan kerusakan. Yang dulu salah (kejadian
// 8 Des 2026) adalah CARA /scan menolak: pesannya "Tiket hangus!" dan semua
// kegagalan (sesi habis, RLS, jaringan) tampil sebagai "Tiket tidak
// ditemukan", sehingga petugas mengira scanner rusak padahal scanner sehat
// (terbukti 23 karakter + Enter, 170-262 char/s di halaman uji).

/** Scan boleh dimulai berapa menit SEBELUM jam berangkat. */
export const BUKA_SEBELUM_MENIT_BAWAAN = 30
/** Scan masih diterima berapa menit SESUDAH jam berangkat (aturan pemilik). */
export const TUTUP_SESUDAH_MENIT_BAWAAN = 5
/**
 * BATAS KERAS toleransi sesudah jam berangkat. Nilai dari database/form di
 * atas angka ini selalu dipaksa turun ke sini. Kalau suatu saat aturan
 * berubah, ubah angka ini DAN check constraint di
 * supabase/boarding-toleransi.sql.
 */
export const TUTUP_SESUDAH_MENIT_MAKS = 5
/** Batas atas kewajaran "dibuka sebelum" supaya salah input tidak membuka selamanya. */
export const MENIT_MAKSIMAL = 24 * 60

export type BatasBoarding = {
  bukaSebelumMenit: number
  tutupSesudahMenit: number
}

/** Nilai bawaan: 30 menit sebelum s/d 5 menit sesudah jam berangkat. */
export const BATAS_BOARDING_BAWAAN: BatasBoarding = {
  bukaSebelumMenit: BUKA_SEBELUM_MENIT_BAWAAN,
  tutupSesudahMenit: TUTUP_SESUDAH_MENIT_BAWAAN,
}

/**
 * Ubah nilai dari database/form menjadi menit yang sehat.
 * Kosong / bukan angka -> nilai bawaan. Di luar batas -> batas terdekat.
 */
export function rapikanMenit(
  nilai: unknown,
  bawaan: number,
  min = 0,
  maks = MENIT_MAKSIMAL
): number {
  const teks = String(nilai ?? '').trim()
  if (teks === '') return bawaan

  const angka = Number(teks)
  if (!Number.isFinite(angka)) return bawaan

  const bulat = Math.round(angka)
  if (bulat < min) return min
  if (bulat > maks) return maks
  return bulat
}

/**
 * Baris pengaturan -> batas boarding yang siap dipakai.
 * Toleransi sesudah berangkat SELALU dipotong ke TUTUP_SESUDAH_MENIT_MAKS,
 * jadi nilai lama di database (mis. 120) tidak bisa memperpanjang boarding.
 */
export function normalisasiBatas(buka: unknown, tutup: unknown): BatasBoarding {
  return {
    bukaSebelumMenit: rapikanMenit(buka, BUKA_SEBELUM_MENIT_BAWAAN, 0, MENIT_MAKSIMAL),
    tutupSesudahMenit: rapikanMenit(tutup, TUTUP_SESUDAH_MENIT_BAWAAN, 0, TUTUP_SESUDAH_MENIT_MAKS),
  }
}

/** Nilai untuk mengisi kolom form pengaturan (selalu berupa teks angka). */
export function batasUntukForm(
  nilai: unknown,
  bawaan: number,
  maks: number = MENIT_MAKSIMAL
): string {
  const teks = String(nilai ?? '').trim()
  if (teks === '') return String(bawaan)
  return String(rapikanMenit(teks, bawaan, 0, maks))
}

/** Teks ringkas untuk ditampilkan ke petugas. */
export function labelBatasBoarding(batas: BatasBoarding): string {
  return `${batas.bukaSebelumMenit} menit sebelum s/d ${batas.tutupSesudahMenit} menit sesudah jam berangkat`
}

export type StatusJendelaScan = 'boleh' | 'terlalu_awal' | 'terlambat'

/**
 * Keputusan boleh/tidaknya scan berdasarkan selisih menit terhadap jam
 * berangkat (positif = belum berangkat, negatif = sudah lewat).
 *
 * Toleransi sesudah berangkat dijaga di sini juga (maksimal 5 menit), supaya
 * walaupun database masih menyimpan angka lama 120, boarding tetap ditolak
 * setelah lewat 5 menit.
 */
export function cekJendelaScan(selisihMenit: number, batas: BatasBoarding): StatusJendelaScan {
  // Data waktu aneh (NaN/Infinity) jangan sampai mengunci petugas.
  if (!Number.isFinite(selisihMenit)) return 'boleh'

  const buka = Number.isFinite(batas.bukaSebelumMenit)
    ? Math.max(Math.round(batas.bukaSebelumMenit), 0)
    : BUKA_SEBELUM_MENIT_BAWAAN

  const tutupMentah = Number.isFinite(batas.tutupSesudahMenit)
    ? Math.round(batas.tutupSesudahMenit)
    : TUTUP_SESUDAH_MENIT_BAWAAN
  const tutup = Math.min(Math.max(tutupMentah, 0), TUTUP_SESUDAH_MENIT_MAKS)

  if (selisihMenit > buka) return 'terlalu_awal'
  if (selisihMenit < -tutup) return 'terlambat'
  return 'boleh'
}
