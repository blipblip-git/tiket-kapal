'use client'

// components/JudulCetak.tsx
// Satu baris judul untuk lembar cetak: judul di tengah (atau rata kiri) dan
// satuan uang "Semua angka dalam Rp (Rupiah)" di KANAN pada BARIS YANG SAMA.
//
// Kenapa dibuat: dulu catatan satuan ditulis sebagai <p> TERPISAH di atas
// judul. Di layar kelihatan biasa, tetapi begitu disimpan PDF / dicetak
// catatannya melayang sendirian di pojok kanan atas — jauh dari judul dan
// tabel (dikeluhkan pemilik 4 Des 2026). Untuk lembar cetak, JANGAN menaruh
// catatan satuan di luar komponen ini.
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
  const satuan = 'text-[9px] md:text-[10px] text-gray-700 text-right whitespace-nowrap'

  // Kepala cetak: judul (boleh lebih dari satu baris) di kiri, satuan di kanan.
  if (align === 'left') {
    return (
      <div className={`flex items-start justify-between gap-3 ${kelas}`}>
        <div className="min-w-0">{children}</div>
        <span className={satuan}>Semua angka dalam Rp (Rupiah)</span>
      </div>
    )
  }

  // Lembar laporan: judul pas di tengah halaman, satuan menempel di kanan.
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-2 ${kelas}`}>
      <span aria-hidden="true">&nbsp;</span>
      <h1 className={`text-xl font-bold text-gray-900 text-center ${kelasJudul}`}>{children}</h1>
      <span className={satuan}>Semua angka dalam Rp (Rupiah)</span>
    </div>
  )
}
