'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getOperatorSession, bolehModePratinjau, type Profile } from '@/lib/supabase'
import { kunciRuteJadwal, sinkronJadwalHarian } from '@/lib/jadwalHarian'
import { ambilKapalOperator, operatorEfektif } from '@/lib/tenant'
import { nomorKursiTerpakaiBanyak, type KursiTerpakaiSegmen } from '@/lib/segmen'
import { tanggalWITA } from '@/lib/hariIni'
import {
  BATAS_JUAL_OFFLINE_BAWAAN,
  ambilBatasJualOffline,
  lewatBatasJualOffline,
  pesanLewatBatasJualOffline,
  tanggalMaksJualOffline,
  tanggalPanjangMaksJualOffline,
} from '@/lib/batasJualOfflineDb'
import { useJagaHari } from '@/lib/useJagaHari'
import { singkatLokasi, singkatRute } from '@/lib/lokasi'
import SpinWarna from '@/components/SpinWarna'
import MemuatPenuh from '@/components/MemuatPenuh'

type JadwalTampil = {
  id: string
  rute_asal: string
  rute_tujuan: string
  jam_berangkat: string
  harga: number
  nama_kapal: string
  kapasitas: number
  kursi_kosong: number
  total_kursi: number
  status_waktu: 'lewat' | 'sekarang'
}

function JualTiketAgenContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isPreview = searchParams.get('preview') === 'true'

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [jadwalList, setJadwalList] = useState<JadwalTampil[]>([])
  
  const [tanggal, setTanggal] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  /** Batas penjualan tiket offline (hari ke depan) milik penyewa ini. */
  const [batasHari, setBatasHari] = useState(BATAS_JUAL_OFFLINE_BAWAAN)
  /** Pesan bila agen memilih tanggal di luar batas penjualan. */
  const [pesanBatas, setPesanBatas] = useState('')

  const [teks, setTeks] = useState({
    judul_jual_tiket: 'Jual Tiket',
  })

  useEffect(() => {
    async function fetchTeks() {
      const { data } = await supabase.from('pengaturan_teks').select('data_teks').eq('role', 'agen').single()
      if (data && data.data_teks) {
        setTeks(data.data_teks as any)
      }
    }
    fetchTeks()
  }, [])

  useEffect(() => {
    const tanggalHariIni = tanggalWITA()

    if (isPreview) {
      // Pratinjau hanya untuk Superadmin yang benar-benar login. Tanpa cek ini,
      // ?preview=true memalsukan profil agen di browser siapa pun sehingga
      // halaman jual tiket terbuka tanpa sesi.
      let dibatalkan = false
      bolehModePratinjau().then((boleh) => {
        if (dibatalkan) return
        if (!boleh) {
          router.replace('/superadmin')
          return
        }
        setProfile({
          id: 'preview',
          nama: 'Mode Pratinjau',
          role: 'agen',
          lokasi: 'Tarakan',
          email: 'preview@superadmin.com',
        } as Profile)
        setTanggal(tanggalHariIni)
        setLoading(false)
      })

      return () => {
        dibatalkan = true
      }
    }

    const sesi = getOperatorSession()
    if (!sesi || sesi.role !== 'agen') {
      router.push('/login')
      return
    }

    // Batas penjualan tiket offline milik penyewa (diatur Admin Utama di
    // /pengaturan). Diambil SEBELUM profil dipasang supaya pemuatan jadwal
    // pertama sudah memakai batas yang benar.
    let dibatalkan = false
    ;(async () => {
      const batas = await ambilBatasJualOffline(await operatorEfektif(sesi))
      if (dibatalkan) return
      setBatasHari(batas)
      setProfile(sesi)
      setTanggal(tanggalHariIni)
      setLoading(false)
    })()

    return () => {
      dibatalkan = true
    }
  }, [router, isPreview])

  useEffect(() => {
    if (tanggal && profile?.lokasi) {
      loadJadwal(tanggal, profile.lokasi)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tanggal, profile, batasHari])

  // Tanggal harus ikut berganti kalau tab dibiarkan terbuka melewati tengah malam.
  useJagaHari({
    saatGantiHari: (tanggalBaru) => setTanggal(tanggalBaru),
    saatAktifKembali: () => {
      if (profile?.lokasi) loadJadwal(tanggalWITA(), profile.lokasi)
    }
  })

  async function loadJadwal(tgl: string, lokasiAgen: string) {
    // Batas penjualan tiket offline (Admin Utama): jadwal di luar batas tidak
    // boleh dimuat/dijual — termasuk kalau tanggal diketik lewat address bar.
    if (lewatBatasJualOffline(tgl, batasHari)) {
      setJadwalList([])
      setIsRefreshing(false)
      setPesanBatas(pesanLewatBatasJualOffline(batasHari))
      return
    }

    setIsRefreshing(true)

    // Agen hanya menjual kapal perusahaannya sendiri. RLS `pesanan_izin`
    // menolak tiket untuk kapal operator lain, jadi jadwal tersebut tidak
    // boleh ikut tampil. Mode pratinjau Superadmin tetap melihat semua.
    const operatorSendiri = isPreview ? null : await operatorEfektif(profile)
    const kapalSendiri = await ambilKapalOperator(operatorSendiri)

    const { jadwal, templateTanpaJadwal } = await sinkronJadwalHarian(supabase, {
      tanggal: tgl,
      ruteAsal: lokasiAgen,
      kapalIds: kapalSendiri,
      operatorFallback: profile?.operator_id || null,
    })

    if (templateTanpaJadwal.length > 0) {
      console.warn(
        'Sebagian template belum punya jadwal:',
        templateTanpaJadwal.map((t) => `${t.rute_asal} → ${t.rute_tujuan} ${t.jam_berangkat}`)
      )
    }

    const jadwalData = jadwal

    let qKapal = supabase.from('kapal').select('id, nama, kapasitas')
    if (kapalSendiri) qKapal = qKapal.in('id', kapalSendiri)
    const { data: kapalData } = await qKapal
    const kapalMap = new Map(kapalData?.map((k) => [k.id, k]) || [])

    const finalList: JadwalTampil[] = []
    
    const now = new Date()
    const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000))
    const hariIniWITA = tanggalWITA(now)
    const jamSekarangWITA = witaTime.getUTCHours()
    const menitSekarangWITA = witaTime.getUTCMinutes()

    if (jadwalData) {
      const uniqueJadwal = Array.from(
        new Map(jadwalData.map((j) => [kunciRuteJadwal(j), j])).values()
      )

      // Kursi terpakai dihitung SEKALI untuk semua jadwal (hindari N+1: pola
      // lama = 2 permintaan berurutan per jadwal).
      const daftarUntukKursi = uniqueJadwal.filter((j) => kapalMap.has(j.kapal_id))
      const hasilSegmen = await nomorKursiTerpakaiBanyak(
        supabase,
        daftarUntukKursi.map((j) => ({
          kapal_id: j.kapal_id,
          tanggal: String(j.tanggal || tgl),
          jam_berangkat: j.jam_berangkat,
          rute_asal: j.rute_asal,
          rute_tujuan: j.rute_tujuan,
        }))
      )

      const petaSegmen = new Map<string, KursiTerpakaiSegmen>()
      daftarUntukKursi.forEach((j, i) => petaSegmen.set(kunciRuteJadwal(j), hasilSegmen[i]))

      for (const j of uniqueJadwal) {
        const kapal = kapalMap.get(j.kapal_id)
        if (!kapal) continue

        // Kursi terpakai dihitung per potongan jalan (segmen), bukan seluruh kursi jadwal.
        const segmen = petaSegmen.get(kunciRuteJadwal(j))

        let total = kapal.kapasitas || 0
        let terisi = 0
        let hold = 0

        if (segmen?.aktif) {
          terisi = segmen.nomor.size
        } else {
          const { data: kursiData } = await supabase.from('kursi').select('status').eq('jadwal_id', j.id)
          total = kursiData?.length || 0
          terisi = kursiData?.filter((k) => k.status === 'terisi').length || 0
          hold = kursiData?.filter((k) => k.status === 'hold').length || 0
        }

        const [jamB, menitB] = j.jam_berangkat.split(':').map(Number);

        let status_waktu: 'lewat' | 'sekarang' = 'sekarang'
        
        // Tanggal lampau SELALU 'lewat'. Dulu hanya dicek saat tgl === hari ini,
        // sehingga halaman yang masih memegang tanggal kemarin tetap bisa menjual.
        if (tgl < hariIniWITA) {
          status_waktu = 'lewat'
        } else if (tgl === hariIniWITA) {
          const totalMenitBerangkat = (jamB * 60) + menitB;
          const totalMenitSekarang = (jamSekarangWITA * 60) + menitSekarangWITA;
          
          if (totalMenitBerangkat <= totalMenitSekarang) {
            status_waktu = 'lewat'
          }
        }

        finalList.push({
          id: j.id,
          rute_asal: j.rute_asal,
          rute_tujuan: j.rute_tujuan,
          jam_berangkat: j.jam_berangkat,
          harga: j.harga,
          nama_kapal: kapal.nama,
          kapasitas: kapal.kapasitas,
          kursi_kosong: total - terisi - hold,
          total_kursi: total,
          status_waktu,
        })
      }
    }

    finalList.sort((a, b) => a.jam_berangkat.localeCompare(b.jam_berangkat))
    setJadwalList(finalList)
    setIsRefreshing(false)
  }

  function handleJualTiket(jadwalId: string) {
    if (lewatBatasJualOffline(tanggal, batasHari)) {
      setPesanBatas(pesanLewatBatasJualOffline(batasHari))
      return
    }
    if (isPreview) {
      alert('Ini mode pratinjau. Di aplikasi asli, ini akan membuka halaman pilih kursi.')
      return
    }
    router.push(`/agen/loket-jual?jadwal=${jadwalId}`)
  }

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  return (
    <div className="h-[100dvh] bg-gray-50 flex flex-col overflow-hidden">
      
      <div className="flex-shrink-0 bg-white shadow-sm z-10 p-4">
        <div className="max-w-md mx-auto">
          <div className="flex justify-between items-start mb-3">
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-tight">{teks.judul_jual_tiket}</h1>
              <p className="text-sm text-gray-600 mt-0.5">Agen : {singkatLokasi(profile.lokasi)}</p>
            </div>
            <button onClick={() => router.push(isPreview ? '/superadmin/pusat-kontrol/agen' : '/dashboard/agen')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
              &larr; Kembali
            </button>
          </div>

          <div>
            <label htmlFor="tanggal" className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal Keberangkatan</label>
            <input id="tanggal"
              type="date"
              value={tanggal}
              max={tanggalMaksJualOffline(batasHari)}
              onChange={(e) => {
                const tgl = e.target.value
                if (lewatBatasJualOffline(tgl, batasHari)) {
                  setPesanBatas(pesanLewatBatasJualOffline(batasHari))
                  return
                }
                setPesanBatas('')
                setTanggal(tgl)
              }}
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500"
            />
            <p className="text-[11px] text-gray-500 mt-1">
              Maksimal {batasHari} hari kedepan (sampai {tanggalPanjangMaksJualOffline(batasHari)}).
            </p>
            {pesanBatas && <p className="text-[11px] text-red-600 mt-1">{pesanBatas}</p>}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full p-4">
        <div className="max-w-md mx-auto space-y-3">
          
          {isRefreshing && jadwalList.length === 0 && (
            <div className="flex justify-center py-4"><SpinWarna ukuran={28} teks="Memuat jadwal..." /></div>
          )}

          {!isRefreshing && jadwalList.length === 0 && (
            <p className="text-center text-gray-500 py-4 bg-white rounded-lg border border-gray-200 text-sm">
              Tidak ada jadwal untuk tanggal ini.
            </p>
          )}

          {jadwalList.map((j) => {
            const isLewat = j.status_waktu === 'lewat'
            return (
              <div
                key={j.id}
                className={`bg-white p-3 rounded-lg shadow-sm border ${
                  isLewat ? 'border-gray-200 opacity-60' : 'border-gray-200'
                }`}
              >
                {/* Baris 1: jam + rute (kiri), harga (kanan). Harga diberi
                    flex-shrink-0 supaya tidak pernah tertimpa elemen lain. */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`flex-shrink-0 font-bold text-sm leading-tight ${isLewat ? 'text-gray-500' : 'text-gray-900'}`}>
                      {j.jam_berangkat.substring(0,5)}
                    </span>
                    <span className={`truncate text-[10px] font-semibold ${isLewat ? 'text-gray-400' : 'text-blue-800'}`}>
                      {singkatRute(j.rute_asal, j.rute_tujuan)}
                    </span>
                  </div>
                  <div className={`flex-shrink-0 whitespace-nowrap font-bold text-xs ${isLewat ? 'text-gray-400' : 'text-blue-600'}`}>
                    Rp {j.harga.toLocaleString('id-ID')}
                  </div>
                </div>

                {/* Baris 2: nama kapal (kiri) + tombol Jual Tiket kecil (kanan).
                    Tombol setinggi h-6 dan sebaris dengan nama kapal: tidak
                    menimpa harga, tidak melar setinggi kartu, dan turun ke bawah. */}
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className={`min-w-0 truncate font-bold text-xs leading-tight ${isLewat ? 'text-gray-500' : 'text-gray-900'}`}>
                    {j.nama_kapal}
                  </p>
                  {isLewat ? (
                    <span className="flex h-6 flex-shrink-0 items-center rounded bg-gray-200 px-2 text-[9px] font-medium leading-none text-gray-500">
                      Waktu Habis
                    </span>
                  ) : (
                    <button
                      onClick={() => handleJualTiket(j.id)}
                      className="flex h-6 flex-shrink-0 items-center rounded bg-blue-600 px-2 text-[10px] font-bold leading-none text-white shadow-sm transition-colors hover:bg-blue-700"
                    >
                      Jual Tiket
                    </button>
                  )}
                </div>

                {/* Baris 3: sisa kursi */}
                <p className={`mt-0.5 text-[10px] ${isLewat ? 'text-gray-400' : 'text-gray-600'}`}>
                  Sisa kursi: <span className={`font-bold ${isLewat ? 'text-gray-400' : 'text-green-700'}`}>{j.kursi_kosong}</span> / {j.total_kursi}
                </p>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default function JualTiketAgenPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <JualTiketAgenContent />
    </Suspense>
  )
}