'use client'

// components/TombolUnduhCsv.tsx
// Tombol "Unduh CSV" untuk halaman laporan.
//
// ATURAN PAKAI:
//   <TombolUnduhCsv
//     nama={`laporan-${tanggal}`}            <- tanpa ".csv"
//     kolom={[{ judul: 'Tanggal', nilai: (b) => b.tanggal }]}
//     baris={baris}
//   />
//
// Tombol ini otomatis:
//  • hilang saat halaman dicetak / disimpan PDF (class `print:hidden`),
//  • mati kalau tidak ada baris (tidak menghasilkan file kosong),
//  • menampilkan jumlah baris supaya pengguna tahu isinya.

import { unduhCsv, type KolomCsv } from '@/lib/unduhCsv'

export default function TombolUnduhCsv<T>({
  nama,
  kolom,
  baris,
  kelas = '',
  teks = 'Unduh CSV',
}: {
  /** Nama file tanpa ".csv". */
  nama: string
  kolom: KolomCsv<T>[]
  baris: T[]
  /** Tambahan kelas Tailwind (mis. 'ml-2'). */
  kelas?: string
  /** Ganti tulisan tombol bila perlu. */
  teks?: string
}) {
  const jumlah = baris?.length || 0

  return (
    <button
      type="button"
      onClick={() => unduhCsv(nama, kolom, baris)}
      disabled={jumlah === 0}
      title={jumlah === 0 ? 'Belum ada data untuk diunduh' : `Unduh ${jumlah} baris ke Excel (CSV)`}
      className={`print:hidden inline-flex items-center gap-1 rounded border border-gray-300 bg-gray-100 px-2 py-1 text-[10px] md:text-xs font-bold text-gray-700 hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed ${kelas}`}
    >
      <span aria-hidden="true">&#8595;</span>
      {teks}
      {jumlah > 0 ? <span className="font-normal text-gray-500">({jumlah})</span> : null}
    </button>
  )
}
