'use client'

// components/JudulCetak.tsx
// Kepala lembar cetak (judul) + catatan satuan uang "Semua angka dalam Rp
// (Rupiah)" yang dipisah, supaya catatan itu bisa ditempel PERSIS di atas
// tabel — bukan melayang di kepala halaman.
//
// Kenapa dipisah (dikeluhkan pemilik, 4 Des 2026):
//  • Versi 1: catatan satuan ditulis sebagai <p> TERPISAH di atas judul. Di
//    layar biasa, tetapi saat disimpan PDF catatan itu melayang sendirian di
//    pojok kanan atas — jauh dari tabel.
//  • Versi 2: catatan ditempel SEBARIS dengan judul. Masih terlalu tinggi:
//    kepala laporan (judul + Daerah/Rute/Tanggal/Dicetak) tingginya 3–5 baris,
//    jadi catatan tetap ±4 cm di atas tabel.
//  • Versi sekarang: judul saja di <JudulCetak>, catatan satuan dipindah ke
//    <SatuanRupiah /> yang WAJIB diletakkan TEPAT di atas <table> (baris
//    terakhir sebelum tabel). Hasil cetak/PDF: tulisan "Semua angka dalam Rp
//    (Rupiah)" menempel di sudut kanan atas tabel.
//
// Untuk <JudulCetak align="left"> (kepala cetak fee per penyewa) catatan satuan
// tetap sebaris dengan judul karena tabelnya langsung menyusul di bawah kepala
// yang hanya 2 baris — posisinya sudah menempel.
export default function JudulCetak({
  children,
  align = 'center',
  kelasJudul = '',
  kelas = ''
}: {
  children: React.ReactNode
  /** 'center' = judul lembar laporan (tengah), 'left' = kepala cetak rata kiri. */
  align?: 'center' | 'left'
  /** Tambahan kelas judul, mis. 'uppercase' atau 'text-lg'. */
  kelasJudul?: string
  /** Tambahan kelas pembungkus, mis. 'mb-6'. */
  kelas?: string
}) {
  // Kepala cetak: judul (boleh lebih dari satu baris) di kiri, satuan di kanan.
  if (align === 'left') {
    return (
      <div className={`flex items-start justify-between gap-3 ${kelas}`}>
        <div className="min-w-0">{children}</div>
        <SatuanRupiah kelas="mt-0.5 mb-0" />
      </div>
    )
  }

  // Lembar laporan: judul pas di tengah halaman. Catatan satuan uang TIDAK di
  // sini — lihat <SatuanRupiah />.
  return <h1 className={`text-xl font-bold text-gray-900 text-center ${kelasJudul} ${kelas}`}>{children}</h1>
}

/**
 * Catatan satuan uang untuk lembar cetak.
 *
 * ATURAN PAKAI: letakkan sebagai elemen TERAKHIR tepat sebelum <table> (setelah
 * blok identitas Daerah/Tanggal/Dicetak). Jangan diletakkan di atas judul —
 * hasil PDF-nya akan melayang jauh dari tabel.
 */
export function SatuanRupiah({ kelas = '' }: { kelas?: string }) {
  return (
    <p className={`text-[9px] md:text-[10px] text-gray-700 text-right whitespace-nowrap leading-tight mb-1 ${kelas}`}>
      Semua angka dalam Rp (Rupiah)
    </p>
  )
}
