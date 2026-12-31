'use client'

// components/analisa/LaporanAnalisaPenjualan.tsx
// Laporan Analisa Penjualan — HARIAN dan BULANAN dalam SATU halaman.
//
// Permintaan pemilik (31 Des 2026):
//  • Kartu "Analisa Penjualan Harian" & "Analisa Penjualan Bulanan" dihapus.
//    Mengklik kartu "Laporan Analisa Penjualan" langsung masuk ke laporan
//    (tampilan harian), judul tanpa kata "Harian".
//  • Di kepala halaman ada 2 ikon berdampingan: Harian (kalender tanggal) dan
//    Bulanan (kalender bulan) untuk berpindah tampilan.
//  • Tampilan bulanan = tabel per TANGGAL:
//        TGL | SELLER: PETUGAS | % | AGEN | % | ONLINE | %
//    Baris tanggal bisa diklik -> langsung masuk tampilan harian tanggal itu.
//  • Baris "KEBERANGKATAN (SEMUA)" dihapus (kanal lama, selalu 0).
//  • Lebar kolom dibuat tetap (table-fixed) supaya tidak ada kolom yang
//    kelewat lebar / kelewat sempit.
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { Profile } from '@/lib/supabase'
import { bulanSekarang, formatAngka, labelBulan, parseBulan } from '@/lib/periode'
import { singkatLokasi } from '@/lib/lokasi'
import {
  formatPersen,
  labelTanggal,
  muatAnalisaPenjualanBulanan,
  muatAnalisaPenjualanHarian,
  tanggalWITA,
  type BlokDaerahAnalisa,
  type HasilBulananAnalisa,
  type HasilHarianAnalisa
} from '@/lib/analisaPenjualan'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import TabelAnalisaBulanan from '@/components/analisa/TabelAnalisaBulanan'

export type ModeAnalisa = 'harian' | 'bulanan'

function tanggalValid(tanggal: string | null): tanggal is string {
  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return false
  return !Number.isNaN(new Date(`${tanggal}T00:00:00Z`).getTime())
}

/** Kategori yang ditampilkan di tabel harian (yang 0 disembunyikan). */
function kategoriTampil(blok: BlokDaerahAnalisa) {
  return blok.kategori.filter(
    (item) => item.penjualan > 0 || ['online', 'agen'].includes(item.key)
  )
}

function urutPenjualan(blok: BlokDaerahAnalisa) {
  return [...kategoriTampil(blok)].sort(
    (a, b) => b.penjualan - a.penjualan || a.label.localeCompare(b.label)
  )
}


