'use client'

import { useEffect, useState, Suspense, Fragment } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { idOperator, cocokOperator } from '@/lib/tenant'
import { hitungBiayaBaris, muatPetaPenjual, netTampil } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import {
  NAMA_BULAN,
  bulanSekarang,
  daftarTanggalBulan,
  formatAngka,
  formatTanggalPendek,
  labelBulan,
  parseBulan,
  tanggalCetakSekarang
} from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { hitungPenumpang, kosongPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'
import { formatNomorHalaman } from '@/lib/laporanCetak'
import { ambilSemua } from '@/lib/ambilSemua'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

type SelLokasi = {
  kursi: number
  /** SALES = total harga jadwal (harga pemilik). */
  tiket: number
  /** Potongan fee (agen / platform offline / platform online). */
  feeAgen: number
  feePlatform: number
  feeOnline: number
  /** NET = tiket − feeAgen − feePlatform − feeOnline. */
  net: number
}

type BarisGabungan = {
  tanggal: string
  perLokasi: { [lokasi: string]: SelLokasi }
}

// Semua kota diurutkan alfabetis; tidak ada daerah yang diprioritaskan.
function urutkanLokasi(a: string, b: string) {
  return a.localeCompare(b)
}

function selKosong(): SelLokasi {
  return { kursi: 0, tiket: 0, feeAgen: 0, feePlatform: 0, feeOnline: 0, net: 0 }
}

/**
 * Potong data menjadi beberapa halaman cetak.
 * Pemotongan manual dipakai supaya tidak ada baris yang terbelah di batas
 * halaman (aturan page-break CSS sering diabaikan saat cetak PDF).
 */
function bagiHalaman<T>(daftar: T[], perHalaman: number): T[][] {
  if (daftar.length === 0) return [[]]
  const hasil: T[][] = []
  for (let i = 0; i < daftar.length; i += perHalaman) {
    hasil.push(daftar.slice(i, i + perHalaman))
  }
  return hasil
}

// Maksimal baris tanggal per lembar A4 landscape + satu baris TOTAL.
const BARIS_CETAK_PER_HALAMAN = 23

function LaporanGabunganBulananContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const bulanParam = searchParams.get('bulan')

  // Saklar pemilik (Pusat Kontrol Website). Laporan ini tidak punya kolom fee
  // terpisah — fee hanya muncul sebagai satu angka FEE di ringkasan — jadi
  // angkanya harus dipotong manual: saat saklar mati, potongan yang
  // disembunyikan tidak boleh ikut terhitung di FEE maupun mengurangi NET
  // (permintaan pemilik, 29 Des 2026).
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const tampilFeeOnline = saklarFeeTampil && saklarOnlineAktif
  const tampilNet = (sel: { net: number; feePlatform: number; feeOnline: number }) =>
    netTampil(sel, saklarFeeTampil, tampilFeeOnline)

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lokasiList, setLokasiList] = useState<string[]>([])
  const [baris, setBaris] = useState<BarisGabungan[]>([])
  /** Komposisi penumpang bulan itu: DEWASA (L/P), ANAK, BAYI. */
  const [hitung, setHitung] = useState<HitungPenumpang>(kosongPenumpang())

  const bulanAktif = parseBulan(bulanParam) ? (bulanParam as string) : bulanSekarang()
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) {
        const adminProfile = await getProfile()
        if (adminProfile) currentProfile = adminProfile
      }
      if (!currentProfile) { router.push('/login'); return }
      if (currentProfile.role !== 'admin_utama' && currentProfile.role !== 'superadmin') {
        setError('Anda tidak punya akses')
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

      const tanggalList = daftarTanggalBulan(bulanAktif)
      const awal = tanggalList[0]
      const akhir = tanggalList[tanggalList.length - 1]
      // KUNCI MULTI-TENANT: operator hanya melihat data miliknya sendiri
      const operatorId = idOperator(profile)

      const queryJadwal = supabase
        .from('jadwal')
        .select('rute_asal, kapal_id, operator_id')
        .gte('tanggal', awal)
        .lte('tanggal', akhir)

      const [hasilPesanan, hasilJadwal] = await Promise.all([
        ambilSemua<any>((dari, sampai) =>
          supabase
            .from('pesanan')
            .select('id, is_balita, is_anak, jenis_kelamin, induk_id, kanal, petugas_jual, fee_agen, fee_platform, jadwal:jadwal_id(rute_asal, harga, tanggal, kapal_id, operator_id)')
            .eq('status', 'paid')
            .gte('jadwal.tanggal', awal)
            .lte('jadwal.tanggal', akhir)
            .order('id')
            .range(dari, sampai)
        ),
        ambilSemua<any>((dari, sampai) => queryJadwal.order('id').range(dari, sampai)),
      ])

      if (hasilPesanan.error) {
        setError('Gagal memuat data: ' + hasilPesanan.error.message)
        setBaris([])
        setLokasiList([])
        setLoading(false)
        return
      }

      // Pemilik data lama ditentukan dari kapal (jadwal.operator_id bisa NULL).
      const petaOperatorKapal = new Map<string, string | null>()
      const kapalIds = [
        ...new Set([
          ...(hasilPesanan.data || []).map((item: any) => item.jadwal?.kapal_id),
          ...(hasilJadwal.data || []).map((j: any) => j.kapal_id)
        ].filter(Boolean) as string[])
      ]
      if (kapalIds.length > 0) {
        const { data: kapalData } = await supabase.from('kapal').select('id, operator_id').in('id', kapalIds)
        kapalData?.forEach((k: any) => petaOperatorKapal.set(k.id, k.operator_id || null))
      }

      const mapTanggal: { [tanggal: string]: { [lokasi: string]: SelLokasi } } = {}
      tanggalList.forEach((t) => { mapTanggal[t] = {} })

      // Fee & NET memakai aturan yang sama dengan laporan lain:
      // NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE.
      const [petaPenjual, feePemilik] = await Promise.all([
        muatPetaPenjual(),
        ambilFeePenyewa(operatorId)
      ])

      const kumpulanLokasi = new Set<string>()

      // Daerah diambil dari JADWAL bulan ini, supaya daerah 0 penjualan tetap muncul kolomnya
      ;(hasilJadwal.data || []).forEach((j: any) => {
        if (!cocokOperator(j, operatorId, petaOperatorKapal)) return
        if (j.rute_asal) kumpulanLokasi.add(j.rute_asal)
      })

      ;(hasilPesanan.data || []).forEach((item: any) => {
        const jadwal = item.jadwal
        if (!jadwal || !jadwal.tanggal) return
        if (!cocokOperator(jadwal, operatorId, petaOperatorKapal)) return

        const lokasi = jadwal.rute_asal || 'Lainnya'
        kumpulanLokasi.add(lokasi)

        if (!mapTanggal[jadwal.tanggal]) mapTanggal[jadwal.tanggal] = {}
        if (!mapTanggal[jadwal.tanggal][lokasi]) mapTanggal[jadwal.tanggal][lokasi] = selKosong()

        const sel = mapTanggal[jadwal.tanggal][lokasi]
        // 1 tiket = 1 barcode = 1 kursi. Balita nempel di tiket ortu (induk_id) tidak menambah kursi.
        if (!(item.is_balita && item.induk_id)) sel.kursi += 1
        if (!item.is_balita) {
          const harga = Number(jadwal.harga || 0)
          const biaya = hitungBiayaBaris(
            {
              kanal: item.kanal,
              harga,
              petugas_jual: item.petugas_jual,
              fee_agen: item.fee_agen,
              fee_platform: item.fee_platform
            },
            {
              namaPenjual: petaPenjual.namaPenjual,
              feeAgenBawaan: petaPenjual.feeAgenBawaan,
              feeOffline: feePemilik.offline,
              feeOnline: feePemilik.online,
              harga
            }
          )
          sel.tiket += harga
          sel.feeAgen += biaya.feeAgen
          sel.feePlatform += biaya.feePlatform
          sel.feeOnline += biaya.feeOnline
          sel.net += biaya.net
        }
      })

      setLokasiList(Array.from(kumpulanLokasi).filter(Boolean).sort(urutkanLokasi))
      setBaris(tanggalList.map((t) => ({ tanggal: t, perLokasi: mapTanggal[t] || {} })))
      // Komposisi penumpang bulan itu (DEWASA L/P, ANAK, BAYI).
      setHitung(
        hitungPenumpang(
          (hasilPesanan.data || []).filter((item: any) => {
            const jadwal = item.jadwal
            if (!jadwal || !jadwal.tanggal) return false
            return cocokOperator(jadwal, operatorId, petaOperatorKapal)
          })
        )
      )
      setLoading(false)
    }
    fetchData()
  }, [profile, bulanAktif])

  const handleGantiBulan = (nomorBulan: number, tahun: number) => {
    const bulanBaru = `${tahun}-${String(nomorBulan).padStart(2, '0')}`
    router.replace(`/laporan-gabungan-bulanan?bulan=${bulanBaru}`)
  }

  const handlePrint = () => setTimeout(() => window.print(), 100)

  // Angka NET per daerah -> Laporan Penjualan Harian daerah itu.
  const bukaRinci = (lokasi: string, tanggal: string) => {
    router.push(`/laporan?view=penjualan&lokasi=${encodeURIComponent(lokasi)}&tanggal=${tanggal}`)
  }

  // Angka TOTAL per tanggal (gabungan semua daerah) -> Laporan Gabungan Harian,
  // karena angka itu memang jumlah dari laporan harian gabungan.
  const bukaHarian = (tanggal: string) => {
    router.push(`/laporan-gabungan?tanggal=${tanggal}`)
  }

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const totalPerLokasi: { [lokasi: string]: SelLokasi } = {}
  lokasiList.forEach((lokasi) => { totalPerLokasi[lokasi] = selKosong() })
  baris.forEach((b) => {
    lokasiList.forEach((lokasi) => {
      const sel = b.perLokasi[lokasi] || selKosong()
      totalPerLokasi[lokasi].kursi += sel.kursi
      totalPerLokasi[lokasi].tiket += sel.tiket
      totalPerLokasi[lokasi].feeAgen += sel.feeAgen
      totalPerLokasi[lokasi].feePlatform += sel.feePlatform
      totalPerLokasi[lokasi].feeOnline += sel.feeOnline
      totalPerLokasi[lokasi].net += sel.net
    })
  })

  const totalBaris = (b: BarisGabungan) =>
    lokasiList.reduce((sum, lokasi) => sum + (b.perLokasi[lokasi]?.tiket || 0), 0)
  const grandTotal = lokasiList.reduce((sum, lokasi) => sum + totalPerLokasi[lokasi].tiket, 0)
  const grandNet = lokasiList.reduce((sum, lokasi) => sum + totalPerLokasi[lokasi].net, 0)
  const grandFeeAgen = lokasiList.reduce((sum, lokasi) => sum + totalPerLokasi[lokasi].feeAgen, 0)
  const grandFeePlatform = lokasiList.reduce((sum, lokasi) => sum + totalPerLokasi[lokasi].feePlatform, 0)
  const grandFeeOnline = lokasiList.reduce((sum, lokasi) => sum + totalPerLokasi[lokasi].feeOnline, 0)
  // Angka FEE & NET yang BOLEH DICETAK (mengikuti saklar pemilik).
  const grandFeeTampil =
    grandFeeAgen + (saklarFeeTampil ? grandFeePlatform : 0) + (tampilFeeOnline ? grandFeeOnline : 0)
  const grandNetTampil = grandNet + (saklarFeeTampil ? 0 : grandFeePlatform) + (tampilFeeOnline ? 0 : grandFeeOnline)
  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]

  // Satu lembar cetak = satu halaman; nomor halaman ditulis manual di bawah.
  const halamanCetak = bagiHalaman(baris, BARIS_CETAK_PER_HALAMAN)
  const tanggalCetak = tanggalCetakSekarang()

  return (
    <div className="print-container min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white print:min-h-0 flex flex-col">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          html, body { height: auto !important; overflow: visible !important; }
          .print-container { height: auto !important; overflow: visible !important; display: block !important; padding: 0 !important; background: #fff !important; }
          .lembar { position: relative; page-break-after: always; break-after: page; box-sizing: border-box; }
          .lembar:last-child { page-break-after: auto; break-after: auto; }
          .lembar-bulanan { min-height: 185mm; }
          .nomor-halaman { position: absolute; bottom: 0; left: 0; right: 0; text-align: center; font-size: 11px; font-weight: bold; color: #000; }
          thead { display: table-header-group; }
          tr, td, th { page-break-inside: avoid; break-inside: avoid; }
          table { border-collapse: collapse; font-size: 9px; }
          .tabel-bulanan th, .tabel-bulanan td { padding: 1px 3px !important; }
        }
      `}} />

      <div className="w-full max-w-[1400px] mx-auto flex flex-col">

        <div className="flex justify-between items-start mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden flex-shrink-0">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">Laporan Gabungan Bulanan</h1>
            <p className="text-[10px] md:text-sm font-bold text-purple-600 mt-0.5">{labelBulan(bulanAktif)}</p>
          </div>
          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            <span className="text-[9px] md:text-[11px] text-gray-500 whitespace-nowrap">Semua angka dalam Rp (Rupiah)</span>
            <div className="flex gap-2">
              <button onClick={handlePrint} className="bg-blue-600 hover:bg-blue-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm">🖨️ Cetak</button>
              <button onClick={() => router.push('/laporan-penjualan-admin?menu=gabungan')} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition">Kembali</button>
            </div>
          </div>
        </div>

        <div className="bg-white p-2 md:p-3 rounded shadow mb-3 flex flex-wrap items-center gap-2 print-hidden flex-shrink-0">
          <label htmlFor="nomor-bulan-aktif" className="text-[10px] md:text-sm font-medium text-gray-700">Periode:</label>
          <select id="nomor-bulan-aktif" value={nomorBulanAktif} onChange={(e) => handleGantiBulan(Number(e.target.value), tahunAktif)} className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white">
            {NAMA_BULAN.map((nama, idx) => (
              <option key={nama} value={idx + 1}>{nama}</option>
            ))}
          </select>
          <select name="tahun-aktif" aria-label="Pilih tahun" value={tahunAktif} onChange={(e) => handleGantiBulan(nomorBulanAktif, Number(e.target.value))} className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white">
            {daftarTahun.map((tahun) => (
              <option key={tahun} value={tahun}>{tahun}</option>
            ))}
          </select>
          <span className="text-[10px] md:text-xs text-gray-500 ml-auto">
            Total sebulan: <span className="font-bold text-gray-900">SALES {formatAngka(grandTotal)}</span> &bull;{' '}
            FEE {formatAngka(grandFeeTampil)} &bull;{' '}
            <span className="font-bold text-emerald-700">NET {formatAngka(grandNetTampil)}</span> &bull;{' '}
            <span className="text-gray-700">{lokasiList.length} daerah</span>
          </span>
        </div>

        <div className="print-hidden mb-3">
          <RingkasanPenumpang hitung={hitung} className="max-w-[340px]" />
        </div>

        <div className="print-hidden bg-white rounded shadow border border-gray-200 overflow-hidden flex flex-col">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-gray-900">
              <thead className="bg-gray-100 border-b sticky top-0 z-10">
                <tr>
                  <th className="border p-1 text-[9px] md:text-xs text-center whitespace-nowrap" rowSpan={2}>Tanggal</th>
                  {lokasiList.map((lokasi) => (
                    <th key={lokasi} colSpan={3} className="border p-1 text-[9px] md:text-xs text-center whitespace-nowrap">{lokasi}</th>
                  ))}
                  <th className="border p-1 text-[9px] md:text-xs text-center whitespace-nowrap" rowSpan={2}>Total</th>
                </tr>
                <tr className="bg-gray-100">
                  {lokasiList.map((lokasi) => (
                    <Fragment key={lokasi}>
                      <th className="border p-1 text-[8px] md:text-xs text-center">Kursi</th>
                      <th className="border p-1 text-[8px] md:text-xs text-center whitespace-nowrap">Sales</th>
                      <th className="border p-1 text-[8px] md:text-xs text-center">Net</th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {baris.map((b) => (
                  <tr
                    key={b.tanggal}
                    className={`text-center ${KELAS_BARIS_KLIK}`}
                    onClick={() => bukaHarian(b.tanggal)}
                  >
                    <td className="border p-1 text-[9px] md:text-xs font-bold whitespace-nowrap">{formatTanggalPendek(b.tanggal)}</td>
                    {lokasiList.map((lokasi) => {
                      const sel = b.perLokasi[lokasi] || selKosong()
                      return (
                        <Fragment key={lokasi}>
                          <td className={`border p-1 text-[9px] md:text-xs font-bold ${sel.kursi > 0 ? 'text-blue-600' : 'text-gray-400'}`}>{sel.kursi}</td>
                          <td className={`border p-1 text-[9px] md:text-xs text-right whitespace-nowrap ${sel.tiket > 0 ? '' : 'text-gray-400'}`}>{formatAngka(sel.tiket)}</td>
                          <td className={`border p-1 text-[9px] md:text-xs text-right font-bold whitespace-nowrap ${tampilNet(sel) > 0 ? 'text-emerald-700' : 'text-gray-400'}`}>
                            <TotalKlik
                              onClick={() => bukaRinci(lokasi, b.tanggal)}
                              judul={`Rinci penjualan ${lokasi} tanggal ini`}
                            >
                              {formatAngka(tampilNet(sel))}
                            </TotalKlik>
                          </td>
                        </Fragment>
                      )
                    })}
                    <td className={`border p-1 text-[9px] md:text-xs font-bold text-right whitespace-nowrap ${totalBaris(b) > 0 ? 'text-blue-700' : 'text-gray-400'}`}>
                      <TotalKlik
                        onClick={() => bukaHarian(b.tanggal)}
                        judul={`Buka Laporan Gabungan Harian ${formatTanggalPendek(b.tanggal)}`}
                      >
                        {formatAngka(totalBaris(b))}
                      </TotalKlik>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-blue-600 text-white font-bold text-center sticky bottom-0 z-10">
                <tr>
                  <td className="p-1 border text-[9px] md:text-xs">TOTAL</td>
                  {lokasiList.map((lokasi) => (
                    <Fragment key={lokasi}>
                      <td className="p-1 border text-[9px] md:text-xs">{totalPerLokasi[lokasi].kursi}</td>
                      <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(totalPerLokasi[lokasi].tiket)}</td>
                      <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(tampilNet(totalPerLokasi[lokasi]))}</td>
                    </Fragment>
                  ))}
                  <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(grandTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="hidden print:block">
          {halamanCetak.map((daftarCetak, idxHalaman) => {
            const halamanTerakhir = idxHalaman === halamanCetak.length - 1
            return (
              <section key={`bulanan-${idxHalaman}`} className="lembar lembar-bulanan">
                <JudulCetak kelas="mb-4">LAPORAN GABUNGAN BULANAN</JudulCetak>
                <div className="mb-3 flex items-start justify-between gap-6">
                  <div className="text-sm grid grid-cols-[90px_10px_1fr] gap-y-1 text-gray-900">
                    <span>Periode</span><span>:</span><span>{labelBulan(bulanAktif)}</span>
                    <span>Dicetak</span><span>:</span><span>{tanggalCetak}</span>
                  </div>
                  <RingkasanPenumpang hitung={hitung} className="shrink-0" />
                </div>
                {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
                <SatuanRupiah />
                <table className="tabel-bulanan w-full border-collapse border border-gray-400">
                  <thead>
                    <tr className="bg-gray-200 text-center text-gray-900">
                      <th className="border border-gray-400 px-1 py-1" rowSpan={2} style={{ width: '58px' }}>Tanggal</th>
                      {lokasiList.map((lokasi) => (
                        <th key={lokasi} colSpan={3} className="border border-gray-400 px-1 py-1 break-words">{lokasi}</th>
                      ))}
                      <th className="border border-gray-400 px-1 py-1" rowSpan={2} style={{ width: '110px' }}>TOTAL</th>
                    </tr>
                    <tr className="bg-gray-200 text-center text-gray-900">
                      {lokasiList.map((lokasi) => (
                        <Fragment key={lokasi}>
                          <th className="border border-gray-400 px-1 py-1" style={{ width: '42px' }}>KURSI</th>
                          <th className="border border-gray-400 px-1 py-1">SALES</th>
                          <th className="border border-gray-400 px-1 py-1">NET</th>
                        </Fragment>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {daftarCetak.map((b) => (
                      <tr key={b.tanggal} className="text-center text-gray-900">
                        <td className="border border-gray-400 px-1 py-0.5 whitespace-nowrap">{formatTanggalPendek(b.tanggal)}</td>
                        {lokasiList.map((lokasi) => {
                          const sel = b.perLokasi[lokasi] || selKosong()
                          return (
                            <Fragment key={lokasi}>
                              <td className="border border-gray-400 px-1 py-0.5">{sel.kursi}</td>
                              <td className="border border-gray-400 px-1 py-0.5 text-right whitespace-nowrap">{formatAngka(sel.tiket)}</td>
                              <td className="border border-gray-400 px-1 py-0.5 text-right whitespace-nowrap">{formatAngka(tampilNet(sel))}</td>
                            </Fragment>
                          )
                        })}
                        <td className="border border-gray-400 px-1 py-0.5 text-right font-bold whitespace-nowrap">{formatAngka(totalBaris(b))}</td>
                      </tr>
                    ))}
                    {halamanTerakhir && (
                      <tr className="font-bold bg-gray-300 text-center text-gray-900">
                        <td className="border border-gray-400 px-1 py-1">TOTAL</td>
                        {lokasiList.map((lokasi) => (
                          <Fragment key={lokasi}>
                            <td className="border border-gray-400 px-1 py-1">{totalPerLokasi[lokasi].kursi}</td>
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalPerLokasi[lokasi].tiket)}</td>
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tampilNet(totalPerLokasi[lokasi]))}</td>
                          </Fragment>
                        ))}
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div className="nomor-halaman">{formatNomorHalaman(idxHalaman + 1)}</div>
              </section>
            )
          })}
        </div>

      </div>
    </div>
  )
}

export default function LaporanGabunganBulananPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanGabunganBulananContent />
    </Suspense>
  )
}

