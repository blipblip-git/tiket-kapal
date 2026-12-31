'use client'

// app/laporan-fee-harian/page.tsx
// Laporan Fee Harian & Bulanan (SATU halaman, toggle di atas):
// fee agen per tiket + FEE PLTFRM untuk satu daerah (semua agen tampil), atau
// khusus agen yang sedang login (?saya=1).
//
// Bentuk tabel (mengikuti permintaan pemilik):
//   - HARIAN  : per agen → per jam & kapal, angka NET SALES diklik ke rincian per tiket.
//   - BULANAN : per TANGGAL (tanpa kolom KAPAL); jam/kapal pada tanggal yang sama
//               dijumlah. NET SALES diklik -> Laporan Fee Harian agen itu tanggal
//               tersebut. (Tombol RINCI dihapus, lihat components/TotalKlik.tsx.)
// Rekap ringkas per agen di atas tabel DIHAPUS: isinya sudah ada di tabel
// per tanggal / per jam, jadi dulu tampil dobel.
//
// Aturan uang (sama untuk REAL & DEMO):
//   NET = PENJUALAN − FEE AGEN − FEE PLTFRM (− FEE ONLINE)
// Penjualan selalu harga jadwal (harga pemilik), bukan total bayar pembeli.
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import {
  gabungKelompok,
  kelompokUangKosong,
  muatLaporanFee,
  type BarisFee,
  type HasilLaporanFee
} from '@/lib/laporanFee'
import { kodeDaerah } from '@/lib/fee'
import { singkatLokasi } from '@/lib/lokasi'
import { NAMA_BULAN, bulanSekarang, formatTanggalPendek, labelBulan, parseBulan } from '@/lib/periode'
import { kosongPenumpang, tambahPenumpang } from '@/lib/ringkasanPenumpang'
import MemuatPenuh from '@/components/MemuatPenuh'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import TabelDetailFee from '@/components/fee/TabelDetailFee'
import TabelPerTanggalFee, { type BarisPerTanggalFee } from '@/components/fee/TabelPerTanggalFee'

