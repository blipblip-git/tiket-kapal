'use client'

// app/laporan-fee-rinci/page.tsx
// Rincian penjualan agen per jam & kapal (dibuka dari tombol RINCI pada
// Laporan Fee Harian / Bulanan).
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { singkatLokasi } from '@/lib/lokasi'
import { muatRincianFee, netTampil, type PenjualFee, type RincianFee } from '@/lib/laporanFee'
import { kodeUntukLokasi, petaKodeKota, feeProfil, labelTarif, labelKelompok } from '@/lib/fee'
import { formatAngka, formatTanggalPendek } from '@/lib/periode'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { kosongPenumpang, kategoriBaris } from '@/lib/ringkasanPenumpang'
import MemuatPenuh from '@/components/MemuatPenuh'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import {
  dariHitung,
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang,
  type AngkaPenumpang
} from '@/components/KolomPenumpang'

function LaporanFeeRinciContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lokasiParam = searchParams.get('lokasi') || ''
  const agenParam = searchParams.get('agen') || ''
  const tanggalParam = searchParams.get('tanggal') || ''
  const jamParam = searchParams.get('jam') || ''
  const kapalParam = searchParams.get('kapal') || ''
  const sayaParam = searchParams.get('saya') === '1'

  // Saklar pemilik (Pusat Kontrol Website): saat dimatikan, kolom FEE PLTFRM
  // disembunyikan walau yang membuka Superadmin/Admin Utama (mode presentasi).
  // Dipanggil paling atas supaya urutan hook tetap sama di semua render
  // (di bawah ada early-return loading/error).
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [penjual, setPenjual] = useState<PenjualFee | null>(null)
  const [baris, setBaris] = useState<RincianFee[]>([])
  // Komposisi penumpang keberangkatan ini (bayi gratis ikut) untuk kotak
  // TOTAL PENUMPANG di cetakan.
  const [penumpang, setPenumpang] = useState(kosongPenumpang)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const sayaSendiri = sayaParam || profile?.role === 'agen'

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) currentProfile = await getProfile()
      if (!currentProfile) { router.push('/login'); return }
      setProfile(currentProfile)
    }
    init()
  }, [router])

  useEffect(() => {
    async function fetchData() {
      if (!profile) return
      if (!tanggalParam) {
        setError('Tanggal rincian tidak ditemukan.')
        setLoading(false)
        return
      }
      setLoading(true)
      setError('')

      const petaKota = await petaKodeKota()
      const idPenjual = sayaSendiri ? String(profile.id) : agenParam
      let dataPenjual: Record<string, unknown> | null = null

      if (idPenjual) {
        const { data } = await supabase.from('profiles').select('*').eq('id', idPenjual).maybeSingle()
        dataPenjual = data
      }

      if (!dataPenjual) {
        setError('Data agen tidak ditemukan.')
        setLoading(false)
        return
      }

      const infoPenjual: PenjualFee = {
        id: String(dataPenjual.id),
        nama: String(dataPenjual.nama || '-'),
        email: String(dataPenjual.email || ''),
        nomor_hp: String(dataPenjual.nomor_hp || ''),
        lokasi: String(dataPenjual.lokasi || ''),
        fee: feeProfil(dataPenjual),
        kode: kodeUntukLokasi(String(dataPenjual.lokasi || ''), petaKota)
      }
      setPenjual(infoPenjual)

      const hasil = await muatRincianFee({
        penjual: infoPenjual,
        tanggal: tanggalParam,
        jam: jamParam,
        kapal: kapalParam
      })

      if (hasil.error) {
        setError(hasil.error)
        setBaris([])
      } else {
        setBaris(hasil.baris)
        setPenumpang(hasil.penumpang)
      }
      setLoading(false)
    }
    fetchData()
  }, [profile, sayaSendiri, agenParam, tanggalParam, jamParam, kapalParam])

  const kembali = () => {
    const dasar = sayaSendiri ? '/laporan-fee-harian?saya=1' : `/laporan-fee-harian?lokasi=${encodeURIComponent(lokasiParam)}`
    router.push(`${dasar}&tanggal=${tanggalParam}`)
  }

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!penjual) return null

  // FEE PLTFRM = pendapatan pemilik (rahasia). Laporan ini dibuka oleh agen
  // (tombol RINCI di Laporan Fee) maupun petugas/admin daerah, jadi kolomnya
  // hanya boleh tampil untuk Admin Utama / Superadmin. Agen & petugas cukup
  // melihat FEE AGEN sesuai penjualannya (permintaan pemilik, 7 Des 2026).
  // Ditambah SAKLAR PEMILIK (Pusat Kontrol Website) untuk mode presentasi.
  const tampilkanFeePlatform =
    (profile?.role === 'admin_utama' || profile?.role === 'superadmin') && saklarFeeTampil

  // Tabel ini TIDAK punya kolom FEE ONLINE, jadi saat saklar "Koneksi
  // Penjualan Online" mati potongan online juga tidak boleh mengurangi NET
  // yang tercetak (kalau tidak, NET lebih kecil dari angka yang terlihat).
  // Karena kolom online tidak pernah tampil, izinnya ikut PLTFRM.
  const tampilkanFeeOnline = tampilkanFeePlatform && saklarOnlineAktif

  // Pisahkan uang CASH (tunai) & QRIS (non-tunai) per tiket.
  // Setiap tiket hanya mengisi salah satu kolom; tiket tanpa metode bayar
  // tetap dihitung di NET SALES tapi diberi tanda "*".
  const totalTiket = baris.length
  const totalCash = baris.filter((b) => b.kelompok === 'cash').reduce((sum, b) => sum + b.harga, 0)
  const totalQris = baris.filter((b) => b.kelompok === 'qris').reduce((sum, b) => sum + b.harga, 0)
  const totalLain = baris.filter((b) => b.kelompok === 'lain').reduce((sum, b) => sum + b.harga, 0)
  const totalFee = baris.reduce((sum, b) => sum + b.fee, 0)
  // Fee platform tidak punya kolom per tiket yang berbeda-beda; nilainya sama
  // untuk semua baris (tarif penyewa), jadi dijumlah apa adanya.
  const totalFeePlatform = baris.reduce((sum, b) => sum + b.feePlatform, 0)
  // NET yang dicetak: kalau FEE PLTFRM disembunyikan (agen/petugas), potongan
  // platform TIDAK dikurangkan lagi -> 315.000 − 5.000 = 310.000.
  const totalNet = baris.reduce((sum, b) => sum + netTampil(b, tampilkanFeePlatform, tampilkanFeeOnline), 0)
  const feeMin = baris.length > 0 ? Math.min(...baris.map((b) => b.fee)) : penjual.fee
  const feeMax = baris.length > 0 ? Math.max(...baris.map((b) => b.fee)) : penjual.fee
  const adaTanpaMetode = baris.some((b) => b.kelompok === 'lain')

  // Komposisi penumpang PER TIKET (permintaan pemilik, 7 Des 2026): kolom
  // DEWASA (L | P | T) lalu ANAK (> 3Th | < 3Th | T). Satu baris = satu tiket
  // berbayar, jadi anak < 3 th selalu 0 (bayi gratis tidak punya baris uang).
  // Memakai kategoriBaris supaya aturan ANK-/L/P sama dengan laporan lain.
  const angkaBaris = (b: RincianFee): AngkaPenumpang => {
    const kategori = kategoriBaris({
      jenis_kelamin: b.jenis_kelamin,
      is_anak: b.is_anak,
      kode_tiket: b.kode_tiket
    })
    if (kategori === 'anak') {
      return { dewasaL: 0, dewasaP: 0, dewasaT: 0, anak: 1, bayi: 0 }
    }
    const jk = String(b.jenis_kelamin || '').trim().toUpperCase()
    return { dewasaL: jk === 'P' ? 0 : 1, dewasaP: jk === 'P' ? 1 : 0, dewasaT: 1, anak: 0, bayi: 0 }
  }
  // Baris TOTAL memakai penghitung resmi (termasuk bayi gratis kalau ada).
  const angkaTotal = dariHitung(penumpang)

  return (
    <div className="print-container min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          /* PORTRAIT DIPAKSA. Ukuran ditulis sebagai lebar x tinggi eksplisit
             (210mm x 297mm), bukan hanya nama "A4": Chrome memakai orientasi
             terakhir dari dialog cetak kalau ukuran halaman tidak tegas, dan di
             perangkat pemilik orientasi terakhir itu landscape — akibatnya
             simpan PDF rincian keluar landscape (keluhan pada gambar ke-3).
             Permintaan pemilik 7 Des 2026: rincian agen/petugas selalu portrait. */
          @page { size: 210mm 297mm; margin: 12mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          tr { page-break-inside: avoid; }
          /* Lembar layar memakai max-w-3xl (768px = 203mm) yang lebih lebar dari
             area cetak portrait (186mm). Tanpa ini kolom NET SALES terpotong. */
          .print-container > div { max-width: none !important; width: 100% !important; }
          table { width: 100% !important; }
        }
      `}} />

      <div className="max-w-3xl w-full mx-auto">
        <div className="flex justify-between items-start gap-2 mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">Rincian Penjualan Agen</h1>
            <p className="text-[10px] md:text-sm font-bold text-red-600 mt-0.5">
              {penjual.nama} - {singkatLokasi(penjual.lokasi) || '-'} / {penjual.kode}
            </p>
            <p className="text-[10px] md:text-xs text-gray-600 mt-0.5">
              {jamParam || '-'} &bull; {kapalParam || '-'} &bull; {formatTanggalPendek(tanggalParam)}
            </p>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition shadow-sm">🖨️ Cetak</button>
            <button onClick={kembali} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-2 py-1.5 md:px-4 md:py-2 rounded text-[10px] md:text-sm font-bold transition">Kembali</button>
          </div>
        </div>

        {/* Identitas khusus cetak (kartu layar di atas print-hidden). Satuan uang
            tidak diulang di sini karena kepala tabel di bawah sudah mencetaknya.
            Kotak TOTAL PENUMPANG ditaruh di KANAN kepala (susunan sama dengan
            Rincian Laporan Penjualan petugas / Admin Utama). */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-gray-900">Rincian Penjualan Agen</p>
              <p className="text-[11px] text-gray-700">{penjual.nama} - {singkatLokasi(penjual.lokasi) || '-'} / {penjual.kode}</p>
              <p className="text-[11px] text-gray-700">{jamParam || '-'} &bull; {kapalParam || '-'} &bull; {formatTanggalPendek(tanggalParam)}</p>
            </div>
            <RingkasanPenumpang hitung={penumpang} className="shrink-0" />
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* Keterangan dasar hitung: fee per tiket (angka pengali). */}
          <div className="bg-red-50 border-b border-red-100 px-3 py-1.5 flex flex-wrap items-center gap-x-3">
            <p className="text-[10px] md:text-xs font-bold text-red-700 tracking-wide">
              {labelTarif('FEE AGEN', feeMin, feeMax)}
            </p>
            <p className="text-[9px] md:text-[11px] text-gray-600 ml-auto">Semua angka dalam Rp (Rupiah)</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[10px] md:text-sm border-collapse">
              <thead>
                <tr className="bg-gray-100 text-gray-700 border-b border-gray-300">
                  <th rowSpan={2} className="px-2 py-1.5 text-center w-8 border-r border-gray-200">NO</th>
                  <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-200">NAMA</th>
                  <th rowSpan={2} className="px-2 py-1.5 text-center w-12 border-r border-gray-200">KRS</th>
                  <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-300">KODE TIKET</th>
                  {/* Komposisi penumpang per tiket (format terbaru pemilik):
                      DEWASA (L | P | T) lalu ANAK (> 3Th | < 3Th | T). */}
                  <KepalaGrupPenumpang kelas="px-2 py-1 text-center border-r border-b border-gray-300 whitespace-nowrap" />
                  <th colSpan={2} className="px-2 py-1 text-center border-r border-gray-300">PEMBAYARAN</th>
                  <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-200">FEE AGEN</th>
                  {tampilkanFeePlatform && (
                    <th rowSpan={2} className="px-2 py-1.5 text-center border-r border-gray-200">FEE PLTFRM</th>
                  )}
                  <th rowSpan={2} className="px-2 py-1.5 text-center">NET SALES</th>
                </tr>
                <tr className="bg-gray-50 text-gray-700 border-b-2 border-gray-300">
                  <KepalaSubPenumpang kelas="px-2 py-1 text-center border-r border-gray-200 whitespace-nowrap" />
                  <th className="px-2 py-1 text-center border-r border-gray-200">CASH</th>
                  <th className="px-2 py-1 text-center">QRIS</th>
                </tr>
              </thead>
              <tbody>
                {baris.length === 0 && (
                  <tr>
                    <td colSpan={tampilkanFeePlatform ? 15 : 14} className="px-2 py-6 text-center text-gray-500">Tidak ada penjualan pada jam ini.</td>
                  </tr>
                )}
                {baris.map((item, idx) => (
                  <tr key={item.id} className="border-t border-gray-100">
                    <td className="px-2 py-1.5 text-center text-gray-500">{idx + 1}</td>
                    <td className="px-2 py-1.5 text-left text-gray-900">{item.nama_penumpang}</td>
                    <td className="px-2 py-1.5 text-center text-gray-900">{item.kursi}</td>
                    <td className="px-2 py-1.5 text-left text-gray-600 font-mono text-[9px] md:text-xs">{item.kode_tiket}</td>
                    <SelPenumpang angka={angkaBaris(item)} kelas="px-2 py-1.5 text-center" />
                    <td className="px-2 py-1.5 text-right text-gray-900">
                      {item.kelompok === 'cash' ? formatAngka(item.harga) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-gray-900">
                      {item.kelompok === 'qris' ? formatAngka(item.harga) : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-gray-700 whitespace-nowrap">{formatAngka(item.fee)}</td>
                    {tampilkanFeePlatform && (
                      <td className="px-2 py-1.5 text-right text-gray-700 whitespace-nowrap">{formatAngka(item.feePlatform)}</td>
                    )}
                    <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">
                      {formatAngka(netTampil(item, tampilkanFeePlatform, tampilkanFeeOnline))}
                      {item.kelompok === 'lain' && <span className="text-red-600">*</span>}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-red-100 bg-red-50/50">
                  <td colSpan={2} className="px-2 py-1.5 text-left font-bold text-gray-900">Total</td>
                  <td className="px-2 py-1.5 text-center font-bold text-gray-900">{totalTiket}</td>
                  <td className="px-2 py-1.5 text-left text-[9px] md:text-xs text-gray-600">{labelKelompok('cash')} + {labelKelompok('qris')}</td>
                  <SelPenumpang angka={angkaTotal} kelas="px-2 py-1.5 text-center font-bold" />
                  <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(totalCash)}</td>
                  <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(totalQris)}</td>
                  <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(totalFee)}</td>
                  {tampilkanFeePlatform && (
                    <td className="px-2 py-1.5 text-right font-bold text-red-700 whitespace-nowrap">{formatAngka(totalFeePlatform)}</td>
                  )}
                  <td className="px-2 py-1.5 text-right font-bold text-gray-900 whitespace-nowrap">{formatAngka(totalNet)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {adaTanpaMetode && (
          <p className="mt-2 text-[10px] md:text-xs text-gray-600">
            *) Metode bayar tiket ini tidak tercatat (tidak ada baris pembayaran), jadi tidak masuk kolom CASH maupun QRIS.
            {totalLain > 0 && <> Nilai penjualan tanpa metode: <span className="font-bold">{formatAngka(totalLain)}</span>.</>}
          </p>
        )}
      </div>
    </div>
  )
}

export default function LaporanFeeRinciPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanFeeRinciContent />
    </Suspense>
  )
}
