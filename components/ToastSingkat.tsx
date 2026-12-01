'use client'

// components/ToastSingkat.tsx
// Pesan singkat yang muncul di bawah layar lalu HILANG SENDIRI.
//
// Dipakai menggantikan popup "Tersimpan: ..." + tombol BUKA PDF / TUTUP pada
// e-tiket: popup itu menutupi tiket dan membuat pembeli mengira harus menutup
// dulu. Cukup satu kalimat "E-tiket berhasil disimpan" yang menguap sendiri.

import { useEffect } from 'react'

export default function ToastSingkat({
  teks,
  onSelesai,
  durasi = 2600,
}: {
  teks: string
  onSelesai: () => void
  durasi?: number
}) {
  useEffect(() => {
    if (!teks) return
    const timer = setTimeout(onSelesai, durasi)
    return () => clearTimeout(timer)
    // onSelesai sengaja tidak masuk daftar: pemanggil biasanya membuat fungsi
    // baru tiap render, dan itu akan me-reset timer terus-menerus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teks, durasi])

  if (!teks) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="print-hidden fixed left-1/2 -translate-x-1/2 bottom-24 z-50 w-[calc(100%-24px)] max-w-xs pointer-events-none"
    >
      <div className="flex items-center justify-center gap-2 rounded-full bg-green-600 text-white text-xs md:text-sm font-bold px-4 py-2.5 shadow-lg text-center">
        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
        <span className="min-w-0">{teks}</span>
      </div>
    </div>
  )
}
