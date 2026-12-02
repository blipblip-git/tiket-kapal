'use client'

// components/fee/TabelDetailFee.tsx
// Detail fee satu agen (Lapis 3). CASH dan QRIS ditulis sebagai SUB-BARIS
// dengan kolom METODE, lalu ditutup Subtotal per keberangkatan (kalau ada
// lebih dari satu metode) dan SUBTOTAL AGEN di akhir tabel.
//
// Dipakai Laporan Fee Harian (kolom JAM) & Bulanan (kolom TGL).
import { Fragment } from 'react'
import type { BarisFee, BlokFee, KelompokUang } from '@/lib/laporanFee'
import { labelFeeTiket } from '@/lib/fee'
import { formatAngka, formatRupiah, formatTanggalPendek } from '@/lib/periode'

type Props = {
  blok: BlokFee
  /** 'harian' = kolom JAM, 'bulanan' = kolom TGL. */
  mode: 'harian' | 'bulanan'
  /** Kalau diisi, muncul kolom AKSI + tombol RINCI per keberangkatan. */
  onRinci?: (baris: BarisFee) => void
}

type SubBaris = { label: string; uang: KelompokUang }

/** Pecah satu keberangkatan menjadi sub-baris CASH / QRIS / LAIN. */
function pecahMetode(baris: BarisFee): SubBaris[] {
  const sub: SubBaris[] = []
  if (baris.cash.tiket > 0) sub.push({ label: 'CASH', uang: baris.cash })
  if (baris.qris.tiket > 0) sub.push({ label: 'QRIS', uang: baris.qris })
  if (baris.lain.tiket > 0) sub.push({ label: 'LAIN *', uang: baris.lain })
  // Tidak mungkin kosong, tapi dijaga agar tabel tidak pecah.
  if (sub.length === 0) sub.push({ label: '-', uang: baris.cash })
  return sub
}

export default function TabelDetailFee({ blok, mode, onRinci }: Props) {
  const adaAksi = Boolean(onRinci)
  const adaLain = blok.lain.tiket > 0

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
      <div className="bg-red-50 border-b border-red-100 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-xs md:text-sm font-bold text-gray-900">
          Agen : {blok.penjual.nama} - {blok.penjual.lokasi || '-'} / {blok.penjual.kode}
        </p>
        <span className="ml-auto text-[10px] md:text-xs font-bold text-gray-900">
          {blok.tiket} tiket &bull; fee {formatRupiah(blok.total)}
        </span>
      </div>

      {/* Fee per tiket agen ini (angka pengali). */}
      <div className="bg-gray-800 text-white print:bg-gray-200 print:text-gray-900 px-3 py-1 flex flex-wrap items-center gap-x-3">
        <p className="text-[10px] md:text-xs font-bold tracking-wide">{labelFeeTiket(blok.feeMin, blok.feeMax)}</p>
        <p className="text-[9px] md:text-[11px] text-gray-300 print:text-gray-700 ml-auto">Nilai dalam Rupiah (Rp)</p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[10px] md:text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100 text-gray-700 border-b-2 border-gray-300">
              <th className="px-2 py-1.5 text-center w-8 border-r border-gray-200">NO</th>
              <th className="px-2 py-1.5 text-left border-r border-gray-200">{mode === 'harian' ? 'JAM' : 'TGL'}</th>
              <th className="px-2 py-1.5 text-left border-r border-gray-300">KAPAL</th>
              <th className="px-2 py-1.5 text-left border-r border-gray-200">METODE</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200">PENJUALAN</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200">FEE</th>
              <th className="px-2 py-1.5 text-right">PENJUALAN BERSIH</th>
              {adaAksi && <th className="px-2 py-1.5 text-center print-hidden">AKSI</th>}
            </tr>
          </thead>
          <tbody>
            {blok.baris.map((baris, idx) => {
              const sub = pecahMetode(baris)
              const labelWaktu = mode === 'harian' ? baris.jam : formatTanggalPendek(baris.tanggal)
              const teksKapal =
                mode === 'harian' ? baris.kapal : baris.kapalList.join(' + ') || baris.kapal
              // Rincian per tiket butuh jam + kapal. Di mode bulanan tombol hanya
              // muncul kalau tanggal itu cuma punya satu kapal.
              const bisaRinci = mode === 'harian' || baris.kapalList.length <= 1
              return (
                <Fragment key={baris.kunci}>
                  {sub.map((s, i) => (
                    <tr key={`${baris.kunci}-${s.label}`} className="border-t border-gray-100">
                      {i === 0 && (
                        <td rowSpan={sub.length} className="px-2 py-1.5 text-center text-gray-500 align-top">
                          {idx + 1}
                        </td>
                      )}
                      {i === 0 && (
                        <td rowSpan={sub.length} className="px-2 py-1.5 font-medium text-gray-900 align-top">
                          {labelWaktu}
                        </td>
                      )}
                      {i === 0 && (
                        <td rowSpan={sub.length} className="px-2 py-1.5 text-gray-900 align-top">
                          {teksKapal}
                        </td>
                      )}
                      <td className="px-2 py-1.5 text-gray-600 uppercase">{s.label}</td>
                      <td className="px-2 py-1.5 text-right font-medium text-gray-900">{s.uang.tiket}</td>
                      <td className="px-2 py-1.5 text-right text-gray-900">{formatAngka(s.uang.penjualan)}</td>
                      <td className="px-2 py-1.5 text-right text-gray-700">{formatAngka(s.uang.fee)}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(s.uang.bersih)}</td>
                      {adaAksi && i === 0 && (
                        <td rowSpan={sub.length} className="px-2 py-1.5 text-center align-top print-hidden">
                          {bisaRinci && onRinci && (
                            <button
                              onClick={() => onRinci(baris)}
                              className="bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded text-[10px] md:text-xs font-bold transition"
                            >
                              RINCI
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {sub.length > 1 && (
                    <tr className="bg-gray-50 border-t border-gray-300">
                      <td colSpan={4} className="px-2 py-1 text-right font-bold text-gray-900">Subtotal</td>
                      <td className="px-2 py-1 text-right font-bold text-gray-900">{baris.tiket}</td>
                      <td className="px-2 py-1 text-right font-bold text-gray-900">{formatAngka(baris.penjualan)}</td>
                      <td className="px-2 py-1 text-right font-bold text-red-700">{formatAngka(baris.total)}</td>
                      <td className="px-2 py-1 text-right font-bold text-gray-900">
                        {formatAngka(baris.penjualan - baris.total)}
                      </td>
                      {adaAksi && <td className="print-hidden" />}
                    </tr>
                  )}
                </Fragment>
              )
            })}
            <tr className="border-t-2 border-red-100 bg-red-50/50">
              <td colSpan={4} className="px-2 py-1.5 text-right font-bold text-gray-900 uppercase">
                Subtotal Agen
              </td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{blok.tiket}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(blok.penjualan)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700">{formatAngka(blok.total)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">
                {formatAngka(blok.penjualan - blok.total)}
              </td>
              {adaAksi && <td className="print-hidden" />}
            </tr>
          </tbody>
        </table>
      </div>
      {adaLain && (
        <p className="px-3 py-1.5 border-t border-gray-200 text-[9px] md:text-[11px] text-gray-600">
          *) {blok.lain.tiket} tiket tanpa catatan metode bayar (tidak ada baris pembayaran). Tidak dihitung sebagai CASH
          maupun QRIS.
        </p>
      )}
    </div>
  )
}
