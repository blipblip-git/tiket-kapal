'use client'

// components/CubitZoom.tsx
// Cubit (pinch) untuk memperbesar / memperkecil tampilan SEMUA halaman laporan.
// Dipasang sekali di app/layout.tsx, aktif hanya di alamat laporan
// (/laporan…, /laporan-*, /agen/laporan, /rekap-bagi-hasil…, dst).
//
// Menggantikan tombol "− 100% +" (components/ZoomLayar.tsx yang dihapus):
// pemilik tidak menginginkan tombol di layar, maunya cukup mencubit seperti
// membuka foto — persis seperti pinch-zoom bawaan browser.
//
// Kenapa tetap diatur sendiri, bukan mengandalkan pinch bawaan:
//   • Di HP/tablet yang dipasang sebagai aplikasi (PWA mode `standalone`),
//     Chrome mematikan pinch-zoom walaupun `viewport` sudah `userScalable`.
//   • Di browser biasa, pinch bawaan akan berlipat dengan cubitan ini, jadi
//     sentuhan dua jari di-`preventDefault` dan pembesaran sepenuhnya diatur
//     di sini (satu jari tetap menggulir halaman seperti biasa).
//
// Skala dipasang ke `document.body.style.zoom` supaya tata letak ikut
// menyesuaikan: tidak ada isi yang terpotong dan halaman tetap bisa digulir.
// Saat dicetak/di-PDF tetap 100% — app/globals.css memaksa
// `html, body { zoom: 1 !important }` di @media print.

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

/** Alamat laporan: path-nya memuat "laporan" atau "rekap". */
const POLA_LAPORAN = /laporan|rekap/i

/** Batas pembesaran: 100% sampai 300%. */
const SKALA_MIN = 1
const SKALA_MAKS = 3

function terapkan(skala: number) {
  if (typeof document === 'undefined') return
  document.body.style.zoom = skala <= 1.001 ? '' : String(Math.round(skala * 1000) / 1000)
}

/** Jarak dua jari (px) saat mencubit. */
function jarakDuaJari(t: TouchList) {
  const a = t[0]
  const b = t[1]
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

export default function CubitZoom() {
  const pathname = usePathname() || ''
  const aktif = POLA_LAPORAN.test(pathname)
  const skalaRef = useRef(1)

  useEffect(() => {
    // Di luar halaman laporan: kembalikan 100% supaya form/kasir tidak ikut
    // membesar saat berpindah halaman.
    if (!aktif) {
      skalaRef.current = 1
      terapkan(1)
      return
    }

    let jarakAwal = 0
    let skalaAwal = 1

    const atur = (nilai: number) => {
      const baru = Math.min(SKALA_MAKS, Math.max(SKALA_MIN, nilai))
      skalaRef.current = baru
      terapkan(baru)
    }

    const saatSentuh = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      jarakAwal = jarakDuaJari(e.touches)
      skalaAwal = skalaRef.current
    }

    const saatGeser = (e: TouchEvent) => {
      if (e.touches.length !== 2 || jarakAwal <= 0) return
      // Cegah browser melakukan zoom-nya sendiri supaya hasilnya tidak
      // berlipat dua. Satu jari (menggulir halaman) tidak disentuh.
      e.preventDefault()
      atur(skalaAwal * (jarakDuaJari(e.touches) / jarakAwal))
    }

    const saatLepas = (e: TouchEvent) => {
      if (e.touches.length < 2) jarakAwal = 0
    }

    // Trackpad laptop: cubitan dikirim browser sebagai `wheel` + ctrlKey.
    const saatRoda = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      atur(skalaRef.current * Math.pow(0.995, e.deltaY))
    }

    // iOS memakai gesturestart/gesturechange untuk cubitannya sendiri; dimatikan
    // supaya tidak menggandakan skala (sentuhan dua jarinya sudah ditangani).
    const cegahGestur = (e: Event) => e.preventDefault()

    document.addEventListener('touchstart', saatSentuh, { passive: true })
    // `passive: false` wajib supaya preventDefault di atas dihormati browser.
    document.addEventListener('touchmove', saatGeser, { passive: false })
    document.addEventListener('touchend', saatLepas)
    document.addEventListener('touchcancel', saatLepas)
    document.addEventListener('wheel', saatRoda, { passive: false })
    document.addEventListener('gesturestart', cegahGestur, { passive: false })
    document.addEventListener('gesturechange', cegahGestur, { passive: false })

    return () => {
      document.removeEventListener('touchstart', saatSentuh)
      document.removeEventListener('touchmove', saatGeser)
      document.removeEventListener('touchend', saatLepas)
      document.removeEventListener('touchcancel', saatLepas)
      document.removeEventListener('wheel', saatRoda)
      document.removeEventListener('gesturestart', cegahGestur)
      document.removeEventListener('gesturechange', cegahGestur)
      skalaRef.current = 1
      terapkan(1)
    }
  }, [aktif])

  // Tidak ada yang digambar: pembesaran sepenuhnya lewat cubitan.
  return null
}
