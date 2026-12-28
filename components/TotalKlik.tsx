// components/TotalKlik.tsx
// Angka TOTAL pada tabel laporan yang bisa diklik untuk membuka rinciannya.
//
// Permintaan pemilik (28 Des 2026): semua tombol "Rincian"/"Rinci"/"RINCI"
// dihapus. Pengguna cukup mengklik ANGKA TOTAL pada baris (atau barisnya sekali
// klik) untuk masuk ke halaman rincian. Supaya angkanya kelihatan bisa diklik,
// teksnya digarisbawahi putus-putus dan berubah saat kursor lewat.
//
// Karena barisnya juga bisa diklik, klik pada angka WAJIB dihentikan
// (stopPropagation) agar aksi tidak terpanggil dua kali.
import type { ReactNode } from 'react'

/** Kelas baris tabel yang bisa diklik: kursor pointer + highlight saat disorot. */
export const KELAS_BARIS_KLIK = 'cursor-pointer transition-colors hover:bg-blue-50'

/** Versi untuk tabel bertema gelap (dashboard superadmin). */
export const KELAS_BARIS_KLIK_GELAP = 'cursor-pointer transition-colors hover:bg-white/10'

type Props = {
  onClick: () => void
  children: ReactNode
  /** Tooltip + label pembaca layar. */
  judul?: string
  /** Kelas tambahan dari halaman (warna/ukuran mengikuti tabel masing-masing). */
  kelas?: string
}

/** Angka total yang bisa diklik untuk membuka rincian. */
export function TotalKlik({ onClick, children, judul = 'Klik untuk melihat rincian', kelas = '' }: Props) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={judul}
      aria-label={judul}
      className={`w-full cursor-pointer text-right font-bold underline decoration-dotted decoration-1 underline-offset-2 hover:decoration-solid focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${kelas}`}
    >
      {children}
    </button>
  )
}

/** Keterangan kecil di atas tabel: menjelaskan angka total bisa diklik. */
export function PetunjukKlik({ kelas = '' }: { kelas?: string }) {
  return (
    <p className={`text-[9px] md:text-[11px] text-gray-500 ${kelas}`}>
      Klik angka total (atau barisnya) untuk melihat rincian.
    </p>
  )
}
