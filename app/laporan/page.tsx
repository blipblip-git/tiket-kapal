'use client'

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { idOperator, cocokOperator } from '@/lib/tenant'
import { adalahKolektor } from '@/lib/kolektor'
import { feePesananAda, kelompokMetodePesanan } from '@/lib/fee'
import { singkatLokasi } from '@/lib/lokasi'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import { petaPenjualProfil, hitungBiayaBaris, netTampil } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { ambilSemua, ambilSemuaIn } from '@/lib/ambilSemua'
import {
  muatKasPerTanggal,
  muatSaldoBelumJatuhTempo,
  type KasPerTanggal,
  type SaldoBelumJatuhTempo
} from '@/lib/laporanKas'
import { tanggalWITA } from '@/lib/hariIni'
// formatAngka = angka tanpa "Rp" (satuan Rp ditulis sekali di pojok kanan atas).
import { formatAngka } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import TombolUnduhCsv from '@/components/TombolUnduhCsv'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'
import {
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang,
  type AngkaPenumpang
} from '@/components/KolomPenumpang'
import { hitungPenumpang, kosongPenumpang } from '@/lib/ringkasanPenumpang'

type RincianPenumpang = {
  id: string
  nama: string
  kursi: string
  kanal: string
  kode_tiket: string
  harga: number
  tanggal: string
  rute: string
  nama_kapal: string
  nama_kapten: string
  status_boarding: string
  waktu_boarding: string | null
  petugas_jual: string | null
  nama_petugas: string
  metode_bayar: string
  is_balita: boolean
  /** true = ANAK (> 3 th): bayar penuh & punya kursi sendiri. */
  is_anak: boolean
  /** 'L' / 'P' dari form penjualan. Data lama & balita bisa kosong. */
  jenis_kelamin: string | null
  /** Potongan fee untuk tiket ini (0 untuk balita). */
  fee_agen: number
  fee_platform: number
  fee_online: number
  /** NET = harga − fee_agen − fee_platform − fee_online. */
  net: number
}

type LaporanPerJam = {
  /** Kunci unik baris: jam|kapal_id|rute_asal|rute_tujuan (bukan hanya jam). */
  kunci: string
  jam: string
  /** Rute baris ini (satu baris = satu kapal + satu rute). */
  rute: string
  total_dewasa: number
  /** Dewasa laki-laki (sub-kolom L). */
  total_dewasa_l: number
  /** Dewasa perempuan (sub-kolom P). */
  total_dewasa_p: number
  /** ANAK (> 3 th): bayar penuh, kursi sendiri. */
  total_anak: number
  total_balita: number
  /** Balita laki-laki (sub-kolom L). */
  total_balita_l: number
  /** Balita perempuan (sub-kolom P). */
  total_balita_p: number
  total_pendapatan: number
  total_cash: number
  total_qris: number
  /** Potongan fee (agen / platform offline / platform online) per jam. */
  total_fee_agen: number
  total_fee_platform: number
  total_fee_online: number
  /** NET = pendapatan − ketiga fee di atas. */
  total_net: number
  rincian: RincianPenumpang[]
  nama_kapal: string
  status_jadwal: string
}

function LaporanContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const view = searchParams.get('view')
  const lokasiParam = searchParams.get('lokasi')
  const tanggalParam = searchParams.get('tanggal')

  // Saklar pemilik (Pusat Kontrol Website): saat dimatikan, kolom FEE PLTFRM
  // disembunyikan walau yang membuka Superadmin/Admin Utama (mode presentasi).
  // Saklar "Koneksi Penjualan Online" yang mati juga menyembunyikan seluruh
  // kolom & angka FEE ONLINE di halaman ini (permintaan pemilik, 29 Des 2026).
  // Dipanggil paling atas supaya urutan hook tetap sama di semua render
  // (di bawah ada early-return loading/error).
  const { feeTampil: saklarFeeTampil, onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])
  const [tanggal, setTanggal] = useState('')

  // Baris dipilih memakai KUNCI baris (jam|kapal|rute), bukan jam saja —
  // kalau hanya jam, dua kapal pada jam yang sama akan ikut terbuka.
  const [selectedKunci, setSelectedKunci] = useState<string | null>(null)
  const [selectedPetugas, setSelectedPetugas] = useState<string | null>(null)

  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)
  const [printMode, setPrintMode] = useState<'rekap-harian' | 'rekap-petugas' | 'rincian-penumpang' | 'rekap-boarding' | 'rincian-boarding' | 'manifest'>('rekap-harian')

  // KAS (uang masuk menurut `pesanan.waktu_bayar`) — pelengkap laporan yang
  // berbasis TANGGAL KEBERANGKATAN. Lihat docs/RENCANA-LAPORAN-KAS.md.
  const [kas, setKas] = useState<KasPerTanggal | null>(null)
  const [saldoKas, setSaldoKas] = useState<SaldoBelumJatuhTempo | null>(null)
  const [kasError, setKasError] = useState('')
  const [kasLoading, setKasLoading] = useState(false)

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) {
        const adminProfile = await getProfile()
        if (adminProfile) currentProfile = adminProfile
      }
      if (!currentProfile) { router.push('/login'); return }
      // Kolektor hanya punya satu laporan: penjualan harian.
      if (adalahKolektor(currentProfile)) {
        const mode = new URLSearchParams(window.location.search).get('view')
        if (mode !== 'penjualan') {
          router.replace('/laporan?view=penjualan')
          return
        }
      }
      setProfile(currentProfile)
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    // Tombol "Perincian" dari laporan bulanan mengirim ?tanggal=YYYY-MM-DD
    if (tanggalParam && /^\d{4}-\d{2}-\d{2}$/.test(tanggalParam)) {
      setTanggal(tanggalParam)
      return
    }
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    const localDate = new Date(today.getTime() - offset).toISOString().split('T')[0]
    setTanggal(localDate)
  }, [tanggalParam])

  useEffect(() => {
    async function fetchLaporan() {
      if (!profile || !view || !tanggal) return

      const isAdmin = profile.role === 'admin_utama'
      const isKolektor = adalahKolektor(profile)
      const lokasiTarget = isAdmin ? (lokasiParam || profile.lokasi) : profile.lokasi
      const operatorId = idOperator(profile)

      let data: any[] | null = null
      let pembayaranData: any[] | null = null

      if (isKolektor) {
        // KOLEKTOR: data diambil lewat API server. Server hanya mengirim penjualan
        // dari agen/petugas di lokasi kolektor (operator sama), jadi lokasi tidak
        // bisa diganti lewat URL dari browser. Token kolektor ada di cookie
        // HttpOnly (tidak terbaca JavaScript), jadi cukup kirim cookie yang sama.
        const response = await fetch(`/api/kolektor/laporan?tanggal=${encodeURIComponent(tanggal)}`, {
          credentials: 'same-origin',
          cache: 'no-store'
        })
        const hasil = await response.json()

        if (!response.ok) {
          setError(hasil?.error || 'Gagal memuat laporan.')
          return
        }

        data = hasil?.pesanan || []
        pembayaranData = hasil?.pembayaran || []
      } else {
        const pakaiSnapshotFee = await feePesananAda()
        let query = supabase
          .from('pesanan')
          .select(`
            id, nama_penumpang, kode_tiket, kanal, status, status_boarding, waktu_boarding, petugas_jual, jenis_kelamin, is_balita, is_anak${pakaiSnapshotFee ? ', fee_agen, fee_platform' : ''},
            jadwal:jadwal_id (rute_asal, rute_tujuan, harga, tanggal, jam_berangkat, status_jadwal, kapal_id, operator_id),
            kursi:kursi_id (nomor_kursi)
          `)
          .eq('status', 'paid')
          .eq('jadwal.tanggal', tanggal)

        if (!isAdmin) {
          query = query.eq('jadwal.rute_asal', lokasiTarget)
        } else if (lokasiParam) {
          query = query.eq('jadwal.rute_asal', lokasiParam)
        }

        if (profile.role === 'agen' || profile.role === 'terminal_keberangkatan') {
          query = query.ilike('petugas_jual', `%${profile.nomor_hp}%`)
        }

        // Ambil SEMUA baris (bukan hanya 1.000 pertama): PostgREST memotong
        // hasil tanpa error, sehingga omzet laporan bisa kurang diam-diam.
        const hasil = await ambilSemua<any>((dari, sampai) =>
          query.order('id').range(dari, sampai)
        )
        if (hasil.error) { setError('Gagal memuat laporan: ' + hasil.error.message); return }
        data = hasil.data
      }

      if (data) {
        // Ambil data kapal lebih dulu: nama/kapten untuk tampilan + pemilik untuk
        // jadwal lama yang operator_id-nya NULL.
        const semuaKapalIds = [...new Set(data.map((item: any) => item.jadwal?.kapal_id).filter(Boolean))]
        const kapalMap = new Map()
        if (semuaKapalIds.length > 0) {
          const { data: kapalData } = await supabase.from('kapal').select('id, nama, nama_kapten, operator_id').in('id', semuaKapalIds)
          kapalData?.forEach((k: any) => kapalMap.set(k.id, k))
        }
        const petaOperatorKapal = new Map<string, string | null>()
        kapalMap.forEach((k: any, id: string) => petaOperatorKapal.set(id, k.operator_id || null))

        const filtered = data.filter((item: any) => {
          if (!item.jadwal) return false;

          // Kolektor: server sudah menyaring per lokasi penjual + operator.
          if (isKolektor) return true;

          if (!cocokOperator(item.jadwal, operatorId, petaOperatorKapal)) return false;

          if (isAdmin) {
            if (lokasiParam) return item.jadwal.rute_asal === lokasiParam;
            return true;
          }
          return item.jadwal.rute_asal === lokasiTarget;
        })

        const pesananIds = filtered.map((p: any) => p.id)
        if (!isKolektor && pesananIds.length > 0) {
          // Daftar ID bisa ribuan → dipotong + di-paging oleh ambilSemuaIn.
          const hasilBayar = await ambilSemuaIn<any>(pesananIds, (sebagian, dari, sampai) =>
            supabase
              .from('pembayaran')
              .select('pesanan_id, metode')
              .in('pesanan_id', sebagian)
              .order('id')
              .range(dari, sampai)
          )
          pembayaranData = hasilBayar.data
        }

        const metodeMap = new Map()
        pembayaranData?.forEach((p: any) => metodeMap.set(p.pesanan_id, p.metode))

        // Peta identitas penjual -> nama asli.
        // Kolom petugas_jual bisa berisi email, nomor HP, atau nama (tergantung form
        // jual & akun lama), jadi semua variasi dinormalisasi dulu sebelum dicocokkan.
        const petugasMap = new Map<string, string>()
        let queryProfiles = supabase
          .from('profiles')
          .select('nama, email, nomor_hp, role, fee, lokasi')

        if (profile.role !== 'superadmin') {
          // Sertakan akun lama yang operator_id-nya masih NULL.
          queryProfiles = queryProfiles.or(`operator_id.eq.${operatorId},operator_id.is.null`)
        }

        let { data: profilesData, error: errProfiles } = await queryProfiles

        // DB lama tanpa kolom `fee`: ulangi tanpa fee (fee agen dianggap 0).
        if (errProfiles && /\bfee\b/i.test(errProfiles.message || '')) {
          let cadangan = supabase.from('profiles').select('nama, email, nomor_hp, role, lokasi')
          if (profile.role !== 'superadmin') {
            cadangan = cadangan.or(`operator_id.eq.${operatorId},operator_id.is.null`)
          }
          profilesData = (await cadangan).data as any
        }

        profilesData?.forEach((p: any) => {
          const nama = String(p.nama || '').trim()
          if (!nama) return
          if (p.email) petugasMap.set(String(p.email).trim().toLowerCase(), nama)
          const digit = String(p.nomor_hp || '').replace(/\D/g, '')
          if (digit) {
            petugasMap.set(digit, nama)
            petugasMap.set(digit.replace(/^62/, '0'), nama)
            petugasMap.set(digit.replace(/^0/, '62'), nama)
            if (digit.length > 9) petugasMap.set(digit.slice(-9), nama)
          }
          petugasMap.set(nama.toLowerCase(), nama)
        })

        const namaPenjual = (identitas: string | null | undefined, kanal: string) => {
          const bawaan = kanal === 'online' ? 'ONLINE' : 'Agen'
          if (!identitas) return bawaan
          const mentah = String(identitas).trim()
          if (!mentah) return bawaan

          const email = mentah.toLowerCase()
          const langsung = petugasMap.get(email) || petugasMap.get(mentah)
          if (langsung) return langsung

          const digitMentah = email.includes('@') ? email.split('@')[0] : email
          const digit = digitMentah.replace(/\D/g, '')
          if (digit) {
            const variasi = [digit, digit.replace(/^62/, '0'), digit.replace(/^0/, '62')]
            if (digit.length > 9) variasi.push(digit.slice(-9))
            for (const v of variasi) {
              const ketemu = petugasMap.get(v)
              if (ketemu) return ketemu
            }
          }

          // Akun penjual tidak ditemukan (mis. sudah dihapus): jangan tampilkan email/no HP mentah.
          return bawaan
        }

        // KUNCI BARIS = jam + kapal + rute. Dulu baris hanya dikelompokkan
        // menurut JAM, sehingga dua kapal / rute berbeda yang berangkat pada jam
        // yang sama tergabung jadi satu baris (laporan salah).
        const kunciBaris = (jadwal: any) => {
          const jam = String(jadwal?.jam_berangkat || '').substring(0, 5)
          return `${jam}|${jadwal?.kapal_id || '-'}|${jadwal?.rute_asal || '-'}|${jadwal?.rute_tujuan || '-'}`
        }

        const barisKosong = (jadwal: any): LaporanPerJam => ({
          kunci: kunciBaris(jadwal),
          jam: String(jadwal?.jam_berangkat || '').substring(0, 5),
          rute: `${jadwal?.rute_asal || '-'} - ${jadwal?.rute_tujuan || '-'}`,
          nama_kapal: kapalMap.get(jadwal?.kapal_id)?.nama || '-',
          status_jadwal: jadwal?.status_jadwal || 'open',
          total_dewasa: 0,
          total_dewasa_l: 0,
          total_dewasa_p: 0,
          total_anak: 0,
          total_balita: 0,
          total_balita_l: 0,
          total_balita_p: 0,
          total_pendapatan: 0,
          total_cash: 0,
          total_qris: 0,
          total_fee_agen: 0,
          total_fee_platform: 0,
          total_fee_online: 0,
          total_net: 0,
          rincian: []
        })

        // Fee & NET: aturan yang sama dengan laporan fee lain.
        // NET = SALES (harga jadwal) − FEE AGEN − FEE PLTFRM − FEE ONLINE.
        const penjual = petaPenjualProfil(profilesData)
        const feePemilik = await ambilFeePenyewa(operatorId)

        const groupedByJam: { [key: string]: LaporanPerJam } = {}

        filtered.forEach((item: any) => {
          const kunci = kunciBaris(item.jadwal)
          if (!groupedByJam[kunci]) groupedByJam[kunci] = barisKosong(item.jadwal)

          const group = groupedByJam[kunci]

          const jenisKelamin = String(item.jenis_kelamin || '').trim().toUpperCase()
          // ANAK (> 3 th) dihitung TERPISAH dari DEWASA: bayar penuh & punya
          // kursi sendiri, tetapi bukan dewasa. Data lama tanpa kolom is_anak
          // tetap dikenali dari kode tiket ANK-.
          const barisAnak = item.is_anak === true || (!item.is_balita && /^ANK-/i.test(String(item.kode_tiket || '')))
          if (item.is_balita) {
            group.total_balita += 1
            if (jenisKelamin === 'L') group.total_balita_l += 1
            else if (jenisKelamin === 'P') group.total_balita_p += 1
          } else if (barisAnak) {
            group.total_anak += 1
          } else {
            group.total_dewasa += 1
            // Sub-kolom L/P memakai data jenis kelamin; data lama yang kosong
            // tetap masuk ke total (T) supaya angka tetap konsisten.
            if (jenisKelamin === 'L') group.total_dewasa_l += 1
            else if (jenisKelamin === 'P') group.total_dewasa_p += 1
          }

          const hargaAktual = item.is_balita ? 0 : (item.jadwal.harga || 0)
          group.total_pendapatan += hargaAktual

          // Balita gratis: barisnya tetap tampil (agar jumlah orang cocok) tapi
          // fee & net = 0.
          const biaya = item.is_balita
            ? { feeAgen: 0, feePlatform: 0, feeOnline: 0, net: 0 }
            : hitungBiayaBaris(
                {
                  kanal: item.kanal,
                  harga: hargaAktual,
                  petugas_jual: item.petugas_jual,
                  fee_agen: item.fee_agen,
                  fee_platform: item.fee_platform
                },
                {
                  namaPenjual: penjual.namaPenjual,
                  feeAgenBawaan: penjual.feeAgenBawaan,
                  feeOffline: feePemilik.offline,
                  feeOnline: feePemilik.online,
                  harga: hargaAktual
                }
              )
          group.total_fee_agen += biaya.feeAgen
          group.total_fee_platform += biaya.feePlatform
          group.total_fee_online += biaya.feeOnline
          group.total_net += biaya.net

          const metode = metodeMap.get(item.id) || '-'
          // Pengelompokan CASH/QRIS memakai aturan bersama (lib/fee): kanal
          // 'online' SELALU QRIS walau gateway menulis 'online_gopay',
          // 'online_bni_va', dsb. Dulu hanya 'cash_loket'/'simulasi_online'
          // yang dikenali, sehingga penjualan online tidak masuk CASH maupun
          // QRIS (kolom QRIS kosong & total tidak sama dengan pendapatan).
          const kelompokBayar = kelompokMetodePesanan(metode, item.kanal)
          const labelMetode = kelompokBayar === 'cash' ? 'Cash' : kelompokBayar === 'qris' ? 'QRIS' : metode

          if (kelompokBayar === 'cash') group.total_cash += hargaAktual
          else if (kelompokBayar === 'qris') group.total_qris += hargaAktual

          const dataKapal = kapalMap.get(item.jadwal.kapal_id)

          const namaPetugas = namaPenjual(item.petugas_jual, item.kanal || 'loket')

          group.rincian.push({
            id: item.id,
            nama: item.nama_penumpang,
            kursi: item.kursi?.nomor_kursi || '-',
            kanal: item.kanal || 'loket',
            kode_tiket: item.kode_tiket,
            harga: hargaAktual,
            tanggal: item.jadwal.tanggal,
            rute: `${item.jadwal.rute_asal} - ${item.jadwal.rute_tujuan}`,
            nama_kapal: dataKapal?.nama || '-',
            nama_kapten: dataKapal?.nama_kapten || '-',
            status_boarding: item.status_boarding || 'belum',
            waktu_boarding: item.waktu_boarding || null,
            petugas_jual: item.petugas_jual || null,
            nama_petugas: namaPetugas,
            metode_bayar: labelMetode,
            is_balita: item.is_balita || false,
            is_anak: barisAnak,
            jenis_kelamin: item.jenis_kelamin || null,
            fee_agen: biaya.feeAgen,
            fee_platform: biaya.feePlatform,
            fee_online: biaya.feeOnline,
            net: biaya.net
          })

          if (item.jadwal.status_jadwal === 'berangkat') {
            group.status_jadwal = 'berangkat'
          }
          if (dataKapal) {
            group.nama_kapal = dataKapal.nama
          }
        })

        // Urut jam, lalu nama kapal, lalu rute (satu baris = satu kapal+rute).
        const laporanArray = Object.values(groupedByJam).sort(
          (a, b) =>
            a.jam.localeCompare(b.jam) ||
            a.nama_kapal.localeCompare(b.nama_kapal) ||
            a.rute.localeCompare(b.rute)
        )
        setLaporan(laporanArray)
      }
    }

    fetchLaporan()
  }, [profile, tanggal, view, lokasiParam])

  useEffect(() => {
    // Kartu KAS: hanya untuk pemilik data (admin utama) & superadmin.
    // Angka laporan di atas TIDAK diubah — kartu ini pelengkap + penjelas selisih.
    // Pemeriksaan peran ditaruh DI DALAM fungsi async supaya effect tidak
    // memanggil setState secara sinkron (react-hooks/set-state-in-effect).
    let batal = false
    async function fetchKas() {
      const peran = String(profile?.role || '')
      if (!profile || !tanggal || view !== 'penjualan' || (peran !== 'admin_utama' && peran !== 'superadmin')) {
        setKas(null)
        setSaldoKas(null)
        setKasError('')
        setKasLoading(false)
        return
      }

      const lokasiTarget = lokasiParam || profile?.lokasi || null
      setKasLoading(true)
      setKasError('')

      const hasilKas = await muatKasPerTanggal({ profile, tanggal, lokasi: lokasiTarget })
      if (batal) return
      if (hasilKas.error) {
        setKas(null)
        setKasError(hasilKas.error)
        setSaldoKas(null)
        setKasLoading(false)
        return
      }
      setKas(hasilKas.data)

      // Saldo dihitung dari HARI INI (bukan tanggal yang sedang dibuka): yang
      // dimaksud "belum jatuh tempo" adalah keberangkatan setelah hari ini.
      const hasilSaldo = await muatSaldoBelumJatuhTempo({
        profile,
        hariIni: tanggalWITA(),
        hari: 30,
        lokasi: lokasiTarget
      })
      if (batal) return
      if (hasilSaldo.error) {
        setSaldoKas(null)
        setKasError(hasilSaldo.error)
      } else {
        setSaldoKas(hasilSaldo.data)
      }
      setKasLoading(false)
    }

    fetchKas()
    return () => {
      batal = true
    }
  }, [profile, tanggal, view, lokasiParam])

  useEffect(() => {
    setSelectedKunci(null)
    setSelectedPetugas(null)
    setExpandedKunci(null)
  }, [tanggal])

  const handlePrint = (mode: 'rekap-harian' | 'rekap-petugas' | 'rincian-penumpang' | 'rekap-boarding' | 'rincian-boarding' | 'manifest') => {
    setPrintMode(mode)
    setTimeout(() => window.print(), 100)
  }

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600">{error}</p>
  if (!profile) return null

  // Laporan ini laporan SATU daerah (bukan gabungan), jadi judul memakai nama
  // daerah yang dibuka — bukan daftar semua rute tujuan.
  const lokasiTampil = String(
    profile.role === 'admin_utama' || profile.role === 'superadmin'
      ? lokasiParam || ''
      : profile.lokasi || ''
  ).trim()
  const judulDaerah = lokasiTampil ? ` ${singkatLokasi(lokasiTampil)}` : ''

  // Tombol Kembali WAJIB balik ke kartu daerah yang dipakai membuka laporan
  // (Laporan Rekapan Harian Tarakan -> ?menu=kota:Tarakan), bukan ke menu
  // "Laporan Penjualan Daerah" di level atas. Sebelumnya menu daerah hilang
  // sehingga semua daerah selalu dilempar ke daftar daerah.
  const menuKembali = lokasiTampil ? `kota:${encodeURIComponent(lokasiTampil)}` : ''

  // Baris yang sedang dibuka dicari lewat KUNCI baris (jam|kapal|rute), bukan
  // jam saja — kalau lewat jam, dua kapal di jam yang sama ikut terbuka.
  const dataJamTerpilih = selectedKunci ? laporan.find(l => l.kunci === selectedKunci) : null
  const jamTerpilih = dataJamTerpilih?.jam || ''
  // Nama kapal & rute baris yang sedang dibuka (satu baris = satu kapal+rute).
  const namaKapalJam = dataJamTerpilih
    ? (Array.from(new Set(
        dataJamTerpilih.rincian
          .map(r => r.nama_kapal)
          .filter((nama): nama is string => Boolean(nama) && nama !== '-')
      )).join(' / ') || dataJamTerpilih.nama_kapal || '-')
    : '-'
  const ruteJam = dataJamTerpilih
    ? (Array.from(new Set(
        dataJamTerpilih.rincian.map(r => r.rute).filter(Boolean)
      )).join(' / ') || dataJamTerpilih.rute || '-')
    : '-'
  // Komposisi penumpang jam yang sedang dibuka (untuk kotak TOTAL PENUMPANG
  // pada cetakan Rekap Petugas). Satu aturan dengan laporan lain: DEWASA
  // L/P/T (data lama tanpa L/P masuk L), ANAK > 3 th, BAYI < 3 th.
  const hitungJamAktif = dataJamTerpilih
    ? {
        dewasaL: dataJamTerpilih.total_dewasa_l,
        dewasaP: dataJamTerpilih.total_dewasa_p,
        dewasaLain: Math.max(
          dataJamTerpilih.total_dewasa - dataJamTerpilih.total_dewasa_l - dataJamTerpilih.total_dewasa_p,
          0
        ),
        anak: dataJamTerpilih.total_anak,
        bayi: dataJamTerpilih.total_balita
      }
    : kosongPenumpang()

  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam > jamSekarang)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam <= jamSekarang)

  const rincianAktif = expandedKunci ? laporan.find(l => l.kunci === expandedKunci) : null

  // Kode tiket ditampilkan UTUH (TKT-1796014938212-A0-523) supaya sama dengan
  // yang tercetak di etiket. Dulu hanya 6 karakter terakhir (mis. "A0-523")
  // sehingga petugas tidak bisa mencocokkan laporan dengan etiket.
  const potongKode = (kode: string) => (kode ? kode : '-')

  const getRekapPetugas = (kunci: string) => {
    const dataJam = laporan.find(l => l.kunci === kunci)
    if (!dataJam) return []
    type RekapPt = {
      nama: string
      total: number
      cash: number
      qris: number
      feeAgen: number
      feePlatform: number
      feeOnline: number
      net: number
      dewasa: number
      dewasaL: number
      dewasaP: number
      /** ANAK (> 3 th): bayar penuh, kursi sendiri. */
      anak: number
      balita: number
      balitaL: number
      balitaP: number
    }
    const petugasMap: { [key: string]: RekapPt } = {}
    dataJam.rincian.forEach(p => {
      if (!petugasMap[p.nama_petugas]) {
        petugasMap[p.nama_petugas] = {
          nama: p.nama_petugas,
          total: 0,
          cash: 0,
          qris: 0,
          feeAgen: 0,
          feePlatform: 0,
          feeOnline: 0,
          net: 0,
          dewasa: 0,
          dewasaL: 0,
          dewasaP: 0,
          anak: 0,
          balita: 0,
          balitaL: 0,
          balitaP: 0
        }
      }
      const pt = petugasMap[p.nama_petugas]

      const jenisKelamin = String(p.jenis_kelamin || '').trim().toUpperCase()
      if (p.is_balita) {
        pt.balita += 1
        if (jenisKelamin === 'L') pt.balitaL += 1
        else if (jenisKelamin === 'P') pt.balitaP += 1
      } else if (p.is_anak) {
        // ANAK (> 3 th) tidak digabung ke DEWASA di rekap petugas.
        pt.anak += 1
      } else {
        pt.dewasa += 1
        if (jenisKelamin === 'L') pt.dewasaL += 1
        else if (jenisKelamin === 'P') pt.dewasaP += 1
      }

      pt.total += p.harga
      pt.feeAgen += p.fee_agen
      pt.feePlatform += p.fee_platform
      pt.feeOnline += p.fee_online
      pt.net += p.net
      if (p.metode_bayar === 'Cash') pt.cash += p.harga
      else if (p.metode_bayar === 'QRIS') pt.qris += p.harga
    })
    return Object.values(petugasMap).sort((a, b) => b.total - a.total)
  }

  const getRincianPenumpang = (kunci: string, petugas: string) => {
    const dataJam = laporan.find(l => l.kunci === kunci)
    return dataJam ? dataJam.rincian.filter(p => p.nama_petugas === petugas) : []
  }

  const totalCashHarian = laporan.reduce((sum, item) => sum + item.total_cash, 0)
  // PENDAPATAN DIAKUI harian = angka lama laporan (basis TANGGAL KEBERANGKATAN).
  // Dipakai kartu KAS sebagai pembanding, tabel per jam tidak diubah.
  const totalPendapatanHarian = laporan.reduce((sum, item) => sum + item.total_pendapatan, 0)
  // Potongan fee & NET harian (satu aturan: SALES − AGEN − PLTFRM − ONLINE).
  const totalFeeAgenHarian = laporan.reduce((sum, item) => sum + item.total_fee_agen, 0)
  const totalFeePlatformHarian = laporan.reduce((sum, item) => sum + item.total_fee_platform, 0)
  const totalFeeOnlineHarian = laporan.reduce((sum, item) => sum + item.total_fee_online, 0)
  const totalNetHarian = laporan.reduce((sum, item) => sum + item.total_net, 0)
  const totalQrisHarian = laporan.reduce((sum, item) => sum + item.total_qris, 0)
  const totalDewasa = laporan.reduce((sum, item) => sum + item.total_dewasa, 0)
  const totalDewasaL = laporan.reduce((sum, item) => sum + item.total_dewasa_l, 0)
  const totalDewasaP = laporan.reduce((sum, item) => sum + item.total_dewasa_p, 0)
  const totalAnak = laporan.reduce((sum, item) => sum + item.total_anak, 0)
  const totalBalita = laporan.reduce((sum, item) => sum + item.total_balita, 0)
  // Komposisi resmi: TOTAL PENUMPANG = DEWASA (L+P) + ANAK + BAYI.
  const hitungHarian = {
    dewasaL: totalDewasaL,
    dewasaP: totalDewasaP,
    dewasaLain: Math.max(totalDewasa - totalDewasaL - totalDewasaP, 0),
    anak: totalAnak,
    bayi: totalBalita
  }
  const totalBoarding = laporan.reduce((sum, item) => sum + item.rincian.filter(p => p.status_boarding === 'sudah').length, 0)

  const isOperator = profile.role === 'terminal_keberangkatan' || profile.role === 'agen'

  const tanggalFormatHeader = new Date(tanggal).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })

  const dataRincianAktif = selectedKunci && selectedPetugas ? getRincianPenumpang(selectedKunci, selectedPetugas) : []
  // Komposisi pada daftar rincian yang sedang dibuka (L/P/ANAK/BAYI) — memakai
  // lib/ringkasanPenumpang supaya angkanya sama dengan laporan lain.
  const hitungRincianAktif = hitungPenumpang(dataRincianAktif)
  const jmlDewasa =
    hitungRincianAktif.dewasaL + hitungRincianAktif.dewasaP + hitungRincianAktif.dewasaLain
  const jmlAnak = hitungRincianAktif.anak
  const jmlBalita = hitungRincianAktif.bayi
  // Dewasa dipecah L/P seperti daftar manifest; yang jenis kelaminnya kosong
  // (data lama) dihitung L supaya L + P selalu = jmlDewasa.
  const jmlDewasaP = hitungRincianAktif.dewasaP
  const jmlDewasaL = jmlDewasa - jmlDewasaP

  // FEE PLTFRM = pendapatan pemilik (rahasia). Halaman ini dibuka petugas,
  // operator & kolektor juga, jadi kolom fee platform hanya dirender untuk
  // Admin Utama / Superadmin; selain itu disembunyikan lewat kelas
  // .tanpa-fee-platform (lihat <style> di bawah) — agen/petugas cukup melihat
  // FEE AGEN sesuai penjualannya (permintaan pemilik, 7 Des 2026).
  //
  // Ditambah SAKLAR PEMILIK (Pusat Kontrol Website): walau yang membuka Admin
  // Utama, fee platform tetap disembunyikan saat saklar dimatikan (mode
  // presentasi). NET ikut dihitung ulang lewat netTampil supaya penjumlahan di
  // kertas tetap benar.
  const bolehLihatFeePlatform =
    (profile.role === 'admin_utama' || profile.role === 'superadmin') && saklarFeeTampil

  // FEE ONLINE = fee platform kanal web. Ikut disembunyikan saat saklar
  // "Koneksi Penjualan Online" dimatikan (permintaan pemilik, 29 Des 2026).
  const tampilFeeOnline = bolehLihatFeePlatform && saklarOnlineAktif

  // Kepala grup FEE 2 baris (AGEN | PLTFRM | ONLINE | TOTAL). Tiap kolom
  // berdiri sendiri (3 keadaan): PLTFRM & ONLINE bisa hilang bergantian, jadi
  // lebar grup FEE = sisa kolom yang dirender — kalau colSpan tetap, kolom
  // sesudahnya (NET SALES) bergeser.
  // Kolom TOTAL (permintaan pemilik, 30 Des 2026) = jumlah fee yang TERLIHAT
  // (AGEN + PLTFRM + ONLINE), jadi NET SALES = SALES TOTAL − FEE TOTAL.
  const kolomFee = 1 + (bolehLihatFeePlatform ? 1 : 0) + (tampilFeeOnline ? 1 : 0) + 1

  // KANAL RINCIAN yang sedang dibuka. Satu grup rincian selalu satu kanal,
  // karena nama penjualnya sudah dipisah saat data dikelompokkan (penjualan
  // web selalu bernama "ONLINE"):
  //   • 'online'  -> Rekapan <daerah> Online (mis. Tarakan Online)
  //   • 'agen'    -> Rekapan <daerah> Agen
  //   • 'petugas' -> Rekapan <daerah> Petugas
  const kanalRincian: 'online' | 'agen' | 'petugas' = (() => {
    if (dataRincianAktif.length === 0) return 'petugas'
    const semuaOnline = dataRincianAktif.every(
      (p) => String(p.kanal || '').toLowerCase() === 'online'
    )
    if (semuaOnline) return 'online'
    const semuaAgen = dataRincianAktif.every((p) => String(p.kanal || '').toLowerCase() === 'agen')
    return semuaAgen ? 'agen' : 'petugas'
  })()

  // Kolom fee yang relevan PER KANAL (permintaan pemilik, 7 Des 2026):
  //   ONLINE  : penjualan web berdiri sendiri -> TANPA Fee Agen & Fee Pltfrm.
  //   PETUGAS : TANPA Fee Agen & Fee Online -> tinggal Fee Pltfrm.
  //   AGEN    : TANPA Fee Online -> Fee Agen + Fee Pltfrm.
  // Fee Pltfrm tetap memakai kelas .kolom-pltfrm supaya otomatis disembunyikan
  // dari petugas/agen (pendapatan pemilik), tapi tetap tercetak untuk Admin
  // Utama / Superadmin.
  const tampilFeeAgenRincian = kanalRincian === 'agen'
  const tampilFeePlatformRincian = kanalRincian !== 'online' && bolehLihatFeePlatform
  // Kolom ONLINE ikut saklar "Koneksi Penjualan Online"; kalau ketiga kolom
  // fee mati, grup FEE tidak dirender sama sekali (kolomFeeRincian = 0) dan
  // NET ikut mengembalikan potongan yang disembunyikan.
  const tampilFeeOnlineRincian = kanalRincian === 'online' && tampilFeeOnline
  const kolomFeeRincianDasar =
    (tampilFeeAgenRincian ? 1 : 0) + (tampilFeePlatformRincian ? 1 : 0) + (tampilFeeOnlineRincian ? 1 : 0)
  // +1 kolom TOTAL (jumlah fee yang tampil) supaya NET SALES = SALES − FEE TOTAL.
  const kolomFeeRincian = kolomFeeRincianDasar > 0 ? kolomFeeRincianDasar + 1 : 0

  // Pemilik rincian yang dicetak: laporan ini milik siapa. Dulu yang tercetak
  // justru nama akun yang sedang login, sehingga rincian agen/petugas terbaca
  // sebagai milik orang yang membuka halaman.
  const labelPemilikRincian =
    kanalRincian === 'online' ? 'Penjual' : kanalRincian === 'agen' ? 'Agen' : 'Petugas'
  const namaPemilikRincian = kanalRincian === 'online' ? 'ONLINE' : selectedPetugas || '-'

  // Enam kolom komposisi penumpang (format terbaru pemilik, 7 Des 2026).
  const angkaJam = (l: LaporanPerJam): AngkaPenumpang => ({
    dewasaL: l.total_dewasa_l,
    dewasaP: l.total_dewasa_p,
    dewasaT: l.total_dewasa,
    anak: l.total_anak,
    bayi: l.total_balita
  })
  const angkaTotalHarian: AngkaPenumpang = {
    dewasaL: totalDewasaL,
    dewasaP: totalDewasaP,
    dewasaT: totalDewasa,
    anak: totalAnak,
    bayi: totalBalita
  }
  // NET yang DICETAK. FEE PLTFRM milik pemilik: kalau kolomnya disembunyikan
  // (petugas/operator/agen), potongannya juga tidak dikurangkan — dulu NET
  // petugas terlihat 307.000 padahal harga − fee agen = 310.000. Aturan yang
  // sama untuk FEE ONLINE saat saklar "Koneksi Penjualan Online" mati: angka
  // yang tercetak harus menjumlah persis seperti kolom yang terlihat.
  const netBaris = (net: number, feePlatform: number, feeOnline = 0) =>
    netTampil({ net, feePlatform, feeOnline }, bolehLihatFeePlatform, tampilFeeOnline)

  // FEE TOTAL (kolom TOTAL di grup FEE) = jumlah kolom fee yang TERLIHAT.
  // Karena kolom yang disembunyikan juga tidak mengurangi NET, angka ini
  // membuat hitungan di kertas selalu utuh: SALES TOTAL − FEE TOTAL = NET SALES.
  const feeTotal = (feeAgen: number, feePlatform: number, feeOnline = 0) =>
    feeAgen + (bolehLihatFeePlatform ? feePlatform : 0) + (tampilFeeOnline ? feeOnline : 0)
  // Sel fee: nol ditulis '-' supaya sama dengan kolom fee lainnya.
  const angkaFee = (n: number) => (n > 0 ? formatAngka(n) : '-')
  // FEE TOTAL & NET untuk baris-baris rincian (kolom fee-nya per kanal).
  const feeTotalRincian = (p: { fee_agen: number; fee_platform: number; fee_online: number }) =>
    (tampilFeeAgenRincian ? p.fee_agen : 0) +
    (tampilFeePlatformRincian ? p.fee_platform : 0) +
    (tampilFeeOnlineRincian ? p.fee_online : 0)
  const netRincian = (p: {
    net: number
    fee_agen: number
    fee_platform: number
    fee_online: number
  }) =>
    netTampil(
      { net: p.net, feePlatform: p.fee_platform, feeOnline: p.fee_online },
      tampilFeePlatformRincian,
      tampilFeeOnlineRincian
    )

  // FEE TOTAL seluruh jam (baris TOTAL tabel). Sama dengan fee yang mengurangi
  // NET, jadi kolom-kolomnya bisa dijumlah langsung di kertas.
  const totalFeeHarian = feeTotal(totalFeeAgenHarian, totalFeePlatformHarian, totalFeeOnlineHarian)

  // ---- KARTU KAS (uang masuk vs penjualan periode ini) ----
  // Hanya pemilik data (admin utama) & superadmin: docs/RENCANA-LAPORAN-KAS.md §4.
  const kasTampil =
    (profile.role === 'admin_utama' || profile.role === 'superadmin') && !adalahKolektor(profile)

  // Tinggi MINIMUM (bukan tinggi tetap): halaman ikut memanjang dan bisa
  // digulir ke atas/bawah di HP, tablet, maupun desktop. Dulu `h-[100dvh]`
  // + `overflow-hidden` memotong isi (badge DEMO + baris laporan) sehingga
  // bagian bawah laporan tidak bisa dinaikkan sama sekali.
  return (
    <div className={`min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 print:p-0 print:bg-white print:min-h-0 flex flex-col ${bolehLihatFeePlatform ? '' : 'tanpa-fee-platform'}`}>
      <style dangerouslySetInnerHTML={{__html: `
        /* FEE PLTFRM (fee platform) = pendapatan pemilik. Laporan ini dipakai
           petugas/operator/kolektor, jadi kolom fee platform dimatikan kecuali
           untuk Admin Utama / Superadmin (kelas .kolom-pltfrm di th/td-nya). */
        .tanpa-fee-platform .kolom-pltfrm { display: none !important; }

        /* Laporan rekapan harian, rekap petugas & rincian penumpang memakai
           A4 LANDSCAPE: kolom uangnya banyak (CASH/QRIS/FEE AGEN/PLTFRM/
           ONLINE/NET). Manifest & scan boarding tetap portrait. */
        @page { size: A4 ${['manifest', 'rekap-boarding', 'rincian-boarding'].includes(printMode) ? 'portrait' : 'landscape'}; margin: 10mm; }
        @media print {
          body { 
            background: white; 
            margin: 0; 
          }
          .print-hidden { display: none !important; }
          .print-rekap-harian { display: ${printMode === 'rekap-harian' ? 'block' : 'none'} !important; }
          .print-rekap-petugas { display: ${printMode === 'rekap-petugas' ? 'block' : 'none'} !important; }
          .print-rincian-penumpang { display: ${printMode === 'rincian-penumpang' ? 'block' : 'none'} !important; }
          .print-rekap-boarding { display: ${printMode === 'rekap-boarding' ? 'block' : 'none'} !important; }
          .print-rincian-boarding { display: ${printMode === 'rincian-boarding' ? 'block' : 'none'} !important; }
          .print-manifest { display: ${printMode === 'manifest' ? 'block' : 'none'} !important; }

          /* Tinggi mengikuti isi dan luapannya DILIHATKAN (bukan hidden):
             laporan panjang harus tersambung ke halaman kertas berikutnya,
             bukan terpotong di halaman pertama. Senada dengan
             app/globals.css (jaring pengaman cetak semua laporan). */
          html, body {
            height: auto !important;
            overflow: visible !important;
          }
          .no-print { display: none !important; }

          table { font-size: 9px !important; }
          th, td { padding: 2px 4px !important; }
          tr { page-break-inside: avoid; }
          table { page-break-inside: auto; }
          h1 { font-size: 14px !important; margin-bottom: 8px !important; }
          .print-info { font-size: 9px !important; margin-bottom: 8px !important; }
        }
      `}} />

      <div className="max-w-6xl w-full mx-auto flex flex-col">

        <div className="flex justify-between items-start gap-3 mb-4 bg-white p-3 md:p-4 rounded shadow-sm border border-gray-200 print-hidden flex-shrink-0">
          <div>
            <h1 className="text-lg md:text-2xl font-bold text-gray-900">Laporan Rekapan{judulDaerah}</h1>
            <p className="text-xs md:text-sm font-bold text-blue-600 mt-0.5">{tanggalFormatHeader}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {/* Satuan uang HANYA ditulis sekali di bar biru tabel di bawah.
                Kalau ditulis lagi di kartu ini, tulisan jadi dobel di layar. */}
            <button onClick={() => router.push(adalahKolektor(profile) ? '/dashboard/kolektor' : menuKembali ? `/laporan-penjualan-admin?menu=${menuKembali}` : '/laporan-penjualan-admin')} className="text-[10px] md:text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded-md font-medium transition">
              &larr; Kembali
            </button>
          </div>
        </div>

        {!selectedKunci && (
          <div className="bg-white p-3 rounded shadow mb-4 flex items-center gap-4 print-hidden flex-shrink-0">
            <label htmlFor="tanggal" className="text-xs md:text-sm font-medium text-gray-700">Ganti Tanggal:</label>
            <input id="tanggal" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="border rounded px-2 py-1 text-xs md:text-sm text-gray-900" />
          </div>
        )}

        {/* KARTU KAS: uang yang MASUK (waktu_bayar) vs penjualan periode ini. */}
        {kasTampil && !selectedKunci && (
          <div className="bg-white rounded shadow border border-gray-200 p-3 md:p-4 mb-4 print-hidden flex-shrink-0">
            <div className="flex items-baseline justify-between gap-2 flex-wrap mb-2">
              <h2 className="text-sm md:text-base font-bold text-gray-900">Kas &amp; Penjualan</h2>
            </div>

            {kasError && <p className="text-[11px] md:text-xs text-red-600 mb-2">Gagal memuat kas: {kasError}</p>}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 md:gap-3">
              <div className="rounded border border-blue-200 bg-blue-50 p-2 md:p-3">
                <p className="text-[10px] md:text-xs font-semibold text-blue-700 uppercase">Penjualan</p>
                <p className="text-base md:text-xl font-bold text-gray-900">Rp {formatAngka(totalPendapatanHarian)}</p>
                <p className="text-[10px] md:text-xs text-gray-600">Tiket berangkat {tanggalFormatHeader}</p>
              </div>

              <div className="rounded border border-emerald-200 bg-emerald-50 p-2 md:p-3">
                <p className="text-[10px] md:text-xs font-semibold text-emerald-700 uppercase">Kas diterima</p>
                <p className="text-base md:text-xl font-bold text-gray-900">
                  {kasLoading && !kas ? 'Memuat…' : `Rp ${formatAngka(kas?.totalDiterima || 0)}`}
                </p>
                <p className="text-[10px] md:text-xs text-gray-600">
                  Dibayar tanggal ini &middot; {kas?.jumlahTiket ?? 0} tiket
                </p>
              </div>

              <div className="rounded border border-amber-200 bg-amber-50 p-2 md:p-3">
                <p className="text-[10px] md:text-xs font-semibold text-amber-700 uppercase">Saldo belum jatuh tempo</p>
                <p className="text-base md:text-xl font-bold text-gray-900">Rp {formatAngka(saldoKas?.totalDiterima || 0)}</p>
                <p className="text-[10px] md:text-xs text-gray-600">
                  {saldoKas?.jumlahTiket ?? 0} tiket berangkat setelah hari ini
                </p>
                <button
                  onClick={() => router.push('/laporan-belum-jatuh-tempo')}
                  className="text-[10px] md:text-xs font-semibold text-amber-800 underline mt-1"
                >
                  Rincian tiket belum jatuh tempo &rarr;
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="print-hidden flex flex-col">
          {view === 'penjualan' && (
            <>
              {/* LEVEL 1: REKAP HARIAN */}
              {!selectedKunci && (
                <div className="bg-white rounded shadow border border-gray-200 overflow-hidden mb-6 flex flex-col">
                  <div className="bg-blue-600 px-3 md:px-4 py-2 md:py-3 border-b flex justify-between items-center flex-wrap gap-2 flex-shrink-0">
                    <h2 className="text-white font-bold text-xs md:text-base">Laporan Rekapan Harian{judulDaerah}</h2>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rekap-harian')} className="bg-white text-blue-700 px-2 md:px-3 py-1 rounded text-[10px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                    </div>
                  </div>

                  <div className="px-3 py-2 border-b bg-gray-50">
                    <RingkasanPenumpang hitung={hitungHarian} className="max-w-[340px]" />
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-gray-900">
                      <thead className="bg-gray-200 text-gray-900">
                        {/* Komposisi penumpang: DEWASA (L/P/T) lalu ANAK
                            (> 3Th / < 3Th / T) — format terbaru pemilik,
                            7 Des 2026. Lihat components/KolomPenumpang.tsx. */}
                        <tr className="border-b">
                          <th className="border p-1 text-[10px] md:text-sm font-bold" rowSpan={2}>No</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>Jam / Kapal</th>
                          <KepalaGrupPenumpang kelas="border p-1 text-[10px] md:text-sm font-bold" />
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={3}>SALES</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={kolomFee}>FEE</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>NET SALES</th>
                        </tr>
                        <tr className="border-b">
                          <KepalaSubPenumpang kelas="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap" />
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">CASH</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">QRIS</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">TOTAL</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">AGEN</th>
                          {bolehLihatFeePlatform && (
                            <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">PLTFRM</th>
                          )}
                          {tampilFeeOnline && (
                            <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">ONLINE</th>
                          )}
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-200">
                        {[...laporanBelumClosed, ...laporanSudahClosed]
                          .sort((a, b) =>
                            a.jam.localeCompare(b.jam) ||
                            a.nama_kapal.localeCompare(b.nama_kapal) ||
                            a.rute.localeCompare(b.rute)
                          )
                          .map((l, idx) => (
                          <tr
                            key={l.kunci}
                            className={`text-center ${KELAS_BARIS_KLIK}`}
                            onClick={() => setSelectedKunci(l.kunci)}
                          >
                            <td className="border p-1 text-[9px] md:text-xs">{idx + 1}</td>
                            <td className="border p-1 text-[9px] md:text-xs font-bold text-left leading-tight">
                              <div>{l.jam}</div>
                              <div className="text-[8px] md:text-[10px] font-normal">{l.nama_kapal}</div>
                              <div className="text-[8px] md:text-[10px] font-normal text-gray-500">{l.rute}</div>
                            </td>
                            <SelPenumpang
                              angka={angkaJam(l)}
                              kelas="border px-1 py-1 text-[10px] md:text-sm"
                              kelasDewasa="font-bold text-blue-600"
                              kelasAnak="font-bold text-amber-600"
                              kelasBayi="font-bold text-emerald-600"
                            />
                            <td className="border p-1 text-[10px] md:text-sm font-medium text-right whitespace-nowrap">{formatAngka(l.total_cash)}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-medium text-right whitespace-nowrap">{formatAngka(l.total_qris)}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{formatAngka(l.total_pendapatan)}</td>
                            <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{l.total_fee_agen > 0 ? formatAngka(l.total_fee_agen) : '-'}</td>
                            {bolehLihatFeePlatform && (
                              <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700 kolom-pltfrm">{l.total_fee_platform > 0 ? formatAngka(l.total_fee_platform) : '-'}</td>
                            )}
                            {tampilFeeOnline && (
                              <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{l.total_fee_online > 0 ? formatAngka(l.total_fee_online) : '-'}</td>
                            )}
                            <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{angkaFee(feeTotal(l.total_fee_agen, l.total_fee_platform, l.total_fee_online))}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">
                              <TotalKlik
                                onClick={() => setSelectedKunci(l.kunci)}
                                judul={`Rincian jam ${l.jam} - ${l.nama_kapal}`}
                              >
                                {formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}
                              </TotalKlik>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-blue-600 text-white font-bold text-center">
                        <tr>
                          <td colSpan={2} className="p-1 border text-[10px] md:text-sm">TOTAL</td>
                          <SelPenumpang
                            angka={angkaTotalHarian}
                            kelas="p-1 border text-[10px] md:text-sm"
                            kelasDewasa=""
                            kelasAnak=""
                            kelasBayi=""
                            kelasTotal=""
                          />
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalCashHarian)}</td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalQrisHarian)}</td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalPendapatanHarian)}</td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeAgenHarian)}</td>
                          {bolehLihatFeePlatform && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap kolom-pltfrm">{formatAngka(totalFeePlatformHarian)}</td>
                          )}
                          {tampilFeeOnline && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeOnlineHarian)}</td>
                          )}
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(totalFeeHarian)}</td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(netBaris(totalNetHarian, totalFeePlatformHarian, totalFeeOnlineHarian))}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}

              {/* LEVEL 2: REKAP PETUGAS */}
              {selectedKunci && !selectedPetugas && (
                <div className="bg-white rounded shadow border border-gray-200 overflow-hidden mb-6">
                  <div className="bg-blue-600 px-3 md:px-4 py-2 md:py-3 border-b flex justify-between items-center flex-wrap gap-2">
                    <div>
                      <h2 className="text-white font-bold text-xs md:text-base">Rekap Petugas Jam {jamTerpilih}</h2>
                      <p className="text-[10px] md:text-xs text-blue-100 font-medium mt-0.5">Nama Kapal : {namaKapalJam}</p>
                      <p className="text-[10px] md:text-xs text-blue-100 font-medium">Rute : {ruteJam}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rekap-petugas')} className="bg-white text-blue-700 px-2 md:px-3 py-1 rounded text-[10px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                      <button onClick={() => setSelectedKunci(null)} className="bg-blue-700 text-white px-2 md:px-3 py-1 rounded text-[10px] md:text-sm hover:bg-blue-800">&larr; Kembali</button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-gray-900">
                      <thead className="bg-gray-200 text-gray-900">
                        <tr className="border-b">
                          <th className="border p-1 text-[10px] md:text-sm font-bold" rowSpan={2}>No</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold uppercase" rowSpan={2}>Petugas</th>
                          <KepalaGrupPenumpang kelas="border p-1 text-[10px] md:text-sm font-bold" />
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={3}>SALES</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={kolomFee}>FEE</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>NET SALES</th>
                        </tr>
                        <tr className="border-b">
                          <KepalaSubPenumpang kelas="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap" />
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">CASH</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">QRIS</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">TOTAL</th>
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">AGEN</th>
                          {bolehLihatFeePlatform && (
                            <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">PLTFRM</th>
                          )}
                          {tampilFeeOnline && (
                            <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">ONLINE</th>
                          )}
                          <th className="border px-1 py-0.5 text-[9px] md:text-xs font-bold whitespace-nowrap">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-200">
                        {getRekapPetugas(selectedKunci).map((pt, idx) => (
                          <tr
                            key={pt.nama}
                            className={`text-center ${KELAS_BARIS_KLIK}`}
                            onClick={() => setSelectedPetugas(pt.nama)}
                          >
                            <td className="border p-1 text-[10px] md:text-sm">{idx + 1}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-bold text-left leading-tight">{pt.nama}</td>
                            <SelPenumpang
                              angka={{ dewasaL: pt.dewasaL, dewasaP: pt.dewasaP, dewasaT: pt.dewasa, anak: pt.anak, bayi: pt.balita }}
                              kelas="border px-1 py-1 text-[10px] md:text-sm"
                              kelasDewasa="font-bold text-blue-600"
                              kelasAnak="font-bold text-amber-600"
                              kelasBayi="font-bold text-emerald-600"
                            />
                            <td className="border p-1 text-[10px] md:text-sm font-medium text-right whitespace-nowrap">{formatAngka(pt.cash)}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-medium text-right whitespace-nowrap">{formatAngka(pt.qris)}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{formatAngka(pt.total)}</td>
                            <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{pt.feeAgen > 0 ? formatAngka(pt.feeAgen) : '-'}</td>
                            {bolehLihatFeePlatform && (
                              <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700 kolom-pltfrm">{pt.feePlatform > 0 ? formatAngka(pt.feePlatform) : '-'}</td>
                            )}
                            {tampilFeeOnline && (
                              <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{pt.feeOnline > 0 ? formatAngka(pt.feeOnline) : '-'}</td>
                            )}
                            <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{angkaFee(feeTotal(pt.feeAgen, pt.feePlatform, pt.feeOnline))}</td>
                            <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">
                              <TotalKlik
                                onClick={() => setSelectedPetugas(pt.nama)}
                                judul={`Rincian penjualan ${pt.nama}`}
                              >
                                {formatAngka(netBaris(pt.net, pt.feePlatform, pt.feeOnline))}
                              </TotalKlik>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-blue-600 text-white font-bold text-center">
                        {(() => {
                          const dataPt = getRekapPetugas(selectedKunci);
                          const tDewasaL = dataPt.reduce((s, x) => s + x.dewasaL, 0);
                          const tDewasaP = dataPt.reduce((s, x) => s + x.dewasaP, 0);
                          const tDewasa = dataPt.reduce((s, x) => s + x.dewasa, 0);
                          const tAnak = dataPt.reduce((s, x) => s + x.anak, 0);
                          const tBalita = dataPt.reduce((s, x) => s + x.balita, 0);
                          const tCash = dataPt.reduce((s, x) => s + x.cash, 0);
                          const tQris = dataPt.reduce((s, x) => s + x.qris, 0);
                          const tTotal = dataPt.reduce((s, x) => s + x.total, 0);
                          const tFeeAgen = dataPt.reduce((s, x) => s + x.feeAgen, 0);
                          const tFeePlatform = dataPt.reduce((s, x) => s + x.feePlatform, 0);
                          const tFeeOnline = dataPt.reduce((s, x) => s + x.feeOnline, 0);
                          const tNet = dataPt.reduce((s, x) => s + x.net, 0);
                          return (
                            <tr>
                              <td colSpan={2} className="p-1 border text-[10px] md:text-sm">TOTAL</td>
                              <SelPenumpang
                                angka={{ dewasaL: tDewasaL, dewasaP: tDewasaP, dewasaT: tDewasa, anak: tAnak, bayi: tBalita }}
                                kelas="p-1 border text-[10px] md:text-sm"
                                kelasDewasa=""
                                kelasAnak=""
                                kelasBayi=""
                                kelasTotal=""
                              />
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(tCash)}</td>
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(tQris)}</td>
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(tTotal)}</td>
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(tFeeAgen)}</td>
                              {bolehLihatFeePlatform && (
                                <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap kolom-pltfrm">{formatAngka(tFeePlatform)}</td>
                              )}
                              {tampilFeeOnline && (
                                <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(tFeeOnline)}</td>
                              )}
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(feeTotal(tFeeAgen, tFeePlatform, tFeeOnline))}</td>
                              <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">{formatAngka(netBaris(tNet, tFeePlatform, tFeeOnline))}</td>
                            </tr>
                          )
                        })()}
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}

              {/* LEVEL 3: RINCIAN PENUMPANG */}
              {selectedKunci && selectedPetugas && (
                <div className="bg-white rounded shadow border border-gray-200 overflow-hidden mb-6 flex flex-col">

                  <div className="bg-blue-600 px-3 md:px-4 py-2 md:py-3 border-b flex justify-between items-center flex-wrap gap-2 flex-shrink-0">
                    <div>
                      <h2 className="text-white font-bold text-xs md:text-base truncate">Rincian {selectedPetugas} - Jam {jamTerpilih}</h2>
                      {/* Pemilik rincian ditulis eksplisit: ONLINE / AGEN / PETUGAS
                          + nama, supaya jelas laporan ini milik siapa (dulu hanya
                          nama penjual tanpa keterangan kanal). */}
                      <p className="text-[10px] md:text-xs text-blue-50 font-bold mt-0.5 uppercase truncate">
                        {labelPemilikRincian} : {namaPemilikRincian}
                        {lokasiTampil ? ` · Daerah ${singkatLokasi(lokasiTampil)}` : ''}
                      </p>
                      <p className="text-[10px] md:text-xs text-blue-100 font-medium truncate">
                        Kapal : {namaKapalJam} &middot; Rute : {ruteJam}
                      </p>
                      {/* Dua baris: TOTAL PENUMPANG berlabel titik dua, rincian
                          L/P/balita sejajar di bawah angkanya. */}
                      <div className="text-[10px] md:text-xs text-blue-100 font-medium mt-0.5 grid grid-cols-[115px_8px_1fr] gap-x-1 gap-y-0.5">
                        <span className="whitespace-nowrap">TOTAL PENUMPANG</span>
                        <span>:</span>
                        <span className="whitespace-nowrap">{dataRincianAktif.length} ORANG</span>
                        <span aria-hidden="true" />
                        <span aria-hidden="true" />
                        <span className="flex flex-wrap gap-x-4 whitespace-nowrap">
                          <span>DEWASA (L) = {jmlDewasaL}</span>
                          <span>DEWASA (P) = {jmlDewasaP}</span>
                          <span>ANAK &gt; 3Th = {jmlAnak}</span>
                          <span>ANAK &lt; 3Th = {jmlBalita}</span>
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rincian-penumpang')} className="bg-white text-blue-700 px-2 md:px-3 py-1 rounded text-[10px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                      <TombolUnduhCsv
                        nama={`rincian-penumpang-${selectedPetugas || 'semua'}-${jamTerpilih.replace(':', '')}-${namaKapalJam.replace(/[^a-zA-Z0-9]+/g, '-')}-${tanggal}`}
                        kolom={[
                          { judul: 'Nama', nilai: (p: RincianPenumpang) => p.nama },
                          { judul: 'Kursi', nilai: (p: RincianPenumpang) => p.kursi },
                          { judul: 'L/P', nilai: (p: RincianPenumpang) => p.jenis_kelamin || '' },
                          { judul: 'Anak > 3Th', nilai: (p: RincianPenumpang) => (p.is_anak ? 'Ya' : 'Tidak') },
                          { judul: 'Anak < 3Th', nilai: (p: RincianPenumpang) => (p.is_balita ? 'Ya' : 'Tidak') },
                          { judul: 'Kode Tiket', nilai: (p: RincianPenumpang) => p.kode_tiket },
                          { judul: 'Metode', nilai: (p: RincianPenumpang) => p.metode_bayar },
                          { judul: 'Cash', nilai: (p: RincianPenumpang) => (p.metode_bayar === 'Cash' ? p.harga : 0) },
                          { judul: 'QRIS', nilai: (p: RincianPenumpang) => (p.metode_bayar === 'QRIS' ? p.harga : 0) },
                          { judul: 'Total', nilai: (p: RincianPenumpang) => p.harga },
                          // Kolom fee mengikuti kanal rincian (lihat
                          // tampilFeeAgenRincian di atas): ONLINE tanpa Fee Agen &
                          // Fee Pltfrm, PETUGAS tanpa Fee Agen & Fee Online, AGEN
                          // tanpa Fee Online.
                          ...(tampilFeeAgenRincian
                            ? [{ judul: 'Fee Agen', nilai: (p: RincianPenumpang) => p.fee_agen }]
                            : []),
                          // Fee platform milik pemilik: petugas/agen tidak boleh
                          // ikut mengunduhnya dalam CSV.
                          ...(tampilFeePlatformRincian && bolehLihatFeePlatform
                            ? [{ judul: 'Fee Platform', nilai: (p: RincianPenumpang) => p.fee_platform }]
                            : []),
                          ...(tampilFeeOnlineRincian
                            ? [{ judul: 'Fee Online', nilai: (p: RincianPenumpang) => p.fee_online }]
                            : []),
                          ...(kolomFeeRincian > 0
                            ? [{ judul: 'Fee Total', nilai: (p: RincianPenumpang) => feeTotalRincian(p) }]
                            : []),
                          { judul: 'Net Sales', nilai: (p: RincianPenumpang) => netRincian(p) },
                          { judul: 'Petugas', nilai: (p: RincianPenumpang) => p.nama_petugas },
                        ]}
                        baris={dataRincianAktif}
                      />
                      <button onClick={() => setSelectedPetugas(null)} className="bg-blue-700 text-white px-2 md:px-3 py-1 rounded text-[10px] md:text-sm hover:bg-blue-800">&larr; Kembali</button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-gray-900">
                      <thead className="bg-gray-200 border-b sticky top-0 z-10">
                        <tr>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>No</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold text-left" rowSpan={2}>Nama / Kursi</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>Kode</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={3}>SALES</th>
                          {kolomFeeRincian > 0 && (
                            <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" colSpan={kolomFeeRincian}>FEE</th>
                          )}
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap" rowSpan={2}>NET SALES</th>
                        </tr>
                        <tr>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">CASH</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">QRIS</th>
                          <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">TOTAL</th>
                          {tampilFeeAgenRincian && (
                            <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">AGEN</th>
                          )}
                          {tampilFeePlatformRincian && (
                            <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap kolom-pltfrm">PLTFRM</th>
                          )}
                          {tampilFeeOnlineRincian && (
                            <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">ONLINE</th>
                          )}
                          {kolomFeeRincian > 0 && (
                            <th className="border p-1 text-[10px] md:text-sm font-bold whitespace-nowrap">TOTAL</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-gray-200">
                        {dataRincianAktif.map((p, idx) => {
                          const isCash = p.metode_bayar === 'Cash';
                          const isQris = p.metode_bayar === 'QRIS';
                          return (
                            <tr key={p.id} className="hover:bg-gray-50 text-center">
                              <td className="border p-1 text-[10px] md:text-sm">{idx + 1}</td>
                              <td className="border p-1 text-[10px] md:text-sm font-bold text-left break-words">
                                {p.nama} / {p.kursi}
                                {p.jenis_kelamin ? <span className="text-[9px] md:text-[11px] text-gray-500 ml-1">({p.jenis_kelamin})</span> : null}
                                {p.is_balita && <span className="text-[9px] md:text-[11px] text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                                {p.is_anak && <span className="text-[9px] md:text-[11px] text-amber-600 ml-1">(Anak &gt; 3Th)</span>}
                              </td>
                              <td className="border p-1 text-[10px] md:text-sm whitespace-nowrap">{potongKode(p.kode_tiket)}</td>
                              <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{isCash && p.harga > 0 ? formatAngka(p.harga) : '-'}</td>
                              <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{isQris && p.harga > 0 ? formatAngka(p.harga) : '-'}</td>
                              <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{p.harga > 0 ? formatAngka(p.harga) : '-'}</td>
                              {tampilFeeAgenRincian && (
                                <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{p.fee_agen > 0 ? formatAngka(p.fee_agen) : '-'}</td>
                              )}
                              {tampilFeePlatformRincian && (
                                <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700 kolom-pltfrm">{p.fee_platform > 0 ? formatAngka(p.fee_platform) : '-'}</td>
                              )}
                              {tampilFeeOnlineRincian && (
                                <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{p.fee_online > 0 ? formatAngka(p.fee_online) : '-'}</td>
                              )}
                              {kolomFeeRincian > 0 && (
                                <td className="border p-1 text-[10px] md:text-sm text-right whitespace-nowrap text-red-700">{p.harga > 0 ? angkaFee(feeTotalRincian(p)) : '-'}</td>
                              )}
                              <td className="border p-1 text-[10px] md:text-sm font-bold text-right whitespace-nowrap">{p.harga > 0 ? formatAngka(netRincian(p)) : '-'}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      {/* Footer dibuat sebagai tfoot supaya lebar kolom selalu
                          sejajar dengan isi tabel (tidak tumpang tindih). */}
                      <tfoot className="bg-blue-600 text-white font-bold text-center">
                        <tr>
                          <td colSpan={3} className="p-1 border text-[10px] md:text-sm">TOTAL</td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                            {formatAngka(dataRincianAktif.filter(r => r.metode_bayar === 'Cash').reduce((s, x) => s + x.harga, 0))}
                          </td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                            {formatAngka(dataRincianAktif.filter(r => r.metode_bayar === 'QRIS').reduce((s, x) => s + x.harga, 0))}
                          </td>
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                            {formatAngka(dataRincianAktif.reduce((s, x) => s + x.harga, 0))}
                          </td>
                          {tampilFeeAgenRincian && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                              {formatAngka(dataRincianAktif.reduce((s, x) => s + x.fee_agen, 0))}
                            </td>
                          )}
                          {tampilFeePlatformRincian && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                              {formatAngka(dataRincianAktif.reduce((s, x) => s + x.fee_platform, 0))}
                            </td>
                          )}
                          {tampilFeeOnlineRincian && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                              {formatAngka(dataRincianAktif.reduce((s, x) => s + x.fee_online, 0))}
                            </td>
                          )}
                          {kolomFeeRincian > 0 && (
                            <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                              {formatAngka(dataRincianAktif.reduce((s, x) => s + feeTotalRincian(x), 0))}
                            </td>
                          )}
                          <td className="p-1 border text-[10px] md:text-sm text-right whitespace-nowrap">
                            {formatAngka(dataRincianAktif.reduce((s, x) => s + netRincian(x), 0))}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}

          {view === 'boarding' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm md:text-lg font-bold text-gray-800 mb-2 border-b pb-1">JADWAL BELUM CLOSING</h2>
                {laporanBelumClosed.length === 0 ? (
                  <p className="text-gray-500 bg-white p-3 rounded shadow text-xs md:text-sm">Belum ada jadwal untuk waktu yang akan datang.</p>
                ) : (
                  <div className="space-y-2">
                    {laporanBelumClosed.map((l) => {
                      const boardingList = l.rincian.filter(p => p.status_boarding === 'sudah')
                      return (
                        <div key={l.kunci} className="bg-white rounded shadow border border-gray-200 overflow-hidden">
                          <div className="bg-blue-50 px-3 py-2 md:px-4 md:py-3 border-b flex justify-between items-center">
                            <div className="flex items-center gap-2 md:gap-3">
                              <span className="font-bold text-xs md:text-sm text-gray-900">Scan Boarding Jam {l.jam} &middot; {l.nama_kapal}</span>
                              <span className="text-[9px] md:text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">{l.rute}</span>
                              <span className="text-[9px] md:text-xs bg-blue-200 text-blue-800 px-1.5 py-0.5 rounded">Berjalan</span>
                            </div>
                            <span className="text-[10px] md:text-sm font-bold text-blue-600">{boardingList.length} / {l.total_dewasa + l.total_anak + l.total_balita} Boarding</span>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-gray-900">
                              <thead className="bg-gray-50">
                                <tr>
                                  <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">No</th>
                                  <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Nama / Kursi</th>
                                  <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Waktu Scan</th>
                                </tr>
                              </thead>
                              <tbody className="bg-white divide-y divide-gray-200">
                                {boardingList.length === 0 ? (
                                  <tr>
                                    <td colSpan={3} className="px-2 py-3 text-center text-[10px] md:text-xs text-gray-500">Belum ada yang boarding.</td>
                                  </tr>
                                ) : (
                                  boardingList
                                    .sort((a, b) => {
                                      if (!a.waktu_boarding) return 1;
                                      if (!b.waktu_boarding) return -1;
                                      return new Date(a.waktu_boarding).getTime() - new Date(b.waktu_boarding).getTime();
                                    })
                                    .map((p, idx) => (
                                    <tr key={p.id} className="hover:bg-gray-50 text-center">
                                      <td className="px-2 py-2 text-[10px] md:text-xs text-gray-500">{idx + 1}</td>
                                      <td className="px-2 py-2 text-[10px] md:text-xs font-bold text-gray-900">
                                        {p.nama} / {p.kursi}
                                        {p.is_balita && <span className="text-[9px] text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                                      </td>
                                      <td className="px-2 py-2 text-[10px] md:text-xs text-gray-600">
                                        {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="flex justify-between items-center border-b pb-1 mb-2">
                  <h2 className="text-sm md:text-lg font-bold text-gray-800">JADWAL SUDAH CLOSING</h2>
                  <button onClick={() => handlePrint('rekap-boarding')} className="bg-blue-600 text-white px-2 py-1 rounded text-[10px] md:text-sm hover:bg-blue-700">🖨️ Cetak</button>
                </div>
                {laporanSudahClosed.length === 0 ? (
                  <p className="text-gray-500 bg-white p-3 rounded shadow text-xs md:text-sm">Belum ada jadwal yang closing pada tanggal ini.</p>
                ) : (
                  <div className="space-y-2">
                    {laporanSudahClosed.map((l) => {
                      const boardingList = l.rincian.filter(p => p.status_boarding === 'sudah')
                      return (
                        <div key={l.kunci} className="bg-white rounded shadow border border-gray-200 overflow-hidden">
                          <button 
                            onClick={() => setExpandedKunci(expandedKunci === l.kunci ? null : l.kunci)}
                            className="w-full px-3 py-2 md:px-4 md:py-3 flex justify-between items-center hover:bg-gray-50 transition"
                          >
                            <div className="flex items-center gap-2 md:gap-3">
                              <span className="font-bold text-xs md:text-sm text-gray-900">Scan Boarding Jam {l.jam} &middot; {l.nama_kapal}</span>
                              <span className="text-[9px] md:text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">{l.rute}</span>
                              <span className="text-[9px] md:text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">Closed</span>
                            </div>
                            <div className="flex items-center gap-2 md:gap-4">
                              <span className="text-[10px] md:text-sm font-bold text-blue-600">{boardingList.length} / {l.total_dewasa + l.total_anak + l.total_balita} Boarding</span>
                              <span className="text-blue-600 text-[10px]">{expandedKunci === l.kunci ? '▲' : '▼'}</span>
                            </div>
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {expandedKunci && rincianAktif && (
                <div className="mt-4">
                  <div className="bg-white rounded shadow border-2 border-blue-400 overflow-hidden">
                    <div className="bg-blue-600 text-white p-3 flex justify-between items-center flex-wrap gap-2">
                      <h3 className="font-bold text-xs md:text-base">Rincian Boarding Jam {rincianAktif.jam} &middot; {rincianAktif.nama_kapal}</h3>
                      <div className="flex gap-2">
                        <button onClick={() => handlePrint('rincian-boarding')} className="bg-white text-blue-700 px-2 py-1 rounded text-[10px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                        <button onClick={() => setExpandedKunci(null)} className="bg-red-600 text-white px-2 py-1 rounded text-[10px] md:text-sm font-bold hover:bg-red-700">Tutup</button>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-gray-900">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">No</th>
                            <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Nama / Kursi</th>
                            <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Rute / Nama Kapal</th>
                            <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Kode</th>
                            <th className="px-2 py-2 text-center text-[10px] md:text-xs font-medium text-gray-500 uppercase">Waktu Scan</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {rincianAktif.rincian.filter(p => p.status_boarding === 'sudah')
                            .sort((a, b) => new Date(a.waktu_boarding!).getTime() - new Date(b.waktu_boarding!).getTime())
                            .map((p, idx) => (
                            <tr key={p.id} className="hover:bg-gray-50 text-center">
                              <td className="px-2 py-2 text-[10px] md:text-xs text-gray-500">{idx + 1}</td>
                              <td className="px-2 py-2 text-[10px] md:text-xs font-bold text-gray-900">
                                {p.nama} / {p.kursi}
                                {p.is_balita && <span className="text-[9px] text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                              </td>
                              <td className="px-2 py-2 text-[10px] md:text-xs text-gray-700">{p.rute} / {p.nama_kapal}</td>
                              <td className="px-2 py-2 text-[10px] md:text-xs text-gray-600">{potongKode(p.kode_tiket)}</td>
                              <td className="px-2 py-2 text-[10px] md:text-xs text-gray-600">
                                {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ================= TAMPILAN PRINT ================= */}

        <div className="hidden print-rekap-harian mt-8">
          {/* Judul (tengah). Kotak TOTAL PENUMPANG menempel di sisi KANAN kepala
              dan catatan "Semua angka dalam Rp (Rupiah)" diletakkan PALING
              BAWAH, tepat di atas tabel — susunan ini sama dengan Rincian
              Laporan Penjualan (gambar 4) supaya tidak melayang (koreksi
              pemilik, 7 Des 2026). */}
          <div className="mb-4">
            <JudulCetak kelasJudul="uppercase">Laporan Rekapan Harian {singkatLokasi(lokasiTampil) || '-'}</JudulCetak>
            <div className="mt-4 flex items-start justify-between gap-6 print-info">
              <div className="text-sm text-left grid grid-cols-[100px_10px_1fr] gap-y-1">
                <span>Daerah</span><span>:</span><span>{singkatLokasi(lokasiTampil) || '-'}</span>
                <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
              </div>
              <RingkasanPenumpang hitung={hitungHarian} className="shrink-0" />
            </div>
          </div>
          {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
          <SatuanRupiah />
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-gray-200 text-center text-gray-900">
                <th className="border border-gray-400 px-1 py-2" rowSpan={2}>No</th>
                <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Jam</th>
                <th className="border border-gray-400 px-1 py-2" rowSpan={2}>Kapal</th>
                <KepalaGrupPenumpang kelas="border border-gray-400 px-1 py-2 whitespace-nowrap" />
                <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={3}>Sales</th>
                <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={kolomFee}>Fee</th>
                <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Net Sales</th>
              </tr>
              <tr className="bg-gray-200 text-center text-gray-900">
                <KepalaSubPenumpang kelas="border border-gray-400 px-1 py-1 whitespace-nowrap" />
                <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Cash</th>
                <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Qris</th>
                <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
                <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Agen</th>
                {bolehLihatFeePlatform && (
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Pltfrm</th>
                )}
                {tampilFeeOnline && (
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Online</th>
                )}
                <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...laporanBelumClosed, ...laporanSudahClosed]
                .sort((a, b) =>
                  a.jam.localeCompare(b.jam) ||
                  a.nama_kapal.localeCompare(b.nama_kapal) ||
                  a.rute.localeCompare(b.rute)
                )
                .map((l, idx) => (
                <tr key={l.kunci} className="text-center text-gray-900">
                  <td className="border border-gray-400 px-1 py-1">{idx + 1}</td>
                  <td className="border border-gray-400 px-1 py-1 font-bold whitespace-nowrap">{l.jam}</td>
                  <td className="border border-gray-400 px-1 py-1 whitespace-nowrap">
                    {l.nama_kapal}
                    <div className="text-[8px] font-normal">{l.rute}</div>
                  </td>
                  <SelPenumpang
                    angka={angkaJam(l)}
                    kelas="border border-gray-400 px-1 py-1"
                    kelasDewasa="font-bold text-blue-700"
                    kelasAnak="font-bold text-amber-700"
                    kelasBayi="font-bold text-emerald-700"
                  />
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_cash)}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_qris)}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(l.total_pendapatan)}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{l.total_fee_agen > 0 ? formatAngka(l.total_fee_agen) : '-'}</td>
                  {bolehLihatFeePlatform && (
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700 kolom-pltfrm">{l.total_fee_platform > 0 ? formatAngka(l.total_fee_platform) : '-'}</td>
                  )}
                  {tampilFeeOnline && (
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{l.total_fee_online > 0 ? formatAngka(l.total_fee_online) : '-'}</td>
                  )}
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{angkaFee(feeTotal(l.total_fee_agen, l.total_fee_platform, l.total_fee_online))}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}</td>
                </tr>
              ))}
              <tr className="font-bold bg-gray-300 text-center text-gray-900">
                <td className="border border-gray-400 px-1 py-1" colSpan={3}>TOTAL</td>
                <SelPenumpang
                  angka={angkaTotalHarian}
                  kelas="border border-gray-400 px-1 py-1"
                  kelasDewasa=""
                  kelasAnak=""
                  kelasBayi=""
                  kelasTotal=""
                />
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalCashHarian)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalQrisHarian)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalPendapatanHarian)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeAgenHarian)}</td>
                {bolehLihatFeePlatform && (
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap kolom-pltfrm">{formatAngka(totalFeePlatformHarian)}</td>
                )}
                {tampilFeeOnline && (
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeOnlineHarian)}</td>
                )}
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(totalFeeHarian)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(netBaris(totalNetHarian, totalFeePlatformHarian, totalFeeOnlineHarian))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {selectedKunci && (
          <div className="hidden print-rekap-petugas mt-8">
            <div className="mb-4">
              <JudulCetak>Rekap Laporan Per Jam {jamTerpilih} - {namaKapalJam}</JudulCetak>
              {/* Kotak TOTAL PENUMPANG di sisi KANAN kepala; catatan satuan uang
                  menempel tepat di atas tabel (susunan sama dengan rincian). */}
              <div className="mt-4 flex items-start justify-between gap-6 print-info">
                <div className="text-sm text-left grid grid-cols-[100px_10px_1fr] gap-y-1">
                  <span>Daerah</span><span>:</span><span>{singkatLokasi(lokasiTampil) || '-'}</span>
                  <span>Nama Kapal</span><span>:</span><span>{namaKapalJam}</span>
                  <span>Rute</span><span>:</span><span>{ruteJam}</span>
                  <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
                </div>
                <RingkasanPenumpang hitung={hitungJamAktif} className="shrink-0" />
              </div>
            </div>
            {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
            <SatuanRupiah />
            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-1 py-2" rowSpan={2}>No</th>
                  <th className="border border-gray-400 px-1 py-2" rowSpan={2}>Petugas</th>
                  <KepalaGrupPenumpang kelas="border border-gray-400 px-1 py-2 whitespace-nowrap" />
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={3}>Sales</th>
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={kolomFee}>Fee</th>
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Net Sales</th>
                </tr>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <KepalaSubPenumpang kelas="border border-gray-400 px-1 py-1 whitespace-nowrap" />
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Cash</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Qris</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Agen</th>
                  {bolehLihatFeePlatform && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Pltfrm</th>
                  )}
                  {tampilFeeOnline && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Online</th>
                  )}
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
                </tr>
              </thead>
              <tbody>
                {getRekapPetugas(selectedKunci).map((pt, idx) => (
                  <tr key={pt.nama} className="text-center text-gray-900">
                    <td className="border border-gray-400 px-1 py-1">{idx + 1}</td>
                    <td className="border border-gray-400 px-1 py-1 font-bold text-left">{pt.nama}</td>
                    <SelPenumpang
                      angka={{ dewasaL: pt.dewasaL, dewasaP: pt.dewasaP, dewasaT: pt.dewasa, anak: pt.anak, bayi: pt.balita }}
                      kelas="border border-gray-400 px-1 py-1"
                      kelasDewasa="font-bold text-blue-700"
                      kelasAnak="font-bold text-amber-700"
                      kelasBayi="font-bold text-emerald-700"
                    />
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(pt.cash)}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(pt.qris)}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(pt.total)}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{pt.feeAgen > 0 ? formatAngka(pt.feeAgen) : '-'}</td>
                    {bolehLihatFeePlatform && (
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700 kolom-pltfrm">{pt.feePlatform > 0 ? formatAngka(pt.feePlatform) : '-'}</td>
                    )}
                    {tampilFeeOnline && (
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{pt.feeOnline > 0 ? formatAngka(pt.feeOnline) : '-'}</td>
                    )}
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap text-red-700">{angkaFee(feeTotal(pt.feeAgen, pt.feePlatform, pt.feeOnline))}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(netBaris(pt.net, pt.feePlatform, pt.feeOnline))}</td>
                  </tr>
                ))}
                {(() => {
                  const dataPt = getRekapPetugas(selectedKunci);
                  const tDewasaL = dataPt.reduce((s, x) => s + x.dewasaL, 0);
                  const tDewasaP = dataPt.reduce((s, x) => s + x.dewasaP, 0);
                  const tDewasa = dataPt.reduce((s, x) => s + x.dewasa, 0);
                  const tAnak = dataPt.reduce((s, x) => s + x.anak, 0);
                  const tBalita = dataPt.reduce((s, x) => s + x.balita, 0);
                  const tCash = dataPt.reduce((s, x) => s + x.cash, 0);
                  const tQris = dataPt.reduce((s, x) => s + x.qris, 0);
                  const tTotal = dataPt.reduce((s, x) => s + x.total, 0);
                  const tFeeAgen = dataPt.reduce((s, x) => s + x.feeAgen, 0);
                  const tFeePlatform = dataPt.reduce((s, x) => s + x.feePlatform, 0);
                  const tFeeOnline = dataPt.reduce((s, x) => s + x.feeOnline, 0);
                  const tNet = dataPt.reduce((s, x) => s + x.net, 0);
                  return (
                    <tr className="font-bold bg-gray-300 text-center text-gray-900">
                      <td className="border border-gray-400 px-1 py-1 text-center" colSpan={2}>TOTAL</td>
                      <SelPenumpang
                        angka={{ dewasaL: tDewasaL, dewasaP: tDewasaP, dewasaT: tDewasa, anak: tAnak, bayi: tBalita }}
                        kelas="border border-gray-400 px-1 py-1"
                        kelasDewasa=""
                        kelasAnak=""
                        kelasBayi=""
                        kelasTotal=""
                      />
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tCash)}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tQris)}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tTotal)}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tFeeAgen)}</td>
                      {bolehLihatFeePlatform && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap kolom-pltfrm">{formatAngka(tFeePlatform)}</td>
                      )}
                      {tampilFeeOnline && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(tFeeOnline)}</td>
                      )}
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(feeTotal(tFeeAgen, tFeePlatform, tFeeOnline))}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(netBaris(tNet, tFeePlatform, tFeeOnline))}</td>
                    </tr>
                  )
                })()}
              </tbody>
            </table>
          </div>
        )}

        {selectedKunci && selectedPetugas && (
          <div className="hidden print-rincian-penumpang mt-8">
            <div className="mb-6">
              <JudulCetak>Rincian Laporan Penjualan - {namaPemilikRincian}</JudulCetak>

              {/* Identitas laporan (kiri) berdampingan dengan KOTAK REKAP
                  PENUMPANG di sisi KANAN (rata kanan), sesuai koreksi pemilik
                  6 Des 2026. Baris "TOTAL PENUMPANG : n ORANG" yang dulu ada di
                  daftar identitas DIHAPUS karena angka yang sama sudah tercetak
                  di dalam kotak rekap (dulu muncul dua kali).
                  Label pemilik mengikuti kanal: Penjual (ONLINE) / Agen /
                  Petugas — dulu tertulis "Petugas" berisi nama akun yang
                  sedang login, bukan penjual rincian ini. */}
              <div className="mt-4 flex items-start justify-between gap-6 text-left text-sm">
                <table className="text-sm text-left" style={{ borderCollapse: 'collapse' }}>
                <tbody>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">{labelPemilikRincian}</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{namaPemilikRincian}</td>
                  </tr>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">Daerah</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{singkatLokasi(lokasiTampil) || '-'}</td>
                  </tr>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">Tanggal</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{tanggal}</td>
                  </tr>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">Jam</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{jamTerpilih}</td>
                  </tr>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">Kapal</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{namaKapalJam}</td>
                  </tr>
                  <tr>
                    <td className="align-top whitespace-nowrap pr-4">Rute</td>
                    <td className="align-top pr-2">:</td>
                    <td className="align-top whitespace-nowrap">{ruteJam}</td>
                  </tr>
                </tbody>
              </table>
              <RingkasanPenumpang hitung={hitungRincianAktif} className="shrink-0" />
              </div>

            </div>
            {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
            <SatuanRupiah />
            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>No</th>
                  <th className="border border-gray-400 px-1 py-2 text-left" rowSpan={2}>Nama / Kursi</th>
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Kode Tiket</th>
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={3}>Sales</th>
                  {kolomFeeRincian > 0 && (
                    <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" colSpan={kolomFeeRincian}>Fee</th>
                  )}
                  <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Net Sales</th>
                </tr>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Cash</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Qris</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
                  {tampilFeeAgenRincian && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Agen</th>
                  )}
                  {tampilFeePlatformRincian && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap kolom-pltfrm">Pltfrm</th>
                  )}
                  {tampilFeeOnlineRincian && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Online</th>
                  )}
                  {kolomFeeRincian > 0 && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">Total</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {dataRincianAktif.map((d, idx) => {
                  const isCash = d.metode_bayar === 'Cash';
                  const isQris = d.metode_bayar === 'QRIS';
                  return (
                    <tr key={d.id} className="text-center text-gray-900">
                      <td className="border border-gray-400 px-1 py-1">{idx + 1}</td>
                      <td className="border border-gray-400 px-1 py-1 text-left font-bold">
                        {d.nama} / {d.kursi}
                        {d.is_balita && <span className="text-xs text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                        {d.is_anak && <span className="text-xs text-amber-600 ml-1">(Anak &gt; 3Th)</span>}
                      </td>
                      <td className="border border-gray-400 px-1 py-1 text-xs whitespace-nowrap">{potongKode(d.kode_tiket)}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{isQris && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                      <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                      {tampilFeeAgenRincian && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{d.fee_agen > 0 ? formatAngka(d.fee_agen) : '-'}</td>
                      )}
                      {tampilFeePlatformRincian && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap kolom-pltfrm">{d.fee_platform > 0 ? formatAngka(d.fee_platform) : '-'}</td>
                      )}
                      {tampilFeeOnlineRincian && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{d.fee_online > 0 ? formatAngka(d.fee_online) : '-'}</td>
                      )}
                      {kolomFeeRincian > 0 && (
                        <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{d.harga > 0 ? angkaFee(feeTotalRincian(d)) : '-'}</td>
                      )}
                      <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{d.harga > 0 ? formatAngka(netRincian(d)) : '-'}</td>
                    </tr>
                  )
                })}
                {(() => {
                  const totalCash = dataRincianAktif.filter(r => r.metode_bayar === 'Cash').reduce((s, x) => s + x.harga, 0);
                  const totalQris = dataRincianAktif.filter(r => r.metode_bayar === 'QRIS').reduce((s, x) => s + x.harga, 0);
                  const totalHarga = dataRincianAktif.reduce((s, x) => s + x.harga, 0);
                  const totalFeeAgen = dataRincianAktif.reduce((s, x) => s + x.fee_agen, 0);
                  const totalFeePlatform = dataRincianAktif.reduce((s, x) => s + x.fee_platform, 0);
                  const totalFeeOnline = dataRincianAktif.reduce((s, x) => s + x.fee_online, 0);
                  const totalNet = dataRincianAktif.reduce((s, x) => s + netRincian(x), 0);

                  return (
                    <tr className="font-bold bg-gray-300 text-center text-gray-900">
                      <td colSpan={3} className="border border-gray-400 px-2 py-1 text-left">TOTAL</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalCash)}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalQris)}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalHarga)}</td>
                      {tampilFeeAgenRincian && (
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalFeeAgen)}</td>
                      )}
                      {tampilFeePlatformRincian && (
                        <td className="border border-gray-400 px-2 py-1 text-right kolom-pltfrm">{formatAngka(totalFeePlatform)}</td>
                      )}
                      {tampilFeeOnlineRincian && (
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalFeeOnline)}</td>
                      )}
                      {kolomFeeRincian > 0 && (
                        <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(dataRincianAktif.reduce((s, x) => s + feeTotalRincian(x), 0))}</td>
                      )}
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(totalNet)}</td>
                    </tr>
                  )
                })()}
              </tbody>
            </table>
          </div>
        )}

        {dataJamTerpilih && (
        <div className="hidden print-manifest mt-8">
          <h1 className="text-xl font-bold text-center mb-6">LAPORAN MANIFEST PENUMPANG JAM {dataJamTerpilih.jam} - {namaKapalJam}</h1>
          <div className="mb-4 text-sm grid grid-cols-[150px_10px_1fr] gap-y-1 print-info">
            <span>Tanggal</span><span>:</span><span>{tanggal}</span>
            <span>Kapal</span><span>:</span><span>{dataJamTerpilih.nama_kapal}</span>
            <span>Rute</span><span>:</span><span>{dataJamTerpilih.rute}</span>
            <span>Kapten</span><span>:</span><span>{dataJamTerpilih.rincian[0]?.nama_kapten || '-'}</span>
            <span>Jumlah Penumpang</span><span>:</span><span>{((dataJamTerpilih.total_dewasa || 0) + (dataJamTerpilih.total_balita || 0))} Orang</span>
          </div>
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-gray-200 text-center text-gray-900">
                <th className="border border-gray-400 px-2 py-1 w-8">NO</th>
                <th className="border border-gray-400 px-2 py-1">NAMA / KURSI</th>
                <th className="border border-gray-400 px-2 py-1">KODE</th>
                <th className="border border-gray-400 px-2 py-1">WAKTU SCAN</th>
              </tr>
            </thead>
            <tbody>
              {dataJamTerpilih.rincian.map((p, idx) => (
                <tr key={p.id} className="text-gray-900 text-center">
                  <td className="border border-gray-400 px-2 py-1">{idx + 1}</td>
                  <td className="border border-gray-400 px-2 py-1 font-bold text-center">
                    {p.nama} / {p.kursi}
                    {p.is_balita && <span className="text-xs text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                    {p.is_anak && <span className="text-xs text-amber-600 ml-1">(Anak &gt; 3Th)</span>}
                  </td>
                  <td className="border border-gray-400 px-2 py-1 text-xs">{potongKode(p.kode_tiket)}</td>
                  <td className="border border-gray-400 px-2 py-1">
                    {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                  </td>
                </tr>
              ))}
              <tr className="font-bold bg-gray-300 text-center text-gray-900">
                <td colSpan={3} className="border border-gray-400 px-2 py-1 text-center">TOTAL PENUMPANG</td>
                <td className="border border-gray-400 px-2 py-1 text-center">{(dataJamTerpilih.total_dewasa || 0) + (dataJamTerpilih.total_balita || 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        )}

        <div className="hidden print-rekap-boarding mt-8">
          <h1 className="text-xl font-bold text-center mb-6">LAPORAN REKAP SCAN BOARDING</h1>
          <div className="mb-4 text-sm grid grid-cols-[100px_10px_1fr] gap-y-1 print-info">
            <span>Per Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
            <span>Daerah</span><span>:</span><span>{singkatLokasi(lokasiTampil) || '-'}</span>
          </div>
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-gray-200 text-center text-gray-900">
                <th className="border border-gray-400 px-2 py-1">JAM</th>
                <th className="border border-gray-400 px-2 py-1">JUMLAH PENUMPANG</th>
                <th className="border border-gray-400 px-2 py-1">SUDAH BOARDING</th>
              </tr>
            </thead>
            <tbody>
              {laporan.map((l) => {
                const boardingCount = l.rincian.filter(p => p.status_boarding === 'sudah').length
                return (
                  <tr key={l.jam} className="text-center text-gray-900">
                    <td className="border border-gray-400 px-2 py-1">{l.jam}</td>
                    <td className="border border-gray-400 px-2 py-1">{l.total_dewasa + l.total_anak + l.total_balita}</td>
                    <td className="border border-gray-400 px-2 py-1">{boardingCount}</td>
                  </tr>
                )
              })}
              <tr className="font-bold bg-gray-300 text-center text-gray-900">
                <td className="border border-gray-400 px-2 py-1 text-center">TOTAL</td>
                <td className="border border-gray-400 px-2 py-1 text-center">{totalDewasa + totalAnak + totalBalita}</td>
                <td className="border border-gray-400 px-2 py-1 text-center">{totalBoarding}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {expandedKunci && rincianAktif && (
          <div className="hidden print-rincian-boarding mt-8">
            <h1 className="text-xl font-bold text-center mb-6">LAPORAN RINCIAN SCAN BOARDING JAM {rincianAktif.jam} - {rincianAktif.nama_kapal}</h1>
            <div className="mb-4 text-sm grid grid-cols-[100px_10px_1fr] gap-y-1 print-info">
              <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
              <span>Daerah</span><span>:</span><span>{singkatLokasi(lokasiTampil) || '-'}</span>
              <span>Kapal</span><span>:</span><span>{rincianAktif.nama_kapal}</span>
              <span>Rute</span><span>:</span><span>{rincianAktif.rute}</span>
            </div>
            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-2 py-1 w-8">NO</th>
                  <th className="border border-gray-400 px-2 py-1 text-center">NAMA / KURSI</th>
                  <th className="border border-gray-400 px-2 py-1">KAPAL</th>
                  <th className="border border-gray-400 px-2 py-1">KODE</th>
                  <th className="border border-gray-400 px-2 py-1">WAKTU SCAN</th>
                </tr>
              </thead>
              <tbody>
                {rincianAktif.rincian.filter(p => p.status_boarding === 'sudah')
                  .sort((a, b) => new Date(a.waktu_boarding!).getTime() - new Date(b.waktu_boarding!).getTime())
                  .map((p, idx) => (
                  <tr key={p.id} className="text-center text-gray-900">
                    <td className="border border-gray-400 px-2 py-1">{idx + 1}</td>
                    <td className="border border-gray-400 px-2 py-1 font-bold text-center">
                      {p.nama} / {p.kursi}
                      {p.is_balita && <span className="text-xs text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                    </td>
                    <td className="border border-gray-400 px-2 py-1">{p.nama_kapal}</td>
                    <td className="border border-gray-400 px-2 py-1 text-xs">{potongKode(p.kode_tiket)}</td>
                    <td className="border border-gray-400 px-2 py-1">
                      {p.waktu_boarding ? new Date(p.waktu_boarding).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'}
                    </td>
                  </tr>
                ))}
                <tr className="font-bold bg-gray-300 text-center text-gray-900">
                  <td colSpan={4} className="border border-gray-400 px-2 py-1 text-center">TOTAL BOARDING</td>
                  <td className="border border-gray-400 px-2 py-1 text-center">
                    {rincianAktif.rincian.filter(p => p.status_boarding === 'sudah').length}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

      </div>
    </div>
  )
}

export default function LaporanPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanContent />
    </Suspense>
  )
}