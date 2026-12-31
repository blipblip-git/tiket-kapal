'use client'

// components/fee/TabelDetailFee.tsx
// Detail fee satu agen (Lapis 3). CASH dan QRIS ditulis sebagai SUB-BARIS
// dengan kolom METODE, lalu ditutup Subtotal per keberangkatan (kalau ada
// lebih dari satu metode) dan SUBTOTAL AGEN di akhir tabel.
//
// Dipakai Laporan Fee Harian (kolom JAM) & Bulanan (kolom TGL).
//
// Komposisi penumpang (format terbaru pemilik, 7 Des 2026) ditulis setelah
// kolom KAPAL: DEWASA (L | P | T) lalu ANAK (> 3Th | < 3Th | T), satu baris
// dengan data keberangkatan itu (ikut ditulis sekali walau ada sub-baris
// CASH/QRIS). Lihat components/KolomPenumpang.tsx.
import { Fragment } from 'react'
import { netTampil, type BarisFee, type BlokFee, type KelompokUang } from '@/lib/laporanFee'
import { labelTarif } from '@/lib/fee'
import { formatAngka, formatTanggalPendek } from '@/lib/periode'
import { singkatLokasi } from '@/lib/lokasi'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import {
  dariHitung,
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang
} from '@/components/KolomPenumpang'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

