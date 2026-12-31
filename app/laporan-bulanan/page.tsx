'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { idOperator, ambilOperatorKapal, cocokOperator } from '@/lib/tenant'
import { feePesananAda } from '@/lib/fee'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import { petaPenjualProfil, rekapNetPenjualan, netTampil, type RekapNetPenjualan } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { ambilSemua } from '@/lib/ambilSemua'
import { NAMA_BULAN, bulanSekarang, daftarTanggalBulan, formatAngka, formatTanggalPendek, labelBulan, parseBulan, tanggalCetakSekarang } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import TombolUnduhCsv from '@/components/TombolUnduhCsv'
import { formatNomorHalaman } from '@/lib/laporanCetak'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { hitungPenumpang, kosongPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'
import { singkatLokasi } from '@/lib/lokasi'

type BarisBulanan = {
  tanggal: string
  kursi: number
  tiket: number
  /** Fee agen per nama agen (kolom FEE AGEN A/B/C). */
  feeAgen: { [nama: string]: number }
  /** Fee platform offline (potongan penjualan pemilik). */
  feePlatform: number
  /**
   * Fee platform ONLINE (kanal web). Disimpan terpisah dari feePlatform supaya
   * saat saklar "Koneksi Penjualan Online" mati angkanya bisa disembunyikan
   * (kolom FEE Platform kembali = fee offline saja).
   */
  feeOnline: number
  /** Net Penjualan = tiket - fee agen - fee platform - fee online. */
  net: number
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

// Semua tanggal 1–31 + baris TOTAL harus muat dalam 1 lembar cetak (A4) supaya
// petugas tidak perlu menyambung halaman hanya karena jumlah hari dalam bulan.
// Caranya BUKAN cuma lewat angka ini: ukuran huruf/padding/line-height tabel saat
// dicetak juga dirapatkan di CSS `.tabel-bulanan` (lihat <style> di bawah) — dengan
// text-sm 14px + line-height 1.5 hanya ±26 baris yang muat, sisanya (termasuk
// TOTAL) meluber ke halaman 2 dan nomor halaman "1" tertinggal di halaman 2.
// Selain itu `@page` WAJIB memakai `size: A4 portrait`; kalau hanya `A4`, Chrome
// memakai orientasi terakhir dialog cetak (landscape) dan lembar ini pecah lagi.
const BARIS_CETAK_PER_HALAMAN = 31

function LaporanBulananContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Saklar pemilik (Pusat Kontrol Website). Saat "Koneksi Penjualan Online"
  // mati: kolom FEE Platform hanya memuat fee offline dan NET dikembalikan
  // (tidak lagi mengurangi fee online yang disembunyikan). Saat saklar fee
  // mati: kolom FEE Platform hilang seluruhnya & NET ditambah balik.
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const tampilFeeOnline = saklarFeeTampil && saklarOnlineAktif
  const lokasiParam = searchParams.get('lokasi') || ''
  const bulanParam = searchParams.get('bulan')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [baris, setBaris] = useState<BarisBulanan[]>([])
  const [rekapNet, setRekapNet] = useState<RekapNetPenjualan | null>(null)
  /** Komposisi penumpang sebulan: DEWASA (L/P), ANAK, BAYI. */
  const [hitung, setHitung] = useState<HitungPenumpang>(kosongPenumpang())

  const bulanAktif = parseBulan(bulanParam) ? (bulanParam as string) : bulanSekarang()
  const infoBulan = parseBulan(bulanAktif)
  const tahunAktif = infoBulan ? infoBulan.tahun : new Date().getFullYear()
  const nomorBulanAktif = infoBulan ? infoBulan.bulan : new Date().getMonth() + 1

  // Laporan daerah selalu dibuka untuk 1 daerah terpilih, jadi judul cukup
  // memakai nama daerah (tidak digabung dengan tujuan rute).
  const judulDaerah = lokasiParam || '-'
  const menuKembali = lokasiParam ? `kota:${encodeURIComponent(lokasiParam)}` : ''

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

      if (!lokasiParam) {
        setBaris([])
        setLoading(false)
        return
      }

      const tanggalList = daftarTanggalBulan(bulanAktif)
      // KUNCI MULTI-TENANT: operator hanya boleh melihat data miliknya sendiri
      const operatorId = idOperator(profile)

      const pakaiSnapshotFee = await feePesananAda()
      // Semua baris bulan itu (bukan hanya 1.000 pertama) — omzet bulanan bisa
      // terpotong diam-diam kalau hanya memakai satu permintaan.
      const { data, error: errPesanan } = await ambilSemua<any>((dari, sampai) =>
        supabase
          .from('pesanan')
          .select(`id, is_balita, is_anak, jenis_kelamin, induk_id, kanal, petugas_jual${pakaiSnapshotFee ? ', fee_agen, fee_platform' : ''}, jadwal:jadwal_id(rute_asal, rute_tujuan, harga, tanggal, kapal_id, operator_id)`)
          .eq('status', 'paid')
          .eq('jadwal.rute_asal', lokasiParam)
          .gte('jadwal.tanggal', tanggalList[0])
          .lte('jadwal.tanggal', tanggalList[tanggalList.length - 1])
          .order('id')
          .range(dari, sampai)
      )

      if (errPesanan) {
        setError('Gagal memuat data: ' + errPesanan.message)
        setBaris([])
        setLoading(false)
        return
      }

      // Pemilik data lama ditentukan dari kapal (jadwal.operator_id bisa NULL).
      const petaOperatorKapal = await ambilOperatorKapal(
        (data || []).map((item: any) => item.jadwal?.kapal_id)
      )

      const mapTanggal: { [tanggal: string]: BarisBulanan } = {}
      tanggalList.forEach((t) => {
        mapTanggal[t] = { tanggal: t, kursi: 0, tiket: 0, feeAgen: {}, feePlatform: 0, feeOnline: 0, net: 0 }
      })
      ;(data || []).forEach((item: any) => {
        const jadwal = item.jadwal
        if (!jadwal || !jadwal.tanggal) return
        if (!cocokOperator(jadwal, operatorId, petaOperatorKapal)) return

        if (!mapTanggal[jadwal.tanggal]) {
          mapTanggal[jadwal.tanggal] = { tanggal: jadwal.tanggal, kursi: 0, tiket: 0, feeAgen: {}, feePlatform: 0, feeOnline: 0, net: 0 }
        }

        // 1 tiket = 1 barcode = 1 kursi. Balita yang menempel di tiket orang tua
        // (induk_id) tidak menambah kursi. Baris BALITA- lama tetap dihitung 1 kursi.
        if (!(item.is_balita && item.induk_id)) {
          mapTanggal[jadwal.tanggal].kursi += 1
        }
        mapTanggal[jadwal.tanggal].tiket += item.is_balita ? 0 : (jadwal.harga || 0)
      })

      // ===== REKAP FEE & NET (pemilik kapal) =====
      // Fee per tiket dewasa: Fee Agen (kolom per agen) + Fee Platform offline
      // dipotong dari Total Penjualan. Halaman ini hanya untuk Admin Utama /
      // Superadmin, jadi aman menampilkan Fee Platform.
      let daftarProfil: any[] = []
      if (profile.role !== 'superadmin' || operatorId) {
        let kueriProfil = supabase.from('profiles').select('nama, email, nomor_hp, role, fee, lokasi')
        if (operatorId) {
          kueriProfil = kueriProfil.or(`operator_id.eq.${operatorId},operator_id.is.null`)
        }
        const { data: profilData, error: errProfil } = await kueriProfil
        daftarProfil = (profilData || []) as any[]
        // Cadangan: kolom fee / lokasi mungkin belum ada di database lama.
        if (errProfil) {
          let cadangan = supabase.from('profiles').select('nama, email, nomor_hp, role')
          if (operatorId) {
            cadangan = cadangan.or(`operator_id.eq.${operatorId},operator_id.is.null`)
          }
          daftarProfil = ((await cadangan).data || []) as any[]
        }
      }

      const penjual = petaPenjualProfil(daftarProfil)
      // Kolom FEE AGEN hanya milik agen daerah ini: laporan daerah tidak boleh
      // menampilkan agen daerah lain. Fee tetap dihitung dari semua profil
      // (penjual.agen) supaya tiket lama tidak kehilangan komisinya.
      const kunciDaerah = lokasiParam.trim().toLowerCase()
      const agenDaerah = (daftarProfil || [])
        .filter((p: any) => String(p.role || '').toLowerCase() === 'agen')
        .filter((p: any) => String(p.lokasi || '').trim().toLowerCase() === kunciDaerah)
        .map((p: any) => String(p.nama || '').trim())
        .filter(Boolean)
        .sort((a: string, b: string) => a.localeCompare(b))
      const feePemilik = await ambilFeePenyewa(operatorId)
      const rekap = rekapNetPenjualan(
        (data || [])
          .filter((item: any) => {
            const jadwal = item.jadwal
            if (!jadwal || !jadwal.tanggal) return false
            return cocokOperator(jadwal, operatorId, petaOperatorKapal)
          })
          .map((item: any) => ({
            is_balita: item.is_balita,
            kanal: item.kanal,
            harga: Number(item.jadwal?.harga || 0),
            jam: String(item.jadwal?.tanggal || ''),
            petugas_jual: item.petugas_jual,
            fee_agen: (item as any).fee_agen,
            fee_platform: (item as any).fee_platform,
          })),
        {
          kunciBaris: (b) => String(b.jam || ''),
          namaPenjual: penjual.namaPenjual,
          feeAgenBawaan: penjual.feeAgenBawaan,
          feeOfflinePenyewa: feePemilik.offline,
          feeOnlinePenyewa: feePemilik.online,
          agen: agenDaerah,
        }
      )
      rekap.baris.forEach((b) => {
        const target = mapTanggal[b.kunci]
        if (!target) return
        target.feeAgen = b.feeAgen
        // Fee platform disimpan TERPISAH (offline & online). Dulu keduanya
        // digabung jadi satu angka di kolom FEE Platform; sejak saklar
        // "Koneksi Penjualan Online" ada, kolom itu harus bisa menampilkan
        // fee offline saja (permintaan pemilik, 29 Des 2026).
        target.feePlatform = b.totalFeePlatform
        target.feeOnline = b.totalFeeOnline
        target.net = b.net
      })
      setRekapNet(rekap)

      // Komposisi penumpang sebulan (DEWASA L/P, ANAK, BAYI) untuk daerah ini.
      setHitung(
        hitungPenumpang(
          (data || []).filter((item: any) => {
            const jadwal = item.jadwal
            if (!jadwal || !jadwal.tanggal) return false
            return cocokOperator(jadwal, operatorId, petaOperatorKapal)
          })
        )
      )

      setBaris(tanggalList.map((t) => mapTanggal[t]))
      setLoading(false)
    }
    fetchData()
  }, [profile, bulanAktif, lokasiParam])

  const handleGantiBulan = (nomorBulan: number, tahun: number) => {
    const bulanBaru = `${tahun}-${String(nomorBulan).padStart(2, '0')}`
    router.replace(`/laporan-bulanan?lokasi=${encodeURIComponent(lokasiParam)}&bulan=${bulanBaru}`)
  }

  const handlePrint = () => setTimeout(() => window.print(), 100)

  const bukaPerincian = (tanggal: string) => {
    router.push(`/laporan?view=penjualan&lokasi=${encodeURIComponent(lokasiParam)}&tanggal=${tanggal}`)
  }

  if (!lokasiParam) return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="bg-white border border-gray-200 rounded-xl p-8 text-center max-w-md">
        <p className="text-sm text-gray-600 mb-4">Pilih lokasi keberangkatan dulu dari halaman Laporan Penjualan.</p>
        <button onClick={() => router.push('/laporan-penjualan-admin')} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded text-sm font-bold transition">
          Buka Laporan Penjualan
        </button>
      </div>
    </div>
  )

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const totalKursi = baris.reduce((sum, b) => sum + b.kursi, 0)
  const totalTiket = baris.reduce((sum, b) => sum + b.tiket, 0)
  // Kolom & total fee/net (pemilik kapal).
  const daftarAgen = rekapNet?.agen || []
  // Angka yang BOLEH DICETAK mengikuti saklar pemilik.
  const feePlatformTampil = (b: BarisBulanan) =>
    b.feePlatform + (tampilFeeOnline ? b.feeOnline : 0)
  // FEE AGEN A/B/C dijumlahkan supaya kolom TOTAL FEE bisa dihitung
  // (permintaan pemilik, 31 Des 2026): TOTAL FEE = FEE AGEN + FEE PLATFORM.
  // Saat saklar fee platform mati, kolom FEE PLATFORM hilang dan TOTAL FEE
  // hanya berisi fee agen — sama dengan angka yang tampil di layar.
  const feeAgenBaris = (b: BarisBulanan) =>
    daftarAgen.reduce((sum, nama) => sum + Number(b.feeAgen[nama] || 0), 0)
  const totalFeeBaris = (b: BarisBulanan) =>
    feeAgenBaris(b) + (saklarFeeTampil ? feePlatformTampil(b) : 0)
  const netTampilBaris = (b: BarisBulanan) => netTampil(b, saklarFeeTampil, tampilFeeOnline)
  const totalFeePlatformBulan = baris.reduce((sum, b) => sum + feePlatformTampil(b), 0)
  const totalFeeAgenBulan = baris.reduce((sum, b) => sum + feeAgenBaris(b), 0)
  const totalFeeBulan = totalFeeAgenBulan + (saklarFeeTampil ? totalFeePlatformBulan : 0)
  const totalNetBulan = baris.reduce((sum, b) => sum + netTampilBaris(b), 0)
  const daftarTahun = [tahunAktif - 2, tahunAktif - 1, tahunAktif, tahunAktif + 1]

  // Satu lembar cetak = satu halaman; nomor halaman ditulis manual di bawah.
  const halamanCetak = bagiHalaman(baris, BARIS_CETAK_PER_HALAMAN)
  const tanggalCetak = tanggalCetakSekarang()

  return (
    <div className="print-container min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white print:min-h-0 flex flex-col">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          /* Kata "portrait" WAJIB ditulis, bukan sekadar "A4". Kalau CSS hanya
             menyebut ukuran kertas, Chrome memakai orientasi terakhir dari
             dialog cetak (di perangkat pemilik: landscape, tersisa dari laporan
             gabungan/fee). Akibatnya lembar bulanan ini tercetak landscape dan
             pemotongan halaman jadi kacau. Lihat juga .lembar-bulanan. */
          @page { size: A4 portrait; margin: 15mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          html, body { height: auto !important; overflow: visible !important; }
          .print-container { height: auto !important; overflow: visible !important; display: block !important; padding: 0 !important; background: #fff !important; }
          .lembar { position: relative; page-break-after: always; break-after: page; box-sizing: border-box; }
          .lembar:last-child { page-break-after: auto; break-after: auto; }
          /* Tinggi lembar TIDAK dipatok. Dulu min-height 260mm dipakai supaya
             nomor halaman menempel di dasar lembar, tetapi kalau area cetak lebih
             pendek dari 260mm (mis. Chrome mencetak landscape) tinggi itu meluber:
             baris TOTAL + nomor halaman "1" terlempar ke halaman 2 — persis bug
             yang dikeluhkan pemilik. Sekarang lembar mengikuti isi + padding
             bawah 8mm, jadi nomor halaman selalu tepat di bawah tabel. */
          .lembar-bulanan { min-height: 0; padding-bottom: 8mm; }
          .nomor-halaman { position: absolute; bottom: 0; left: 0; right: 0; text-align: center; font-size: 11px; font-weight: bold; color: #000; }
          thead { display: table-header-group; }
          tr, td, th { page-break-inside: avoid; break-inside: avoid; }
          /* Rapatkan isi lembar cetak: 31 baris tanggal + TOTAL harus muat 1 halaman.
             Baris ±4,6mm → 32 baris ±147mm, kepala lembar ±30mm, total ±180mm
             (aman di area cetak portrait 267mm). Tanpa ini hanya ±26 baris yang muat. */
          .lembar-bulanan h1 { font-size: 15px !important; margin-bottom: 8px !important; }
          .kepala-bulanan { font-size: 11px !important; margin-bottom: 6px !important; row-gap: 1px !important; }
          .tabel-bulanan { font-size: 11px !important; }
          /* line-height 1.2 (bukan 1.5 bawaan text-sm) memangkas tinggi tiap
             baris. Dengan 32 baris, selisihnya ±15mm — cukup untuk membuat
             TOTAL tetap di halaman yang sama bahkan kalau lembar ini tercetak
             landscape (area cetak 180mm), jadi tidak ada lagi "TOTAL sendirian
             di halaman 2". */
          .tabel-bulanan th, .tabel-bulanan td { padding: 1px 4px !important; line-height: 1.2 !important; }
        }
      `}} />

      <div className="max-w-4xl w-full mx-auto flex flex-col">

        <div className="flex justify-between items-start mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden flex-shrink-0">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">Laporan Rekapan Bulanan {singkatLokasi(judulDaerah)}</h1>
            <p className="text-[10px] md:text-sm font-bold text-blue-600 mt-0.5">{singkatLokasi(judulDaerah)} &bull; {labelBulan(bulanAktif)}</p>
          </div>
          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            <p className="text-[9px] md:text-[11px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>
            <div className="flex gap-2">
              <button onClick={handlePrint} className="bg-blue-600 hover:bg-blue-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm">🖨️ Cetak</button>
              <TombolUnduhCsv
                nama={`laporan-bulanan-${judulDaerah}-${bulanAktif}`}
                kolom={[
                  { judul: 'Tanggal', nilai: (b: BarisBulanan) => b.tanggal },
                  { judul: 'Kursi', nilai: (b: BarisBulanan) => b.kursi },
                  { judul: 'Total Penjualan', nilai: (b: BarisBulanan) => b.tiket },
                  ...daftarAgen.map((nama) => ({
                    judul: `Fee Agen ${nama}`,
                    nilai: (b: BarisBulanan) => Number(b.feeAgen[nama] || 0),
                  })),
                  ...(saklarFeeTampil
                    ? [{ judul: 'Fee Platform', nilai: (b: BarisBulanan) => feePlatformTampil(b) }]
                    : []),
                  { judul: 'Total Fee', nilai: (b: BarisBulanan) => totalFeeBaris(b) },
                  { judul: 'Net Penjualan', nilai: (b: BarisBulanan) => netTampilBaris(b) },
                ]}
                baris={baris}
              />
              <button onClick={() => router.push(menuKembali ? `/laporan-penjualan-admin?menu=${menuKembali}` : '/laporan-penjualan-admin')} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition">Kembali</button>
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
            Total sebulan: <span className="font-bold text-gray-900">{totalKursi} kursi</span> &bull; <span className="font-bold text-gray-900">{formatAngka(totalTiket)}</span>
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
                  <th className="border p-1 text-[9px] md:text-xs text-center" rowSpan={2}>Tanggal</th>
                  <th className="border p-1 text-[8px] md:text-xs text-center" rowSpan={2}>Kursi</th>
                  <th className="border p-1 text-[8px] md:text-xs text-center" rowSpan={2}>Total Penjualan</th>
                  {daftarAgen.length > 0 && (
                    <th className="border p-1 text-[8px] md:text-xs text-center" colSpan={daftarAgen.length}>FEE AGEN</th>
                  )}
                  {saklarFeeTampil && (
                    <th className="border p-1 text-[8px] md:text-xs text-center leading-tight" rowSpan={2}>
                      <div className="text-[7px] md:text-[9px] text-gray-500">FEE</div>
                      <div>Platform</div>
                    </th>
                  )}
                  <th className="border p-1 text-[8px] md:text-xs text-center leading-tight" rowSpan={2}>
                    <div className="text-[7px] md:text-[9px] text-gray-500">TOTAL</div>
                    <div>Fee</div>
                  </th>
                  <th className="border p-1 text-[8px] md:text-xs text-center leading-tight" rowSpan={2}>
                    <div className="text-[7px] md:text-[9px] text-gray-500">NET</div>
                    <div>Penjualan</div>
                  </th>
                </tr>
                {daftarAgen.length > 0 && (
                  <tr>
                    {daftarAgen.map((nama) => (
                      <th key={nama} className="border p-1 text-[8px] md:text-xs text-center leading-tight whitespace-nowrap">
                        {nama}
                      </th>
                    ))}
                  </tr>
                )}
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {baris.map((b) => (
                  <tr
                    key={b.tanggal}
                    className={`text-center ${KELAS_BARIS_KLIK}`}
                    onClick={() => bukaPerincian(b.tanggal)}
                  >
                    <td className="border p-1 text-[9px] md:text-xs font-bold">{formatTanggalPendek(b.tanggal)}</td>
                    <td className={`border p-1 text-[9px] md:text-xs font-bold ${b.kursi > 0 ? 'text-blue-600' : 'text-gray-400'}`}>{b.kursi}</td>
                    <td className={`border p-1 text-[9px] md:text-xs text-right ${b.tiket > 0 ? '' : 'text-gray-400'}`}>{formatAngka(b.tiket)}</td>
                    {daftarAgen.map((nama) => {
                      const nilai = Number(b.feeAgen[nama] || 0)
                      return (
                        <td key={nama} className="border p-1 text-[9px] md:text-xs text-right whitespace-nowrap">
                          {nilai > 0 ? formatAngka(nilai) : '-'}
                        </td>
                      )
                    })}
                    {saklarFeeTampil && (
                      <td className="border p-1 text-[9px] md:text-xs text-right whitespace-nowrap">
                        {feePlatformTampil(b) > 0 ? formatAngka(feePlatformTampil(b)) : '-'}
                      </td>
                    )}
                    <td className="border p-1 text-[9px] md:text-xs text-right font-bold whitespace-nowrap text-rose-700">
                      <TotalKlik
                        onClick={() => bukaPerincian(b.tanggal)}
                        judul={`Rincian fee ${formatTanggalPendek(b.tanggal)}`}
                      >
                        {totalFeeBaris(b) > 0 ? formatAngka(totalFeeBaris(b)) : '-'}
                      </TotalKlik>
                    </td>
                    <td className="border p-1 text-[9px] md:text-xs text-right font-bold whitespace-nowrap">
                      <TotalKlik
                        onClick={() => bukaPerincian(b.tanggal)}
                        judul={`Perincian penjualan ${formatTanggalPendek(b.tanggal)}`}
                      >
                        {formatAngka(netTampilBaris(b))}
                      </TotalKlik>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-blue-600 text-white font-bold text-center sticky bottom-0 z-10">
                <tr>
                  <td className="p-1 border text-[9px] md:text-xs">TOTAL</td>
                  <td className="p-1 border text-[9px] md:text-xs">{totalKursi}</td>
                  <td className="p-1 border text-[9px] md:text-xs text-right">{formatAngka(totalTiket)}</td>
                  {daftarAgen.map((nama) => {
                    const nilai = Number(rekapNet?.totalFeeAgen[nama] || 0)
                    return (
                      <td key={nama} className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">
                        {nilai > 0 ? formatAngka(nilai) : '-'}
                      </td>
                    )
                  })}
                  {saklarFeeTampil && (
                    <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(totalFeePlatformBulan)}</td>
                  )}
                  <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(totalFeeBulan)}</td>
                  <td className="p-1 border text-[9px] md:text-xs text-right whitespace-nowrap">{formatAngka(totalNetBulan)}</td>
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
                <JudulCetak kelas="mb-6">LAPORAN REKAPAN BULANAN {singkatLokasi(judulDaerah).toUpperCase()}</JudulCetak>
                {/* Identitas (kiri) + KOTAK TOTAL PENUMPANG (kanan). Catatan
                    satuan uang diletakkan paling bawah, tepat di atas tabel,
                    supaya menempel di sudut kanan atas tabel (koreksi pemilik,
                    7 Des 2026). */}
                <div className="mb-3 flex items-start justify-between gap-6">
                  <div className="text-sm grid grid-cols-[110px_10px_1fr] gap-y-1 text-gray-900 kepala-bulanan">
                    <span>Daerah</span><span>:</span><span>{singkatLokasi(judulDaerah)}</span>
                    <span>Periode</span><span>:</span><span>{labelBulan(bulanAktif)}</span>
                    <span>Dicetak</span><span>:</span><span>{tanggalCetak}</span>
                  </div>
                  <RingkasanPenumpang hitung={hitung} className="shrink-0" />
                </div>
                {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
                <SatuanRupiah />
                <table className="tabel-bulanan w-full text-sm border-collapse border border-gray-400">
                  <thead>
                    <tr className="bg-gray-200 text-center text-gray-900">
                      <th className="border border-gray-400 px-2 py-1" rowSpan={2}>Tanggal</th>
                      <th className="border border-gray-400 px-2 py-1" colSpan={2}>Total Penjualan</th>
                      {daftarAgen.length > 0 && (
                        <th className="border border-gray-400 px-2 py-1" colSpan={daftarAgen.length}>FEE AGEN</th>
                      )}
                      {saklarFeeTampil && (
                        <th className="border border-gray-400 px-2 py-1 leading-tight" rowSpan={2}>
                          <div>FEE</div>
                          <div>Platform</div>
                        </th>
                      )}
                      <th className="border border-gray-400 px-2 py-1 leading-tight" rowSpan={2}>
                        <div>TOTAL</div>
                        <div>Fee</div>
                      </th>
                      <th className="border border-gray-400 px-2 py-1 leading-tight" rowSpan={2}>
                        <div>NET</div>
                        <div>Penjualan</div>
                      </th>
                    </tr>
                    <tr className="bg-gray-200 text-center text-gray-900">
                      <th className="border border-gray-400 px-2 py-1">Kursi</th>
                      <th className="border border-gray-400 px-2 py-1">Tiket</th>
                      {daftarAgen.map((nama) => (
                        <th key={nama} className="border border-gray-400 px-2 py-1">{nama}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {daftarCetak.map((b) => (
                      <tr key={b.tanggal} className="text-center text-gray-900">
                        <td className="border border-gray-400 px-2 py-1">{formatTanggalPendek(b.tanggal)}</td>
                        <td className="border border-gray-400 px-2 py-1">{b.kursi}</td>
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(b.tiket)}</td>
                        {daftarAgen.map(( nama) => {
                          const nilai = Number(b.feeAgen[nama] || 0)
                          return (
                            <td key={nama} className="border border-gray-400 px-2 py-1 text-right">
                              {nilai > 0 ? formatAngka(nilai) : '-'}
                            </td>
                          )
                        })}
                        {saklarFeeTampil && (
                          <td className="border border-gray-400 px-2 py-1 text-right">
                            {feePlatformTampil(b) > 0 ? formatAngka(feePlatformTampil(b)) : '-'}
                          </td>
                        )}
                        <td className="border border-gray-400 px-2 py-1 text-right font-bold">{totalFeeBaris(b) > 0 ? formatAngka(totalFeeBaris(b)) : '-'}</td>
                        <td className="border border-gray-400 px-2 py-1 text-right font-bold">{formatAngka(netTampilBaris(b))}</td>
                      </tr>
                    ))}
                    {halamanTerakhir && (
                      <tr className="font-bold bg-gray-300 text-center text-gray-900">
                        <td className="border border-gray-400 px-2 py-1">TOTAL</td>
                        <td className="border border-gray-400 px-2 py-1">{totalKursi}</td>
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalTiket)}</td>
                        {daftarAgen.map((nama) => {
                          const nilai = Number(rekapNet?.totalFeeAgen[nama] || 0)
                          return (
                            <td key={nama} className="border border-gray-400 px-2 py-1 text-right">
                              {nilai > 0 ? formatAngka(nilai) : '-'}
                            </td>
                          )
                        })}
                        {saklarFeeTampil && (
                          <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalFeePlatformBulan)}</td>
                        )}
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalFeeBulan)}</td>
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalNetBulan)}</td>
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

export default function LaporanBulananPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanBulananContent />
    </Suspense>
  )
}
