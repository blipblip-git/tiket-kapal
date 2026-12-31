'use client'

import { useEffect, useRef, useState, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import QRCode from 'qrcode'
import { supabase, getOperatorSession } from '@/lib/supabase'
import { fetchPublik } from '@/lib/publikFetch'
import { ambilPesananPublik, type PesananPublik } from '@/lib/publikPesanan'
import { formatJam } from '@/lib/periode'
import { singkatRute } from '@/lib/lokasi'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import SpinWarna from '@/components/SpinWarna'
import { berandaSesi } from '@/lib/beranda'
import LayarGalat from '@/components/LayarGalat'

type PesananItem = PesananPublik

type Detail = {
  rute_asal: string
  rute_tujuan: string
  tanggal: string
  jam_berangkat: string
  harga: number
}

/** Satu baris dari /api/publik/metode (biaya layanan per kanal). */
type MetodeBayar = {
  kode: string
  nama: string
  tipe: string
  biayaLayanan: number
  total: number
  manual: boolean
  /** Hanya ada di mode gateway: 'active' bisa dipilih, 'coming_soon' mati. */
  status?: 'active' | 'coming_soon'
  urutan?: number
  bentuk?: string
  catatan?: string | null
}

/** Tagihan nyata (Midtrans) — bentuk sama dari /tagihan dan /status. */
type InfoTagihan = {
  id: string
  kode_bayar: string
  status: string
  pg_provider: string | null
  is_test: boolean
  metode_kode: string | null
  kanal: string | null
  nama_kanal: string | null
  tipe_kanal: string | null
  payment_type: string | null
  va_bank: string | null
  va_nomor: string | null
  bill_key: string | null
  biller_code: string | null
  qr_string: string | null
  qr_url: string | null
  deeplink_url: string | null
  instruksi: string | null
  dasar: number
  biaya_layanan: number
  total_tagih: number
  expired_at: string | null
  paid_at: string | null
}

const rp = (nilai: number) => 'Rp ' + Math.max(0, Math.round(nilai)).toLocaleString('id-ID')

/** 05:00 — hitung mundur batas waktu tagihan. */
function hitungMundur(detik: number): string {
  const menit = Math.floor(Math.max(0, detik) / 60)
  const sisa = Math.max(0, detik) % 60
  return `${menit}:${String(sisa).padStart(2, '0')}`
}

/** Kabar akhir tagihan (dari /api/publik/status) yang perlu ditampilkan. */
const PESAN_AKHIR: Record<string, string> = {
  expired: 'Waktu pembayaran habis. Tagihan sudah kedaluwarsa.',
  gagal: 'Pembayaran gagal atau dibatalkan di gateway.',
  batal: 'Pesanan dibatalkan karena tagihan kedaluwarsa.',
  refund: 'Pembayaran sudah dikembalikan (refund).',
}

/**
 * Urutan grup kanal di layar pembayaran. QRIS selalu paling atas (walau belum
 * aktif), lalu Virtual Account, lalu e-Wallet — supaya daftar perbankan ringkas.
 */
const GRUP_KANAL: { tipe: string; judul: string }[] = [
  { tipe: 'qris', judul: 'QRIS' },
  { tipe: 'va', judul: 'Virtual Account' },
  { tipe: 'ewallet', judul: 'e-Wallet' },
  { tipe: 'retail', judul: 'Gerai Retail' },
  { tipe: 'manual', judul: 'Transfer Manual' },
]

/**
 * Kunci urut ABJAD nama kanal: "Bank Mandiri (Mandiri Bill)" -> "Mandiri",
 * supaya urutannya BNI, BRI, BSI, CIMB Niaga, Danamon, Mandiri, PermataBank
 * (bukan "Bank Mandiri" di paling atas).
 */
function namaUrut(nama: string): string {
  return String(nama || '')
    .replace(/^bank\s+/i, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
}

/** Label bentuk kanal yang pendek untuk baris ringkas (VA / QR / DEEPLINK). */
function labelBentuk(bentuk?: string): string {
  const b = String(bentuk || '').toLowerCase()
  if (b === 'va' || b === 'permata' || b === 'echannel') return 'VA'
  if (b === 'qr') return 'QR'
  return b ? b.toUpperCase() : ''
}

type GrupKanal = { tipe: string; judul: string; isi: MetodeBayar[] }

/** Kelompokkan kanal per jenis; isi tiap grup diurutkan abjad nama kanal. */
function kelompokkanKanal(daftar: MetodeBayar[]): GrupKanal[] {
  const hasil: GrupKanal[] = []
  for (const g of GRUP_KANAL) {
    const isi = daftar
      .filter((k) => String(k.tipe || '') === g.tipe)
      .sort((a, b) =>
        namaUrut(a.nama).localeCompare(namaUrut(b.nama), 'id', { sensitivity: 'base' })
      )
    if (isi.length > 0) hasil.push({ tipe: g.tipe, judul: g.judul, isi })
  }
  // Kanal dengan tipe tak dikenal tetap tampil (jangan hilang dari layar).
  const dikenal = new Set(GRUP_KANAL.map((g) => g.tipe))
  const lain = daftar.filter((k) => !dikenal.has(String(k.tipe || '')))
  if (lain.length > 0) hasil.push({ tipe: 'lain', judul: 'Lainnya', isi: lain })
  return hasil
}

/**
 * Daftar kanal ringkas: satu baris per kanal ("CIMB Niaga  Rp 154.000  VA").
 * Rincian biaya pelayanan / e-tiket / total muncul di popup konfirmasi setelah
 * baris diketuk, jadi tampilan VA semua perbankan tidak lagi panjang.
 */
function DaftarKanal({
  daftar,
  sedangBayar,
  onPilih,
}: {
  daftar: MetodeBayar[]
  sedangBayar: boolean
  onPilih: (k: MetodeBayar) => void
}) {
  return (
    <div className="space-y-3">
      {kelompokkanKanal(daftar).map((g) => (
        <div key={g.tipe}>
          <p className="mb-1.5 text-[10px] md:text-xs font-semibold uppercase tracking-wide text-gray-500">
            {g.judul}
          </p>
          <div className="space-y-1.5">
            {g.isi.map((k) =>
              k.status === 'coming_soon' ? (
                <div
                  key={k.kode}
                  className="w-full rounded-lg border border-dashed border-gray-200 bg-gray-50 px-3 py-2 text-gray-500"
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs md:text-sm font-medium">
                      {k.nama}
                    </span>
                    <span className="shrink-0 rounded-full bg-gray-200 px-2 py-0.5 text-[9px] font-bold uppercase text-gray-600 whitespace-nowrap">
                      Segera hadir
                    </span>
                  </span>
                  {k.catatan && (
                    <span className="mt-0.5 block text-[10px] leading-snug text-gray-500">
                      {k.catatan}
                    </span>
                  )}
                </div>
              ) : (
                <button
                  key={k.kode}
                  onClick={() => onPilih(k)}
                  disabled={sedangBayar}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 transition-colors bg-white text-gray-900 hover:border-blue-400 hover:bg-blue-50 disabled:opacity-60"
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-left text-xs md:text-sm font-semibold">
                      {k.nama}
                    </span>
                    <span className="shrink-0 text-xs md:text-sm font-bold text-blue-600 tabular-nums whitespace-nowrap">
                      {rp(k.total)}
                    </span>
                    <span className="w-[52px] shrink-0 text-right text-[9px] md:text-[10px] font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap">
                      {labelBentuk(k.bentuk)}
                    </span>
                  </span>
                </button>
              )
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Tulisan layar pembayaran mengikuti kanal yang dipilih pembeli. Tanpa gateway
 * semuanya masih simulasi, tapi minimal tidak menyesatkan (pilih Alfamart
 * jangan ditampilkan QR).
 */
function labelKanal(tipe: string): { judul: string; baris: [string, string] } {
  switch (tipe) {
    case 'qris':
      return { judul: 'Scan QR ini untuk membayar (mode simulasi)', baris: ['QR Code', '(simulasi)'] }
    case 'va':
      return { judul: 'Nomor Virtual Account (mode simulasi)', baris: ['Nomor VA', '(simulasi)'] }
    case 'retail':
      return { judul: 'Bayar di kasir Alfamart / Indomaret (mode simulasi)', baris: ['Kode Bayar', '(simulasi)'] }
    case 'ewallet':
      return { judul: 'Buka aplikasi e-wallet pilihanmu (mode simulasi)', baris: ['E-Wallet', '(simulasi)'] }
    case 'manual':
      return { judul: 'Transfer ke rekening platform (mode simulasi)', baris: ['Instruksi', 'Transfer'] }
    default:
      return { judul: 'Ikuti instruksi pembayaran (mode simulasi)', baris: ['Instruksi', '(simulasi)'] }
  }
}

function LayarMemuat({ teks }: { teks: string }) {
  return (
    <MemuatPenuh teks={teks} />
  )
}

function PembayaranContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pesananParam = searchParams.get('pesanan')

  const [pesananList, setPesananList] = useState<PesananItem[]>([])
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sedangBayar, setSedangBayar] = useState(false)
  const [step, setStep] = useState<'pilih' | 'qris' | 'tagihan'>('pilih')

  // MODE PEMBAYARAN (ditentukan server lewat /api/publik/metode):
  // - 'simulasi' = mode lama, "Saya Sudah Bayar" dicatat server (DEMO / belum ada
  //   gateway).
  // - 'gateway'  = bayar nyata lewat Midtrans: pilih kanal -> tagihan nyata
  //   (VA / bill key / QR / deeplink) -> halaman memantau status otomatis.
  const [mode, setMode] = useState<'simulasi' | 'gateway'>('simulasi')
  const [perluPratinjau, setPerluPratinjau] = useState(false)
  const [kunciPratinjau, setKunciPratinjau] = useState('')
  // true = gateway masih SANDBOX (uji coba): uang tidak ditarik, tagihan
  // ditandai is_test. Dipakai untuk menampilkan pemberitahuan uji coba.
  const [sandbox, setSandbox] = useState(false)
  const [kanalGateway, setKanalGateway] = useState<MetodeBayar[]>([])
  const [tagihan, setTagihan] = useState<InfoTagihan | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [sisaDetik, setSisaDetik] = useState(0)
  const [statusAkhir, setStatusAkhir] = useState('')
  const sudahPulih = useRef(false)

  // Biaya layanan per metode (dari server) + metode yang sedang dikonfirmasi.
  const [metode, setMetode] = useState<MetodeBayar[]>([])
  const [memuatMetode, setMemuatMetode] = useState(true)
  const [metodePilih, setMetodePilih] = useState<MetodeBayar | null>(null)
  const [konfirmasi, setKonfirmasi] = useState(false)
  // Biaya admin online per tiket dewasa milik penyewa pemilik jadwal.
  // Dihitung server (bisa diubah Superadmin), jadi jumlahnya tidak disalin
  // ke browser dan tidak bisa diakali pembeli.
  const [biayaAdmin, setBiayaAdmin] = useState(0)

  const pesananIds = pesananParam ? pesananParam.split(',').filter(Boolean) : []

  useEffect(() => {
    async function fetchData() {
      if (pesananIds.length === 0) {
        setError('Pesanan tidak ditemukan di URL')
        setLoading(false)
        return
      }

      try {
        const { data: p, error: errP } = await ambilPesananPublik(pesananIds)

        if (errP) throw new Error(errP)
        if (!p || p.length === 0) {
          setError('Data pesanan tidak ditemukan di database.')
          setLoading(false)
          return
        }

        const sudahDibayar = p.every(item => item.status === 'paid')
        if (sudahDibayar) {
          router.replace(`/etiket?pesanan=${pesananIds.join(',')}`)
          return
        }

        const sorted = pesananIds
          .map((id) => p.find((x) => x.id === id))
          .filter((x): x is PesananItem => !!x)

        setPesananList(sorted)

        if (sorted[0]) {
          const { data: j, error: errJ } = await supabase
            .from('jadwal')
            .select('rute_asal, rute_tujuan, tanggal, jam_berangkat, harga')
            .eq('id', sorted[0].jadwal_id)
            .single()

          if (errJ) throw errJ
          if (j) setDetail(j)
        }
      } catch (err: any) {
        console.error(err)
        setError('Gagal memuat data: ' + (err.message || 'Kesalahan tidak diketahui'))
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [pesananIds.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  // Biaya layanan tiap metode dihitung SERVER (tarif bisa diubah Superadmin,
  // jadi jangan disalin ke browser). Nominal dasar juga dari server.
  useEffect(() => {
    if (pesananIds.length === 0) {
      setMemuatMetode(false)
      return
    }

    let dibatalkan = false
    setMemuatMetode(true)

    fetchPublik(`/api/publik/metode?pesanan=${encodeURIComponent(pesananIds.join(','))}`)
      .then((res) => res.json())
      .then((hasil) => {
        if (dibatalkan) return
        if (Array.isArray(hasil?.metode) && hasil.metode.length > 0) {
          setMetode(hasil.metode as MetodeBayar[])
        }
        // Mode gateway: server sudah memastikan provider + server key ada dan
        // bukan DEMO. `kanal` = kanal Midtrans (aktif + segera hadir).
        const pakaiGateway = hasil?.mode === 'gateway'
        setMode(pakaiGateway ? 'gateway' : 'simulasi')
        setPerluPratinjau(Boolean(hasil?.perluPratinjau))
        setSandbox(Boolean(hasil?.sandbox))
        setKanalGateway(pakaiGateway && Array.isArray(hasil?.kanal) ? (hasil.kanal as MetodeBayar[]) : [])
        // Biaya admin penyewa (per tiket dewasa) — 0 kalau saklar mati/gratis.
        setBiayaAdmin(Math.max(0, Math.round(Number(hasil?.biayaAdmin) || 0)))
      })
      .catch(() => {
        // Daftar biaya gagal dimuat: halaman tetap bisa dipakai lewat tombol
        // cadangan (tanpa rincian biaya), jangan sampai pembeli terhenti.
      })
      .finally(() => {
        if (!dibatalkan) setMemuatMetode(false)
      })

    return () => {
      dibatalkan = true
    }
  }, [pesananIds.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleBatal() {
    if (pesananList.length === 0) return
    const ids = pesananList.map(p => p.id)
    // Bukti pemilik tiket: kode tiket ikut dikirim (lihat lib/publikKode.ts).
    const kode = Object.fromEntries(pesananList.map(p => [p.id, p.kode_tiket]))

    try {
      const res = await fetchPublik('/api/publik/batal', {
        method: 'POST',
        body: JSON.stringify({ ids, kode })
      })
      const hasil = await res.json()
      if (!res.ok) throw new Error(hasil.error || 'Gagal membatalkan pesanan.')
      setPesananList([])
    } catch (err: any) {
      setError(err.message || 'Gagal membatalkan pesanan.')
      return
    }

    // replace supaya halaman pembayaran yang sudah dibatalkan tidak tersisa
    // di riwayat (swipe-back tidak kembali ke pembayaran).
    const sesi = getOperatorSession()
    if (sesi) {
      router.replace('/dashboard/loket')
    } else {
      router.replace('/')
    }
  }

  async function handleBayarOnline() {
    if (pesananList.length === 0 || !detail || sedangBayar) return
    setSedangBayar(true)
    setError('')

    const ids = pesananList.map((p) => p.id)
    // Bukti pemilik tiket: kode tiket ikut dikirim (lihat lib/publikKode.ts).
    const kode = Object.fromEntries(pesananList.map((p) => [p.id, p.kode_tiket]))

    try {
      // Pembayaran diproses SERVER (mode simulasi). Browser tidak lagi punya
      // izin mengubah status pesanan/kursi, jadi tidak bisa memalsukan lunas.
      const response = await fetchPublik('/api/publik/bayar', {
        method: 'POST',
        // `metode` hanya dicatat sebagai pilihan pembeli (tidak mengubah harga:
        // biaya layanan tidak ditagihkan/dipotong di mode simulasi).
        body: JSON.stringify({ ids, kode, metode: metodePilih?.kode || null })
      })

      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal memproses pembayaran.')

      // 4. Redirect ke E-Tiket
      router.replace(`/etiket?pesanan=${ids.join(',')}`)
    } catch (err: any) {
      console.error('Error di handleBayarOnline:', err)
      setError(err.message || 'Terjadi kesalahan saat memproses pembayaran.')
      setSedangBayar(false)
    }
  }

  /**
   * Mode GATEWAY: minta server membuat tagihan NYATA untuk kanal terpilih.
   * Nominal dihitung server dari database; browser hanya mengirim id pesanan +
   * kode tiket (bukti pemilik) + kode kanal.
   */
  async function handleBuatTagihan(pilihan: MetodeBayar) {
    if (pesananList.length === 0 || sedangBayar) return
    const kunci = kunciPratinjau.trim()
    // Checkout publik masih dikunci dan kunci uji coba belum diisi: hentikan di
    // sini supaya pembeli tidak menunggu balasan 403 {perluPratinjau:true}.
    if (perluPratinjau && !kunci) {
      setError('Pembayaran online masih uji coba. Isi kunci uji coba di atas untuk mencoba alur ini.')
      return
    }
    setSedangBayar(true)
    setError('')
    setStatusAkhir('')
    const ids = pesananList.map((p) => p.id)
    const kode = Object.fromEntries(pesananList.map((p) => [p.id, p.kode_tiket]))
    try {
      const res = await fetchPublik('/api/publik/tagihan', {
        method: 'POST',
        headers: kunci ? { 'x-checkout-preview': kunci } : undefined,
        body: JSON.stringify({ ids, kode, metode: pilihan.kode }),
      })
      const hasil = await res.json()
      // 409 = masih ada tagihan pending di kanal lain: tagihannya tetap tampil.
      if (hasil?.tagihan) {
        setTagihan(hasil.tagihan as InfoTagihan)
        setStep('tagihan')
      }
      if (!res.ok) throw new Error(hasil?.error || 'Gagal membuat tagihan pembayaran.')
    } catch (err: any) {
      setError(err?.message || 'Gagal membuat tagihan pembayaran.')
    } finally {
      setSedangBayar(false)
    }
  }

  /** Tombol "Lanjut Bayar" di popup konfirmasi: beda jalur per mode. */
  function lanjutBayar() {
    if (!metodePilih) return
    setKonfirmasi(false)
    if (mode === 'gateway') {
      void handleBuatTagihan(metodePilih)
      return
    }
    setStep('qris')
  }

  // Hitung mundur batas waktu tagihan (dari expired_at server).
  useEffect(() => {
    if (step !== 'tagihan' || !tagihan?.expired_at) {
      setSisaDetik(0)
      return
    }
    const target = new Date(tagihan.expired_at).getTime()
    const hitung = () => setSisaDetik(Math.max(0, Math.floor((target - Date.now()) / 1000)))
    hitung()
    const timer = setInterval(hitung, 1000)
    return () => clearInterval(timer)
  }, [step, tagihan?.expired_at])

  // QR dari qr_string Midtrans (dipakai kalau gateway tidak mengirim URL gambar).
  useEffect(() => {
    const isi = tagihan?.qr_string || ''
    if (step !== 'tagihan' || !isi || tagihan?.qr_url) {
      setQrDataUrl('')
      return
    }
    let batal = false
    QRCode.toDataURL(isi, { width: 480, margin: 1 })
      .then((url) => {
        if (!batal) setQrDataUrl(url)
      })
      .catch(() => {
        // Gambar QR gagal dibuat: pembeli masih bisa memakai instruksi teks.
      })
    return () => {
      batal = true
    }
  }, [step, tagihan?.qr_string, tagihan?.qr_url])

  // Pemantau status di mode gateway: poll /api/publik/status tiap 5 detik
  // (database saja). Sesekali `cek=1` supaya tester tanpa webhook publik tetap
  // melihat lunas. Saat lunas -> pindah ke e-tiket.
  useEffect(() => {
    if (mode !== 'gateway' || pesananList.length === 0) return
    const utama = pesananList[0]
    let batal = false
    let putaran = 0

    async function cekStatus() {
      putaran += 1
      try {
        const cekGateway = putaran % 3 === 0
        const res = await fetchPublik(
          `/api/publik/status?pesanan=${encodeURIComponent(utama.id)}&kode=${encodeURIComponent(
            utama.kode_tiket
          )}${cekGateway ? '&cek=1' : ''}`
        )
        const hasil = await res.json()
        if (batal || !res.ok) return

        const t = hasil?.tagihan
        if (t && String(t.pg_provider || '') === 'midtrans') {
          setTagihan(t as InfoTagihan)
          // Pulihkan layar tagihan kalau pembeli menutup lalu membuka lagi
          // halaman ini (sekali saja; setelah itu pembeli bebas memilih kanal).
          if (!sudahPulih.current) {
            sudahPulih.current = true
            if (String(t.status || '') === 'pending') setStep('tagihan')
          }
        }

        const st = String(hasil?.status || '')
        if (st === 'paid') {
          router.replace(`/etiket?pesanan=${pesananList.map((p) => p.id).join(',')}`)
          return
        }
        if (PESAN_AKHIR[st]) setStatusAkhir(st)
      } catch {
        // Jaringan putus sesaat: putaran berikutnya mencoba lagi.
      }
    }

    cekStatus()
    const timer = setInterval(cekStatus, 5000)
    return () => {
      batal = true
      clearInterval(timer)
    }
  }, [mode, pesananList, router])

  // Layar galat wajib punya jalan pulang. Sebelumnya halaman ini berhenti di
  // tulisan polos "Error: ..." / "Data pesanan tidak lengkap." tanpa tombol.
  if (loading) return <LayarMemuat teks="Menyiapkan pembayaran..." />
  if (error && !detail) return <LayarGalat pesan={error} onKembali={() => router.replace(berandaSesi())} />
  if (pesananList.length === 0 || !detail) return <LayarGalat pesan="Data pesanan tidak lengkap." onKembali={() => router.replace(berandaSesi())} />

  // Orang yang DIBAYAR = dewasa + anak (> 3 th). Bayi (< 3 th) gratis dan
  // menempel di tiket orang tuanya, jadi tidak dihitung di sini.
  const jumlahTiket = pesananList.filter(p => !p.is_balita).length
  const totalHarga = detail.harga * jumlahTiket
  // Teks instruksi mengikuti kanal yang dipilih (mode simulasi).
  const kanal = labelKanal(metodePilih?.tipe || '')
  // Checkout publik masih dikunci (ENABLE_PUBLIC_CHECKOUT dan
  // ENABLE_SANDBOX_CHECKOUT belum 'true') → daftar kanal TETAP ditampilkan dan
  // petugas cukup mengisi kunci uji coba. Kalau mode sandbox +
  // ENABLE_SANDBOX_CHECKOUT=true, perluPratinjau sudah false sehingga pembeli
  // bisa langsung mencoba alur VA/QRIS sandbox tanpa kunci.
  // Tagihan nyata masih hidup: pesanan tidak boleh dibatalkan diam-diam
  // (uangnya bisa sudah ditransfer padahal tiketnya dihapus).
  const tagihanHidup = Boolean(tagihan && String(tagihan.status) === 'pending' && !statusAkhir)

  return (
    <div className="h-[100dvh] w-full bg-gray-100 flex flex-col overflow-hidden">
      
      <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
        <div className="max-w-md mx-auto">
          <h1 className="text-xl md:text-2xl font-bold text-gray-900">Pembayaran</h1>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full">
        <div className="max-w-md mx-auto p-3 md:p-4 space-y-3 md:space-y-4 pb-6">
          
          <div className="bg-white p-4 md:p-5 rounded-lg shadow-sm text-gray-900 border border-gray-200">
            <h2 className="font-bold mb-2 text-sm md:text-base text-gray-900">Detail Pesanan</h2>
            <div className="text-[11px] md:text-sm space-y-1.5 md:space-y-2 mb-3">
              <div className="flex justify-between">
                <span className="text-gray-600">Rute</span>
                <span className="font-medium text-gray-900">{singkatRute(detail.rute_asal, detail.rute_tujuan, ' → ')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Tanggal</span>
                <span className="font-medium text-gray-900">{detail.tanggal}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Jam</span>
                <span className="font-medium text-gray-900">{formatJam(detail.jam_berangkat)}</span>
              </div>
            </div>
            
            <hr className="my-2 md:my-3 border-gray-200" />
            
            <p className="font-bold text-gray-900 mb-1.5 text-xs md:text-sm">Daftar Penumpang ({pesananList.length} orang)</p>
            <div className="space-y-1 mb-2 md:mb-3 max-h-[100px] md:max-h-[150px] overflow-y-auto pr-1">
              {pesananList.map((p, idx) => (
                <div key={p.id} className="flex justify-between text-[11px] md:text-sm">
                  <span className="text-gray-900 truncate pr-2">
                    {idx + 1}. {p.nama_penumpang}
                    {p.is_balita && <span className="text-[9px] text-orange-600 ml-1">(Balita)</span>}
                    {!p.is_balita && p.is_anak && (
                      <span className="text-[9px] text-aqua-tua ml-1">(Anak)</span>
                    )}
                  </span>
                  <span className="text-[10px] md:text-xs text-gray-500 whitespace-nowrap">{p.kode_tiket}</span>
                </div>
              ))}
            </div>
            
            <hr className="my-2 md:my-3 border-gray-200" />
            
            <div className="flex items-center justify-between gap-3">
              {/* Satu baris: label dikecilkan sedikit supaya nama panjang tidak
                  turun ke baris kedua dan tetap sejajar dengan nominalnya. */}
              <span className="font-bold text-[10px] leading-tight tracking-tight text-gray-900 md:text-sm whitespace-nowrap">
                Harga Sebelum Biaya Pelayanan
              </span>
              <span className="font-bold text-blue-600 text-[13px] md:text-base whitespace-nowrap tabular-nums">
                Rp {(totalHarga + biayaAdmin * jumlahTiket).toLocaleString('id-ID')}
              </span>
            </div>
            <p className="text-[10px] md:text-xs text-gray-500 mt-1 text-right">
              (Silahkan pilih metode pembayaran untuk rincian)
            </p>
          </div>

          {step === 'pilih' && (
            <div className="bg-white p-4 md:p-5 rounded-lg shadow-sm border border-gray-200">
              <h2 className="font-bold text-gray-900 text-sm md:text-base">
                {mode === 'gateway' ? 'Pilih Kanal Pembayaran' : 'Pilih Metode Pembayaran'}
              </h2>
              <div className="mt-3">

                {memuatMetode && (
                  <div className="py-4 flex justify-center">
                    <SpinWarna ukuran={28} teks="Menghitung biaya layanan..." />
                  </div>
                )}

                {/* MODE GATEWAY: kanal Midtrans yang benar-benar aktif + yang
                    belum siap (tombol mati, alasannya ditulis). */}
                {!memuatMetode && mode === 'gateway' && (
                  <>
                    {/* Checkout publik masih dikunci: jangan menyembunyikan kanal,
                        cukup jelaskan + sediakan kotak kunci uji coba. */}
                    {perluPratinjau && (
                      <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
                        <p className="text-[11px] md:text-xs font-semibold text-amber-900">
                          Pembayaran online masih uji coba
                        </p>
                        <p className="mt-0.5 text-[10px] md:text-xs text-amber-800">
                          Daftar kanal di bawah sudah aktif, tapi untuk mencobanya perlu kunci uji
                          coba dari petugas. Pembeli umum: simpan kode pesanan lalu bayar di loket
                          / kasir kapal.
                        </p>
                        <label className="mt-2 block text-[10px] md:text-xs font-semibold text-amber-900">
                          Kunci uji coba (petugas)
                        </label>
                        <input
                          value={kunciPratinjau}
                          onChange={(e) => setKunciPratinjau(e.target.value)}
                          placeholder="Kunci uji coba"
                          autoComplete="off"
                          className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs md:text-sm text-gray-900 outline-none focus:border-blue-500"
                        />
                      </div>
                    )}

                    {/* Mode sandbox tanpa kunci: pembeli berhak tahu uangnya aman. */}
                    {!perluPratinjau && sandbox && (
                      <div className="mb-3 rounded-lg border border-blue-300 bg-blue-50 p-3">
                        <p className="text-[11px] md:text-xs font-semibold text-blue-900">
                          Mode uji coba (Sandbox)
                        </p>
                        <p className="mt-0.5 text-[10px] md:text-xs text-blue-800">
                          Pembayaran ini tidak menarik uang sungguhan. Tagihan dan tiket dari
                          transaksi uji ditandai sebagai data uji coba.
                        </p>
                      </div>
                    )}

                    {kanalGateway.length === 0 && (
                      <p className="py-3 text-center text-xs md:text-sm text-gray-600">
                        Belum ada kanal pembayaran yang aktif. Hubungi admin.
                      </p>
                    )}

                    {/* Ringkas satu baris per kanal, dikelompokkan QRIS →
                        Virtual Account → e-Wallet. Rincian biaya muncul di
                        popup konfirmasi setelah baris diketuk. */}
                    {kanalGateway.length > 0 && (
                      <DaftarKanal
                        daftar={kanalGateway}
                        sedangBayar={sedangBayar}
                        onPilih={(k) => { setMetodePilih(k); setKonfirmasi(true) }}
                      />
                    )}
                  </>
                )}

                {/* MODE SIMULASI: daftar metode lokal (tanpa gateway). */}
                {!memuatMetode && mode !== 'gateway' && metode.length > 0 && (
                  <DaftarKanal
                    daftar={metode}
                    sedangBayar={sedangBayar}
                    onPilih={(m) => { setMetodePilih(m); setKonfirmasi(true) }}
                  />
                )}

                {!memuatMetode && mode !== 'gateway' && metode.length === 0 && (
                  <button
                    onClick={() => setStep('qris')}
                    className="w-full bg-blue-600 text-white py-3 rounded-lg hover:bg-blue-700 font-medium text-left px-4 transition-colors shadow-sm"
                  >
                    <span className="block text-sm md:text-base">💳 Transfer / QRIS (Online)</span>
                    <span className="block text-[10px] md:text-xs font-normal mt-0.5 opacity-90">
                      Bayar dari rumah lewat HP. E-tiket langsung terbit.
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {step === 'tagihan' && tagihan && (
            <div className="bg-white p-4 md:p-5 rounded-lg shadow-sm border border-gray-200 text-gray-900">
              <h2 className="font-bold text-sm md:text-base">
                {tagihan.nama_kanal || 'Instruksi Pembayaran'}
              </h2>
              {tagihan.is_test && (
                <p className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  Mode uji (Sandbox) — jangan transfer uang sungguhan
                </p>
              )}

              <div className="mt-3 space-y-2 text-[11px] md:text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-600">Kode tagihan</span>
                  <span className="font-mono font-semibold break-all text-right">{tagihan.kode_bayar}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-600">Total bayar</span>
                  <span className="font-bold text-blue-600 tabular-nums">{rp(tagihan.total_tagih)}</span>
                </div>
              </div>

              <hr className="my-3 border-gray-200" />

              {/* Nomor VA (bank / e-wallet) */}
              {tagihan.va_nomor && (
                <div className="text-center">
                  <p className="text-[11px] md:text-xs text-gray-600">
                    Nomor Virtual Account{tagihan.va_bank ? ` ${tagihan.va_bank}` : ''}
                  </p>
                  <p className="mt-1 font-mono text-lg md:text-2xl font-bold tracking-wider break-all">
                    {tagihan.va_nomor}
                  </p>
                  <button
                    onClick={() => void navigator.clipboard?.writeText(tagihan.va_nomor || '').catch(() => {})}
                    className="mt-1 text-[11px] md:text-xs font-semibold text-blue-600 hover:underline"
                  >
                    Salin nomor
                  </button>
                </div>
              )}

              {/* Mandiri Bill: bill_key + biller_code */}
              {tagihan.bill_key && (
                <div className="text-center space-y-1">
                  <p className="text-[11px] md:text-xs text-gray-600">Kode Biller</p>
                  <p className="font-mono text-base md:text-xl font-bold tracking-wider">{tagihan.biller_code}</p>
                  <p className="text-[11px] md:text-xs text-gray-600">Bill Key</p>
                  <p className="font-mono text-lg md:text-2xl font-bold tracking-wider break-all">{tagihan.bill_key}</p>
                </div>
              )}

              {/* QR (QRIS / QR gateway) */}
              {(tagihan.qr_url || qrDataUrl || tagihan.qr_string) && (
                <div className="text-center">
                  <p className="mb-2 text-[11px] md:text-xs text-gray-600">Scan QR berikut untuk membayar</p>
                  {tagihan.qr_url || qrDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={tagihan.qr_url || qrDataUrl}
                      alt="QR pembayaran"
                      className="mx-auto w-40 h-40 md:w-52 md:h-52 object-contain rounded-lg border border-gray-200 bg-white"
                    />
                  ) : (
                    <p className="break-all rounded-lg bg-gray-50 p-2 font-mono text-[10px] text-gray-600">
                      {tagihan.qr_string}
                    </p>
                  )}
                </div>
              )}

              {/* GoPay / e-wallet: deeplink (di HP langsung buka aplikasi) */}
              {tagihan.deeplink_url && (
                <div className="mt-3 text-center">
                  <a
                    href={tagihan.deeplink_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block w-full rounded-lg bg-green-600 px-4 py-3 text-sm font-bold text-white hover:bg-green-700"
                  >
                    Buka Aplikasi Pembayaran
                  </a>
                  <p className="mt-1 break-all text-[10px] text-gray-500">{tagihan.deeplink_url}</p>
                </div>
              )}

              {tagihan.instruksi && (
                <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-[11px] md:text-xs text-gray-700 font-sans">
                  {tagihan.instruksi}
                </pre>
              )}

              <div className="mt-3 text-center">
                {sisaDetik > 0 ? (
                  <p className="inline-block rounded-full bg-red-50 px-3 py-1 text-[10px] md:text-xs font-bold text-red-600">
                    ⏳ Sisa waktu {hitungMundur(sisaDetik)}
                  </p>
                ) : (
                  <p className="inline-block rounded-full bg-gray-100 px-3 py-1 text-[10px] md:text-xs font-bold text-gray-600">
                    Batas waktu pembayaran berakhir
                  </p>
                )}
                <p className="mt-2 text-[10px] md:text-xs text-gray-500">
                  Halaman ini memeriksa status pembayaran otomatis. E-tiket terbit setelah lunas.
                </p>
              </div>

              {statusAkhir && (
                <p className="mt-3 rounded-lg bg-red-50 py-2 text-center text-[11px] md:text-xs font-bold text-red-600">
                  {PESAN_AKHIR[statusAkhir]}
                </p>
              )}
            </div>
          )}

          {step === 'qris' && (
            <div className="bg-white p-4 md:p-5 rounded-lg shadow-sm text-center text-gray-900 border border-gray-200">
              {metodePilih && (
                <div className="mb-2 md:mb-3">
                  <p className="text-xs md:text-sm font-semibold">{metodePilih.nama}</p>
                </div>
              )}
              <p className="text-xs md:text-sm text-gray-600 mb-2 md:mb-3">{kanal.judul}</p>
              
              <div className="bg-gray-50 w-32 h-32 md:w-48 md:h-48 mx-auto flex items-center justify-center rounded-lg border-2 border-dashed border-gray-300">
                <span className="text-gray-400 text-xs md:text-sm font-medium text-center">
                  {kanal.baris[0]}
                  <br />
                  {kanal.baris[1]}
                </span>
              </div>
              
              <p className="text-[10px] md:text-xs text-red-600 font-bold mt-2 md:mt-3 bg-red-50 inline-block px-3 py-1 rounded-full">
                ⏳ Batas waktu: 5 menit
              </p>
            </div>
          )}

          {error && <p className="text-red-600 text-xs md:text-sm font-bold text-center bg-red-50 py-2 rounded-lg">{error}</p>}
          
        </div>
      </div>

      <div className="flex-shrink-0 bg-white border-t border-gray-200 p-3 md:p-4 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-10">
        <div className="max-w-md mx-auto space-y-2">
          
          {step === 'qris' && (
            <>
              <button
                onClick={handleBayarOnline}
                disabled={sedangBayar}
                className="w-full bg-green-600 text-white py-3 rounded-lg hover:bg-green-700 disabled:bg-gray-400 font-bold text-sm md:text-base shadow-md transition-colors"
              >
                {sedangBayar
                  ? <SpinTombol teks="Memproses..." />
                  : `✓ Saya Sudah Bayar${metodePilih ? ' ' + rp(metodePilih.total) : ` (${jumlahTiket} tiket)`}`}
              </button>

              <button
                onClick={() => { setStep('pilih'); setError('') }}
                disabled={sedangBayar}
                className="w-full text-gray-600 py-2 text-xs md:text-sm hover:underline font-medium"
              >
                ← Ganti metode pembayaran
              </button>
            </>
          )}

          {step === 'tagihan' && (
            <>
              {statusAkhir ? (
                <button
                  onClick={() => { setStep('pilih'); setStatusAkhir(''); setError('') }}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg hover:bg-blue-700 font-bold text-sm md:text-base shadow-md transition-colors"
                >
                  Pilih Kanal Pembayaran Lain
                </button>
              ) : (
                <button
                  onClick={() => { setStep('pilih'); setError('') }}
                  className="w-full text-gray-600 py-2 text-xs md:text-sm hover:underline font-medium"
                >
                  ← Pilih kanal pembayaran lain
                </button>
              )}
            </>
          )}

          {/* Tagihan nyata masih hidup: jangan biarkan pesanan dihapus diam-diam
              (pembeli bisa sudah transfer padahal tiketnya dibatalkan). */}
          {!tagihanHidup && (
            <button
              onClick={handleBatal}
              className="w-full text-red-600 py-2 text-xs md:text-sm font-bold hover:underline"
            >
              ✕ Batalkan Pesanan
            </button>
          )}

        </div>
      </div>

      {/* Popup konfirmasi: rincian sebelum lanjut ke pembayaran. */}
      {konfirmasi && metodePilih && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white w-full md:max-w-sm rounded-t-2xl md:rounded-xl p-4 md:p-5 shadow-xl text-gray-900">
            <h3 className="font-bold text-base md:text-lg mb-2">Konfirmasi Pembayaran</h3>

            <div className="text-[11px] md:text-sm space-y-1.5">
              <div className="flex justify-between">
                <span className="text-gray-600">Metode</span>
                <span className="font-medium text-right">{metodePilih.nama}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Harga tiket</span>
                <span className="font-medium">{rp(metodePilih.total - metodePilih.biayaLayanan)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Biaya layanan</span>
                <span className={`font-medium ${metodePilih.biayaLayanan > 0 ? 'text-orange-600' : 'text-green-600'}`}>
                  {metodePilih.biayaLayanan > 0 ? rp(metodePilih.biayaLayanan) : 'Gratis'}
                </span>
              </div>
              <div className="flex justify-between border-t border-gray-200 pt-1.5">
                <span className="font-bold">Total dibayar</span>
                <span className="font-bold text-blue-600">{rp(metodePilih.total)}</span>
              </div>
            </div>

            {mode === 'gateway' && (
              <p className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-[10px] md:text-xs text-blue-900">
                Tagihan nyata akan dibuat lewat {metodePilih.nama}. Selesaikan pembayaran
                sebelum batas waktunya, e-tiket terbit otomatis setelah lunas.
              </p>
            )}

            <button
              onClick={lanjutBayar}
              disabled={sedangBayar}
              className="w-full mt-4 bg-blue-600 text-white py-3 rounded-lg hover:bg-blue-700 disabled:bg-gray-400 font-bold text-sm md:text-base shadow-sm transition-colors"
            >
              {sedangBayar
                ? <SpinTombol teks="Membuat tagihan..." />
                : `Lanjut Bayar ${rp(metodePilih.total)}`}
            </button>
            <button
              onClick={() => setKonfirmasi(false)}
              className="w-full mt-1 text-gray-600 py-2 text-xs md:text-sm hover:underline font-medium"
            >
              Pilih metode lain
            </button>
          </div>
        </div>
      )}

    </div>
  )
}

export default function PembayaranPage() {
  return (
    <Suspense fallback={<LayarMemuat teks="Menyiapkan pembayaran..." />}>
      <PembayaranContent />
    </Suspense>
  )
}