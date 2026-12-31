'use client'

import { useEffect, useState, useRef, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { cocokOperator } from '@/lib/tenant'
import { muatRutePemilik, urutkanRute, ujungRute, type RuteKapal } from '@/lib/rute'
import { singkatLokasi, singkatRute, urutkanLokasi } from '@/lib/lokasi'
import { ambilSemua, ambilSemuaIn } from '@/lib/ambilSemua'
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
import SpinWarna from '@/components/SpinWarna'
import MemuatPenuh from '@/components/MemuatPenuh'

type LaporanPerKeberangkatan = {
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

type JadwalManifest = {
  id?: string
  jam_berangkat: string
  rute_asal: string
  rute_tujuan: string
  pelabuhan_asal?: string | null
  pelabuhan_tujuan?: string | null
  nomor_voy?: string | null
  kapal_id: string | null
  operator_id?: string | null
}

type KapalManifest = {
  id: string
  nama: string | null
  nama_kapten: string | null
  nama_abk: string[] | null
  nomor_voy?: string | null
  operator_id: string | null
}

function ManifestSuperadminContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // TIDAK ada daerah bawaan: tanpa ?lokasi= halaman menampilkan daftar SEMUA
  // rute milik penyewa, supaya manifest tidak selalu jatuh ke Tarakan.
  const lokasi = (searchParams.get('lokasi') || '').trim()
  const tujuan = (searchParams.get('tujuan') || '').trim()
  const operatorIdParam = searchParams.get('operator') || ''

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [laporan, setLaporan] = useState<LaporanPerKeberangkatan[]>([])
  const [ruteList, setRuteList] = useState<RuteKapal[]>([])
  const [ruteLoading, setRuteLoading] = useState(true)
  const [tanggal, setTanggal] = useState(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    return new Date(today.getTime() - offset).toISOString().split('T')[0]
  })
  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)
  // Auto-refresh: manifest ditarik ulang tiap 20 detik tanpa kedip
  // "MemuatPenuh", supaya jam boarding hasil scan petugas langsung kelihatan.
  const [versiMuat, setVersiMuat] = useState(0)
  const diamRef = useRef(false)

  useEffect(() => {
    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) { router.push('/superadmin'); return }
      setProfile(p)
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    async function muatRute() {
      if (!profile) return
      const daftarRute = await muatRutePemilik(profile)
      setRuteList(urutkanRute(daftarRute))
      setRuteLoading(false)
    }
    muatRute()
  }, [profile])

  useEffect(() => {
    async function fetchData() {
      if (!profile) return
      if (!lokasi) {
        setLaporan([])
        setLoading(false)
        return
      }
      // Auto-refresh berjalan diam-diam: jangan tampilkan MemuatPenuh penuh layar.
      const diam = diamRef.current
      diamRef.current = false
      if (!diam) setLoading(true)

      let targetOperatorId = operatorIdParam
      if (profile.role !== 'superadmin') {
        targetOperatorId = profile.operator_id || profile.id
      }

      // 1. Jadwal pada tanggal & pelabuhan asal yang dipilih.
      let queryJadwal = supabase
        .from('jadwal')
        .select('*')
        .eq('tanggal', tanggal)
        .eq('rute_asal', lokasi)
      if (tujuan) queryJadwal = queryJadwal.eq('rute_tujuan', tujuan)
      const { data: jadwalData } = await ambilSemua<any>((dari, sampai) =>
        queryJadwal.order('id').range(dari, sampai)
      )
      const daftarJadwal = (jadwalData || []) as unknown as JadwalManifest[]

      // 2. Ambil data kapal lebih dulu: nama/kapten + pemilik untuk data lama
      //    (jadwal.operator_id bisa NULL, jadi pemilik dilihat dari kapal).
      const semuaKapalIds = [...new Set(
        daftarJadwal.map((j) => j.kapal_id).filter(Boolean) as string[]
      )]
      const kapalMap = new Map<string, KapalManifest>()
      if (semuaKapalIds.length > 0) {
        const { data: kapalData } = await supabase.from('kapal').select('*').in('id', semuaKapalIds)
        ;(kapalData || []).forEach((k: KapalManifest) => kapalMap.set(k.id, k))
      }
      const petaOperatorKapal = new Map<string, string | null>()
      kapalMap.forEach((k, id) => petaOperatorKapal.set(id, k.operator_id || null))

      const jadwalFiltered = daftarJadwal.filter((j) =>
        cocokOperator(j, targetOperatorId, petaOperatorKapal)
      )

      // 3. Pesanan lewat RPC manifest (SECURITY DEFINER): admin penyewa tidak
      //    selalu punya hak SELECT langsung ke tabel pesanan.
      const idJadwal = jadwalFiltered.map((j) => j.id).filter(Boolean) as string[]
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

      const operatorMap = await petaNamaOperator(jadwalFiltered.map((j) => j.operator_id))

      const pesananPerJadwal = new Map<string, any[]>()
      pesananData.forEach((p) => {
        if (!p.jadwal_id) return
        if (!pesananPerJadwal.has(p.jadwal_id)) pesananPerJadwal.set(p.jadwal_id, [])
        pesananPerJadwal.get(p.jadwal_id)!.push(p)
      })

      // Satu manifest = satu kapal + satu rute + satu jam. Jangan digabung
      // hanya karena jamnya sama: Tarakan 11:00 bisa punya beberapa kapal/tujuan.
      const grouped: { [key: string]: LaporanPerKeberangkatan } = {}

      function kunciManifest(jadwal: JadwalManifest): string {
        const jam = String(jadwal.jam_berangkat || '').substring(0, 5)
        return `${jam}|${jadwal.kapal_id || '-'}|${jadwal.rute_asal || '-'}|${jadwal.rute_tujuan || '-'}`
      }

      function pastikanGrup(jadwal: JadwalManifest): LaporanPerKeberangkatan {
        const kunci = kunciManifest(jadwal)
        const dataKapal = jadwal.kapal_id ? kapalMap.get(jadwal.kapal_id) : null

        if (!grouped[kunci]) {
          grouped[kunci] = {
            kunci,
            jam: String(jadwal.jam_berangkat || '').substring(0, 5),
            total_terjual: 0,
            rincian: [],
            nama_kapal: dataKapal?.nama || '-',
            nomor_voy: jadwal.nomor_voy || dataKapal?.nomor_voy || '-',
            operator: operatorMap.get(String(jadwal.operator_id || '')) || '-',
            nama_kapten: dataKapal?.nama_kapten || '-',
            nama_abk: dataKapal?.nama_abk || [],
            pelabuhan_asal: jadwal.pelabuhan_asal || jadwal.rute_asal || lokasi,
            pelabuhan_tujuan: jadwal.pelabuhan_tujuan || jadwal.rute_tujuan || '-',
          }
        }

        return grouped[kunci]
      }

      // Jadwal tetap tampil walau belum ada penjualan.
      jadwalFiltered.forEach((jadwal) => {
        pastikanGrup(jadwal)
      })

      jadwalFiltered.forEach((jadwal) => {
        const group = pastikanGrup(jadwal)
        const rincian = keDaftarManifest(pesananPerJadwal.get(String(jadwal.id)) || [])
        group.rincian.push(...rincian)
        group.total_terjual += rincian.length
      })

      setLaporan(
        Object.values(grouped).sort((a, b) =>
          a.jam.localeCompare(b.jam) ||
          a.nama_kapal.localeCompare(b.nama_kapal) ||
          a.pelabuhan_tujuan.localeCompare(b.pelabuhan_tujuan)
        )
      )
      setLoading(false)
    }
    fetchData()
  }, [profile, tanggal, lokasi, tujuan, operatorIdParam, versiMuat])

  // Tarik ulang manifest tiap 20 detik (hanya saat tab terlihat) supaya jam
  // boarding yang baru di-scan petugas muncul tanpa reload manual.
  useEffect(() => {
    const jam = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      diamRef.current = true
      setVersiMuat((v) => v + 1)
    }, 20000)
    return () => clearInterval(jam)
  }, [])

  const handlePrint = () => { setTimeout(() => window.print(), 100) }

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  const urlManifest = (asal: string, tuj = '') =>
    `/superadmin/pusat-kontrol/admin/manifest?lokasi=${encodeURIComponent(asal)}${
      tuj ? `&tujuan=${encodeURIComponent(tuj)}` : ''
    }${operatorIdParam ? `&operator=${encodeURIComponent(operatorIdParam)}` : ''}`

  const daftarDaerah = urutkanLokasi(ujungRute(ruteList))

  // Tanpa ?lokasi= -> tampilkan SEMUA daerah milik penyewa (bukan default Tarakan).
  if (!lokasi) {
    return (
      <div className="min-h-screen bg-gray-50 p-4 md:p-6">
        <div className="max-w-md mx-auto bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="flex justify-between items-start gap-2 px-4 py-3 border-b border-gray-200">
            <div>
              <h1 className="text-xl font-bold text-gray-900">Manifest Kapal</h1>

            </div>
            <button onClick={() => router.push('/laporan-penjualan-admin?menu=manifest')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200">
              &larr; Kembali
            </button>
          </div>
          <div className="p-4 space-y-2">
            {ruteLoading ? (
              <div className="flex justify-center py-4"><SpinWarna ukuran={28} teks="Memuat rute..." /></div>
            ) : daftarDaerah.length === 0 ? (
              <p className="p-4 text-center text-xs text-gray-600">
                Belum ada rute terdaftar. Input rute di Manajemen Jadwal atau Master Rute dulu.
              </p>
            ) : (
              daftarDaerah.map((daerah) => (
                <button
                  key={daerah}
                  onClick={() => router.push(urlManifest(daerah))}
                  className="w-full text-left p-3 rounded-lg border-2 border-gray-200 hover:border-blue-400 hover:bg-blue-50 transition"
                >
                  <p className="text-sm font-bold text-gray-900">Manifest {singkatLokasi(daerah)}</p>
                  <p className="text-[11px] text-gray-600">Semua keberangkatan dari {singkatLokasi(daerah)}</p>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    )
  }

  const ruteAktif = tujuan
    ? ruteList.find((r) => r.rute_asal === lokasi && r.rute_tujuan === tujuan)
    : null
  const kunciRuteAktif = ruteAktif ? `${ruteAktif.rute_asal}|${ruteAktif.rute_tujuan}` : ''

  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam > jamSekarang)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam <= jamSekarang)

  const rincianAktif = expandedKunci ? laporan.find(l => l.kunci === expandedKunci) : null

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

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          /* Kata "portrait" ditulis eksplisit: kalau hanya "A4", Chrome memakai
             orientasi terakhir dari dialog cetak (landscape sisa laporan
             gabungan/fee), sehingga manifest admin tercetak landscape dan blok
             tanda tangan (.page-break 250mm) terlempar ke halaman 2.
             Syahbandar & petugas memakai orientasi yang sama (portrait). */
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
        {!expandedKunci ? (
          <>
            <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
              <div className="max-w-md mx-auto">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h1 className="text-xl font-bold text-gray-900 leading-tight">Manifest {singkatLokasi(lokasi)}{tujuan ? ` → ${singkatLokasi(tujuan)}` : ''}</h1>
                    <p className="text-sm text-gray-600 mt-0.5">{tanggalFormatHeader}</p>
                  </div>
                  <button onClick={() => router.push('/laporan-penjualan-admin?menu=manifest')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                    &larr; Kembali
                  </button>
                </div>
                <div className="space-y-2">
                  {ruteList.length > 0 && (
                    <div>
                      <label htmlFor="kunci-rute-aktif" className="block text-xs font-bold text-gray-700 mb-1">Pilih Rute</label>
                      <select id="kunci-rute-aktif"
                        value={kunciRuteAktif}
                        onChange={(e) => {
                          const nilai = e.target.value
                          if (!nilai) {
                            router.replace(urlManifest(lokasi))
                            return
                          }
                          const [asal, tuj] = nilai.split('|')
                          if (asal && tuj) router.replace(urlManifest(asal, tuj))
                        }}
                        className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500"
                      >
                        <option value="">Semua tujuan dari {singkatLokasi(lokasi)}</option>
                        {ruteList.map((r) => (
                          <option key={`${r.rute_asal}|${r.rute_tujuan}`} value={`${r.rute_asal}|${r.rute_tujuan}`}>
                            {singkatRute(r.rute_asal, r.rute_tujuan, ' → ')}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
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
                  <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">JADWAL BELUM CLOSING</h2>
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
                  <h2 className="text-sm font-bold text-gray-800 mb-2 border-b border-gray-300 pb-1">JADWAL SUDAH CLOSING</h2>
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
                <TabelManifestLayar baris={dataUrut} bolehLihatNik={profile?.role === 'superadmin'} />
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

export default function ManifestSuperadminPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <ManifestSuperadminContent />
    </Suspense>
  )
}

