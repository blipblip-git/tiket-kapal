'use client'

import { useEffect, useRef } from 'react'
import { tautanBukaChrome } from '@/lib/bukaChrome'

/**
 * Muncul hanya di HP Android yang browsernya tidak punya Web Bluetooth.
 * Satu ketukan membuka halaman yang sama di Chrome supaya daftar printer
 * Bluetooth (RPP02N) bisa muncul dan tiket bisa dicetak.
 */
export default function BukaDiChrome({ tampil, kunciCari }: { tampil: boolean; kunciCari?: string }) {
  const ref = useRef<HTMLAnchorElement>(null)

  // Begitu tombol muncul, gulirkan layar ke tombolnya supaya tidak
  // tertinggal di bawah saat petugas baru menekan "Cetak Thermal".
  useEffect(() => {
    if (tampil) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [tampil])

  if (!tampil) return null

  return (
    <a
      ref={ref}
      href={tautanBukaChrome(kunciCari)}
      className="mt-2 flex items-center justify-center gap-2 w-full bg-green-600 hover:bg-green-700 text-white text-sm font-bold px-3 py-2 rounded-lg transition-colors"
    >
      🌐 Buka di Chrome untuk cetak thermal
    </a>
  )
}
