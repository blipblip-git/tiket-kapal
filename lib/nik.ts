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
//
// SEJAK 29 DES 2026 ada JENIS IDENTITAS (permintaan pemilik):
//   - 'ktp'    -> NIK 16 digit angka (aturan lama, TIDAK dilonggarkan);
//   - 'paspor' -> nomor paspor penumpang warga negara asing: 6–9 karakter
//                 huruf besar + angka (ICAO Doc 9303: nomor dokumen maksimal
//                 9 karakter alfanumerik). Contoh: A1234567.
// Isiannya TETAP SATU KOLOM ("No. Identitas") dengan pilihan jenis, bukan dua
// kolom terpisah, supaya tidak ada kolom yang selalu kosong. Versi tersamar
// paspor: A1****67 (2 karakter awal + bintang + 2 karakter akhir).


export const PANJANG_NIK = 16

/** Panjang nomor paspor: 6–9 karakter (ICAO Doc 9303). */
export const PANJANG_PASPOR_MIN = 6
export const PANJANG_PASPOR_MAKS = 9

export type JenisIdentitas = 'ktp' | 'paspor'

/** 'paspor' hanya kalau isinya memang 'paspor'; selain itu 'ktp' (bawaan). */
export function normalisasiJenisIdentitas(nilai: unknown): JenisIdentitas {
  return String(nilai ?? '').trim().toLowerCase() === 'paspor' ? 'paspor' : 'ktp'
}

/** Huruf besar + angka saja, maksimal 9 karakter (dipakai saat mengetik paspor). */
export function bersihkanPaspor(nilai: unknown): string {
  return String(nilai ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PANJANG_PASPOR_MAKS)
}

/** Nomor identitas bersih sesuai jenisnya (NIK angka / paspor alfanumerik). */
export function bersihkanIdentitas(jenis: unknown, nilai: unknown): string {
  return normalisasiJenisIdentitas(jenis) === 'paspor' ? bersihkanPaspor(nilai) : bersihkanNik(nilai)
}

/** Nomor paspor sah: 6–9 karakter A–Z0–9, atau null kalau belum sah. */
export function pasporUtuh(nilai: unknown): string | null {
  const bersih = bersihkanPaspor(nilai)
  return /^[A-Z0-9]{6,9}$/.test(bersih) ? bersih : null
}

/** Identitas utuh sesuai jenisnya (NIK 16 digit / paspor 6–9), atau null. */
export function identitasUtuh(jenis: unknown, nilai: unknown): string | null {
  return normalisasiJenisIdentitas(jenis) === 'paspor' ? pasporUtuh(nilai) : nikUtuh(nilai)
}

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

  // Nomor paspor (mengandung huruf / sudah tersamar A1****67) tidak boleh
  // diperlakukan sebagai NIK — tanpa ini ekornya jadi "XXXX...4567".
  if (tampakNomorPaspor(teks)) return maskPaspor(teks)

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

/**
 * Apakah teks ini nomor paspor (bukan NIK)?
 *
 * Dipakai `maskNikLayar` untuk pemanggil lama yang belum tahu jenis identitas:
 *  - NIK asli hanya angka; NIK tersamar hanya angka + X (1234XXXX5678XXXX);
 *  - paspor selalu berisi huruf/angka, dan versi tersamarnya memakai '*'.
 * NIK asli tidak pernah mengandung huruf, jadi keberadaan huruf (atau tanda
 * '*') sudah cukup untuk mengenali paspor.
 */
function tampakNomorPaspor(teks: string): boolean {
  if (/^\d{4}[*Xx]{4}\d{4}[*Xx]{4}$/.test(teks)) return false
  if (/^\d{4}[*Xx]{8}\d{4}$/.test(teks)) return false
  if (/^[*Xx\d]+$/.test(teks)) return false
  return /[A-Za-z]/.test(teks) || /\*/.test(teks)
}

/**
 * Samaran nomor paspor untuk layar & cetak: 2 karakter awal + bintang +
 * 2 karakter akhir  ->  A1234567 menjadi A1****67.
 * Nilai yang sudah tersamar (A1****67) dikembalikan apa adanya.
 * Nilai sangat pendek (< 5 karakter) disamarkan sebagian supaya tidak bocor.
 */
export function maskPaspor(nilai: unknown): string {
  const teks = String(nilai ?? '').trim().toUpperCase()
  if (!teks) return ''
  if (/^[A-Z0-9]{2}\*+[A-Z0-9]{2}$/.test(teks)) return teks

  const bersih = teks.replace(/[^A-Z0-9]/g, '')
  if (!bersih) return ''
  if (bersih.length < 5) return `${bersih.slice(0, 1)}${'*'.repeat(Math.max(bersih.length - 1, 0))}`
  return `${bersih.slice(0, 2)}${'*'.repeat(bersih.length - 4)}${bersih.slice(-2)}`
}

/**
 * Samaran identitas untuk layar & cetak sesuai jenisnya:
 *   - 'ktp'    -> 1234XXXX5678XXXX (lihat maskNikLayar)
 *   - 'paspor' -> A1****67
 */
export function maskIdentitas(nilai: unknown, jenis: unknown = 'ktp'): string {
  return normalisasiJenisIdentitas(jenis) === 'paspor' ? maskPaspor(nilai) : maskNikLayar(nilai)
}

/**
 * Identitas siap simpan ke kolom `pesanan.nik` (versi TERSAMAR), atau null:
 *   - kosong / belum sah -> null (jalur offline boleh kosong),
 *   - KTP 16 digit       -> 1234XXXX5678XXXX,
 *   - paspor 6–9 karakter -> A1****67.
 */
export function identitasTersamar(jenis: unknown, nilai: unknown): string | null {
  const utuh = identitasUtuh(jenis, nilai)
  if (!utuh) return null
  return maskIdentitas(utuh, jenis)
}

/**
 * Pesan galat bila identitas diisi tetapi tidak sah menurut jenisnya.
 * Kosong = boleh (opsional, jalur offline) -> tidak ada pesan.
 * NIK tetap WAJIB tepat 16 digit angka; paspor 6–9 karakter huruf/angka.
 */
export function pesanIdentitasTidakValid(jenis: unknown, nilai: unknown, sebutan: string): string | null {
  if (normalisasiJenisIdentitas(jenis) === 'paspor') {
    const bersih = bersihkanPaspor(nilai)
    if (!bersih || /^[A-Z0-9]{6,9}$/.test(bersih)) return null
    return (
      `No. Paspor ${sebutan} harus ${PANJANG_PASPOR_MIN}–${PANJANG_PASPOR_MAKS} karakter huruf/angka ` +
      `(sekarang ${bersih.length} karakter). Contoh: A1234567.`
    )
  }
  return pesanNikTidakValid(nilai, sebutan)
}
