'use client'

import { useEffect, useRef, useState, Suspense, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase, getProfile, logoutOperator } from '@/lib/supabase'
import { beroperasiPada } from '@/lib/hari'
import { kotaTerdekat, RADIUS_DETEKSI_KM } from '@/lib/geo'
import { singkatLokasi, singkatRute } from '@/lib/lokasi'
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
import { useApakahSuperadmin } from '@/lib/useSuperadmin'
import MemuatPenuh from '@/components/MemuatPenuh'
import TandaTanganPad from '@/components/TandaTanganPad'
import AkunPetugasSyahbandar from '@/components/AkunPetugasSyahbandar'
import ApprovalManifest, { type ArsipManifest, type FilterArsipManifest } from '@/components/ApprovalManifest'
import { namaFileManifest, buatPetaSingkatanKota, type PetaSingkatanKota } from '@/lib/namaFileManifest'
import { buatBlobPdfManifest } from '@/lib/pdfManifest'
import { unduhBlob } from '@/lib/pdfTiket'
import { ALASAN_REVISI_MAKS, formatWaktuTtd, rapikanAlasanRevisi } from '@/lib/waktuTtd'

// Satu baris manifest = satu keberangkatan (jam + kapal + rute).
// Dulu hanya jam yang jadi kunci, sehingga dua kapal pada jam yang sama
// tergabung jadi satu dan manifest kapal kedua tidak pernah muncul.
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
  /** Rute (nama kota) untuk singkatan nama berkas PDF arsip, mis. trk-bny. */
  rute_asal: string
  rute_tujuan: string
  /** Pemilik kapal (operator) — dipakai filter arsip Approval Manifest. */
  operator_id: string | null
  /**
   * id baris `jadwal` (null untuk jam dari template yang belum punya jadwal).
   * Tanda tangan digital disimpan per jadwal + tanggal, jadi baris template
   * belum bisa ditandatangani.
   */
  jadwal_id: string | null
}

/** Tanda tangan digital petugas untuk satu manifest (jadwal + tanggal). */
type TtdManifest = {
  gambar: string
  nama: string | null
  jabatan: string | null
  diperbarui: string | null
}

type DaerahManifest = {
  asal: string
  tujuan: string[]
}

/**
 * Ambil arsip PDF TERAKHIR untuk satu (jadwal_id, tanggal).
 * Satu manifest bisa punya beberapa baris arsip: revisi_ke 0 = cetak pertama,
 * 1 = Rev-1, 2 = Rev-2, ... (lihat supabase/manifest-approval-revisi.sql).
 * Kalau kolom revisi_ke belum ada (migrasi belum dijalankan), query diulang
 * tanpa pengurutan revisi supaya halaman tetap jalan seperti dulu.
 */
async function muatArsipTerakhir(
  jadwalId: string,
  tanggal: string
): Promise<{ data: ArsipManifest | null; error: string }> {
  const { data, error } = await supabase
    .from('manifest_approval')
    .select('*')
    .eq('jadwal_id', jadwalId)
    .eq('tanggal', tanggal)
    .order('revisi_ke', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!error) return { data: (data as ArsipManifest | null) || null, error: '' }
  if (/revisi_ke/i.test(error.message || '')) {
    const ulang = await supabase
      .from('manifest_approval')
      .select('*')
      .eq('jadwal_id', jadwalId)
      .eq('tanggal', tanggal)
      .maybeSingle()
    return { data: (ulang.data as ArsipManifest | null) || null, error: ulang.error?.message || '' }
  }
  return { data: null, error: error.message || '' }
}

