'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { kunciRuteJadwal, sinkronJadwalHarian } from '@/lib/jadwalHarian'
import { ambilKapalOperator, operatorEfektif } from '@/lib/tenant'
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
import {
  nomorKursiTerpakaiBanyak,
  type KursiTerpakaiSegmen,
} from '@/lib/segmen'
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

function CariTiketContent() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [lokasiAktif, setLokasiAktif] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [jadwalList, setJadwalList] = useState<JadwalTampil[]>([])
  
  const [tanggal, setTanggal] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  /** Batas penjualan tiket offline (hari ke depan) milik penyewa ini. */
  const [batasHari, setBatasHari] = useState(BATAS_JUAL_OFFLINE_BAWAAN)
  /** Pesan bila petugas memilih tanggal di luar batas penjualan. */
  const [pesanBatas, setPesanBatas] = useState('')

  useEffect(() => {
    async function init() {
      // Default tanggal MURNI HARI INI (WITA), tidak loncat ke besok
      const hariIniWITA = tanggalWITA()

      setTanggal(hariIniWITA)

      let userProfile = getOperatorSession()
      
      if (!userProfile) {
        const adminProfile = await getProfile()
        if (adminProfile && adminProfile.role === 'admin_utama') {
          userProfile = adminProfile
        }
      }

      if (!userProfile) {
        router.push('/login')
        return
      }

      if (userProfile.role !== 'terminal_keberangkatan' && userProfile.role !== 'admin_utama') {
        router.push('/login')
        return
      }

      // Batas penjualan tiket offline (diatur Admin Utama di /pengaturan).
      // Diambil SEBELUM profil & lokasi dipasang supaya pemuatan jadwal
      // pertama sudah memakai batas yang benar.
      setBatasHari(await ambilBatasJualOffline(await operatorEfektif(userProfile)))

      setProfile(userProfile)

      const { data: dbProfile } = await supabase
        .from('profiles')
        .select('lokasi')
        .eq('id', userProfile.id)
        .single()

      if (dbProfile && dbProfile.lokasi) {
        setLokasiAktif(dbProfile.lokasi)
      } else {
        setLokasiAktif(userProfile.lokasi || 'Tarakan')
      }
      
      setLoading(false)
    }
    init()
  }, [router])

  // Tab yang dibiarkan terbuka lewat tengah malam harus pindah ke tanggal baru;
  // kalau tidak, jadwal kemarin tetap tampil dan status "lewat" tidak dihitung.
  useJagaHari({
    saatGantiHari: (tanggalBaru) => setTanggal(tanggalBaru),
    saatAktifKembali: () => {
      if (lokasiAktif) loadJadwal(tanggalWITA(), lokasiAktif)
    }
  })

  async function loadJadwal(tgl: string, lokasi: string) {
    // Batas penjualan tiket offline (Admin Utama): jadwal di luar batas tidak
    // boleh dimuat/dijual — termasuk kalau tanggal diketik lewat address bar.
    if (lewatBatasJualOffline(tgl, batasHari)) {
      setJadwalList([])
      setIsRefreshing(false)
      setPesanBatas(pesanLewatBatasJualOffline(batasHari))
      return
    }

    setIsRefreshing(true)

    // Petugas terminal juga hanya boleh menjual kapal perusahaannya sendiri:
    // RLS menolak INSERT `pesanan` untuk jadwal operator lain. Superadmin tetap
    // melihat semua kapal (operator NULL = tanpa filter).
    const kapalSaya = await ambilKapalOperator(
      profile?.role === 'superadmin' ? null : await operatorEfektif(profile)
    )
    const filterKapalIds = kapalSaya ?? []

    const { jadwal, templateTanpaJadwal } = await sinkronJadwalHarian(supabase, {
      tanggal: tgl,
      ruteAsal: lokasi,
      kapalIds: filterKapalIds,
      operatorFallback: profile?.operator_id || (profile?.role === 'admin_utama' ? profile.id : null),
    })

    if (templateTanpaJadwal.length > 0) {
      // Biasanya terjadi kalau template belum punya harga, atau penulisan jadwal
      // ditolak database. Rute lain tetap ditampilkan.
      console.warn(
        'Sebagian template belum punya jadwal:',
        templateTanpaJadwal.map((t) => `${t.rute_asal} → ${t.rute_tujuan} ${t.jam_berangkat}`)
      )
    }

    // Satu kapal + jam bisa punya beberapa tujuan. Deduplikasi wajib memakai
    // kunci rute lengkap supaya tidak ada tujuan yang saling menimpa.
    const jadwalData = Array.from(
      new Map(jadwal.map((j) => [kunciRuteJadwal(j), j])).values()
    )

    let qKapal = supabase.from('kapal').select('id, nama, kapasitas, status')
    if (kapalSaya) qKapal = qKapal.in('id', kapalSaya)
    const { data: kapalData } = await qKapal
    const kapalMap = new Map(kapalData?.map((k) => [k.id, k]) || [])

    const finalList: JadwalTampil[] = []
    
    // --- LOGIKA WAKTU WITA (UTC+8) ---
    // Tanggal hari ini SELALU dari lib/hariIni, bukan hitungan lokal, supaya
    // tab yang dibiarkan terbuka lewat tengah malam tidak memakai tanggal lama.
    const now = new Date()
    const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000))
    const hariIniWITA = tanggalWITA(now)
    const jamSekarangWITA = witaTime.getUTCHours()
    const menitSekarangWITA = witaTime.getUTCMinutes()

    if (jadwalData) {
      // Kursi terpakai dihitung SEKALI untuk semua jadwal. Pola lama = 2
      // permintaan per keberangkatan (cache hanya menolong rute yang berangkat
      // pada jam yang sama), sehingga jam sibuk bisa menembak ratusan permintaan.
      const daftarKursi = jadwalData.filter((j) => {
        const kapal = kapalMap.get(j.kapal_id)
        if (!kapal) return false
        // Kapal nonaktif tetap disaring di loop di bawah; tidak perlu dihitung.
        return String((kapal as { status?: string }).status || 'aktif') !== 'nonaktif'
      })

      const hasilKursi = await nomorKursiTerpakaiBanyak(
        supabase,
        daftarKursi.map((j) => ({
          kapal_id: j.kapal_id,
          tanggal: tgl,
          jam_berangkat: j.jam_berangkat,
          rute_asal: j.rute_asal,
          rute_tujuan: j.rute_tujuan,
        }))
      )

      const petaKursi = new Map<string, KursiTerpakaiSegmen>()
      daftarKursi.forEach((j, i) => petaKursi.set(String(j.id), hasilKursi[i]))

      for (const j of jadwalData) {
        const kapal = kapalMap.get(j.kapal_id)
        if (!kapal) continue
        // Kapal yang sudah dinonaktifkan/dihapus tidak boleh muncul di pencarian,
        // walaupun masih ada baris jadwal lama yang tertinggal.
        if (String((kapal as { status?: string }).status || 'aktif') === 'nonaktif') continue

        const pakai = petaKursi.get(String(j.id))

        let total = kapal.kapasitas || 0
        let terisi = 0
        let hold = 0

        if (pakai?.aktif) {
          // Kursi terpakai = yang intervalnya beririsan dengan rute ini saja.
          // Kunci lama (per jam) dianggap mengunci seluruh perjalanan agar tiket
          // lama tidak bisa oversold setelah pengelompokan trip lintas jam.
          terisi = pakai.nomor.size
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

  // Muat jadwal setiap kali lokasi/tanggal siap. Efek ini sengaja diletakkan
  // SETELAH loadJadwal dideklarasikan supaya aturan react-hooks/immutability
  // tidak menganggap fungsinya dipakai sebelum dideklarasikan.
  useEffect(() => {
    if (lokasiAktif && tanggal) {
      loadJadwal(tanggal, lokasiAktif)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lokasiAktif, tanggal, batasHari])

  function handleJualTiket(jadwalId: string) {
    if (lewatBatasJualOffline(tanggal, batasHari)) {
      setPesanBatas(pesanLewatBatasJualOffline(batasHari))
      return
    }
    router.push(`/loket-jual?jadwal=${jadwalId}&mode=terminal`)
  }

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  return (
    <div className="h-[100dvh] bg-gray-50 flex flex-col overflow-hidden">
      
      {/* HEADER & FILTER TANGGAL */}
      <div className="flex-shrink-0 bg-white shadow-sm z-10 p-4">
        <div className="max-w-md mx-auto">
          <div className="flex justify-between items-start mb-3">
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-tight">Jual Tiket</h1>
              <p className="text-sm text-gray-600 mt-0.5">Petugas {singkatLokasi(lokasiAktif)} : {profile.nama}</p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => router.push('/dashboard/keberangkatan')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                &larr; Kembali
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="tanggal-keberangkatan" className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal Keberangkatan</label>
            <input
              id="tanggal-keberangkatan"
              name="tanggal"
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

      {/* DAFTAR JADWAL */}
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

export default function CariTiketPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <CariTiketContent />
    </Suspense>
  )
}