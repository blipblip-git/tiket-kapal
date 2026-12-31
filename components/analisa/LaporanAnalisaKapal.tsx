'use client'

// components/analisa/LaporanAnalisaKapal.tsx
// Laporan Analisa Penjualan Kapal — HARIAN & BULANAN dalam SATU halaman.
//
// Permintaan pemilik (31 Des 2026): perlakuan sama dengan Laporan Analisa
// Penjualan. Tidak ada lagi 2 kartu Harian/Bulanan; pilihannya lewat 2 ikon
// berdampingan di kepala laporan. Tampilan BULANAN berupa tabel per TANGGAL
// dengan kolom per kapal, dan baris tanggalnya bisa diklik untuk masuk ke
// tampilan harian tanggal tersebut.
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { Profile } from '@/lib/supabase'
import { bulanSekarang, formatAngka, labelBulan, parseBulan } from '@/lib/periode'
import {
  formatPersen,
  labelTanggal,
  muatAnalisaPenjualanKapal,
  muatAnalisaPenjualanKapalBulanan,
  tanggalWITA,
  type HasilKapalAnalisa,
  type HasilKapalBulananAnalisa
} from '@/lib/analisaPenjualan'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import TabelAnalisaKapalBulanan from '@/components/analisa/TabelAnalisaKapalBulanan'
import type { ModeAnalisa } from '@/components/analisa/LaporanAnalisaPenjualan'

function tanggalValid(tanggal: string | null): tanggal is string {
  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return false
  return !Number.isNaN(new Date(`${tanggal}T00:00:00Z`).getTime())
}

