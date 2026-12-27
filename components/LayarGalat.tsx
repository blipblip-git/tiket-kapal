'use client'

// Layar galat bersama untuk halaman transaksi (pembayaran, e-tiket, jual tiket).
//
// Kenapa ada: dulu tiap halaman menulis sendiri `<p className="text-red-600">
// Error: ...</p>` — teks merah tanpa tombol apa pun. Petugas/agen yang kena
// "Pesanan tidak ditemukan di URL" atau "Data tidak lengkap" harus mengetik
// ulang alamat atau mematikan tab. Layar ini selalu menawarkan dua jalan:
// Muat Ulang, dan Kembali (ke dasbor perannya lewat lib/beranda.ts).

import { berandaSesi } from '@/lib/beranda'

type Props = {
  pesan: string
  /** Aksi tombol Kembali. Default: kembali ke dasbor peran (berandaSesi). */
  onKembali?: () => void
  teksKembali?: string
}

export default function LayarGalat({ pesan, onKembali, teksKembali = 'Kembali' }: Props) {
  function kembali() {
    if (onKembali) {
      onKembali()
      return
    }
    if (typeof window !== 'undefined') window.location.replace(berandaSesi())
  }

  return (
    <div className="min-h-[100dvh] bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
      <p className="text-red-600 font-medium mb-4 max-w-sm">{pesan}</p>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm font-bold hover:bg-blue-700"
        >
          Muat Ulang
        </button>
        <button
          type="button"
          onClick={kembali}
          className="bg-gray-200 text-gray-800 px-4 py-2 rounded-md text-sm font-bold hover:bg-gray-300"
        >
          {teksKembali}
        </button>
      </div>
    </div>
  )
}
