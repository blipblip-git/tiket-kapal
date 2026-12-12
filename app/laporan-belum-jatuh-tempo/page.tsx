'use client'

// app/laporan-belum-jatuh-tempo/page.tsx
// ==================== RINCIAN TIKET BELUM JATUH TEMPO (KAS DITERIMA DI MUKA) ====================
//
// Halaman ini menjawab pertanyaan pemilik: "uang yang sudah masuk tetapi
// keberangkatannya belum terjadi, ada di mana?" — tiket `paid` dengan
// `jadwal.tanggal` > hari ini, dikelompokkan per tanggal keberangkatan.
//
// Aturan angka sama dengan lib/laporanKas.ts (satu sumber):
// - Nilai tiket = `jadwal.harga` milik pemilik; balita 0.
// - Biaya layanan (markup pembeli) dipisah; total diterima = `total_bayar`
//   bila sudah terisi, kalau tidak harga + biaya layanan.
// - Rekap fee & bagi hasil TIDAK memakai halaman ini (tetap basis keberangkatan).
//
// Rencana & alasan: docs/RENCANA-LAPORAN-KAS.md (P1/B1).

import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { formatAngka } from '@/lib/periode'
import { tanggalWITA } from '@/lib/hariIni'
import {
  geserTanggal,
  muatSaldoBelumJatuhTempo,
  type BarisKas,
  type SaldoBelumJatuhTempo
} from '@/lib/laporanKas'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'

const JENDELA_HARI = 30

