'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, type Profile } from '@/lib/supabase'
import { feePesananAda, feePlatformBaris } from '@/lib/fee'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import { ambilSemua } from '@/lib/ambilSemua'
import MemuatPenuh from '@/components/MemuatPenuh'
import { formatAngka } from '@/lib/periode'

type LaporanBulanan = {
  bulan: string
  total_tiket: number
  fee_per_tiket: number
  total_fee: number
}

type LaporanHarian = {
  tanggal: string
  total_tiket: number
  fee_per_tiket: number
  total_fee: number
}

type RincianPerJam = {
  /** Kunci baris: jam|kapal_id|rute_asal|rute_tujuan (satu baris = satu kapal+rute). */
  kunci: string
  jam: string
  nama_kapal: string
  rute: string
  total_tiket: number
  fee_per_tiket: number
  total_fee: number
}

function RekapBagiHasilContent() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  
  const [laporanBulanan, setLaporanBulanan] = useState<LaporanBulanan[]>([])
  const [bulanDipilih, setBulanDipilih] = useState<string | null>(null)
  const [laporanHarian, setLaporanHarian] = useState<LaporanHarian[]>([])
  const [tanggalDipilih, setTanggalDipilih] = useState<string | null>(null)
  const [rincianAktif, setRincianAktif] = useState<RincianPerJam[]>([])

  const [printMode, setPrintMode] = useState<'harian' | 'jam' | 'semua'>('semua')

  // Fee tidak lagi angka tetap: mengikuti snapshot fee_platform per tiket
  // (offline 3.000 / online 5.000, tidak pernah dijumlah).

  // FUNGSI WAKTU LOKAL WITA (UTC+8)
  const getWaktuWITA = () => {
    const now = new Date();
    const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000));
    return witaTime;
  }

  const getBatasTanggal = () => {
    const wita = getWaktuWITA();
    if (wita.getUTCHours() >= 16) {
      return wita.toISOString().split('T')[0];
    } else {
      wita.setUTCDate(wita.getUTCDate() - 1);
      return wita.toISOString().split('T')[0];
    }
  }

  useEffect(() => {
    async function init() {
      const adminProfile = await getProfile()
      if (!adminProfile || adminProfile.role !== 'admin_utama') {
        router.push('/login')
        return
      }
      setProfile(adminProfile)
      await fetchLaporanBulanan(adminProfile)
      setLoading(false)
    }
    init()
  }, [router])

  async function fetchLaporanBulanan(p: Profile) {
    const operatorId = p.operator_id || p.id
    const feeMilik = await ambilFeePenyewa(operatorId)
    const tarif = { offline: feeMilik.offline, online: feeMilik.online }
    const pakaiSnapshot = await feePesananAda()
    const kolom = [
      'id, is_balita, kanal',
      pakaiSnapshot ? 'fee_platform' : '',
      'jadwal:jadwal_id(tanggal, operator_id)'
    ]
      .filter(Boolean)
      .join(', ')

    // Seluruh pesanan operator (dipakai untuk rekap bulanan) — wajib lewat
    // paging, kalau tidak hanya 1.000 baris terakhir yang ikut dihitung.
    const { data: pesananData, error: errPesanan } = await ambilSemua<any>((dari, sampai) =>
      supabase
        .from('pesanan')
        .select(kolom)
        .eq('status', 'paid')
        .eq('jadwal.operator_id', operatorId) // KUNCI MULTI-TENANT
        .order('id')
        .range(dari, sampai)
    )

    if (errPesanan) {
      setError('Gagal memuat data: ' + errPesanan.message)
      return
    }

    const batasTanggal = getBatasTanggal()
    const groupedByMonth: { [key: string]: LaporanBulanan } = {}

    if (pesananData) {
      pesananData.forEach((p: any) => {
        if (!p.jadwal || !p.jadwal.tanggal) return
        if (p.is_balita) return // Balita gratis, tidak kena fee
        const tgl = p.jadwal.tanggal
        
        if (tgl > batasTanggal) return

        const bulan = tgl.substring(0, 7)

        if (!groupedByMonth[bulan]) {
          groupedByMonth[bulan] = { bulan, total_tiket: 0, fee_per_tiket: 0, total_fee: 0 }
        }

        groupedByMonth[bulan].total_tiket += 1
        groupedByMonth[bulan].total_fee += feePlatformBaris(p, tarif)
      })
    }

    const laporanArray = Object.values(groupedByMonth)
      .map((b) => ({
        ...b,
        // Fee per tiket bisa beda (offline/online) -> tampilkan rata-rata,
        // total tetap dihitung dari snapshot masing-masing tiket.
        fee_per_tiket: b.total_tiket > 0 ? Math.round(b.total_fee / b.total_tiket) : 0
      }))
      .sort((a, b) => b.bulan.localeCompare(a.bulan))
    setLaporanBulanan(laporanArray)
  }

  async function handleLihatBulan(bulan: string) {
    if (!profile) return
    setBulanDipilih(bulan)
    setTanggalDipilih(null)

    const operatorId = profile.operator_id || profile.id
    const feeMilik = await ambilFeePenyewa(operatorId)
    const tarif = { offline: feeMilik.offline, online: feeMilik.online }
    const pakaiSnapshot = await feePesananAda()
    const kolom = ['id, is_balita, kanal', pakaiSnapshot ? 'fee_platform' : '', 'jadwal:jadwal_id(tanggal)']
      .filter(Boolean)
      .join(', ')

    const { data: pesananData } = await ambilSemua<any>((dari, sampai) =>
      supabase
        .from('pesanan')
        .select(kolom)
        .eq('status', 'paid')
        .eq('jadwal.operator_id', operatorId) // KUNCI MULTI-TENANT
        .order('id')
        .range(dari, sampai)
    )

    const groupedByDate: { [key: string]: LaporanHarian } = {}
    const batasTanggal = getBatasTanggal()

    const [tahun, bln] = bulan.split('-').map(Number)
    const lastDay = new Date(tahun, bln, 0).getDate()
    
    for (let i = 1; i <= lastDay; i++) {
      const tglStr = `${bulan}-${String(i).padStart(2, '0')}`
      if (tglStr <= batasTanggal) {
        groupedByDate[tglStr] = { tanggal: tglStr, total_tiket: 0, fee_per_tiket: 0, total_fee: 0 }
      }
    }

    if (pesananData) {
      pesananData.forEach((p: any) => {
        if (!p.jadwal || !p.jadwal.tanggal) return
        if (p.is_balita) return // Balita gratis, tidak kena fee
        const tgl = p.jadwal.tanggal

        if (tgl.startsWith(bulan) && groupedByDate[tgl]) {
          groupedByDate[tgl].total_tiket += 1
          groupedByDate[tgl].total_fee += feePlatformBaris(p, tarif)
        }
      })
    }

    const laporanArray = Object.values(groupedByDate)
      .map((b) => ({
        ...b,
        fee_per_tiket: b.total_tiket > 0 ? Math.round(b.total_fee / b.total_tiket) : 0
      }))
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    setLaporanHarian(laporanArray)
  }

  async function handleLihatTanggal(tanggal: string) {
    if (!profile) return
    setTanggalDipilih(tanggal)

    const operatorId = profile.operator_id || profile.id
    const feeMilik = await ambilFeePenyewa(operatorId)
    const tarif = { offline: feeMilik.offline, online: feeMilik.online }
    const pakaiSnapshot = await feePesananAda()

    const { data: templateData } = await supabase
      .from('template_jadwal')
      .select('jam_berangkat, rute_asal, rute_tujuan, kapal_id')
      .eq('aktif', true)
      .eq('operator_id', operatorId) // KUNCI MULTI-TENANT

    const kolomPesanan = [
      'id, is_balita, kanal',
      pakaiSnapshot ? 'fee_platform' : '',
      'jadwal:jadwal_id(jam_berangkat, tanggal, rute_asal, rute_tujuan, kapal_id)'
    ]
      .filter(Boolean)
      .join(', ')

    const { data: pesananData } = await ambilSemua<any>((dari, sampai) =>
      supabase
        .from('pesanan')
        .select(kolomPesanan)
        .eq('status', 'paid')
        .eq('jadwal.operator_id', operatorId) // KUNCI MULTI-TENANT
        .order('id')
        .range(dari, sampai)
    )

    // Nama kapal untuk label baris (template + jadwal yang ada pesanan).
    const kapalIds = Array.from(new Set<string>([
      ...((templateData || []) as any[]).map((t) => String(t.kapal_id || '')),
      ...((pesananData || []) as any[]).map((p) => String(p.jadwal?.kapal_id || '')),
    ].filter(Boolean)))
    const petaKapal = new Map<string, string>()
    if (kapalIds.length > 0) {
      const { data: kapalData } = await supabase.from('kapal').select('id, nama').in('id', kapalIds)
      ;(kapalData || []).forEach((k: any) => petaKapal.set(String(k.id), k.nama))
    }

    const grouped: { [key: string]: RincianPerJam } = {}

    if (templateData) {
      templateData.forEach((t: any) => {
        const jam = t.jam_berangkat.substring(0, 5)
        const rute = `${t.rute_asal} - ${t.rute_tujuan}`
        const kunci = `${jam}|${t.kapal_id || '-'}|${t.rute_asal || '-'}|${t.rute_tujuan || '-'}`
        const nama_kapal = petaKapal.get(String(t.kapal_id || '')) || '-'

        if (!grouped[kunci]) {
          grouped[kunci] = { kunci, jam, nama_kapal, rute, total_tiket: 0, fee_per_tiket: 0, total_fee: 0 }
        }
      })
    }

    if (pesananData) {
      pesananData.forEach((p: any) => {
        if (!p.jadwal || p.jadwal.tanggal !== tanggal) return
        if (p.is_balita) return // Balita gratis, tidak kena fee

        const jam = p.jadwal.jam_berangkat.substring(0, 5)
        const rute = `${p.jadwal.rute_asal} - ${p.jadwal.rute_tujuan}`
        // KUNCI BARIS = jam + kapal + rute. Dulu hanya jam+rute, sehingga dua
        // kapal berbeda di rute & jam yang sama tergabung jadi satu baris.
        const kunci = `${jam}|${p.jadwal.kapal_id || '-'}|${p.jadwal.rute_asal || '-'}|${p.jadwal.rute_tujuan || '-'}`
        const nama_kapal = petaKapal.get(String(p.jadwal.kapal_id || '')) || '-'

        if (!grouped[kunci]) {
          grouped[kunci] = { kunci, jam, nama_kapal, rute, total_tiket: 0, fee_per_tiket: 0, total_fee: 0 }
        }

        grouped[kunci].total_tiket += 1
        grouped[kunci].total_fee += feePlatformBaris(p, tarif)
      })
    }

    const rincianArray = Object.values(grouped)
      .map((b) => ({
        ...b,
        fee_per_tiket: b.total_tiket > 0 ? Math.round(b.total_fee / b.total_tiket) : 0
      }))
      .sort((a, b) =>
        a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal) || a.rute.localeCompare(b.rute)
      )

    setRincianAktif(rincianArray)
  }

  const handlePrintHarian = () => {
    setPrintMode('harian')
    setTimeout(() => window.print(), 100)
  }

  const handlePrintJam = () => {
    setPrintMode('jam')
    setTimeout(() => window.print(), 100)
  }

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600">{error}</p>
  if (!profile) return null

  const totalTiketHarian = laporanHarian.reduce((sum, item) => sum + item.total_tiket, 0)
  const totalFeeHarian = laporanHarian.reduce((sum, item) => sum + item.total_fee, 0)

  const totalTiketJam = rincianAktif.reduce((sum, item) => sum + item.total_tiket, 0)
  const totalFeeJam = rincianAktif.reduce((sum, item) => sum + item.total_fee, 0)

  return (
    <div className="min-h-screen bg-gray-100 p-6 print:p-0 print:bg-white">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          /* Margin diambil dari @page, bukan dari body: margin pada body
             hanya menggeser halaman pertama, halaman ke-2 dst. kembali
             menempel tepi kertas (terlihat "terpotong"). */
          @page { size: A4 portrait; margin: 12mm; }
          body { background: white !important; margin: 0 !important; }
          .print-hidden { display: none !important; }
          .print-harian-only { display: ${printMode === 'harian' ? 'block' : 'none'} !important; }
          .print-jam-only { display: ${printMode === 'jam' ? 'block' : 'none'} !important; }
          .print-semua { display: ${printMode === 'semua' ? 'block' : 'none'} !important; }
          table { font-size: 11px !important; }
          th, td { padding: 2px 4px !important; }
        }
      `}} />

      <div className="max-w-4xl mx-auto">
        
        <div className="flex justify-between items-center mb-6 bg-white p-4 rounded shadow-sm border border-gray-200 print-hidden">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Rekap Fee Platform</h1>
            <p className="text-sm text-gray-600">
              Laporan pendapatan fee sistem{profile.nama_perusahaan ? ` — ${profile.nama_perusahaan}` : (profile.nama ? ` — ${profile.nama}` : '')}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            {/* Satuan uang sudah ada di atas tiap tabel di bawah. */}
            <button onClick={() => router.push('/dashboard-superadmin')} className="text-sm text-blue-600 hover:underline">
              &larr; Kembali ke Dashboard
            </button>
          </div>
        </div>

        {/* TINGKAT 1: TABEL BULANAN */}
        <div className="bg-white p-8 rounded shadow print:shadow-none print:p-0 mb-8 print-semua">
          <h2 className="text-xl font-bold text-center text-gray-900">REKAPAN FEE PLATFORM (BULANAN)</h2>
          <p className="mb-5 text-right text-[10px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>

          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-blue-100 text-gray-900">
                <th className="border border-gray-400 px-3 py-2 font-bold text-center">BULAN</th>
                <th className="border border-gray-400 px-3 py-2 font-bold text-center">TOTAL TIKET</th>
                <th className="border border-gray-400 px-3 py-2 font-bold text-center">FEE</th>
                <th className="border border-gray-400 px-3 py-2 font-bold text-center">TOTAL FEE</th>
                <th className="border border-gray-400 px-3 py-2 font-bold text-center w-24 print-hidden">AKSI</th>
              </tr>
            </thead>
            <tbody>
              {laporanBulanan.length === 0 ? (
                <tr>
                  <td colSpan={5} className="border border-gray-400 px-3 py-4 text-center text-gray-500">Belum ada data penjualan.</td>
                </tr>
              ) : (
                laporanBulanan.map((l) => (
                  <tr key={l.bulan} className="text-gray-800 hover:bg-gray-50">
                    <td className="border border-gray-400 px-3 py-2 text-center font-bold">{l.bulan}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.total_tiket} Tiket</td>
                    <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(l.fee_per_tiket)}</td>
                    <td className="border border-gray-400 px-3 py-2 text-right font-bold text-blue-700">{formatAngka(l.total_fee)}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center print-hidden">
                      <button 
                        onClick={() => handleLihatBulan(l.bulan)}
                        className="bg-blue-600 text-white px-3 py-1 rounded text-xs hover:bg-blue-700 font-bold"
                      >
                        📋 Perincian
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* TINGKAT 2: TABEL HARIAN */}
        {bulanDipilih && (
          <div className={`bg-white p-8 rounded shadow print:shadow-none print:p-0 mb-8 ${printMode === 'harian' ? 'print-harian-only' : 'print-semua'}`}>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold text-gray-900">Rincian Harian Fee Platform</h2>
              <div className="flex gap-2 print-hidden">
                <button 
                  onClick={handlePrintHarian} 
                  className="bg-gray-800 text-white px-3 py-1 rounded text-xs hover:bg-gray-700 flex items-center gap-1"
                >
                  🖨️ Cetak Harian
                </button>
                <button 
                  onClick={() => { setBulanDipilih(null); setTanggalDipilih(null); }}
                  className="text-red-600 text-xs hover:underline"
                >
                  ✖ Tutup
                </button>
              </div>
            </div>
            
            <p className="mb-2 text-right text-[10px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>
            <div className="mb-6 text-sm grid grid-cols-[80px_10px_1fr] gap-y-1 text-gray-800">
              <span>Bulan</span><span>:</span><span className="font-bold">{bulanDipilih}</span>
            </div>

            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-100 text-gray-900">
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">TANGGAL</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">TIKET</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">FEE</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">TOTAL FEE</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center w-24 print-hidden">AKSI</th>
                </tr>
              </thead>
              <tbody>
                {laporanHarian.map((l) => (
                  <tr key={l.tanggal} className="text-gray-800">
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.tanggal}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.total_tiket}</td>
                    <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(l.fee_per_tiket)}</td>
                    <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(l.total_fee)}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center print-hidden">
                      <button 
                        onClick={() => handleLihatTanggal(l.tanggal)}
                        className="bg-green-600 text-white px-2 py-1 rounded text-[10px] hover:bg-green-700 font-bold"
                      >
                        Detail
                      </button>
                    </td>
                  </tr>
                ))}
                <tr className="font-bold bg-gray-200 text-gray-900">
                  <td colSpan={1} className="border border-gray-400 px-3 py-2 text-center">TOTAL BULAN INI</td>
                  <td className="border border-gray-400 px-3 py-2 text-center">{totalTiketHarian}</td>
                  <td className="border border-gray-400 px-3 py-2 text-center"></td>
                  <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(totalFeeHarian)}</td>
                  <td className="border border-gray-400 px-3 py-2 text-center print-hidden"></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* TINGKAT 3: TABEL RINCIAN JAM & RUTE */}
        {tanggalDipilih && (
          <div className={`bg-white p-8 rounded shadow print:shadow-none print:p-0 ${printMode === 'jam' ? 'print-jam-only' : 'print-semua'}`}>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold text-gray-900">Rincian Jam & Rute Fee Platform</h2>
              <div className="flex gap-2 print-hidden">
                <button 
                  onClick={handlePrintJam} 
                  className="bg-gray-800 text-white px-3 py-1 rounded text-xs hover:bg-gray-700 flex items-center gap-1"
                >
                  🖨️ Cetak Detail
                </button>
                <button 
                  onClick={() => setTanggalDipilih(null)}
                  className="text-red-600 text-xs hover:underline"
                >
                  ✖ Tutup
                </button>
              </div>
            </div>
            
            <p className="mb-2 text-right text-[10px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>
            <div className="mb-6 text-sm grid grid-cols-[80px_10px_1fr] gap-y-1 text-gray-800">
              <span>Tanggal</span><span>:</span><span className="font-bold">{tanggalDipilih}</span>
            </div>

            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-100 text-gray-900">
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center w-16">JAM</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">KAPAL</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">RUTE</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">TIKET</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">FEE</th>
                  <th className="border border-gray-400 px-3 py-2 font-bold text-center">TOTAL FEE</th>
                </tr>
              </thead>
              <tbody>
                {rincianAktif.map((l) => (
                  <tr key={l.kunci} className="text-gray-800">
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.jam}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.nama_kapal}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.rute}</td>
                    <td className="border border-gray-400 px-3 py-2 text-center">{l.total_tiket}</td>
                    <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(l.fee_per_tiket)}</td>
                    <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(l.total_fee)}</td>
                  </tr>
                ))}
                <tr className="font-bold bg-gray-200 text-gray-900">
                  <td colSpan={3} className="border border-gray-400 px-3 py-2 text-center">TOTAL HARI INI</td>
                  <td className="border border-gray-400 px-3 py-2 text-center">{totalTiketJam}</td>
                  <td className="border border-gray-400 px-3 py-2 text-center"></td>
                  <td className="border border-gray-400 px-3 py-2 text-right">{formatAngka(totalFeeJam)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

      </div>
    </div>
  )
}

export default function RekapBagiHasilPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <RekapBagiHasilContent />
    </Suspense>
  )
}