export default function LaporanAnalisaPenjualan({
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
  const [hasilHarian, setHasilHarian] = useState<HasilHarianAnalisa | null>(null)
  const [hasilBulanan, setHasilBulanan] = useState<HasilBulananAnalisa | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let masihAktif = true
    async function muat() {
      setLoading(true)
      setError('')
      const data = mode === 'harian'
        ? await muatAnalisaPenjualanHarian({ profile, tanggal })
        : await muatAnalisaPenjualanBulanan({ profile, bulan })
      if (!masihAktif) return
      if (mode === 'harian') setHasilHarian(data as HasilHarianAnalisa)
      else setHasilBulanan(data as HasilBulananAnalisa)
      setError(data.error || '')
      setLoading(false)
    }
    muat()
    return () => { masihAktif = false }
  }, [profile, mode, tanggal, bulan])

  const handlePrint = () => setTimeout(() => window.print(), 100)

  /** Alamat halaman ini untuk mode/periode tertentu (tombol & klik baris). */
  const alamat = (opsi: { mode: ModeAnalisa; tanggal?: string; bulan?: string }) => {
    const q = new URLSearchParams({ menu: 'penjualan', mode: opsi.mode })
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


  return (
    <div className="min-h-screen bg-gray-100 p-3 md:p-6 print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          .print-container { padding: 0 !important; background: #fff !important; }
          .blok-daerah { break-inside: avoid; page-break-inside: avoid; box-shadow: none !important; }
          table { font-size: 10px; }
          th, td { padding: 3px 5px !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="print-container max-w-5xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4 print-hidden">
          <div className="flex flex-wrap justify-between items-start gap-3">
            <div>
              <h1 className="text-xl md:text-2xl font-bold text-gray-900">Laporan Analisa Penjualan</h1>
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
                  Total: <b className="text-gray-900">{formatAngka(hasilHarian?.total || 0)}</b>
                  {' • '}
                  {hasilHarian?.daerah.length || 0} daerah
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
          <JudulCetak>
            {mode === 'harian' ? 'LAPORAN ANALISA PENJUALAN PER HARI' : 'LAPORAN ANALISA PENJUALAN PER BULAN'}
          </JudulCetak>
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
          !hasilBulanan || hasilBulanan.baris.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-gray-300 p-8 text-center">
              <p className="text-sm text-gray-600">Belum ada penjualan pada bulan ini.</p>
            </div>
          ) : (
            <TabelAnalisaBulanan hasil={hasilBulanan} onBukaHarian={bukaHarian} />
          )
        ) : !hasilHarian || hasilHarian.daerah.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-gray-300 p-8 text-center">
            <p className="text-sm text-gray-600">Belum ada rute/penjualan pada tanggal ini.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {hasilHarian.daerah.map((blok) => {
              const urut = urutPenjualan(blok)
              const tertinggi = blok.total > 0 ? urut[0] : null
              const terendah = blok.total > 0 ? urut[urut.length - 1] : null
              return (
                <section key={blok.daerah} className="blok-daerah bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                  <div className="px-4 py-3 border-b bg-gray-50">
                    <h2 className="text-base md:text-lg font-bold text-gray-900">Daerah : {singkatLokasi(blok.daerah)}</h2>
                    <p className="text-[11px] md:text-xs text-gray-600">Tanggal : {labelTanggal(tanggal)}</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[420px] table-fixed border-collapse text-gray-900">
                      <colgroup>
                        <col className="w-[38%]" />
                        <col className="w-[36%]" />
                        <col className="w-[26%]" />
                      </colgroup>
                      <thead className="bg-gray-100">
                        <tr>
                          <th className="border p-2 text-[10px] md:text-xs text-center font-bold">Petugas</th>
                          <th className="border p-2 text-[10px] md:text-xs text-center font-bold">Penjualan</th>
                          <th className="border p-2 text-[10px] md:text-xs text-center font-bold">Persentase</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {kategoriTampil(blok).map((kategori) => (
                          <tr key={kategori.key} className={kategori.penjualan === 0 ? 'text-gray-400' : ''}>
                            <td className="border p-2 text-xs md:text-sm font-bold leading-tight">{kategori.label}</td>
                            <td className="border p-2 text-xs md:text-sm text-right whitespace-nowrap tabular-nums">{formatAngka(kategori.penjualan)}</td>
                            <td className="border p-2 text-xs md:text-sm text-right font-bold whitespace-nowrap tabular-nums">{formatPersen(kategori.persentase)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-blue-600 text-white font-bold">
                        <tr>
                          <td className="border p-2 text-xs md:text-sm">TOTAL</td>
                          <td className="border p-2 text-xs md:text-sm text-right whitespace-nowrap tabular-nums">{formatAngka(blok.total)}</td>
                          <td className="border p-2 text-xs md:text-sm text-right whitespace-nowrap tabular-nums">{blok.total > 0 ? '100%' : '0%'}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  {tertinggi && terendah && (
                    <div className="px-4 py-2 border-t bg-gray-50 flex flex-wrap gap-x-5 gap-y-1 text-[10px] md:text-xs">
                      <span className="text-green-700">Tertinggi: <b>{tertinggi.label}</b> ({formatAngka(tertinggi.penjualan)})</span>
                      <span className="text-red-700">Terendah: <b>{terendah.label}</b> ({formatAngka(terendah.penjualan)})</span>
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
