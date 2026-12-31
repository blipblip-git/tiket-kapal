'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { hitungBiayaBaris, muatPetaPenjual, netTampil } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { petaFeePenyewa } from '@/lib/feePenyewa'
import { ambilSemua } from '@/lib/ambilSemua'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak from '@/components/JudulCetak'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { hitungPenumpang } from '@/lib/ringkasanPenumpang'
import { formatAngka } from '@/lib/periode'
import { singkatRute } from '@/lib/lokasi'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

function LaporanKeuanganContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const view = searchParams.get('view') // 'tarakan' atau 'tanjung'

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [data, setData] = useState<any[]>([])
  const [filterKanal, setFilterKanal] = useState<string>('semua')
  const [tanggal, setTanggal] = useState(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    return new Date(today.getTime() - offset).toISOString().split('T')[0]
  })

  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, FEE ONLINE
  // disembunyikan (tombol filter kanal Online hilang, filter dipaksa "semua")
  // dan potongan online ditambahkan kembali ke NET lewat netTampil supaya NET
  // tetap cocok dengan kolom yang terlihat (permintaan pemilik, 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const filterKanalTampil = filterKanal === 'online' && !saklarOnlineAktif ? 'semua' : filterKanal
  const tampilFeeOnline = saklarOnlineAktif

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
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    async function fetchData() {
      if (!view || loading || !profile) return

      const asalRute = view === 'tarakan' ? 'Tarakan' : 'Tanjung Selor'

      const kolomDasar = `
          id, nama_penumpang, kode_tiket, kanal, status_boarding, is_balita, is_anak, jenis_kelamin, petugas_jual,
          jadwal:jadwal_id (rute_asal, rute_tujuan, jam_berangkat, harga, tanggal, status_jadwal, operator_id, kapal_id, kapal:kapal_id(nama)),
          kursi:kursi_id (nomor_kursi)
        `

      const buatQuery = (kolom: string) => {
        let q = supabase
          .from('pesanan')
          .select(kolom)
          .eq('status', 'paid')
          .eq('jadwal.tanggal', tanggal)
          .eq('jadwal.rute_asal', asalRute)

        if (profile.role !== 'superadmin') {
          q = q.eq('jadwal.operator_id', profile.id) // KUNCI MULTI-TENANT
        }

        // Ambil semua baris (melewati batas 1.000 PostgREST).
        return ambilSemua<any>((dari, sampai) => q.order('id').range(dari, sampai))
      }

      // Snapshot fee ikut dibaca; kalau kolomnya belum ada (DB lama), ulangi
      // tanpa kolom fee supaya laporan tetap tampil.
      let { data: pesananData, error: errP } = await buatQuery(
        kolomDasar.replace('is_balita,', 'is_balita, fee_agen, fee_platform,')
      )

      if (errP && /fee_agen|fee_platform|column|schema cache|does not exist/i.test(errP.message || '')) {
        const ulang = await buatQuery(kolomDasar)
        pesananData = ulang.data
        errP = ulang.error
      }

      if (errP) {
        setError('Gagal memuat: ' + errP.message)
        return
      }

      if (pesananData) {
        const dataAman = pesananData.filter((item: any) => item.jadwal !== null)

        // Fee per tiket: fee agen (kanal agen) + fee platform offline penyewa.
        const petaPenjual = await muatPetaPenjual()
        const daftarFee = await petaFeePenyewa()
        const feePenyewa = new Map(daftarFee.map((p) => [p.id, p]))

        const dataBiaya = dataAman.map((item: any) => {
          const harga = Number(item.jadwal?.harga || 0)
          const pemilik = String(item.jadwal?.operator_id || profile.id)
          const biaya = hitungBiayaBaris(
            {
              kanal: item.kanal,
              harga,
              jam: item.jadwal?.jam_berangkat,
              petugas_jual: item.petugas_jual,
              fee_agen: item.fee_agen,
              fee_platform: item.fee_platform,
              is_balita: item.is_balita,
            },
            {
              namaPenjual: petaPenjual.namaPenjual,
              feeAgenBawaan: petaPenjual.feeAgenBawaan,
              feeOffline: feePenyewa.get(pemilik)?.offline || 0,
              feeOnline: feePenyewa.get(pemilik)?.online || 0,
              harga,
            }
          )
          return { ...item, _biaya: biaya }
        })

        setData(dataBiaya)
      }
    }

    fetchData()
  }, [view, tanggal, loading, profile])

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600">{error}</p>
  if (!profile) return null

  if (!view) {
    return (
      <div className="min-h-screen bg-gray-100 p-6">
        <div className="max-w-4xl mx-auto">
          <div className="flex justify-between items-center mb-8">
            <h1 className="text-2xl font-bold text-gray-900">Laporan Keuangan</h1>
            <button onClick={() => router.push('/dashboard')} className="text-sm text-blue-600 hover:underline">
              &larr; Kembali ke Dashboard
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <button 
              onClick={() => router.push('/laporan-keuangan?view=tarakan')}
              className="bg-white p-8 rounded-xl shadow-md hover:shadow-lg transition border border-gray-200 text-center"
            >
              <div className="text-5xl mb-4">⛴️</div>
              <h2 className="text-2xl font-bold text-gray-900">Tarakan</h2>

            </button>

            <button 
              onClick={() => router.push('/laporan-keuangan?view=tanjung')}
              className="bg-white p-8 rounded-xl shadow-md hover:shadow-lg transition border border-gray-200 text-center"
            >
              <div className="text-5xl mb-4">⛴️</div>
              <h2 className="text-2xl font-bold text-gray-900">Tanjung Selor</h2>

            </button>
          </div>
        </div>
      </div>
    )
  }

  const asalRute = view === 'tarakan' ? 'Tarakan' : 'Tanjung Selor'
  const grouped: { [key: string]: any } = {}

  data.forEach((item: any) => {
    if (filterKanalTampil !== 'semua' && item.kanal !== filterKanalTampil) return
    if (!item.jadwal || !item.jadwal.jam_berangkat) return
    // Balita gratis: tidak dihitung sebagai penumpang berbayar / pendapatan
    if (item.is_balita) return

    const jam = item.jadwal.jam_berangkat.substring(0, 5)
    // KUNCI BARIS = jam + kapal + rute. Dulu hanya jam, sehingga dua kapal /
    // rute berbeda di jam yang sama tergabung jadi satu baris.
    const kunci = `${jam}|${item.jadwal.kapal_id || '-'}|${item.jadwal.rute_asal || '-'}|${item.jadwal.rute_tujuan || '-'}`
    if (!grouped[kunci]) {
      grouped[kunci] = {
        kunci,
        jam,
        nama_kapal: item.jadwal.kapal?.nama || '-',
        rute: singkatRute(item.jadwal.rute_asal, item.jadwal.rute_tujuan),
        total_penumpang: 0,
        total_pendapatan: 0,
        total_fee_agen: 0,
        total_fee_platform: 0,
        total_fee_online: 0,
        total_net: 0,
        status_jadwal: item.jadwal.status_jadwal,
        rincian: []
      }
    }
    const harga = item.jadwal.harga || 0
    const biaya = item._biaya || { feeAgen: 0, feePlatform: 0, feeOnline: 0, net: harga }
    grouped[kunci].total_penumpang += 1
    grouped[kunci].total_pendapatan += harga
    grouped[kunci].total_fee_agen += biaya.feeAgen
    grouped[kunci].total_fee_platform += biaya.feePlatform
    grouped[kunci].total_fee_online += biaya.feeOnline
    grouped[kunci].total_net += biaya.net
    grouped[kunci].rincian.push(item)
  })

  const tableData = Object.values(grouped).sort((a: any, b: any) =>
    a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal) || a.rute.localeCompare(b.rute)
  )
  const rincianAktif = expandedKunci ? tableData.find((r: any) => r.kunci === expandedKunci) : null

  // Komposisi penumpang (DEWASA L/P, ANAK, BAYI) untuk tanggal + filter aktif.
  const hitungTotal = hitungPenumpang(
    data.filter((item: any) => filterKanalTampil === 'semua' || item.kanal === filterKanalTampil)
  )

  // Total fee & net (hanya tiket dewasa yang masuk grouping).
  const grandFee = tableData.reduce(
    (acc: any, row: any) => ({
      penumpang: acc.penumpang + row.total_penumpang,
      pendapatan: acc.pendapatan + row.total_pendapatan,
      agen: acc.agen + row.total_fee_agen,
      platform: acc.platform + row.total_fee_platform,
      online: acc.online + row.total_fee_online,
      net: acc.net + row.total_net,
    }),
    { penumpang: 0, pendapatan: 0, agen: 0, platform: 0, online: 0, net: 0 }
  )

  // NET yang ditampilkan: potongan online ditambahkan kembali saat kolom
  // FEE ONLINE disembunyikan (saklar mati) — lihat netTampil di lib/laporanFee.
  const netTampilBaris = (row: any) =>
    netTampil({ net: row.total_net, feePlatform: row.total_fee_platform, feeOnline: row.total_fee_online }, true, tampilFeeOnline)
  const netTampilGrand = netTampil(
    { net: grandFee.net, feePlatform: grandFee.platform, feeOnline: grandFee.online },
    true,
    tampilFeeOnline
  )

  const now = new Date()
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const boardingData = data.filter((item: any) => 
    item.status_boarding === 'sudah' && 
    item.jadwal.status_jadwal !== 'berangkat' && 
    item.jadwal.jam_berangkat.substring(0,5) >= jamSekarang &&
    (filterKanalTampil === 'semua' || item.kanal === filterKanalTampil)
  )

  const getWarnaKanal = (kanal: string) => {
    if (kanal === 'online') return 'bg-green-100 text-green-800 border-green-300'
    if (kanal === 'petugas' || kanal === 'loket') return 'bg-blue-100 text-blue-800 border-blue-300'
    if (kanal === 'mobile') return 'bg-yellow-100 text-yellow-800 border-yellow-300'
    if (kanal === 'keberangkatan') return 'bg-orange-100 text-orange-800 border-orange-300'
    if (kanal === 'agen') return 'bg-purple-100 text-purple-800 border-purple-300'
    return 'bg-gray-100 text-gray-800 border-gray-300'
  }

  return (
    <div className="min-h-screen bg-gray-100 p-6 print:p-0 print:bg-white">
      {/* Aturan cetak. Halaman ini sebelumnya TIDAK punya aturan print sama
          sekali, jadi hasil cetak/PDF-nya berantakan: tombol filter, kolom
          aksi (kini sudah dihapus — baris & angka NET bisa diklik), dan tombol
          "Rincian/Tutup" ikut tercetak, sementara baris TOTAL berlatar gelap
          tercetak kosong (teks putih di kertas putih). Sekarang: tombol
          disembunyikan, tabel diberi garis, dan semua angka tetap hitam. */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body { background: white !important; }
          .print-hidden { display: none !important; }
          .print-baris { page-break-inside: avoid; }
          .tabel-cetak { width: 100% !important; font-size: 9px !important; }
          .tabel-cetak th, .tabel-cetak td {
            border: 1px solid #9ca3af !important;
            padding: 2px 4px !important;
          }
          .tabel-cetak thead th {
            background: #e5e7eb !important;
            color: #111 !important;
            font-size: 8px !important;
          }
          .tabel-cetak tfoot td {
            background: #f3f4f6 !important;
            color: #111 !important;
            font-weight: bold !important;
          }
        }
      `}} />

      <div className="max-w-5xl mx-auto">

        {/* Kepala cetak (hanya tampil di kertas/PDF). */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <JudulCetak align="left">
            <p className="text-sm font-bold text-gray-900">Laporan Harian {asalRute}</p>
            <p className="text-[11px] text-gray-700">
              Tanggal {tanggal.split('-').reverse().join('/')} &bull; Rute {asalRute} -{' '}
              {asalRute === 'Tarakan' ? 'Tanjung Selor' : 'Tarakan'}
              {filterKanalTampil !== 'semua' ? ` • Kanal ${filterKanalTampil}` : ''}
            </p>
            <p className="text-[11px] text-gray-700">
              Dicetak oleh {profile.nama}{profile.nama_perusahaan ? ` — ${profile.nama_perusahaan}` : ''}
            </p>
          </JudulCetak>
        </div>

        <div className="flex justify-between items-center mb-6 bg-white p-4 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Laporan Harian {asalRute}</h1>
          </div>
          <button onClick={() => router.push('/laporan-keuangan')} className="text-sm text-blue-600 hover:underline">
            &larr; Kembali
          </button>
        </div>

        <div className="bg-white p-4 rounded shadow mb-6 flex flex-col md:flex-row gap-4 items-center justify-between print-hidden">
          <div className="flex items-center gap-2">
            <label htmlFor="tanggal" className="text-sm font-medium text-gray-700">Tanggal:</label>
            <input id="tanggal" 
              type="date" 
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="border rounded px-3 py-1 text-gray-900"
            />
          </div>

          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setFilterKanal('semua')} className={`px-3 py-1 rounded text-xs font-bold border ${filterKanalTampil === 'semua' ? 'bg-gray-800 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>Semua</button>
            {saklarOnlineAktif && (
              <button onClick={() => setFilterKanal('online')} className={`px-3 py-1 rounded text-xs font-bold border ${filterKanalTampil === 'online' ? 'bg-green-600 text-white' : 'bg-white text-green-700 hover:bg-green-50'}`}>Online</button>
            )}
            <button onClick={() => setFilterKanal('loket')} className={`px-3 py-1 rounded text-xs font-bold border ${filterKanalTampil === 'loket' ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-50'}`}>Loket</button>
            <button onClick={() => setFilterKanal('mobile')} className={`px-3 py-1 rounded text-xs font-bold border ${filterKanalTampil === 'mobile' ? 'bg-yellow-500 text-white' : 'bg-white text-yellow-700 hover:bg-yellow-50'}`}>Mobile</button>
            <button onClick={() => setFilterKanal('keberangkatan')} className={`px-3 py-1 rounded text-xs font-bold border ${filterKanalTampil === 'keberangkatan' ? 'bg-orange-500 text-white' : 'bg-white text-orange-700 hover:bg-orange-50'}`}>Keberangkatan</button>
          </div>
        </div>

        <div className="bg-white rounded shadow mb-8 overflow-hidden">
          <div className="bg-blue-600 text-white px-4 py-3">
            <h2 className="font-bold">Penumpang Siap Berangkat (Sudah Boarding)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 tabel-cetak">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">No</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Nama</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kursi</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kanal</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Jam</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kapal</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {boardingData.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-sm text-gray-500">Belum ada penumpang yang boarding.</td>
                  </tr>
                ) : (
                  boardingData.map((p: any, idx: number) => (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm text-gray-500">{idx + 1}</td>
                      <td className="px-4 py-3 text-sm font-bold text-gray-900">{p.nama_penumpang}</td>
                      <td className="px-4 py-3 text-sm font-bold text-blue-600">{p.kursi?.nomor_kursi}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-1 rounded border text-xs font-bold uppercase ${getWarnaKanal(p.kanal)}`}>
                          {p.kanal}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">{p.jadwal.jam_berangkat.substring(0,5)}</td>
                      <td className="px-4 py-3 text-sm text-gray-700">{p.jadwal.kapal?.nama || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded shadow overflow-hidden">
          <div className="bg-gray-800 text-white px-4 py-3 flex items-center justify-between gap-2">
            <h2 className="font-bold">Rekap Penjualan Per Jam</h2>
            {/* Catatan satuan ganda: kepala cetak sudah memuatnya (SatuanRupiah). */}
            <span className="text-[9px] md:text-[11px] text-gray-200 print-hidden">Semua angka dalam Rp (Rupiah)</span>
          </div>
          <div className="px-4 py-3 border-b bg-gray-50">
            <RingkasanPenumpang hitung={hitungTotal} className="max-w-[340px]" />
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 tabel-cetak">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Jam</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Nama Kapal</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Rute</th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase">Jml Penumpang</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Total Penjualan</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Fee Agen</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Fee Platform</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Net</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {tableData.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-sm text-gray-500">Tidak ada data penjualan pada tanggal dan filter ini.</td>
                  </tr>
                ) : (
                  tableData.map((row: any) => {
                    const bukaRinci = () => setExpandedKunci(expandedKunci === row.kunci ? null : row.kunci)
                    return (
                    <tr key={row.kunci} className={KELAS_BARIS_KLIK} onClick={bukaRinci}>
                      <td className="px-4 py-3 text-sm font-bold text-gray-900">{row.jam}</td>
                      <td className="px-4 py-3 text-sm font-medium text-gray-900">{row.nama_kapal}</td>
                      <td className="px-4 py-3 text-sm text-gray-600">{row.rute}</td>
                      <td className="px-4 py-3 text-sm font-bold text-blue-600 text-center">{row.total_penumpang}</td>
                      <td className="px-4 py-3 text-sm font-bold text-gray-900 text-right">{formatAngka(row.total_pendapatan)}</td>
                      <td className="px-4 py-3 text-sm text-gray-700 text-right">{formatAngka(row.total_fee_agen)}</td>
                      <td className="px-4 py-3 text-sm text-gray-700 text-right">{formatAngka(row.total_fee_platform)}</td>
                      <td className="px-4 py-3 text-sm font-bold text-green-700 text-right">
                        <TotalKlik onClick={bukaRinci} judul={`Rincian jam ${row.jam} - ${row.nama_kapal}`}>
                          {formatAngka(netTampilBaris(row))}
                        </TotalKlik>
                      </td>
                    </tr>
                    )
                  })
                )}
              </tbody>
              {tableData.length > 0 && (
                <tfoot className="bg-gray-800 text-white">
                  <tr>
                    <td className="px-4 py-3 text-sm font-bold" colSpan={3}>TOTAL</td>
                    <td className="px-4 py-3 text-sm font-bold text-center">{grandFee.penumpang}</td>
                    <td className="px-4 py-3 text-sm font-bold text-right">{formatAngka(grandFee.pendapatan)}</td>
                    <td className="px-4 py-3 text-sm text-right">{formatAngka(grandFee.agen)}</td>
                    <td className="px-4 py-3 text-sm text-right">{formatAngka(grandFee.platform)}</td>
                    <td className="px-4 py-3 text-sm font-bold text-green-300 text-right">{formatAngka(netTampilGrand)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {expandedKunci && rincianAktif && (
          <div className="mt-6 bg-white rounded shadow border-2 border-blue-400 overflow-hidden">
            <div className="bg-blue-600 text-white px-4 py-3 flex justify-between items-center">
              <h3 className="font-bold">Rincian Jam {rincianAktif.jam} &middot; {rincianAktif.nama_kapal} &middot; {rincianAktif.rute}</h3>
              <button onClick={() => setExpandedKunci(null)} className="text-sm bg-white text-blue-700 px-3 py-1 rounded hover:bg-gray-100 font-medium print-hidden">Tutup</button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 tabel-cetak">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">No</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Nama</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kursi</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kanal</th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Harga</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {rincianAktif.rincian.map((p: any, idx: number) => (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm text-gray-500">{idx + 1}</td>
                      <td className="px-4 py-3 text-sm font-bold text-gray-900">{p.nama_penumpang}</td>
                      <td className="px-4 py-3 text-sm font-bold text-blue-600">{p.kursi?.nomor_kursi}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-1 rounded border text-xs font-bold uppercase ${getWarnaKanal(p.kanal)}`}>
                          {p.kanal}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-gray-900 text-right">{formatAngka(p.jadwal.harga)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

      </div>
    </div>
  )
}

export default function LaporanKeuanganPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanKeuanganContent />
    </Suspense>
  )
}