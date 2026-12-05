// lib/kodePenumpang.ts
// Satu pintu untuk kode penumpang yang dicetak di samping nama:
//   L = laki-laki, P = perempuan, B = balita.
// Kode ini harus SAMA dengan kolom manifest kapal, jadi semua tempat yang
// mencetak/menampilkan nama penumpang (e-tiket, cetak ulang, thermal, cek
// tiket) memakai fungsi di file ini - bukan menulis (L)/(P)/(B) sendiri.

export type DataKodePenumpang = {
  jenis_kelamin?: string | null
  is_balita?: boolean | null
  is_anak?: boolean | null
}

/**
 * Kode untuk satu penumpang.
 * Balita selalu 'B' (kolom manifest balita), dewasa 'L'/'P', dan data lama
 * yang jenis_kelamin-nya kosong menghasilkan '' supaya tidak mencetak "(null)".
 *
 * ANAK (> 3 th) tetap memakai kode L/P karena di kapal ia duduk di kursi
 * sendiri seperti penumpang lain; bedanya hanya pada tulisan "ANAK" di
 * e-tiket/manifest dan kode tiket berawalan ANK-.
 */
export function kodePenumpang(data: DataKodePenumpang): 'L' | 'P' | 'B' | '' {
  if (data.is_balita) return 'B'
  const jk = String(data.jenis_kelamin || '').trim().toUpperCase()
  return jk === 'L' || jk === 'P' ? jk : ''
}

/** Kategori umur penumpang: dewasa / anak (> 3 th) / bayi (< 3 th). */
export type KategoriPenumpang = 'dewasa' | 'anak' | 'bayi'

export function kategoriPenumpang(data: DataKodePenumpang): KategoriPenumpang {
  if (data.is_balita) return 'bayi'
  if (data.is_anak) return 'anak'
  return 'dewasa'
}

/** Tulisan kategori untuk e-tiket, manifest, dan laporan. */
export function labelKategoriPenumpang(kategori: KategoriPenumpang): 'DEWASA' | 'ANAK' | 'BAYI' {
  if (kategori === 'bayi') return 'BAYI'
  if (kategori === 'anak') return 'ANAK'
  return 'DEWASA'
}

/** "Wawan (L)" — nama apa adanya, kode hanya ditambahkan kalau ada. */
export function namaBerkode(nama: string, data: DataKodePenumpang): string {
  const kode = kodePenumpang(data)
  const bersih = String(nama || '').trim()
  return kode ? `${bersih} (${kode})` : bersih
}

/**
 * Daftar nama balita -> "Budi (B), Ani (B)".
 * Baris balita tidak punya kursi, jadi kode 'B' yang membedakannya dari
 * penumpang dewasa saat petugas membaca tiket.
 */
export function daftarBalitaBerkode(daftar: string[] | null | undefined): string {
  return (daftar || [])
    .map((nama) => namaBerkode(nama, { is_balita: true }))
    .filter((nama) => nama.length > 0)
    .join(', ')
}
