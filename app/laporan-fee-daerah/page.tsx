'use client'

// app/laporan-fee-daerah/page.tsx
// Rekap Fee SEMUA DAERAH (khusus admin utama): satu baris per daerah, CASH dan
// QRIS dipisah. Mendukung dua periode:
//   ?mode=harian&tanggal=YYYY-MM-DD
//   ?mode=bulanan&bulan=YYYY-MM
//
// Angka per daerah berasal dari muatLaporanFee (lib/laporanFee.ts) sehingga
// aturan CASH/QRIS, snapshot fee, dan pencocokan penjual sama persis dengan
// Laporan Fee Harian/Bulanan.
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { muatLaporanFeeDaerah, type HasilDaerahFee } from '@/lib/laporanFee'
import {
  NAMA_BULAN,
  bulanSekarang,
  formatAngka,
  formatTanggalPendek,
  labelBulan,
  parseBulan
} from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import TabelRekapFee, { type BarisRekapFee } from '@/components/fee/TabelRekapFee'

function tanggalHariIni(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function LaporanFeeDaerahContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const mode = searchParams.get('mode') === 'bulanan' ? 'bulanan' : 'harian'
  const tanggalParam = searchParams.get('tanggal') || ''
  const bulanParam = searchParams.get('bulan') || ''

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasil, setHasil] = useState<HasilDaerahFee | null>(null)

  const tanggalAktif = tanggalParam || tanggalHariIni()
  const bulanAktif = parseBulan(bulanParam) ? bulanParam : bulanSekarang()
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1
  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) currentProfile = await getProfile()
      if (!currentProfile) {
        router.push('/login')
        return
      }

      if (currentProfile.role !== 'admin_utama') {
        setError('Rekap semua daerah hanya untuk Admin Utama.')
        setLoading(false)
        return
      }
      setProfile(currentProfile)
    }
    init()
  }, [router])

  useEffect(() => {
    async function fetchData() {
      if (!profile) return
      setLoading(true)
      setError('')

      const hasilData = await muatLaporanFeeDaerah({ profile, mode, tanggal: tanggalAktif, bulan: bulanAktif })
      if (hasilData.error) {
        setError(hasilData.error)
        setHasil(null)
      } else {
        setHasil(hasilData)
      }
      setLoading(false)
    }
    fetchData()
  }, [profile, mode, tanggalAktif, bulanAktif])

  const gantiTanggal = (nilai: string) => router.replace(`/laporan-fee-daerah?mode=harian&tanggal=${nilai}`)
  const gantiBulan = (nomorBulan: number, tahun: number) =>
    router.replace(`/laporan-fee-daerah?mode=bulanan&bulan=${tahun}-${String(nomorBulan).padStart(2, '0')}`)

  if (loading && !hasil) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const daftarDaerah = hasil?.baris || []
  const totalFee = hasil?.feeAgen || 0
  const totalFeePlatform = hasil?.feePlatform || 0
  const totalFeeOnline = hasil?.feeOnline || 0
  const totalBersih = hasil?.net || 0
  const nilaiLain = hasil?.lain.penjualan || 0

  const barisTabel: BarisRekapFee[] = daftarDaerah.map((d) => ({
    kunci: d.lokasi,
    nama: d.lokasi,
    kode: d.kode,
    kolom3: String(d.agen),
    tiketCash: d.cash.tiket,
    nilaiCash: d.cash.penjualan,
    tiketQris: d.qris.tiket,
    nilaiQris: d.qris.penjualan,
    fee: d.feeAgen,
    feePlatform: d.feePlatform,
    feeOnline: d.feeOnline,
    bersih: d.net
  }))

  return (
    <div className="print-container min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="max-w-5xl w-full mx-auto">
        {/* Identitas laporan khusus cetak (header layar disembunyikan saat print). */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-gray-900">Rekap Fee Semua Daerah</p>
              <p className="text-[11px] text-gray-700">
                {mode === 'harian' ? formatTanggalPendek(tanggalAktif) : labelBulan(bulanAktif)} · Cash &amp; QRIS dipisah ·
                fee per tiket
              </p>
            </div>
            <p className="text-[11px] text-gray-700 text-right whitespace-nowrap">Semua angka dalam Rp (Rupiah)</p>
          </div>
        </div>
        <div className="flex justify-between items-start gap-2 mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">Rekap Fee Semua Daerah</h1>
            <p className="text-[10px] md:text-sm font-bold text-red-600 mt-0.5">
              {mode === 'harian' ? formatTanggalPendek(tanggalAktif) : labelBulan(bulanAktif)} &bull;{' '}
              {daftarDaerah.length} daerah
            </p>
            <p className="text-[10px] md:text-xs text-gray-500 mt-0.5">
              Cash (tunai) dan QRIS dipisah &bull; fee dihitung per tiket dewasa
              {hasil && hasil.tiket > 0 ? ` · ${hasil.tiket} tiket` : ''}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            <div className="flex gap-2">
              <button
                onClick={() => setTimeout(() => window.print(), 100)}
                className="bg-red-600 hover:bg-red-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm"
              >
                🖨️ Cetak
              </button>
              <button
                onClick={() => router.push('/laporan-penjualan-admin?menu=fee:agen')}
                className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition"
              >
                Kembali
              </button>
            </div>
            <p className="text-[9px] md:text-[11px] text-gray-600 text-right">Semua angka dalam Rp (Rupiah)</p>
          </div>
        </div>

        <div className="bg-white p-2 md:p-3 rounded shadow mb-3 flex flex-wrap items-center gap-2 print-hidden">
          <div className="flex rounded overflow-hidden border border-gray-300">
            <button
              onClick={() => router.replace(`/laporan-fee-daerah?mode=harian&tanggal=${tanggalAktif}`)}
              className={`px-3 py-1 text-[10px] md:text-sm font-bold transition ${
                mode === 'harian' ? 'bg-red-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
            >
              Harian
            </button>
            <button
              onClick={() => router.replace(`/laporan-fee-daerah?mode=bulanan&bulan=${bulanAktif}`)}
              className={`px-3 py-1 text-[10px] md:text-sm font-bold transition ${
                mode === 'bulanan' ? 'bg-red-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
            >
              Bulanan
            </button>
          </div>

          {mode === 'harian' ? (
            <input
              type="date"
              value={tanggalAktif}
              onChange={(e) => gantiTanggal(e.target.value)}
              className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
            />
          ) : (
            <>
              <select
                value={nomorBulanAktif}
                onChange={(e) => gantiBulan(Number(e.target.value), tahunAktif)}
                className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
              >
                {NAMA_BULAN.map((nama, idx) => (
                  <option key={nama} value={idx + 1}>
                    {nama}
                  </option>
                ))}
              </select>
              <select
                value={tahunAktif}
                onChange={(e) => gantiBulan(nomorBulanAktif, Number(e.target.value))}
                className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
              >
                {daftarTahun.map((tahun) => (
                  <option key={tahun} value={tahun}>
                    {tahun}
                  </option>
                ))}
              </select>
            </>
          )}

          {loading && <span className="text-[10px] md:text-xs text-gray-500">Memuat…</span>}
          <span className="text-[10px] md:text-xs text-gray-500 ml-auto">
            Fee dihitung per tiket dewasa (balita gratis tidak kena fee).
          </span>
        </div>

        {daftarDaerah.length === 0 && (
          <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-600">Belum ada penjualan agen pada periode ini.</p>
          </div>
        )}

        {daftarDaerah.length > 0 && (
          <TabelRekapFee
            judul={`Rekap Fee Semua Daerah — ${mode === 'harian' ? formatTanggalPendek(tanggalAktif) : labelBulan(bulanAktif)}`}
            labelBaris="DAERAH"
            labelKolom3="AGN"
            feeMin={hasil?.feeMin || 0}
            feeMax={hasil?.feeMax || 0}
            feePlatformMin={hasil?.feePlatformTarif.min || 0}
            feePlatformMax={hasil?.feePlatformTarif.max || 0}
            baris={barisTabel}
            total={{
              tiketCash: hasil?.cash.tiket || 0,
              nilaiCash: hasil?.cash.penjualan || 0,
              tiketQris: hasil?.qris.tiket || 0,
              nilaiQris: hasil?.qris.penjualan || 0,
              fee: totalFee,
              feePlatform: totalFeePlatform,
              feeOnline: totalFeeOnline,
              bersih: totalBersih
            }}
            labelTotal="TOTAL SEMUA DAERAH"
            catatanTotal={`${hasil?.agen || 0} agen`}
          />
        )}

        {(nilaiLain > 0 || (hasil?.tiketTanpaPenjual || 0) > 0 || totalFeePlatform > 0) && (
          <div className="mt-2 space-y-1">
            {nilaiLain > 0 && (
              <p className="text-[10px] md:text-xs text-gray-600">
                Catatan: {hasil?.lain.tiket || 0} tiket tidak punya catatan metode bayar (penjualan{' '}
                <span className="font-bold">{formatAngka(nilaiLain)}</span>) — tidak masuk kolom CASH maupun QRIS, tetapi
                tetap dihitung di PENJUALAN (dan NET).
              </p>
            )}
            {totalFeePlatform > 0 && (
              <p className="text-[10px] md:text-xs text-gray-600">
                Fee platform (potongan pemilik): {formatAngka(totalFeePlatform)} — sudah mengurangi NET.
                {totalFeeOnline > 0 ? ` Fee online: ${formatAngka(totalFeeOnline)}.` : ''}
              </p>
            )}
            {(hasil?.tiketTanpaPenjual || 0) > 0 && (
              <p className="text-[10px] md:text-xs text-gray-500">
                Catatan: {hasil?.tiketTanpaPenjual} tiket tidak dicocokkan ke agen (akun penjual tidak ditemukan di daftar
                agen daerahnya).
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function LaporanFeeDaerahPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanFeeDaerahContent />
    </Suspense>
  )
}
