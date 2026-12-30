'use client'

// components/CubitZoom.tsx
// Cubit (pinch) untuk memperbesar / memperkecil tampilan SEMUA halaman laporan.
// Dipasang sekali di app/layout.tsx, aktif hanya di alamat laporan
// (/laporan…, /laporan-*, /agen/laporan, /rekap-bagi-hasil…, /penerimaan-fee…).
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
// REVISI 31 Des 2026 — cubit tidak jalan di HP & laptop. Penyebab yang
// ditemukan: Safari (iPhone/iPad DAN trackpad MacBook) TIDAK mengirim cubitan
// sebagai `wheel`+ctrl maupun `touchmove` dua jari, melainkan lewat event
// `gesturestart`/`gesturechange` (properti `e.scale`). Versi sebelumnya hanya
// memanggil `preventDefault()` pada event itu — jadi cubitan dibatalkan browser
// tetapi skalanya tidak pernah diterapkan: hasilnya "tidak bisa dibesarkan
// sama sekali". Sekarang `e.scale` dipakai untuk menghitung skala.
// Perbaikan lain:
//   • Semua pendengar dipasang di fase CAPTURE, supaya tombol/angka yang
//     memanggil stopPropagation tidak menelan cubitan.
//   • Jari kedua yang mendarat belakangan (jarak awal 0) ditangani; jumlah jari
//     ≥ 2 selalu dihitung dari dua jari pertama.
//   • Kalau browser tidak mendukung `zoom`, pendengar tidak dipasang sama sekali
//     (cubitan dibiarkan ke pinch bawaan) — jangan pernah mematikan pinch
//     bawaan kalau kita tidak bisa menggantinya.
//   • Skala terakhir diingat (localStorage) seperti tombol zoom yang dulu.
//   • Ada penanda persen sesaat (bukan tombol) supaya pengguna melihat cubitnya
//     bekerja; hilang sendiri setelah 0,9 detik dan tidak ikut tercetak.
//
// Skala dipasang ke `document.body.style.zoom` supaya tata letak ikut
// menyesuaikan: tidak ada isi yang terpotong dan halaman tetap bisa digulir.
// Saat dicetak/di-PDF tetap 100% — app/globals.css memaksa
// `html, body { zoom: 1 !important }` di @media print, ditambah reset lewat
// event `beforeprint`/`afterprint`.

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'

/** Alamat laporan: path-nya memuat "laporan", "rekap", atau "penerimaan". */
const POLA_LAPORAN = /laporan|rekap|penerimaan/i

/** Batas pembesaran: 100% sampai 300%. */
const SKALA_MIN = 1
const SKALA_MAKS = 3

/** Kunci localStorage untuk mengingat skala terakhir (mis. 2 = 200%). */
const KUNCI_SIMPAN = 'cubit-zoom-laporan'

/** Berapa lama penanda persen tampil setelah cubitan terakhir (ms). */
const JEDA_PENANDA = 900

/** Apakah browser mendukung CSS `zoom` (dipakai untuk menerapkan skala)? */
function zoomDidukung(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
      return CSS.supports('zoom', '2')
    }
  } catch {
    // Abaikan: jatuh ke pemeriksaan properti di bawah.
  }
  return 'zoom' in document.body.style
}

function terapkan(skala: number) {
  if (typeof document === 'undefined') return
  document.body.style.zoom = skala <= 1.001 ? '' : String(Math.round(skala * 1000) / 1000)
}

