'use client'

import { useEffect, useState, useRef, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { Html5Qrcode } from 'html5-qrcode'
import { formatJam } from '@/lib/periode'
import { idOperator } from '@/lib/tenant'
import {
  ambilBatasBoarding,
  BATAS_BOARDING_BAWAAN,
  cekJendelaScan,
  labelBatasBoarding,
  TUTUP_SESUDAH_MENIT_MAKS,
  type BatasBoarding,
} from '@/lib/boarding'
import MemuatPenuh from '@/components/MemuatPenuh'

/** Satu baris tiket yang dibaca saat boarding (kolom yang dipilih di prosesScan). */
type PesananScan = {
  id: string
  nama_penumpang: string | null
  nik: string | null
  kode_tiket: string
  status: string | null
  status_boarding: string | null
  jadwal_id: string
  kursi_id: string | null
  is_balita: boolean | null
  induk_id: string | null
  jadwal?: { tanggal: string; jam_berangkat: string; rute_asal: string; rute_tujuan: string } | null
}

type HasilScan = {
  status: 'valid' | 'sudah_boarding' | 'tidak_valid' | 'terlalu_awal' | 'terlambat' | 'salah_rute'
  pesanan?: PesananScan
  nomor_kursi?: string
  balita?: { id: string; nama_penumpang: string; status_boarding: string | null }[]
  pesan: string
}

/**
 * Ubah error database menjadi pesan yang bisa ditindaklanjuti petugas.
 *
 * Sebelumnya SEMUA kegagalan query ditampilkan sebagai "Tiket tidak ditemukan
 * di sistem". Akibatnya sesi login yang kedaluwarsa (error 42501 / JWT) terlihat
 * sama seperti kode tiket yang salah, dan scanner dituduh rusak padahal hanya
 * perlu login ulang.
 */
function pesanGagalDatabase(
  error: { message?: string; code?: string } | null | undefined,
  aksi: string
): string {
  const pesan = String(error?.message || '').trim()
  const kode = String(error?.code || '')
  const sesiBermasalah =
    kode === '42501' ||
    kode === 'PGRST301' ||
    /permission denied|row-level security|jwt|invalid api key|token|sesi/i.test(pesan)

  if (sesiBermasalah) {
    return `Gagal ${aksi}: sesi login tidak berlaku atau tidak punya izin. Keluar lalu login ulang, kemudian coba lagi.`
  }
  if (pesan) return `Gagal ${aksi}: ${pesan}`
  return `Gagal ${aksi}. Coba lagi; kalau tetap gagal, hubungi Admin Utama.`
}

function ScanContent() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)

  const [scanning, setScanning] = useState(false)
  const [hasil, setHasil] = useState<HasilScan | null>(null)
  const [error, setError] = useState('')
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const [scannerAktif, setScannerAktif] = useState(false)
  const isProcessingRef = useRef(false)

  // ---- ALAT SCANNER FISIK (USB / Bluetooth / 2.4G) ----------------------
  // Alat barcode/QR seperti EZCODE TBH-MO bekerja sebagai KEYBOARD (HID):
  // tanpa driver, tanpa izin kamera — begitu ditembak, alat MENEKAN kode tiket
  // lalu tombol Enter. Jadi cukup satu <input> di layar ini; kode masuk
  // otomatis dan langsung diproses. Bisa dipakai bersamaan dengan kamera HP
  // (kamera untuk petugas tanpa alat, kolom ini untuk petugas yang pakai alat).
  const inputKodeRef = useRef<HTMLInputElement | null>(null)
  const [kodeAlat, setKodeAlat] = useState('')
  const [memprosesAlat, setMemprosesAlat] = useState(false)
  // Bukti untuk petugas: kode mentah terakhir yang benar-benar sampai ke HP.
  // Kalau setelah menembak baris ini tetap kosong, berarti alatnya belum
  // mengirim sebagai keyboard (HID) — bukan masalah halaman ini.
  const [kodeTerakhirAlat, setKodeTerakhirAlat] = useState('')
  const [jamTerakhirAlat, setJamTerakhirAlat] = useState('')
  const prosesRef = useRef<(kode: string) => void>(() => {})
  const bufferAlatRef = useRef('')
  const bufferWaktuRef = useRef(0)
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Alat mengetik jauh lebih cepat dari manusia (~5-30 ms/huruf). Dipakai untuk
  // membedakan tembakan alat (auto-proses) dari ketikan manual (tunggu Enter).
  const karakterTerakhirRef = useRef(0)
  const cepatRef = useRef(false)
  const [jumlahBoarding, setJumlahBoarding] = useState(0)

  // Jendela waktu scan boarding. Nilai awalnya bawaan (30 menit sebelum s/d
  // MAKSIMAL 5 menit sesudah jam berangkat sesuai aturan pemilik), lalu diganti
  // dengan setelan penyewa sesaat setelah profil termuat — lihat
  // ambilBatasBoarding().
  const batasRef = useRef<BatasBoarding>(BATAS_BOARDING_BAWAAN)
  const [batasBoarding, setBatasBoarding] = useState<BatasBoarding>(BATAS_BOARDING_BAWAAN)

  function fokusInputKode() {
    // `preventScroll` supaya layar tidak melompat ke kolom saat klop kamera.
    try {
      inputKodeRef.current?.focus({ preventScroll: true })
    } catch {
      inputKodeRef.current?.focus()
    }
  }

  function safePause() {
    const s = scannerRef.current
    if (!s) return
    try {
      s.pause()
    } catch (err) {
      console.warn('Abaikan error pause:', err)
    }
  }

  function safeResume() {
    const s = scannerRef.current
    if (!s) return
    try {
      s.resume()
    } catch (err) {
      console.warn('Abaikan error resume:', err)
    }
  }

  /** Kode dari ALAT (sudah ditempel alat + Enter) langsung diproses. */
  async function prosesDariAlat(kodeMentah?: string) {
    const kode = (kodeMentah ?? kodeAlat).trim()
    if (!kode || memprosesAlat) return
    setKodeTerakhirAlat(kode)
    setJamTerakhirAlat(new Date().toLocaleTimeString('id-ID', { hour12: false }))
    setMemprosesAlat(true)
    try {
      await prosesScan(kode)
    } finally {
      // Kolom selalu dikosongkan & difokuskan lagi supaya tembakan berikutnya
      // langsung masuk tanpa petugas harus klik dulu.
      setKodeAlat('')
      setMemprosesAlat(false)
      cepatRef.current = false
      karakterTerakhirRef.current = 0
      setTimeout(fokusInputKode, 0)
    }
  }

  /** Catat kecepatan ketikan untuk membedakan tembakan alat vs ketikan manual. */
  function ubahKodeAlat(nilai: string) {
    const sekarang = Date.now()
    const jeda = sekarang - karakterTerakhirRef.current
    if (nilai.length <= 1) cepatRef.current = true
    else cepatRef.current = jeda <= 120 // > 120 ms per huruf = ketikan manusia
    karakterTerakhirRef.current = sekarang
    setKodeAlat(nilai)
  }

  // Selalu simpan versi TERBARU prosesDariAlat, dipakai penangkap keyboard
  // di bawah supaya data profil petugas tidak basi (closure lama).
  useEffect(() => {
    prosesRef.current = prosesDariAlat
  })

  // Alat sering TIDAK mengirim Enter di akhir kode. Jadi kalau ketikan datang
  // sangat cepat (ciri tembakan alat) dan panjangnya sudah mirip kode tiket
  // (>= 8 karakter), langsung diproses 500 ms setelah ketikan berhenti.
  // Ketikan manual (pelan) tetap menunggu tombol Enter / tombol Proses.
  useEffect(() => {
    const kode = kodeAlat.trim()
    if (!cepatRef.current || kode.length < 8) return
    const timer = setTimeout(() => prosesRef.current(kode), 500)
    return () => clearTimeout(timer)
  }, [kodeAlat])

  // Jaring pengaman untuk scanner fisik: kalau kolom kode kebetulan tidak
  // fokus (petugas tidak sengaja menyentuh layar lain), tembakan tetap
  // ditangkap di level halaman. Alat mengetik sangat cepat (~10-30 ms/huruf)
  // lalu menekan Enter, jadi ketikan dianggap satu kode bila jedanya < 300 ms.
  useEffect(() => {
    function tangkapKetikan(e: KeyboardEvent) {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      // Fokus di kolom mana pun: biarkan perilaku normal (kolom kode sudah
      // punya form sendiri yang memproses saat Enter).
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return

      const sekarang = Date.now()
      const kodeBuffer = () => bufferAlatRef.current.trim()

      if (e.key === 'Enter' || e.key === 'Tab') {
        const kode = kodeBuffer()
        bufferAlatRef.current = ''
        bufferWaktuRef.current = 0
        if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current)
        if (kode.length >= 4) prosesRef.current(kode)
        return
      }
      if (e.key.length !== 1) return
      if (sekarang - bufferWaktuRef.current > 300) bufferAlatRef.current = ''
      bufferWaktuRef.current = sekarang
      bufferAlatRef.current += e.key

      // Tidak semua alat mengirim Enter di akhir kode. Jadi begitu ketikan
      // berhenti 500 ms dan panjangnya sudah mirip kode tiket, langsung proses.
      if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current)
      bufferTimerRef.current = setTimeout(() => {
        const kode = kodeBuffer()
        bufferAlatRef.current = ''
        if (kode.length >= 8) prosesRef.current(kode)
      }, 500)
    }

    window.addEventListener('keydown', tangkapKetikan)
    return () => {
      window.removeEventListener('keydown', tangkapKetikan)
      if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current)
    }
  }, [])

  useEffect(() => {
    async function init() {
      const adminProfile = await getProfile()
      let userProfile = adminProfile

      if (!userProfile) {
        const sesiPetugas = getOperatorSession()
        if (sesiPetugas) {
          if (sesiPetugas.role !== 'terminal_keberangkatan' && sesiPetugas.role !== 'admin_utama') {
            router.push('/login')
            return
          }
          userProfile = sesiPetugas
        }
      }

      if (!userProfile) {
        router.push('/login')
        return
      }
      setProfile(userProfile)
      setLoading(false)

      // Batas scan milik penyewa ini (diatur Admin Utama di /pengaturan).
      // Gagal membaca = tetap memakai nilai bawaan, halaman tidak rusak.
      const batas = await ambilBatasBoarding(idOperator(userProfile))
      batasRef.current = batas
      setBatasBoarding(batas)

      // Kolom kode alat langsung siap: petugas cukup menembak, tanpa klik dulu.
      setTimeout(fokusInputKode, 100)
    }
    init()

    return () => {
      if (scannerRef.current) {
        try {
          scannerRef.current.stop().catch(() => {})
        } catch {
          // abaikan: kamera mungkin sudah berhenti sendiri
        }
      }
    }
  }, [router])

  async function mulaiScan() {
    setError('')
    setHasil(null)
    setScanning(true)

    try {
      const scanner = new Html5Qrcode('qr-reader')
      scannerRef.current = scanner

      const config = {
        fps: 10,
        qrbox: { width: 250, height: 250 },
        aspectRatio: 1.0,
      }

      await scanner.start(
        { facingMode: "environment" },
        config,
        async (decodedText) => {
          await prosesScan(decodedText)
        },
        () => {}
      )
      setScannerAktif(true)
      // Kamera jalan sambil kolom kode tetap fokus, jadi alat barcode bisa
      // dipakai bergantian dengan kamera tanpa klik apa pun.
      fokusInputKode()

      setTimeout(async () => {
        try {
          const videoElement = document.querySelector('#qr-reader video') as HTMLVideoElement;
          if (videoElement && videoElement.srcObject) {
            const stream = videoElement.srcObject as MediaStream;
            const track = stream.getVideoTracks()[0];
            
            if (track && track.getCapabilities) {
              // `zoom` belum ada di tipe bawaan TS, jadi dibaca sebagai bentuk sendiri.
              const capabilities = track.getCapabilities() as { zoom?: { min?: number } }
              const zoomMin = capabilities.zoom?.min
              if (typeof zoomMin === 'number') {
                await track.applyConstraints({
                  advanced: [{ zoom: zoomMin }]
                } as unknown as MediaTrackConstraints)
                console.log("Berhasil melakukan paksa Zoom Out");
              }
            }
          }
        } catch (e) {
          console.warn("HP ini tidak mendukung fitur paksa zoom, abaikan.", e);
        }
      }, 1500);

    } catch (err) {
      console.error('Camera error:', err)
      const e = err as { name?: string; message?: string }
      let pesanError = 'Gagal membuka kamera.'
      if (e?.name === 'NotAllowedError' || e?.message?.includes('Permission denied')) {
        pesanError = 'Akses kamera ditolak. Izinkan kamera di pengaturan browser Anda.'
      } else if (e?.name === 'NotFoundError' || e?.message?.includes('Requested device not found')) {
        pesanError = 'Kamera tidak ditemukan di perangkat ini.'
      } else if (e?.name === 'NotReadableError') {
        pesanError = 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut dan coba lagi.'
      } else if (e?.message) {
        pesanError = e.message
      }
      
      setError(pesanError)
      setScanning(false)
    }
  }

  async function stopScan() {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop()
        scannerRef.current.clear()
      } catch {
        // abaikan: kamera mungkin sudah mati lebih dulu
      }
    }
    setScannerAktif(false)
    setScanning(false)
    fokusInputKode()
  }

  async function prosesScan(kodeTiket: string) {
    if (isProcessingRef.current) return
    isProcessingRef.current = true
    safePause()

    try {
      const { data: p, error: errP } = await supabase
        .from('pesanan')
        .select('id, nama_penumpang, nik, kode_tiket, status, status_boarding, jadwal_id, kursi_id, is_balita, induk_id')
        .eq('kode_tiket', kodeTiket)
        .maybeSingle()

      if (errP) {
        // Gangguan database / sesi kedaluwarsa BUKAN "tiket tidak ditemukan".
        // Dulu keduanya memakai pesan yang sama, jadi petugas menyimpulkan
        // scannernya rusak padahal cukup login ulang.
        console.error('Scan: gagal membaca pesanan', errP)
        setHasil({ status: 'tidak_valid', pesan: pesanGagalDatabase(errP, 'membaca data tiket') })
        return
      }

      if (!p) {
        setHasil({
          status: 'tidak_valid',
          pesan: `Tiket "${kodeTiket}" (${kodeTiket.length} karakter) tidak ditemukan di sistem. Kalau kode di layar sudah benar, tiket ini bukan milik database penyewa yang sedang login.`,
        })
        return
      }

      // TIKET WAJIB LUNAS. Tanpa cek ini, tiket pending/batal bisa dipakai naik kapal.
      if (p.status !== 'paid') {
        setHasil({
          status: 'tidak_valid',
          pesan: `Tiket BELUM LUNAS (status: ${p.status || 'pending'}). Arahkan pembeli menyelesaikan pembayaran dulu.`
        })
        return
      }

      const { data: j, error: errJ } = await supabase
        .from('jadwal')
        .select('tanggal, jam_berangkat, rute_asal, rute_tujuan')
        .eq('id', p.jadwal_id)
        .maybeSingle()

      if (errJ) {
        console.error('Scan: gagal membaca jadwal', errJ)
        setHasil({ status: 'tidak_valid', pesan: pesanGagalDatabase(errJ, 'membaca jadwal kapal') })
        return
      }

      if (!j) {
        setHasil({ status: 'tidak_valid', pesan: 'Jadwal untuk tiket ini tidak ditemukan di sistem.' })
        return
      }

      if (profile?.role !== 'admin_utama' && j.rute_asal !== profile?.lokasi) {
        setHasil({
          status: 'salah_rute',
          pesan: `Salah rute. Tiket ini rute ${j.rute_asal} → ${j.rute_tujuan} (${formatJam(j.jam_berangkat)}), sedangkan lokasi kamu ${profile?.lokasi}. Boarding hanya bisa dicatat di terminal asal tiket.`
        })
        return
      }

      const now = new Date()
      const offset = now.getTimezoneOffset() * 60000
      const hariIniLokal = new Date(now.getTime() - offset).toISOString().split('T')[0]

      const tanggalJadwal = String(j.tanggal).trim().split('T')[0]

      if (tanggalJadwal !== hariIniLokal) {
        setHasil({
          status: 'tidak_valid',
          pesan: `Tiket ini untuk jadwal ${tanggalJadwal} pukul ${formatJam(j.jam_berangkat)} (${j.rute_asal} → ${j.rute_tujuan}), sedangkan hari ini ${hariIniLokal}. Boarding hanya bisa dicatat pada HARI KEBERANGKATAN, bukan sehari sebelumnya.`
        })
        return
      }

      const [jamJ, menitJ] = j.jam_berangkat.split(':').map(Number)
      const jamBerangkat = new Date()
      jamBerangkat.setHours(jamJ, menitJ, 0, 0)

      const selisihMenit = (jamBerangkat.getTime() - now.getTime()) / 60000

      // === JENDELA WAKTU SCAN (bisa diatur Admin Utama di /pengaturan) ======
      // Bawaan: 30 menit sebelum s/d 120 menit sesudah jam berangkat.
      // Dulu ditutup 5 menit sesudah berangkat, sehingga kapal yang terlambat
      // membuat SEMUA tembakan ditolak dan boarding tidak pernah tercatat.
      const batas = batasRef.current
      const statusJendela = cekJendelaScan(selisihMenit, batas)

      if (statusJendela === 'terlalu_awal') {
        setHasil({
          status: 'terlalu_awal',
          pesan: `Belum waktunya scan. Scan dibuka ${batas.bukaSebelumMenit} menit sebelum berangkat. (Sisa ${Math.ceil(selisihMenit)} menit lagi)`
        })
        return
      }

      if (statusJendela === 'terlambat') {
        const lewatMenit = Math.round(Math.abs(selisihMenit))
        const toleransi = batas.tutupSesudahMenit
        setHasil({
          status: 'terlambat',
          pesan: `Batas boarding sudah lewat ${lewatMenit} menit. Toleransi boarding ${toleransi} menit sesudah jam berangkat ${formatJam(j.jam_berangkat)} (maksimal ${TUTUP_SESUDAH_MENIT_MAKS} menit), jadi tiket ini TIDAK bisa dicatat boarding lewat scan.` +
            (lewatMenit <= TUTUP_SESUDAH_MENIT_MAKS + 1 ? ' Coba scan ulang — sepertinya kamu baru saja melewati batas.' : '')
        })
        return
      }

      // === PERBAIKAN: CEK APAKAH BALITA ===
      let nomorKursi = '-'
      if (!p.is_balita && p.kursi_id) {
        const { data: k, error: errK } = await supabase
          .from('kursi')
          .select('nomor_kursi')
          .eq('id', p.kursi_id)
          .maybeSingle()

        if (errK) {
          setHasil({ status: 'tidak_valid', pesan: pesanGagalDatabase(errK, 'mengambil data kursi') })
          return
        }
        nomorKursi = k?.nomor_kursi || '-'
      } else if (p.is_balita) {
        nomorKursi = 'Balita'
      }

      // TIKET DEWASA: balita yang menempel di induk_id ikut boarding.
      // Baris BALITA- lama (tanpa induk_id) tetap bisa di-scan sendiri.
      let daftarBalita: { id: string; nama_penumpang: string; status_boarding: string | null }[] = []
      if (!p.is_balita) {
        const { data: b } = await supabase
          .from('pesanan')
          .select('id, nama_penumpang, status_boarding')
          .eq('induk_id', p.id)
        daftarBalita = (b || []) as { id: string; nama_penumpang: string; status_boarding: string | null }[]
      }

      if (p.status_boarding === 'sudah') {
        setHasil({
          status: 'sudah_boarding',
          pesanan: { ...p, jadwal: j },
          nomor_kursi: nomorKursi,
          balita: daftarBalita,
          pesan: 'Sudah pernah di-scan'
        })
        return
      }

      const { error: errUpdate } = await supabase
        .from('pesanan')
        .update({
          status_boarding: 'sudah',
          waktu_boarding: new Date().toISOString(),
          petugas_boarding: profile?.nama || 'unknown',
        })
        .eq('id', p.id)

      if (errUpdate) {
        console.error('Scan: gagal menyimpan boarding', errUpdate)
        setHasil({
          status: 'tidak_valid',
          pesan: `${pesanGagalDatabase(errUpdate, 'menyimpan boarding')} Boarding BELUM tersimpan — scan ulang setelah sesi pulih.`,
        })
        return
      }

      // Penghitung di layar: bukti cepat bahwa tembakan alat benar-benar tersimpan.
      setJumlahBoarding((n) => n + 1)

      if (daftarBalita.length > 0) {
        const belumBoarding = daftarBalita.filter((b) => b.status_boarding !== 'sudah')
        if (belumBoarding.length > 0) {
          const { error: errBalita } = await supabase
            .from('pesanan')
            .update({
              status_boarding: 'sudah',
              waktu_boarding: new Date().toISOString(),
              petugas_boarding: profile?.nama || 'unknown',
            })
            .in('id', belumBoarding.map((b) => b.id))

          if (errBalita) {
            console.error('Gagal boarding balita:', errBalita)
          }
        }
      }

      setHasil({
        status: 'valid',
        pesanan: { ...p, jadwal: j },
        nomor_kursi: nomorKursi,
        balita: daftarBalita,
        pesan: p.is_balita
          ? 'Boarding Balita berhasil'
          : daftarBalita.length > 0
            ? `Boarding berhasil + ${daftarBalita.length} balita`
            : 'Boarding berhasil',
      })
    } catch (err) {
      console.error('prosesScan error:', err)
      setHasil({
        status: 'tidak_valid',
        pesan: 'Terjadi kesalahan sistem. Silakan scan ulang.',
      })
    } finally {
      isProcessingRef.current = false
    }
  }

  useEffect(() => {
    if (hasil && hasil.status === 'valid' && scannerRef.current) {
      const timer = setTimeout(() => {
        safeResume()
        setHasil(null)
        fokusInputKode()
      }, 3000)

      return () => clearTimeout(timer)
    }
  }, [hasil])

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  return (
    <div className="min-h-screen bg-gray-100 p-6 flex flex-col items-center">
      <div className="max-w-md w-full">

        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Scan Boarding</h1>
            <p className="text-sm text-gray-700">Petugas: {profile.nama} ({profile.lokasi})</p>
          </div>
          <button onClick={async () => { await stopScan(); router.push('/dashboard/keberangkatan'); }} className="text-sm text-blue-600 hover:underline">
            &larr; Kembali
          </button>
        </div>

        {/* Hasil scan DITARUH DI ATAS dan sticky. Dulu kotak ini berada di kartu
            kamera (di bawah kolom kode), sehingga saat petugas menembak dengan
            ALAT barcode, peringatan merah/oranye/hijau muncul di luar layar
            tablet — petugas hanya melihat baris bukti alat lalu menyimpulkan
            "tidak ada peringatan". Sekarang hasil selalu kelihatan di atas. */}
        {hasil && (
          <div className="sticky top-0 z-30 mb-4 pt-1">
            <div
              role="alert"
              aria-live="assertive"
              className={`p-4 rounded border-2 shadow ${
                hasil.status === 'valid' ? 'bg-green-50 border-green-500' :
                hasil.status === 'sudah_boarding' ? 'bg-yellow-50 border-yellow-500' :
                hasil.status === 'terlalu_awal' ? 'bg-orange-50 border-orange-500' :
                'bg-red-50 border-red-500'
              }`}
            >
              <p className={`text-[11px] font-black tracking-wide uppercase ${
                hasil.status === 'valid' ? 'text-green-700' :
                hasil.status === 'sudah_boarding' ? 'text-yellow-700' :
                hasil.status === 'terlalu_awal' ? 'text-orange-700' :
                'text-red-700'
              }`}>
                {hasil.status === 'valid' ? '✅ BOARDING TERCATAT' :
                 hasil.status === 'sudah_boarding' ? '⚠️ SUDAH PERNAH DI-SCAN' :
                 hasil.status === 'terlalu_awal' ? '⏰ BELUM WAKTUNYA' :
                 '⛔ BOARDING DITOLAK'}
              </p>
              <p className={`font-bold text-lg ${
                hasil.status === 'valid' ? 'text-green-700' :
                hasil.status === 'sudah_boarding' ? 'text-yellow-700' :
                hasil.status === 'terlalu_awal' ? 'text-orange-700' :
                'text-red-700'
              }`}>
                {hasil.pesan}
              </p>
              {hasil.pesanan && (
                <div className="text-sm mt-2 space-y-1 text-gray-900">
                  <p>Nama: <b>{hasil.pesanan.nama_penumpang}</b></p>
                  <p>Kursi: <b>{hasil.nomor_kursi}</b></p>
                  {hasil.balita && hasil.balita.length > 0 && (
                    <p>Balita ({hasil.balita.length}): <b>{hasil.balita.map((b) => b.nama_penumpang).join(', ')}</b></p>
                  )}
                  <p>Kapal: {hasil.pesanan.jadwal?.rute_asal} &rarr; {hasil.pesanan.jadwal?.rute_tujuan} ({formatJam(hasil.pesanan.jadwal?.jam_berangkat)})</p>
                </div>
              )}
              {hasil.status !== 'valid' && (
                <button onClick={() => { setHasil(null); safeResume(); fokusInputKode() }} className="mt-3 w-full bg-blue-600 text-white py-2 rounded font-medium hover:bg-blue-700">
                  Scan Lagi
                </button>
              )}
            </div>
          </div>
        )}

        <div className="bg-white p-4 rounded shadow mb-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-bold text-gray-900 text-sm">🔫 Scan dengan Alat Barcode / QR</p>
              <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">
                Tembakkan alat ke QR di tiket (kertas maupun layar HP). Alat bekerja seperti keyboard,
                jadi kodenya masuk sendiri ke kolom di bawah lalu langsung diproses. Tanpa driver, tanpa izin kamera.
              </p>
            </div>
            {memprosesAlat && <span className="text-[10px] text-blue-600 font-bold whitespace-nowrap">memproses…</span>}
            {jumlahBoarding > 0 && (
              <span className="text-[10px] text-green-700 font-bold whitespace-nowrap">{jumlahBoarding} boarding ✓</span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              prosesDariAlat()
            }}
            className="mt-3 flex gap-2"
          >
            <input
              ref={inputKodeRef}
              value={kodeAlat}
              onChange={(e) => ubahKodeAlat(e.target.value)}
              onKeyDown={(e) => {
                // Sebagian alat menutup kode dengan Tab, bukan Enter.
                if (e.key === 'Tab') {
                  e.preventDefault()
                  prosesDariAlat()
                }
              }}
              placeholder="Kode tiket (mis. TKT-…)"
              // text-base (16px) di layar kecil: di bawah 16px, Safari iPhone/iPad
              // otomatis zoom saat kolom difokuskan sehingga layar melompat dan
              // petugas bisa tidak sadar sudah kehilangan fokus kolom.
              className="flex-1 min-w-0 border border-gray-300 rounded px-3 py-2 text-base sm:text-sm text-gray-900 font-mono"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
              aria-label="Kode tiket dari alat scanner"
            />
            <button
              type="submit"
              disabled={memprosesAlat || !kodeAlat.trim()}
              className="bg-gray-900 text-white px-3 py-2 rounded text-xs font-bold hover:bg-gray-700 disabled:bg-gray-400 whitespace-nowrap"
            >
              Proses
            </button>
          </form>
          <p className="text-[10px] text-gray-500 mt-2">
            Kalau hasil tembakan tidak muncul, klik sekali di kolom itu lalu tembak ulang (fokus keyboard harus di halaman ini).
          </p>
          <p className="text-[10px] text-blue-700 bg-blue-50 rounded px-2 py-1 mt-1">
            Jendela scan: {labelBatasBoarding(batasBoarding)} (maksimal {TUTUP_SESUDAH_MENIT_MAKS} menit sesudah berangkat).
          </p>
          {/* Baris ini BUKTI ALAT, bukan hasil boarding. Warnanya sengaja netral
              (bukan hijau) supaya petugas tidak mengira tiket sudah tercatat
              boarding hanya karena alatnya berhasil mengirim kode. */}
          <p className={`text-[10px] mt-1 rounded px-2 py-1 ${kodeTerakhirAlat ? 'bg-gray-100 text-gray-700' : 'bg-gray-50 text-gray-500'}`}>
            {kodeTerakhirAlat ? (
              <>
                <b>Kode dari alat diterima:</b> <b className="font-mono">{kodeTerakhirAlat}</b> ({kodeTerakhirAlat.length} karakter)
                pukul {jamTerakhirAlat}. Ini <b>bukti alatnya jalan</b>, <b>bukan</b> hasil boarding — hasil boarding ada di kotak hasil.
              </>
            ) : (
              <>Menunggu kode dari alat. Kalau sudah menembak tapi tulisan ini tetap begini, berarti HP belum menerima ketikan
                dari alat (bukan masalah halaman) — cek lagi mode keyboard/HID alatnya.</>
            )}
          </p>
          <details className="mt-2 text-[10px] text-gray-600">
            <summary className="cursor-pointer font-bold text-gray-700">Cara menyambung ke HP / tablet</summary>
            <ul className="mt-1 space-y-1 list-disc pl-4 leading-relaxed">
              <li>
                <b>Bluetooth (paling praktis):</b> nyalakan alat → mode Bluetooth (scan barcode setelan di buku manual kalau perlu) →
                Pengaturan HP → Bluetooth → pilih nama alat (mis. <i>EZCODE…</i> / <i>Barcode Scanner</i>). Kalau diminta PIN: <b>0000</b> atau <b>1234</b>.
              </li>
              <li>
                <b>Dongle 2.4G:</b> colok dongle ke HP/tablet lewat <b>adapter OTG</b> (USB-C / micro-USB). Alat langsung terbaca seperti keyboard USB.
              </li>
              <li>
                <b>Keyboard layar hilang setelah pairing?</b> Itu NORMAL: HP menganggap alat = <b>keyboard fisik</b>, jadi keyboard layar
                disembunyikan. Pilih salah satu:
                <span className="block mt-1">
                  <b>Android:</b> Pengaturan → Sistem → Bahasa &amp; masukan → <b>Keyboard fisik</b> → nama alat → nyalakan
                  <b> “Tampilkan keyboard virtual”</b>.
                </span>
                <span className="block">
                  <b>Samsung:</b> Pengaturan → Manajemen umum → <b>Keyboard fisik</b> → nyalakan <b>“Tampilkan keyboard di layar”</b>.
                </span>
                <span className="block">
                  <b>iPad/iPhone:</b> tombol ⌨ di kanan bawah (iPad), atau matikan Bluetooth sebentar / lepaskan pairing saat perlu mengetik.
                </span>
                <span className="block">
                  <b>Cara paling aman:</b> login dulu (sebelum alat dipasangkan) — sesi petugas tetap tersimpan di perangkat ini,
                  jadi pairing cukup dilakukan setelah masuk.
                </span>
              </li>
              <li>Alat tetap bisa dipakai bergantian dengan kamera HP: kolom kode sudah difokuskan, jadi tinggal tembak.</li>
            </ul>
          </details>
        </div>

        <div className="bg-white p-4 rounded shadow mb-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-600 text-sm p-3 rounded mb-4 font-medium">
              {error}
            </div>
          )}

          <div id="qr-reader" className="w-full rounded overflow-hidden" />

          {!scannerAktif && !hasil && (
            <button onClick={mulaiScan} disabled={scanning} className="w-full bg-blue-600 text-white py-3 rounded hover:bg-blue-700 disabled:bg-gray-400 font-bold mt-2">
              {scanning ? 'Membuka Kamera...' : '📷 Buka Kamera'}
            </button>
          )}
          {scannerAktif && (
            <button onClick={stopScan} className="w-full mt-2 bg-red-600 text-white py-2 rounded hover:bg-red-700 text-sm font-bold">
              Hentikan Kamera
            </button>
          )}
        </div>

      </div>
    </div>
  )
}

export default function ScanPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <ScanContent />
    </Suspense>
  )
}