function LaporanBelumJatuhTempoContent() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saldo, setSaldo] = useState<SaldoBelumJatuhTempo | null>(null)
  const [hariIni, setHariIni] = useState('')

  useEffect(() => {
    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) {
        router.push('/login')
        return
      }
      if (p.role !== 'admin_utama' && p.role !== 'superadmin') {
        setError('Anda tidak punya akses')
        setLoading(false)
        return
      }
      setProfile(p)
      setHariIni(tanggalWITA())
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    async function fetchData() {
      if (!profile || !hariIni) return
      setLoading(true)
      setError('')
      const hasil = await muatSaldoBelumJatuhTempo({ profile, hariIni, hari: JENDELA_HARI })
      if (hasil.error) {
        setError('Gagal memuat: ' + hasil.error)
        setSaldo(null)
        setLoading(false)
        return
      }
      setSaldo(hasil.data)
      setLoading(false)
    }
    fetchData()
  }, [profile, hariIni])

  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (loading) return <MemuatPenuh />
  if (!profile) return null

  const batasAkhir = hariIni ? geserTanggal(hariIni, JENDELA_HARI) : ''
  // Bucket sama dengan helper: tanggal berangkat > batasAkhir digabung ke '+'.
  const bucketDari = (b: BarisKas) => (b.tanggal_berangkat > batasAkhir ? '+' : b.tanggal_berangkat)

  const kelompok = (saldo?.perTanggal || []).map((g) => ({
    ...g,
    baris: (saldo?.baris || []).filter((b) => bucketDari(b) === g.tanggal)
  }))

  return (
    <div className="min-h-screen bg-gray-100 p-3 md:p-6 print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 landscape; margin: 10mm; }
        @media print {
          .print-hidden { display: none !important; }
          body { background: white; margin: 0; }
          table { font-size: 9px !important; }
          th, td { padding: 2px 4px !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="max-w-6xl mx-auto">
        <div className="flex justify-between items-start gap-3 mb-4 bg-white p-3 md:p-4 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-lg md:text-2xl font-bold text-gray-900">Tiket Belum Jatuh Tempo</h1>
            <p className="text-xs md:text-sm text-gray-600">
              Sudah dibayar, keberangkatannya setelah {hariIni} (jendela {JENDELA_HARI} hari)
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => window.print()}
              className="text-xs md:text-sm bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-md font-medium"
            >
              Cetak
            </button>
            <button
              onClick={() => router.push('/laporan-penjualan-admin?menu=kas')}
              className="text-xs md:text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded-md font-medium"
            >
              &larr; Kembali
            </button>
          </div>
        </div>

        <div className="bg-white rounded shadow border border-gray-200 p-3 md:p-4">
          <JudulCetak>RINCIAN TIKET BELUM JATUH TEMPO</JudulCetak>
          <p className="text-[10px] md:text-xs text-gray-700 text-center mt-1 print-info">
            Per hari ini {hariIni} &middot; hanya tiket berstatus PAID
          </p>

          {kelompok.length === 0 && (
            <p className="text-center text-sm text-gray-600 py-8">
              Tidak ada tiket yang sudah dibayar untuk keberangkatan setelah hari ini.
            </p>
          )}

          {kelompok.length > 0 && <SatuanRupiah />}

          {kelompok.map((g) => (
            <div key={g.tanggal} className="mb-4">
              <div className="flex justify-between items-baseline bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-1">
                <p className="text-xs md:text-sm font-bold text-gray-900">
                  Berangkat: {g.tanggal === '+' ? g.label : g.tanggal}
                </p>
                <p className="text-[10px] md:text-xs text-gray-700">
                  {g.jumlahTiket} tiket &middot; Rp {formatAngka(g.totalDiterima)}
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[10px] md:text-xs">
                  <thead>
                    <tr className="bg-gray-100">
                      <th className="border p-1 text-left">Tgl Beli</th>
                      <th className="border p-1 text-left">Jam Bayar</th>
                      <th className="border p-1 text-left">Berangkat</th>
                      <th className="border p-1 text-left">Jam</th>
                      <th className="border p-1 text-left">Kapal</th>
                      <th className="border p-1 text-left">Rute</th>
                      <th className="border p-1 text-left">Kanal / Petugas</th>
                      <th className="border p-1 text-left">Penumpang</th>
                      <th className="border p-1 text-right">Nilai Tiket</th>
                      <th className="border p-1 text-right">Biaya Layanan</th>
                      <th className="border p-1 text-right">Total Diterima</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.baris.map((b) => (
                      <tr key={b.id} className="even:bg-gray-50">
                        <td className="border p-1 whitespace-nowrap">{b.tanggal_beli || '-'}</td>
                        <td className="border p-1 whitespace-nowrap">{b.jam_bayar || '-'}</td>
                        <td className="border p-1 whitespace-nowrap">{b.tanggal_berangkat || '-'}</td>
                        <td className="border p-1 whitespace-nowrap">{b.jam_berangkat || '-'}</td>
                        <td className="border p-1">{b.nama_kapal}</td>
                        <td className="border p-1 whitespace-nowrap">{b.rute}</td>
                        <td className="border p-1">
                          {b.kanal}
                          {b.nama_penjual ? ` / ${b.nama_penjual}` : ''}
                        </td>
                        <td className="border p-1">
                          {b.nama_penumpang || '-'}
                          <span className="text-gray-500">
                            {b.is_balita ? ' (bayi)' : b.is_anak ? ' (anak)' : ''}
                          </span>
                        </td>
                        <td className="border p-1 text-right whitespace-nowrap">{formatAngka(b.nilai_tiket)}</td>
                        <td className="border p-1 text-right whitespace-nowrap">{formatAngka(b.biaya_layanan)}</td>
                        <td className="border p-1 text-right whitespace-nowrap font-semibold">
                          {formatAngka(b.total_diterima)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-amber-50 font-bold">
                      <td className="border p-1" colSpan={7}>
                        Subtotal berangkat {g.tanggal === '+' ? g.label : g.tanggal}
                      </td>
                      <td className="border p-1">{g.jumlahTiket} tiket</td>
                      <td className="border p-1 text-right">
                        {formatAngka(g.baris.reduce((s, b) => s + b.nilai_tiket, 0))}
                      </td>
                      <td className="border p-1 text-right">
                        {formatAngka(g.baris.reduce((s, b) => s + b.biaya_layanan, 0))}
                      </td>
                      <td className="border p-1 text-right">{formatAngka(g.totalDiterima)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {saldo && saldo.baris.length > 0 && (
            <div className="flex flex-wrap justify-between items-center gap-1 bg-blue-50 border border-blue-200 rounded px-3 py-2 mt-2">
              <p className="text-xs md:text-sm font-bold text-gray-900">GRAND TOTAL</p>
              <p className="text-[10px] md:text-xs font-bold text-gray-900">
                {saldo.jumlahTiket} tiket &middot; nilai tiket Rp {formatAngka(saldo.nilaiTiket)} &middot;
                biaya layanan Rp {formatAngka(saldo.biayaLayanan)} &middot; diterima Rp{' '}
                {formatAngka(saldo.totalDiterima)}
              </p>
            </div>
          )}

          <p className="text-[10px] text-gray-600 mt-3 leading-snug">
            Catatan: uang ini SUDAH diterima pada tanggal beli, tetapi pendapatannya diakui pada
            tanggal keberangkatan (basis semua laporan &amp; rekap fee). Rekap fee &amp; bagi hasil
            tidak memakai halaman ini.
          </p>
        </div>
      </div>
    </div>
  )
}

export default function LaporanBelumJatuhTempoPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanBelumJatuhTempoContent />
    </Suspense>
  )
}

