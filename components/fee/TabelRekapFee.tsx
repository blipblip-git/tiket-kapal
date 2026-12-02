'use client'

// components/fee/TabelRekapFee.tsx
// Tabel rekap fee 2 lapis: grup CASH dan grup QRIS selalu tampil berdampingan,
// lalu TOTAL FEE dan PENJUALAN BERSIH sebagai kolom sejajar.
//
// Dipakai tiga laporan supaya bentuknya persis sama:
// - app/laporan-fee-harian (rekap agen per hari)
// - app/laporan-fee-bulanan (rekap agen per bulan)
// - app/laporan-fee-daerah (rekap semua daerah)
import { labelFeeTiket } from '@/lib/fee'
import { formatAngka, formatRupiah } from '@/lib/periode'

/** Satu baris rekap (agen atau daerah). */
export type BarisRekapFee = {
  kunci: string
  /** Nama agen / nama daerah. */
  nama: string
  /** Keterangan kecil di belakang nama (kode daerah / kode agen). */
  kode?: string
  /** Isi kolom ke-3: fee per tiket ("5.000") atau jumlah agen ("3"). */
  kolom3: string
  tiketCash: number
  nilaiCash: number
  tiketQris: number
  nilaiQris: number
  /** Total fee (cash + qris + tanpa metode). */
  fee: number
  /** Penjualan bersih = penjualan - fee. */
  bersih: number
}

type Total = {
  tiketCash: number
  nilaiCash: number
  tiketQris: number
  nilaiQris: number
  fee: number
  bersih: number
}

type Props = {
  /** Judul kecil di atas tabel, mis. "Rekap Fee Agen — Cash & Qris". */
  judul: string
  /** Judul kolom ke-2: "AGEN" atau "DAERAH". */
  labelBaris: string
  /** Judul kolom ke-3: "FEE / TIKET" atau "AGN". */
  labelKolom3: string
  /** Rentang fee per tiket untuk baris asumsi di pojok kiri atas. */
  feeMin: number
  feeMax: number
  baris: BarisRekapFee[]
  total: Total
  /** Label baris total di bawah tabel, mis. "TOTAL SEMUA AGEN". */
  labelTotal: string
  /** Isi kolom ke-3 pada baris total, mis. "3 agen". */
  catatanTotal: string
}

export default function TabelRekapFee({
  judul,
  labelBaris,
  labelKolom3,
  feeMin,
  feeMax,
  baris,
  total,
  labelTotal,
  catatanTotal
}: Props) {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
      {/* Asumsi fee per tiket: angka pengali di pojok kiri atas tabel. */}
      <div className="bg-gray-800 text-white print:bg-gray-200 print:text-gray-900 px-3 py-1.5 flex flex-wrap items-center gap-x-3">
        <p className="text-[10px] md:text-xs font-bold tracking-wide">{labelFeeTiket(feeMin, feeMax)}</p>
        <p className="text-[9px] md:text-[11px] text-gray-300 print:text-gray-700 ml-auto">Semua nilai dalam Rupiah (Rp)</p>
      </div>
      <div className="px-3 py-1.5 bg-red-50 border-b border-red-100">
        <p className="text-[10px] md:text-xs font-bold text-red-700 uppercase tracking-wide">{judul}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[10px] md:text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100 text-gray-700 border-b border-gray-300">
              <th rowSpan={2} className="px-2 py-1.5 text-center w-8 border-r border-gray-200">NO</th>
              <th rowSpan={2} className="px-2 py-1.5 text-left border-r border-gray-200">{labelBaris}</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right border-r border-gray-300">{labelKolom3}</th>
              <th colSpan={2} className="px-2 py-1 text-center border-r border-gray-300">CASH</th>
              <th colSpan={2} className="px-2 py-1 text-center border-r border-gray-300">QRIS</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right border-r border-gray-200">TOTAL FEE</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right">PENJUALAN<br/>BERSIH</th>
            </tr>
            <tr className="bg-gray-50 text-gray-700 border-b-2 border-gray-300">
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">PENJUALAN</th>
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">PENJUALAN</th>
            </tr>
          </thead>
          <tbody>
            {baris.map((b, idx) => (
              <tr key={b.kunci} className="border-t border-gray-100">
                <td className="px-2 py-1.5 text-center text-gray-500">{idx + 1}</td>
                <td className="px-2 py-1.5 font-medium text-gray-900">
                  {b.nama}
                  {b.kode ? <span className="text-[9px] md:text-[11px] text-gray-500"> / {b.kode}</span> : null}
                </td>
                <td className="px-2 py-1.5 text-right text-gray-700">{b.kolom3}</td>
                <td className="px-2 py-1.5 text-right text-gray-900">{b.tiketCash || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900">
                  {b.tiketCash > 0 ? formatAngka(b.nilaiCash) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right text-gray-900">{b.tiketQris || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900">
                  {b.tiketQris > 0 ? formatAngka(b.nilaiQris) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right font-bold text-red-700">{formatAngka(b.fee)}</td>
                <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(b.bersih)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <td colSpan={2} className="px-2 py-1.5 text-right font-bold text-gray-900">{labelTotal}</td>
              <td className="px-2 py-1.5 text-right text-[9px] md:text-xs text-gray-600">{catatanTotal}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.tiketCash}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(total.nilaiCash)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.tiketQris}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(total.nilaiQris)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700">{formatAngka(total.fee)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(total.bersih)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="border-t border-gray-200 grid grid-cols-2 md:grid-cols-4 print:grid-cols-4 divide-x divide-gray-200">
        <div className="px-3 py-2">
          <p className="text-[9px] md:text-[11px] font-bold text-gray-500 uppercase tracking-wide">Cash</p>
          <p className="text-xs md:text-base font-bold text-gray-900">{formatRupiah(total.nilaiCash)}</p>
        </div>
        <div className="px-3 py-2">
          <p className="text-[9px] md:text-[11px] font-bold text-gray-500 uppercase tracking-wide">Qris</p>
          <p className="text-xs md:text-base font-bold text-gray-900">{formatRupiah(total.nilaiQris)}</p>
        </div>
        <div className="px-3 py-2 bg-red-50/60">
          <p className="text-[9px] md:text-[11px] font-bold text-red-600 uppercase tracking-wide">Total Fee</p>
          <p className="text-xs md:text-base font-bold text-red-700">{formatRupiah(total.fee)}</p>
        </div>
        <div className="px-3 py-2 bg-green-50/60">
          <p className="text-[9px] md:text-[11px] font-bold text-green-700 uppercase tracking-wide">Penjualan Bersih</p>
          <p className="text-xs md:text-base font-bold text-green-700">{formatRupiah(total.bersih)}</p>
        </div>
      </div>
    </div>
  )
}
