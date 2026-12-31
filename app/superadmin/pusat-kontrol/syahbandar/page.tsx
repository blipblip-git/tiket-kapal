'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { beroperasiPada } from '@/lib/hari'
import { ambilSemua, ambilSemuaIn } from '@/lib/ambilSemua'
import { useLokasiOperasional, pilihanLokasi, singkatLokasi } from '@/lib/lokasi'
import {
  BlokCetakManifest,
  TabelManifestLayar,
  formatDaftarAbk,
  rekapManifest,
  urutkanManifest,
  type BarisManifest,
  type KepalaManifest,
} from '@/components/ManifestPenumpang'
import { ambilManifestJadwal, keDaftarManifest, petaNamaOperator } from '@/lib/manifest'
import MemuatPenuh from '@/components/MemuatPenuh'

// Satu baris manifest = satu keberangkatan (jam + kapal + tujuan).
type LaporanPerJam = {
  kunci: string
  jam: string
  total_terjual: number
  rincian: BarisManifest[]
  nama_kapal: string
  nomor_voy: string
  operator: string
  nama_kapten: string
  nama_abk: string[]
  pelabuhan_asal: string
  pelabuhan_tujuan: string
}

function SyahbandarContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])

  const [isSuperadmin, setIsSuperadmin] = useState(false)
  const [lokasi, setLokasi] = useState('Tarakan')

  // Pelabuhan / lokasi asal diambil dari Master Rute (master_kota + master_rute).
  const { lokasiList } = useLokasiOperasional()

  const [tanggal, setTanggal] = useState(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    return new Date(today.getTime() - offset).toISOString().split('T')[0]
  })
  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)

  useEffect(() => {
    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }

      // Kalau nggak ada profil, arahkan ke login (bisa login syahbandar atau superadmin)
      if (!p) { router.push('/login'); return }

      setProfile(p)

      // Kalau yang login Superadmin, boleh ambil lokasi dari URL (buat simulasi)
      // Kalau yang login Syahbandar asli, dia bisa ganti lokasi lewat UI
      if (p.role === 'superadmin') {
        setIsSuperadmin(true)
        setLokasi(searchParams.get('lokasi') || 'Tarakan')
      } else {
        setIsSuperadmin(false)
        setLokasi(searchParams.get('lokasi') || 'Tarakan') // Default Tarakan
      }

      setLoading(false)
    }
    init()
  }, [router, searchParams])

  useEffect(() => {
    async function fetchData() {
      if (!profile) return
      setLoading(true)

      // Query TANPA filter operator_id (Syahbandar ngawas semua kapal di pelabuhan)
      const { data: templateData } = await supabase
        .from('template_jadwal')
        .select('*')
        .eq('rute_asal', lokasi)
      const { data: jadwalData } = await ambilSemua<any>((dari, sampai) =>
        supabase
          .from('jadwal')
          .select('*')
          .eq('tanggal', tanggal)
          .eq('rute_asal', lokasi)
          .order('id')
          .range(dari, sampai)
      )

      const daftarJadwal: any[] = jadwalData || []
      const idJadwal: string[] = daftarJadwal.map((j) => j.id).filter(Boolean)

      // Pesanan diambil lewat RPC (SECURITY DEFINER) supaya akun syahbandar yang
      // tidak punya hak SELECT tabel pesanan tetap bisa melihat manifest.
      let pesananData: any[] = []
      if (idJadwal.length > 0) {
        const hasilRpc = await ambilManifestJadwal(idJadwal)
        if (hasilRpc.error) {
          const hasilPesanan = await ambilSemuaIn<any>(idJadwal, (sebagian, dari, sampai) =>
            supabase
              .from('pesanan')
              .select('id, nama_penumpang, kode_tiket, nomor_hp, status_boarding, waktu_boarding, is_balita, induk_id, grup_transaksi_id, jadwal_id')
              .eq('status', 'paid')
              .in('jadwal_id', sebagian)
              .order('id')
              .range(dari, sampai)
          )
          pesananData = hasilPesanan.data
        } else {
          pesananData = hasilRpc.data
        }
      }

      const kapalIds = [...new Set([
        ...daftarJadwal.map((j) => j.kapal_id),
        ...(templateData || []).map((t: any) => t.kapal_id),
      ].filter(Boolean))] as string[]

      const kapalMap = new Map<string, any>()
      if (kapalIds.length > 0) {
        const { data: kapalData } = await supabase.from('kapal').select('*').in('id', kapalIds)
        kapalData?.forEach((k: any) => kapalMap.set(k.id, k))
      }

      const operatorMap = await petaNamaOperator([
        ...daftarJadwal.map((j) => j.operator_id),
        ...(templateData || []).map((t: any) => t.operator_id),
      ])

      const pesananPerJadwal = new Map<string, any[]>()
      pesananData.forEach((p) => {
        if (!p.jadwal_id) return
        if (!pesananPerJadwal.has(p.jadwal_id)) pesananPerJadwal.set(p.jadwal_id, [])
        pesananPerJadwal.get(p.jadwal_id)!.push(p)
      })

      const hasil: LaporanPerJam[] = daftarJadwal.map((j) => {
        const dataKapal = kapalMap.get(j.kapal_id)
        const rincian = keDaftarManifest(pesananPerJadwal.get(j.id) || [])
        return {
          kunci: `jadwal-${j.id}`,
          jam: String(j.jam_berangkat).substring(0, 5),
          total_terjual: rincian.length,
          rincian,
          nama_kapal: dataKapal?.nama || '-',
          nomor_voy: j.nomor_voy || dataKapal?.nomor_voy || '-',
          operator: operatorMap.get(String(j.operator_id || '')) || '-',
          nama_kapten: dataKapal?.nama_kapten || '-',
          nama_abk: dataKapal?.nama_abk || [],
          pelabuhan_asal: j.pelabuhan_asal || j.rute_asal || lokasi,
          pelabuhan_tujuan: j.pelabuhan_tujuan || j.rute_tujuan || '-',
        }
      })

      // Jam dari template yang belum punya baris jadwal tetap tampil kosong.
      const sudahAda = new Set(hasil.map((h) => `${h.jam}|${h.pelabuhan_tujuan}`))
      ;(templateData || []).forEach((t: any) => {
        if (!beroperasiPada(tanggal, t.hari_operasi)) return
        const jam = String(t.jam_berangkat).substring(0, 5)
        const pelabuhanTujuan = t.pelabuhan_tujuan || t.rute_tujuan || '-'
        if (sudahAda.has(`${jam}|${pelabuhanTujuan}`)) return
        sudahAda.add(`${jam}|${pelabuhanTujuan}`)
        const dataKapal = kapalMap.get(t.kapal_id)
        hasil.push({
          kunci: `template-${jam}-${t.rute_tujuan || '-'}`,
          jam,
          total_terjual: 0,
          rincian: [],
          nama_kapal: dataKapal?.nama || '-',
          nomor_voy: dataKapal?.nomor_voy || '-',
          operator: operatorMap.get(String(t.operator_id || '')) || '-',
          nama_kapten: dataKapal?.nama_kapten || '-',
          nama_abk: dataKapal?.nama_abk || [],
          pelabuhan_asal: t.pelabuhan_asal || t.rute_asal || lokasi,
          pelabuhan_tujuan: pelabuhanTujuan,
        })
      })

      setLaporan(hasil.sort((a, b) => a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal)))
      setLoading(false)
    }
    fetchData()
  }, [profile, tanggal, lokasi])

  const handlePrint = () => { setTimeout(() => window.print(), 100) }

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam > jamSekarang)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam <= jamSekarang)

  const kunciAktif = expandedKunci && laporan.some(l => l.kunci === expandedKunci) ? expandedKunci : null
  const rincianAktif = kunciAktif ? laporan.find(l => l.kunci === kunciAktif) ?? null : null

  const tanggalFormatHeader = new Date(tanggal).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })

  const totalDewasa = rincianAktif ? rincianAktif.rincian.filter(p => !p.is_balita).length : 0;
  const totalBalita = rincianAktif ? rincianAktif.rincian.filter(p => p.is_balita).length : 0;
  // ANAK (> 3 th): bayar penuh & punya kursi sendiri — dihitung terpisah.
  const totalAnak = rincianAktif ? rincianAktif.rincian.filter(p => !p.is_balita && p.is_anak).length : 0;
  const rekapAktif = rincianAktif ? rekapManifest(rincianAktif.rincian) : null;

  const dataUrut = rincianAktif ? urutkanManifest(rincianAktif.rincian) : []
  // 25 baris/halaman: baris cetak dirapatkan (line-height 1.35 di CSS print)
  // supaya tabel + blok tanda tangan yang menempel di dasar lembar halaman
  // terakhir tetap muat di satu lembar A4.
  const barisPerHalaman = 25
  const halamanData: BarisManifest[][] = []

  for (let i = 0; i < dataUrut.length; i += barisPerHalaman) {
    halamanData.push(dataUrut.slice(i, i + barisPerHalaman))
  }
  // Manifest kosong tetap dicetak satu halaman (header + keterangan).
  if (halamanData.length === 0) halamanData.push([])

  const kepalaAktif: KepalaManifest | null = rincianAktif
    ? {
        jam: rincianAktif.jam,
        tanggal: tanggalFormatHeader,
        nama_kapal: rincianAktif.nama_kapal,
        nomor_voy: rincianAktif.nomor_voy,
        operator: rincianAktif.operator,
        pelabuhan_asal: rincianAktif.pelabuhan_asal,
        pelabuhan_tujuan: rincianAktif.pelabuhan_tujuan,
        nama_kapten: rincianAktif.nama_kapten,
        nama_abk: rincianAktif.nama_abk,
        daerah: lokasi || rincianAktif.pelabuhan_asal,
      }
    : null

  const handleKembali = () => {
    if (isSuperadmin) {
      router.push('/superadmin/pusat-kontrol')
    } else {
      router.push('/login')
    }
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: A4 portrait; margin: 15mm 15mm 20mm 15mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          html, body { height: auto !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; }
          table { font-size: 11px !important; width: 100%; border-collapse: collapse; }
          /* line-height dirapatkan: teks tabel 11px tidak butuh 20px, sehingga
             25 baris + blok tanda tangan di dasar lembar muat 1 lembar A4. */
          th, td { padding: 3px 6px !important; line-height: 1.35; }
          tr { page-break-inside: avoid; }
          /* Lembar cetak: A4 297mm - margin 15mm atas - 20mm bawah = 262mm.
             Tinggi dipatok 250mm (bukan min-height: 100vh) supaya tiap blok
             TIDAK meluber ke lembar kosong berikutnya; nomor halaman
             ("1", "2", ...) jadi konsisten di tiap lembar. */
          .page-break { page-break-after: always; break-after: page; position: relative; height: 250mm; box-sizing: border-box; }
          .page-break:last-child { page-break-after: auto; break-after: auto; }
          .nomor-halaman { position: absolute; bottom: 0; left: 0; right: 0; text-align: center; font-size: 12px; color: #000; }
        }
      `}} />

      <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden print:hidden">
        {!kunciAktif ? (
          <>
            <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
              <div className="max-w-md mx-auto">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h1 className="text-xl font-bold text-gray-900 leading-tight">Laporan Syahbandar {singkatLokasi(lokasi)}</h1>
                    <p className="text-sm text-gray-600 mt-0.5">{tanggalFormatHeader}</p>
                  </div>
                  <button onClick={handleKembali} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                    &larr; Kembali
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div>
                    <label htmlFor="lokasi" className="block text-xs font-bold text-gray-700 mb-1">Pelabuhan</label>
                    <select id="lokasi" value={lokasi} onChange={(e) => setLokasi(e.target.value)} className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500">
                      {pilihanLokasi(lokasiList, lokasi).map((lok) => (
                        <option key={lok} value={lok}>{lok}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="tanggal" className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal</label>
                    <input id="tanggal" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500" />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto w-full p-4">
              <div className="max-w-md mx-auto space-y-6">
                <div>
                  <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">OPEN SCHEDULE</h2>
                  {laporanBelumClosed.length === 0 ? (
                    <div className="bg-white p-4 rounded-lg border border-gray-200 text-center shadow-sm">
                      <p className="text-gray-500 text-xs">Belum ada jadwal open.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {laporanBelumClosed.map((l) => (
                        <div key={l.kunci} className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-sm">
                          <button
                            onClick={() => setExpandedKunci(l.kunci)}
                            className="w-full px-3 py-2 flex justify-between items-center hover:bg-gray-50 transition"
                          >
                            <div className="text-left">
                              <p className="font-bold text-xs text-gray-900">Jam {l.jam}</p>
                              <p className="text-[10px] text-gray-600">{l.nama_kapal}</p>
                              <p className="text-[10px] text-gray-500">{l.pelabuhan_asal} → {l.pelabuhan_tujuan}</p>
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
                  <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">CLOSING SCHEDULE</h2>
                  {laporanSudahClosed.length === 0 ? (
                    <div className="bg-white p-4 rounded-lg border border-gray-200 text-center shadow-sm">
                      <p className="text-gray-500 text-xs">Belum ada jadwal closing.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {laporanSudahClosed.map((l) => (
                        <div key={l.kunci} className="bg-white rounded-lg border border-gray-200 shadow-sm">
                          <button
                            onClick={() => setExpandedKunci(l.kunci)}
                            className="w-full px-3 py-2 flex justify-between items-center hover:bg-gray-50 transition"
                          >
                            <div className="text-left">
                              <p className="font-bold text-xs text-gray-900">Jam {l.jam}</p>
                              <p className="text-[10px] text-gray-600">{l.nama_kapal}</p>
                              <p className="text-[10px] text-gray-500">{l.pelabuhan_asal} → {l.pelabuhan_tujuan}</p>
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
                  <p className="text-sm text-gray-600 mt-0.5">Jam {rincianAktif?.jam || '-'} - {tanggalFormatHeader}</p>
                </div>
                <button onClick={() => setExpandedKunci(null)} className="text-xs bg-red-50 text-red-600 hover:bg-red-100 px-3 py-1.5 rounded border border-red-200 font-bold">
                  Tutup
                </button>
              </div>
            </div>

            <div className="flex-shrink-0 bg-blue-50 p-4 border-b border-blue-200">
              <div className="max-w-md mx-auto text-[11px] grid grid-cols-[110px_10px_1fr] gap-y-1.5 text-gray-700">
                <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
                <span>Pelabuhan Asal</span><span>:</span><span>{rincianAktif?.pelabuhan_asal || '-'}</span>
                <span>Pelabuhan Tujuan</span><span>:</span><span>{rincianAktif?.pelabuhan_tujuan || '-'}</span>
                <span>Kapal</span><span>:</span><span className="font-medium text-gray-900">{rincianAktif?.nama_kapal}</span>
                <span>Nomor Voy</span><span>:</span><span>{rincianAktif?.nomor_voy || '-'}</span>
                <span>Operator</span><span>:</span><span>{rincianAktif?.operator || '-'}</span>
                <span className="font-medium">Nama Kapten</span><span>:</span><span>{rincianAktif?.nama_kapten || '-'}</span>
                <span className="font-medium">ABK</span><span>:</span><span className="break-words">{formatDaftarAbk(rincianAktif?.nama_abk)}</span>
                <span className="font-bold">Total Penumpang</span><span className="font-bold">:</span><span className="font-bold">{rincianAktif?.total_terjual} Orang</span>
                <span /><span />
                <span className="text-[10px] text-gray-600">
                  Dewasa (P) = {rekapAktif?.dewasaP ?? 0} / Dewasa (L) = {rekapAktif?.dewasaL ?? 0}
                  {' / '}Anak &gt; 3Th = {rekapAktif?.anak ?? totalAnak} / Anak &lt; 3Th = {totalBalita}
                  {rekapAktif && rekapAktif.belumDiisi > 0 ? ` / Belum diisi = ${rekapAktif.belumDiisi} orang` : ''}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto w-full">
              <div className="max-w-md mx-auto">
                <TabelManifestLayar baris={dataUrut} bolehLihatNik={isSuperadmin} />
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
      </div>

      {rincianAktif && kepalaAktif && (
        <div className="hidden print:block w-full">
          {halamanData.map((halaman, pageIdx) => (
            <div key={pageIdx} className="page-break">
              <BlokCetakManifest
                kepala={kepalaAktif}
                halaman={halaman}
                total={rincianAktif.total_terjual}
                totalDewasa={totalDewasa}
                totalDewasaP={rekapAktif?.dewasaP ?? 0}
                totalDewasaL={rekapAktif?.dewasaL ?? 0}
                totalAnak={totalAnak}
                totalBalita={totalBalita}
                nomorHalaman={pageIdx + 1}
                jumlahHalaman={halamanData.length}
                mulaiNo={pageIdx * barisPerHalaman + 1}
                tampilkanNik
              />
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export default function SyahbandarSuperadminPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <SyahbandarContent />
    </Suspense>
  )
}

