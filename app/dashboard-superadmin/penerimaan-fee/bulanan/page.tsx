'use client'

// app/dashboard-superadmin/penerimaan-fee/bulanan/page.tsx
// Fee Platform bulanan: semua penjualan offline dari semua penyewa,
// dikelompokkan per penyewa + tanggal + kapal.
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { muatLaporanFeePlatform, type HasilLaporanPlatform } from '@/lib/laporanFee'
import { NAMA_BULAN, bulanSekarang, formatAngka, formatTanggalPendek, labelBulan, parseBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak from '@/components/JudulCetak'
import { TotalKlik, KELAS_BARIS_KLIK_GELAP } from '@/components/TotalKlik'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'

function FeePlatformBulananContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const bulanParam = searchParams.get('bulan') || ''
  const bulanAktif = parseBulan(bulanParam) ? bulanParam : bulanSekarang()
  const kanalDiminta: 'offline' | 'online' = searchParams.get('kanal') === 'online' ? 'online' : 'offline'
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1

  const [siap, setSiap] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasil, setHasil] = useState<HasilLaporanPlatform | null>(null)

  // Saklar "Koneksi Penjualan Online" mati: kanal online tidak boleh dibuka
  // walau lewat tautan langsung (?kanal=online) — dialihkan ke kanal offline
  // (permintaan pemilik, 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const kanal: 'offline' | 'online' = kanalDiminta === 'online' && saklarOnlineAktif ? 'online' : 'offline'

  useEffect(() => {
    async function cekAkses() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/superadmin'); return }
      const { data: p } = await supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle()
      if (!p || (p.role || '').trim().toLowerCase() !== 'superadmin') {
        setError('Akses ditolak. Halaman ini khusus Superadmin.')
        setLoading(false)
        return
      }
      setSiap(true)
    }
    cekAkses()
  }, [router])

  useEffect(() => {
    async function fetchData() {
      if (!siap) return
      setLoading(true)
      setError('')
      const data = await muatLaporanFeePlatform({ mode: 'bulanan', bulan: bulanAktif, kanal })
      if (data.error) setError(data.error)
      setHasil(data.error ? null : data)
      setLoading(false)
    }
    fetchData()
  }, [siap, bulanAktif, kanal])

  const gantiBulan = (nomorBulan: number, tahun: number) => {
    const bulanBaru = `${tahun}-${String(nomorBulan).padStart(2, '0')}`
    router.replace(`/dashboard-superadmin/penerimaan-fee/bulanan?bulan=${bulanBaru}&kanal=${kanal}`)
  }

  if (loading && !hasil) return <MemuatPenuh gelap />
  if (error) return <p className="p-6 text-center text-red-500 bg-gray-900 min-h-screen">{error}</p>

  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]

  return (
    <div className="min-h-screen bg-gray-900 p-4 md:p-6 text-white print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body { background: white !important; color: black !important; }
          .print-hidden { display: none !important; }
          .kartu-cetak { background: white !important; color: black !important; border-color: #ddd !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="max-w-5xl mx-auto">
        {/* Identitas khusus cetak (kartu layar atas print-hidden) + satuan uang. */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <JudulCetak align="left">
            <p className="text-sm font-bold text-gray-900">Fee Platform Bulanan — {labelBulan(bulanAktif)}</p>
            <p className="text-[11px] text-gray-700">semua penyewa &bull; {kanal === 'online' ? 'Online (web)' : 'Offline (petugas/agen)'}</p>
          </JudulCetak>
        </div>

        <div className="flex justify-between items-start gap-2 mb-4 bg-red-950 border border-red-800 p-4 rounded-xl print-hidden">
          <div>
            <h1 className="text-xl font-bold">Fee Platform Bulanan</h1>
            <p className="text-sm text-red-200">
              {labelBulan(bulanAktif)} &bull; semua penyewa &bull; {kanal === 'online' ? 'Online (web)' : 'Offline (petugas/agen)'}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <p className="text-[11px] text-red-200">Semua angka dalam Rp (Rupiah)</p>
            <div className="flex gap-2">
              <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-sm font-bold">🖨️ Cetak</button>
              <button onClick={() => router.push('/dashboard-superadmin/penerimaan-fee')} className="bg-gray-800 hover:bg-gray-700 text-white px-3 py-2 rounded text-sm font-bold border border-gray-700">Kembali</button>
            </div>
          </div>
        </div>

        <div className="bg-gray-800 border border-gray-700 p-3 rounded mb-4 flex flex-wrap items-center gap-3 print-hidden">
          <div className="flex rounded-md overflow-hidden border border-gray-600">
            <button
              onClick={() => router.replace(`/dashboard-superadmin/penerimaan-fee/bulanan?bulan=${bulanAktif}&kanal=offline`)}
              className={`px-3 py-1.5 text-xs font-bold ${kanal === 'offline' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
            >
              Offline
            </button>
            {saklarOnlineAktif && (
              <button
                onClick={() => router.replace(`/dashboard-superadmin/penerimaan-fee/bulanan?bulan=${bulanAktif}&kanal=online`)}
                className={`px-3 py-1.5 text-xs font-bold ${kanal === 'online' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
              >
                Online
              </button>
            )}
          </div>
          <label htmlFor="nomor-bulan-aktif" className="text-sm font-medium text-gray-300">Periode:</label>
          <select id="nomor-bulan-aktif" value={nomorBulanAktif} onChange={(e) => gantiBulan(Number(e.target.value), tahunAktif)} className="border border-gray-600 bg-gray-900 text-white rounded px-2 py-1 text-sm">
            {NAMA_BULAN.map((nama, idx) => (
              <option key={nama} value={idx + 1}>{nama}</option>
            ))}
          </select>
          <select name="tahun-aktif" aria-label="Pilih tahun" value={tahunAktif} onChange={(e) => gantiBulan(nomorBulanAktif, Number(e.target.value))} className="border border-gray-600 bg-gray-900 text-white rounded px-2 py-1 text-sm">
            {daftarTahun.map((tahun) => (
              <option key={tahun} value={tahun}>{tahun}</option>
            ))}
          </select>
          <span className="text-xs text-gray-400 ml-auto">Fee sesuai setelan tiap penyewa</span>
        </div>

        {(hasil?.blok.length || 0) === 0 && (
          <div className="bg-gray-800 border border-gray-700 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-300">Belum ada penjualan {kanal === 'online' ? 'online' : 'offline'} pada bulan ini.</p>
          </div>
        )}

        {(hasil?.blok || []).map((blok) => (
          <div key={blok.operatorId} className="kartu-cetak bg-gray-800 border border-red-800 rounded-xl mb-4 overflow-hidden">
            <div className="bg-red-950 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 print:bg-white">
              <p className="text-sm font-bold text-white print:text-black">{blok.namaPenyewa}</p>
              <span className="text-xs text-red-200 print:text-gray-700">
                {/* Fee online hanya ditulis saat saklar "Koneksi Penjualan
                    Online" hidup (permintaan pemilik, 29 Des 2026). */}
                {saklarOnlineAktif && <>Fee online {formatAngka(blok.feeOnline)} &bull; </>}
                offline {formatAngka(blok.feeOffline)} / tiket
              </span>
              <span className="ml-auto text-xs font-bold text-red-200 print:text-black">
                {blok.tiket} tiket &bull; {formatAngka(blok.total)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] md:text-sm">
                <thead className="bg-gray-900 text-gray-300 print:bg-gray-100 print:text-black">
                  <tr>
                    <th className="px-2 py-1.5 text-center w-10">NO</th>
                    <th className="px-2 py-1.5 text-left">TGL</th>
                    <th className="px-2 py-1.5 text-left">KAPAL</th>
                    <th className="px-2 py-1.5 text-right">TIKET</th>
                    <th className="px-2 py-1.5 text-right">FEE</th>
                    <th className="px-2 py-1.5 text-right">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {blok.baris.map((baris, idx) => {
                    const bukaRinci = () => router.push(`/dashboard-superadmin/penerimaan-fee/harian?tanggal=${baris.tanggal}`)
                    return (
                    <tr
                      key={baris.kunci}
                      className={`border-t border-gray-700 print:border-gray-300 ${KELAS_BARIS_KLIK_GELAP}`}
                      onClick={bukaRinci}
                    >
                      <td className="px-2 py-1.5 text-center text-gray-400 print:text-gray-600">{idx + 1}</td>
                      <td className="px-2 py-1.5 font-medium text-white print:text-black">{formatTanggalPendek(baris.tanggal)}</td>
                      <td className="px-2 py-1.5 text-white print:text-black">{baris.kapal}</td>
                      <td className="px-2 py-1.5 text-right text-white print:text-black">{baris.tiket}</td>
                      <td className="px-2 py-1.5 text-right text-gray-300 print:text-gray-700">{formatAngka(baris.fee)}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-white print:text-black">
                        <TotalKlik onClick={bukaRinci} judul={`Rincian fee ${baris.kapal}`}>
                          {formatAngka(baris.total)}
                        </TotalKlik>
                      </td>
                    </tr>
                    )
                  })}
                  <tr className="border-t-2 border-red-800 bg-red-950/40 print:bg-gray-100">
                    <td colSpan={3} className="px-2 py-1.5 text-right font-bold text-white print:text-black">Subtotal</td>
                    <td className="px-2 py-1.5 text-right font-bold text-white print:text-black">{blok.tiket}</td>
                    <td className="px-2 py-1.5"></td>
                    <td className="px-2 py-1.5 text-right font-bold text-red-300 print:text-black">{formatAngka(blok.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ))}

        {(hasil?.blok.length || 0) > 0 && (
          <div className="kartu-cetak bg-gray-800 border border-red-800 rounded-xl p-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold text-white print:text-black">TOTAL FEE PLATFORM</p>
            <p className="text-sm text-gray-300 print:text-gray-700">{hasil?.totalTiket || 0} tiket</p>
            <p className="ml-auto text-lg font-bold text-red-300 print:text-black">{formatAngka(hasil?.totalFee || 0)}</p>
          </div>
        )}
      </div>
    </div>
  )
}

export default function FeePlatformBulananPage() {
  return (
    <Suspense fallback={<MemuatPenuh gelap />}>
      <FeePlatformBulananContent />
    </Suspense>
  )
}