function tanggalHariIni(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * Rekap per TANGGAL dari daftar baris fee.
 *
 * Baris dari muatLaporanFee bisa berupa per jam/kapal (mode harian) atau sudah
 * per tanggal; di sini semuanya DIJUMLAH per tanggal supaya tabel bulanan
 * benar-benar satu baris = satu tanggal (tidak ada tanggal yang muncul
 * berkali-kali, dan angka per tanggal = total seluruh jam/kapal hari itu).
 */
function rekapPerTanggal(daftar: BarisFee[], agenPerBaris = 0): BarisPerTanggalFee[] {
  const peta = new Map<string, BarisPerTanggalFee>()
  daftar.forEach((x) => {
    let baris = peta.get(x.tanggal)
    if (!baris) {
      baris = {
        tanggal: x.tanggal,
        agen: agenPerBaris,
        tiket: 0,
        cash: kelompokUangKosong(),
        qris: kelompokUangKosong(),
        fee: 0,
        feePlatform: 0,
        feeOnline: 0,
        net: 0,
        penumpang: kosongPenumpang()
      }
      peta.set(x.tanggal, baris)
    }
    baris.tiket += x.tiket
    baris.penumpang = tambahPenumpang(baris.penumpang, x.penumpang)
    gabungKelompok(baris.cash, x.cash)
    gabungKelompok(baris.qris, x.qris)
    baris.fee += x.total
    baris.feePlatform += x.feePlatform
    // Fee online ikut dijumlah supaya tabel bisa mengembalikannya ke NET saat
    // saklar "Koneksi Penjualan Online" mati (permintaan pemilik, 29 Des 2026).
    baris.feeOnline = (baris.feeOnline || 0) + x.feeOnline
    baris.net += x.net
  })
  return Array.from(peta.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
}

function LaporanFeeContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lokasiParam = searchParams.get('lokasi') || ''
  const tanggalParam = searchParams.get('tanggal') || ''
  const bulanParam = searchParams.get('bulan') || ''
  const modeParam = searchParams.get('mode') === 'bulanan' ? 'bulanan' : 'harian'
  const sayaParam = searchParams.get('saya') === '1'

  // Saklar pemilik (Pusat Kontrol Website): saat dimatikan, kolom FEE PLTFRM
  // disembunyikan walau yang membuka Superadmin/Admin Utama (mode presentasi).
  // Dipanggil paling atas supaya urutan hook tetap sama di semua render
  // (di bawah ada early-return loading/error).
  const { feeTampil: saklarFeeTampil } = useSaklarPlatform()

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
    : lokasiParam
      ? `/laporan-penjualan-admin?menu=fee:agen:${encodeURIComponent(lokasiParam)}`
      : '/laporan-penjualan-admin?menu=fee:agen'

  if (loading && !hasil) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  // FEE PLTFRM = pendapatan pemilik (rahasia). Hanya Admin Utama/Superadmin
  // yang boleh melihatnya; laporan agen (termasuk saat admin membuka ?saya=1)
  // cukup menampilkan FEE AGEN sesuai penjualannya. Ditambah SAKLAR PEMILIK
  // (Pusat Kontrol Website) untuk mode presentasi.
  const tampilkanFeePlatform =
    (profile.role === 'admin_utama' || profile.role === 'superadmin') && saklarFeeTampil

  const judulDaerah = sayaSendiri
    ? `${profile.nama || '-'} - ${singkatLokasi(profile.lokasi) || '-'} / ${kodeDaerah(String(profile.lokasi || ''))}`
    : lokasiParam
      ? `${singkatLokasi(lokasiParam)} / ${kodeDaerah(lokasiParam)}`
      : 'Semua Daerah'
  const judulPeriode = mode === 'harian' ? formatTanggalPendek(tanggalAktif) : labelBulan(bulanAktif)

  const daftarBlok = hasil?.blok || []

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
        {/* Identitas laporan khusus cetak (header layar disembunyikan saat print).
            Satuan uang TIDAK ditulis di sini: kepala tabel di bawah sudah
            mencetaknya, jadi kalau diulang hasil PDF-nya dobel.
            Kotak TOTAL PENUMPANG ditaruh di KANAN kepala (sama seperti laporan
            Admin Utama) supaya langsung terlihat sebelum tabel (permintaan
            pemilik, 7 Des 2026). */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-gray-900">
                Laporan Fee {mode === 'harian' ? 'Harian' : 'Bulanan'} — {judulDaerah}
              </p>
              <p className="text-[11px] text-gray-700">{judulPeriode}</p>
            </div>
            <RingkasanPenumpang
              hitung={hasil?.penumpang || kosongPenumpang()}
              className="shrink-0"
            />
          </div>
        </div>
        <div className="flex justify-between items-start gap-2 mb-3 bg-white p-3 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-sm md:text-xl font-bold text-gray-900 leading-tight">
              Laporan Fee {mode === 'harian' ? 'Harian' : 'Bulanan'}
            </h1>
            <p className="text-[10px] md:text-sm font-bold text-red-600 mt-0.5">{judulDaerah} &bull; {judulPeriode}</p>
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
            {/* Satuan uang cukup sekali di kepala tabel di bawah. */}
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
            <input name="tanggal-aktif"
              aria-label="Pilih tanggal"
              type="date"
              value={tanggalAktif}
              onChange={(e) => gantiTanggal(e.target.value)}
              className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
            />
          ) : (
            <>
              <select name="bulan-aktif"
                aria-label="Pilih bulan"
                value={nomorBulanAktif}
                onChange={(e) => gantiBulan(Number(e.target.value), tahunAktif)}
                className="border rounded px-2 py-1 text-[10px] md:text-sm text-gray-900 bg-white"
              >
                {NAMA_BULAN.map((nama, idx) => (
                  <option key={nama} value={idx + 1}>{nama}</option>
                ))}
              </select>
              <select name="tahun-aktif"
                aria-label="Pilih tahun"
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
        </div>

        {(hasil?.blok.length || 0) === 0 && (
          <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-600">
              Belum ada penjualan agen pada {mode === 'harian' ? 'tanggal' : 'bulan'} ini.
            </p>
          </div>
        )}

        {/* HARIAN: rincian per jam & kapal untuk setiap agen. */}
        {daftarBlok.length > 0 &&
          mode === 'harian' &&
          daftarBlok.map((blok) => (
            <TabelDetailFee
              key={blok.penjual.id}
              blok={blok}
              mode="harian"
              tampilkanFeePlatform={tampilkanFeePlatform}
              onRinci={(baris) =>
                router.push(
                  `/laporan-fee-rinci?${sayaSendiri ? 'saya=1&' : `lokasi=${encodeURIComponent(lokasiParam)}&`}` +
                    `agen=${encodeURIComponent(blok.penjual.id)}&tanggal=${tanggalAktif}` +
                    `&jam=${encodeURIComponent(baris.jam)}&kapal=${encodeURIComponent(baris.kapal)}`
                )
              }
            />
          ))}

        {/* BULANAN: satu baris = satu TANGGAL untuk tiap agen (jam/kapal pada
            tanggal yang sama dijumlah). Angka NET SALES membuka Laporan Fee
            Harian agen itu pada tanggal tersebut. Rekap lintas daerah per
            tanggal ada di Rekap Fee Semua Daerah (mode Bulanan). */}
        {daftarBlok.length > 0 &&
          mode === 'bulanan' &&
          daftarBlok.map((blok) => (
            <TabelPerTanggalFee
              key={blok.penjual.id}
              judul={`Agen : ${blok.penjual.nama} - ${singkatLokasi(blok.penjual.lokasi) || '-'} / ${blok.penjual.kode}`}
              info={`${blok.tiket} tiket`}
              baris={rekapPerTanggal(blok.baris, 1)}
              total={{
                tanggal: '',
                agen: 1,
                tiket: blok.tiket,
                cash: blok.cash,
                qris: blok.qris,
                fee: blok.total,
                feePlatform: blok.feePlatform,
                feeOnline: blok.feeOnline,
                net: blok.net,
                penumpang: blok.penumpang
              }}
              feeMin={blok.feeMin}
              feeMax={blok.feeMax}
              feePlatformMin={hasil?.feePlatform.min || 0}
              feePlatformMax={hasil?.feePlatform.max || 0}
              tampilkanFeePlatform={tampilkanFeePlatform}
              labelTotal="SUBTOTAL AGEN"
              onRinci={(tanggal) =>
                router.push(
                  `/laporan-fee-harian?${
                    sayaSendiri ? 'saya=1&' : `lokasi=${encodeURIComponent(blok.penjual.lokasi || lokasiParam)}&`
                  }tanggal=${tanggal}`
                )
              }
            />
          ))}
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

