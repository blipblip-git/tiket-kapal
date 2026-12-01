'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getOperatorSession, getProfile, formatDaftarAbk, type Profile } from '@/lib/supabase'
import { idOperator, cocokOperator } from '@/lib/tenant'
import MemuatPenuh from '@/components/MemuatPenuh'
import { formatNomorHalaman } from '@/lib/laporanCetak'

type RincianPenumpang = {
  id: string
  nama: string
  kursi: string
  kanal: string
  kode_tiket: string
  harga: number
  status_boarding: string
  waktu_boarding: string | null
  nama_kapal: string
  nama_kapten: string
  rute: string
  is_balita: boolean
  grup_transaksi_id: string | null
}

type LaporanPerJam = {
  jam: string
  total_terjual: number
  total_pendapatan: number
  rincian: RincianPenumpang[]
  nama_kapal: string
  nama_kapten: string
  nama_abk: string[]
  rute: string
  status_jadwal: string
}

function PusatLaporanContent() {
  const router = useRouter()
  
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  
  const [mode, setMode] = useState<'menu' | 'manifest'>('menu')

  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])
  const [tanggal, setTanggal] = useState('')
  const [expandedJam, setExpandedJam] = useState<string | null>(null)

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) {
        const adminProfile = await getProfile()
        if (adminProfile && adminProfile.role === 'admin_utama') currentProfile = adminProfile
      }
      if (!currentProfile) { router.push('/login'); return }
      if (currentProfile.role !== 'terminal_keberangkatan' && currentProfile.role !== 'admin_utama') {
        setError('Akses Ditolak: Anda tidak memiliki wewenang untuk melihat Laporan ini.')
        setLoading(false); return
      }
      setProfile(currentProfile)
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    const localDate = new Date(today.getTime() - offset).toISOString().split('T')[0]
    setTanggal(localDate)
  }, [])

  useEffect(() => {
    if (mode === 'manifest' && profile && tanggal) {
      fetchManifest()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, profile, tanggal])

  async function fetchManifest() {
    if (!profile || !tanggal) return

    // 1. Ambil Pesanan DULU (Tanpa filter apa pun, cuma tanggal dan rute)
    const { data, error } = await supabase.from('pesanan').select(`
        id, nama_penumpang, kode_tiket, kanal, status, status_boarding, waktu_boarding, is_balita, grup_transaksi_id,
        jadwal:jadwal_id (id, rute_asal, rute_tujuan, harga, tanggal, jam_berangkat, status_jadwal, kapal_id, operator_id),
        kursi:kursi_id (nomor_kursi)
      `).eq('status', 'paid').eq('jadwal.tanggal', tanggal).eq('jadwal.rute_asal', profile.lokasi)

    if (error) { setError('Gagal memuat: ' + error.message); return }

    // 2. Ambil Data Kapal lebih dulu: nama/kapten + pemilik untuk data lama
    //    (jadwal.operator_id bisa NULL, jadi pemilik dilihat dari kapal).
    const kapalIdsFromPesanan = [...new Set((data || []).map((item: any) => item.jadwal?.kapal_id).filter(Boolean))]
    let kapalMap = new Map()
    if (kapalIdsFromPesanan.length > 0) {
      const { data: kapalData } = await supabase.from('kapal').select('*').in('id', kapalIdsFromPesanan)
      kapalData?.forEach((k: any) => kapalMap.set(k.id, k))
    }
    const petaOperatorKapal = new Map<string, string | null>()
    kapalMap.forEach((k: any, id: string) => petaOperatorKapal.set(id, k.operator_id || null))

    const operatorId = idOperator(profile)
    const filtered = (data || []).filter((item: any) =>
      item.jadwal && cocokOperator(item.jadwal, operatorId, petaOperatorKapal)
    )

    // 3. Kumpulin semua Jam Berangkat dari Pesanan yang ada
    const jamSet = new Set<string>()
    filtered.forEach((item: any) => {
      jamSet.add(item.jadwal.jam_berangkat.substring(0, 5))
    })

    const groupedByJam: { [key: string]: LaporanPerJam } = {}
    
    jamSet.forEach(jam => {
      const itemPertama = filtered.find((item: any) => item.jadwal.jam_berangkat.substring(0, 5) === jam)
      const jadwalPertama = itemPertama ? (Array.isArray(itemPertama.jadwal) ? itemPertama.jadwal[0] : itemPertama.jadwal) : null
      const dataKapal = jadwalPertama ? kapalMap.get(jadwalPertama.kapal_id) : null
      
      groupedByJam[jam] = { 
        jam, total_terjual: 0, total_pendapatan: 0, rincian: [], 
        nama_kapal: dataKapal?.nama || '-', 
        nama_kapten: dataKapal?.nama_kapten || '-',
        nama_abk: dataKapal?.nama_abk || [],
        rute: jadwalPertama ? `${jadwalPertama.rute_asal} - ${jadwalPertama.rute_tujuan}` : '-',
        status_jadwal: 'open'
      }
    })

    filtered.forEach((item: any) => {
      const jam = item.jadwal.jam_berangkat.substring(0, 5)
      if (!groupedByJam[jam]) {
        const dataKapal = kapalMap.get(item.jadwal.kapal_id)
        groupedByJam[jam] = {
          jam, total_terjual: 0, total_pendapatan: 0, rincian: [],
          nama_kapal: dataKapal?.nama || '-',
          nama_kapten: dataKapal?.nama_kapten || '-',
          nama_abk: dataKapal?.nama_abk || [],
          rute: `${item.jadwal.rute_asal} - ${item.jadwal.rute_tujuan}`,
          status_jadwal: 'open'
        }
      }
      
      const group = groupedByJam[jam]
      const isBalita = item.is_balita || false

      // Semua penumpang (dewasa + balita) dihitung, karena ini total manifest
      group.total_terjual += 1

      // Pendapatan hanya dari tiket berbayar (dewasa)
      if (!isBalita) {
        group.total_pendapatan += item.jadwal.harga || 0
      }
      
      group.rincian.push({
        id: item.id, 
        nama: item.nama_penumpang, 
        kursi: item.kursi?.nomor_kursi || '-', 
        kanal: item.kanal || 'loket', 
        kode_tiket: item.kode_tiket, 
        harga: isBalita ? 0 : (item.jadwal.harga || 0), 
        status_boarding: item.status_boarding || 'belum', 
        waktu_boarding: item.waktu_boarding || null, 
        nama_kapal: group.nama_kapal, 
        nama_kapten: group.nama_kapten, 
        rute: `${item.jadwal.rute_asal} - ${item.jadwal.rute_tujuan}`, 
        is_balita: isBalita,
        grup_transaksi_id: item.grup_transaksi_id || null
      })
    })
    
    setLaporan(Object.values(groupedByJam).sort((a, b) => a.jam.localeCompare(b.jam)))
  }

  const handlePrint = () => {
    setTimeout(() => window.print(), 100)
  }

  if (loading) return <MemuatPenuh />
  if (error) return (
    <div className="h-[100dvh] bg-gray-100 flex justify-center items-center p-6">
      <div className="bg-white p-8 rounded-xl shadow-lg max-w-md text-center">
        <h2 className="text-xl font-bold text-red-600 mb-4">Akses Ditolak</h2>
        <p className="text-gray-700 mb-6">{error}</p>
        <button onClick={() => router.push('/dashboard/keberangkatan')} className="bg-blue-600 text-white px-4 py-2 rounded-lg font-bold">Kembali</button>
      </div>
    </div>
  )
  if (!profile) return null

  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam >= jamSekarang)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam < jamSekarang)
  
  const rincianAktif = expandedJam ? laporan.find(l => l.jam === expandedJam) : null

  const urutkanBerdasarkanScan = (rincian: RincianPenumpang[]) => {
    const grupMap = new Map<string, RincianPenumpang[]>()
    
    rincian.forEach(p => {
      const key = p.grup_transaksi_id || p.id
      if (!grupMap.has(key)) grupMap.set(key, [])
      grupMap.get(key)!.push(p)
    })

    const grupArray = Array.from(grupMap.values()).map(grup => {
      const dewasa = grup.filter(p => !p.is_balita).sort((a, b) => {
        if (!a.waktu_boarding && !b.waktu_boarding) return 0;
        if (!a.waktu_boarding) return 1;
        if (!b.waktu_boarding) return -1;
        return new Date(a.waktu_boarding).getTime() - new Date(b.waktu_boarding).getTime();
      })
      const balita = grup.filter(p => p.is_balita)
      
      return [...dewasa, ...balita]
    })

    grupArray.sort((grupA, grupB) => {
      const waktuA = grupA[0]?.waktu_boarding
      const waktuB = grupB[0]?.waktu_boarding
      if (!waktuA && !waktuB) return 0;
      if (!waktuA) return 1;
      if (!waktuB) return -1;
      return new Date(waktuA).getTime() - new Date(waktuB).getTime();
    })

    return grupArray.flat()
  }

  const potongKode = (kode: string) => kode.length > 6 ? kode.slice(-6) : kode

  const dataUrut = rincianAktif ? urutkanBerdasarkanScan(rincianAktif.rincian) : []
  const barisPerHalaman = 30
  const halamanData: RincianPenumpang[][] = []
  
  for (let i = 0; i < dataUrut.length; i += barisPerHalaman) {
    halamanData.push(dataUrut.slice(i, i + barisPerHalaman))
  }

  const totalDewasa = rincianAktif ? rincianAktif.rincian.filter(p => !p.is_balita).length : 0;
  const totalBalita = rincianAktif ? rincianAktif.rincian.filter(p => p.is_balita).length : 0;

  const tanggalFormatHeader = new Date(tanggal).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { 
            size: A4; 
            margin: 15mm 15mm 20mm 15mm;
          }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          html, body { 
            height: auto !important; 
            overflow: visible !important; 
            margin: 0 !important; 
            padding: 0 !important;
          }
          
          table { font-size: 11px !important; width: 100%; border-collapse: collapse; }
          th, td { padding: 3px 6px !important; }
          
          tr { page-break-inside: avoid; }
          
          .page-break {
            page-break-after: always;
            break-after: page;
            position: relative;
            min-height: 100vh;
            box-sizing: border-box;
          }
          
          .page-break:last-child {
            page-break-after: auto;
            break-after: auto;
          }

          .nomor-halaman {
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
            text-align: center;
            font-size: 12px;
            color: #000;
          }
        }
      `}} />

      <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden print:hidden">
        
        {mode === 'menu' && (
          <div className="max-w-md w-full mx-auto p-4 flex-1 flex flex-col">
            <div className="bg-white p-4 rounded-xl shadow-md border border-gray-100 mb-4 flex-shrink-0">
              <div className="flex justify-between items-start">
                <div>
                  <h1 className="text-lg md:text-xl font-bold text-gray-900 leading-tight">
                    Pusat Laporan Petugas
                  </h1>
                  <p className="text-sm text-gray-600 mt-1 font-medium">
                    {profile.lokasi} - {profile.nama}
                  </p>
                </div>
                <button 
                  onClick={() => router.push('/dashboard/keberangkatan')} 
                  className="text-xs bg-gray-50 text-blue-600 px-3 py-1.5 rounded hover:underline border border-gray-200 font-bold shadow-sm"
                >
                  &larr; Kembali
                </button>
              </div>
            </div>

            <div className="flex-1 flex flex-col gap-3 justify-center pb-4">
              <button 
                onClick={() => router.push('/laporan-penjualan-keberangkatan')} 
                className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
              >
                <div className="text-3xl bg-blue-50 w-14 h-14 flex items-center justify-center rounded-lg">💰</div>
                <div>
                  <h2 className="text-base font-bold text-gray-900">Laporan Penjualan</h2>
                  <p className="text-xs text-gray-500 mt-0.5">Rekap uang tunai & QRIS yang Anda jual.</p>
                </div>
              </button>

              <button 
                onClick={() => setMode('manifest')} 
                className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
              >
                <div className="text-3xl bg-orange-50 w-14 h-14 flex items-center justify-center rounded-lg">📋</div>
                <div>
                  <h2 className="text-base font-bold text-gray-900">Laporan Manifest</h2>
                  <p className="text-xs text-gray-500 mt-0.5">Cetak daftar penumpang untuk Syahbandar.</p>
                </div>
              </button>
            </div>
          </div>
        )}

        {mode === 'manifest' && (
          <>
            {!expandedJam ? (
              <>
                <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
                  <div className="max-w-md mx-auto">
                    <div className="flex justify-between items-start mb-3">
                      <div>
                        <h1 className="text-xl font-bold text-gray-900 leading-tight">Laporan Manifest</h1>
                        <p className="text-sm text-gray-600 mt-0.5">Petugas {profile.lokasi} - {profile.nama}</p>
                      </div>
                      <button onClick={() => setMode('menu')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                        &larr; Kembali
                      </button>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal</label>
                      <input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500" />
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto w-full p-4">
                  <div className="max-w-md mx-auto space-y-6">
                    <div>
                      <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">JADWAL BELUM CLOSING</h2>
                      {laporanBelumClosed.length === 0 ? (
                        <div className="bg-white p-4 rounded-lg border border-gray-200 text-center shadow-sm">
                          <p className="text-gray-500 text-xs">Belum ada jadwal open.</p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {laporanBelumClosed.map((l) => (
                            <div key={l.jam} className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-sm">
                              <button 
                                onClick={() => setExpandedJam(l.jam)}
                                className="w-full px-3 py-2 flex justify-between items-center hover:bg-gray-50 transition"
                              >
                                <div className="text-left">
                                  <p className="font-bold text-xs text-gray-900">Jam {l.jam}</p>
                                  <p className="text-[10px] text-gray-600">{l.nama_kapal}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[9px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold">{l.total_terjual} Penumpang</span>
                                  <span className="text-blue-600 text-[10px]">▶</span>
                                </div>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">JADWAL SUDAH CLOSING</h2>
                      {laporanSudahClosed.length === 0 ? (
                        <div className="bg-white p-4 rounded-lg border border-gray-200 text-center shadow-sm">
                          <p className="text-gray-500 text-xs">Belum ada jadwal closing.</p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {laporanSudahClosed.map((l) => (
                            <div key={l.jam} className="bg-white rounded-lg border border-gray-200 shadow-sm">
                              <button 
                                onClick={() => setExpandedJam(l.jam)} 
                                className="w-full px-3 py-2 flex justify-between items-center hover:bg-gray-50 transition"
                              >
                                <div className="text-left">
                                  <p className="font-bold text-xs text-gray-900">Jam {l.jam}</p>
                                  <p className="text-[10px] text-gray-600">{l.nama_kapal}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[9px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-bold">{l.total_terjual} Penumpang</span>
                                  <span className="text-blue-600 text-[10px]">▶</span>
                                </div>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3">
                  <div className="max-w-md mx-auto flex justify-between items-center">
                    <div>
                      <h1 className="text-xl font-bold text-gray-900 leading-tight">Detail Manifest</h1>
                      <p className="text-sm text-gray-600 mt-0.5">Jam {expandedJam} - {tanggalFormatHeader}</p>
                    </div>
                    <button onClick={() => setExpandedJam(null)} className="text-xs bg-red-50 text-red-600 hover:bg-red-100 px-3 py-1.5 rounded border border-red-200 font-bold">
                      Tutup
                    </button>
                  </div>
                </div>

                <div className="flex-shrink-0 bg-blue-50 p-4 border-b border-blue-200">
                  <div className="max-w-md mx-auto text-[11px] grid grid-cols-[110px_10px_1fr] gap-y-1.5 text-gray-700">
                    <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
                    <span>Rute</span><span>:</span><span>{rincianAktif?.rute || '-'}</span>
                    <span>Kapal</span><span>:</span><span className="font-medium text-gray-900">{rincianAktif?.nama_kapal}</span>
                    <span className="font-medium">Nama Kapten</span><span>:</span><span>{rincianAktif?.nama_kapten || '-'}</span>
                    <span className="font-medium">ABK</span><span>:</span><span className="break-words">{formatDaftarAbk(rincianAktif?.nama_abk)}</span>
                    <span className="font-bold">Total Penumpang</span><span className="font-bold">:</span><span className="font-bold">{rincianAktif?.total_terjual} Orang / Dewasa {totalDewasa} Orang + Balita {totalBalita} Orang</span>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto w-full">
                  <div className="max-w-md mx-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-100 border-b text-center text-gray-700 sticky top-0 z-10">
                        <tr>
                          <th className="px-2 py-3 text-[10px] font-bold">No</th>
                          <th className="px-2 py-3 text-[10px] font-bold">Nama / Kursi</th>
                          <th className="px-2 py-3 text-[10px] font-bold">SCAN</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-100">
                        {rincianAktif?.rincian.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="px-4 py-6 text-center text-gray-400 italic text-xs">Belum ada penumpang.</td>
                          </tr>
                        ) : (
                          rincianAktif && urutkanBerdasarkanScan(rincianAktif.rincian).map((p, idx) => (
                            <tr key={p.id} className="hover:bg-gray-50 text-center text-gray-900">
                              <td className="px-2 py-3 text-[11px]">{idx + 1}</td>
                              <td className="px-2 py-3 text-[11px] font-bold text-left">
                                {p.nama} / {p.kursi}
                                {p.is_balita && <span className="text-[9px] text-orange-600 ml-1">(Balita)</span>}
                              </td>
                              <td className="px-2 py-3 text-[10px]">
                                {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex-shrink-0 bg-white border-t border-gray-200 p-3 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-10">
                  <div className="max-w-md mx-auto">
                    <button onClick={handlePrint} className="w-full bg-green-600 text-white py-2.5 rounded-lg text-sm font-bold hover:bg-green-700 shadow-sm transition-colors">
                      📋 Cetak Manifest (PDF)
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {rincianAktif && (
        <div className="hidden print:block w-full">
          
          {halamanData.map((halaman, pageIdx) => {
            const isLastPage = pageIdx === halamanData.length - 1
            const startNo = pageIdx * barisPerHalaman + 1
            const nomorHalaman = pageIdx + 1

            return (
              <div key={pageIdx} className="page-break">
                
                <div className="text-center mb-4">
                  <h1 className="text-xl font-bold text-gray-900">LAPORAN MANIFEST PENUMPANG JAM {expandedJam}</h1>
                </div>
                <div className="mb-4 text-sm grid grid-cols-[160px_10px_1fr] gap-y-1">
                  <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
                  <span>Rute</span><span>:</span><span>{rincianAktif.rute || '-'}</span>
                  <span>Kapal</span><span>:</span><span>{rincianAktif.nama_kapal}</span>
                  <span className="font-medium">Nama Kapten</span><span>:</span><span>{rincianAktif.nama_kapten || '-'}</span>
                  <span className="font-medium">ABK</span><span>:</span><span className="break-words">{formatDaftarAbk(rincianAktif.nama_abk)}</span>
                  <span className="font-bold">Total Penumpang</span><span className="font-bold">:</span><span className="font-bold">{rincianAktif.total_terjual} Orang / Dewasa {totalDewasa} Orang + Balita {totalBalita} Orang</span>
                </div>

                <table className="w-full text-sm border-collapse border border-gray-400">
                  <thead>
                    <tr className="bg-gray-200 text-center text-gray-900">
                      <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '40px' }}>NO</th>
                      <th className="border border-gray-400 px-2 py-2 text-center">NAMA / KURSI</th>
                      <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '80px' }}>SCAN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {halaman.map((p, idx) => (
                      <tr key={p.id} className="text-gray-900 text-center">
                        <td className="border border-gray-400 px-2 py-1 text-center">{startNo + idx}</td>
                        <td className="border border-gray-400 px-2 py-1 font-bold text-left">
                          {p.nama} / {p.kursi}
                          {p.is_balita && <span className="text-xs text-orange-600 ml-1">(Balita)</span>}
                        </td>
                        <td className="border border-gray-400 px-2 py-1 text-center">
                          {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                        </td>
                      </tr>
                    ))}
                    
                    {isLastPage && (
                      <tr className="font-bold bg-gray-300 text-center text-gray-900">
                        <td colSpan={2} className="border border-gray-400 px-2 py-1 text-center">TOTAL PENUMPANG</td>
                        <td className="border border-gray-400 px-2 py-1 text-center">{rincianAktif.total_terjual}</td>
                      </tr>
                    )}
                  </tbody>
                </table>

                <div className="nomor-halaman">
                  {formatNomorHalaman(nomorHalaman, halamanData.length)}
                </div>
              </div>
            )
          })}

        </div>
      )}
    </>
  )
}

export default function PusatLaporanPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <PusatLaporanContent />
    </Suspense>
  )
}