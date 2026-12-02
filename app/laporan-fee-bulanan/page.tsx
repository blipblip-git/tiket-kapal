'use client'

// app/laporan-fee-bulanan/page.tsx
// Laporan Fee Bulanan: rekap fee agen per tanggal & kapal untuk satu daerah
// (semua agen tampil), atau khusus agen yang sedang login (?saya=1).
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { muatLaporanFee, type HasilLaporanFee } from '@/lib/laporanFee'
import { kodeDaerah } from '@/lib/fee'
import { NAMA_BULAN, bulanSekarang, formatAngka, formatRupiah, labelBulan, parseBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import TabelRekapFee from '@/components/fee/TabelRekapFee'
import TabelDetailFee from '@/components/fee/TabelDetailFee'

function LaporanFeeBulananContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lokasiParam = searchParams.get('lokasi') || ''
  const bulanParam = searchParams.get('bulan') || ''
  const sayaParam = searchParams.get('saya') === '1'

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasil, setHasil] = useState<HasilLaporanFee | null>(null)

  const bulanAktif = parseBulan(bulanParam) ? bulanParam : bulanSekarang()
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1
  const sayaSendiri = sayaParam || profile?.role === 'agen'

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) currentProfile = await getProfile()
      if (!currentProfile) { router.push('/login'); return }

      const role = currentProfile.role
      if (role !== 'admin_utama' && role !== 'superadmin' && role !== 'agen') {
        setError('Anda tidak punya akses ke Laporan Fee.')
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

      const hasilData = await muatLaporanFee({
        profile,
        mode: 'bulanan',
        bulan: bulanAktif,
        lokasi: sayaSendiri ? '' : lokasiParam,
        sayaSendiri
      })

      if (hasilData.error) {
        setError(hasilData.error)
        setHasil(null)
      } else {
        setHasil(hasilData)
      }
      setLoading(false)
    }
    fetchData()
  }, [profile, bulanAktif, lokasiParam, sayaSendiri])

  const gantiBulan = (nomorBulan: number, tahun: number) => {
    const bulanBaru = `${tahun}-${String(nomorBulan).padStart(2, '0')}`
    const dasar = sayaSendiri ? '/laporan-fee-bulanan?saya=1' : `/laporan-fee-bulanan?lokasi=${encodeURIComponent(lokasiParam)}`
    router.replace(`${dasar}&bulan=${bulanBaru}`)
  }

  const menuKembali = sayaSendiri
    ? '/agen/laporan-fee'
    : `/laporan-penjualan-admin?menu=fee:agen:${encodeURIComponent(lokasiParam)}`

  if (loading && !hasil) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const judulDaerah = sayaSendiri
    ? `${profile.nama} - ${profile.lokasi || '-'} / ${kodeDaerah(String(profile.lokasi || ''))}`
    : `${lokasiParam} / ${kodeDaerah(lokasiParam)}`
  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]

  // Angka ringkas (dipakai rekap agen dan catatan kaki).
  const daftarBlok = hasil?.blok || []
  const tiketCash = hasil?.cash.tiket || 0
  const tiketQris = hasil?.qris.tiket || 0
  const nilaiCash = hasil?.cash.penjualan || 0
  const nilaiQris = hasil?.qris.penjualan || 0
  const nilaiLain = hasil?.lain.penjualan || 0
  const totalTiket = hasil?.totalTiket || 0
  const totalFee = hasil?.totalFee || 0
  const totalBersih = (hasil?.totalPenjualan || 0) - totalFee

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
          <p className="text-sm font-bold text-gray-900">Laporan Fee Bulanan — {judulDaerah}</p>
          <p className="text-[11px] text-gray-700">{labelBulan(bulanAktif)} · Cash &amp; QRIS dipisah · fee per tiket</p>
        </div>
        <div className="flex justify-between items-start gap-2 mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">Laporan Fee Bulanan</h1>
            <p className="text-[10px] md:text-sm font-bold text-red-600 mt-0.5">{judulDaerah} &bull; {labelBulan(bulanAktif)}</p>
            <p className="text-[10px] md:text-xs text-gray-500 mt-0.5">
              Cash (tunai) dan QRIS dipisah &bull; fee dihitung per tiket dewasa
              {totalTiket > 0 ? ` · ${totalTiket} tiket` : ''}
            </p>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            {profile.role === 'admin_utama' && !sayaSendiri && (
              <button
                onClick={() => router.push(`/laporan-fee-daerah?mode=bulanan&bulan=${bulanAktif}`)}
                className="bg-gray-800 hover:bg-gray-900 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm"
              >
                🗺️ Semua Daerah
              </button>
            )}
            <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm">🖨️ Cetak</button>
            <button onClick={() => router.push(menuKembali)} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition">Kembali</button>
          </div>
        </div>

        <div className="bg-white p-2 md:p-3 rounded shadow mb-3 flex flex-wrap items-center gap-2 print-hidden">
          <label className="text-[10px] md:text-sm font-medium text-gray-700">Periode:</label>
          <select value={nomorBulanAktif} onChange={(e) => gantiBulan(Number(e.target.value), tahunAktif)} className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white">
            {NAMA_BULAN.map((nama, idx) => (
              <option key={nama} value={idx + 1}>{nama}</option>
            ))}
          </select>
          <select value={tahunAktif} onChange={(e) => gantiBulan(nomorBulanAktif, Number(e.target.value))} className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white">
            {daftarTahun.map((tahun) => (
              <option key={tahun} value={tahun}>{tahun}</option>
            ))}
          </select>
          <span className="text-[10px] md:text-xs text-gray-500 ml-auto">
            Fee dihitung per tiket dewasa (balita gratis tidak kena fee).
          </span>
        </div>

        {(hasil?.blok.length || 0) === 0 && (
          <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-600">Belum ada penjualan agen pada bulan ini.</p>
          </div>
        )}

        {daftarBlok.length > 0 && (
          <>
            <TabelRekapFee
              judul="Rekap Fee Agen — Cash & Qris"
              labelBaris="AGEN"
              labelKolom3="FEE / TIKET"
              feeMin={hasil?.feeMin || 0}
              feeMax={hasil?.feeMax || 0}
              baris={daftarBlok.map((b) => ({
                kunci: b.penjual.id,
                nama: b.penjual.nama,
                kode: b.penjual.kode,
                kolom3: b.feeMin === b.feeMax ? formatAngka(b.feeMax) : `${formatAngka(b.feeMin)} – ${formatAngka(b.feeMax)}`,
                tiketCash: b.cash.tiket,
                nilaiCash: b.cash.penjualan,
                tiketQris: b.qris.tiket,
                nilaiQris: b.qris.penjualan,
                fee: b.total,
                bersih: b.penjualan - b.total
              }))}
              total={{
                tiketCash,
                nilaiCash,
                tiketQris,
                nilaiQris,
                fee: totalFee,
                bersih: totalBersih
              }}
              labelTotal="TOTAL SEMUA AGEN"
              catatanTotal={`${daftarBlok.length} agen`}
            />

            {daftarBlok.map((blok) => (
              <TabelDetailFee
                key={blok.penjual.id}
                blok={blok}
                mode="bulanan"
                onRinci={(baris) =>
                  router.push(
                    `/laporan-fee-harian?${sayaSendiri ? 'saya=1&' : `lokasi=${encodeURIComponent(lokasiParam)}&`}` +
                      `tanggal=${baris.tanggal}`
                  )
                }
              />
            ))}
          </>
        )}

        {(nilaiLain > 0 || (hasil?.tiketTanpaPenjual || 0) > 0 || (hasil?.feePlatform.total || 0) > 0) && (
          <div className="mt-2 space-y-1">
            {nilaiLain > 0 && (
              <p className="text-[10px] md:text-xs text-gray-600">
                Catatan: {hasil?.lain.tiket || 0} tiket tidak punya catatan metode bayar (penjualan{' '}
                <span className="font-bold">{formatRupiah(nilaiLain)}</span>) — tidak masuk kolom CASH maupun QRIS, tetapi
                tetap dihitung di PENJUALAN BERSIH.
              </p>
            )}
            {(hasil?.feePlatform.total || 0) > 0 && (
              <p className="text-[10px] md:text-xs text-gray-600">
                Info fee platform: {formatRupiah(hasil?.feePlatform.total || 0)} (bukan fee agen, tidak mengurangi
                PENJUALAN BERSIH).
              </p>
            )}
            {(hasil?.tiketTanpaPenjual || 0) > 0 && (
              <p className="text-[10px] md:text-xs text-gray-500">
                Catatan: {hasil?.tiketTanpaPenjual} tiket tidak dicocokkan ke agen (akun penjual tidak ditemukan di daftar
                agen daerah ini).
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function LaporanFeeBulananPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanFeeBulananContent />
    </Suspense>
  )
}
