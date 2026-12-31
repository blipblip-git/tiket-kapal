'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { idOperator, cocokOperator } from '@/lib/tenant'
import { muatRutePemilik, ujungRute, type RuteKapal } from '@/lib/rute'
import { singkatLokasi, urutkanLokasi } from '@/lib/lokasi'
import { hitungBiayaBaris, muatPetaPenjual, netTampil } from '@/lib/laporanFee'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import { tanggalCetakSekarang, formatAngka } from '@/lib/periode'
import { formatNomorHalaman } from '@/lib/laporanCetak'
import { ambilSemua } from '@/lib/ambilSemua'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import {
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang,
  JUMLAH_KOLOM_PENUMPANG,
  type AngkaPenumpang
} from '@/components/KolomPenumpang'
import { hitungPenumpang, kategoriBaris, kosongPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

// Penumpang dipisah Laki-laki / Perempuan / Total (L/P/T) mengikuti kepala
// tabel bersama di components/KolomPenumpang.tsx: DEWASA (L|P|T) lalu
// ANAK (> 3Th | < 3Th | T). `jenis_kelamin` hanya ada untuk tiket baru; data
// lama bernilai NULL sehingga L dan P = 0 sementara T tetap total sebenarnya.
type SelDaerah = {
  dewasaL: number
  dewasaP: number
  dewasa: number
  /** Anak > 3 th: bayar penuh, kursi sendiri. */
  anak: number
  /** Bayi < 3 th: gratis, dipangku (kolom is_balita). */
  bayi: number
  /** SALES = total harga jadwal (harga pemilik). */
  pendapatan: number
  /** Potongan fee agen di daerah ini. */
  feeAgen: number
  /** Potongan fee platform offline (petugas/agen). */
  feePlatform: number
  /** Potongan fee platform online (web). */
  feeOnline: number
  /** NET = pendapatan − feeAgen − feePlatform − feeOnline. */
  net: number
}

type JadwalRingkas = {
  id?: string
  rute_asal: string | null
  rute_tujuan: string | null
  jam_berangkat: string | null
  kapal_id: string | null
  operator_id?: string | null
  harga?: number | null
}

type PesananRingkas = {
  id: string
  is_balita: boolean | null
  /** true = ANAK (> 3 th): bayar penuh, kursi sendiri. */
  is_anak?: boolean | null
  /** Cadangan penggolong ANAK/BAYI kalau kolom is_anak belum ada (kode ANK-/BALITA-). */
  kode_tiket?: string | null
  jenis_kelamin?: string | null
  kanal?: string | null
  petugas_jual?: string | null
  fee_agen?: number | null
  fee_platform?: number | null
  jadwal: JadwalRingkas | null
}

type KapalRingkas = {
  id: string
  nama: string | null
  operator_id: string | null
}

function tanggalWITA(): string {
  const now = new Date()
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function tanggalValid(tanggal: string | null): tanggal is string {
  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return false
  return !Number.isNaN(new Date(`${tanggal}T00:00:00Z`).getTime())
}

function labelTanggal(tanggal: string): string {
  const cocok = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal)
  if (!cocok) return tanggal
  const tanggalUtc = new Date(Date.UTC(Number(cocok[1]), Number(cocok[2]) - 1, Number(cocok[3])))
  return tanggalUtc.toLocaleDateString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC'
  })
}

function selKosong(): SelDaerah {
  return {
    dewasaL: 0,
    dewasaP: 0,
    dewasa: 0,
    anak: 0,
    bayi: 0,
    pendapatan: 0,
    feeAgen: 0,
    feePlatform: 0,
    feeOnline: 0,
    net: 0
  }
}

/** Angka 6 kolom penumpang (components/KolomPenumpang) dari satu SelDaerah. */
function angkaSel(sel: SelDaerah): AngkaPenumpang {
  return {
    dewasaL: sel.dewasaL,
    dewasaP: sel.dewasaP,
    dewasaT: sel.dewasa,
    anak: sel.anak,
    bayi: sel.bayi
  }
}

