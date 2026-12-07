'use client'

// components/fee/TabelRekapFee.tsx
// Tabel rekap fee 2 lapis: grup CASH dan grup QRIS selalu tampil berdampingan,
// lalu POTONGAN FEE (AGEN / PLTFRM) dan NET SALES sebagai kolom sejajar.
//
// Kepala tabel sengaja 2 LAPIS (nama di lapis atas, angka tarif di lapis
// bawah) supaya kolom fee & NET tetap sempit walau ada beberapa agen.
//
// Dipakai app/laporan-fee-daerah (rekap semua daerah). Opsional: kolom AKSI
// berisi tombol RINCI per baris (tidak ikut tercetak).
//
// Komposisi penumpang (format terbaru pemilik, 7 Des 2026) ditulis SESUDAH
// kolom AGEN / FEE per tiket: DEWASA (L | P | T) lalu ANAK (> 3Th | < 3Th | T).
// Dulu rekap fee daerah sama sekali tidak punya kolom penumpang, sehingga
// jumlah orang per daerah tidak pernah terlihat di laporan fee
// (lihat components/KolomPenumpang.tsx).
import { angkaTarif } from '@/lib/fee'
import { formatAngka } from '@/lib/periode'
import { kosongPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'
import {
  dariHitung,
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang
} from '@/components/KolomPenumpang'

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
  /** Total fee AGEN (cash + qris + tanpa metode). */
  fee: number
  /** Total fee PLTFRM (offline: petugas/agen). */
  feePlatform: number
  /** Total fee ONLINE (web). */
  feeOnline: number
  /** NET = penjualan − fee − feePlatform − feeOnline. */
  bersih: number
  /** Komposisi penumpang baris ini (dipakai bila tampilPenumpang). */
  penumpang?: HitungPenumpang
}

type Total = {
  tiketCash: number
  nilaiCash: number
  tiketQris: number
  nilaiQris: number
  fee: number
  feePlatform: number
  feeOnline: number
  bersih: number
  /** Komposisi penumpang seluruh baris (dipakai bila tampilPenumpang). */
  penumpang?: HitungPenumpang
}

type Props = {
  /** Judul kecil di atas tabel, mis. "Rekap Fee Agen — Cash & Qris". */
  judul: string
  /** Judul kolom ke-2: "AGEN" atau "DAERAH". */
  labelBaris: string
  /** Judul kolom ke-3: "FEE / TIKET" atau "AGN". */
  labelKolom3: string
  /** Rentang fee AGEN per tiket untuk judul sub-kolom. */
  feeMin: number
  feeMax: number
  /** Rentang fee PLTFRM per tiket (offline). */
  feePlatformMin?: number
  feePlatformMax?: number
  /** Rentang fee ONLINE per tiket (hanya dipakai kalau tampilOnline). */
  feeOnlineMin?: number
  feeOnlineMax?: number
  /** true = tampilkan kolom FEE ONLINE (laporan lintas kanal). */
  tampilOnline?: boolean
  /**
   * true = tampilkan 6 kolom komposisi penumpang (DEWASA L/P/T + ANAK
   * > 3Th/< 3Th/T) sesudah kolom AGEN. Dipakai Rekap Fee Semua Daerah.
   */
  tampilPenumpang?: boolean
  baris: BarisRekapFee[]
  total: Total
  /** Label baris total di bawah tabel, mis. "TOTAL SEMUA AGEN". */
  labelTotal: string
  /** Isi kolom ke-3 pada baris total, mis. "3 agen". */
  catatanTotal: string
  /**
   * Kalau diisi, muncul kolom AKSI + tombol RINCI pada setiap baris (tidak ikut
   * tercetak). Dipakai Rekap Semua Daerah untuk membuka laporan fee daerah itu.
   */
  onRinci?: (baris: BarisRekapFee) => void
}

