'use client'

import { useState, useEffect, useRef, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { KOORDINAT_KOTA, RADIUS_DETEKSI_KM, jarakKm } from '@/lib/geo'
import MemuatPenuh from '@/components/MemuatPenuh'

// Cadangan kalau tabel master_kota belum bisa dibaca.
type KotaRute = { nama_kota: string; singkatan: string }

// Status deteksi lokasi: supaya pembeli tahu apa yang sedang terjadi kalau
// GPS tidak langsung memberi titik (mis. izin ditolak atau di dalam gedung).
type StatusLokasi = 'idle' | 'mencari' | 'sukses' | 'jauh' | 'ditolak' | 'gagal'

const DAFTAR_KOTA_CADANGAN: KotaRute[] = [
  { nama_kota: 'Berau', singkatan: 'BRU' },
  { nama_kota: 'Bunyu', singkatan: 'BNY' },
  { nama_kota: 'Kabupaten Tanah Tidung', singkatan: 'KTT' },
  { nama_kota: 'Malinau', singkatan: 'MLN' },
  { nama_kota: 'Nunukan', singkatan: 'NNK' },
  { nama_kota: 'Sebatik', singkatan: 'SBK' },
  { nama_kota: 'Sembakung', singkatan: 'SMG' },
  { nama_kota: 'Sungai Nyamuk', singkatan: 'SNK' },
  { nama_kota: 'Tanah Kuning', singkatan: 'TKG' },
  { nama_kota: 'Tanjung Batu', singkatan: 'TJB' },
  { nama_kota: 'Tanjung Selor', singkatan: 'TJS' },
  { nama_kota: 'Tarakan', singkatan: 'TRK' }
]

// Tinggi SERAGAM tiga tombol utama beranda ("Cari Jadwal", "Cek Jadwal Speed
// Hari Ini", "Cek Transaksi / Tiket Anda"). Rumusnya satu supaya ketiganya
// benar-benar sama tinggi di HP maupun desktop:
//   2 x padding vertikal + 1,5 x ukuran huruf
const TINGGI_TOMBOL_BERANDA =
  'h-[calc(2*clamp(8px,1.6vh,14px)+1.5*clamp(13px,2.1vh,16px))]'

// Pintu rahasia "klik 3x judul LintasAir -> /login" untuk petugas/agen.
// Aktif di REAL maupun DEMO. Pintu 3x ke /superadmin di /cek-tiket sudah
// dihapus total (tidak dipakai lagi).

// Koordinat kota & deteksi lokasi otomatis dipusatkan di lib/geo.ts
// (dipakai juga oleh portal Syahbandar).

function BerandaContent() {
  const router = useRouter()
  
  const [asal, setAsal] = useState('')
  const [tujuan, setTujuan] = useState('')
  const [tanggal, setTanggal] = useState('')
  
  const [showAsalModal, setShowAsalModal] = useState(false)
  const [showTujuanModal, setShowTujuanModal] = useState(false)
  const [searchAsal, setSearchAsal] = useState('')
  const [searchTujuan, setSearchTujuan] = useState('')

  // LOGIKA PINTU RAHASIA (KLIK 3X TULISAN LINTASAIR -> LOGIN PETUGAS)
  const klikCount = useRef(0)
  const timerRef = useRef<NodeJS.Timeout | null>(null)

  // Dipakai mouse, trackpad, jari (HP/tablet), dan stylus. Pointer event dipilih
  // supaya tetap terhitung di desktop walau browser sedang menyelesaikan
  // "triple click" (pemilihan teks) atau ada elemen lain yang menyerap klik.
  const handleJudulKlik = () => {
    klikCount.current += 1

    if (timerRef.current) clearTimeout(timerRef.current)

    if (klikCount.current >= 3) {
      klikCount.current = 0
      router.push('/login')
    } else {
      // Jeda 3 detik: cukup longgar untuk klik manual di desktop maupun HP,
      // tapi tetap tidak terpicu oleh pembeli yang mengetuk judul sekali-dua kali.
      timerRef.current = setTimeout(() => {
        klikCount.current = 0
      }, 3000)
    }
  }

  const [daftarKota, setDaftarKota] = useState<KotaRute[]>(DAFTAR_KOTA_CADANGAN)
  const [memuatRute, setMemuatRute] = useState(false)
  const [deteksiLokasi, setDeteksiLokasi] = useState('')
  const [statusLokasi, setStatusLokasi] = useState<StatusLokasi>('idle')
  const [infoJauh, setInfoJauh] = useState('')

  // Dipakai supaya deteksi lokasi tidak menimpa pilihan manual pembeli.
  const asalRef = useRef('')
  const sudahDeteksi = useRef(false)
  const percobaanAkurat = useRef(false)

  // Posisi tombol tukar diukur dari kotak "Dari" dan "Ke" yang sebenarnya.
  // Blok "Dari" lebih tinggi (label + baris "Lokasi anda"/pesan lokasi), jadi
  // titik tengah pembungkus BUKAN titik tengah celah antar kota: dulu tombolnya
  // naik sedikit dan terlihat tidak simetris di desktop maupun HP/tablet.
  const blokRuteRef = useRef<HTMLDivElement | null>(null)
  const kotakAsalRef = useRef<HTMLButtonElement | null>(null)
  const kotakTujuanRef = useRef<HTMLButtonElement | null>(null)
  const [tengahTukar, setTengahTukar] = useState<number | null>(null)

  useEffect(() => {
    const ukur = () => {
      const blok = blokRuteRef.current
      const kotakAsal = kotakAsalRef.current
      const kotakTujuan = kotakTujuanRef.current
      if (!blok || !kotakAsal || !kotakTujuan) return
      const blokRect = blok.getBoundingClientRect()
      const asalRect = kotakAsal.getBoundingClientRect()
      const tujuanRect = kotakTujuan.getBoundingClientRect()
      // Titik tengah celah: antara bawah kotak "Dari" dan atas kotak "Ke".
      setTengahTukar((asalRect.bottom + tujuanRect.top) / 2 - blokRect.top)
    }

    ukur()
    window.addEventListener('resize', ukur)
    window.addEventListener('orientationchange', ukur)

    let pengamat: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && blokRuteRef.current) {
      pengamat = new ResizeObserver(ukur)
      pengamat.observe(blokRuteRef.current)
    }

    return () => {
      window.removeEventListener('resize', ukur)
      window.removeEventListener('orientationchange', ukur)
      pengamat?.disconnect()
    }
    // Diukur ulang saat tinggi blok berubah (pesan lokasi muncul / layar berubah).
  }, [statusLokasi, infoJauh, asal, tujuan, memuatRute])

  useEffect(() => {
    asalRef.current = asal
  }, [asal])

  // Rute online WAJIB sama persis dengan Master Rute (master_kota), karena
  // template jadwal menyimpan rute_asal/tujuan memakai nama_kota.
  const muatRute = async () => {
    setMemuatRute(true)
    try {
      const { data } = await supabase
        .from('master_kota')
        .select('nama_kota, singkatan')
        .order('nama_kota')

      if (data && data.length > 0) {
        const unik = new Map<string, KotaRute>()
        data.forEach((k: any) => {
          const nama = (k.nama_kota || '').trim()
          if (!nama || unik.has(nama)) return
          unik.set(nama, { nama_kota: nama, singkatan: (k.singkatan || '').trim() })
        })
        const hasil = Array.from(unik.values()).sort((a, b) => a.nama_kota.localeCompare(b.nama_kota))
        if (hasil.length > 0) setDaftarKota(hasil)
      }
    } finally {
      setMemuatRute(false)
    }
  }

  useEffect(() => {
    muatRute()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // DETEKSI LOKASI OTOMATIS -> isi kolom "Dari" dengan kota terdekat.
  //
  // Dua tahap supaya tidak gagal di HP:
  //   1) lokasi jaringan (tanpa GPS presisi) — cepat, tetap akurat beberapa km,
  //      cukup untuk radius 25 km;
  //   2) kalau percobaan pertama timeout (khas di dalam gedung), coba sekali
  //      lagi dengan GPS presisi dan batas waktu lebih longgar.
  // Kegagalan tidak lagi diam: status ditampilkan di bawah kolom "Dari".
  function deteksiLokasiOtomatis() {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setStatusLokasi('gagal')
      return
    }
    if (daftarKota.length === 0) return

    setStatusLokasi('mencari')

    const terapkan = (pos: GeolocationPosition) => {
      // Pembeli sudah memilih kota sendiri -> jangan ditimpa.
      if (asalRef.current) {
        setStatusLokasi('idle')
        return
      }

      let kandidat = ''
      let jarakTerdekat = Number.POSITIVE_INFINITY

      daftarKota.forEach((kota) => {
        const koord = KOORDINAT_KOTA[kota.nama_kota]
        if (!koord) return
        const jarak = jarakKm(pos.coords.latitude, pos.coords.longitude, koord.lat, koord.lng)
        if (jarak < jarakTerdekat) {
          jarakTerdekat = jarak
          kandidat = kota.nama_kota
        }
      })

      if (kandidat && jarakTerdekat <= RADIUS_DETEKSI_KM) {
        setAsal(kandidat)
        setDeteksiLokasi(kandidat)
        setInfoJauh('')
        setStatusLokasi('sukses')
        return
      }

      setInfoJauh(kandidat ? `${kandidat} (±${Math.round(jarakTerdekat)} km)` : '')
      setStatusLokasi('jauh')
    }

    const gagal = (err: GeolocationPositionError) => {
      // Kode 3 = TIMEOUT. Satu kesempatan lagi dengan GPS presisi.
      if (err.code === 3 && !percobaanAkurat.current) {
        percobaanAkurat.current = true
        navigator.geolocation.getCurrentPosition(
          terapkan,
          (err2) => setStatusLokasi(err2.code === 1 ? 'ditolak' : 'gagal'),
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
        )
        return
      }
      setStatusLokasi(err.code === 1 ? 'ditolak' : 'gagal')
    }

    percobaanAkurat.current = false
    navigator.geolocation.getCurrentPosition(terapkan, gagal, {
      enableHighAccuracy: false,
      timeout: 12000,
      maximumAge: 5 * 60 * 1000
    })
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (daftarKota.length === 0) return
    if (sudahDeteksi.current) return

    sudahDeteksi.current = true
    deteksiLokasiOtomatis()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daftarKota])

  // LOGIKA RESET TANGGAL JAM 16.00 WITA
  const getTanggalDefault = () => {
    const now = new Date()
    const witaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000))
    let targetDate = witaTime
    
    // Jika jam 16.00 WITA atau lebih, otomatis maju ke besok
    if (witaTime.getUTCHours() >= 16) {
      targetDate = new Date(witaTime.getTime() + (24 * 60 * 60 * 1000))
    }
    return targetDate.toISOString().split('T')[0]
  }

  useEffect(() => {
    setTanggal(getTanggalDefault())
  }, [])

  const handleTukar = () => {
    const temp = asal
    setAsal(tujuan)
    setTujuan(temp)
    setDeteksiLokasi('')
    setInfoJauh('')
    setStatusLokasi('idle')
  }

  // TOMBOL REFRESH: bersihkan pilihan kembali ke default + muat ulang master rute.
  const handleRefresh = () => {
    setAsal('')
    setTujuan('')
    setSearchAsal('')
    setSearchTujuan('')
    setShowAsalModal(false)
    setShowTujuanModal(false)
    setDeteksiLokasi('')
    setInfoJauh('')
    setTanggal(getTanggalDefault())
    // Refresh = mulai bersih, jadi deteksi lokasi boleh jalan lagi.
    sudahDeteksi.current = true
    deteksiLokasiOtomatis()
    muatRute()
  }

  const handleCari = (e: React.FormEvent) => {
    e.preventDefault()
    if (!asal || !tujuan || !tanggal) {
      alert('Mohon lengkapi Kota Asal, Tujuan, dan Tanggal.')
      return
    }
    if (asal === tujuan) {
      alert('Kota Asal dan Tujuan tidak boleh sama.')
      return
    }
    
    router.push(`/pilih-jadwal?asal=${encodeURIComponent(asal)}&tujuan=${encodeURIComponent(tujuan)}&tanggal=${tanggal}`)
  }

  const handlePilihKota = (kota: string, tipe: 'asal' | 'tujuan') => {
    if (tipe === 'asal') {
      setAsal(kota)
      setDeteksiLokasi('')
      setInfoJauh('')
      setStatusLokasi('idle')
      setShowAsalModal(false)
      setSearchAsal('')
      if (kota === tujuan) setTujuan('')
    } else {
      setTujuan(kota)
      setShowTujuanModal(false)
      setSearchTujuan('')
      if (kota === asal) setAsal('')
    }
  }

  const labelKota = (nama: string) => {
    const kota = daftarKota.find(k => k.nama_kota === nama)
    return kota?.singkatan ? `${kota.nama_kota} / ${kota.singkatan}` : nama
  }

  const filterKota = (search: string) => {
    const q = search.trim().toLowerCase()
    if (!q) return daftarKota
    return daftarKota.filter(k =>
      k.nama_kota.toLowerCase().includes(q) || k.singkatan.toLowerCase().includes(q)
    )
  }

  return (
    <div
      className="beranda-tetap w-full bg-aqua flex flex-col items-center justify-center gap-[clamp(6px,1.3vh,18px)] px-3 sm:px-4 overflow-hidden"
    >
      
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes heartbeat {
          0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.7); }
          50% { transform: scale(1.15); box-shadow: 0 0 0 10px rgba(239, 68, 68, 0); }
          100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        }
        .animate-heartbeat {
          animation: heartbeat 1.5s infinite;
        }

        /* Animasi Cenut-cenut (Tanpa Glow) */
        @keyframes cenut-cenut {
          0% { transform: scale(1); }
          50% { transform: scale(1.3); }
          100% { transform: scale(1); }
        }
        .dot-cenut {
          animation: cenut-cenut 1.2s infinite ease-in-out;
        }
        .dot-delay-1 { animation-delay: 0s; }
        .dot-delay-2 { animation-delay: 0.2s; }
        .dot-delay-3 { animation-delay: 0.4s; }
        .dot-delay-4 { animation-delay: 0.6s; }
        .dot-delay-5 { animation-delay: 0.8s; }
        .dot-delay-6 { animation-delay: 1.0s; }

        /* Beranda satu layar: tidak boleh bergeser naik-turun. Kalau layar
           sangat pendek (HP landscape), barulah boleh digulir agar tidak
           ada isi yang terpotong. */
        .beranda-tetap {
          height: 100vh;   /* cadangan untuk browser lama */
          height: 100dvh;  /* tinggi yang benar-benar terlihat di HP */
          overscroll-behavior: none;
        }
        @supports not (height: 100dvh) {
          .beranda-tetap {
            justify-content: flex-start;
            overflow-y: auto;
          }
        }
        @media (max-height: 520px) {
          .beranda-tetap {
            justify-content: flex-start;
            overflow-y: auto;
            padding-top: 10px;
            padding-bottom: 10px;
          }
        }

        /* Tawaran "Pasang LintasAir" menempel di bawah. Sisakan ruang di
           bawah beranda supaya kartu Jadwal Kapal tidak tertutup tombol itu.
           Tinggi banner dikirim PwaInstall lewat --tinggi-banner-pasang. */
        body:has([data-pwa-banner]) .beranda-tetap {
          padding-bottom: calc(var(--tinggi-banner-pasang, 76px) + 12px);
        }
        @media (max-height: 600px) {
          body:has([data-pwa-banner]) .beranda-tetap {
            justify-content: flex-start;
            overflow-y: auto;
            padding-top: 8px;
            padding-bottom: calc(var(--tinggi-banner-pasang, 76px) + 12px);
          }
          /* Layar pendek: tawaran pasang dibuat ringkas agar beranda tetap
             muat satu layar tanpa perlu digulir. */
          [data-pwa-banner] .pwa-catatan { display: none; }
          [data-pwa-banner] .pwa-kotak { padding: 8px 10px; }
          body:has([data-pwa-banner]) .beranda-tetap { gap: 4px; }
        }
      `}} />

      <div 
        onPointerDown={handleJudulKlik}
        className="bg-white rounded-3xl shadow-lg w-full max-w-[340px] sm:max-w-sm py-[clamp(6px,1.5vh,18px)] px-4 text-center cursor-pointer select-none"
      >
        <h1 className="text-[clamp(24px,4.4vh,36px)] font-serif text-gray-900 tracking-wide">LintasAir</h1>
        <div className="flex justify-center gap-[clamp(4px,0.8vh,8px)] mt-[clamp(4px,1vh,10px)]">
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-red-500 dot-cenut dot-delay-1"></span>
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-yellow-400 dot-cenut dot-delay-2"></span>
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-green-500 dot-cenut dot-delay-3"></span>
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-blue-500 dot-cenut dot-delay-4"></span>
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-purple-500 dot-cenut dot-delay-5"></span>
          <span className="w-[clamp(9px,1.6vh,14px)] h-[clamp(9px,1.6vh,14px)] rounded-full bg-pink-500 dot-cenut dot-delay-6"></span>
        </div>
      </div>

      {/* Padding kiri-kanan kartu ini SENGAJA disamakan dengan dua kartu CTA
          di bawahnya, supaya kolom Dari / Ke / Tanggal dan tombol "Cari
          Jadwal" punya lebar persis sama dengan tombol "Cek Jadwal Speed Hari
          Ini" dan "Cek Transaksi / Tiket Anda". */}
      <div className="bg-white rounded-3xl shadow-lg w-full max-w-[340px] sm:max-w-sm px-[clamp(8px,1.4vh,12px)] py-[clamp(10px,2.2vh,22px)] relative">
        <div className="relative flex items-center justify-center mb-[clamp(8px,1.8vh,20px)] min-h-[clamp(26px,4vh,34px)]">
          <h2 className="text-[clamp(15px,2.5vh,20px)] font-bold text-gray-900 text-center">Cari Tiket Speed</h2>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={memuatRute}
            title="Bersihkan pilihan & muat ulang rute"
            aria-label="Bersihkan pilihan dan muat ulang rute"
            className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center gap-1 text-xs font-bold text-aqua-tua bg-aqua-muda border border-aqua-garis rounded-full px-2 sm:px-2.5 py-1.5 hover:bg-aqua-lembut disabled:opacity-50"
          >
            <svg className={`w-4 h-4 ${memuatRute ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v6h6M20 20v-6h-6M20 8a8 8 0 00-14.9-3M4 16a8 8 0 0014.9 3" />
            </svg>
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        <form onSubmit={handleCari} className="space-y-[clamp(4px,1.1vh,13px)]">

          {/* Blok "Dari" + "Ke" dibungkus satu wrapper: tombol tukar dipasang absolute
              supaya tidak menambah tinggi baris (jarak antar baris jadi seragam) dan
              lingkarannya pas di tengah antara kotak Dari dan kotak Ke. */}
          <div className="relative" ref={blokRuteRef}>
            <div className="space-y-[clamp(4px,1.1vh,13px)]">

              <div>
                <div className="flex items-center justify-between gap-2 mb-[clamp(2px,0.6vh,5px)]">
                  <label className="block text-[clamp(11px,1.8vh,14px)] font-medium text-gray-700">Dari</label>
                  {statusLokasi === 'mencari' && (
                    <span className="text-[10px] font-medium text-gray-500">Mendeteksi lokasi…</span>
                  )}
                  {statusLokasi === 'sukses' && deteksiLokasi && (
                    <span
                      title="Dari lokasi Anda saat ini (bisa diubah)"
                      className="text-[10px] font-medium text-green-700 flex items-center gap-1"
                    >
                      <span>📍</span>
                      <span>Lokasi anda</span>
                    </span>
                  )}
                  {(statusLokasi === 'ditolak' || statusLokasi === 'gagal' || statusLokasi === 'jauh') && (
                    <button
                      type="button"
                      onClick={deteksiLokasiOtomatis}
                      className="text-[10px] font-semibold text-aqua-tua underline decoration-dotted underline-offset-2"
                    >
                      Deteksi ulang
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  ref={kotakAsalRef}
                  onClick={() => setShowAsalModal(true)}
                  className="w-full text-left border border-gray-300 rounded-lg px-3 sm:px-4 py-[clamp(7px,1.5vh,12px)] text-[clamp(13px,2.1vh,16px)] text-gray-900 focus:ring-aqua focus:border-aqua bg-white"
                >
                  {asal ? labelKota(asal) : '-- Pilih Kota --'}
                </button>
                {statusLokasi === 'ditolak' && (
                  <p className="mt-[clamp(2px,0.5vh,4px)] text-[10px] leading-snug text-amber-700">
                    Izin lokasi ditolak. Izinkan lewat ikon 🔒 di address bar, atau pilih kota manual.
                  </p>
                )}
                {statusLokasi === 'gagal' && (
                  <p className="mt-[clamp(2px,0.5vh,4px)] text-[10px] leading-snug text-amber-700">
                    Lokasi tidak terdeteksi (GPS lambat / sinyal lemah). Coba deteksi ulang atau pilih kota manual.
                  </p>
                )}
                {statusLokasi === 'jauh' && (
                  <p className="mt-[clamp(2px,0.5vh,4px)] text-[10px] leading-snug text-amber-700">
                    Anda di luar radius layanan{infoJauh ? ` (terdekat ${infoJauh})` : ''}. Pilih kota manual.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[clamp(11px,1.8vh,14px)] font-medium text-gray-700 mb-[clamp(2px,0.6vh,5px)]">Ke</label>
                <button
                  type="button"
                  ref={kotakTujuanRef}
                  onClick={() => setShowTujuanModal(true)}
                  className="w-full text-left border border-gray-300 rounded-lg px-3 sm:px-4 py-[clamp(7px,1.5vh,12px)] text-[clamp(13px,2.1vh,16px)] text-gray-900 focus:ring-aqua focus:border-aqua bg-white"
                >
                  {tujuan ? labelKota(tujuan) : '-- Pilih Kota --'}
                </button>
              </div>

            </div>

            {/* Tombol tukar diletakkan di tengah HORIZONTAL (left-1/2) dan
                di tengah VERTIKAL celah kotak "Dari"–"Ke" memakai hasil ukur
                (tengahTukar). Blok "Dari" lebih tinggi karena label + baris
                "Lokasi anda"/pesan lokasi, jadi top-1/2 saja selalu meleset.
                Cadangan top-1/2 dipakai sebelum pengukuran pertama selesai. */}
            <button
              type="button"
              onClick={handleTukar}
              title="Tukar kota asal & tujuan"
              aria-label="Tukar kota asal dan tujuan"
              style={tengahTukar === null ? undefined : { top: tengahTukar }}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-[clamp(28px,4.2vh,36px)] h-[clamp(28px,4.2vh,36px)] bg-white border border-gray-200 rounded-full shadow-md text-gray-600 hover:text-aqua-tua transition-colors"
            >
              {/* Panah VERTIKAL (atas-bawah) karena kolom "Dari" ada di atas dan
                  "Ke" di bawah. Digambar simetris terhadap titik tengah
                  (x=12, y=12): batang kiri x=8 dengan kepala di y=4, batang
                  kanan x=16 dengan kepala di y=20, sehingga ikonnya pas di
                  tengah lingkaran tanpa geser ke kiri/kanan/atas/bawah. */}
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M8 20V4M5 7l3-3 3 3M16 4v16M13 17l3 3 3-3"
                />
              </svg>
            </button>
          </div>

          <div>
            <label className="block text-[clamp(11px,1.8vh,14px)] font-medium text-gray-700 mb-[clamp(2px,0.6vh,5px)]">Tanggal</label>
            <input
              type="date"
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 sm:px-4 py-[clamp(7px,1.5vh,12px)] text-[clamp(13px,2.1vh,16px)] text-gray-900 focus:ring-aqua focus:border-aqua bg-white"
            />
          </div>

          {/* Merah = titik merah bulat di bawah tulisan "LintasAir"
              (bg-red-500), supaya tombol ini sejalan dengan warna merek di
              kepala beranda. Tinggi & lebar tombol mengikuti dua tombol CTA
              di bawahnya. */}
          <button
            type="submit"
            className={`w-full ${TINGGI_TOMBOL_BERANDA} flex items-center justify-center rounded-lg bg-red-500 text-white font-bold text-[clamp(13px,2.1vh,16px)] hover:bg-red-600 shadow-md transition-colors`}
          >
            Cari Jadwal
          </button>
        </form>

      </div>

      {/* Kartu Cek Jadwal Speed: teks judul berada DI DALAM tombol kuning
          (bg-yellow-400, sama dengan titik kuning bulat di bawah "LintasAir")
          supaya tombolnya bisa diklik. Hurufnya sengaja gelap karena latar
          kuning terang. Tinggi tombol memakai TINGGI_TOMBOL_BERANDA. */}
      <div className="bg-white rounded-3xl shadow-lg w-full max-w-[340px] sm:max-w-sm p-[clamp(8px,1.4vh,12px)]">
        <button
          type="button"
          onClick={() => router.push('/jadwal-kapal')}
          title="Semua rute & jam keberangkatan hari ini"
          className={`w-full ${TINGGI_TOMBOL_BERANDA} flex items-center justify-center gap-2 rounded-lg bg-yellow-400 text-gray-900 font-bold text-[clamp(13px,2.1vh,16px)] hover:bg-yellow-500 shadow-md transition-colors`}
        >
          <svg
            className="w-[clamp(15px,2.4vh,18px)] h-[clamp(15px,2.4vh,18px)] shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 7V3m8 4V3m-8 8h8M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
          Cek Jadwal Speed Hari Ini
        </button>
      </div>

      {/* Kartu Cek Transaksi / Tiket: keterangan "Lupa / belum simpan e-tiket"
          diselipkan DI DALAM tombol hijau (bg-green-500, sama dengan titik
          hijau bulat di bawah "LintasAir") di bawah judul dengan huruf lebih
          kecil, jadi tidak ada teks di luar tombol. Tinggi tombol memakai
          rumus TINGGI_TOMBOL_BERANDA yang sama dengan dua tombol lain,
          sehingga ketiga kotak di beranda selalu sama tinggi. */}
      <div className="bg-white rounded-3xl shadow-lg w-full max-w-[340px] sm:max-w-sm p-[clamp(8px,1.4vh,12px)]">
        <button
          type="button"
          onClick={() => router.push('/cek-tiket')}
          className={`w-full ${TINGGI_TOMBOL_BERANDA} flex flex-col items-center justify-center gap-[clamp(0px,0.3vh,2px)] rounded-lg bg-green-500 text-white font-bold text-[clamp(13px,2.1vh,16px)] leading-tight hover:bg-green-600 shadow-md transition-colors`}
        >
          <span className="flex items-center justify-center gap-2">
            <svg
              className="w-[clamp(15px,2.4vh,18px)] h-[clamp(15px,2.4vh,18px)] shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M3 9V7a2 2 0 012-2h14a2 2 0 012 2v2a3 3 0 000 6v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-2a3 3 0 000-6z"
              />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 5v2m0 4v2m0 4v2" />
            </svg>
            Cek Transaksi / Tiket Anda
          </span>
          <span className="font-normal text-[clamp(9px,1.45vh,11px)] text-white">
            Lupa / belum simpan e-tiket ? Cek di sini
          </span>
        </button>
      </div>

      {showAsalModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-xs overflow-hidden flex flex-col max-h-[80vh]">
            <div className="p-3 border-b bg-gray-50">
              <input
                type="text"
                autoFocus
                placeholder="Cari kota..."
                value={searchAsal}
                onChange={(e) => setSearchAsal(e.target.value)}
                className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm text-gray-900 focus:ring-aqua focus:border-aqua"
              />
            </div>
            <div className="overflow-y-auto p-2">
              {filterKota(searchAsal).map(kota => {
                const isSelected = asal === kota.nama_kota;
                const isDisabled = tujuan === kota.nama_kota; 
                
                return (
                  <button
                    key={kota.nama_kota}
                    disabled={isDisabled}
                    onClick={() => handlePilihKota(kota.nama_kota, 'asal')}
                    className={`w-full text-left px-4 py-3 rounded-lg mb-1 flex items-center justify-between transition-all ${
                      isDisabled ? 'opacity-40 cursor-not-allowed bg-gray-50' : 'hover:bg-gray-100'
                    }`}
                  >
                    <span className="text-sm font-medium text-gray-900">
                      {kota.nama_kota} <span className="text-gray-500">/ {kota.singkatan}</span>
                    </span>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected 
                        ? 'border-red-500 bg-red-500 animate-heartbeat' 
                        : 'border-gray-300'
                    }`}>
                      {isSelected && <div className="w-2 h-2 bg-white rounded-full"></div>}
                    </div>
                  </button>
                )
              })}
            </div>
            <div className="p-3 border-t bg-gray-50 flex items-center justify-center gap-3">
              <button
                onClick={muatRute}
                disabled={memuatRute}
                className="text-sm text-aqua-tua font-bold hover:underline disabled:opacity-50 flex items-center gap-1"
              >
                <svg className={`w-4 h-4 ${memuatRute ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v6h6M20 20v-6h-6M20 8a8 8 0 00-14.9-3M4 16a8 8 0 0014.9 3" />
                </svg>
                Muat Ulang Rute
              </button>
              <span className="text-gray-300">|</span>
              <button onClick={() => setShowAsalModal(false)} className="text-sm text-gray-600 font-medium hover:underline">
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {showTujuanModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-xs overflow-hidden flex flex-col max-h-[80vh]">
            <div className="p-3 border-b bg-gray-50">
              <input
                type="text"
                autoFocus
                placeholder="Cari kota..."
                value={searchTujuan}
                onChange={(e) => setSearchTujuan(e.target.value)}
                className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm text-gray-900 focus:ring-aqua focus:border-aqua"
              />
            </div>
            <div className="overflow-y-auto p-2">
              {filterKota(searchTujuan).map(kota => {
                const isSelected = tujuan === kota.nama_kota;
                const isDisabled = asal === kota.nama_kota; 
                
                return (
                  <button
                    key={kota.nama_kota}
                    disabled={isDisabled}
                    onClick={() => handlePilihKota(kota.nama_kota, 'tujuan')}
                    className={`w-full text-left px-4 py-3 rounded-lg mb-1 flex items-center justify-between transition-all ${
                      isDisabled ? 'opacity-40 cursor-not-allowed bg-gray-50' : 'hover:bg-gray-100'
                    }`}
                  >
                    <span className="text-sm font-medium text-gray-900">
                      {kota.nama_kota} <span className="text-gray-500">/ {kota.singkatan}</span>
                    </span>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected 
                        ? 'border-red-500 bg-red-500 animate-heartbeat' 
                        : 'border-gray-300'
                    }`}>
                      {isSelected && <div className="w-2 h-2 bg-white rounded-full"></div>}
                    </div>
                  </button>
                )
              })}
            </div>
            <div className="p-3 border-t bg-gray-50 flex items-center justify-center gap-3">
              <button
                onClick={muatRute}
                disabled={memuatRute}
                className="text-sm text-aqua-tua font-bold hover:underline disabled:opacity-50 flex items-center gap-1"
              >
                <svg className={`w-4 h-4 ${memuatRute ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v6h6M20 20v-6h-6M20 8a8 8 0 00-14.9-3M4 16a8 8 0 0014.9 3" />
                </svg>
                Muat Ulang Rute
              </button>
              <span className="text-gray-300">|</span>
              <button onClick={() => setShowTujuanModal(false)} className="text-sm text-gray-600 font-medium hover:underline">
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

export default function BerandaPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <BerandaContent />
    </Suspense>
  )
}