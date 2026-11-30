import SpinWarna from '@/components/SpinWarna'

type Props = {
  /** Tulisan di bawah cincin, misalnya "Memuat jadwal...". */
  teks?: string
  /** true untuk halaman dashboard bertema gelap (Superadmin). */
  gelap?: boolean
}

// Layar tunggu penuh satu halaman (halaman belum siap dirender).
// Rata tengah, memakai cincin 4 warna yang sama dengan indikator lain.
export default function MemuatPenuh({ teks = 'Memuat...', gelap = false }: Props) {
  return (
    <div
      className={`min-h-[100dvh] w-full flex items-center justify-center ${gelap ? 'bg-gray-900' : 'bg-gray-50'}`}
    >
      <SpinWarna gelap={gelap} teks={teks} />
    </div>
  )
}