/** Jarak dua jari pertama (px) saat mencubit. */
function jarakDuaJari(t: TouchList) {
  const a = t[0]
  const b = t[1]
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

function bacaSkala(): number {
  try {
    const angka = Number(window.localStorage.getItem(KUNCI_SIMPAN))
    if (Number.isFinite(angka) && angka >= SKALA_MIN && angka <= SKALA_MAKS) return angka
  } catch {
    // localStorage diblokir (mode privat): mulai dari 100%.
  }
  return 1
}

function simpanSkala(skala: number) {
  try {
    if (skala <= 1.001) window.localStorage.removeItem(KUNCI_SIMPAN)
    else window.localStorage.setItem(KUNCI_SIMPAN, String(skala))
  } catch {
    // localStorage diblokir: tidak apa-apa, skala hanya bertahan selama halaman terbuka.
  }
}

export default function CubitZoom() {
  const pathname = usePathname() || ''
  const aktif = POLA_LAPORAN.test(pathname)
  const skalaRef = useRef(1)
  /** Persen yang sedang ditampilkan (0 = penanda disembunyikan). */
  const [persen, setPersen] = useState(0)
  const pewaktuRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Mematikan penanda persen lewat fungsi kecil (bukan setState langsung di
    // badan effect) supaya tidak memicu aturan react-hooks/set-state-in-effect.
    const padamkanPenanda = () => setPersen(0)

    // Di luar halaman laporan: kembalikan 100% supaya form/kasir tidak ikut
    // membesar saat berpindah halaman.
    if (!aktif) {
      skalaRef.current = 1
      terapkan(1)
      padamkanPenanda()
      return
    }

    // Tanpa dukungan `zoom` kita tidak bisa menggantikan pinch bawaan, jadi
    // biarkan browser yang mengurus cubitannya (jangan pasang pendengar apa pun).
    if (!zoomDidukung()) return

    const tampilkanPenanda = (nilai: number) => {
      setPersen(Math.round(nilai * 100))
      if (pewaktuRef.current) clearTimeout(pewaktuRef.current)
      pewaktuRef.current = setTimeout(() => {
        setPersen(0)
        simpanSkala(skalaRef.current)
      }, JEDA_PENANDA)
    }

    const atur = (nilai: number) => {
      const baru = Math.min(SKALA_MAKS, Math.max(SKALA_MIN, Math.round(nilai * 1000) / 1000))
      if (Math.abs(baru - skalaRef.current) < 0.0005) return
      skalaRef.current = baru
      terapkan(baru)
      tampilkanPenanda(baru)
    }

    // Skala terakhir dipakai lagi (seperti tombol zoom yang dulu).
    skalaRef.current = bacaSkala()
    terapkan(skalaRef.current)
    if (skalaRef.current > 1.001) tampilkanPenanda(skalaRef.current)

    let jarakAwal = 0
    let skalaAwal = 1
    // Safari (iOS & trackpad macOS) memakai gesturestart/gesturechange untuk
    // cubitannya. Kalau itu yang sedang dipakai, sentuhan dua jari hanya
    // diblokir supaya skalanya tidak dihitung dua kali.
    let pakaiGestur = false

    const saatSentuh = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        jarakAwal = 0
        return
      }
      jarakAwal = jarakDuaJari(e.touches)
      skalaAwal = skalaRef.current
    }

    const saatGeser = (e: TouchEvent) => {
      if (e.touches.length < 2) return
      if (pakaiGestur) {
        e.preventDefault()
        return
      }
      if (jarakAwal <= 0) {
        // Jari kedua mendarat setelah sentuhan berjalan (jarak awal belum
        // tercatat): ambil patokan sekarang supaya skala tidak melompat.
        jarakAwal = jarakDuaJari(e.touches)
        skalaAwal = skalaRef.current
        return
      }
      // Cegah browser melakukan zoom-nya sendiri supaya hasilnya tidak
      // berlipat dua. Satu jari (menggulir halaman) tidak disentuh.
      e.preventDefault()
      atur(skalaAwal * (jarakDuaJari(e.touches) / jarakAwal))
    }

    const saatLepas = (e: TouchEvent) => {
      if (e.touches.length < 2) jarakAwal = 0
    }

    // Trackpad laptop (Chrome/Edge/Firefox): cubitan dikirim browser sebagai
    // `wheel` + ctrlKey.
    const saatRoda = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      atur(skalaRef.current * Math.pow(0.995, e.deltaY))
    }

    // Safari (iPhone/iPad & trackpad MacBook): cubitan = gesturechange dengan
    // `e.scale` yang selalu dihitung dari awal cubitan.
    const saatGesturMulai = (e: Event) => {
      e.preventDefault()
      pakaiGestur = true
      jarakAwal = 0
      skalaAwal = skalaRef.current
    }
    const saatGesturUbah = (e: Event) => {
      e.preventDefault()
      const lipat = Number((e as Event & { scale?: number }).scale || 1)
      atur(skalaAwal * lipat)
    }
    const saatGesturSelesai = (e: Event) => {
      e.preventDefault()
      pakaiGestur = false
    }

    // Jaring pengaman cetak: ukuran kertas selalu 100%.
    const saatSebelumCetak = () => terapkan(1)
    const saatSesudahCetak = () => terapkan(skalaRef.current)


    // Fase CAPTURE: cubitan tetap sampai ke sini walaupun ada elemen yang
    // memanggil stopPropagation pada sentuhan/roda.
    document.addEventListener('touchstart', saatSentuh, { passive: true, capture: true })
    // `passive: false` wajib supaya preventDefault di atas dihormati browser.
    document.addEventListener('touchmove', saatGeser, { passive: false, capture: true })
    document.addEventListener('touchend', saatLepas, { capture: true })
    document.addEventListener('touchcancel', saatLepas, { capture: true })
    document.addEventListener('wheel', saatRoda, { passive: false, capture: true })
    // gesturestart/gesturechange/gestureend tidak ada di tipe DOM standar,
    // jadi dipasang lewat EventTarget biasa.
    const sasaran: EventTarget = document
    sasaran.addEventListener('gesturestart', saatGesturMulai, { passive: false, capture: true })
    sasaran.addEventListener('gesturechange', saatGesturUbah, { passive: false, capture: true })
    sasaran.addEventListener('gestureend', saatGesturSelesai, { passive: false, capture: true })
    window.addEventListener('beforeprint', saatSebelumCetak)
    window.addEventListener('afterprint', saatSesudahCetak)

    return () => {
      document.removeEventListener('touchstart', saatSentuh, { capture: true })
      document.removeEventListener('touchmove', saatGeser, { capture: true })
      document.removeEventListener('touchend', saatLepas, { capture: true })
      document.removeEventListener('touchcancel', saatLepas, { capture: true })
      document.removeEventListener('wheel', saatRoda, { capture: true })
      sasaran.removeEventListener('gesturestart', saatGesturMulai, { capture: true })
      sasaran.removeEventListener('gesturechange', saatGesturUbah, { capture: true })
      sasaran.removeEventListener('gestureend', saatGesturSelesai, { capture: true })
      window.removeEventListener('beforeprint', saatSebelumCetak)
      window.removeEventListener('afterprint', saatSesudahCetak)
      if (pewaktuRef.current) clearTimeout(pewaktuRef.current)
      simpanSkala(skalaRef.current)
      skalaRef.current = 1
      terapkan(1)
      padamkanPenanda()
    }
  }, [aktif])

  // Penanda persen sesaat: BUKAN tombol, tidak bisa diklik (pointer-events-none),
  // hilang sendiri, dan tidak ikut tercetak.
  if (!aktif || persen <= 0) return null
  return (
    <div
      role="status"
      className="print-hidden pointer-events-none fixed bottom-4 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-gray-900/85 px-3 py-1 text-xs font-bold text-white shadow-lg"
    >
      {persen}%
    </div>
  )
}