// Manifest dibaca lewat RPC `publik_manifest_jadwal` (SECURITY DEFINER).
// security-tahap3-publik.sql mencabut hak SELECT tabel pesanan dari anon,
// sehingga query langsung selalu gagal "permission denied for table pesanan"
// dan manifest tampil kosong. RPC ini hanya mengembalikan kolom manifest.
// Sejak portal ini wajib login, RPC dipanggil dengan sesi staf (authenticated),
// dan hak `anon` dicabut lewat supabase/manifest-privat.sql.
function SyahbandarContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lokasiParam = searchParams.get('lokasi') || ''
  const tujuan = searchParams.get('tujuan') || ''
  const operatorId = searchParams.get('operator') || ''

  // DAERAH TUGAS AKUN ------------------------------------------------------
  // Sejak akun Syahbandar dibuat per daerah (Superadmin → Akun Syahbandar),
  // halaman ini TERKUNCI ke profiles.lokasi milik akun yang login. Parameter
  // ?lokasi=... pada URL tidak bisa dipakai membelokkan ke daerah lain.
  // Akun lama yang daerahnya belum diisi tetap bebas memilih seperti dulu,
  // supaya tidak ada manifest yang tiba-tiba kosong saat transisi.
  const [daerahTugas, setDaerahTugas] = useState('')
  const [statusDaerah, setStatusDaerah] = useState<'memuat' | 'terkunci' | 'bebas'>('memuat')
  const lokasi = daerahTugas || lokasiParam

  // Layar akun terkunci (Pimpinan / Petugas Syahbandar):
  //   beranda -> pilih kartu "Manifest {daerah}", "Approval Manifest", atau
  //              "Akun Petugas"
  //   manifest -> tampilan manifest seperti sebelumnya
  //   petugas  -> panel kelola akun petugas (khusus Pimpinan)
  //   arsip    -> Approval Manifest (arsip PDF bertanda tangan)
  const [tampilan, setTampilan] = useState<'beranda' | 'manifest' | 'petugas' | 'arsip'>('manifest')
  // Pimpinan = akun syahbandar dibuat Superadmin (profiles.dibuat_oleh NULL).
  // Petugas = akun syahbandar buatan pimpinan (dibuat_oleh terisi).
  const [adalahPimpinan, setAdalahPimpinan] = useState(false)

  const [loading, setLoading] = useState(true)
  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])
  const [daftarDaerah, setDaftarDaerah] = useState<DaerahManifest[]>([])
  const [memuatDaerah, setMemuatDaerah] = useState(true)
  const [errorManifest, setErrorManifest] = useState('')
  const [statusLokasi, setStatusLokasi] = useState<'mendeteksi' | 'terdeteksi' | 'manual'>('mendeteksi')
  // Tombol "Lihat NIK Asli" hanya untuk Superadmin (server tetap memeriksa ulang).
  const bolehLihatNik = useApakahSuperadmin()
  const sudahDeteksi = useRef(false)
  const [tanggal, setTanggal] = useState(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    return new Date(today.getTime() - offset).toISOString().split('T')[0]
  })
  const [expandedKunci, setExpandedKunci] = useState<string | null>(null)
  // Auto-refresh: manifest ditarik ulang tiap 20 detik tanpa kedip "MemuatPenuh"
  // supaya jam boarding hasil scan petugas langsung kelihatan di layar ini.
  const [versiMuat, setVersiMuat] = useState(0)
  const diamRef = useRef(false)

  // Identitas petugas dari profil login (dipakai sebagai nama penanda tangan).
  // Daerah tugas tetap diambil dari profiles.lokasi — bukan parameter URL.
  const [profilAktif, setProfilAktif] = useState<{ id: string; nama: string; unit: string | null } | null>(null)

  // Tanda tangan digital manifest yang sedang dibuka.
  const [ttd, setTtd] = useState<TtdManifest | null>(null)
  const [statusTtd, setStatusTtd] = useState<'memuat' | 'siap' | 'belum-tabel'>('memuat')
  const [errorTtd, setErrorTtd] = useState('')
  const [bukaPadTtd, setBukaPadTtd] = useState(false)
  const [sedangSimpanTtd, setSedangSimpanTtd] = useState(false)
  /** Kunci manifest yang tanda tangannya sudah dimuat (cegah kedip saat auto-refresh). */
  const kunciTtdRef = useRef('')

  // ARSIP PDF (Approval Manifest): sekali tersimpan, tanda tangan terkunci.
  const [arsip, setArsip] = useState<ArsipManifest | null>(null)
  const kunciArsipRef = useRef('')
  const [sedangSimpanPdf, setSedangSimpanPdf] = useState(false)
  const [errorSimpanPdf, setErrorSimpanPdf] = useState('')
  // REVISI MANIFEST (cetak ulang): alasan revisi + tanda tangan ulang. Lihat
  // supabase/manifest-revisi-alasan.sql.
  const [bukaRevisiPad, setBukaRevisiPad] = useState(false)
  const [alasanRevisi, setAlasanRevisi] = useState('')
  const [errorRevisi, setErrorRevisi] = useState('')
  const [revisiKeTarget, setRevisiKeTarget] = useState(0)
  // Peta singkatan kota (master_kota) untuk nama berkas otomatis, mis. trk-bny.
  const [petaSingkatan, setPetaSingkatan] = useState<PetaSingkatanKota>({})

  // Portal Syahbandar WAJIB login (diperiksa GerbangSesi di bawah). Selain itu,
  // daerah tugas dibaca dari PROFIL lewat sesi Supabase Auth — bukan dari
  // localStorage `petugas_session` yang bisa diubah pengguna di browser.
  useEffect(() => {
    let batal = false

    getProfile({ utamakanAuth: true })
      .then((profil) => {
        if (batal) return
        if (profil?.id) {
          setProfilAktif({
            id: String(profil.id),
            nama: String(profil.nama || 'Petugas Syahbandar'),
            unit: profil.unit || null
          })
        }
        const pos = String(profil?.lokasi || '').trim()
        // Hanya akun syahbandar yang punya daerah tugas. Akun lain (mis.
        // Superadmin membuka halaman ini) tetap bebas memilih semua daerah.
        if (profil?.role === 'syahbandar' && pos) {
          setDaerahTugas(pos)
          setStatusDaerah('terkunci')
          setAdalahPimpinan(!profil.dibuat_oleh)
          setTampilan('beranda')
        } else {
          setStatusDaerah('bebas')
        }
      })
      .catch(() => {
        // Kalau profil gagal dibaca, jangan kunci halaman: biarkan petugas
        // memilih manual daripada layar kosong tanpa penjelasan.
        if (!batal) setStatusDaerah('bebas')
      })

    return () => {
      batal = true
    }
  }, [])

  // Kartu daerah dibuat OTOMATIS dari semua rute yang ada di sistem (master_rute)
  useEffect(() => {
    async function muatDaerah() {
      const kumpulan: { rute_asal: string; rute_tujuan: string }[] = []

      let qRute = supabase.from('master_rute').select('rute_asal, rute_tujuan')
      if (operatorId) qRute = qRute.eq('operator_id', operatorId)
      const { data: dataRute } = await qRute
      ;(dataRute || []).forEach((r: any) => {
        if (r.rute_asal && r.rute_tujuan) kumpulan.push({ rute_asal: r.rute_asal, rute_tujuan: r.rute_tujuan })
      })

      // Rute dari Manajemen Jadwal (template) — sumber utama untuk penyewa baru,
      // karena form jadwal tidak lagi mengisi master_rute.
      let qTemplate = supabase.from('template_jadwal').select('rute_asal, rute_tujuan')
      if (operatorId) qTemplate = qTemplate.eq('operator_id', operatorId)
      const { data: dataTemplate } = await qTemplate
      ;(dataTemplate || []).forEach((t: any) => {
        if (t.rute_asal && t.rute_tujuan) kumpulan.push({ rute_asal: t.rute_asal, rute_tujuan: t.rute_tujuan })
      })

      // Cadangan: kalau semua sumber di atas kosong, pakai rute yang sudah pernah dipakai di jadwal
      if (kumpulan.length === 0) {
        let qJadwal = supabase.from('jadwal').select('rute_asal, rute_tujuan').limit(1000)
        if (operatorId) qJadwal = qJadwal.eq('operator_id', operatorId)
        const { data: dataJadwal } = await qJadwal
        ;(dataJadwal || []).forEach((j: any) => {
          if (j.rute_asal && j.rute_tujuan) kumpulan.push({ rute_asal: j.rute_asal, rute_tujuan: j.rute_tujuan })
        })
      }

      const grupMap = new Map<string, Set<string>>()
      kumpulan.forEach(r => {
        if (!grupMap.has(r.rute_asal)) grupMap.set(r.rute_asal, new Set())
        grupMap.get(r.rute_asal)!.add(r.rute_tujuan)
      })

      const hasil: DaerahManifest[] = Array.from(grupMap.entries()).map(([asal, tujuanSet]) => ({
        asal,
        tujuan: Array.from(tujuanSet).sort((a, b) => a.localeCompare(b))
      }))

      const posisi = (nama: string) => (nama === 'Tarakan' ? 0 : nama === 'Tanjung Selor' ? 1 : 2)
      hasil.sort((a, b) => {
        const selisih = posisi(a.asal) - posisi(b.asal)
        return selisih !== 0 ? selisih : a.asal.localeCompare(b.asal)
      })

      setDaftarDaerah(hasil)
      setMemuatDaerah(false)
    }
    muatDaerah()
  }, [operatorId])

  // Deteksi lokasi Syahbandar dari GPS, lalu pilih daerah terdekat otomatis.
  // Hanya berjalan sekali dan tidak menimpa pilihan manual (?lokasi=...).
  useEffect(() => {
    if (lokasi || statusDaerah !== 'bebas' || sudahDeteksi.current || daftarDaerah.length === 0) return
    sudahDeteksi.current = true
    terapkanLokasiTerdekat()
    // terapkanLokasiTerdekat sengaja tidak masuk daftar dependensi: efek ini
    // hanya boleh jalan sekali, dijaga oleh ref sudahDeteksi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lokasi, statusDaerah, daftarDaerah])

  function terapkanLokasiTerdekat() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatusLokasi('manual')
      return
    }
    setStatusLokasi('mendeteksi')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const daftarNama = daftarDaerah.map((d) => d.asal)
        const kota = kotaTerdekat(pos.coords.latitude, pos.coords.longitude, daftarNama)
        if (!kota || kota.jarak > RADIUS_DETEKSI_KM) {
          setStatusLokasi('manual')
          return
        }
        setStatusLokasi('terdeteksi')
        pilihLokasi(kota.nama)
      },
      () => setStatusLokasi('manual'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    )
  }

  function pilihLokasi(asal: string) {
    const param = new URLSearchParams()
    if (asal) param.set('lokasi', asal)
    if (tujuan) param.set('tujuan', tujuan)
    if (operatorId) param.set('operator', operatorId)
    setExpandedKunci(null)
    router.push(`/syahbandar${param.toString() ? `?${param.toString()}` : ''}`)
  }

  useEffect(() => {
    async function fetchData() {
      // Belum pilih daerah → tampilkan kartu portal dulu, jangan tarik manifest
      if (!lokasi) {
        setLaporan([])
        setLoading(false)
        return
      }

      // Auto-refresh berjalan diam-diam: jangan tampilkan MemuatPenuh penuh layar.
      const diam = diamRef.current
      diamRef.current = false
      if (!diam) setLoading(true)

      let queryTemplate = supabase
        .from('template_jadwal')
        .select('*')
        .eq('rute_asal', lokasi)
      let queryJadwal = supabase
        .from('jadwal')
        .select('*')
        .eq('tanggal', tanggal)
        .eq('rute_asal', lokasi)

      if (tujuan) {
        queryTemplate = queryTemplate.eq('rute_tujuan', tujuan)
        queryJadwal = queryJadwal.eq('rute_tujuan', tujuan)
      }

      if (operatorId) {
        queryTemplate = queryTemplate.eq('operator_id', operatorId)
        queryJadwal = queryJadwal.eq('operator_id', operatorId)
      }

      const { data: templateData, error: errTemplate } = await queryTemplate
      const { data: jadwalData, error: errJadwal } = await queryJadwal

      const daftarJadwal: any[] = jadwalData || []
      const idJadwal: string[] = daftarJadwal.map((j) => j.id).filter(Boolean)

      // Pesanan diambil lewat RPC, bukan filter relasi bersarang: filter
      // `jadwal.tanggal` pada PostgREST tidak benar-benar menyaring baris induk
      // dan hasilnya dibatasi 1000 baris, sehingga manifest sering kosong.
      let pesananData: any[] = []
      let errPesanan: { message: string } | null = null
      if (idJadwal.length > 0) {
        const hasilRpc = await ambilManifestJadwal(idJadwal)
        if (hasilRpc.error) {
          // Cadangan: RPC belum dibuat (SQL belum dijalankan). Query langsung
          // hanya berhasil untuk akun yang lolos RLS pesanan (mis. Superadmin);
          // akun syahbandar harus lewat RPC.
          const hasilPesanan = await supabase
            .from('pesanan')
            .select('id, nama_penumpang, kode_tiket, nomor_hp, status_boarding, waktu_boarding, is_balita, induk_id, grup_transaksi_id, jadwal_id, kursi:kursi_id (nomor_kursi)')
            .eq('status', 'paid')
            .in('jadwal_id', idJadwal)
          pesananData = hasilPesanan.data || []
          errPesanan = hasilPesanan.error || hasilRpc.error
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

      // Nama operator untuk kepala manifest (profil pemilik jadwal/template).
      const operatorMap = await petaNamaOperator([
        ...daftarJadwal.map((j) => j.operator_id),
        ...(templateData || []).map((t: any) => t.operator_id),
      ])

      // Singkatan kota untuk nama berkas arsip (Tarakan -> TRK, Bunyu -> BNY).
      const { data: dataKota } = await supabase.from('master_kota').select('nama_kota, singkatan')
      setPetaSingkatan(
        buatPetaSingkatanKota(dataKota as { nama_kota?: string | null; singkatan?: string | null }[] | null)
      )

      const pesananPerJadwal = new Map<string, any[]>()
      pesananData.forEach((p) => {
        if (!p.jadwal_id) return
        if (!pesananPerJadwal.has(p.jadwal_id)) pesananPerJadwal.set(p.jadwal_id, [])
        pesananPerJadwal.get(p.jadwal_id)!.push(p)
      })

      // Satu baris manifest per jadwal (jam + kapal + rute). Dua kapal pada jam
      // yang sama kini tampil terpisah, bukan tergabung jadi satu.
      const hasil: LaporanPerJam[] = daftarJadwal.map((j) => {
        const dataKapal = kapalMap.get(j.kapal_id)
        const rincian = keDaftarManifest(pesananPerJadwal.get(j.id) || [])
        return {
          kunci: `jadwal-${j.id}`,
          jadwal_id: j.id || null,
          jam: String(j.jam_berangkat).substring(0, 5),
          total_terjual: rincian.length,
          rincian,
          nama_kapal: dataKapal?.nama || '-',
          nomor_voy: j.nomor_voy || dataKapal?.nomor_voy || '-',
          operator: operatorMap.get(String(j.operator_id || '')) || '-',
          nama_kapten: dataKapal?.nama_kapten || '-',
          nama_abk: dataKapal?.nama_abk || [],
          pelabuhan_asal: j.pelabuhan_asal || j.rute_asal || lokasi,
          pelabuhan_tujuan: j.pelabuhan_tujuan || j.rute_tujuan || tujuan || '-',
          rute_asal: j.rute_asal || j.pelabuhan_asal || lokasi,
          rute_tujuan: j.rute_tujuan || j.pelabuhan_tujuan || tujuan || '-',
          operator_id: j.operator_id || dataKapal?.operator_id || null,
        }
      })

      // Jam dari template yang belum punya baris jadwal tetap ditampilkan
      // sebagai jadwal kosong (mis. jadwal hari itu belum digenerate).
      const jadwalSudahAda = new Set(hasil.map((h) => `${h.jam}|${h.pelabuhan_tujuan}`))
      ;(templateData || []).forEach((t: any) => {
        if (!beroperasiPada(tanggal, t.hari_operasi)) return
        const jam = String(t.jam_berangkat).substring(0, 5)
        const pelabuhanTujuan = t.pelabuhan_tujuan || t.rute_tujuan || tujuan || '-'
        if (jadwalSudahAda.has(`${jam}|${pelabuhanTujuan}`)) return
        jadwalSudahAda.add(`${jam}|${pelabuhanTujuan}`)
        const dataKapal = kapalMap.get(t.kapal_id)
        hasil.push({
          kunci: `template-${jam}-${t.rute_tujuan || '-'}`,
          jadwal_id: null,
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
          rute_asal: t.rute_asal || t.pelabuhan_asal || lokasi,
          rute_tujuan: t.rute_tujuan || t.pelabuhan_tujuan || tujuan || '-',
          operator_id: t.operator_id || dataKapal?.operator_id || null,
        })
      })

      hasil.sort((a, b) => a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal))

      const galat = errJadwal?.message || errPesanan?.message || errTemplate?.message
      if (galat) {
        setErrorManifest(`Gagal memuat manifest: ${galat}`)
      }

      setLaporan(hasil)
      setLoading(false)
    }
    fetchData()
  }, [tanggal, lokasi, tujuan, operatorId, versiMuat])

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

  // Muat tanda tangan digital untuk manifest yang sedang dibuka. Disimpan per
  // (jadwal_id, tanggal) di tabel `manifest_ttd` — lihat supabase/ttd-manifest.sql.
  useEffect(() => {
    const aktif = expandedKunci ? laporan.find((l) => l.kunci === expandedKunci) : null
    const jadwalId = aktif?.jadwal_id || ''
    const kunciBaru = `${jadwalId}|${tanggal}`
    // Auto-refresh manifest tiap 20 detik tidak boleh menghapus tanda tangan
    // yang sedang ditampilkan (kedip) dan tidak perlu menonaktifkan tombol
    // hanya karena data manifest ditarik ulang. Status "memuat" dipakai saat
    // manifest benar-benar berganti (jadwal/tanggal lain dibuka).
    const gantiManifest = kunciTtdRef.current !== kunciBaru
    if (gantiManifest) {
      kunciTtdRef.current = kunciBaru
      setTtd(null)
      setErrorTtd('')
      setStatusTtd('memuat')
    }

    if (!jadwalId) {
      setStatusTtd('siap')
      return
    }

    let batal = false

    supabase
      .from('manifest_ttd')
      .select('gambar, nama_petugas, jabatan, diperbarui')
      .eq('jadwal_id', jadwalId)
      .eq('tanggal', tanggal)
      .maybeSingle()
      .then(({ data, error }) => {
        if (batal) return
        if (error) {
          // Tabel belum dibuat: beri tahu petugas dengan jelas, jangan diam.
          if (/manifest_ttd|does not exist|schema cache|Could not find the table/i.test(error.message || '')) {
            setStatusTtd('belum-tabel')
            setErrorTtd('Tanda tangan digital belum aktif di database ini (jalankan supabase/ttd-manifest.sql di SQL Editor).')
          } else {
            setStatusTtd('siap')
            setErrorTtd('Gagal memuat tanda tangan: ' + error.message)
          }
          return
        }
        setStatusTtd('siap')
        if (data?.gambar) {
          setTtd({
            gambar: String(data.gambar),
            nama: data.nama_petugas ? String(data.nama_petugas) : null,
            jabatan: data.jabatan ? String(data.jabatan) : null,
            diperbarui: data.diperbarui ? String(data.diperbarui) : null
          })
        } else {
          // Tanda tangan dihapus petugas lain: layar ini ikut bersih setelah
          // tarikan otomatis berikutnya.
          setTtd(null)
        }
      })

    return () => {
      batal = true
    }
  }, [expandedKunci, laporan, tanggal])

  // Muat status ARSIP (Approval Manifest) untuk manifest yang sedang dibuka.
  // "Arsip" = cetakan TERAKHIR (revisi_ke tertinggi) untuk (jadwal_id, tanggal).
  // Kalau sudah ada -> manifest SUDAH PERNAH DICETAK: tanda tangan terkunci dan
  // tombol Cetak PDF akan meminta konfirmasi revisi.
  useEffect(() => {
    const aktif = expandedKunci ? laporan.find((l) => l.kunci === expandedKunci) : null
    const jadwalId = aktif?.jadwal_id || ''
    const kunciBaru = `${jadwalId}|${tanggal}`
    if (kunciArsipRef.current !== kunciBaru) {
      kunciArsipRef.current = kunciBaru
      setArsip(null)
      setErrorSimpanPdf('')
    }
    if (!jadwalId) return

    let batal = false
    muatArsipTerakhir(jadwalId, tanggal).then(({ data, error }) => {
      if (batal) return
      if (error) {
        // Tabel belum dibuat: jangan blokir halaman, cukup beri tahu saat
        // petugas menekan Cetak PDF.
        if (!/manifest_approval|does not exist|schema cache|Could not find the table/i.test(error)) {
          setErrorSimpanPdf('Gagal memeriksa arsip: ' + error)
        }
        return
      }
      setArsip(data)
    })

    return () => {
      batal = true
    }
  }, [expandedKunci, laporan, tanggal])

  // Tunggu daerah tugas selesai dibaca: akun terkunci tidak boleh sempat
  // melihat layar "pilih daerah" atau menarik manifest daerah lain.
  if (statusDaerah === 'memuat') return <MemuatPenuh teks="Memeriksa daerah tugas…" />

  // Beranda akun terkunci (Pimpinan & Petugas Syahbandar). Kartu Manifest
  // selalu ada; kartu "Akun Petugas" hanya muncul untuk Pimpinan daerah.
  if (tampilan === 'beranda' && lokasi) {
    return (
      <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden">
        <div className="max-w-md w-full mx-auto p-4 flex-1 flex flex-col">
          <div className="bg-white p-4 rounded-xl shadow-md border border-gray-100 mb-4 flex-shrink-0">
            <div className="flex justify-between items-start">
              <div>
                <h1 className="text-lg md:text-xl font-bold text-gray-900 leading-tight">Portal Syahbandar</h1>
                <p className="text-sm text-gray-600 mt-1 font-medium">
                  {singkatLokasi(lokasi)} - {profilAktif?.nama || 'Petugas Syahbandar'}
                </p>
              </div>
              <button
                onClick={() => logoutOperator()}
                title="Keluar dan kembali ke halaman login"
                className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1"
              >
                &larr; Keluar
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col gap-3 justify-center pb-4">
            <button
              onClick={() => setTampilan('manifest')}
              className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
            >
              <div className="text-3xl bg-orange-50 w-14 h-14 flex items-center justify-center rounded-lg">📋</div>
              <div>
                <h2 className="text-base font-bold text-gray-900">Laporan Manifest {singkatLokasi(lokasi)}</h2>

              </div>
            </button>

            <button
              onClick={() => setTampilan('arsip')}
              className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
            >
              <div className="text-3xl bg-emerald-50 w-14 h-14 flex items-center justify-center rounded-lg">🗂️</div>
              <div>
                <h2 className="text-base font-bold text-gray-900">Approval Manifest</h2>

              </div>
            </button>

            {adalahPimpinan && (
              <button
                onClick={() => setTampilan('petugas')}
                className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
              >
                <div className="text-3xl bg-blue-50 w-14 h-14 flex items-center justify-center rounded-lg">👤</div>
                <div>
                  <h2 className="text-base font-bold text-gray-900">Akun Petugas</h2>

                </div>
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  // Panel kelola akun petugas — khusus Pimpinan daerah.
  if (tampilan === 'petugas' && lokasi && adalahPimpinan) {
    return (
      <AkunPetugasSyahbandar
        lokasi={lokasi}
        unitDefault={profilAktif?.unit || `KSOP ${lokasi}`}
        namaPimpinan={profilAktif?.nama || 'Pimpinan Syahbandar'}
        onKembali={() => setTampilan('beranda')}
      />
    )
  }

  // Approval Manifest: arsip PDF bertanda tangan. Petugas melihat arsip
  // miliknya sendiri; Pimpinan daerah melihat arsip SEMUA petugas daerahnya.
  if (tampilan === 'arsip' && lokasi) {
    const filterArsip: FilterArsipManifest = adalahPimpinan
      ? { jenis: 'daerah', daerah: lokasi }
      : { jenis: 'profil', profilId: profilAktif?.id || '' }
    return (
      <ApprovalManifest
        filter={filterArsip}
        subjudul={
          adalahPimpinan
            ? `Arsip manifest semua petugas ${singkatLokasi(lokasi)}`
            : `Arsip manifest milik ${profilAktif?.nama || 'Petugas Syahbandar'}`
        }
        onKembali={() => setTampilan('beranda')}
      />
    )
  }

  if (loading) return <MemuatPenuh />

  const now = new Date()
  const hariIniStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const jamSekarang = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')

  const laporanBelumClosed = laporan.filter(l => tanggal === hariIniStr && l.jam > jamSekarang)
  const laporanSudahClosed = laporan.filter(l => tanggal !== hariIniStr || l.jam <= jamSekarang)

  // Kunci detail diturunkan dari data terbaru: kalau jadwal yang sedang dibuka
  // hilang (mis. ganti tanggal), panel otomatis kembali ke daftar jadwal.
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
  // Manifest kosong tetap dicetak satu halaman (header + baris keterangan).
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

  // ---- Tanda tangan digital manifest ---------------------------------------
  // Disimpan per (jadwal_id, tanggal) sehingga cetak ulang di perangkat lain
  // tetap membawa tanda tangan yang sama.
  const bolehTandaTangan = Boolean(rincianAktif?.jadwal_id)
  // Tanggal & jam tanda tangan (WITA) — ASLI dari manifest_ttd.diperbarui, yang
  // terisi otomatis saat petugas menekan "Simpan Tanda Tangan". Ikut tercetak
  // di PDF + blok cetak supaya bisa dibandingkan dengan jam keberangkatan.
  const waktuTtd = formatWaktuTtd(ttd?.diperbarui)
  // Jejak revisi terakhir di arsip (alasan + waktu tanda tangan ulang).
  const revisiTerakhir = Number(arsip?.revisi_ke || 0)
  const alasanRevisiArsip = rapikanAlasanRevisi(arsip?.alasan_revisi)
  const waktuTtdUlang = formatWaktuTtd(arsip?.ttd_pada)
  const adaKotakRevisi = revisiTerakhir > 0 || Boolean(alasanRevisiArsip)

  async function simpanTandaTangan(gambar: string) {
    const jadwalId = rincianAktif?.jadwal_id || ''
    if (!jadwalId) {
      setErrorTtd('Jadwal ini belum tersimpan di database (masih template), jadi belum bisa ditandatangani.')
      return
    }

    setSedangSimpanTtd(true)
    setErrorTtd('')
    const namaPetugas = profilAktif?.nama || 'Petugas Syahbandar'
    const jabatan = profilAktif?.unit || 'Petugas Syahbandar / KSOP'
    // Satu waktu dipakai untuk DB, state, dan PDF: tanggal & jam tanda tangan
    // tercatat OTOMATIS begitu petugas menekan "Simpan Tanda Tangan".
    const waktuSimpan = new Date().toISOString()
    const { error } = await supabase
      .from('manifest_ttd')
      .upsert(
        {
          jadwal_id: jadwalId,
          tanggal,
          daerah: lokasi || null,
          nama_petugas: namaPetugas,
          jabatan,
          gambar,
          profil_id: profilAktif?.id || null,
          diperbarui: waktuSimpan
        },
        { onConflict: 'jadwal_id,tanggal' }
      )
    setSedangSimpanTtd(false)

    if (error) {
      setErrorTtd('Gagal menyimpan tanda tangan: ' + error.message)
      return
    }

    setTtd({ gambar, nama: namaPetugas, jabatan, diperbarui: waktuSimpan })
    setBukaPadTtd(false)
  }

  async function hapusTandaTangan() {
    const jadwalId = rincianAktif?.jadwal_id || ''
    if (!jadwalId) return
    if (!window.confirm('Hapus tanda tangan digital manifest ini?')) return

    const { error } = await supabase
      .from('manifest_ttd')
      .delete()
      .eq('jadwal_id', jadwalId)
      .eq('tanggal', tanggal)

    if (error) {
      setErrorTtd('Gagal menghapus tanda tangan: ' + error.message)
      return
    }
    setTtd(null)
  }

  // CETAK PDF MANIFEST — satu-satunya jalur cetak (tombol "Simpan PDF" dihapus,
  // permintaan pemilik 28 Des 2026).
  //   - Nama berkas dibuat OTOMATIS oleh namaFileManifest(), mis.
  //     minsenexpress14.00-25122026trk-bny.pdf
  //   - PDF langsung diarsipkan (Storage + tabel manifest_approval) lalu
  //     diunduh ke perangkat petugas.
  //   - TANGGAL & JAM TANDA TANGAN selalu ikut tercetak di manifest (permintaan
  //     pemilik 29 Des 2026) — sumbernya manifest_ttd.diperbarui.
  //   - SUDAH PERNAH DICETAK (arsip ada) -> WAJIB REVISI: petugas menulis
  //     ALASAN REVISI + TANDA TANGAN ULANG; berkas baru Rev-1 / Rev-2 / ...
  //     (baris arsip baru, revisi_ke = revisi terakhir + 1) dengan kotak alasan
  //     revisi di ATAS tanda tangan.
  async function terbitkanPdfManifest(opsi: {
    revisiKe: number
    alasanRevisi?: string
    ttdPakai: { gambar: string; nama: string | null; jabatan: string | null; waktu: string }
  }): Promise<{ ok: boolean; pesan: string }> {
    if (!rincianAktif || !kepalaAktif) return { ok: false, pesan: '' }
    const jadwalId = rincianAktif.jadwal_id || ''
    if (!jadwalId) {
      // Masih template (belum ada baris jadwal): tidak bisa diarsipkan, jadi
      // dicetak lewat dialog cetak browser seperti sebelumnya.
      handlePrint()
      return { ok: true, pesan: '' }
    }

    const { revisiKe, ttdPakai } = opsi
    const alasan = rapikanAlasanRevisi(opsi.alasanRevisi)

    setSedangSimpanPdf(true)
    setErrorSimpanPdf('')
    try {
      const namaDasar = namaFileManifest({
        namaKapal: rincianAktif.nama_kapal,
        jam: rincianAktif.jam,
        tanggal,
        asal: rincianAktif.rute_asal || rincianAktif.pelabuhan_asal || lokasi,
        tujuan: rincianAktif.rute_tujuan || rincianAktif.pelabuhan_tujuan || tujuan,
        petaSingkatan,
      })
      // Cetak ulang -> sufiks Rev-1, Rev-2, ... pada nama berkas.
      const namaFile = revisiKe > 0 ? `${namaDasar}-Rev-${revisiKe}` : namaDasar

      const blob = await buatBlobPdfManifest({
        kepala: kepalaAktif,
        baris: dataUrut,
        total: rincianAktif.total_terjual,
        totalDewasa,
        totalDewasaP: rekapAktif?.dewasaP ?? 0,
        totalDewasaL: rekapAktif?.dewasaL ?? 0,
        totalAnak,
        totalBalita,
        tampilkanNik: true,
        ttd: {
          gambar: ttdPakai.gambar,
          nama: ttdPakai.nama,
          jabatan: ttdPakai.jabatan,
          waktu: ttdPakai.waktu,
        },
        // Kotak alasan revisi di ATAS tanda tangan (hanya saat revisi).
        revisi: revisiKe > 0 || alasan ? { ke: revisiKe, alasan } : null,
      })

      let storagePath = `${tanggal}/${namaFile}.pdf`
      let unggah = await supabase.storage
        .from('manifest-pdf')
        .upload(storagePath, blob, { contentType: 'application/pdf', upsert: false })
      if (unggah.error && /already exists|Duplicate/i.test(unggah.error.message || '')) {
        // Nama sama sudah ada (mis. percobaan ulang) -> pakai nama unik.
        storagePath = `${tanggal}/${namaFile}-${Date.now()}.pdf`
        unggah = await supabase.storage
          .from('manifest-pdf')
          .upload(storagePath, blob, { contentType: 'application/pdf', upsert: false })
      }
      if (unggah.error) throw new Error('Gagal mengunggah PDF ke arsip: ' + unggah.error.message)

      const dataArsip = {
        jadwal_id: jadwalId,
        tanggal,
        jam: rincianAktif.jam,
        nama_kapal: rincianAktif.nama_kapal,
        nomor_voy: rincianAktif.nomor_voy,
        pelabuhan_asal: rincianAktif.pelabuhan_asal,
        pelabuhan_tujuan: rincianAktif.pelabuhan_tujuan,
        rute_asal: rincianAktif.rute_asal,
        rute_tujuan: rincianAktif.rute_tujuan,
        daerah: lokasi || rincianAktif.pelabuhan_asal || null,
        operator_id: rincianAktif.operator_id,
        jumlah_penumpang: rincianAktif.total_terjual,
        nama_file: namaFile,
        storage_path: storagePath,
        ukuran: blob.size,
        profil_id: profilAktif?.id || null,
        nama_petugas: ttdPakai.nama || profilAktif?.nama || 'Petugas Syahbandar',
        jabatan: ttdPakai.jabatan || profilAktif?.unit || null,
      }
      // Kolom revisi (revisi_ke / alasan_revisi / ttd_pada) bisa belum ada di
      // database yang migrasinya belum dijalankan -> coba bertahap, jangan gagal total.
      let { error: errArsip } = await supabase
        .from('manifest_approval')
        .insert({
          ...dataArsip,
          revisi_ke: revisiKe,
          alasan_revisi: alasan || null,
          ttd_pada: ttdPakai.waktu || null,
        })
      if (errArsip && /alasan_revisi|ttd_pada/i.test(errArsip.message || '')) {
        const ulang = await supabase
          .from('manifest_approval')
          .insert({ ...dataArsip, revisi_ke: revisiKe })
        errArsip = ulang.error
      }
      if (errArsip && /revisi_ke/i.test(errArsip.message || '')) {
        // Kolom revisi_ke belum ada (migrasi belum dijalankan) -> simpan seperti dulu.
        const ulang = await supabase.from('manifest_approval').insert(dataArsip)
        errArsip = ulang.error
      }
      if (errArsip) {
        if (/duplicate key|manifest_approval_jadwal_tanggal/i.test(errArsip.message || '')) {
          throw new Error('Manifest ini baru saja dicetak petugas lain. Muat ulang halaman lalu coba lagi.')
        }
        throw new Error('Gagal mencatat arsip: ' + errArsip.message)
      }

      const baru = await muatArsipTerakhir(jadwalId, tanggal)
      if (!baru.error && baru.data) setArsip(baru.data)

      unduhBlob(blob, `${namaFile}.pdf`)
      return { ok: true, pesan: '' }
    } catch (e) {
      const pesan = e instanceof Error ? e.message : 'Gagal mencetak PDF manifest.'
      setErrorSimpanPdf(pesan)
      return { ok: false, pesan }
    } finally {
      setSedangSimpanPdf(false)
    }
  }

  async function cetakPdfManifest() {
    if (!rincianAktif || !kepalaAktif) return
    const jadwalId = rincianAktif.jadwal_id || ''
    if (!jadwalId) {
      // Masih template (belum ada baris jadwal): tidak bisa diarsipkan, jadi
      // dicetak lewat dialog cetak browser seperti sebelumnya.
      handlePrint()
      return
    }
    if (!ttd) {
      setErrorSimpanPdf('Tanda tangani manifest dulu — tanpa tanda tangan petugas, manifest TIDAK bisa dicetak.')
      return
    }

    // Periksa arsip: sudah pernah dicetak -> buka alur REVISI (alasan revisi +
    // tanda tangan ulang), belum -> langsung cetak pertama.
    setSedangSimpanPdf(true)
    setErrorSimpanPdf('')
    const terakhir = await muatArsipTerakhir(jadwalId, tanggal)
    setSedangSimpanPdf(false)
    if (terakhir.error) {
      setErrorSimpanPdf('Gagal memeriksa arsip: ' + terakhir.error)
      return
    }
    if (terakhir.data) {
      setRevisiKeTarget(Number(terakhir.data.revisi_ke || 0) + 1)
      setAlasanRevisi('')
      setErrorRevisi('')
      setBukaRevisiPad(true)
      return
    }

    await terbitkanPdfManifest({
      revisiKe: 0,
      ttdPakai: {
        gambar: ttd.gambar,
        nama: ttd.nama,
        jabatan: ttd.jabatan,
        // Tanggal & jam tanda tangan yang tersimpan di manifest_ttd (terisi
        // otomatis saat petugas menandatangani).
        waktu: ttd.diperbarui || new Date().toISOString(),
      },
    })
  }

  // REVISI MANIFEST: petugas WAJIB menulis alasan revisi + TANDA TANGAN ULANG.
  // Waktu tanda tangan ulang dicatat otomatis (ttd_pada) dan tercetak di
  // manifest bersama kotak alasan revisi di atas tanda tangan.
  async function kirimRevisi(dataUrl: string) {
    const alasan = rapikanAlasanRevisi(alasanRevisi)
    if (!alasan) {
      setErrorRevisi('Alasan revisi wajib diisi — tulis alasan merevisi laporan manifest.')
      return
    }
    const waktuTtdUlangBaru = new Date().toISOString()
    setErrorRevisi('')
    const hasil = await terbitkanPdfManifest({
      revisiKe: revisiKeTarget,
      alasanRevisi: alasan,
      ttdPakai: {
        gambar: dataUrl,
        nama: profilAktif?.nama || ttd?.nama || 'Petugas Syahbandar',
        jabatan: profilAktif?.unit || ttd?.jabatan || null,
        waktu: waktuTtdUlangBaru,
      },
    })
    if (hasil.ok) {
      setBukaRevisiPad(false)
      setAlasanRevisi('')
    } else {
      setErrorRevisi(hasil.pesan || 'Gagal menyimpan revisi manifest.')
    }
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          /* Kata "portrait" eksplisit — kalau hanya "A4", Chrome memakai
             orientasi terakhir dari dialog cetak dan manifest bisa tercetak
             landscape. */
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
        {!lokasi ? (
          <>
            <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
              <div className="max-w-md mx-auto flex justify-between items-start">
                <div>
                  <h1 className="text-xl font-bold text-gray-900 leading-tight">Portal Syahbandar</h1>
                </div>
                <button onClick={() => logoutOperator()} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1">
                  &larr; Keluar
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto w-full p-4">
              <div className="max-w-md mx-auto">
                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
                  <label htmlFor="pilih-daerah" className="block text-xs font-bold text-gray-700 mb-1">
                    Pilih Daerah Syahbandar
                  </label>
                  <select
                    id="pilih-daerah"
                    value=""
                    onChange={(e) => pilihLokasi(e.target.value)}
                    disabled={memuatDaerah || daftarDaerah.length === 0}
                    className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
                  >
                    <option value="">
                      {memuatDaerah
                        ? 'Memuat daftar daerah...'
                        : daftarDaerah.length === 0
                        ? 'Belum ada rute terdaftar'
                        : '— Pilih daerah —'}
                    </option>
                    {daftarDaerah.map((d) => (
                      <option key={d.asal} value={d.asal}>
                        {singkatLokasi(d.asal)} ({d.tujuan.length} tujuan)
                      </option>
                    ))}
                  </select>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-gray-500">
                      {statusLokasi === 'mendeteksi'
                        ? 'Mendeteksi lokasi dari GPS...'
                        : statusLokasi === 'terdeteksi'
                        ? 'Daerah dipilih otomatis dari lokasi Anda.'
                        : 'Lokasi terdeteksi tidak tersedia, pilih manual.'}
                    </p>
                    {statusLokasi !== 'mendeteksi' && daftarDaerah.length > 0 && (
                      <button
                        onClick={terapkanLokasiTerdekat}
                        className="text-[11px] text-blue-600 hover:underline whitespace-nowrap"
                      >
                        Deteksi ulang
                      </button>
                    )}
                  </div>
                </div>

                {daftarDaerah.length === 0 && !memuatDaerah && (
                  <div className="bg-white p-4 mt-2 rounded-lg border border-gray-200 text-center shadow-sm">
                    <p className="text-gray-500 text-xs">Belum ada rute terdaftar di sistem.</p>
                  </div>
                )}

                {daftarDaerah.length > 0 && (
                  <div className="mt-4 bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
                    <p className="text-[11px] font-bold text-gray-700 mb-1.5">Rute tersedia</p>
                    <ul className="text-[11px] text-gray-600 space-y-0.5">
                      {daftarDaerah.map((d) => (
                        <li key={`rute-${d.asal}`}>
                          {d.tujuan.map((t) => singkatRute(d.asal, t, ' → ')).join(' • ')}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : !kunciAktif ? (
          <>
            <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
              <div className="max-w-md mx-auto">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h1 className="text-xl font-bold text-gray-900 leading-tight">Manifest {singkatLokasi(lokasi)}{tujuan ? ` → ${singkatLokasi(tujuan)}` : ''}</h1>
                    <p className="text-sm text-gray-600 mt-0.5">{tanggalFormatHeader}</p>
                  </div>
                  <div className="mt-1 flex gap-1.5">
                    {statusDaerah === 'terkunci' ? (
                      // Akun terkunci ke satu daerah: kembali ke beranda akun
                      // (kartu Manifest / Akun Petugas). Tombol Keluar ada di
                      // beranda.
                      <button
                        onClick={() => setTampilan('beranda')}
                        title="Kembali ke beranda"
                        className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200"
                      >
                        &larr; Beranda
                      </button>
                    ) : (
                      <button
                        onClick={() => pilihLokasi('')}
                        className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200"
                      >
                        &larr; Kembali
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="daerah" className="block text-xs font-bold text-gray-700 mb-1">Daerah</label>
                  {statusDaerah === 'terkunci' ? (
                    <p className="w-full rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-900">
                      {singkatLokasi(lokasi)}
                      <span className="ml-2 text-[10px] font-normal text-blue-700">sesuai akun Anda</span>
                    </p>
                  ) : (
                    <select
                      id="daerah"
                      value={lokasi}
                      onChange={(e) => pilihLokasi(e.target.value)}
                      disabled={memuatDaerah}
                      className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                    >
                      <option value="">— Pilih daerah —</option>
                      {daftarDaerah.map((d) => (
                        <option key={d.asal} value={d.asal}>{singkatLokasi(d.asal)}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="mt-3">
                  <label htmlFor="tanggal" className="block text-xs font-bold text-gray-700 mb-1">Pilih Tanggal</label>
                  <input id="tanggal" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm focus:ring-blue-500 focus:border-blue-500" />
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto w-full p-4">
              <div className="max-w-md mx-auto space-y-6">
                {errorManifest && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-[11px] rounded-md px-3 py-2">
                    {errorManifest}
                    {(errorManifest.includes('permission denied') || errorManifest.toLowerCase().includes('could not find the function')) && (
                      <p className="mt-1">
                        Jalankan <code className="font-mono">supabase/manifest-publik.sql</code> lalu{' '}
                        <code className="font-mono">supabase/manifest-privat.sql</code> di Supabase SQL Editor, kemudian muat ulang halaman ini.
                      </p>
                    )}
                  </div>
                )}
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
                  <p className="text-sm text-gray-600 mt-0.5">Jam {rincianAktif?.jam} - {tanggalFormatHeader}</p>
                </div>
                <button onClick={() => setExpandedKunci(null)} className="text-xs bg-red-50 text-red-600 hover:bg-red-100 px-3 py-1.5 rounded border border-red-200 font-bold">
                  Tutup
                </button>
              </div>
            </div>

            <div className="flex-shrink-0 bg-blue-50 p-4 border-b border-blue-200">
              <div className="max-w-md mx-auto text-[11px] grid grid-cols-[110px_10px_1fr] gap-y-1.5 text-gray-700">
                <span>Tanggal</span><span>:</span><span>{tanggalFormatHeader}</span>
                <span>Pelabuhan Asal</span><span>:</span><span>{rincianAktif?.pelabuhan_asal || lokasi || '-'}</span>
                <span>Pelabuhan Tujuan</span><span>:</span><span>{rincianAktif?.pelabuhan_tujuan || tujuan || '-'}</span>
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
                <TabelManifestLayar baris={dataUrut} bolehLihatNik={bolehLihatNik} />

                {/* Tanda tangan digital: dicetak di atas garis "Diperiksa /
                    Diketahui Oleh" halaman terakhir manifest. */}
                <div className="m-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-gray-800">✍️ Tanda Tangan Digital</p>
                      <p className="text-[10px] text-gray-500">
                        Diperiksa / Diketahui Oleh — {profilAktif?.unit || 'Petugas Syahbandar / KSOP'}
                      </p>
                    </div>
                    {ttd && !arsip && (
                      <button
                        type="button"
                        onClick={() => void hapusTandaTangan()}
                        className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-bold text-red-600 hover:bg-red-100"
                      >
                        Hapus
                      </button>
                    )}
                    {arsip && (
                      <span className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800">
                        Terkunci
                      </span>
                    )}
                  </div>

                  {/* KOTAK REVISI — selalu DI ATAS tanda tangan (permintaan pemilik
                      29 Des 2026): alasan revisi + waktu tanda tangan ulang. */}
                  {arsip && adaKotakRevisi && (
                    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">
                      <p className="font-bold">
                        {revisiTerakhir > 0 ? `REVISI KE-${revisiTerakhir} — ALASAN REVISI` : 'ALASAN REVISI'}
                      </p>
                      <p className="mt-0.5 break-words">{alasanRevisiArsip || '—'}</p>
                      {waktuTtdUlang && (
                        <p className="mt-0.5 font-medium">Ditandatangani ulang: {waktuTtdUlang}</p>
                      )}
                    </div>
                  )}

                  {ttd ? (
                    <div className="mt-2">
                      <img src={ttd.gambar} alt="Tanda tangan petugas" className="h-20 w-auto max-w-full rounded border border-gray-100 bg-white" />
                      <p className="mt-1 text-[11px] font-bold text-gray-900">{ttd.nama || profilAktif?.nama || 'Petugas Syahbandar'}</p>
                      <p className="text-[10px] text-gray-500">{ttd.jabatan || profilAktif?.unit || 'Petugas Syahbandar / KSOP'}</p>
                      {waktuTtd && (
                        <p className="text-[10px] font-medium text-gray-500">Ditandatangani: {waktuTtd}</p>
                      )}
                      {arsip ? (
                        <>
                          <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] font-bold text-amber-800">
                            Tersimpan di arsip — tanda tangan terkunci. Untuk mengubah laporan, tekan
                            &quot;Revisi Laporan Manifest&quot;: alasan revisi + tanda tangan ulang wajib.
                          </p>
                          <button
                            type="button"
                            onClick={() => void cetakPdfManifest()}
                            disabled={sedangSimpanPdf}
                            className="mt-2 w-full rounded-lg border border-amber-400 bg-amber-50 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            ✏️ Revisi Laporan Manifest (tanda tangan ulang)
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setBukaPadTtd(true)}
                          className="mt-2 w-full rounded-lg border border-blue-300 bg-blue-50 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                        >
                          Ganti Tanda Tangan
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2">
                      <p className="text-[11px] text-gray-600">
                        Belum ditandatangani. Tanda tangan ini ikut tercetak di manifest PDF.
                      </p>
                      <button
                        type="button"
                        onClick={() => setBukaPadTtd(true)}
                        disabled={!bolehTandaTangan || statusTtd === 'belum-tabel' || statusTtd === 'memuat'}
                        className="mt-2 w-full rounded-lg bg-blue-600 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:bg-gray-400"
                      >
                        {statusTtd === 'memuat' ? 'Memuat tanda tangan…' : 'Tanda Tangani Manifest'}
                      </button>
                      {!bolehTandaTangan && (
                        <p className="mt-1 text-[10px] text-gray-500">
                          Jadwal ini belum punya baris jadwal di database (masih template), jadi belum bisa ditandatangani.
                        </p>
                      )}
                    </div>
                  )}

                  {errorTtd && <p className="mt-2 text-[10px] font-medium text-red-600">{errorTtd}</p>}
                </div>
              </div>
            </div>

            <div className="flex-shrink-0 bg-white border-t border-gray-200 p-3 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-10">
              <div className="max-w-md mx-auto">
                {errorSimpanPdf && (
                  <p className="mb-2 rounded border border-red-200 bg-red-50 px-2 py-1.5 text-[10px] font-medium text-red-700">
                    {errorSimpanPdf}
                  </p>
                )}
                {!errorSimpanPdf && arsip && (
                  <p className="mb-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-[10px] font-bold text-emerald-800 break-all">
                    Sudah dicetak: {arsip.nama_file}.pdf
                    {arsip.revisi_ke ? ` (revisi ke-${arsip.revisi_ke})` : ''}
                  </p>
                )}
                {!errorSimpanPdf && !arsip && !ttd && bolehTandaTangan && (
                  <p className="mb-2 text-center text-[10px] text-amber-700">
                    Tanda tangani manifest dulu supaya bisa dicetak (Cetak PDF).
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void cetakPdfManifest()}
                  disabled={sedangSimpanPdf || (bolehTandaTangan && !ttd)}
                  title={
                    bolehTandaTangan && !ttd
                      ? 'Tanda tangani manifest dulu'
                      : arsip
                      ? 'Manifest ini sudah pernah dicetak — klik untuk revisi (alasan revisi + tanda tangan ulang)'
                      : 'Cetak PDF manifest — nama berkas dibuat otomatis'
                  }
                  className="w-full bg-green-600 text-white py-2.5 rounded-lg text-xs font-bold hover:bg-green-700 shadow-sm transition-colors disabled:bg-gray-400"
                >
                  {sedangSimpanPdf
                    ? 'Menyiapkan PDF…'
                    : arsip
                    ? '📋 Cetak Ulang / Revisi Manifest (PDF)'
                    : '📋 Cetak Manifest (PDF)'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {bukaPadTtd && (
        <TandaTanganPad
          judul={`Tanda Tangan Manifest Jam ${rincianAktif?.jam || ''}`}
          keterangan={
            <p className="mb-2 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1.5 text-[10px] text-blue-800">
              Tanggal &amp; jam tanda tangan dicatat OTOMATIS saat Anda menekan &quot;Simpan Tanda Tangan&quot; dan
              ikut tercetak di manifest PDF.
            </p>
          }
          onSimpan={(dataUrl) => { void simpanTandaTangan(dataUrl) }}
          onBatal={() => setBukaPadTtd(false)}
          sedangSimpan={sedangSimpanTtd}
          pesanError={errorTtd}
        />
      )}

      {bukaRevisiPad && (
        <TandaTanganPad
          judul={`Revisi Laporan Manifest — Rev-${revisiKeTarget} (tanda tangan ulang)`}
          keterangan={
            <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
              <label htmlFor="alasan-revisi" className="mb-1 block text-[11px] font-bold text-amber-900">
                Alasan merevisi laporan manifest (wajib)
              </label>
              <textarea
                id="alasan-revisi"
                value={alasanRevisi}
                onChange={(e) => setAlasanRevisi(e.target.value.slice(0, ALASAN_REVISI_MAKS))}
                rows={3}
                maxLength={ALASAN_REVISI_MAKS}
                placeholder="mis. tambah 2 penumpang yang terlewat di-scan"
                className="w-full rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-xs text-gray-900 focus:border-blue-500 focus:ring-blue-500"
              />
              <p className="mt-1 text-[10px] text-amber-800">
                Alasan ini dicetak di kotak di atas tanda tangan. Tanggal &amp; jam tanda tangan ulang dicatat
                otomatis. {alasanRevisi.length}/{ALASAN_REVISI_MAKS}
              </p>
            </div>
          }
          labelSimpan="Simpan & Cetak Revisi"
          terblokir={!alasanRevisi.trim()}
          onSimpan={(dataUrl) => { void kirimRevisi(dataUrl) }}
          onBatal={() => { setBukaRevisiPad(false); setErrorRevisi('') }}
          sedangSimpan={sedangSimpanPdf}
          pesanError={errorRevisi}
        />
      )}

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
                ttd={
                  ttd
                    ? { gambar: ttd.gambar, nama: ttd.nama, jabatan: ttd.jabatan, waktu: ttd.diperbarui }
                    : null
                }
                revisi={
                  revisiTerakhir > 0 || alasanRevisiArsip
                    ? { ke: revisiTerakhir, alasan: alasanRevisiArsip }
                    : null
                }
              />
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// Gerbang login /syahbandar.
// Dulu portal ini terbuka untuk siapa saja yang tahu URL-nya, sehingga nama,
// kursi, dan status boarding penumpang bisa dibaca tanpa akun. Sekarang isi
// manifest hanya dirender setelah ada sesi Supabase Auth (hasil /login).
function GerbangSesi({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [siap, setSiap] = useState(false)

  useEffect(() => {
    let batal = false

    supabase.auth.getSession().then(({ data }) => {
      if (batal) return
      if (data.session) {
        setSiap(true)
        return
      }
      // Tanpa sesi: kembali ke halaman login dengan pesan yang jelas.
      router.replace('/login?pesan=session_expired')
    })

    return () => {
      batal = true
    }
  }, [router])

  if (!siap) {
    return <p className="p-6 text-center text-gray-600">Memeriksa sesi...</p>
  }

  return <>{children}</>
}

export default function SyahbandarPage() {
  return (
    <GerbangSesi>
      <Suspense fallback={<MemuatPenuh />}>
        <SyahbandarContent />
      </Suspense>
    </GerbangSesi>
  )
}