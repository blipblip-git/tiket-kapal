// lib/boardingBatas.ts
//
// ATURAN MURNI jendela waktu scan boarding — tanpa React, tanpa Supabase.
// Dipisah dari lib/boarding.ts supaya bisa diuji langsung dengan Node
// (lihat scripts/uji-boarding.mjs) dan dipakai halaman /scan maupun /pengaturan.
//
// Kenapa aturan ini ada (kejadian 8 Des 2026):
// /scan dulu hanya menerima tembakan mulai 30 menit sebelum sampai 5 MENIT
// sesudah jam berangkat. Petugas yang baru bisa scan setelah kapal terlambat
// selalu mendapat "Tiket hangus!", boarding tidak tersimpan, dan di laporan
// manifest penumpang tetap "belum boarding" — sehingga tampak seperti scanner
// tidak tersambung padahal scanner sehat (terbukti 23 karakter + Enter,
// 170-262 char/s di halaman uji).

/** Scan boleh dimulai berapa menit SEBELUM jam berangkat. */
export const BUKA_SEBELUM_MENIT_BAWAAN = 30
/** Scan masih diterima berapa menit SESUDAH jam berangkat. */
export const TUTUP_SESUDAH_MENIT_BAWAAN = 120
/** Batas atas kewajaran supaya salah input tidak membuka scan selamanya. */
export const MENIT_MAKSIMAL = 24 * 60

export type BatasBoarding = {
  bukaSebelumMenit: number
  tutupSesudahMenit: number
}

/** Nilai bawaan: 30 menit sebelum s/d 120 menit sesudah jam berangkat. */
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

/** Baris pengaturan -> batas boarding yang siap dipakai. */
export function normalisasiBatas(buka: unknown, tutup: unknown): BatasBoarding {
  return {
    bukaSebelumMenit: rapikanMenit(buka, BUKA_SEBELUM_MENIT_BAWAAN),
    tutupSesudahMenit: rapikanMenit(tutup, TUTUP_SESUDAH_MENIT_BAWAAN),
  }
}

/** Nilai untuk mengisi kolom form pengaturan (selalu berupa teks angka). */
export function batasUntukForm(nilai: unknown, bawaan: number): string {
  const teks = String(nilai ?? '').trim()
  if (teks === '') return String(bawaan)
  return String(rapikanMenit(teks, bawaan))
}

/** Teks ringkas untuk ditampilkan ke petugas. */
export function labelBatasBoarding(batas: BatasBoarding): string {
  return `${batas.bukaSebelumMenit} menit sebelum s/d ${batas.tutupSesudahMenit} menit sesudah jam berangkat`
}

export type StatusJendelaScan = 'boleh' | 'terlalu_awal' | 'terlambat'

/**
 * Keputusan boleh/tidaknya scan berdasarkan selisih menit terhadap jam
 * berangkat (positif = belum berangkat, negatif = sudah lewat).
 */
export function cekJendelaScan(selisihMenit: number, batas: BatasBoarding): StatusJendelaScan {
  // Data waktu aneh (NaN/Infinity) jangan sampai mengunci petugas.
  if (!Number.isFinite(selisihMenit)) return 'boleh'
  if (selisihMenit > batas.bukaSebelumMenit) return 'terlalu_awal'
  if (selisihMenit < -batas.tutupSesudahMenit) return 'terlambat'
  return 'boleh'
}