/**
 * Potong data menjadi beberapa halaman cetak.
 *
 * Pemotongan manual dipakai supaya tidak ada baris yang terbelah di batas
 * halaman (aturan page-break CSS sering diabaikan saat cetak/PDF).
 *
 * `kapasitas` = batas AMAN baris yang muat dalam satu lembar A4 (lihat catatan
 * KAPASITAS cetak di bawah). Pembagiannya dibuat RATA dengan jumlah halaman
 * sesedikit mungkin: sisa baris dibagi ke semua halaman, jadi tidak ada halaman
 * terakhir yang isinya cuma 1 baris, dan isi lembar tidak pernah melebihi satu
 * halaman fisik — penyebab utama footer nomor halaman "nyangkut" ke lembar
 * berikutnya.
 */
function bagiHalaman<T>(daftar: T[], kapasitas: number): T[][] {
  if (daftar.length === 0) return [[]]
  const jumlahHalaman = Math.max(1, Math.ceil(daftar.length / Math.max(1, kapasitas)))
  const perHalaman = Math.ceil(daftar.length / jumlahHalaman)
  const hasil: T[][] = []
  for (let i = 0; i < daftar.length; i += perHalaman) {
    hasil.push(daftar.slice(i, i + perHalaman))
  }
  return hasil
}

// Batas AMAN baris per lembar cetak A4 — diukur langsung lewat cetak Chrome
// (A4 landscape, margin 8mm, 8 kolom daerah):
//   • nama kapal pendek                : ±22 baris muat dalam 1 lembar
//   • nama kapal panjang (2-3 baris)   : 16 baris sudah mulai meluber
// Dipakai 15 supaya masih ada sisa ruang, sehingga baris TOTAL + legenda +
// nomor halaman TIDAK pernah terdorong ke lembar berikutnya (penyebab nomor
// halaman muncul di halaman yang salah).
// Contoh pembagian rata: 26 baris → 2 halaman (13 + 13; kalau 13 baris pertama
// berakhir di jam 10:xx, halaman 2 mulai jam 11:00), 30 baris → 2 halaman
// (15 + 15), 14 baris → 1 halaman.
//
// Ringkasan (tabel 11px, kolom 8 daerah): satu baris ±5,5mm. Lembar landscape
// hanya 185mm dan kepala lembar (judul + 2 baris identitas + kepala tabel + baris
// TOTAL) makan ±55mm, jadi sisa untuk baris data ±130mm ≈ 23 baris. Dipakai 18
// (bukan 30 seperti sebelumnya) supaya baris TOTAL + legenda + nomor halaman
// TIDAK pernah terdorong ke lembar berikutnya — dulu di laporan bulanan bug ini
// membuat "TOTAL" pindah halaman sementara nomor "1" tertinggal di bawahnya.
const BARIS_RINGKASAN_PER_HALAMAN = 18

function LaporanGabunganContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tanggalParam = searchParams.get('tanggal')

  const [profile, setProfile] = useState<Profile | null>(null)
  // Saklar pemilik (Pusat Kontrol Website): saat FEE PLTFRM/ONLINE disembunyikan,
  // kepala grup FEE hanya selebar 1 kolom (AGEN) — kalau colSpan tetap 3 tabel
  // jadi bergeser (lihat lib/sembunyiKolomFee.ts).
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  // Kolom FEE: AGEN selalu tampil; PLTFRM ikut saklar fee; ONLINE ikut saklar
  // fee + "Koneksi Penjualan Online". Saat ONLINE disembunyikan, fee online
  // yang dipotong dikembalikan ke NET supaya angka di layar tetap menjumlah.
  const tampilFeeOnline = saklarFeeTampil && saklarOnlineAktif
  const kolomFee = 1 + (saklarFeeTampil ? 1 : 0) + (tampilFeeOnline ? 1 : 0)
  // Kolom TOTAL ikut di grup FEE (permintaan pemilik, 30 Des 2026). Isinya
  // jumlah fee yang TERLIHAT saja: kolom yang disembunyikan saklar juga tidak
  // mengurangi NET, jadi SALES − FEE TOTAL = NET tetap pas di atas kertas.
  const kolomFeeTotal = kolomFee + 1
  const [ruteList, setRuteList] = useState<RuteKapal[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tanggal, setTanggal] = useState(() => (tanggalValid(tanggalParam) ? tanggalParam : tanggalWITA()))
  const [ringkasan, setRingkasan] = useState<{ [daerah: string]: SelDaerah }>({})
  /** Komposisi penumpang gabungan: DEWASA (L/P), ANAK, BAYI. */
  const [hitung, setHitung] = useState<HitungPenumpang>(kosongPenumpang())

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) currentProfile = await getProfile()
      if (!currentProfile) { router.push('/login'); return }
      setProfile(currentProfile)

      const daftarRute = await muatRutePemilik(currentProfile)
      setRuteList(daftarRute)
    }
    init()
  }, [router])

  useEffect(() => {
    let masihAktif = true

    async function fetchData() {
      if (!profile || !tanggal) return
      setLoading(true)
      setError('')

      const operatorId = idOperator(profile)

      const [hasilPesanan, hasilJadwal] = await Promise.all([
        ambilSemua<any>((dari, sampai) =>
          supabase
            .from('pesanan')
            .select(`
              id, is_balita, is_anak, kode_tiket, jenis_kelamin, kanal, petugas_jual, fee_agen, fee_platform,
              jadwal:jadwal_id!inner (id, rute_asal, rute_tujuan, harga, tanggal, jam_berangkat, kapal_id, operator_id)
            `)
            .eq('status', 'paid')
            .eq('jadwal.tanggal', tanggal)
            .order('id')
            .range(dari, sampai)
        ),
        ambilSemua<any>((dari, sampai) =>
          supabase
            .from('jadwal')
            .select('id, rute_asal, rute_tujuan, jam_berangkat, kapal_id, operator_id')
            .eq('tanggal', tanggal)
            .order('id')
            .range(dari, sampai)
        ),
      ])

      if (hasilPesanan.error) {
        if (!masihAktif) return
        setError('Gagal memuat laporan: ' + hasilPesanan.error.message)
        setRingkasan({})
        setLoading(false)
        return
      }

      const pesananData = (hasilPesanan.data || []) as unknown as PesananRingkas[]
      const jadwalData = (hasilJadwal.data || []) as unknown as JadwalRingkas[]

      const kapalIds = Array.from(new Set([
        ...pesananData.map((p) => p.jadwal?.kapal_id),
        ...jadwalData.map((j) => j.kapal_id),
      ].filter(Boolean) as string[]))

      const petaOperatorKapal = new Map<string, string | null>()
      if (kapalIds.length > 0) {
        const { data: kapalData } = await supabase
          .from('kapal')
          .select('id, nama, operator_id')
          .in('id', kapalIds)
        ;(kapalData || []).forEach((k: KapalRingkas) => {
          petaOperatorKapal.set(k.id, k.operator_id || null)
        })
      }

      const pesananCocok = pesananData.filter((item) => {
        if (!item.jadwal) return false
        return cocokOperator(item.jadwal, operatorId, petaOperatorKapal)
      })

      // Fee & NET memakai aturan yang sama dengan laporan lain:
      // NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE.
      const [petaPenjual, feePemilik] = await Promise.all([
        muatPetaPenjual(),
        ambilFeePenyewa(operatorId)
      ])

      const daerahAwal = urutkanLokasi(ujungRute(ruteList))
      const mapRingkasan: { [daerah: string]: SelDaerah } = {}
      daerahAwal.forEach((daerah) => { mapRingkasan[daerah] = selKosong() })

      pesananCocok.forEach((item) => {
        const jadwal = item.jadwal
        if (!jadwal) return
        const daerah = String(jadwal.rute_asal || 'Lainnya').trim() || 'Lainnya'

        if (!mapRingkasan[daerah]) mapRingkasan[daerah] = selKosong()

        const sel = mapRingkasan[daerah]
        const jenisKelamin = String(item.jenis_kelamin || '').trim().toUpperCase()

        // Penggolong DEWASA / ANAK / BAYI memakai aturan bersama
        // (lib/ringkasanPenumpang) supaya cocok dengan kotak TOTAL PENUMPANG.
        const kategori = kategoriBaris(item)

        if (kategori === 'bayi') {
          // Bayi (< 3 th): gratis, tidak menambah SALES/FEE.
          sel.bayi += 1
        } else {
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
          if (kategori === 'anak') {
            // Anak > 3 th: bayar penuh seperti dewasa, tetapi masuk kolom ANAK.
            sel.anak += 1
          } else {
            sel.dewasa += 1
            if (jenisKelamin === 'L') {
              sel.dewasaL += 1
            } else if (jenisKelamin === 'P') {
              sel.dewasaP += 1
            }
          }
          sel.pendapatan += harga
          sel.feeAgen += biaya.feeAgen
          sel.feePlatform += biaya.feePlatform
          sel.feeOnline += biaya.feeOnline
          sel.net += biaya.net
        }
      })

      if (!masihAktif) return
      setRingkasan(mapRingkasan)
      // Komposisi penumpang gabungan (DEWASA L/P, ANAK, BAYI) dari baris mentah.
      setHitung(hitungPenumpang(pesananCocok))
      setLoading(false)
    }

    fetchData()

    return () => {
      masihAktif = false
    }
  }, [profile, tanggal, ruteList])



  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  const daerahList = urutkanLokasi(Array.from(new Set([
    ...ujungRute(ruteList),
    ...Object.keys(ringkasan),
  ])))

  const totalKeseluruhan = daerahList.reduce((sum, daerah) => {
    return sum + (ringkasan[daerah]?.pendapatan || 0)
  }, 0)

  // Potongan fee & NET seluruh daerah (aturan sama dengan laporan lain).
  const totalFeeAgen = daerahList.reduce((sum, d) => sum + (ringkasan[d]?.feeAgen || 0), 0)
  const totalFeePlatform = daerahList.reduce((sum, d) => sum + (ringkasan[d]?.feePlatform || 0), 0)
  const totalFeeOnline = daerahList.reduce((sum, d) => sum + (ringkasan[d]?.feeOnline || 0), 0)
  const totalNet = daerahList.reduce((sum, d) => sum + (ringkasan[d]?.net || 0), 0)
  // NET yang BOLEH DICETAK: mengembalikan fee yang disembunyikan saklar supaya
  // NET tetap = SALES − fee yang terlihat (lihat netTampil di lib/laporanFee).
  const totalNetTampil = netTampil(
    { net: totalNet, feePlatform: totalFeePlatform, feeOnline: totalFeeOnline },
    saklarFeeTampil,
    tampilFeeOnline
  )
  // FEE TOTAL = hanya kolom fee yang terlihat (AGEN selalu ada) → sama dengan
  // jumlah kolom FEE di layar, sehingga NET = SALES − FEE TOTAL.
  const feeTotal = (sel: { feeAgen: number; feePlatform: number; feeOnline: number }) =>
    sel.feeAgen + (saklarFeeTampil ? sel.feePlatform : 0) + (tampilFeeOnline ? sel.feeOnline : 0)
  const totalFeeTampil = feeTotal({
    feeAgen: totalFeeAgen,
    feePlatform: totalFeePlatform,
    feeOnline: totalFeeOnline
  })

  const totalDewasa = daerahList.reduce((sum, daerah) => sum + (ringkasan[daerah]?.dewasa || 0), 0)
  const totalDewasaL = daerahList.reduce((sum, daerah) => sum + (ringkasan[daerah]?.dewasaL || 0), 0)
  const totalDewasaP = daerahList.reduce((sum, daerah) => sum + (ringkasan[daerah]?.dewasaP || 0), 0)
  const totalAnak = daerahList.reduce((sum, daerah) => sum + (ringkasan[daerah]?.anak || 0), 0)
  const totalBayi = daerahList.reduce((sum, daerah) => sum + (ringkasan[daerah]?.bayi || 0), 0)
  // Baris TOTAL tabel komposisi penumpang (6 kolom, sama bentuk dengan baris).
  const angkaTotalPenumpang: AngkaPenumpang = {
    dewasaL: totalDewasaL,
    dewasaP: totalDewasaP,
    dewasaT: totalDewasa,
    anak: totalAnak,
    bayi: totalBayi
  }

  // Satu lembar cetak = satu halaman; nomor halaman ditulis manual di bawah.
  const halamanRingkasan = bagiHalaman(daerahList, BARIS_RINGKASAN_PER_HALAMAN)
  const tanggalCetak = tanggalCetakSekarang()

  return (
    <div className="min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white">
      <style dangerouslySetInnerHTML={{__html: `
        /* Ringkasan dicetak landscape karena kolom uangnya (SALES/FEE/NET SALES)
           tidak muat di portrait. Aturan @page ditulis langsung di sini — bukan
           named page — supaya Chrome/Edge/Safari menghormati orientasinya. */
        @page { size: A4 landscape; margin: 10mm; }
        @media print {
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          .lembar {
            position: relative;
            page-break-after: always;
            break-after: page;
            box-sizing: border-box;
          }
          .lembar:last-child { page-break-after: auto; break-after: auto; }
          .lembar-ringkasan { min-height: 185mm; }
          .nomor-halaman {
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
            text-align: center;
            font-size: 11px;
            font-weight: bold;
            color: #000;
          }
          table { border-collapse: collapse; }
          thead { display: table-header-group; }
          tr, td, th { page-break-inside: avoid; break-inside: avoid; }
          .tabel-ringkasan { font-size: 11px; }
          th, td { padding: 2px 4px !important; }
        }
      `}} />

      <div className="max-w-[1400px] mx-auto">
        <div className="flex flex-wrap justify-between items-start gap-3 mb-4 bg-white p-3 md:p-4 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-lg md:text-2xl font-bold text-gray-900 leading-tight">Laporan Gabungan Harian</h1>
            <p className="text-xs md:text-sm font-bold text-blue-700 mt-0.5">{labelTanggal(tanggal)}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {/* Satuan uang sudah ada di kepala tiap tabel di bawah. */}
            {/* Kembali ke menu Laporan Gabungan (sama seperti Laporan Gabungan
                Bulanan); dulu tombol ini melempar ke /dashboard. */}
            <button onClick={() => router.push('/laporan-penjualan-admin?menu=gabungan')} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-xs md:text-sm font-bold transition">Kembali</button>
          </div>
        </div>

        <div className="bg-white p-3 md:p-4 rounded shadow mb-4 flex flex-wrap items-center gap-2 border border-gray-200 print-hidden">
          <label htmlFor="tanggal" className="text-xs md:text-sm font-medium text-gray-700">Pilih Tanggal:</label>
          <input id="tanggal"
            type="date"
            value={tanggal}
            onChange={(e) => {
              const nilai = e.target.value
              if (!nilai) return
              setTanggal(nilai)
              router.replace(`/laporan-gabungan?tanggal=${nilai}`)
            }}
            className="border rounded px-2 py-1 text-xs md:text-sm text-gray-900"
          />
          <span className="text-xs text-gray-500 ml-auto">Total: <b className="text-gray-900">{formatAngka(totalKeseluruhan)}</b> • {daerahList.length} daerah</span>
        </div>

        <section className="print-hidden bg-white rounded shadow border border-gray-200 mb-4 overflow-hidden">
          <div className="px-3 md:px-4 py-3 border-b bg-gray-50 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm md:text-base font-bold text-gray-900">Ringkasan per Daerah</h2>
              <p className="text-[10px] md:text-xs text-gray-600 mt-0.5">Tanggal : {labelTanggal(tanggal)}</p>
              <RingkasanPenumpang hitung={hitung} className="mt-2 max-w-[320px]" />
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="text-[9px] md:text-[11px] text-gray-500 whitespace-nowrap">Semua angka dalam Rp (Rupiah)</span>
              <button onClick={() => window.print()} className="print-hidden bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded text-xs md:text-sm font-bold transition shadow-sm">🖨️ Cetak Ringkasan</button>
            </div>
          </div>
          <div className="overflow-x-auto print-area">
            <table className="w-full border-collapse text-gray-900">
              <thead className="bg-gray-100 border-b">
                <tr>
                  <th className="border p-1 text-[10px] md:text-xs text-center w-[38px] whitespace-nowrap" rowSpan={2}>No</th>
                  <th className="border p-1 text-[10px] md:text-xs text-center" rowSpan={2}>Daerah</th>
                  <KepalaGrupPenumpang kelas="border p-1 text-[10px] md:text-xs text-center" />
                  <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap" rowSpan={2}>SALES</th>
                  <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap" colSpan={kolomFeeTotal}>FEE</th>
                  <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap" rowSpan={2}>NET SALES</th>
                </tr>
                <tr className="bg-gray-100">
                  <KepalaSubPenumpang kelas="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap" />
                  <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap">AGEN</th>
                  {saklarFeeTampil && (
                    <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap">PLTFRM</th>
                  )}
                  {tampilFeeOnline && (
                    <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap">ONLINE</th>
                  )}
                  <th className="border p-1 text-[10px] md:text-xs text-center whitespace-nowrap">TOTAL</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {daerahList.length === 0 ? (
                  <tr><td colSpan={2 + JUMLAH_KOLOM_PENUMPANG + kolomFeeTotal + 2} className="p-4 text-center text-xs text-gray-500">Belum ada rute/penjualan pada tanggal ini.</td></tr>
                ) : daerahList.map((daerah, idx) => {
                  const sel = ringkasan[daerah] || selKosong()
                  const bukaRinci = () =>
                    router.push(`/laporan?view=penjualan&lokasi=${encodeURIComponent(daerah)}&tanggal=${tanggal}`)
                  return (
                    <tr key={daerah} className={KELAS_BARIS_KLIK} onClick={bukaRinci}>
                      <td className="border p-1 text-[10px] md:text-sm text-center">{idx + 1}</td>
                      <td className="border p-1 text-xs md:text-sm font-bold text-left break-words">{singkatLokasi(daerah)}</td>
                      <SelPenumpang
                        angka={angkaSel(sel)}
                        kelas="border p-1 text-[10px] md:text-sm text-center"
                      />
                      <td className="border p-1 text-[10px] md:text-sm text-right font-bold whitespace-nowrap">{formatAngka(sel.pendapatan)}</td>
                      <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{formatAngka(sel.feeAgen)}</td>
                      {saklarFeeTampil && (
                        <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{formatAngka(sel.feePlatform)}</td>
                      )}
                      {tampilFeeOnline && (
                        <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{formatAngka(sel.feeOnline)}</td>
                      )}
                      <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap font-bold text-red-700">{formatAngka(feeTotal(sel))}</td>
                      <td className="border p-1 text-[10px] md:text-sm text-right font-bold whitespace-nowrap">
                        <TotalKlik onClick={bukaRinci} judul={`Buka laporan penjualan ${singkatLokasi(daerah)}`}>
                          {formatAngka(netTampil(sel, saklarFeeTampil, tampilFeeOnline))}
                        </TotalKlik>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="bg-blue-600 text-white font-bold">
                <tr>
                  <td colSpan={2} className="border p-1 text-xs md:text-sm text-center">TOTAL</td>
                  <SelPenumpang
                    angka={angkaTotalPenumpang}
                    kelas="border p-1 text-[10px] md:text-sm text-center"
                    kelasDewasa=""
                    kelasAnak=""
                    kelasBayi=""
                    kelasTotal=""
                  />
                  <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalKeseluruhan)}</td>
                  <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeAgen)}</td>
                  {saklarFeeTampil && (
                    <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeePlatform)}</td>
                  )}
                  {tampilFeeOnline && (
                    <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeOnline)}</td>
                  )}
                  <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeTampil)}</td>
                  <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalNetTampil)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* AREA CETAK: satu section = satu halaman, nomor halaman manual */}
          <div className="hidden print:block">
            {halamanRingkasan.map((daftarDaerah, idxHalaman) => {
              const halamanTerakhir = idxHalaman === halamanRingkasan.length - 1
              // Nomor urut baris disambung antar halaman (pembagian halaman
              // tidak selalu sama banyak, jadi tidak boleh index * kapasitas).
              const offsetBaris = halamanRingkasan
                .slice(0, idxHalaman)
                .reduce((jumlah, bagian) => jumlah + bagian.length, 0)
              return (
                <section key={`ringkasan-${idxHalaman}`} className="lembar lembar-ringkasan">
                  <JudulCetak kelas="mb-4">LAPORAN RINGKASAN PER DAERAH</JudulCetak>
                  <div className="mb-3 flex items-start justify-between gap-6">
                    <div className="text-sm grid grid-cols-[110px_10px_1fr] gap-y-1 text-gray-900">
                    <span>Tanggal</span><span>:</span><span>{labelTanggal(tanggal)}</span>
                    <span>Dicetak</span><span>:</span><span>{tanggalCetak}</span>
                    </div>
                    <RingkasanPenumpang hitung={hitung} className="shrink-0" />
                  </div>
                  <SatuanRupiah />
                  <table className="tabel-ringkasan w-full border-collapse border border-gray-400">
                    <thead>
                      <tr className="bg-gray-200 text-center text-gray-900">
                        <th className="border border-gray-400 px-1 py-1" rowSpan={2} style={{ width: '32px' }}>NO</th>
                        <th className="border border-gray-400 px-1 py-1 text-center" rowSpan={2}>DAERAH</th>
                        <KepalaGrupPenumpang kelas="border border-gray-400 px-1 py-1 whitespace-nowrap" />
                        <th className="border border-gray-400 px-1 py-1 text-center" rowSpan={2} style={{ width: '104px' }}>SALES</th>
                        <th className="border border-gray-400 px-1 py-1 text-center whitespace-nowrap" colSpan={kolomFeeTotal}>FEE</th>
                        <th className="border border-gray-400 px-1 py-1 text-center" rowSpan={2} style={{ width: '104px' }}>NET SALES</th>
                      </tr>
                      <tr className="bg-gray-200 text-center text-gray-900">
                        <KepalaSubPenumpang kelas="border border-gray-400 px-1 py-1 whitespace-nowrap" />
                        <th className="border border-gray-400 px-1 py-1 text-center whitespace-nowrap" style={{ width: '86px' }}>AGEN</th>
                        {saklarFeeTampil && (
                          <th className="border border-gray-400 px-1 py-1 text-center whitespace-nowrap" style={{ width: '86px' }}>PLTFRM</th>
                        )}
                        {tampilFeeOnline && (
                          <th className="border border-gray-400 px-1 py-1 text-center whitespace-nowrap" style={{ width: '86px' }}>ONLINE</th>
                        )}
                        <th className="border border-gray-400 px-1 py-1 text-center whitespace-nowrap" style={{ width: '86px' }}>TOTAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {daftarDaerah.length === 0 ? (
                        <tr>
                          <td colSpan={2 + JUMLAH_KOLOM_PENUMPANG + kolomFeeTotal + 2} className="border border-gray-400 px-2 py-3 text-center italic text-gray-700">
                            Belum ada rute/penjualan pada tanggal ini.
                          </td>
                        </tr>
                      ) : daftarDaerah.map((daerahCetak, idxDaerah) => {
                        const sel = ringkasan[daerahCetak] || selKosong()
                        return (
                          <tr key={daerahCetak} className="text-gray-900">
                            <td className="border border-gray-400 px-1 py-1 text-center">{offsetBaris + idxDaerah + 1}</td>
                            <td className="border border-gray-400 px-1 py-1 font-bold text-left break-words">{singkatLokasi(daerahCetak)}</td>
                            <SelPenumpang
                              angka={angkaSel(sel)}
                              kelas="border border-gray-400 px-1 py-1 text-center"
                            />
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(sel.pendapatan)}</td>
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(sel.feeAgen)}</td>
                            {saklarFeeTampil && (
                              <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(sel.feePlatform)}</td>
                            )}
                            {tampilFeeOnline && (
                              <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(sel.feeOnline)}</td>
                            )}
                            <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(feeTotal(sel))}</td>
                            <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(netTampil(sel, saklarFeeTampil, tampilFeeOnline))}</td>
                          </tr>
                        )
                      })}
                      {halamanTerakhir && (
                        <tr className="bg-gray-300 font-bold text-center text-gray-900">
                          <td colSpan={2} className="border border-gray-400 px-1 py-1 text-center">TOTAL</td>
                          <SelPenumpang
                            angka={angkaTotalPenumpang}
                            kelas="border border-gray-400 px-1 py-1 text-center"
                            kelasDewasa=""
                            kelasAnak=""
                            kelasBayi=""
                            kelasTotal=""
                          />
                          <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalKeseluruhan)}</td>
                          <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeAgen)}</td>
                          {saklarFeeTampil && (
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeePlatform)}</td>
                          )}
                          {tampilFeeOnline && (
                            <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeOnline)}</td>
                          )}
                          <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeTampil)}</td>
                          <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalNetTampil)}</td>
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

export default function LaporanGabunganPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanGabunganContent />
    </Suspense>
  )
}
