'use client'

import { useEffect, useState, useMemo, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase, catatAudit } from '@/lib/supabase'
import { snapshotFee } from '@/lib/fee'
import { kunciKursi, lepasKunciKursi, nomorKursiTerpakai } from '@/lib/segmen'
import { sudahBerangkat } from '@/lib/hariIni'
import MemuatPenuh from '@/components/MemuatPenuh'
import LayarGalat from '@/components/LayarGalat'
import SpinTombol from '@/components/SpinTombol'
import PeringatanModal from '@/components/PeringatanModal'
import KtpScanner from '@/components/KtpScanner'
import { SCAN_KTP_AKTIF } from '@/lib/fiturKtp'
import { keJudul } from '@/lib/teks'
import { bersihkanIdentitas, bersihkanNik, identitasTersamar, pesanIdentitasTidakValid, pesanNomorHpWajib, type JenisIdentitas } from '@/lib/nik'
import { simpanNikUtuh } from '@/lib/nikSimpan'
import { pilihKursiAnak } from '@/lib/kursiAnak'
import { operatorEfektif, pesanTolakLintasPenyewa } from '@/lib/tenant'
import {
  BATAS_JUAL_OFFLINE_BAWAAN,
  ambilBatasJualOffline,
  lewatBatasJualOffline,
  pesanLewatBatasJualOffline,
} from '@/lib/batasJualOfflineDb'

type ProfilePetugas = {
  id: string
  nama: string
  role: string
  lokasi: string
  email: string
  nomor_hp?: string
  /** Penyewa pemilik akun (kosong pada sesi lama sebelum operator_id disimpan). */
  operator_id?: string | null
}

type KursiInfo = {
  id: string
  nomor_kursi: string
  status: string
}

type JadwalInfo = {
  id: string
  rute_asal: string
  rute_tujuan: string
  tanggal: string
  jam_berangkat: string
  harga: number
  /** Pemilik kapal (profiles.id Admin Utama) - sumber fee offline penyewa. */
  operator_id: string | null
  kapal_id: string
  nama_kapal: string
  layout_kursi: string
  kapasitas: number
}

/**
 * Satu blok form = satu penumpang DEWASA (satu kursi yang dipilih di denah).
 *
 * Bayi & anak diisi DI DALAM blok orang tuanya, tetapi hasilnya berbeda:
 *  - `balita` (bayi < 3 th): gratis, dipangku, TANPA kursi, ikut tiket ortu
 *  - `anak` (> 3 th): bayar penuh, dapat kursi SENDIRI yang dipilih sistem di
 *    sebelah kursi orang tuanya (lib/kursiAnak.pilihKursiAnak)
 *
 * Jadi jumlah tiket = 1 per blok (dewasa) + jumlah anak. Bayi tidak menambah
 * tiket. Karena blok selalu dewasa, transaksi mustahil "tanpa orang tua".
 */
type Penumpang = {
  nama: string
  /**
   * NIK (KTP) atau nomor paspor untuk penjualan offline — opsional (sistem
   * Syahbandar belum aktif). Aturan sesuai `jenis_identitas`: KTP harus tepat
   * 16 digit angka; paspor 6–9 karakter huruf/angka. Yang disimpan ke database
   * versi tersamar, versi utuh ke tabel tertutup pesanan_nik.
   */
  nik: string
  /** 'ktp' (WNI) atau 'paspor' (warga negara asing). */
  jenis_identitas: JenisIdentitas
  jenis_kelamin: string
  /** Nama anak > 3 th (bayar penuh, kursi otomatis sebelah kursi ini). */
  anak: string[]
  balita: string[]
}


function LoketJualContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const jadwalId = searchParams.get('jadwal')

  const [profile, setProfile] = useState<ProfilePetugas | null>(null)
  const [jadwal, setJadwal] = useState<JadwalInfo | null>(null)
  const [kursiList, setKursiList] = useState<KursiInfo[]>([])
  const [kursiDipilih, setKursiDipilih] = useState<string[]>([])
  const [penumpangList, setPenumpangList] = useState<Penumpang[]>([])
  const [noHp, setNoHp] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingSubmit, setLoadingSubmit] = useState(false)
  const [error, setError] = useState('')
  /** Batas penjualan tiket offline (hari ke depan) milik penyewa ini. */
  const [batasHari, setBatasHari] = useState(BATAS_JUAL_OFFLINE_BAWAAN)
  /** Popup peringatan (mis. Nomor HP belum diisi) — transaksi ditahan. */
  const [peringatan, setPeringatan] = useState<{ judul: string; pesan: string } | null>(null)
  const [step, setStep] = useState<'pilih-kursi' | 'form'>('pilih-kursi')
  
  const [metodeBayar, setMetodeBayar] = useState<'cash' | 'qris'>('cash')
  const [showQrisModal, setShowQrisModal] = useState(false)
  const [showCashModal, setShowCashModal] = useState(false)
  // Indeks penumpang yang sedang membuka panel "Scan KTP" (null = tertutup).
  // Selalu `null` selama lib/fiturKtp: SCAN_KTP_AKTIF = false.
  const [showScannerIndex, setShowScannerIndex] = useState<number | null>(null)

  useEffect(() => {
    async function init() {
      setKursiDipilih([])
      setPenumpangList([])
      
      const sesi = localStorage.getItem('petugas_session')
      if (!sesi) {
        router.push('/login')
        return
      }
      const p = JSON.parse(sesi) as ProfilePetugas

      if (
        p.role !== 'petugas_loket' && 
        p.role !== 'petugas_mobile' && 
        p.role !== 'terminal_keberangkatan' && 
        p.role !== 'admin_utama'
      ) {
        setError('Anda tidak punya akses ke halaman ini')
        setLoading(false)
        return
      }
      setProfile(p)

      if (!jadwalId) {
        setError('Jadwal tidak ditemukan di URL')
        setLoading(false)
        return
      }

      const { data: j, error: errJ } = await supabase
        .from('jadwal')
        .select('id, rute_asal, rute_tujuan, tanggal, jam_berangkat, harga, operator_id, kapal_id, status_jadwal')
        .eq('id', jadwalId)
        .single()

      if (errJ || !j) {
        setError('Jadwal tidak ditemukan')
        setLoading(false)
        return
      }

      if (j.status_jadwal === 'berangkat') {
        setError('Jadwal ini sudah closing — tidak bisa jual tiket lagi.')
        setLoading(false)
        return
      }

      // Tab loket bisa dibiarkan terbuka melewati jam berangkat (atau tengah
      // malam). Tanpa cek ini, tiket untuk kapal yang sudah berangkat tetap
      // bisa dicetak dari halaman yang basi.
      if (sudahBerangkat(j.tanggal, j.jam_berangkat)) {
        setError('Keberangkatan ini sudah lewat — tiket tidak bisa dijual lagi. Muat ulang halaman untuk jadwal terbaru.')
        setLoading(false)
        return
      }

      const { data: kap } = await supabase
        .from('kapal')
        .select('nama, kapasitas, layout_kursi, operator_id')
        .eq('id', j.kapal_id)
        .single()

      // Penjaga lintas penyewa. Tanpa ini, loket bisa memilih jadwal kapal
      // operator lain (semua jadwal memang bisa dibaca), mengisi seluruh form,
      // lalu baru ditolak database saat menyimpan pesanan dengan pesan
      // "new row violates row-level security policy for table pesanan".
      const pemilikJadwal = j.operator_id || kap?.operator_id || null
      const operatorSendiri = await operatorEfektif(p as any)
      if (operatorSendiri && pemilikJadwal && pemilikJadwal !== operatorSendiri) {
        setError(
          'Jadwal ini milik operator lain. Anda hanya bisa menjual tiket kapal perusahaan Anda sendiri. Kembali dan pilih jadwal kapal Anda.'
        )
        setLoading(false)
        return
      }

      // Pagar terakhir batas penjualan tiket offline (diatur Admin Utama di
      // /pengaturan). Halaman ini bisa dibuka langsung lewat URL
      // (`?jadwal=<id>`), jadi batasnya harus dicek ulang di sini — bukan cuma
      // di layar pemilihan tanggal.
      const batasToko = await ambilBatasJualOffline(operatorSendiri)
      setBatasHari(batasToko)
      if (lewatBatasJualOffline(j.tanggal, batasToko)) {
        setError(pesanLewatBatasJualOffline(batasToko))
        setLoading(false)
        return
      }

      setJadwal({
        id: j.id,
        rute_asal: j.rute_asal,
        rute_tujuan: j.rute_tujuan,
        tanggal: j.tanggal,
        jam_berangkat: j.jam_berangkat,
        harga: j.harga,
        operator_id: j.operator_id || null,
        kapal_id: j.kapal_id,
        nama_kapal: kap?.nama || '-',
        layout_kursi: kap?.layout_kursi || 'tanpa_layout',
        kapasitas: kap?.kapasitas || 0,
      })

      await fetchKursi({
        kapal_id: j.kapal_id,
        tanggal: j.tanggal,
        jam_berangkat: j.jam_berangkat,
        rute_asal: j.rute_asal,
        rute_tujuan: j.rute_tujuan,
      })
      setLoading(false)
    }

    init()
  }, [jadwalId, router])

  async function fetchKursi(info?: {
    kapal_id?: string
    tanggal?: string
    jam_berangkat?: string
    rute_asal?: string
    rute_tujuan?: string
  }) {
    const { data: kursiData, error: errK } = await supabase
      .from('kursi')
      .select('id, nomor_kursi, status')
      .eq('jadwal_id', jadwalId)

    if (errK) {
      setError('Gagal ambil kursi: ' + errK.message)
      return
    }

    // Status kursi per POTONGAN JALAN (segmen). Kalau tabel kursi_pakai belum
    // ada, tetap pakai status lama (mode legacy).
    let terpakai: Set<string> | null = null
    if (info?.kapal_id && info?.tanggal && info?.jam_berangkat) {
      const hasil = await nomorKursiTerpakai(supabase, {
        kapal_id: info.kapal_id,
        tanggal: info.tanggal,
        jam_berangkat: info.jam_berangkat,
        rute_asal: info.rute_asal || '',
        rute_tujuan: info.rute_tujuan || '',
      })
      if (hasil.aktif) terpakai = hasil.nomor
    }

    const kursiBersih = (kursiData || []).map((k: any) => {
      if (terpakai) {
        // Kursi dianggap terisi kalau intervalnya sudah dipakai, ATAU terjual
        // di jadwal ini (data lama).
        const dipakai = terpakai.has(String(k.nomor_kursi)) || k.status === 'terisi'
        return { ...k, status: dipakai ? 'terisi' : 'kosong' }
      }
      if (k.status === 'hold') {
        return { ...k, status: 'kosong' }
      }
      return k
    })

    const sortedKursi = kursiBersih.sort((a: any, b: any) => {
      const numA = parseInt(a.nomor_kursi, 10)
      const numB = parseInt(b.nomor_kursi, 10)
      return numA - numB
    })

    setKursiList(sortedKursi)
  }

  function toggleKursi(kursiId: string, status: string) {
    if (status !== 'kosong') return
    setKursiDipilih((prev) =>
      prev.includes(kursiId)
        ? prev.filter((id) => id !== kursiId)
        : [...prev, kursiId]
    )
  }

  function lanjutKeForm() {
    if (kursiDipilih.length === 0) {
      alert('Pilih minimal 1 kursi dulu bray.')
      return
    }
    setPenumpangList(
      kursiDipilih.map(() => ({ nama: '', nik: '', jenis_identitas: 'ktp' as JenisIdentitas, jenis_kelamin: '', anak: [] as string[], balita: [] as string[] }))
    )
    setShowScannerIndex(null)
    setStep('form')
  }

  function kembaliKeKursi() {
    setStep('pilih-kursi')
    setPenumpangList([])
    setError('')
  }

  function updatePenumpang(idx: number, field: keyof Penumpang, value: any) {
    // Nama penumpang dirapikan saat diketik: \"WAWAN\" -> \"Wawan\".
    const nilai = field === 'nama' ? keJudul(String(value)) : value
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], [field]: nilai }
    setPenumpangList(baru)
  }

  /**
   * Ganti jenis identitas penumpang (KTP <-> Paspor). Isian identitas
   * dikosongkan karena aturannya berbeda (NIK 16 digit vs paspor 6–9 karakter).
   */
  function gantiJenisIdentitas(idx: number, jenis: JenisIdentitas) {
    if (penumpangList[idx]?.jenis_identitas === jenis) return
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], jenis_identitas: jenis, nik: '' }
    setPenumpangList(baru)
  }

  /**
   * Hasil "Scan KTP" (components/KtpScanner) dipakai untuk penumpang yang
   * panelnya sedang terbuka. Nama dirapikan sama seperti saat diketik manual
   * (`keJudul`), NIK dibersihkan jadi maksimal 16 digit. Keduanya diubah dalam
   * SATU setPenumpangList supaya perubahan nama tidak tertimpa perubahan NIK.
   */
  const handleKtpScanSuccess = (nama: string, nik: string) => {
    if (showScannerIndex === null) return
    const idx = showScannerIndex
    const baru = [...penumpangList]
    const lama = baru[idx]
    if (!lama) {
      setShowScannerIndex(null)
      return
    }
    baru[idx] = {
      ...lama,
      nama: nama ? keJudul(nama) : lama.nama,
      // Hasil scan selalu KTP, jadi jenis identitas ikut dikembalikan ke 'ktp'.
      jenis_identitas: 'ktp',
      nik: bersihkanNik(nik) || lama.nik,
    }
    setPenumpangList(baru)
    setShowScannerIndex(null)
  }

  const toggleBalita = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = {
      ...baru[idx],
      balita: baru[idx].balita.length > 0 ? [] : ['']
    }
    setPenumpangList(baru)
  }

  const tambahBalita = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], balita: [...baru[idx].balita, ''] }
    setPenumpangList(baru)
  }

  const updateBalita = (idx: number, balitaIdx: number, value: string) => {
    const baru = [...penumpangList]
    const listBaru = [...baru[idx].balita]
    listBaru[balitaIdx] = keJudul(value)
    baru[idx] = { ...baru[idx], balita: listBaru }
    setPenumpangList(baru)
  }

  const hapusBalita = (idx: number, balitaIdx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], balita: baru[idx].balita.filter((_, i) => i !== balitaIdx) }
    setPenumpangList(baru)
  }

  /**
   * ANAK (> 3 th): centang di blok orang tua, namanya diisi di kotak aqua.
   * Anak TIDAK menjadi blok penumpang baru — kursinya dipilih sistem di
   * sebelah kursi orang tuanya, jadi petugas tidak perlu kembali ke denah.
   */
  const toggleAnak = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: baru[idx].anak.length > 0 ? [] : [''] }
    setPenumpangList(baru)
  }

  const tambahAnak = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: [...baru[idx].anak, ''] }
    setPenumpangList(baru)
  }

  const updateAnak = (idx: number, anakIdx: number, value: string) => {
    const baru = [...penumpangList]
    const listBaru = [...baru[idx].anak]
    listBaru[anakIdx] = keJudul(value)
    baru[idx] = { ...baru[idx], anak: listBaru }
    setPenumpangList(baru)
  }

  const hapusAnak = (idx: number, anakIdx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: baru[idx].anak.filter((_, i) => i !== anakIdx) }
    setPenumpangList(baru)
  }

  /**
   * Kursi yang TIDAK boleh dipakai saat sistem memilihkan kursi otomatis:
   * kursi yang sudah terisi/hold + kursi yang sudah masuk keranjang transaksi ini.
   */
  const kursiTidakTersedia = useMemo(() => {
    const terpakai = new Set<string>()
    for (const k of kursiList) {
      if (k.status !== 'kosong') terpakai.add(k.id)
    }
    for (const id of kursiDipilih) terpakai.add(id)
    return terpakai
  }, [kursiList, kursiDipilih])

  /**
   * Kursi otomatis untuk SETIAP anak, dihitung dengan aturan yang sama seperti
   * form pembeli & server (`lib/kursiAnak.pilihKursiAnak`): sebelah kiri/kanan
   * kursi orang tuanya; kalau kedua kursi sebelah sudah terisi, dipakai kursi
   * terdekat yang masih kosong.
   *
   * Kunci peta: `${indeksBlokDewasa}-${indeksAnak}`. Nilai `id` kosong berarti
   * kapal sudah penuh → transaksi ditahan (bukan dijual tanpa kursi).
   */
  const kursiAnakOtomatis = useMemo(() => {
    const peta = new Map<
      string,
      { id: string; nomor: string; bergeser: boolean; nomorSebelah: string; nomorInduk: string }
    >()
    if (kursiList.length === 0 || kursiDipilih.length === 0) return peta

    // Kursi terisi orang lain + kursi dewasa transaksi ini tidak boleh dipakai.
    const terpakai = new Set<string>(kursiTidakTersedia)
    // Hanya kursi yang benar-benar terisi ORANG LAIN yang memicu info
    // "kursi sebelah sudah terisi". Kursi dewasa/anak lain di transaksi yang
    // sama bukan alasan menakuti petugas.
    const terpakaiOrangLain = new Set<string>()
    for (const k of kursiList) {
      if (k.status !== 'kosong') terpakaiOrangLain.add(String(k.id))
    }

    penumpangList.forEach((p, idx) => {
      const kursiIndukId = kursiDipilih[idx]
      if (!kursiIndukId) return
      p.anak.forEach((_, aIdx) => {
        const hasil = pilihKursiAnak({
          semuaKursi: kursiList,
          kursiIndukId,
          terpakai,
          layout: jadwal?.layout_kursi || null,
        })
        // Kursi yang sudah diberikan ke anak sebelumnya ikut dikunci supaya
        // dua anak tidak mungkin mendapat kursi yang sama.
        if (hasil.kursi) terpakai.add(String(hasil.kursi.id))
        peta.set(`${idx}-${aIdx}`, {
          id: hasil.kursi ? String(hasil.kursi.id) : '',
          nomor: hasil.kursi ? String(hasil.kursi.nomor_kursi) : '',
          bergeser: Boolean(hasil.kursiSebelah && terpakaiOrangLain.has(String(hasil.kursiSebelah.id))),
          nomorSebelah: String(hasil.kursiSebelah?.nomor_kursi || ''),
          nomorInduk: hasil.nomorInduk,
        })
      })
    })

    return peta
  }, [kursiList, kursiDipilih, penumpangList, kursiTidakTersedia, jadwal?.layout_kursi])

  /** Jumlah anak > 3 th di seluruh blok (masing-masing dapat 1 kursi + 1 tiket). */
  const jumlahAnak = penumpangList.reduce((n, p) => n + p.anak.length, 0)

  /** Total kursi terpakai transaksi: kursi dewasa (dipilih) + kursi anak otomatis. */
  const totalKursi = kursiDipilih.length + jumlahAnak

  /** Buang 1 blok penumpang beserta kursinya (mis. salah tekan tambah kursi). */
  function hapusKursiBlok(idx: number) {
    if (kursiDipilih.length <= 1) return
    setKursiDipilih(kursiDipilih.filter((_, i) => i !== idx))
    setPenumpangList(penumpangList.filter((_, i) => i !== idx))
  }

  function generateKodeTiket(idx: number, isBalita: boolean, isAnak = false) {
    // BALITA- = bayi dipangku (gratis), ANK- = anak > 3 th (bayar penuh).
    const prefix = isBalita ? 'BALITA-' : isAnak ? 'ANK-' : 'TKT-'
    return prefix + Date.now() + '-L' + idx + '-' + Math.floor(Math.random() * 1000)
  }

  function generateUuid() {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID()
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0
      const v = c === 'x' ? r : (r & 0x3) | 0x8
      return v.toString(16)
    })
  }

  function getJamTransaksi(date: Date = new Date()) {
    const hh = String(date.getHours()).padStart(2, '0')
    const mm = String(date.getMinutes()).padStart(2, '0')
    const ss = String(date.getSeconds()).padStart(2, '0')
    return `${hh}:${mm}:${ss}`
  }

  function handleTombolBayar(e: React.FormEvent) {
    e.preventDefault()

    // Tab yang dibiarkan terbuka bisa melewati tengah malam / perubahan
    // setelan, jadi batas penjualan dicek lagi tepat sebelum transaksi.
    if (jadwal && lewatBatasJualOffline(jadwal.tanggal, batasHari)) {
      setError(pesanLewatBatasJualOffline(batasHari))
      return
    }

    for (let i = 0; i < penumpangList.length; i++) {
      if (!penumpangList[i].nama) {
        setError(`Nama penumpang ${i + 1} wajib diisi`)
        return
      }
      // Identitas (NIK / paspor) opsional: hanya diperiksa kalau penjual
      // memang mengisinya. Aturannya mengikuti jenis identitas yang dipilih.
      const pesanIdentitas = pesanIdentitasTidakValid(
        penumpangList[i].jenis_identitas,
        penumpangList[i].nik,
        `penumpang ${i + 1}`
      )
      if (pesanIdentitas) {
        setError(pesanIdentitas)
        return
      }
      if (penumpangList[i].jenis_kelamin !== 'L' && penumpangList[i].jenis_kelamin !== 'P') {
        setError(`Jenis kelamin penumpang ${i + 1} wajib dipilih (L/P).`)
        return
      }
      const balitaKosong = penumpangList[i].balita.findIndex((n) => !n.trim())
      if (balitaKosong !== -1) {
        const labelBalita = penumpangList[i].balita.length > 1 ? ` ${balitaKosong + 1}` : ''
        setError(`Nama bayi${labelBalita} untuk penumpang ${i + 1} wajib diisi.`)
        return
      }
      // Nama anak (> 3 th) wajib: namanya yang dicetak di tiket ANK- milik anak.
      const anakKosong = penumpangList[i].anak.findIndex((n) => !n.trim())
      if (anakKosong !== -1) {
        const labelAnak = penumpangList[i].anak.length > 1 ? ` ${anakKosong + 1}` : ''
        setError(`Nama anak${labelAnak} untuk penumpang ${i + 1} wajib diisi.`)
        return
      }
      // Kursi anak dipilih sistem: kalau tidak dapat kursi, kapal sudah penuh.
      for (let aIdx = 0; aIdx < penumpangList[i].anak.length; aIdx++) {
        if (!kursiAnakOtomatis.get(`${i}-${aIdx}`)?.id) {
          setError(
            'Tidak ada kursi kosong lagi untuk anak di jadwal ini. ' +
              'Kurangi jumlah anak atau pilih jadwal/kapal lain.'
          )
          return
        }
      }
    }

    // Nomor HP WAJIB untuk semua penjualan offline: kalau kosong/tidak valid,
    // transaksi ditahan dan muncul popup peringatan.
    const pesanHp = pesanNomorHpWajib(noHp)
    if (pesanHp) {
      setError(pesanHp)
      setPeringatan({
        judul: !noHp.trim() ? 'Nomor HP Wajib Diisi' : 'Nomor HP Tidak Valid',
        pesan: pesanHp,
      })
      return
    }
    setError('')
    setPeringatan(null)

    if (metodeBayar === 'qris') {
      setShowQrisModal(true)
    } else {
      setShowCashModal(true)
    }
  }

  async function prosesPesanan() {
    if (!profile || !jadwal) return
    setError('')
    setShowQrisModal(false)
    setShowCashModal(false)

    // Penjaga terakhir sebelum uang diterima: jam keberangkatan mungkin sudah
    // lewat sejak halaman dibuka (kasir menunda, atau tab semalaman).
    if (sudahBerangkat(jadwal.tanggal, jadwal.jam_berangkat)) {
      setError('Keberangkatan ini sudah lewat — transaksi dibatalkan. Pilih jadwal lain.')
      return
    }

    const totalHarga = totalKursi * jadwal.harga
    setLoadingSubmit(true)

    try {
      const sekarang = new Date()
      const waktuKonfirmasi = sekarang.toISOString()
      const jamTransaksi = getJamTransaksi(sekarang)
      const grupId = generateUuid()
      
      // Semua akun staf (petugas loket/mobile/keberangkatan) memakai satu kanal:
      // 'petugas'. Label lama ('loket','mobile','keberangkatan') hanya dipakai
      // untuk membaca data historis.
      const kanalPesanan = 'petugas'

      const identitasPenjual = profile.nomor_hp || profile.email || profile.nama

      // Fee dibekukan saat menjual (fee platform offline + fee agen bila ada).
      const feeSnapshot = await snapshotFee(profile, kanalPesanan, jadwal?.operator_id || null)

      const pesananData: any[] = []
      const kunciList: { nomor_kursi: string; pesanan_id: string }[] = []
      // Identitas utuh (NIK 16 digit / paspor 6–9 karakter) ditulis ke tabel
      // tertutup pesanan_nik setelah baris pesanan tersimpan. Kolom
      // pesanan.nik tetap versi TERSAMAR.
      const nikList: { id: string; nik: string; jenis: JenisIdentitas }[] = []
      // Kursi dewasa + kursi anak otomatis; semuanya di-set 'terisi' setelah
      // pesanan tersimpan.
      const kursiTerisiIds: string[] = [...kursiDipilih]

      penumpangList.forEach((p, idx) => {
        const indukId = generateUuid()
        const namaRapi = keJudul(p.nama);
        const nomorKursi = kursiList.find((k) => k.id === kursiDipilih[idx])?.nomor_kursi
        if (nomorKursi) kunciList.push({ nomor_kursi: String(nomorKursi), pesanan_id: indukId })
        if (p.nik) nikList.push({ id: indukId, nik: p.nik, jenis: p.jenis_identitas })

        pesananData.push({
          id: indukId,
          jadwal_id: jadwal.id,
          kursi_id: kursiDipilih[idx],
          nama_penumpang: namaRapi,
          // Identitas opsional: null kalau tidak diisi; tersamar sesuai jenis.
          nik: identitasTersamar(p.jenis_identitas, p.nik),
          jenis_identitas: p.jenis_identitas,
          jenis_kelamin: p.jenis_kelamin,
          nomor_hp: noHp,
          kanal: kanalPesanan, 
          status: 'paid',
          kode_tiket: generateKodeTiket(idx, false),
          waktu_bayar: waktuKonfirmasi,
          petugas_konfirmasi: identitasPenjual,
          waktu_konfirmasi: waktuKonfirmasi,
          grup_transaksi_id: grupId,
          jam_transaksi: jamTransaksi,
          petugas_jual: identitasPenjual,
          is_balita: false,
          is_anak: false,
          induk_id: null,
          ...feeSnapshot,
        })

        p.balita.forEach((namaBalita, bIdx) => {
          const namaRapiBalita = keJudul(namaBalita.trim())
          if (!namaRapiBalita) return

          pesananData.push({
            id: generateUuid(),
            jadwal_id: jadwal.id,
            kursi_id: null,
            nama_penumpang: namaRapiBalita,
            jenis_kelamin: null,
            nomor_hp: noHp,
            kanal: kanalPesanan, 
            status: 'paid',
            kode_tiket: 'BALITA-' + Date.now() + '-L' + idx + '-B' + bIdx,
            waktu_bayar: waktuKonfirmasi,
            petugas_konfirmasi: identitasPenjual,
            waktu_konfirmasi: waktuKonfirmasi,
            grup_transaksi_id: grupId,
            jam_transaksi: jamTransaksi,
            petugas_jual: identitasPenjual,
            is_balita: true,
            is_anak: false,
            induk_id: indukId,
          })
        })

        // ANAK (> 3 th): bayar penuh, tiket sendiri (ANK-), dan kursi yang
        // dipilih sistem di sebelah kursi orang tuanya. NIK & jenis kelamin
        // tidak diminta — data ortu sudah ada di baris di atasnya.
        p.anak.forEach((namaAnak, aIdx) => {
          const namaRapiAnak = keJudul(namaAnak.trim())
          if (!namaRapiAnak) return

          const kursiAnak = kursiAnakOtomatis.get(`${idx}-${aIdx}`)
          if (!kursiAnak?.id) {
            throw new Error(`Kursi untuk anak ${namaRapiAnak} tidak tersedia — kapal sudah penuh.`)
          }

          const anakId = generateUuid()
          kursiTerisiIds.push(kursiAnak.id)
          kunciList.push({ nomor_kursi: String(kursiAnak.nomor), pesanan_id: anakId })

          pesananData.push({
            id: anakId,
            jadwal_id: jadwal.id,
            kursi_id: kursiAnak.id,
            nama_penumpang: namaRapiAnak,
            jenis_kelamin: null,
            nik: null,
            nomor_hp: noHp,
            kanal: kanalPesanan,
            status: 'paid',
            kode_tiket: 'ANK-' + Date.now() + '-L' + idx + '-A' + aIdx,
            waktu_bayar: waktuKonfirmasi,
            petugas_konfirmasi: identitasPenjual,
            waktu_konfirmasi: waktuKonfirmasi,
            grup_transaksi_id: grupId,
            jam_transaksi: jamTransaksi,
            petugas_jual: identitasPenjual,
            is_balita: false,
            is_anak: true,
            induk_id: indukId,
            ...feeSnapshot,
          })
        })
      })

      // Kunci kursi per potongan jalan dulu (jaminan DB). Kalau gagal, jangan
      // simpan pesanan sama sekali.
      const kunci = await kunciKursi(supabase, {
        jadwal: {
          kapal_id: jadwal.kapal_id,
          tanggal: jadwal.tanggal,
          jam_berangkat: jadwal.jam_berangkat,
          rute_asal: jadwal.rute_asal,
          rute_tujuan: jadwal.rute_tujuan,
        },
        kanal: kanalPesanan,
        daftar: kunciList,
        toleranIzin: true,
      })

      if (!kunci.ok) {
        setError(kunci.pesan)
        setLoadingSubmit(false)
        setShowCashModal(false)
        setShowQrisModal(false)
        setStep('pilih-kursi')
        setKursiDipilih([])
        await fetchKursi({
          kapal_id: jadwal.kapal_id,
          tanggal: jadwal.tanggal,
          jam_berangkat: jadwal.jam_berangkat,
          rute_asal: jadwal.rute_asal,
          rute_tujuan: jadwal.rute_tujuan,
        })
        return
      }

      const { data: inserted, error: errInsert } = await supabase
        .from('pesanan')
        .insert(pesananData)
        .select()

      if (errInsert || !inserted) {
        await lepasKunciKursi(supabase, kunciList.map((k) => k.pesanan_id))
        throw new Error('Gagal simpan pesanan: ' + (errInsert?.message || 'unknown'))
      }

      await supabase
        .from('kursi')
        .update({ status: 'terisi', waktu_hold: null })
        .in('id', kursiTerisiIds)

      // NIK utuh disimpan setelah pesanan ada (tabel tertutup, RPC security definer).
      await simpanNikUtuh(nikList)

      const insertedDewasa = inserted.filter((p) => !p.is_balita)
      const pembayaranData = insertedDewasa.map((p) => ({
        pesanan_id: p.id,
        metode: metodeBayar === 'cash' ? 'cash_loket' : 'simulasi_online',
        jumlah: jadwal.harga,
        status: 'sukses',
        waktu_bayar: waktuKonfirmasi,
      }))
      if (pembayaranData.length > 0) {
        await supabase.from('pembayaran').insert(pembayaranData)
      }

      await catatAudit(profile as any, 'jual_langsung_loket', {
        mode: kanalPesanan,
        metode_bayar: metodeBayar === 'cash' ? 'cash_loket' : 'simulasi_online',
        grup_transaksi_id: grupId,
        jam_transaksi: jamTransaksi,
        jumlah_tiket: insertedDewasa.length,
        total_bayar: totalHarga,
        rute: `${jadwal.rute_asal} → ${jadwal.rute_tujuan}`,
        jam_berangkat: jadwal.jam_berangkat,
        nomor_hp: noHp,
        daftar_penumpang: inserted.map((p) => ({
          nama: p.nama_penumpang,
          kode_tiket: p.kode_tiket,
          kursi_id: p.kursi_id,
          jumlah: p.is_balita ? 0 : jadwal.harga,
          is_balita: p.is_balita,
        })),
      })

      const ids = inserted.map((p) => p.id).join(',')
      // Lepas kunci tombol sebelum pindah halaman: kalau halaman e-tiket
      // lambat/gagal dimuat, tombol tidak berputar selamanya.
      setLoadingSubmit(false)
      // `dari=petugas` ikut dibawa: kalau sesi lokal di perangkat ini hilang
      // (mis. habis logout/login ulang), /etiket tetap tahu ini tiket loket
      // dan mengarahkannya ke halaman pusat-kontrol yang punya cetak thermal.
      router.push(`/etiket?pesanan=${ids}&dari=petugas`)
      
    } catch (err: any) {
      setError(
        pesanTolakLintasPenyewa(err?.message) ||
          err.message ||
          'Terjadi kesalahan saat memproses pembayaran.'
      )
      setLoadingSubmit(false)
    }
  }

  function renderDenahKursi() {
    if (!jadwal) return null
    const layout = jadwal.layout_kursi

    const renderKotak = (k: KursiInfo) => {
      const dipilih = kursiDipilih.includes(k.id)
      const isHold = k.status === 'hold'
      const isTerisi = k.status === 'terisi'
      const disabled = isHold || isTerisi

      let bg = 'bg-green-100 text-green-800 border-green-300 hover:bg-green-200' 
      
      if (dipilih) {
        bg = 'bg-blue-600 text-white border-blue-700 shadow-md'
      } else if (isTerisi) {
        bg = 'bg-gray-200 text-gray-400 border-gray-300 cursor-not-allowed'
      } else if (isHold) {
        bg = 'bg-yellow-100 text-yellow-800 border-yellow-300 cursor-not-allowed'
      }

      return (
        <button
          key={k.id}
          type="button"
          onClick={() => toggleKursi(k.id, k.status)}
          disabled={disabled}
          className={`w-full h-full min-h-[44px] md:min-h-[48px] flex items-center justify-center text-[10px] md:text-xs font-medium rounded border transition-colors ${bg}`}
          title={`Kursi ${k.nomor_kursi} — ${k.status}`}
        >
          {k.nomor_kursi}
        </button>
      )
    }

    if (layout === '2-3' || layout === '2-2' || layout === '3-2') {
      const kiriCount = layout === '2-3' ? 2 : layout === '3-2' ? 3 : 2
      const kananCount = layout === '2-3' ? 3 : layout === '3-2' ? 2 : 2
      const perBaris = kiriCount + kananCount
      const baris: KursiInfo[][] = []
      for (let i = 0; i < kursiList.length; i += perBaris) {
        baris.push(kursiList.slice(i, i + perBaris))
      }

      return (
        <div className="flex flex-col flex-1 justify-between gap-1">
          {baris.map((row, idx) => (
            <div key={idx} className="flex items-stretch flex-1 gap-2">
              <div className={`grid ${kiriCount === 3 ? 'grid-cols-3 max-w-[55%]' : 'grid-cols-2 max-w-[40%]'} gap-1 md:gap-2 flex-1`}>
                {row.slice(0, kiriCount).map(renderKotak)}
              </div>
              <div className="w-4" /> {/* Lorong */}
              <div className={`grid ${kananCount === 3 ? 'grid-cols-3 max-w-[55%]' : 'grid-cols-2 max-w-[40%]'} gap-1 md:gap-2 flex-1`}>
                {row.slice(kiriCount).map(renderKotak)}
              </div>
            </div>
          ))}
        </div>
      )
    }

    return (
      <div className="grid grid-cols-6 gap-1 md:gap-2 flex-1 w-full">
        {kursiList.map(renderKotak)}
      </div>
    )
  }

  if (loading) return <MemuatPenuh />
  if (error && !jadwal) return <LayarGalat pesan={error} />
  if (!jadwal) return <LayarGalat pesan="Data jadwal tidak lengkap." />

  const totalHarga = totalKursi * jadwal.harga
  const jamPotong = jadwal.jam_berangkat.substring(0, 5)

  return (
    <div className="min-h-[100dvh] w-full bg-gray-50 flex flex-col relative">
      
      <div className="flex-shrink-0 bg-white shadow-sm z-10 p-3 md:p-4">
        <div className="max-w-md mx-auto">
          <div className="flex justify-between items-start mb-2">
            <div>
              <h1 className="text-lg md:text-xl font-bold text-gray-900 leading-tight">Jual Tiket</h1>
              <p className="text-xs md:text-sm text-gray-600">Petugas: {profile?.nama}</p>
            </div>
            <button onClick={() => router.push(profile?.role === 'terminal_keberangkatan' ? '/dashboard/keberangkatan' : '/dashboard/loket-menu')} className="text-[10px] md:text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1 rounded border border-gray-200 mt-1">
              &larr; Kembali
            </button>
          </div>

          <div className="bg-gray-50 border border-gray-200 p-2 md:p-3 rounded-lg">
            <div className="flex justify-between items-start">
              <div className="flex gap-2 md:gap-3">
                <div className="text-2xl md:text-3xl flex items-center justify-center">🚢</div>
                <div>
                  <div className="text-sm md:text-base font-bold text-gray-900">{jamPotong}</div>
                  <div className="text-[10px] md:text-xs font-bold text-blue-700">{jadwal.rute_asal} - {jadwal.rute_tujuan}</div>
                  <div className="text-[10px] md:text-xs text-gray-800 font-medium mt-0.5">{jadwal.nama_kapal}</div>
                  <div className="text-[9px] md:text-[10px] text-gray-600">Tgl {jadwal.tanggal}</div>
                </div>
              </div>
              <div className="text-right">
                <span className="text-xs md:text-sm font-bold text-blue-600">Rp {jadwal.harga.toLocaleString('id-ID')} / tiket</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {step === 'pilih-kursi' && (
        <>
          <div className="flex-1 p-3 md:p-4 flex flex-col max-w-md mx-auto w-full">
            <div className="bg-white p-2 md:p-4 rounded-lg shadow-sm border border-gray-200 flex-1 flex flex-col">
              <div className="flex justify-between items-center mb-2">
                <h2 className="text-xs md:text-sm font-bold text-gray-900">Pilih Kursi</h2>
                <div className="text-[9px] md:text-[10px] text-gray-500 space-x-2">
                  <span>🟢 Kosong</span><span className="text-blue-600">🔵 Dipilih</span><span className="text-gray-400">⚪ Terisi</span>
                </div>
              </div>
              <div className="flex-1 flex flex-col">
                {renderDenahKursi()}
              </div>
            </div>
          </div>
          <div className="flex-shrink-0 bg-white border-t border-gray-200 shadow-sm z-10 p-3 md:p-4">
            <div className="max-w-md mx-auto">
              <div className="flex justify-between items-center mb-2">
                <p className="text-xs md:text-sm text-gray-800">Kursi dipilih: <b className="text-blue-600">{kursiDipilih.length}</b></p>
                {kursiDipilih.length > 0 && (
                  <p className="text-xs md:text-sm font-bold text-gray-900">Total: Rp {(jadwal.harga * kursiDipilih.length).toLocaleString('id-ID')}</p>
                )}
              </div>
              <button
                onClick={lanjutKeForm}
                disabled={kursiDipilih.length === 0}
                className={`w-full py-2.5 md:py-3 rounded-lg font-bold text-sm md:text-base transition-colors shadow-sm ${
                  kursiDipilih.length > 0 ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                }`}
              >
                Lanjut Isi Data →
              </button>
            </div>
          </div>
        </>
      )}

      {step === 'form' && (
        <form onSubmit={handleTombolBayar} className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-3 md:p-4 w-full">
            <div className="max-w-md mx-auto space-y-3">
              <div className="bg-blue-50 border border-blue-200 p-2 rounded-lg text-center">
                <p className="text-xs md:text-sm text-blue-900"><b>{totalKursi}</b> kursi • Total <b>Rp {totalHarga.toLocaleString('id-ID')}</b></p>
              </div>

              {/* Satu blok = satu penumpang DEWASA. Bayi & anak diisi DI DALAM
                  blok orang tuanya (kotak oranye/aqua), jadi petugas tidak
                  perlu memilih kursi tambahan di denah. */}
              <p className="text-[10px] md:text-xs leading-snug text-gray-600 bg-white border border-gray-200 rounded-lg px-3 py-2">
                Isi nama penumpang <b>DEWASA</b> di tiap kursi. Bayi (&lt; 3 th) dan anak (&gt; 3 th)
                diisi di dalam blok orang tuanya — kursi anak dipilih sistem di sebelahnya.
              </p>

              {penumpangList.map((p, idx) => {
                const kursi = kursiList.find((k) => k.id === kursiDipilih[idx])
                return (
                  <div key={idx} className="bg-white p-3 md:p-4 rounded-lg shadow-sm border border-gray-200">
                    <div className="flex justify-between items-center mb-2">
                      <p className="text-xs md:text-sm font-bold text-gray-900">
                        Penumpang #{idx + 1} — Kursi {kursi?.nomor_kursi || '?'}
                      </p>
                      <div className="flex items-center gap-1.5">
                        {SCAN_KTP_AKTIF && showScannerIndex !== idx && (
                          <button
                            type="button"
                            onClick={() => setShowScannerIndex(idx)}
                            className="text-[10px] md:text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded hover:bg-blue-200 font-medium"
                          >
                            📸 Scan KTP
                          </button>
                        )}
                        {kursiDipilih.length > 1 && (
                          <button
                            type="button"
                            onClick={() => hapusKursiBlok(idx)}
                            className="text-[10px] md:text-xs text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-0.5 rounded font-medium"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Scan KTP (foto kartu -> nama & NIK terisi). Sama seperti
                        di /agen/loket-jual; hasil OCR tetap bisa dikoreksi di
                        panelnya sebelum dipakai.
                        Mati selama lib/fiturKtp: SCAN_KTP_AKTIF = false. */}
                    {SCAN_KTP_AKTIF && showScannerIndex === idx && (
                      <div className="mb-2">
                        <KtpScanner onScanSuccess={handleKtpScanSuccess} />
                        <button
                          type="button"
                          onClick={() => setShowScannerIndex(null)}
                          className="mt-1 text-[10px] md:text-xs text-gray-600 hover:underline"
                        >
                          Tutup panel scan
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3">
                      <div>
                        <label htmlFor={`p-nama-${idx}`} className="block mb-1 text-[10px] md:text-xs font-medium text-gray-700">
                          Nama Lengkap <span className="font-normal text-gray-500">(dewasa, sesuai KTP)</span>
                        </label>
                        <input id={`p-nama-${idx}`} type="text" value={p.nama} onChange={(e) => updatePenumpang(idx, 'nama', e.target.value)} className="w-full border border-gray-300 rounded px-3 py-1.5 md:py-2 text-xs md:text-sm text-gray-900" required />
                      </div>
                      {/* Jenis kelamin HANYA untuk penumpang DEWASA dan ditaruh
                          tepat di bawah nama, supaya identitas ortu tidak dobel
                          dengan data anak/bayi. */}
                      <div>
                        <span id={`jk-${idx}`} className="block mb-1 text-[10px] md:text-xs font-medium text-gray-700">
                          Jenis Kelamin <span className="text-red-600">*</span>
                        </span>
                        <div role="group" aria-labelledby={`jk-${idx}`} className="grid grid-cols-2 gap-2">
                          {[
                            { nilai: 'L', label: 'Laki-laki' },
                            { nilai: 'P', label: 'Perempuan' },
                          ].map((opsi) => {
                            const aktif = p.jenis_kelamin === opsi.nilai
                            return (
                              <button
                                key={opsi.nilai}
                                type="button"
                                aria-pressed={aktif}
                                onClick={() => updatePenumpang(idx, 'jenis_kelamin', opsi.nilai)}
                                className={`px-2 py-1.5 rounded border text-[11px] md:text-xs font-bold transition-colors ${
                                  aktif
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                }`}
                              >
                                {opsi.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      <div>
                        <span id={`balita-${idx}`} className="block mb-1 text-[10px] md:text-xs font-medium text-gray-700">Apakah bawa anak / balita ?</span>
                        <div role="group" aria-labelledby={`balita-${idx}`} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {/* BAYI (< 3 th): gratis, dipangku, tanpa kursi. */}
                          <button
                            type="button"
                            onClick={() => toggleBalita(idx)}
                            aria-pressed={p.balita.length > 0}
                            className={`flex items-start gap-2 w-full text-left p-2 rounded-md border transition-colors ${p.balita.length > 0 ? 'bg-orange-50 border-orange-300' : 'bg-white border-gray-300 hover:bg-gray-50'}`}
                          >
                            <div className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center flex-shrink-0 ${p.balita.length > 0 ? 'bg-orange-600 border-orange-600' : 'bg-white border-gray-300'}`}>
                              {p.balita.length > 0 && (
                                <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                </svg>
                              )}
                            </div>
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-orange-900 leading-tight">Bayi</span>
                              <span className="text-[10px] text-orange-800 leading-tight">&lt; 3 th, free, dipangku</span>
                              {p.balita.length > 0 && (
                                <span className="text-[10px] text-orange-700 leading-tight">{p.balita.length} bayi</span>
                              )}
                            </div>
                          </button>
                          {/* ANAK (> 3 th): bayar penuh, tiket & kursi sendiri. */}
                          <button
                            type="button"
                            onClick={() => toggleAnak(idx)}
                            aria-pressed={p.anak.length > 0}
                            className={`flex items-start gap-2 w-full text-left p-2 rounded-md border transition-colors ${p.anak.length > 0 ? 'bg-aqua-muda border-aqua' : 'bg-white border-gray-300 hover:bg-gray-50'}`}
                          >
                            <div className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center flex-shrink-0 ${p.anak.length > 0 ? 'bg-aqua-tua border-aqua-tua' : 'bg-white border-gray-300'}`}>
                              {p.anak.length > 0 && (
                                <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                </svg>
                              )}
                            </div>
                            <div className="flex flex-col">
                              <span className={`text-xs font-bold leading-tight ${p.anak.length > 0 ? 'text-aqua-tua' : 'text-gray-800'}`}>Anak</span>
                              <span className="text-[10px] text-gray-600 leading-tight">&gt; 3 th, bayar penuh</span>
                              {p.anak.length > 0 && (
                                <span className="text-[10px] text-aqua-tua leading-tight">{p.anak.length} anak</span>
                              )}
                            </div>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Nama bayi sengaja ditaruh TEPAT di bawah nama orang
                        tua (bukan di bawah NIK) supaya penjual langsung melihat
                        kolom yang harus diisi begitu kotak "Bayi" dicentang.
                        Bayi ikut tiket ortu, tidak dapat kursi. */}
                    {p.balita.length > 0 && (
                      <div className="bg-orange-50 p-2.5 md:p-3 rounded-md border border-orange-200 mt-2 space-y-2">
                        <p className="text-[10px] md:text-xs font-bold text-orange-900">
                          Nama Bayi{' '}
                          <span className="font-normal">(ikut tiket orang tua &mdash; dipangku)</span>
                        </p>
                        {p.balita.map((namaBalita, bIdx) => (
                          <div key={bIdx} className="flex items-center gap-2">
                            <input name="nama-bayi"
                              aria-label={`Nama bayi ${bIdx + 1}`}
                              type="text"
                              className="block w-full px-3 py-2 border border-orange-300 rounded-md shadow-sm text-gray-900 focus:ring-orange-500 focus:border-orange-500 text-sm"
                              value={namaBalita}
                              onChange={(e) => updateBalita(idx, bIdx, e.target.value)}
                              placeholder={p.balita.length > 1 ? `Nama Bayi ${bIdx + 1}` : 'Nama Bayi'}
                            />
                            <button
                              type="button"
                              onClick={() => hapusBalita(idx, bIdx)}
                              className="text-xs font-bold text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-2 rounded-md flex-shrink-0"
                            >
                              Hapus
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => tambahBalita(idx)}
                          className="text-xs font-bold text-orange-700 hover:underline"
                        >
                          + Tambah Bayi
                        </button>
                      </div>
                    )}

                    {/* Kotak ANAK (> 3 th): modelnya sama dengan kotak bayi,
                        hanya beda warna & penamaan. Tiap nama di sini dapat
                        kursi otomatis di sebelah kursi orang tuanya + tiket
                        sendiri (kode ANK-). */}
                    {p.anak.length > 0 && (
                      <div className="bg-aqua-muda p-2.5 md:p-3 rounded-md border border-aqua mt-2 space-y-2">
                        <p className="text-[10px] md:text-xs font-bold text-aqua-tua">
                          Nama Anak (&gt; 3 th){' '}
                          <span className="font-normal">(kursi otomatis di sebelah kursi ini)</span>
                        </p>
                        {p.anak.map((namaAnak, aIdx) => {
                          const kursiAnak = kursiAnakOtomatis.get(`${idx}-${aIdx}`)
                          return (
                            <div key={aIdx} className="space-y-1">
                              <div className="flex items-center gap-2">
                                <input name="nama-anak"
                                  aria-label={`Nama anak ${aIdx + 1}`}
                                  type="text"
                                  className="block w-full px-3 py-2 border border-aqua rounded-md shadow-sm text-gray-900 focus:ring-aqua-tua focus:border-aqua-tua text-sm"
                                  value={namaAnak}
                                  onChange={(e) => updateAnak(idx, aIdx, e.target.value)}
                                  placeholder={p.anak.length > 1 ? `Nama Anak ${aIdx + 1}` : 'Nama Anak'}
                                />
                                <span className="text-[10px] font-bold text-aqua-tua whitespace-nowrap flex-shrink-0">
                                  {kursiAnak?.nomor ? `Kursi ${kursiAnak.nomor}` : 'Kursi penuh'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => hapusAnak(idx, aIdx)}
                                  className="text-xs font-bold text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-2 rounded-md flex-shrink-0"
                                >
                                  Hapus
                                </button>
                              </div>
                              {kursiAnak?.bergeser && (
                                /* Kursi anak TIDAK di kiri/kanan atau sebaris
                                   dengan kursi orang tuanya. Kotak ini
                                   berkedip nyala-redup (kelas
                                   `.peringatan-kedip` di globals.css) dengan
                                   awalan "Perhatian..!!" supaya orang tua
                                   benar-benar membacanya dan melapor ke
                                   petugas — permintaan pemilik, 6 Des 2026. */
                                <div className="peringatan-kedip rounded-md border-2 px-2 py-1.5">
                                  <p className="text-[11px] md:text-xs font-extrabold tracking-wide text-red-700">
                                    Perhatian..!!!
                                  </p>
                                  <p className="text-[10px] leading-snug font-semibold text-orange-900">
                                    Kursi anak ini TIDAK di kiri/kanan atau sebaris dengan
                                    Kursi Anda (No.{kursiAnak.nomorInduk}) — Kursi No.
                                    {kursiAnak.nomorSebelah} sudah terisi orang lain, jadi anak
                                    ini mendapat Kursi No.{kursiAnak.nomor}. Silakan lapor
                                    petugas untuk menukar kursi.
                                  </p>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        <button
                          type="button"
                          onClick={() => tambahAnak(idx)}
                          className="text-xs font-bold text-aqua-tua hover:underline"
                        >
                          + Tambah Anak
                        </button>
                      </div>
                    )}

                    {/* Identitas opsional: KTP (NIK 16 digit) atau paspor
                        (6–9 huruf/angka, penumpang warga negara asing).
                        Sistem Syahbandar belum aktif, jadi boleh dikosongkan;
                        tersimpan tersamar (1234XXXX5678XXXX / A1****67). */}
                    <div className="mt-2">
                      <div className="mb-1 flex items-end justify-between gap-2">
                        <label htmlFor={`p-nik-${idx}`} className="block text-[10px] md:text-xs font-medium text-gray-700">
                          {p.jenis_identitas === 'paspor' ? 'No. Paspor (Opsional)' : 'NIK (Opsional)'}
                        </label>
                        <div className="flex overflow-hidden rounded border border-gray-300 text-[9px] md:text-[10px] font-bold">
                          {(['ktp', 'paspor'] as const).map((jenis) => (
                            <button
                              key={jenis}
                              type="button"
                              onClick={() => gantiJenisIdentitas(idx, jenis)}
                              aria-pressed={p.jenis_identitas === jenis}
                              className={`px-1.5 py-0.5 ${
                                p.jenis_identitas === jenis ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                              }`}
                            >
                              {jenis === 'ktp' ? 'KTP' : 'Paspor'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input id={`p-nik-${idx}`}
                        type="text"
                        inputMode={p.jenis_identitas === 'paspor' ? 'text' : 'numeric'}
                        autoCapitalize={p.jenis_identitas === 'paspor' ? 'characters' : 'off'}
                        maxLength={p.jenis_identitas === 'paspor' ? 9 : 16}
                        value={p.nik}
                        onChange={(e) => updatePenumpang(idx, 'nik', bersihkanIdentitas(p.jenis_identitas, e.target.value))}
                        className="w-full border border-gray-300 rounded px-3 py-1.5 md:py-2 text-xs md:text-sm text-gray-900"
                        placeholder={
                          p.jenis_identitas === 'paspor'
                            ? '6–9 huruf/angka, contoh: A1234567'
                            : '16 digit KTP — boleh dikosongkan'
                        }
                      />
                      <p className="mt-0.5 text-[9px] md:text-[10px] text-gray-500">
                        {p.jenis_identitas === 'paspor'
                          ? 'Belum wajib. Paspor untuk warga negara asing: 6–9 karakter huruf/angka.'
                          : 'Belum wajib (Syahbandar belum aktif). Kalau diisi harus 16 digit.'}
                      </p>
                    </div>

                  </div>
                )
              })}

              <div className="bg-white p-3 md:p-4 rounded-lg shadow-sm border border-gray-200">
                <label htmlFor="input-nomor-hp" className="block mb-1 text-[10px] md:text-xs font-medium text-gray-700">
                  Nomor HP <span className="text-red-600">*</span>
                </label>
                <input
                  id="input-nomor-hp"
                  type="tel"
                  inputMode="numeric"
                  maxLength={15}
                  value={noHp}
                  onChange={(e) => setNoHp(e.target.value.replace(/\D/g, '').slice(0, 15))}
                  className="w-full border border-gray-300 rounded px-3 py-1.5 md:py-2 text-xs md:text-sm text-gray-900"
                  placeholder="08xxxxxxxxxx"
                />
                <p className="mt-0.5 text-[9px] md:text-[10px] text-gray-500">Wajib diisi — tanpa nomor HP tiket tidak bisa diproses.</p>
              </div>

              {error && <p className="text-red-600 text-xs md:text-sm font-bold bg-red-50 p-2 rounded">{error}</p>}
            </div>
          </div>

          <div className="flex-shrink-0 bg-white border-t border-gray-200 shadow-sm z-10 p-3 md:p-4">
            <div className="max-w-md mx-auto space-y-2">
              <div className="bg-gray-50 p-2 rounded-lg border border-gray-200">
                <p className="text-[9px] md:text-[10px] font-bold text-gray-700 mb-1">Metode Pembayaran:</p>
                <div className="flex gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" name="metode" value="cash" checked={metodeBayar === 'cash'} onChange={() => setMetodeBayar('cash')} className="w-3.5 h-3.5 text-blue-600" />
                    <span className="text-[10px] md:text-xs text-gray-900 font-medium">💵 Tunai</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" name="metode" value="qris" checked={metodeBayar === 'qris'} onChange={() => setMetodeBayar('qris')} className="w-3.5 h-3.5 text-blue-600" />
                    <span className="text-[10px] md:text-xs text-gray-900 font-medium">📱 QRIS</span>
                  </label>
                </div>
              </div>

              <button type="submit" disabled={loadingSubmit} className="w-full bg-green-600 text-white py-2.5 md:py-3 rounded-lg hover:bg-green-700 disabled:bg-gray-400 font-bold text-sm md:text-base shadow-sm transition-colors">
                {loadingSubmit ? <SpinTombol teks="Memproses..." /> : `✓ Bayar & Terbitkan ${totalKursi} Tiket`}
              </button>
              <button type="button" onClick={kembaliKeKursi} disabled={loadingSubmit} className="w-full text-gray-600 py-1.5 text-xs md:text-sm hover:underline font-medium">← Kembali Pilih Kursi</button>
            </div>
          </div>
        </form>
      )}

      {/* MODAL POP-UP QRIS */}
      {showQrisModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-xs overflow-hidden flex flex-col">
            <div className="bg-blue-600 text-white p-3 text-center">
              <h3 className="font-bold text-sm">Pembayaran QRIS</h3>
              <p className="text-[10px] opacity-90 mt-1">Total: Rp {totalHarga.toLocaleString('id-ID')}</p>
            </div>
            
            <div className="p-4 flex flex-col items-center justify-center text-center">
              <p className="text-[10px] text-gray-600 mb-3">Pastikan pembeli sudah membayar dengan QRIS baru cetak e-tiket.</p>
              
              <div className="w-40 h-40 bg-gray-100 border-2 border-dashed border-gray-400 rounded-lg flex flex-col items-center justify-center mb-3">
                <span className="text-3xl mb-1">🏦</span>
                <span className="text-[10px] font-bold text-gray-500">QR CODE</span>
                <span className="text-[10px] font-bold text-gray-500">SIMULASI</span>
              </div>
              
              <p className="text-[9px] text-gray-500">Pastikan notifikasi transfer/saldo sudah masuk ke rekening Anda.</p>
            </div>
            
            <div className="p-3 bg-gray-50 border-t flex flex-col gap-2">
              <button 
                type="button"
                onClick={prosesPesanan} 
                disabled={loadingSubmit}
                className="w-full bg-green-600 text-white py-2 rounded-lg text-xs font-bold hover:bg-green-700 shadow-sm"
              >
                {loadingSubmit ? <SpinTombol teks="Memproses..." /> : '✓ Pembeli Sudah Bayar'}
              </button>
              <button 
                type="button"
                onClick={() => setShowQrisModal(false)}
                disabled={loadingSubmit}
                className="w-full bg-white border border-gray-300 text-gray-700 py-2 rounded-lg text-xs font-bold hover:bg-gray-100 shadow-sm"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL POP-UP CASH */}
      {showCashModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-xs overflow-hidden flex flex-col">
            <div className="bg-green-600 text-white p-3 text-center">
              <h3 className="font-bold text-sm">Pembayaran Tunai</h3>
              <p className="text-[10px] opacity-90 mt-1">Total: Rp {totalHarga.toLocaleString('id-ID')}</p>
            </div>
            
            <div className="p-4 flex flex-col items-center justify-center text-center">
              <div className="w-16 h-16 bg-yellow-100 rounded-full flex items-center justify-center mb-3">
                <span className="text-3xl">💵</span>
              </div>
              <p className="text-sm font-bold text-gray-900 mb-1">Pastikan Uang Diterima Utuh!</p>
              <p className="text-[11px] text-gray-600">Pastikan pembeli sudah membayar sebesar <b>Rp {totalHarga.toLocaleString('id-ID')}</b> baru cetak e-tiket.</p>
            </div>
            
            <div className="p-3 bg-gray-50 border-t flex flex-col gap-2">
              <button 
                type="button"
                onClick={prosesPesanan} 
                disabled={loadingSubmit}
                className="w-full bg-green-600 text-white py-2 rounded-lg text-xs font-bold hover:bg-green-700 shadow-sm"
              >
                {loadingSubmit ? <SpinTombol teks="Memproses..." /> : '✓ Uang Sudah Diterima'}
              </button>
              <button 
                type="button"
                onClick={() => setShowCashModal(false)}
                disabled={loadingSubmit}
                className="w-full bg-white border border-gray-300 text-gray-700 py-2 rounded-lg text-xs font-bold hover:bg-gray-100 shadow-sm"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POPUP PERINGATAN — transaksi ditahan sampai data wajib diisi. */}
      {peringatan && (
        <PeringatanModal
          judul={peringatan.judul}
          pesan={peringatan.pesan}
          idFokus="input-nomor-hp"
          onTutup={() => setPeringatan(null)}
        />
      )}

    </div>
  )
}

export default function LoketJualPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LoketJualContent />
    </Suspense>
  )
}