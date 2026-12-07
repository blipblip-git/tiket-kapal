'use client'

// components/SaklarToggle.tsx
//
// Saklar geser (on/off) untuk Pusat Kontrol. Satu tampilan untuk semua saklar
// supaya pemilik tidak bingung: hijau = menyala, merah = mati.
// Dipakai di Pusat Kontrol Website (Fee Platform) dan Pusat Kendali Lintasair
// (koneksi penjualan online).

import type { ReactNode } from 'react'

type Props = {
  aktif: boolean
  onUbah: (aktif: boolean) => void
  judul: string
  ket?: ReactNode
  /** Keterangan tambahan di bawah judul, mis. "Tersambung sejak ...". */
  status?: ReactNode
  /** Sedang menyimpan / memuat: tombol dikunci. */
  sibuk?: boolean
  /** Tulisan di sisi tombol saat menyala / mati. */
  labelAktif?: string
  labelMati?: string
}

export default function SaklarToggle({
  aktif,
  onUbah,
  judul,
  ket,
  status,
  sibuk = false,
  labelAktif = 'AKTIF',
  labelMati = 'NONAKTIF',
}: Props) {
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 md:p-5 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-sm md:text-base font-bold text-white">{judul}</h2>
          {ket && <p className="text-xs text-gray-400 mt-1 leading-relaxed">{ket}</p>}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={aktif}
          aria-label={judul}
          disabled={sibuk}
          onClick={() => onUbah(!aktif)}
          className={`relative flex-shrink-0 w-[104px] h-9 rounded-full border transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
            aktif ? 'bg-emerald-600 border-emerald-500' : 'bg-red-700 border-red-600'
          }`}
        >
          <span
            className={`absolute top-1 h-7 w-7 rounded-full bg-white shadow transition-all ${
              aktif ? 'left-[72px]' : 'left-1'
            }`}
          />
          <span
            className={`absolute inset-y-0 flex items-center text-[10px] font-bold text-white ${
              aktif ? 'left-3' : 'right-3'
            }`}
          >
            {sibuk ? '...' : aktif ? labelAktif : labelMati}
          </span>
        </button>
      </div>

      {status && <p className="text-[11px] md:text-xs text-gray-300 border-t border-gray-700 pt-2">{status}</p>}
    </div>
  )
}