export default function TabelRekapFee({
  judul,
  labelBaris,
  labelKolom3,
  feeMin,
  feeMax,
  feePlatformMin = 0,
  feePlatformMax = 0,
  feeOnlineMin = 0,
  feeOnlineMax = 0,
  tampilOnline = false,
  tampilPenumpang = false,
  baris,
  total,
  labelTotal,
  catatanTotal,
  onRinci
}: Props) {
  // AGEN | PLTFRM (| ONLINE) berdiri sendiri-sendiri: satu tiket hanya kena
  // salah satu tarif platform, jadi tidak ada potongan yang dihitung dua kali.
  const kolomFee = 2 + (tampilOnline ? 1 : 0)
  const adaAksi = Boolean(onRinci)
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
      <div className="px-3 py-1.5 bg-red-50 border-b border-red-100 flex flex-wrap items-center gap-x-3">
        <p className="text-[10px] md:text-xs font-bold text-red-700 uppercase tracking-wide">{judul}</p>
        <p className="text-[9px] md:text-[11px] text-gray-600 ml-auto">Semua angka dalam Rp (Rupiah)</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[10px] md:text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100 text-gray-700 border-b border-gray-300">
              <th rowSpan={2} className="px-2 py-1.5 text-center w-8 border-r border-gray-200">NO</th>
              <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-200">{labelBaris}</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right border-r border-gray-300">{labelKolom3}</th>
              {tampilPenumpang && (
                <KepalaGrupPenumpang kelas="px-2 py-1 text-center border-r border-b border-gray-300 whitespace-nowrap" />
              )}
              <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-gray-300">CASH</th>
              <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-gray-300">QRIS</th>
              <th colSpan={kolomFee} className="px-2 py-1 text-center border-r border-b border-gray-300">POTONGAN FEE</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right leading-tight border-r border-gray-300">
                <span className="block">NET</span>
                <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">SALES</span>
              </th>
              {adaAksi && <th rowSpan={2} className="px-2 py-1.5 text-center print-hidden">AKSI</th>}
            </tr>
            <tr className="bg-gray-50 text-gray-700 border-b-2 border-gray-300">
              {tampilPenumpang && (
                <KepalaSubPenumpang kelas="px-2 py-1 text-center border-r border-gray-200 whitespace-nowrap" />
              )}
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">SALES</th>
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">SALES</th>
              <th className="px-2 py-1 text-right border-r border-gray-200 leading-tight whitespace-nowrap">
                <span className="block">AGEN</span>
                <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">{angkaTarif(feeMin, feeMax)}</span>
              </th>
              <th className="px-2 py-1 text-right border-r border-gray-300 leading-tight whitespace-nowrap">
                <span className="block">PLTFRM</span>
                <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">
                  {angkaTarif(feePlatformMin, feePlatformMax)}
                </span>
              </th>
              {tampilOnline && (
                <th className="px-2 py-1 text-right border-r border-gray-300 leading-tight whitespace-nowrap">
                  <span className="block">ONLINE</span>
                  <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">
                    {angkaTarif(feeOnlineMin, feeOnlineMax)}
                  </span>
                </th>
              )}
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
                {tampilPenumpang && (
                  <SelPenumpang
                    angka={dariHitung(b.penumpang || kosongPenumpang())}
                    kelas="px-2 py-1.5 text-center"
                  />
                )}
                <td className="px-2 py-1.5 text-right text-gray-900">{b.tiketCash || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900 whitespace-nowrap">
                  {b.tiketCash > 0 ? formatAngka(b.nilaiCash) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right text-gray-900">{b.tiketQris || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900 whitespace-nowrap">
                  {b.tiketQris > 0 ? formatAngka(b.nilaiQris) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(b.fee)}</td>
                <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(b.feePlatform)}</td>
                {tampilOnline && (
                  <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(b.feeOnline)}</td>
                )}
                <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(b.bersih)}</td>
                {adaAksi && (
                  <td className="px-2 py-1.5 text-center print-hidden">
                    <button
                      onClick={() => onRinci?.(b)}
                      className="bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded text-[10px] md:text-xs font-bold transition"
                    >
                      RINCI
                    </button>
                  </td>
                )}
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <td colSpan={2} className="px-2 py-1.5 text-left font-bold text-gray-900">{labelTotal}</td>
              <td className="px-2 py-1.5 text-left text-[9px] md:text-xs text-gray-600">{catatanTotal}</td>
              {tampilPenumpang && (
                <SelPenumpang
                  angka={dariHitung(total.penumpang || kosongPenumpang())}
                  kelas="px-2 py-1.5 text-center"
                />
              )}
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.tiketCash}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(total.nilaiCash)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.tiketQris}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(total.nilaiQris)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(total.fee)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(total.feePlatform)}</td>
              {tampilOnline && (
                <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(total.feeOnline)}</td>
              )}
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(total.bersih)}</td>
              {adaAksi && <td className="print-hidden" />}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
