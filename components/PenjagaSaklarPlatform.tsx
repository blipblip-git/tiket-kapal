'use client'

// components/PenjagaSaklarPlatform.tsx
//
// Dipasang SEKALI di app/layout.tsx. Tugasnya menjalankan saklar tampilan
// milik pemilik di seluruh aplikasi:
//
//   • Saklar "Fee Platform" mati  -> <body> diberi kelas `.tanpa-fee-platform`
//     dan semua kolom tabel berlabel fee platform ditandai
//     (lib/sembunyiKolomFee.ts). CSS di app/globals.css yang menyembunyikan,
//     jadi saat saklar dinyalakan lagi kolom langsung tampil kembali.
//   • Selama saklar mati, tabel dipantau (MutationObserver) supaya kolom fee
//     platform yang baru dirender (ganti tanggal / buka rincian / ganti kanal)
//     ikut tersembunyi tanpa perlu ubah satu pun halaman laporan.
//
// Komponen ini tidak menampilkan apa pun (return null).

import { useEffect } from 'react'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { KELAS_TANPA_FEE, tandaiKolomFeePlatform } from '@/lib/sembunyiKolomFee'

export default function PenjagaSaklarPlatform() {
  const { feeTampil, muat } = useSaklarPlatform()

  useEffect(() => {
    if (typeof document === 'undefined') return
    // Selama saklar belum terbaca, jangan menyembunyikan apa pun.
    if (!muat) return

    const body = document.body

    if (feeTampil) {
      body.classList.remove(KELAS_TANPA_FEE)
      return
    }

    body.classList.add(KELAS_TANPA_FEE)
    tandaiKolomFeePlatform(body)

    // Tabel laporan sering dirender ulang (ganti tanggal, buka rincian,
    // pindah kanal). Pantau dan tandai ulang, ditahan 150 ms supaya tidak
    // bekerja berulang saat React menulis banyak baris sekaligus.
    let jeda: ReturnType<typeof setTimeout> | null = null
    const pantau = () => {
      if (jeda) return
      jeda = setTimeout(() => {
        jeda = null
        tandaiKolomFeePlatform(body)
      }, 150)
    }

    const pengamat = new MutationObserver(pantau)
    pengamat.observe(body, { childList: true, subtree: true })

    return () => {
      pengamat.disconnect()
      if (jeda) clearTimeout(jeda)
    }
  }, [feeTampil, muat])

  return null
}