export default function LaporanAnalisaKapal({
  profile,
  mode
}: {
  profile: Profile
  mode: ModeAnalisa
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tanggalParam = searchParams.get('tanggal')
  const bulanParam = searchParams.get('bulan')
  const [tanggal, setTanggal] = useState(() =>
    tanggalValid(tanggalParam) ? tanggalParam : tanggalWITA()
  )
  const [bulan, setBulan] = useState(() =>
    parseBulan(bulanParam) ? (bulanParam as string) : bulanSekarang()
  )
  const [hasil, setHasil] = useState<HasilKapalAnalisa | null>(null)
  const [hasilBulanan, setHasilBulanan] = useState<HasilKapalBulananAnalisa | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let masihAktif = true
    async function muat() {
      setLoading(true)
      setError('')
      const data = mode === 'harian'
        ? await muatAnalisaPenjualanKapal({ profile, tanggal })
        : await muatAnalisaPenjualanKapalBulanan({ profile, bulan })
      if (!masihAktif) return
      if (mode === 'harian') setHasil(data as HasilKapalAnalisa)
      else setHasilBulanan(data as HasilKapalBulananAnalisa)
      setError(data.error || '')
      setLoading(false)
    }
    muat()
    return () => { masihAktif = false }
  }, [profile, mode, tanggal, bulan])

  const handlePrint = () => setTimeout(() => window.print(), 100)

  /** Alamat halaman ini untuk mode/periode tertentu (tombol & klik baris). */
  const alamat = (opsi: { mode: ModeAnalisa; tanggal?: string; bulan?: string }) => {
    const q = new URLSearchParams({ menu: 'kapal', mode: opsi.mode })
    if (opsi.mode === 'harian' && opsi.tanggal) q.set('tanggal', opsi.tanggal)
    if (opsi.mode === 'bulanan' && opsi.bulan) q.set('bulan', opsi.bulan)
    return `/laporan-analisa?${q.toString()}`
  }

  const gantiMode = (baru: ModeAnalisa) => {
    if (baru === mode) return
    router.replace(
      baru === 'harian'
        ? alamat({ mode: 'harian', tanggal })
        : alamat({ mode: 'bulanan', bulan })
    )
  }

  const gantiTanggal = (nilai: string) => {
    if (!nilai) return
    setTanggal(nilai)
    router.replace(alamat({ mode: 'harian', tanggal: nilai }))
  }

  const gantiBulan = (nilai: string) => {
    if (!parseBulan(nilai)) return
    setBulan(nilai)
    router.replace(alamat({ mode: 'bulanan', bulan: nilai }))
  }

  /** Klik baris tanggal di tabel bulanan -> tampilan harian tanggal itu. */
  const bukaHarian = (nilaiTanggal: string) => {
    setTanggal(nilaiTanggal)
    router.push(alamat({ mode: 'harian', tanggal: nilaiTanggal }))
  }

  const baris = hasil?.baris || []
  const total = hasil?.total || 0
  const tertinggi = baris.length > 0 ? baris[0] : null
  const terendah = baris.length > 0 ? baris[baris.length - 1] : null

  return (
    <div className="min-h-screen bg-gray-100 p-3 md:p-6 print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          .print-container { padding: 0 !important; background: #fff !important; }
          table { font-size: 10px; }
          th, td { padding: 3px 5px !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="print-container max-w-5xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4 print-hidden">
          <div className="flex flex-wrap justify-between items-start gap-3">
            <div>
              <h1 className="text-xl md:text-2xl font-bold text-gray-900">Laporan Analisa Penjualan Kapal</h1>
            </div>
            <div className="flex flex-col items-end gap-1">
              <p className="text-[9px] md:text-[11px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={handlePrint} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded text-xs md:text-sm font-bold transition shadow-sm">
                  🖨️ Cetak
                </button>
                <button onClick={() => router.push('/laporan-analisa')} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-xs md:text-sm font-bold transition">
                  &larr; Kembali
                </button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-gray-100">
            {/* 2 ikon berdampingan: Harian (kalender tanggal) & Bulanan (kalender bulan) */}
            <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1" role="group" aria-label="Pilih tampilan laporan">
              <button
                type="button"
                onClick={() => gantiMode('harian')}
                aria-pressed={mode === 'harian'}
                title="Tampilan harian (per tanggal)"
                className={`px-2.5 py-1 rounded text-xs md:text-sm font-bold transition ${mode === 'harian' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:bg-gray-200'}`}
              >
                <span aria-hidden="true">📅</span> Harian
              </button>
              <button
                type="button"
                onClick={() => gantiMode('bulanan')}
                aria-pressed={mode === 'bulanan'}
                title="Tampilan bulanan (per tanggal dalam sebulan)"
                className={`px-2.5 py-1 rounded text-xs md:text-sm font-bold transition ${mode === 'bulanan' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:bg-gray-200'}`}
              >
                <span aria-hidden="true">🗓️</span> Bulanan
              </button>
            </div>

            {mode === 'harian' ? (
              <>
                <label htmlFor="tanggal" className="text-xs md:text-sm font-medium text-gray-700">Tanggal:</label>
                <input id="tanggal"
                  type="date"
                  value={tanggal}
                  onChange={(e) => gantiTanggal(e.target.value)}
                  className="border rounded px-2 py-1 text-xs md:text-sm text-gray-900"
                />
              </>
            ) : (
              <>
                <label htmlFor="bulan" className="text-xs md:text-sm font-medium text-gray-700">Bulan:</label>
                <input id="bulan"
                  type="month"
                  value={bulan}
                  onChange={(e) => gantiBulan(e.target.value)}
                  className="border rounded px-2 py-1 text-xs md:text-sm text-gray-900"
                />
              </>
            )}

            <span className="text-xs text-gray-500 ml-auto">
              {mode === 'harian' ? (
                <>
                  Total: <b className="text-gray-900">{formatAngka(total)}</b>
                  {' • '}
                  {baris.length} kapal
                </>
              ) : (
                <>
                  Total: <b className="text-gray-900">{formatAngka(hasilBulanan?.total || 0)}</b>
                  {' • '}
                  {hasilBulanan?.baris.filter((row) => row.total > 0).length || 0} hari ada penjualan
                </>
              )}
            </span>
          </div>
        </div>

        <div className="hidden print:block mb-4">
          <JudulCetak>LAPORAN ANALISA PENJUALAN KAPAL PER {mode === 'harian' ? 'HARI' : 'BULAN'}</JudulCetak>
          <p className="text-sm text-gray-700 mt-1 text-center">
            {mode === 'harian' ? `Tanggal : ${labelTanggal(tanggal)}` : `Bulan : ${labelBulan(bulan)}`}
          </p>
          {/* Catatan satuan uang menempel di atas tabel (aturan JudulCetak). */}
          <SatuanRupiah />
        </div>

        {loading ? (
          <MemuatPenuh teks="Memuat laporan..." />
        ) : error ? (
          <p className="p-6 text-center text-red-600">{error}</p>
        ) : mode === 'bulanan' ? (
          !hasilBulanan || hasilBulanan.kolom.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-gray-300 p-8 text-center">
              <p className="text-sm text-gray-600">Belum ada penjualan kapal pada bulan ini.</p>
            </div>
          ) : (
            <TabelAnalisaKapalBulanan hasil={hasilBulanan} onBukaHarian={bukaHarian} />
          )
        ) : baris.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-gray-300 p-8 text-center">
            <p className="text-sm text-gray-600">Belum ada penjualan kapal pada tanggal ini.</p>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 px-4 py-2.5 mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[10px] md:text-xs print:shadow-none">
              {tertinggi && (
                <span className="text-green-700">Tertinggi: <b>{tertinggi.nama}</b> ({formatAngka(tertinggi.penjualan)})</span>
              )}
              {terendah && (
                <span className="text-red-700">Terendah: <b>{terendah.nama}</b> ({formatAngka(terendah.penjualan)})</span>
              )}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto print:shadow-none">
              <table className="w-full min-w-[520px] table-fixed border-collapse text-gray-900">
                <colgroup>
                  <col className="w-[44px]" />
                  <col />
                  <col className="w-[130px]" />
                  <col className="w-[64px]" />
                  <col />
                  <col className="w-[88px]" />
                </colgroup>
                <thead className="bg-gray-100">
                  <tr>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">No</th>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">Kapal</th>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">Rute</th>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">Tiket</th>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">Penjualan</th>
                    <th className="border p-2 text-[9px] md:text-xs text-center font-bold">Persentase</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {baris.map((kapal, idx) => (
                    <tr key={kapal.kapalId} className={idx === 0 ? 'bg-green-50' : idx === baris.length - 1 ? 'bg-red-50' : ''}>
                      <td className="border p-2 text-[9px] md:text-xs text-center font-bold tabular-nums">{idx + 1}</td>
                      <td className="border p-2 text-[9px] md:text-xs font-bold leading-tight break-words">{kapal.nama}</td>
                      <td className="border p-2 text-[9px] md:text-xs leading-tight break-words">{kapal.rute}</td>
                      <td className="border p-2 text-[9px] md:text-xs text-center tabular-nums">{kapal.tiket}</td>
                      <td className="border p-2 text-[9px] md:text-xs text-right whitespace-nowrap tabular-nums">{formatAngka(kapal.penjualan)}</td>
                      <td className="border p-2 text-[9px] md:text-xs text-right font-bold whitespace-nowrap tabular-nums">{formatPersen(kapal.persentase)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-blue-600 text-white font-bold">
                  <tr>
                    <td className="border p-2 text-[9px] md:text-xs text-center" colSpan={2}>TOTAL</td>
                    <td className="border p-2 text-[9px] md:text-xs">{baris.length} kapal</td>
                    <td className="border p-2 text-[9px] md:text-xs text-center tabular-nums">{hasil?.totalTiket || 0}</td>
                    <td className="border p-2 text-[9px] md:text-xs text-right whitespace-nowrap tabular-nums">{formatAngka(total)}</td>
                    <td className="border p-2 text-[9px] md:text-xs text-right whitespace-nowrap tabular-nums">{total > 0 ? '100%' : '0%'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