type Props = {
  blok: BlokFee
  /** 'harian' = kolom JAM, 'bulanan' = kolom TGL. */
  mode: 'harian' | 'bulanan'
  /** Kalau diisi, angka NET SALES + baris keberangkatan bisa diklik (rincian). */
  onRinci?: (baris: BarisFee) => void
  /**
   * Tampilkan kolom FEE PLTFRM (default true).
   * Laporan yang dibuka AGEN / PETUGAS memakai false: fee platform adalah
   * pendapatan pemilik (rahasia), jadi yang boleh tampil hanya FEE AGEN
   * (permintaan pemilik, 7 Des 2026).
   */
  tampilkanFeePlatform?: boolean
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

export default function TabelDetailFee({
  blok,
  mode,
  onRinci,
  // izinRole = izin dari halaman pembungkus (Superadmin/Admin Utama). Hasil
  // akhirnya dipotong lagi oleh SAKLAR PEMILIK di Pusat Kontrol Website, supaya
  // mode presentasi langsung menyembunyikan fee platform di semua laporan.
  tampilkanFeePlatform: izinRole = true
}: Props) {
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const tampilkanFeePlatform = izinRole && saklarFeeTampil
  // Tabel ini TIDAK punya kolom FEE ONLINE, jadi saat saklar "Koneksi Penjualan
  // Online" mati potongan online juga tidak boleh mengurangi NET yang tercetak
  // (permintaan pemilik, 29 Des 2026: setiap NET harus cocok dengan kolom yang
  // terlihat). Karena kolom online tidak pernah tampil, izinnya ikut PLTFRM.
  const tampilkanFeeOnline = tampilkanFeePlatform && saklarOnlineAktif
  const adaLain = blok.lain.tiket > 0

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
      <div className="bg-red-50 border-b border-red-100 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-xs md:text-sm font-bold text-gray-900">
          Agen : {blok.penjual.nama} - {singkatLokasi(blok.penjual.lokasi) || '-'} / {blok.penjual.kode}
        </p>
        <span className="text-[10px] md:text-xs font-bold text-gray-900">{blok.tiket} tiket</span>
        <span className="text-[10px] md:text-xs font-bold text-red-700">
          Fee agen {formatAngka(blok.total)}
          {tampilkanFeePlatform && <> &bull; Fee pltfrm {formatAngka(blok.feePlatform)}</>}
          {' '}&bull; NET {formatAngka(netTampil(blok, tampilkanFeePlatform, tampilkanFeeOnline))}
        </span>
        <span className="text-[9px] md:text-[11px] text-gray-600 ml-auto">Semua angka dalam Rp (Rupiah)</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[10px] md:text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100 text-gray-700 border-b border-gray-300">
              <th className="px-2 py-1.5 text-center w-8 border-r border-gray-200" rowSpan={2}>NO</th>
              <th className="px-2 py-1.5 text-center border-r border-gray-200" rowSpan={2}>{mode === 'harian' ? 'JAM' : 'TGL'}</th>
              <th className="px-2 py-1.5 text-center border-r border-gray-300" rowSpan={2}>KAPAL</th>
              <KepalaGrupPenumpang kelas="px-2 py-1 text-center border-r border-b border-gray-300 whitespace-nowrap" />
              <th className="px-2 py-1.5 text-center border-r border-gray-200" rowSpan={2}>METODE</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200" rowSpan={2}>TIKET</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200" rowSpan={2}>SALES</th>
              <th className="px-2 py-1.5 text-right border-r border-gray-200 whitespace-nowrap" rowSpan={2}>
                {labelTarif('FEE AGEN', blok.feeMin, blok.feeMax)}
              </th>
              {tampilkanFeePlatform && (
                <th className="px-2 py-1.5 text-right border-r border-gray-200 whitespace-nowrap" rowSpan={2}>FEE PLTFRM</th>
              )}
              <th className="px-2 py-1.5 text-right" rowSpan={2}>NET SALES</th>
            </tr>
            <tr className="bg-gray-50 text-gray-700 border-b-2 border-gray-300">
              <KepalaSubPenumpang kelas="px-2 py-1 text-center border-r border-gray-200 whitespace-nowrap" />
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
                    <tr
                      key={`${baris.kunci}-${s.label}`}
                      className={`border-t border-gray-100 ${bisaRinci && onRinci ? KELAS_BARIS_KLIK : ''}`}
                      onClick={bisaRinci && onRinci ? () => onRinci(baris) : undefined}
                    >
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
                      {i === 0 && (
                        <SelPenumpang
                          angka={dariHitung(baris.penumpang)}
                          rowSpan={sub.length}
                          kelas="px-2 py-1.5 text-center align-top"
                        />
                      )}
                      <td className="px-2 py-1.5 text-left text-gray-600 uppercase">{s.label}</td>
                      <td className="px-2 py-1.5 text-right font-medium text-gray-900">{s.uang.tiket}</td>
                      <td className="px-2 py-1.5 text-right text-gray-900">{formatAngka(s.uang.penjualan)}</td>
                      <td className="px-2 py-1.5 text-right text-gray-700">{formatAngka(s.uang.fee)}</td>
                      {tampilkanFeePlatform && (
                        <td className="px-2 py-1.5 text-right text-gray-700">{formatAngka(s.uang.feePlatform)}</td>
                      )}
                      <td className="px-2 py-1.5 text-right font-bold text-gray-900">
                        {bisaRinci && onRinci ? (
                          <TotalKlik
                            onClick={() => onRinci(baris)}
                            judul={`Rincian penjualan ${teksKapal} ${labelWaktu}`}
                          >
                            {formatAngka(
                              netTampil(
                                { net: s.uang.bersih, feePlatform: s.uang.feePlatform, feeOnline: s.uang.feeOnline },
                                tampilkanFeePlatform,
                                tampilkanFeeOnline
                              )
                            )}
                          </TotalKlik>
                        ) : (
                          formatAngka(
                            netTampil(
                              { net: s.uang.bersih, feePlatform: s.uang.feePlatform, feeOnline: s.uang.feeOnline },
                              tampilkanFeePlatform,
                              tampilkanFeeOnline
                            )
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                  {sub.length > 1 && (
                    <tr className="bg-gray-50 border-t border-gray-300">
                      <td colSpan={10} className="px-2 py-1 text-left font-bold text-gray-900">Subtotal</td>
                      <td className="px-2 py-1 text-right font-bold text-gray-900">{baris.tiket}</td>
                      <td className="px-2 py-1 text-right font-bold text-gray-900">{formatAngka(baris.penjualan)}</td>
                      <td className="px-2 py-1 text-right font-bold text-red-700">{formatAngka(baris.total)}</td>
                      {tampilkanFeePlatform && (
                        <td className="px-2 py-1 text-right font-bold text-red-700">{formatAngka(baris.feePlatform)}</td>
                      )}
                      <td className="px-2 py-1 text-right font-bold text-gray-900">{formatAngka(netTampil(baris, tampilkanFeePlatform, tampilkanFeeOnline))}</td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            <tr className="border-t-2 border-red-100 bg-red-50/50">
              {/* SUBTOTAL AGEN sekarang memuat JUMLAH PENUMPANG di kolom
                  DEWASA/ANAK (dulu kolomnya dibiarkan kosong sehingga subtotal
                  agen tidak memperlihatkan berapa orang yang dijual —
                  permintaan pemilik, 7 Des 2026). Kolom METODE tetap satu sel
                  kosong supaya posisi kolom uang tidak bergeser. */}
              <td colSpan={3} className="px-2 py-1.5 text-left font-bold text-gray-900 uppercase">
                Subtotal Agen
              </td>
              <SelPenumpang
                angka={dariHitung(blok.penumpang)}
                kelas="px-2 py-1.5 text-center font-bold"
              />
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{blok.tiket}</td>
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(blok.penjualan)}</td>
              <td className="px-2 py-1.5 text-right font-bold text-red-700">{formatAngka(blok.total)}</td>
              {tampilkanFeePlatform && (
                <td className="px-2 py-1.5 text-right font-bold text-red-700">{formatAngka(blok.feePlatform)}</td>
              )}
              <td className="px-2 py-1.5 text-right font-bold text-gray-900">{formatAngka(netTampil(blok, tampilkanFeePlatform, tampilkanFeeOnline))}</td>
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
