'use client'

// components/fee/TabelPerTanggalFee.tsx
// Tabel fee PER TANGGAL (satu baris = satu tanggal), dipakai Laporan Fee
// Bulanan supaya angka tiap tanggal langsung terbaca tanpa kolom KAPAL.
//
// Bentuk kepala tabel (mengikuti permintaan pemilik):
//   TANGGAL | TOTAL (AGEN, TIKET) | CASH (TIKET, SALES) | QRIS (TIKET, SALES)
//           | POTONGAN FEE (AGEN, PLTFRM) | NET SALES | AKSI
// Nama kolom di lapis atas, angka tarif di lapis bawah → kolom fee tetap sempit.
//
// Grup TOTAL (jumlah agen yang menjual + tiket) hanya dipakai tampilan
// "Semua Daerah"; rincian per agen tidak perlu kolom itu.
//
// Komposisi penumpang memakai format terbaru pemilik (7 Des 2026):
//   DEWASA (L | P | T) lalu ANAK (> 3Th | < 3Th | T)
// lihat components/KolomPenumpang.tsx.
import { angkaTarif } from '@/lib/fee'
import { netTampil, type KelompokUang } from '@/lib/laporanFee'
import { formatAngka, formatTanggalPendek } from '@/lib/periode'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'
import type { HitungPenumpang } from '@/lib/ringkasanPenumpang'
import {
  dariHitung,
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang
} from '@/components/KolomPenumpang'

export type BarisPerTanggalFee = {
  /** Tanggal YYYY-MM-DD. */
  tanggal: string
  /** Jumlah agen yang menjual pada tanggal itu (hanya dipakai bila tampilTotal). */
  agen: number
  tiket: number
  cash: KelompokUang
  qris: KelompokUang
  /** Total fee AGEN. */
  fee: number
  /** Total fee PLTFRM (offline). */
  feePlatform: number
  /**
   * Total fee ONLINE (web). OPSIONAL: tabel ini tidak punya kolom online, jadi
   * nilainya hanya dipakai untuk mengembalikan potongan ke NET saat saklar
   * "Koneksi Penjualan Online" mati (permintaan pemilik, 29 Des 2026).
   */
  feeOnline?: number
  /** NET = penjualan − fee agen − fee pltfrm − fee online. */
  net: number
  /** Komposisi penumpang tanggal ini (DEWASA L/P/T + ANAK > 3Th/< 3Th/T). */
  penumpang: HitungPenumpang
}

type Props = {
  /** Bar identitas di atas tabel, mis. "Agen : Tarakan ABC - Tarakan / TRK". */
  judul?: string
  /** Keterangan kecil di belakang judul, mis. "3 agen · 11 tiket". */
  info?: string
  /** true = tampilkan grup TOTAL (AGEN + TIKET), dipakai tampilan semua daerah. */
  tampilTotal?: boolean
  baris: BarisPerTanggalFee[]
  /** Baris TOTAL di bawah tabel (jumlah semua tanggal). */
  total: BarisPerTanggalFee
  /** Rentang fee AGEN per tiket untuk angka di bawah label kolom. */
  feeMin: number
  feeMax: number
  /** Rentang fee PLTFRM per tiket. */
  feePlatformMin?: number
  feePlatformMax?: number
  /** Label baris total, default "TOTAL". */
  labelTotal?: string
  /**
   * Tampilkan kolom PLTFRM di grup POTONGAN FEE (default true).
   * Laporan yang dibuka AGEN / PETUGAS memakai false: fee platform adalah
   * pendapatan pemilik (rahasia) — yang boleh tampil hanya fee agen
   * (permintaan pemilik, 7 Des 2026).
   */
  tampilkanFeePlatform?: boolean
  /** Kalau diisi, angka NET SALES + baris tanggal bisa diklik (rincian). */
  onRinci?: (tanggal: string) => void
  /** Isi kolom AGEN pada baris total (mis. "7 agen"); hanya dipakai bila tampilTotal. */
  catatanTotal?: string
}

