'use client'

// components/TandaTanganPad.tsx
// Pad tanda tangan digital (tanpa pustaka tambahan) untuk manifest Syahbandar.
//
// Cara pakai: petugas menandatangani langsung di layar dengan jari (HP/tablet)
// atau mouse (laptop), lalu hasilnya dikirim sebagai PNG data URL ke pemanggil.
// Kanvas digambar dengan skala devicePixelRatio supaya garisnya tidak pecah di
// layar beresolusi tinggi, dan `touchAction: 'none'` mencegah halaman ikut
// menggulir saat jari menggores tanda tangan.

import { useEffect, useRef, useState, type ReactNode } from 'react'

const TINGGI_KANVAS = 200
const LEBAR_GARIS = 2.4

// Potong ruang putih di sekitar goresan. Hasil cetak manifest hanya setinggi
// ±32 px, jadi kalau seluruh kanvas 200 px ikut dikirim, tanda tangan tampil
// sangat kecil karena sebagian besar gambar adalah ruang kosong.
function gambarTertanda(kanvas: HTMLCanvasElement): string {
  const ctx = kanvas.getContext('2d')
  if (!ctx) return kanvas.toDataURL('image/png')

  const { width, height } = kanvas
  let kiri = width
  let atas = height
  let kanan = -1
  let bawah = -1

  try {
    const data = ctx.getImageData(0, 0, width, height).data
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        // Latar kanvas putih; piksel yang lebih gelap dari ±245 = goresan.
        const i = (y * width + x) * 4
        if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) {
          if (x < kiri) kiri = x
          if (x > kanan) kanan = x
          if (y < atas) atas = y
          if (y > bawah) bawah = y
        }
      }
    }
  } catch {
    // getImageData bisa ditolak di lingkungan aneh; pakai kanvas utuh saja.
    return kanvas.toDataURL('image/png')
  }

  if (kanan < kiri || bawah < atas) return kanvas.toDataURL('image/png')

  const tepi = Math.round(6 * (window.devicePixelRatio || 1))
  const sx = Math.max(0, kiri - tepi)
  const sy = Math.max(0, atas - tepi)
  const sw = Math.min(width - sx, kanan - kiri + 1 + tepi * 2)
  const sh = Math.min(height - sy, bawah - atas + 1 + tepi * 2)

  const potong = document.createElement('canvas')
  potong.width = sw
  potong.height = sh
  const ctxPotong = potong.getContext('2d')
  if (!ctxPotong) return kanvas.toDataURL('image/png')

  ctxPotong.fillStyle = '#ffffff'
  ctxPotong.fillRect(0, 0, sw, sh)
  ctxPotong.drawImage(kanvas, sx, sy, sw, sh, 0, 0, sw, sh)
  return potong.toDataURL('image/png')
}

