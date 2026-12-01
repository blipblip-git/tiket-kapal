'use client'

// components/PeringatanModal.tsx
// Popup peringatan untuk penjualan OFFLINE (petugas & agen).
// Dipakai saat data wajib belum diisi (mis. Nomor HP) supaya penjual melihat
// peringatan yang jelas, transaksi berhenti, lalu kolom yang kurang langsung
// difokuskan begitu popup ditutup.

import { useEffect } from 'react'

export default function PeringatanModal({
  judul,
  pesan,
  teksTombol = 'OK, Isi Sekarang',
  idFokus,
  onTutup,
}: {
  judul: string
  pesan: string
  teksTombol?: string
  /** id elemen yang difokuskan setelah popup ditutup (mis. input Nomor HP). */
  idFokus?: string
  onTutup: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onTutup()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onTutup])

  const tutupDanFokus = () => {
    onTutup()
    if (!idFokus) return
    // Tunggu popup hilang dulu supaya scrollIntoView tidak berebut layout.
    setTimeout(() => {
      const el = document.getElementById(idFokus) as HTMLInputElement | null
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.focus({ preventScroll: true })
    }, 60)
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="judul-peringatan"
      aria-describedby="isi-peringatan"
      className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xs overflow-hidden">
        <div className="bg-red-600 text-white px-3 py-2.5 text-center flex items-center justify-center gap-1.5">
          <span aria-hidden="true" className="text-sm">⚠️</span>
          <h3 id="judul-peringatan" className="font-bold text-sm">{judul}</h3>
        </div>

        <div className="p-4">
          <p id="isi-peringatan" className="text-xs md:text-sm text-gray-800 text-center font-medium leading-relaxed">
            {pesan}
          </p>
        </div>

        <div className="p-3 bg-gray-50 border-t">
          <button
            type="button"
            onClick={tutupDanFokus}
            className="w-full bg-red-600 text-white py-2 rounded-lg text-xs md:text-sm font-bold hover:bg-red-700 shadow-sm"
          >
            {teksTombol}
          </button>
        </div>
      </div>
    </div>
  )
}
