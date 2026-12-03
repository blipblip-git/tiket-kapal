'use client'

// app/laporan-fee-harian/page.tsx
// Laporan Fee Harian & Bulanan (SATU halaman, toggle di atas):
// fee agen per tiket + FEE PLTFRM untuk satu daerah (semua agen tampil), atau
// khusus agen yang sedang login (?saya=1).
//
// Aturan uang (sama untuk REAL & DEMO):
//   NET = PENJUALAN − FEE AGEN − FEE PLTFRM (− FEE ONLINE)
// Penjualan selalu harga jadwal (harga pemilik), bukan total bayar pembeli.
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { muatLaporanFee, type HasilLaporanFee } from '@/lib/laporanFee'
import { kodeDaerah } from '@/lib/fee'
import { NAMA_BULAN, bulanSekarang, formatAngka, formatTanggalPendek, labelBulan, parseBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import TabelRekapFee from '@/components/fee/TabelRekapFee'
import TabelDetailFee from '@/components/fee/TabelDetailFee'

function tanggalHariIni(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function LaporanFeeContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lokasiParam = searchParams.get('lokasi') || ''
  const tanggalParam = searchParams.get('tanggal') || ''
  const bulanParam = searchParams.get('bulan') || ''
  const modeParam = searchParams.get('mode') === 'bulanan' ? 'bulanan' : 'harian'
  const sayaParam = searchParams.get('saya') === '1'

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasil, setHasil] = useState<HasilLaporanFee | null>(null)

  const mode = modeParam
  const tanggalAktif = tanggalParam || tanggalHariIni()
  const bulanAktif = parseBulan(bulanParam) ? bulanParam : bulanSekarang()
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1
  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]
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
        mode,
        tanggal: tanggalAktif,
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
  }, [profile, mode, tanggalAktif, bulanAktif, lokasiParam, sayaSendiri])

  /** Dasar URL supaya filter lain (mode/tanggal/bulan) tidak hilang. */
  const dasarUrl = () =>
    sayaSendiri ? '/laporan-fee-harian?saya=1' : `/laporan-fee-harian?lokasi=${encodeURIComponent(lokasiParam)}`

  const gantiTanggal = (nilai: string) => router.replace(`${dasarUrl()}&tanggal=${nilai}`)
  const gantiBulan = (nomor: number, tahun: number) =>
    router.replace(`${dasarUrl()}&mode=bulanan&bulan=${tahun}-${String(nomor).padStart(2, '0')}`)
  const gantiMode = (nilai: 'harian' | 'bulanan') => {
    if (nilai === 'harian') router.replace(`${dasarUrl()}&tanggal=${tanggalAktif}`)
    else router.replace(`${dasarUrl()}&mode=bulanan&bulan=${bulanAktif}`)
  }

  const menuKembali = sayaSendiri
    ? '/agen/laporan-fee'
    : `/laporan-penjualan-admin?menu=fee:agen:${encodeURIComponent(lokasiParam)}`

  if (loading && !hasil) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const judulDaerah = sayaSendiri
    ? `${profile.nama || '-'} - ${profile.lokasi || '-'} / ${kodeDaerah(String(profile.lokasi || ''))}`
    : `${lokasiParam} / ${kodeDaerah(lokasiParam)}`
  const judulPeriode = mode === 'harian' ? formatTanggalPendek(tanggalAktif) : labelBulan(bulanAktif)

  const daftarBlok = hasil?.blok || []
  const tiketCash = hasil?.cash.tiket || 0
  const tiketQris = hasil?.qris.tiket || 0
  const nilaiCash = hasil?.cash.penjualan || 0
  const nilaiQris = hasil?.qris.penjualan || 0
  const nilaiLain = hasil?.lain.penjualan || 0
  const totalTiket = hasil?.totalTiket || 0
  const totalFeeAgen = hasil?.totalFee || 0
  const totalFeePlatform = hasil?.totalFeePlatform || 0
  const totalFeeOnline = hasil?.totalFeeOnline || 0
  const totalNet = hasil?.totalNet || 0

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
              <p className="text-sm font-bold text-gray-900">
                Laporan Fee {mode === 'harian' ? 'Harian' : 'Bulanan'} — {judulDaerah}
              </p>
              <p className="text-[11px] text-gray-700">
                {judulPeriode} · NET = PENJUALAN − FEE AGEN − FEE PLTFRM
              </p>
            </div>
            <p className="text-[11px] text-gray-700 text-right whitespace-nowrap">Semua angka dalam Rp (Rupiah)</p>
          </div>
        </div>
        <div className="flex justify-between items-start gap-2 mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">
              Laporan Fee {mode === 'harian' ? 'Harian' : 'Bulanan'}
            </h1>
            <p className="text-[10px] md:text-sm font-bold text-red-600 mt-0.5">{judulDaerah} &bull; {judulPeriode}</p>
            <p className="text-[10px] md:text-xs text-gray-500 mt-0.5">
              Cash (tunai) dan QRIS dipisah &bull; fee dihitung per tiket dewasa
              {totalTiket > 0 ? ` · ${totalTiket} tiket` : ''}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            <div className="flex gap-2">
              {profile.role === 'admin_utama' && !sayaSendiri && (
                <button
                  onClick={() =>
                    router.push(
                      mode === 'harian'
                        ? `/laporan-fee-daerah?mode=harian&tanggal=${tanggalAktif}`
                        : `/laporan-fee-daerah?mode=bulanan&bulan=${bulanAktif}`
                    )
                  }
                  className="bg-gray-800 hover:bg-gray-900 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm"
                >
                  🗺️ Semua Daerah
                </button>
              )}
              <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm">🖨️ Cetak</button>
              <button onClick={() => router.push(menuKembali)} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition">Kembali</button>
            </div>
            <p className="text-[9px] md:text-[11px] text-gray-600 text-right">Semua angka dalam Rp (Rupiah)</p>
          </div>
        </div>


        <div className="bg-white p-2 md:p-3 rounded shadow mb-3 flex flex-wrap items-center gap-2 print-hidden">
          <div className="flex rounded overflow-hidden border border-gray-300">
            <button
              onClick={() => gantiMode('harian')}
              className={`px-3 py-1 text-[10px] md:text-sm font-bold transition ${
                mode === 'harian' ? 'bg-red-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
            >
              Harian
            </button>
            <button
              onClick={() => gantiMode('bulanan')}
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
                  <option key={nama} value={idx + 1}>{nama}</option>
                ))}
              </select>
              <select
                value={tahunAktif}
                onChange={(e) => gantiBulan(nomorBulanAktif, Number(e.target.value))}
                className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
              >
                {daftarTahun.map((tahun) => (
                  <option key={tahun} value={tahun}>{tahun}</option>
                ))}
              </select>
            </>
          )}
          <span className="text-[10px] md:text-xs text-gray-500 ml-auto">
            NET = PENJUALAN − FEE AGEN − FEE PLTFRM (fee dihitung per tiket dewasa, balita gratis).
          </span>
        </div>

        {(hasil?.blok.length || 0) === 0 && (
          <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-600">
              Belum ada penjualan agen pada {mode === 'harian' ? 'tanggal' : 'bulan'} ini.
            </p>
          </div>
        )}

        {daftarBlok.length > 0 && (
          <>
            <TabelRekapFee
              judul={`Rekap Fee Agen — Cash & Qris (${judulPeriode})`}
              labelBaris="AGEN"
              labelKolom3="FEE / TIKET"
              feeMin={hasil?.feeMin || 0}
              feeMax={hasil?.feeMax || 0}
              feePlatformMin={hasil?.feePlatform.min || 0}
              feePlatformMax={hasil?.feePlatform.max || 0}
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
                feePlatform: b.feePlatform,
                feeOnline: b.feeOnline,
                bersih: b.net
              }))}
              total={{
                tiketCash,
                nilaiCash,
                tiketQris,
                nilaiQris,
                fee: totalFeeAgen,
                feePlatform: totalFeePlatform,
                feeOnline: totalFeeOnline,
                bersih: totalNet
              }}
              labelTotal="TOTAL SEMUA AGEN"
              catatanTotal={`${daftarBlok.length} agen`}
            />


            {daftarBlok.map((blok) => (
              <TabelDetailFee
                key={blok.penjual.id}
                blok={blok}
                mode={mode}
                onRinci={(baris) =>
                  router.push(
                    mode === 'harian'
                      ? `/laporan-fee-rinci?${sayaSendiri ? 'saya=1&' : `lokasi=${encodeURIComponent(lokasiParam)}&`}` +
                        `agen=${encodeURIComponent(blok.penjual.id)}&tanggal=${tanggalAktif}` +
                        `&jam=${encodeURIComponent(baris.jam)}&kapal=${encodeURIComponent(baris.kapal)}`
                      : `/laporan-fee-harian?${sayaSendiri ? 'saya=1&' : `lokasi=${encodeURIComponent(lokasiParam)}&`}` +
                        `tanggal=${baris.tanggal}`
                  )
                }
              />
            ))}
          </>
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
                agen daerah ini).
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function LaporanFeeHarianPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanFeeContent />
    </Suspense>
  )
}