export default function TandaTanganPad({
  judul = 'Tanda Tangan Petugas',
  onSimpan,
  onBatal,
  sedangSimpan = false,
  pesanError = '',
  keterangan = null,
  labelSimpan = 'Simpan Tanda Tangan',
  terblokir = false
}: {
  judul?: string
  onSimpan: (dataUrl: string) => void
  onBatal: () => void
  sedangSimpan?: boolean
  pesanError?: string
  /**
   * Isian tambahan di ATAS kotak tanda tangan (mis. kolom "alasan revisi"
   * saat petugas menandatangani ulang manifest — permintaan pemilik 29 Des 2026).
   */
  keterangan?: ReactNode
  /** Label tombol simpan (mis. "Simpan & Cetak Revisi"). */
  labelSimpan?: string
  /** true = tombol simpan dimatikan (mis. alasan revisi belum diisi). */
  terblokir?: boolean
}) {
  const kanvasRef = useRef<HTMLCanvasElement | null>(null)
  const menggambar = useRef(false)
  const titikTerakhir = useRef<{ x: number; y: number } | null>(null)
  const [adaGoresan, setAdaGoresan] = useState(false)

  // Siapkan kanvas: ukuran fisik mengikuti lebar wadah, pensil tebal & halus.
  useEffect(() => {
    const kanvas = kanvasRef.current
    if (!kanvas) return

    const siapkan = () => {
      const rasio = window.devicePixelRatio || 1
      const lebar = kanvas.clientWidth || kanvas.parentElement?.clientWidth || 320
      kanvas.width = Math.round(lebar * rasio)
      kanvas.height = Math.round(TINGGI_KANVAS * rasio)

      const ctx = kanvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(rasio, 0, 0, rasio, 0, 0)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, lebar, TINGGI_KANVAS)
      ctx.lineWidth = LEBAR_GARIS
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#111827'
    }

    siapkan()
    // Rotasi layar / perubahan lebar wadah: kanvas diukur ulang (goresan lama
    // hilang, petugas cukup menandatangani sekali lagi).
    const pengamat = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(siapkan) : null
    pengamat?.observe(kanvas)
    return () => pengamat?.disconnect()
  }, [])

  function posisi(e: React.PointerEvent<HTMLCanvasElement>) {
    const kotak = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - kotak.left, y: e.clientY - kotak.top }
  }

  function mulai(e: React.PointerEvent<HTMLCanvasElement>) {
    if (sedangSimpan) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    menggambar.current = true
    titikTerakhir.current = posisi(e)
    setAdaGoresan(true)
  }

  function gores(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!menggambar.current || sedangSimpan) return
    e.preventDefault()
    const kanvas = kanvasRef.current
    const ctx = kanvas?.getContext('2d')
    const dari = titikTerakhir.current
    if (!ctx || !dari) return

    const ke = posisi(e)
    ctx.beginPath()
    ctx.moveTo(dari.x, dari.y)
    ctx.lineTo(ke.x, ke.y)
    ctx.stroke()
    titikTerakhir.current = ke
  }

  function selesai(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    menggambar.current = false
    titikTerakhir.current = null
  }

  function hapus() {
    const kanvas = kanvasRef.current
    const ctx = kanvas?.getContext('2d')
    if (!kanvas || !ctx) return
    const rasio = window.devicePixelRatio || 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, kanvas.width, kanvas.height)
    ctx.setTransform(rasio, 0, 0, rasio, 0, 0)
    ctx.lineWidth = LEBAR_GARIS
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111827'
    setAdaGoresan(false)
  }

  function simpan() {
    const kanvas = kanvasRef.current
    if (!kanvas || !adaGoresan || sedangSimpan) return
    // Latar putih (bukan transparan) supaya hasil cetak tetap bersih; ruang
    // kosong di sekeliling goresan dipotong agar tanda tangan tidak mengecil.
    onSimpan(gambarTertanda(kanvas))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
      <div className="w-full max-w-md rounded-xl bg-white p-4 shadow-xl">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-gray-900">{judul}</p>
            <p className="text-[11px] text-gray-500">Tanda tangani di kotak putih di bawah ini.</p>
          </div>
          <button
            type="button"
            onClick={onBatal}
            disabled={sedangSimpan}
            className="rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50"
          >
            Batal
          </button>
        </div>

        {keterangan}

        <div className="overflow-hidden rounded-lg border-2 border-dashed border-blue-300 bg-white">
          <canvas
            ref={kanvasRef}
            aria-label="Area tanda tangan"
            className="block w-full cursor-crosshair"
            style={{ height: TINGGI_KANVAS, touchAction: 'none' }}
            onPointerDown={mulai}
            onPointerMove={gores}
            onPointerUp={selesai}
            onPointerCancel={selesai}
            onPointerLeave={selesai}
          />
        </div>

        {pesanError && <p className="mt-2 text-[11px] font-medium text-red-600">{pesanError}</p>}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={hapus}
            disabled={sedangSimpan || !adaGoresan}
            className="flex-1 rounded-lg border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
          >
            Hapus
          </button>
          <button
            type="button"
            onClick={simpan}
            disabled={sedangSimpan || !adaGoresan || terblokir}
            className="flex-[2] rounded-lg bg-blue-600 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:bg-gray-400"
          >
            {sedangSimpan ? 'Menyimpan…' : labelSimpan}
          </button>
        </div>
      </div>
    </div>
  )
}
