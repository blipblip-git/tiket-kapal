'use client'

import { tautanBukaChrome } from '@/lib/bukaChrome'

/**
 * Muncul hanya di HP Android yang browsernya tidak punya Web Bluetooth.
 * Satu ketukan membuka halaman yang sama di Chrome supaya daftar printer
 * Bluetooth (RPP02N) bisa muncul dan tiket bisa dicetak.
 */
export default function BukaDiChrome({ tampil, kunciCari }: { tampil: boolean; kunciCari?: string }) {
  if (!tampil) return null

  return (
    <a
      href={tautanBukaChrome(kunciCari)}
      className="mt-2 flex items-center justify-center gap-2 w-full bg-green-600 hover:bg-green-700 text-white text-sm font-bold px-3 py-2 rounded-lg transition-colors"
    >
      🌐 Buka di Chrome untuk cetak thermal
    </a>
  )
}