export default function TabelPerTanggalFee({
  judul,
  info,
  tampilTotal = false,
  baris,
  total,
  feeMin,
  feeMax,
  feePlatformMin = 0,
  feePlatformMax = 0,
  labelTotal = 'TOTAL',
  onRinci,
  catatanTotal,
  // izinRole = izin dari halaman pembungkus (Superadmin/Admin Utama). Hasil
  // akhirnya dipotong lagi oleh SAKLAR PEMILIK di Pusat Kontrol Website.
  tampilkanFeePlatform: izinRole = true
}: Props) {
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const tampilkanFeePlatform = izinRole && saklarFeeTampil
  // Tabel ini TIDAK punya kolom FEE ONLINE, jadi saat saklar "Koneksi Penjualan
  // Online" mati potongan online tidak boleh mengurangi NET yang tercetak
  // (permintaan pemilik, 29 Des 2026: NET harus cocok dengan kolom yang tampil).
  const tampilkanFeeOnline = tampilkanFeePlatform && saklarOnlineAktif

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
      <div className="px-3 py-2 bg-red-50 border-b border-red-100 flex flex-wrap items-center gap-x-3 gap-y-1">
        {judul && <p className="text-xs md:text-sm font-bold text-gray-900">{judul}</p>}
        {info && <span className="text-[10px] md:text-xs font-bold text-gray-900">{info}</span>}
        <span className="text-[9px] md:text-[11px] text-gray-600 ml-auto">Semua angka dalam Rp (Rupiah)</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[10px] md:text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100 text-gray-700 border-b border-gray-300">
              <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-300">TANGGAL</th>
              <KepalaGrupPenumpang kelas="px-2 py-1 text-center border-r border-b border-gray-300" />
              {tampilTotal && (
                <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-gray-300">TOTAL</th>
              )}
              <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-gray-300">CASH</th>
              <th colSpan={2} className="px-2 py-1 text-center border-r border-b border-gray-300">QRIS</th>
              <th colSpan={tampilkanFeePlatform ? 2 : 1} className="px-2 py-1 text-center border-r border-b border-gray-300">POTONGAN FEE</th>
              <th rowSpan={2} className="px-2 py-1.5 text-right leading-tight border-r border-gray-300">
                <span className="block">NET</span>
                <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">SALES</span>
              </th>
            </tr>
            <tr className="bg-gray-50 text-gray-700 border-b-2 border-gray-300">
              <KepalaSubPenumpang kelas="px-2 py-1 text-center border-r border-gray-200 whitespace-nowrap" />
              {tampilTotal && (
                <>
                  <th className="px-2 py-1 text-right border-r border-gray-200">AGEN</th>
                  <th className="px-2 py-1 text-right border-r border-gray-300">TIKET</th>
                </>
              )}
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">SALES</th>
              <th className="px-2 py-1 text-right border-r border-gray-200">TIKET</th>
              <th className="px-2 py-1 text-right border-r border-gray-300">SALES</th>
              <th className="px-2 py-1 text-right border-r border-gray-200 leading-tight whitespace-nowrap">
                <span className="block">AGEN</span>
                <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">{angkaTarif(feeMin, feeMax)}</span>
              </th>
              {tampilkanFeePlatform && (
                <th className="px-2 py-1 text-right border-r border-gray-300 leading-tight whitespace-nowrap">
                  <span className="block">PLTFRM</span>
                  <span className="block text-[9px] md:text-[10px] font-normal text-gray-600">
                    {angkaTarif(feePlatformMin, feePlatformMax)}
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {baris.map((b) => (
              <tr
                key={b.tanggal}
                className={`border-t border-gray-100 ${onRinci ? KELAS_BARIS_KLIK : ''}`}
                onClick={onRinci ? () => onRinci(b.tanggal) : undefined}
              >
                <td className="px-2 py-1.5 text-center font-medium text-gray-900 whitespace-nowrap">
                  {formatTanggalPendek(b.tanggal)}
                </td>
                <SelPenumpang angka={dariHitung(b.penumpang)} kelas="px-2 py-1.5 text-center" />
                {tampilTotal && (
                  <>
                    <td className="px-2 py-1.5 text-right text-gray-700">{b.agen}</td>
                    <td className="px-2 py-1.5 text-right text-gray-900">{b.tiket}</td>
                  </>
                )}
                <td className="px-2 py-1.5 text-right text-gray-900">{b.cash.tiket || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900 whitespace-nowrap">
                  {b.cash.tiket > 0 ? formatAngka(b.cash.penjualan) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right text-gray-900">{b.qris.tiket || '-'}</td>
                <td className="px-2 py-1.5 text-right text-gray-900 whitespace-nowrap">
                  {b.qris.tiket > 0 ? formatAngka(b.qris.penjualan) : '-'}
                </td>
                <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(b.fee)}</td>
                {tampilkanFeePlatform && (
                  <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">
                    {formatAngka(b.feePlatform)}
                  </td>
                )}
                <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">
                  {onRinci ? (
                    <TotalKlik
                      onClick={() => onRinci(b.tanggal)}
                      judul={`Rincian penjualan ${formatTanggalPendek(b.tanggal)}`}
                    >
                      {formatAngka(netTampil(b, tampilkanFeePlatform, tampilkanFeeOnline))}
                    </TotalKlik>
                  ) : (
                    formatAngka(netTampil(b, tampilkanFeePlatform, tampilkanFeeOnline))
                  )}
                </td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <td className="px-2 py-1.5 text-left font-bold text-gray-900">{labelTotal}</td>
              <SelPenumpang angka={dariHitung(total.penumpang)} kelas="px-2 py-1.5 text-center" />
              {tampilTotal && (
                <>
                  <td className="px-2 py-1.5 text-right text-[9px] md:text-xs font-bold text-gray-600">
                    {catatanTotal ?? total.agen}
                  </td>
                  <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.tiket}</td>
                </>
              )}
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.cash.tiket}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">
                {formatAngka(total.cash.penjualan)}
              </td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{total.qris.tiket}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">
                {formatAngka(total.qris.penjualan)}
              </td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(total.fee)}</td>
              {tampilkanFeePlatform && (
                <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">
                  {formatAngka(total.feePlatform)}
                </td>
              )}
              <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(netTampil(total, tampilkanFeePlatform, tampilkanFeeOnline))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
