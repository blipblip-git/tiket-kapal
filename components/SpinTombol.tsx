// Tulisan "Memproses..." di dalam tombol, lengkap dengan cincin berputar.
//
// Tanpa komponen ini tiap tombol menulis teks statis, jadi saat menunggu
// pengguna tidak melihat tanda apa pun. Cincinnya sama dengan SpinWarna yang
// dipakai untuk memuat halaman.

import SpinWarna from '@/components/SpinWarna'

type Props = {
  /** Tulisan status, misalnya "Memproses...", "Menyimpan...", "Menghapus...". */
  teks: string
}

export default function SpinTombol({ teks }: Props) {
  return (
    <span className="inline-flex items-center justify-center gap-2">
      <SpinWarna ukuran={14} />
      {teks}
    </span>
  )
}
