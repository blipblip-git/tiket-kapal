// lib/unduhCsv.ts
// Ekspor data laporan ke file CSV (bisa dibuka Excel / Google Sheets).
//
// Kenapa di browser, bukan endpoint baru:
//  • Semua halaman laporan sudah memegang datanya di memori (array hasil query),
//    jadi tidak perlu ada permintaan tambahan ke server — dan tidak ada data
//    laporan yang perlu dikirim ulang lewat jaringan.
//  • Halaman laporan dipakai Admin Utama/agen di loket: kalau server sedang
//    lambat, unduhan tetap jalan karena datanya sudah ada di layar.
//
// Aturan isi file:
//  • Pemisah koma; nilai yang mengandung koma / kutip / enter dibungkus kutip ganda.
//  • Diawali BOM (\uFEFF) supaya Excel membaca huruf ber-aksen dan "Rp" dengan benar.
//  • Angka ditulis polos (tanpa titik ribuan) supaya bisa langsung di-SUM di Excel.

export type KolomCsv<T> = {
  /** Judul kolom di baris pertama file. */
  judul: string
  /** Ambil satu nilai dari satu baris data. Kosong / null -> sel kosong. */
  nilai: (baris: T) => string | number | null | undefined
}

function selCsv(nilai: string | number | null | undefined): string {
  const teks = nilai === null || nilai === undefined ? '' : String(nilai)
  return /[",\n\r]/.test(teks) ? `"${teks.replace(/"/g, '""')}"` : teks
}

/** Susun isi CSV (tanpa mengunduh). Dipisah supaya mudah diuji. */
export function buatCsv<T>(kolom: KolomCsv<T>[], baris: T[]): string {
  const kepala = kolom.map((k) => selCsv(k.judul)).join(',')
  const isi = baris.map((b) => kolom.map((k) => selCsv(k.nilai(b))).join(','))
  return `\uFEFF${[kepala, ...isi].join('\r\n')}\r\n`
}

/** Buang karakter yang haram di nama file (Windows/macOS/Android). */
export function namaFileAman(nama: string): string {
  const bersih = nama
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return bersih || 'laporan'
}

/** Unduh data sebagai file .csv lewat folder Download browser. */
export function unduhCsv<T>(nama: string, kolom: KolomCsv<T>[], baris: T[]): void {
  if (typeof window === 'undefined') return

  const namaFile = `${namaFileAman(nama)}.csv`
  const blob = new Blob([buatCsv(kolom, baris)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)

  const tautan = document.createElement('a')
  tautan.href = url
  tautan.download = namaFile
  document.body.appendChild(tautan)
  tautan.click()
  tautan.remove()

  // Beri waktu browser memulai unduhan sebelum blob dibebaskan.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
