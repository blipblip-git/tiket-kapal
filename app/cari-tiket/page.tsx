'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { kunciRuteJadwal, sinkronJadwalHarian } from '@/lib/jadwalHarian'
import {
  ambilInfoPerjalanan,
  ambilPemakaianKursi,
  intervalBentrok,
  intervalSegmen,
  kunciKeberangkatan,
  SEGMEN_PENUH_DARI,
  SEGMEN_PENUH_SAMPAI,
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

type PemakaianCache = {
  aktif: boolean
  data: Array<{
    nomor_kursi: string
    segmen_dari: number
    segmen_sampai: number
    pesanan_id?: string | null
    keberangkatan_key: string
  }>
}

function CariTiketContent() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [lokasiAktif, setLokasiAktif] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [jadwalList, setJadwalList] = useState<JadwalTampil[]>([])
  
  const [tanggal, setTanggal] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)

  useEffect(() => {
    async function init() {
      // Default tanggal MURNI HARI INI (WITA), tidak loncat ke besok
      const now = new Date()
      const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000))
      const hariIniWITA = witaTime.toISOString().split('T')[0]
      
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

  useEffect(() => {
    if (lokasiAktif && tanggal) {
      loadJadwal(tanggal, lokasiAktif)
    }
  }, [lokasiAktif, tanggal])

  async function loadJadwal(tgl: string, lokasi: string) {
    setIsRefreshing(true)
    
    let filterKapalIds: string[] = []
    if (profile?.role === 'admin_utama') {
      const { data: kapalSaya } = await supabase
        .from('kapal')
        .select('id')
        .eq('operator_id', profile.id)
      
      if (kapalSaya) filterKapalIds = kapalSaya.map(k => k.id)
    }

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

    const { data: kapalData } = await supabase.from('kapal').select('id, nama, kapasitas, status')
    const kapalMap = new Map(kapalData?.map((k) => [k.id, k]) || [])

    const finalList: JadwalTampil[] = []
    
    // --- PERBAIKAN LOGIKA WAKTU WITA (UTC+8) ---
    const now = new Date()
    const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000))
    const hariIniWITA = witaTime.toISOString().split('T')[0]
    const jamSekarangWITA = witaTime.getUTCHours()
    const menitSekarangWITA = witaTime.getUTCMinutes()

    if (jadwalData) {
      // Cache per keberangkatan (kapal|tanggal|jam) supaya tidak query berulang
      // untuk rute-rute yang berangkat bersamaan.
      const cacheInfo = new Map<string, { kunci: string; kunciLama: string[]; urutan: Map<string, number> | null }>()
      const cachePakai = new Map<string, PemakaianCache>()

      for (const j of jadwalData) {
        const kapal = kapalMap.get(j.kapal_id)
        if (!kapal) continue
        // Kapal yang sudah dinonaktifkan/dihapus tidak boleh muncul di pencarian,
        // walaupun masih ada baris jadwal lama yang tertinggal.
        if (String((kapal as { status?: string }).status || 'aktif') === 'nonaktif') continue

        const infoSegmen = {
          kapal_id: j.kapal_id,
          tanggal: tgl,
          jam_berangkat: j.jam_berangkat,
          rute_asal: j.rute_asal,
          rute_tujuan: j.rute_tujuan,
        }
        const kunciAwal = kunciKeberangkatan(infoSegmen)

        let info = cacheInfo.get(kunciAwal)
        if (!info) {
          info = await ambilInfoPerjalanan(supabase, infoSegmen)
          cacheInfo.set(kunciAwal, info)
        }
        const kunci = info.kunci
        const urutan = info.urutan

        let pakai = cachePakai.get(kunci)
        if (!pakai) {
          pakai = await ambilPemakaianKursi(supabase, [kunci, ...info.kunciLama])
          cachePakai.set(kunci, pakai)
        }

        let total = kapal.kapasitas || 0
        let terisi = 0
        let hold = 0

        if (pakai.aktif) {
          // Kursi terpakai = yang intervalnya beririsan dengan rute ini saja.
          // Kunci lama (per jam) dianggap mengunci seluruh perjalanan agar tiket
          // lama tidak bisa oversold setelah pengelompokan trip lintas jam.
          const { dari, sampai } = intervalSegmen(infoSegmen, urutan)
          const terpakai = new Set<string>()
          pakai.data.forEach((p) => {
            const kunciBaru = String(p.keberangkatan_key || '') === kunci
            const dariPakai = kunciBaru ? Number(p.segmen_dari) : SEGMEN_PENUH_DARI
            const sampaiPakai = kunciBaru ? Number(p.segmen_sampai) : SEGMEN_PENUH_SAMPAI
            if (intervalBentrok(dariPakai, sampaiPakai, dari, sampai)) {
              // ID pesanan tidak lagi dibaca publik; kunci unik per kursi+trip
              // tetap cukup untuk menghitung jumlah kursi terpakai.
              terpakai.add(`${p.nomor_kursi}|${p.keberangkatan_key}`)
            }
          })
          terisi = terpakai.size
        } else {
          const { data: kursiData } = await supabase.from('kursi').select('status').eq('jadwal_id', j.id)
          total = kursiData?.length || 0
          terisi = kursiData?.filter((k) => k.status === 'terisi').length || 0
          hold = kursiData?.filter((k) => k.status === 'hold').length || 0
        }

        const [jamB, menitB] = j.jam_berangkat.split(':').map(Number);

        let status_waktu: 'lewat' | 'sekarang' = 'sekarang'
        
        if (tgl === hariIniWITA) {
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
              <p className="text-sm text-gray-600 mt-0.5">Petugas {lokasiAktif} : {profile.nama}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => loadJadwal(tanggal, lokasiAktif)}
                disabled={isRefreshing || !tanggal || !lokasiAktif}
                title="Muat ulang jadwal"
                aria-label="Muat ulang jadwal"
                className="text-xs text-gray-700 bg-white px-2 py-1.5 rounded border border-gray-300 hover:bg-gray-100 mt-1 disabled:opacity-50"
              >
                <span className="inline-flex items-center justify-center w-4 h-4">
                  {isRefreshing ? (
                    <SpinWarna ukuran={16} />
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  )}
                </span>
              </button>
              <button onClick={() => router.push('/dashboard/keberangkatan')} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                &larr; Kembali
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal Keberangkatan</label>
            <input
              type="date"
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500"
            />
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
                      {j.rute_asal} - {j.rute_tujuan}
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