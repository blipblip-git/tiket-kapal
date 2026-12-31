'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { beroperasiPada } from '@/lib/hari'
import { singkatLokasi, singkatRute } from '@/lib/lokasi'
import { ambilSemua } from '@/lib/ambilSemua'
import MemuatPenuh from '@/components/MemuatPenuh'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { kosongPenumpang, tambahBaris, type HitungPenumpang } from '@/lib/ringkasanPenumpang'

type RincianPenumpang = {
  id: string; nama: string; kursi: string; kanal: string; kode_tiket: string; harga: number; status_boarding: string; waktu_boarding: string | null; nama_kapal: string; nama_kapten: string; rute: string
}

type LaporanPerJam = {
  /** Kunci baris: jam|kapal_id|rute_asal|rute_tujuan (satu baris = satu kapal+rute). */
  kunci: string
  jam: string; rute: string; total_terjual: number; total_pendapatan: number; rincian: RincianPenumpang[]; nama_kapal: string; nama_kapten: string; status_jadwal: string
  /** Komposisi DEWASA (L/P) / ANAK / BAYI untuk jam ini. */
  hitung: HitungPenumpang
}

function LaporanOperatorContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])
  const [tanggal, setTanggal] = useState(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    return new Date(today.getTime() - offset).toISOString().split('T')[0]
  })
  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)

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
    async function fetchLaporan() {
      if (!profile) return
      
      const operatorId = profile.role !== 'superadmin' ? (profile.operator_id || profile.id) : null

      let queryTemplate = supabase.from('template_jadwal').select('jam_berangkat, hari_operasi, kapal_id, rute_asal, rute_tujuan').eq('rute_asal', profile.lokasi)
      let queryJadwal = supabase.from('jadwal').select('id, jam_berangkat, kapal_id, rute_asal, rute_tujuan').eq('tanggal', tanggal).eq('rute_asal', profile.lokasi)

      if (operatorId) {
        queryTemplate = queryTemplate.eq('operator_id', operatorId)
        queryJadwal = queryJadwal.eq('operator_id', operatorId)
      }

      const { data: templateData } = await queryTemplate
      const { data: jadwalData } = await queryJadwal
      
      const kapalIdsFromJadwal = [...new Set([
        ...(jadwalData?.map((j: any) => j.kapal_id).filter(Boolean) || []),
        ...(templateData?.map((t: any) => t.kapal_id).filter(Boolean) || [])
      ])]
      
      let kapalMap = new Map()
      if (kapalIdsFromJadwal.length > 0) {
        let queryKapal = supabase.from('kapal').select('id, nama, nama_kapten').in('id', kapalIdsFromJadwal)
        if (operatorId) {
          queryKapal = queryKapal.eq('operator_id', operatorId)
        }
        const { data: kapalData } = await queryKapal
        kapalData?.forEach((k: any) => kapalMap.set(k.id, k))
      }

      let queryPesanan = supabase.from('pesanan').select(`
          id, nama_penumpang, kode_tiket, kanal, status, status_boarding, waktu_boarding, is_balita, is_anak, jenis_kelamin,
          jadwal:jadwal_id (rute_asal, rute_tujuan, harga, tanggal, jam_berangkat, status_jadwal, kapal_id, operator_id),
          kursi:kursi_id (nomor_kursi)
        `).eq('status', 'paid').eq('jadwal.tanggal', tanggal)

      if (operatorId) {
        queryPesanan = queryPesanan.eq('jadwal.operator_id', operatorId)
      }

      // Semua baris (bukan hanya 1.000 pertama) supaya total laporan tidak
      // kurang diam-diam saat penjualan ramai.
      const { data, error } = await ambilSemua<any>((dari, sampai) =>
        queryPesanan.order('id').range(dari, sampai)
      )

      if (error) { setError('Gagal memuat laporan: ' + error.message); return }

      const filtered = (data || []).filter((item: any) => {
        if (!item.jadwal) return false;
        if (profile.role === 'admin_utama') return true;
        return item.jadwal.rute_asal === profile.lokasi;
      })

      // KUNCI BARIS = jam + kapal + rute. Dulu baris dikelompokkan menurut JAM
      // saja, jadi dua kapal / rute berbeda di jam yang sama tergabung jadi satu
      // baris (manifest & rekap salah).
      const kunciBaris = (j: any) =>
        `${String(j?.jam_berangkat || '').substring(0, 5)}|${j?.kapal_id || '-'}|${j?.rute_asal || '-'}|${j?.rute_tujuan || '-'}`

      const barisKosong = (j: any): LaporanPerJam => {
        const dataKapal: any = kapalMap.get(j?.kapal_id)
        return {
          kunci: kunciBaris(j),
          jam: String(j?.jam_berangkat || '').substring(0, 5),
          rute: `${j?.rute_asal || '-'} - ${j?.rute_tujuan || '-'}`,
          total_terjual: 0, total_pendapatan: 0, rincian: [],
          nama_kapal: dataKapal?.nama || '-',
          nama_kapten: dataKapal?.nama_kapten || '-',
          status_jadwal: 'open',
          hitung: kosongPenumpang()
        }
      }

      const groupedByJam: { [key: string]: LaporanPerJam } = {}

      // Template = daftar jadwal yang seharusnya berangkat hari itu.
      if (templateData) templateData.forEach((t: any) => {
        // Template yang tidak beroperasi pada hari itu jangan dibuatkan baris kosong.
        if (!beroperasiPada(tanggal, t.hari_operasi)) return
        const kunci = kunciBaris(t)
        if (!groupedByJam[kunci]) groupedByJam[kunci] = barisKosong(t)
      })

      filtered.forEach((item: any) => {
        const kunci = kunciBaris(item.jadwal)
        if (!groupedByJam[kunci]) groupedByJam[kunci] = barisKosong(item.jadwal)

        const group = groupedByJam[kunci]
        // Komposisi penumpang dihitung dari SEMUA baris (bayi ikut), baru
        // setelah itu bayi dilewati untuk tiket terjual & pendapatan.
        tambahBaris(group.hitung, item)

        // Balita gratis: tidak menambah tiket terjual / pendapatan
        if (item.is_balita) return
        group.total_terjual += 1
        group.total_pendapatan += item.jadwal.harga || 0
        
        group.rincian.push({
          id: item.id, nama: item.nama_penumpang, kursi: item.kursi?.nomor_kursi || '-', kanal: item.kanal || 'loket', kode_tiket: item.kode_tiket, harga: item.jadwal.harga || 0, status_boarding: item.status_boarding || 'belum', waktu_boarding: item.waktu_boarding || null, nama_kapal: group.nama_kapal, nama_kapten: group.nama_kapten, rute: singkatRute(item.jadwal.rute_asal, item.jadwal.rute_tujuan)
        })
      })
      setLaporan(Object.values(groupedByJam).sort((a, b) =>
        a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal) || a.rute.localeCompare(b.rute)
      ))
    }
    fetchLaporan()
  }, [profile, tanggal])

  const handlePrint = () => {
    setTimeout(() => window.print(), 100)
  }

  if (loading) return <MemuatPenuh />
  if (error) return (
    <div className="min-h-screen bg-gray-100 p-6 flex justify-center items-center">
      <div className="bg-white p-8 rounded shadow max-w-md text-center">
        <h2 className="text-xl font-bold text-red-600 mb-4">Akses Ditolak</h2>
        <p className="text-gray-700 mb-6">{error}</p>
        <button onClick={() => router.push('/dashboard/loket-menu')} className="bg-blue-600 text-white px-4 py-2 rounded">Kembali</button>
      </div>
    </div>
  )
  if (!profile) return null

  let labelRole = profile.role === 'admin_utama' ? 'Admin Utama' : 'Petugas Keberangkatan'
  const ruteLengkap = singkatRute(profile.lokasi, profile.lokasi === 'Tarakan' ? 'Tanjung Selor' : 'Tarakan')
  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam >= jamSekarang && ((parseInt(l.jam.split(':')[0])*60 + parseInt(l.jam.split(':')[1])) - (parseInt(jamSekarang.split(':')[0])*60 + parseInt(jamSekarang.split(':')[1]))) <= 60)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam < jamSekarang)
  
  const rincianAktif = expandedKunci ? laporanSudahClosed.find(l => l.kunci === expandedKunci) : null

  const potongKode = (kode: string) => kode.length > 6 ? `...${kode.slice(-6)}` : kode

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          /* Margin 0 + .print-container position:absolute dulu membuat
             manifest yang lebih panjang dari 1 halaman TERPOTONG (isi
             absolute tidak ikut pindah halaman). Sekarang margin kertas
             dipakai sebagai batas dan isi mengalir normal (bisa >1 halaman). */
          @page { size: A4 portrait; margin: 15mm; }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            height: auto !important;
            overflow: visible !important;
          }
          body * { visibility: hidden; }
          .print-container, .print-container * { visibility: visible; }
          .print-container {
            position: static;
            width: 100%;
            padding: 0 !important;
            box-sizing: border-box;
            background: white;
          }
          .print-container tr, .print-container td, .print-container th {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .screen-only { display: none !important; }
        }
      `}} />

      <div className="screen-only min-h-screen bg-gray-100 p-6">
        <div className="max-w-5xl mx-auto">
          <div className="flex justify-between items-center mb-6 bg-white p-4 rounded shadow-sm border border-gray-200">
            <h1 className="text-xl font-bold text-gray-900">Laporan {labelRole} {singkatLokasi(profile.lokasi)} - {profile.nama}</h1>
            <button onClick={() => router.push('/dashboard/keberangkatan')} className="text-sm text-blue-600 hover:underline">&larr; Kembali</button>
          </div>

          <div className="bg-white p-4 rounded shadow mb-6 flex items-center gap-4">
            <label htmlFor="tanggal" className="text-sm font-medium text-gray-700">Pilih Tanggal:</label>
            <input id="tanggal" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="border rounded px-3 py-1 text-gray-900" />
          </div>

          <div className="mb-8">
            <h2 className="text-lg font-bold text-gray-800 mb-3 border-b pb-2">Jadwal Belum Closing</h2>
            {laporanBelumClosed.length === 0 ? (
              <p className="text-gray-500 bg-white p-4 rounded shadow text-sm">Belum ada jadwal.</p>
            ) : (
              <div className="space-y-4">
                {laporanBelumClosed.map((l) => (
                  <div key={l.kunci} className="bg-white rounded shadow border border-gray-200 overflow-hidden">
                    <div className="bg-blue-50 px-4 py-3 border-b flex justify-between items-center">
                      <span className="font-bold text-gray-900">🕒 Jadwal Jam {l.jam} &middot; {l.nama_kapal}</span>
                      <span className="text-sm font-bold text-blue-600">{l.total_terjual} Penumpang</span>
                    </div>
                    <div className="p-2">
                      {l.rincian.map((p, idx) => (
                        <div key={p.id} className="text-sm p-1 text-gray-900 font-medium">
                          {idx + 1}. {p.nama} / {p.kursi} ({potongKode(p.kode_tiket)})
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h2 className="text-lg font-bold text-gray-800 mb-3 border-b pb-2">Jadwal Sudah Closing</h2>
            {laporanSudahClosed.length === 0 ? (
              <p className="text-gray-500 bg-white p-4 rounded shadow text-sm">Belum ada jadwal.</p>
            ) : (
              <div className="space-y-2">
                {laporanSudahClosed.map((l) => (
                  <div key={l.kunci} className="bg-white rounded shadow border border-gray-200 overflow-hidden">
                    <button onClick={() => setExpandedKunci(expandedKunci === l.kunci ? null : l.kunci)} className="w-full px-4 py-3 flex justify-between items-center hover:bg-gray-50 transition">
                      <span className="font-bold text-gray-900">📋 Manifest Jam {l.jam} &middot; {l.nama_kapal}</span>
                      <div className="flex items-center gap-4">
                        <span className="text-sm font-bold text-blue-600">{l.total_terjual} Penumpang</span>
                        <span className="text-blue-600">{expandedKunci === l.kunci ? '▲' : '▼'}</span>
                      </div>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {expandedKunci && rincianAktif && (
            <div className="mt-8">
              <div className="bg-white rounded shadow border-2 border-blue-400 overflow-hidden">
                <div className="bg-blue-600 text-white p-4 flex justify-between items-center">
                  <h3 className="font-bold text-lg">Rincian Manifest Jam {rincianAktif.jam} &middot; {rincianAktif.nama_kapal}</h3>
                  <div className="flex gap-2">
                    <button onClick={handlePrint} className="bg-green-600 text-white px-3 py-1 rounded text-sm font-bold hover:bg-green-700">📋 Cetak Manifest</button>
                    <button onClick={() => setExpandedKunci(null)} className="bg-red-600 text-white px-3 py-1 rounded text-sm font-bold hover:bg-red-700">Tutup</button>
                  </div>
                </div>
                
                <div className="p-4 bg-gray-50 border-b text-sm grid grid-cols-[200px_10px_1fr] gap-y-1 text-gray-800">
                  <span>Tanggal</span><span>:</span><span>{tanggal}</span>
                  <span>Rute</span><span>:</span><span>{ruteLengkap}</span>
                  <span>Kapal</span><span>:</span><span>{rincianAktif.nama_kapal}</span>
                  <span>Kapten</span><span>:</span><span className="font-bold">{rincianAktif.nama_kapten}</span>
                  <span className="whitespace-nowrap">Jumlah Penumpang</span><span>:</span><span className="font-bold">{rincianAktif.total_terjual} Orang</span>
                </div>

                <div className="px-4 py-3 border-b bg-white">
                  <RingkasanPenumpang hitung={rincianAktif.hitung} className="max-w-[320px]" />
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">No</th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Nama / Kursi</th>
                        <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kode</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {rincianAktif.rincian.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="px-4 py-8 text-center text-gray-500 italic">
                            Belum ada penumpang yang terdaftar di jam ini.
                          </td>
                        </tr>
                      ) : (
                        rincianAktif.rincian.map((p, idx) => (
                          <tr key={p.id} className="hover:bg-gray-50">
                            <td className="px-4 py-3 text-sm text-gray-500">{idx + 1}</td>
                            <td className="px-4 py-3 text-sm font-bold text-gray-900">{p.nama} / {p.kursi}</td>
                            <td className="px-4 py-3 text-sm font-mono text-gray-600">{potongKode(p.kode_tiket)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {rincianAktif && (
        <div className="print-container" style={{ display: 'none' }}>
          <style>{`
            @media print {
              .print-container { display: block !important; }
            }
          `}</style>
          <h1 className="text-xl font-bold text-center mb-6">LAPORAN MANIFEST PENUMPANG JAM {rincianAktif.jam} - {rincianAktif.nama_kapal}</h1>
          
          <div className="mb-4 text-sm grid grid-cols-[200px_10px_1fr] gap-y-1">
            <span>Tanggal</span><span>:</span><span>{tanggal}</span>
            <span>Rute</span><span>:</span><span>{ruteLengkap}</span>
            <span>Kapal</span><span>:</span><span>{rincianAktif.nama_kapal}</span>
            <span>Kapten</span><span>:</span><span>{rincianAktif.nama_kapten}</span>
            <span className="whitespace-nowrap">Jumlah Penumpang</span><span>:</span><span className="font-bold">{rincianAktif.total_terjual} Orang</span>
          </div>

          <RingkasanPenumpang hitung={rincianAktif.hitung} className="max-w-[340px] mb-3" />
          
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr>
                <th className="border border-gray-400 px-2 py-1 w-8">NO</th>
                <th className="border border-gray-400 px-2 py-1">NAMA / KURSI</th>
                <th className="border border-gray-400 px-2 py-1">KODE</th>
              </tr>
            </thead>
            <tbody>
              {rincianAktif.rincian.map((p, idx) => (
                <tr key={p.id}>
                  <td className="border border-gray-400 px-2 py-1 text-center">{idx + 1}</td>
                  <td className="border border-gray-400 px-2 py-1 font-bold">{p.nama} / {p.kursi}</td>
                  <td className="border border-gray-400 px-2 py-1 font-mono text-xs">{potongKode(p.kode_tiket)}</td>
                </tr>
              ))}
              <tr className="font-bold bg-gray-100">
                <td colSpan={2} className="border border-gray-400 px-2 py-1 text-center">TOTAL PENUMPANG</td>
                <td className="border border-gray-400 px-2 py-1 text-center">{rincianAktif.total_terjual}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export default function LaporanOperatorPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanOperatorContent />
    </Suspense>
  )
}