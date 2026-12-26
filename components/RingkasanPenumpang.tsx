// components/RingkasanPenumpang.tsx
// Blok rekap penumpang yang dicetak di SEMUA laporan penjualan:
//
//   TOTAL PENUMPANG = 4 ORANG
//   DEWASA (L) = 1     DEWASA (P) = 1
//   ANAK > 3Th = 1     ANAK < 3Th = 1
//
// Catatan format (permintaan pemilik): label ANAK memakai batas umur yang sama
// dengan kepala tabel (components/KolomPenumpang.tsx): `> 3Th` = anak yang
// bayar penuh, `< 3Th` = bayi/balita (gratis, dipangku). Angka ditulis TANPA
// kata "orang", hanya baris TOTAL yang memakai "ORANG". Datanya dihitung di
// lib/ringkasanPenumpang.ts supaya semua laporan memakai aturan yang sama.

import { totalPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'

function Sel({ label, nilai }: { label: string; nilai: number }) {
  return (
    <div className="flex items-baseline gap-1 whitespace-nowrap">
      <span className="inline-block w-[92px] shrink-0">{label}</span>
      <span className="font-bold">= {nilai}</span>
    </div>
  )
}

export default function RingkasanPenumpang({
  hitung,
  className = '',
}: {
  hitung: HitungPenumpang
  className?: string
}) {
  return (
    <div
      className={`border border-gray-400 rounded px-2 py-1.5 bg-white text-[10px] md:text-xs text-gray-900 leading-tight print:break-inside-avoid ${className}`}
    >
      <p className="font-bold">TOTAL PENUMPANG = {totalPenumpang(hitung)} ORANG</p>
      <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5">
        <Sel label="DEWASA (L)" nilai={hitung.dewasaL} />
        <Sel label="DEWASA (P)" nilai={hitung.dewasaP} />
        <Sel label="ANAK > 3Th" nilai={hitung.anak} />
        <Sel label="ANAK < 3Th" nilai={hitung.bayi} />
      </div>
      {hitung.dewasaLain > 0 && (
        <p className="mt-0.5 text-[9px] md:text-[10px] text-gray-600">
          (Dewasa tanpa isian L/P: {hitung.dewasaLain} ikut dihitung di TOTAL)
        </p>
      )}
    </div>
  )
}
