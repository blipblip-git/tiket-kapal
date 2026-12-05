'use client'

// components/TombolUnduhCsv.tsx
// Tombol "Unduh CSV" untuk halaman laporan.
//
// =====================================================================
// NONAKTIF SEMENTARA (5 Des 2026, permintaan pemilik):
// tombol CSV disembunyikan dari SEMUA halaman laporan karena berkasnya
// "mengganggu dan hasilnya buruk di Excel".
// Penyebab yang sudah pasti: `lib/unduhCsv.ts` memakai pemisah koma DAN
// tidak menulis baris `sep=;`. Excel dengan locale Indonesia memakai
// pemisah daftar ";" sehingga seluruh baris masuk ke SATU kolom.
// Komponen ini TIDAK dihapus dan pemanggilnya (app/laporan,
// app/laporan-bulanan, app/laporan-kasir) TIDAK diubah: cukup ubah
// TAMPILKAN_CSV menjadi true untuk memunculkannya lagi — sebaiknya
// setelah `lib/unduhCsv.ts` diperbaiki (pemisah ";" + baris "sep=;").
// =====================================================================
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

/** Ubah ke true setelah format CSV diperbaiki (lihat catatan di atas). */
const TAMPILKAN_CSV = false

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
  // Nonaktif: tidak merender tombol sama sekali, jadi tidak ada ruang kosong
  // tersisa di kepala laporan.
  if (!TAMPILKAN_CSV) return null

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
