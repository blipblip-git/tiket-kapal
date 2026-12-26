'use client'

// components/ZoomLayar.tsx
// Tombol perbesar / perkecil (zoom) untuk SEMUA halaman laporan, dipasang
// sekali di app/layout.tsx dan hanya muncul di alamat laporan
// (/laporan…, /laporan-*, /agen/laporan, /rekap-bagi-hasil…).
//
// Kenapa perlu (permintaan pemilik, 26 Des 2026): di HP/tablet yang dipasang
// sebagai aplikasi (PWA mode `standalone`), Chrome mematikan pinch-zoom
// walaupun `viewport` sudah `userScalable: true` — jadi tabel laporan tidak
// bisa diperbesar. Tombol ini tidak bergantung pada browser: nilainya dipasang
// ke `document.body.style.zoom`, efeknya sama seperti zoom browser
// (tata letak ikut menyesuaikan, tidak ada isi yang terpotong).
//
// Aturan:
//   • Hanya mengubah tampilan LAYAR. Saat dicetak/di-PDF ukuran kertas tetap
//     100% — app/globals.css memaksa `html, body { zoom: 1 !important }` di
//     @media print, jadi hasil cetak tidak ikut membesar.
//   • Pilihan skala disimpan di localStorage supaya tidak diulang tiap buka.
//   • Di halaman selain laporan tombol disembunyikan dan zoom dikembalikan 1.

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

/** Alamat yang dianggap laporan (kolomnya lebar & sulit dibaca di HP). */
const POLA_LAPORAN = /^\/(laporan|agen\/laporan|rekap-bagi-hasil)/

const KUNCI_SIMPAN = 'zoom-laporan'
/** Tingkat zoom yang tersedia (1 = 100%). */
const TINGKAT = [1, 1.25, 1.5, 1.75, 2, 2.5, 3]

function skalaTersimpan(): number {
  try {
    const angka = Number(window.localStorage.getItem(KUNCI_SIMPAN))
    if (TINGKAT.includes(angka)) return angka
  } catch {
    // localStorage diblokir (mode privat): pakai 100%.
  }
  return 1
}

function pasang(angka: number) {
  if (typeof document === 'undefined') return
  document.body.style.zoom = angka === 1 ? '' : String(angka)
}

export default function ZoomLayar() {
  const pathname = usePathname() || ''
  const dipakai = POLA_LAPORAN.test(pathname)
  const [skala, setSkala] = useState(1)

  // Baca skala tersimpan saat masuk halaman laporan; kembalikan 100% saat
  // pindah ke halaman lain supaya kasir/form tidak ikut membesar.
  useEffect(() => {
    if (!dipakai) {
      pasang(1)
      return
    }
    const angka = skalaTersimpan()
    setSkala(angka)
    pasang(angka)
    return () => pasang(1)
  }, [dipakai])

  if (!dipakai) return null

  const pilih = (angka: number) => {
    setSkala(angka)
    pasang(angka)
    try {
      window.localStorage.setItem(KUNCI_SIMPAN, String(angka))
    } catch {
      // abaikan: zoom tetap jalan untuk sesi ini
    }
  }

  const indeks = Math.max(0, TINGKAT.indexOf(skala))
  const bisaKecil = indeks > 0
  const bisaBesar = indeks < TINGKAT.length - 1

  return (
    <div
      className="fixed bottom-3 left-3 z-40 flex select-none items-center gap-1 rounded-full border border-gray-300 bg-white/95 px-1.5 py-1 shadow-lg print:hidden"
      role="group"
      aria-label="Zoom tampilan laporan"
    >
      <button
        type="button"
        onClick={() => bisaKecil && pilih(TINGKAT[indeks - 1])}
        disabled={!bisaKecil}
        title="Perkecil tampilan"
        aria-label="Perkecil tampilan"
        className="h-8 w-8 rounded-full bg-gray-100 text-base font-bold leading-none text-gray-800 disabled:opacity-40 active:bg-gray-200"
      >
        &minus;
      </button>
      <button
        type="button"
        onClick={() => pilih(1)}
        title="Kembalikan ke 100%"
        aria-label="Kembalikan ke 100 persen"
        className="h-8 min-w-[52px] rounded-full bg-gray-100 px-2 text-[11px] font-bold text-gray-800 active:bg-gray-200"
      >
        {Math.round(skala * 100)}%
      </button>
      <button
        type="button"
        onClick={() => bisaBesar && pilih(TINGKAT[indeks + 1])}
        disabled={!bisaBesar}
        title="Perbesar tampilan"
        aria-label="Perbesar tampilan"
        className="h-8 w-8 rounded-full bg-gray-100 text-base font-bold leading-none text-gray-800 disabled:opacity-40 active:bg-gray-200"
      >
        +
      </button>
    </div>
  )
}
