// Perapian penulisan teks yang diketik Admin Utama, Petugas, dan Agen.
//
// Tujuan: petugas tidak perlu menekan Shift / Caps Lock hanya untuk membuat
// huruf awal kata jadi kapital. Semua huruf dikecilkan dulu, lalu awal setiap
// kata dikapitalkan:
//   "WAWAN" / "wawan" / "WaWan" -> "Wawan"
//   "budi  santoso"             -> "Budi Santoso"
//
// Singkatan badan usaha (PT, CV, UD, TB, PD) tetap huruf besar supaya nama
// perusahaan tidak berubah jadi "Pt"/"Cv".
//
// Dipakai dua tempat supaya hasilnya selalu sama:
//   1. Saat mengetik (onChange input) — pengguna langsung melihat hasil rapi.
//   2. Saat menyimpan di API — data dari klien lama tetap tersimpan rapi.

const SINGKATAN_BADAN_USAHA = new Set(['pt', 'cv', 'ud', 'tb', 'pd'])

export function keJudul(teks: string): string {
  if (!teks) return ''
  return teks
    .split(' ')
    .map((kata) => {
      if (!kata) return kata
      const kecil = kata.toLowerCase()
      // Singkatan badan usaha boleh diikuti titik: "cv." tetap "CV.".
      if (SINGKATAN_BADAN_USAHA.has(kecil.replace(/[^a-z]/g, ''))) return kata.toUpperCase()
      return kecil.charAt(0).toUpperCase() + kecil.slice(1)
    })
    .join(' ')
}
