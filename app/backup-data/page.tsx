'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  supabase,
  getProfile,
  ambilNamaPerusahaan,
  formatDaftarAbk,
  catatAudit,
  type Profile
} from '@/lib/supabase'
import { feePesananAda, feePlatformBaris } from '@/lib/fee'
import { maskNikLayar } from '@/lib/nik'
import { petaFeePenyewa } from '@/lib/feePenyewa'
import { buatRekap, susunWorkbook, workbookKeBerkas } from '@/lib/backupExcel'
import {
  ambilFolderBackup,
  bacaSetelanOtomatis,
  browserBisaPilihFolder,
  labelWaktu,
  lupakanFolderBackup,
  pastikanIzinFolder,
  pilihFolderBackup,
  simpanSetelanOtomatis,
  tulisFileKeFolder,
  waktuBerikutnya,
  type FolderBackup
} from '@/lib/penyimpananBackup'
import MemuatPenuh from '@/components/MemuatPenuh'

// Supabase membatasi maksimal 1000 baris per permintaan → wajib ambil bertahap.
const UKURAN_HALAMAN = 1000
// Maksimal jumlah id dalam satu filter .in() supaya URL tidak kepanjangan.
const UKURAN_CAMPUR = 100

// Satu "tenant" = satu Admin Utama beserta seluruh datanya.
type Tenant = { operatorId: string; nama: string }

const DAFTAR_LEMBAR = [
  { nama: 'Info Backup', isi: 'Identitas perusahaan + jumlah baris tiap data' },
  { nama: 'Rekap Harian', isi: 'Per tanggal: tiket, penumpang, balita, pendapatan, fee, bersih' },
  { nama: 'Rekap Bulanan', isi: 'Ringkasan per bulan (untuk laporan & pajak)' },
  { nama: 'Kapal', isi: 'Armada kapal, kapten, dan ABK' },
  { nama: 'Template Jadwal', isi: 'Jadwal rutin (rute, jam, harga, hari operasi)' },
  { nama: 'Jadwal', isi: 'Jadwal per tanggal beserta harga & status' },
  { nama: 'Penjualan', isi: 'Semua tiket/penumpang (termasuk balita & fee)' },
  { nama: 'Pembayaran', isi: 'Transaksi pembayaran tiket' },
  { nama: 'Petugas & Agen', isi: 'Akun staf perusahaan (tanpa password)' },
  { nama: 'Master Rute', isi: 'Rute & harga default' }
]

// Mode Superadmin: yang dibackup HANYA data milik platform, bukan data operasional tenant.
const DAFTAR_LEMBAR_PLATFORM = [
  { nama: 'Data Tenant', isi: 'Daftar akun Admin Utama (tanpa password)' },
  { nama: 'Master Kota', isi: 'Kamus kota untuk rute asal/tujuan' },
  { nama: 'Master Rute', isi: 'Rute & harga default seluruh penyewa' },
  { nama: 'Fee Platform', isi: 'Total fee platform per bulan per tenant (tanpa data penumpang)' },
  { nama: 'Pengaturan Platform', isi: 'Nilai fee platform yang berlaku sekarang' }
]

function potong<T>(daftar: T[], ukuran: number): T[][] {
  const hasil: T[][] = []
  for (let i = 0; i < daftar.length; i += ukuran) hasil.push(daftar.slice(i, i + ukuran))
  return hasil
}

/** Ambil SEMUA baris dari satu tabel (dipanggil berulang per 1000 baris). */
async function ambilSemua(buatQuery: () => any): Promise<any[]> {
  const semua: any[] = []
  for (let mulai = 0; ; mulai += UKURAN_HALAMAN) {
    const { data, error } = await buatQuery().order('id').range(mulai, mulai + UKURAN_HALAMAN - 1)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break
    semua.push(...data)
    if (data.length < UKURAN_HALAMAN) break
  }
  return semua
}

/**
 * Ambil template_jadwal / jadwal milik satu operator.
 * Data lama bisa belum punya operator_id, jadi pemiliknya ditentukan dari kapal.
 */
async function ambilMilikOperator(tabel: string, operatorId: string, kapalIds: string[]): Promise<any[]> {
  const hasil = new Map<string, any>()

  const langsung = await ambilSemua(() =>
    supabase.from(tabel).select('*').eq('operator_id', operatorId)
  )
  langsung.forEach((baris: any) => hasil.set(baris.id, baris))

  for (const bagian of potong(kapalIds, UKURAN_CAMPUR)) {
    const lewatKapal = await ambilSemua(() =>
      supabase.from(tabel).select('*').is('operator_id', null).in('kapal_id', bagian)
    )
    lewatKapal.forEach((baris: any) => hasil.set(baris.id, baris))
  }

  return [...hasil.values()]
}

/** Ambil baris tabel anak (pesanan / pembayaran) berdasarkan daftar id induknya. */
async function ambilBerdasarkanId(
  tabel: string,
  kolom: string,
  ids: string[],
  urut?: string
): Promise<any[]> {
  const hasil = new Map<string, any>()
  for (const bagian of potong(ids, UKURAN_CAMPUR)) {
    const baris = await ambilSemua(() => {
      const q = supabase.from(tabel).select('*').in(kolom, bagian)
      return urut ? q.order(urut) : q
    })
    baris.forEach((b: any) => hasil.set(b.id, b))
  }
  return [...hasil.values()]
}

/** Ambil seluruh data satu tenant (kapal s/d master rute). */
async function ambilDataTenant(operatorId: string, lapor?: (pesan: string) => void) {
  lapor?.('Mengambil data kapal...')
  const kapal = await ambilSemua(() =>
    supabase.from('kapal').select('*').eq('operator_id', operatorId).order('nama')
  )
  const kapalIds: string[] = kapal.map((k: any) => k.id)

  lapor?.('Mengambil template jadwal & jadwal...')
  const template = await ambilMilikOperator('template_jadwal', operatorId, kapalIds)
  const jadwal = await ambilMilikOperator('jadwal', operatorId, kapalIds)
  jadwal.sort((a: any, b: any) =>
    `${a.tanggal || ''} ${a.jam_berangkat || ''}`.localeCompare(`${b.tanggal || ''} ${b.jam_berangkat || ''}`)
  )
  const jadwalIds: string[] = jadwal.map((j: any) => j.id)

  lapor?.(`Mengambil data penjualan (${jadwalIds.length} jadwal)...`)
  const pesanan = await ambilBerdasarkanId('pesanan', 'jadwal_id', jadwalIds, 'jam_transaksi')
  const pesananIds: string[] = pesanan.map((p: any) => p.id)

  lapor?.(`Mengambil data pembayaran (${pesananIds.length} tiket)...`)
  const pembayaran = await ambilBerdasarkanId('pembayaran', 'pesanan_id', pesananIds, 'waktu_bayar')

  lapor?.('Mengambil data petugas, agen & master rute...')
  // Password (password_plain / password_hash) TIDAK pernah ikut diekspor.
  const staf = await ambilSemua(() =>
    supabase
      .from('profiles')
      .select('id, nama, email, nomor_hp, role, lokasi, unit, fee, aktif, created_at')
      .eq('operator_id', operatorId)
      .order('nama')
  )
  const masterRute = await ambilSemua(() =>
    supabase
      .from('master_rute')
      .select('*')
      .or(`operator_id.eq.${operatorId},operator_id.is.null`)
  )

  return { operatorId, kapal, template, jadwal, pesanan, pembayaran, staf, masterRute }
}

type DataTenant = Awaited<ReturnType<typeof ambilDataTenant>>

type BarisExcel = {
  'Rekap Harian': Record<string, unknown>[]
  'Rekap Bulanan': Record<string, unknown>[]
  Kapal: Record<string, unknown>[]
  'Template Jadwal': Record<string, unknown>[]
  Jadwal: Record<string, unknown>[]
  Penjualan: Record<string, unknown>[]
  Pembayaran: Record<string, unknown>[]
  'Petugas & Agen': Record<string, unknown>[]
  'Master Rute': Record<string, unknown>[]
}

/**
 * Ubah data mentah menjadi baris Excel siap tulis.
 * `kolomPerusahaan` = true dipakai saat backup SEMUA tenant sekaligus,
 * supaya tiap baris jelas milik perusahaan mana.
 */
function buatBarisExcel(data: DataTenant, namaPerusahaan: string, kolomPerusahaan: boolean): BarisExcel {
  const tambah = (baris: Record<string, unknown>): Record<string, unknown> =>
    kolomPerusahaan ? { Perusahaan: namaPerusahaan, ...baris } : baris

  const petaKapal = new Map(data.kapal.map((k: any) => [k.id, k]))
  const petaJadwal = new Map(data.jadwal.map((j: any) => [j.id, j]))
  const petaPesanan = new Map(data.pesanan.map((p: any) => [p.id, p]))

  const kapal = data.kapal.map((k: any) =>
    tambah({
      'Nama Kapal': k.nama ?? '',
      Kapasitas: k.kapasitas ?? '',
      'Layout Kursi': k.layout_kursi ?? '',
      Status: k.status ?? '',
      'Nama Kapten': k.nama_kapten ?? '',
      ABK: formatDaftarAbk(k.nama_abk),
      Catatan: k.catatan ?? '',
      'ID Kapal': k.id
    })
  )

  const template = data.template.map((t: any) =>
    tambah({
      Kapal: petaKapal.get(t.kapal_id)?.nama || '',
      'Rute Asal': t.rute_asal ?? '',
      'Rute Tujuan': t.rute_tujuan ?? '',
      'Jam Berangkat': t.jam_berangkat ?? '',
      Harga: t.harga ?? 0,
      Kapasitas: t.kapasitas ?? '',
      'Hari Operasi': Array.isArray(t.hari_operasi) ? t.hari_operasi.join(', ') : '',
      Aktif: t.aktif ? 'Ya' : 'Tidak',
      'ID Template': t.id
    })
  )

  const jadwal = data.jadwal.map((j: any) =>
    tambah({
      Tanggal: j.tanggal ?? '',
      'Jam Berangkat': j.jam_berangkat ?? '',
      'Rute Asal': j.rute_asal ?? '',
      'Rute Tujuan': j.rute_tujuan ?? '',
      Kapal: petaKapal.get(j.kapal_id)?.nama || '',
      Harga: j.harga ?? 0,
      'Status Jadwal': j.status_jadwal ?? '',
      'Petugas Closing': j.petugas_closing ?? '',
      'ID Jadwal': j.id
    })
  )

  const penjualan = data.pesanan.map((p: any) => {
    const j: any = petaJadwal.get(p.jadwal_id)
    return tambah({
      'Kode Tiket': p.kode_tiket ?? '',
      'Nama Penumpang': p.nama_penumpang ?? '',
      // NIK selalu versi TERSAMAR (4 depan & 4 belakang), walau file backup
      // diunduh pemilik/penyewa. NIK utuh tidak pernah ikut terunduh.
      NIK: maskNikLayar(p.nik),
      'No HP': p.nomor_hp ?? '',
      Rute: j ? `${j.rute_asal || ''} - ${j.rute_tujuan || ''}` : '',
      Tanggal: j?.tanggal ?? '',
      Jam: j?.jam_berangkat ?? '',
      Kapal: j ? petaKapal.get(j.kapal_id)?.nama || '' : '',
      'Harga Tiket': j?.harga ?? 0,
      Kanal: p.kanal ?? '',
      Status: p.status ?? '',
      Balita: p.is_balita ? 'Ya' : 'Tidak',
      // ANAK (> 3 th): bayar penuh 1 tiket & punya kursi sendiri.
      Anak: p.is_anak ? 'Ya' : 'Tidak',
      'Induk (Tiket Orang Tua)': p.induk_id ?? '',
      'Jam Transaksi': p.jam_transaksi ?? '',
      'Waktu Bayar': p.waktu_bayar ?? '',
      'Petugas Jual': p.petugas_jual ?? '',
      'Fee Agen': p.fee_agen ?? 0,
      'Fee Platform': p.fee_platform ?? 0
    })
  })

  const pembayaran = data.pembayaran.map((b: any) => {
    const p: any = petaPesanan.get(b.pesanan_id)
    return tambah({
      'Kode Tiket': p?.kode_tiket ?? '',
      'Nama Penumpang': p?.nama_penumpang ?? '',
      Metode: b.metode ?? '',
      Jumlah: b.jumlah ?? 0,
      Status: b.status ?? '',
      Referensi: b.referensi ?? '',
      'Waktu Bayar': b.waktu_bayar ?? '',
      'ID Pembayaran': b.id
    })
  })

  const staf = data.staf.map((s: any) =>
    tambah({
      Nama: s.nama ?? '',
      Email: s.email ?? '',
      'No HP': s.nomor_hp ?? '',
      Role: s.role ?? '',
      Lokasi: s.lokasi ?? '',
      Unit: s.unit ?? '',
      'Fee per Tiket': s.fee ?? 0,
      Aktif: s.aktif ? 'Ya' : 'Tidak',
      Dibuat: s.created_at ?? ''
    })
  )

  const rute = data.masterRute.map((r: any) =>
    tambah({
      'Rute Asal': r.rute_asal ?? '',
      'Rute Tujuan': r.rute_tujuan ?? '',
      Harga: r.harga ?? 0,
      Milik: r.operator_id ? 'Perusahaan' : 'Global'
    })
  )

  return {
    'Rekap Harian': buatRekap(penjualan, 'hari'),
    'Rekap Bulanan': buatRekap(penjualan, 'bulan'),
    Kapal: kapal,
    'Template Jadwal': template,
    Jadwal: jadwal,
    Penjualan: penjualan,
    Pembayaran: pembayaran,
    'Petugas & Agen': staf,
    'Master Rute': rute
  }
}

/** Unduh biasa lewat folder Download browser (semua browser & HP bisa). */
function unduhLewatBrowser(namaFile: string, berkas: Blob): void {
  const url = URL.createObjectURL(berkas)
  const tautan = document.createElement('a')
  tautan.href = url
  tautan.download = namaFile
  document.body.appendChild(tautan)
  tautan.click()
  tautan.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** Cap waktu WITA untuk nama file: 2026-12-04-2315 */
function capWaktu(): string {
  const kini = new Date()
  const tanggal = kini.toLocaleDateString('en-CA', { timeZone: 'Asia/Makassar' })
  const jam = kini
    .toLocaleTimeString('en-GB', { timeZone: 'Asia/Makassar', hour: '2-digit', minute: '2-digit' })
    .replace(':', '')
  return `${tanggal}-${jam}`
}

/** Cara menyimpan hasil: ke folder laptop (tanpa dialog) atau unduh biasa. */
type CaraSimpan = 'folder' | 'unduh'

function namaAman(teks: string): string {
  return (teks || 'Penyewa').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/**
 * ===== MODE SUPERADMIN =====
 * Hanya mengambil data milik PLATFORM:
 * daftar tenant (akun), master kota, master rute, dan total fee platform.
 * Data penjualan/penumpang/kapal tenant TIDAK diambil sama sekali, supaya
 * masalah di sisi platform tidak menyentuh operasional tenant.
 */
async function ambilDataPlatform(lapor?: (pesan: string) => void) {
  lapor?.('Mengambil daftar tenant...')
  const tenant = await ambilSemua(() =>
    supabase
      .from('profiles')
      .select('id, nama, nama_perusahaan, email, nomor_hp, aktif, operator_id, created_at')
      .eq('role', 'admin_utama')
      .order('nama')
  )

  const namaTenant = new Map<string, string>()
  tenant.forEach((t: any) => {
    namaTenant.set(t.operator_id || t.id, t.nama_perusahaan || t.nama || 'Penyewa')
  })

  lapor?.('Mengambil Master Kota & Master Rute...')
  const masterKota = await ambilSemua(() =>
    supabase.from('master_kota').select('nama_kota, singkatan').order('nama_kota')
  )
  const masterRute = await ambilSemua(() =>
    supabase.from('master_rute').select('rute_asal, rute_tujuan, harga, operator_id').order('created_at')
  )

  lapor?.('Menghitung total fee platform...')
  // Fee platform per penyewa (fee_offline / fee_online). Tidak ada tarif global.
  const daftarFee = await petaFeePenyewa()
  const feePenyewa = new Map(daftarFee.map((p) => [p.id, p]))
  const pakaiSnapshot = await feePesananAda()
  const kolom = [
    'id, kanal',
    pakaiSnapshot ? 'fee_platform' : '',
    'jadwal:jadwal_id (tanggal, operator_id, kapal_id, kapal:kapal_id(nama, operator_id))'
  ]
    .filter(Boolean)
    .join(', ')

  // Hanya status pembayaran + fee yang dibaca; nama/NIK/HP penumpang tidak.
  const pesanan = await ambilSemua(() =>
    supabase.from('pesanan').select(kolom).eq('status', 'paid')
  )

  const peta = new Map<string, { bulan: string; nama: string; tiket: number; fee: number }>()
  pesanan.forEach((p: any) => {
    const j = p.jadwal
    if (!j || !j.tanggal) return
    const pemilik = j.operator_id || j.kapal?.operator_id || ''
    const nama = namaTenant.get(pemilik) || 'Tanpa penyewa'
    const bulan = String(j.tanggal).slice(0, 7)
    const kunci = `${bulan}|${nama}`
    if (!peta.has(kunci)) peta.set(kunci, { bulan, nama, tiket: 0, fee: 0 })
    const baris = peta.get(kunci)!
    baris.tiket += 1
    // Cadangan tiket lama: fee penyewa pemilik jadwal sesuai kanal.
    const feeMilik = feePenyewa.get(pemilik)
    baris.fee += feePlatformBaris(p, {
      offline: feeMilik?.offline || 0,
      online: feeMilik?.online || 0
    })
  })

  const feeBulanan = [...peta.values()].sort(
    (a, b) => a.bulan.localeCompare(b.bulan) || a.nama.localeCompare(b.nama)
  )

  return { tenant, namaTenant, masterKota, masterRute, feeBulanan, feePenyewa: daftarFee }
}

type DataPlatform = Awaited<ReturnType<typeof ambilDataPlatform>>

function buatBarisPlatform(data: DataPlatform): Record<string, Record<string, unknown>[]> {
  return {
    'Data Tenant': data.tenant.map((t: any) => ({
      'Nama Perusahaan': t.nama_perusahaan || t.nama || '',
      'Nama Admin': t.nama || '',
      Email: t.email || '',
      'No HP': t.nomor_hp || '',
      'Status Aktif': t.aktif === false ? 'Nonaktif' : 'Aktif',
      'ID Operator': t.operator_id || t.id,
      Dibuat: t.created_at || ''
    })),
    'Master Kota': data.masterKota.map((k: any) => ({
      'Nama Kota': k.nama_kota || '',
      Singkatan: k.singkatan || ''
    })),
    'Master Rute': data.masterRute.map((r: any) => ({
      'Rute Asal': r.rute_asal || '',
      'Rute Tujuan': r.rute_tujuan || '',
      Harga: r.harga || 0,
      Milik: r.operator_id ? data.namaTenant.get(r.operator_id) || 'Tenant' : 'Global'
    })),
    'Fee Platform': data.feeBulanan.map((f) => ({
      Bulan: f.bulan,
      Perusahaan: f.nama,
      'Jumlah Tiket': f.tiket,
      'Total Fee Platform': f.fee
    })),
    'Pengaturan Platform': [
      {
        Keterangan: 'Fee Platform',
        Nilai: 'Per penyewa (Fee Online / Fee Offline), bukan tarif global'
      },
      {
        Keterangan: 'Dasar Perhitungan',
        Nilai: 'Semua tiket berstatus paid (petugas/agen/online). Fee dipilih sesuai kanal dan tidak dijumlah. Nilai snapshot per tiket dipakai bila ada; kalau kosong memakai fee penyewa yang berlaku sekarang.'
      }
    ]
  }
}


export default function BackupDataPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [namaPerusahaan, setNamaPerusahaan] = useState('')
  const [memuat, setMemuat] = useState(true)
  const [proses, setProses] = useState(false)
  const [langkah, setLangkah] = useState('')
  const [pesan, setPesan] = useState('')
  const [galat, setGalat] = useState('')
  // --- Penyimpanan ke folder laptop/PC + jadwal otomatis ---
  const [folder, setFolder] = useState<FolderBackup | null>(null)
  const [folderSiap, setFolderSiap] = useState(false)
  const [bisaFolder, setBisaFolder] = useState<boolean | null>(null)
  const [autoAktif, setAutoAktif] = useState(false)
  const [autoJam, setAutoJam] = useState('23:00')
  const [terakhirAuto, setTerakhirAuto] = useState('')
  const [berikutnya, setBerikutnya] = useState('')
  const sedangJalan = useRef(false)

  const superadmin = profile?.role === 'superadmin'
  const operatorSendiri = profile ? profile.operator_id || profile.id : ''

  useEffect(() => {
    mulai()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function mulai() {
    try {
      const profil = await getProfile()
      if (!profil) {
        router.push('/login')
        return
      }
      setProfile(profil)

      if (profil.role === 'superadmin') {
        // Superadmin hanya membackup data platform (bukan data tenant).
        setNamaPerusahaan('Superadmin (Platform)')
      } else if (profil.role === 'admin_utama') {
        setNamaPerusahaan(await ambilNamaPerusahaan(profil))
      } else {
        setGalat('Halaman ini khusus Admin Utama dan Superadmin.')
      }
    } catch (err: any) {
      setGalat(err?.message || 'Gagal memuat data sesi.')
    } finally {
      setMemuat(false)
    }
  }

  // Muat setelan folder + jadwal otomatis milik laptop ini.
  useEffect(() => {
    if (!profile) return
    let batal = false
    ;(async () => {
      const dukung = browserBisaPilihFolder()
      if (batal) return
      setBisaFolder(dukung)
      const setelan = bacaSetelanOtomatis()
      setAutoAktif(setelan.aktif)
      setAutoJam(setelan.jam)
      setTerakhirAuto(setelan.terakhir)
      if (!dukung) return
      const tersimpan = await ambilFolderBackup()
      if (batal || !tersimpan) return
      setFolder(tersimpan)
      setFolderSiap(await pastikanIzinFolder(tersimpan, false))
    })()
    return () => {
      batal = true
    }
  }, [profile])

  // Penjaga jadwal: tiap 30 detik memeriksa apakah jam yang dipilih sudah tiba.
  // Jalan hanya selama halaman ini terbuka (boleh diminimize).
  useEffect(() => {
    if (!profile || !autoAktif) return
    let hidup = true

    const periksa = async () => {
      if (!hidup || sedangJalan.current) return
      const setelan = bacaSetelanOtomatis()
      if (!setelan.aktif) return
      const sekarang = new Date()
      const [jj, mm] = setelan.jam.split(':').map((n) => parseInt(n, 10))
      const target = new Date(sekarang)
      target.setHours(Number.isFinite(jj) ? jj : 23, Number.isFinite(mm) ? mm : 0, 0, 0)
      const jadwalBerikut = () => labelWaktu(waktuBerikutnya(setelan.jam, sekarang), sekarang)

      if (sekarang.getTime() < target.getTime()) {
        setBerikutnya(labelWaktu(target, sekarang))
        return
      }
      const terakhir = setelan.terakhir ? new Date(setelan.terakhir) : null
      if (terakhir && terakhir.getTime() >= target.getTime()) {
        setBerikutnya(jadwalBerikut())
        return
      }
      if (!folder || !folderSiap) {
        setBerikutnya('')
        return
      }

      sedangJalan.current = true
      const sekarangIso = new Date().toISOString()
      simpanSetelanOtomatis({ ...setelan, terakhir: sekarangIso })
      setTerakhirAuto(sekarangIso)
      try {
        await jalankanOtomatis()
      } finally {
        sedangJalan.current = false
        if (hidup) setBerikutnya(jadwalBerikut())
      }
    }

    periksa()
    const timer = window.setInterval(periksa, 30000)
    return () => {
      hidup = false
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, autoAktif, autoJam, folder, folderSiap])

  function pilihTarget(): Tenant | null {
    if (!profile || superadmin) return null
    return { operatorId: operatorSendiri, nama: namaPerusahaan || profile.nama }
  }

  /** Tulis berkas ke folder pilihan (atau unduh biasa bila folder belum ada). */
  async function simpanBerkas(
    namaFile: string,
    berkas: Blob,
    caraSimpan: CaraSimpan
  ): Promise<string> {
    if (caraSimpan === 'folder') {
      if (!folder) throw new Error('Folder tujuan belum dipilih.')
      if (!(await pastikanIzinFolder(folder, true))) {
        throw new Error('Izin menulis ke folder ditolak. Klik "Pilih Folder" lagi untuk memberi izin.')
      }
      setFolderSiap(true)
      const lokasi = await tulisFileKeFolder(folder, namaFile, berkas)
      return `tersimpan di "${lokasi}"`
    }
    unduhLewatBrowser(namaFile, berkas)
    return `sudah diunduh (cek folder Download): ${namaFile}`
  }

  /** Pilih/ganti folder tujuan (Desktop, Dokumen, atau folder lain). */
  async function pilihFolder() {
    setGalat('')
    setPesan('')
    try {
      const baru = await pilihFolderBackup()
      setFolder(baru)
      const izin = await pastikanIzinFolder(baru, true)
      setFolderSiap(izin)
      setPesan(
        izin
          ? `Folder tujuan: "${baru.name}". Backup berikutnya langsung masuk ke folder itu tanpa dialog.`
          : `Folder "${baru.name}" dipilih, tetapi izin tulis belum diberikan.`
      )
    } catch (err) {
      // Pemilik menutup dialog pemilihan folder: bukan kesalahan.
      const namaGalat = err instanceof Error ? err.name : ''
      if (namaGalat === 'AbortError') return
      setGalat(err instanceof Error ? err.message : 'Gagal memilih folder.')
    }
  }

  /** Minta ulang izin menulis ke folder yang sudah pernah dipilih. */
  async function mintaIzinFolder() {
    if (!folder) return
    const izin = await pastikanIzinFolder(folder, true)
    setFolderSiap(izin)
    setGalat('')
    setPesan(
      izin
        ? `Izin folder "${folder.name}" aktif lagi — backup otomatis siap jalan.`
        : `Izin menulis ke folder "${folder.name}" masih ditolak.`
    )
  }

  /** Lepas folder (mis. laptop dipakai bergantian) + matikan jadwal otomatis. */
  async function lupakanFolder() {
    await lupakanFolderBackup()
    setFolder(null)
    setFolderSiap(false)
    setAutoAktif(false)
    setBerikutnya('')
    simpanSetelanOtomatis({ aktif: false, jam: autoJam, terakhir: terakhirAuto })
    setPesan('Folder tujuan dilepas. Backup kembali memakai tombol unduh biasa.')
  }

  /** Simpan jam pilihan pemilik (mis. 23:00) ke setelan laptop ini. */
  function ubahJamAuto(nilai: string) {
    setAutoJam(nilai)
    simpanSetelanOtomatis({ aktif: autoAktif, jam: nilai, terakhir: terakhirAuto })
    setBerikutnya(autoAktif && /^\d{2}:\d{2}$/.test(nilai) ? labelWaktu(waktuBerikutnya(nilai)) : '')
  }

  /** Hidupkan/matikan backup otomatis harian. */
  function toggleAuto() {
    if (!autoAktif) {
      if (!bisaFolder) {
        setGalat('Simpan otomatis hanya bisa di Chrome/Edge pada laptop/PC.')
        return
      }
      if (!folder) {
        setGalat('Pilih folder tujuan dulu, lalu hidupkan simpan otomatis.')
        return
      }
    }
    const baru = !autoAktif
    setGalat('')
    setAutoAktif(baru)
    simpanSetelanOtomatis({ aktif: baru, jam: autoJam, terakhir: terakhirAuto })
    setBerikutnya(baru ? labelWaktu(waktuBerikutnya(autoJam)) : '')
    setPesan(
      baru
        ? `Backup otomatis aktif setiap hari pukul ${autoJam} ke folder "${folder?.name}". Biarkan halaman ini terbuka (boleh diminimize).`
        : 'Backup otomatis dimatikan. Backup manual tetap bisa dipakai kapan saja.'
    )
  }

  /** Dipanggil penjaga jadwal: backup tanpa dialog, langsung ke folder. */
  async function jalankanOtomatis() {
    const caraSimpan: CaraSimpan = 'folder'
    if (superadmin) {
      await backupPlatform(caraSimpan, true)
      return
    }
    const target = pilihTarget()
    if (target) await jalankan([target], caraSimpan, true)
  }

  async function backupSatu(caraSimpan: CaraSimpan) {
    const target = pilihTarget()
    if (!target) return
    await jalankan([target], caraSimpan)
  }

  async function backupPlatform(caraSimpan: CaraSimpan = 'unduh', otomatis = false) {
    if (!profile) return
    setProses(true)
    setGalat('')
    setPesan('')

    try {
      const data = await ambilDataPlatform(setLangkah)
      const baris = buatBarisPlatform(data)

      const totalTiket = data.feeBulanan.reduce((s, f) => s + f.tiket, 0)
      const totalFee = data.feeBulanan.reduce((s, f) => s + f.fee, 0)
      const info: Record<string, unknown>[] = [
        { Keterangan: 'Cakupan Backup', Nilai: 'PLATFORM (Superadmin)' },
        { Keterangan: 'Dibuat', Nilai: `${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })} WITA` },
        { Keterangan: 'Dibuat Oleh', Nilai: `${profile.nama || '-'} (${profile.role})` },
        { Keterangan: 'Jumlah Tenant', Nilai: data.tenant.length },
        { Keterangan: 'Jumlah Tiket (ringkasan fee)', Nilai: totalTiket },
        { Keterangan: 'Total Fee Platform', Nilai: totalFee },
        {
          Keterangan: 'Catatan',
          Nilai: 'TIDAK memuat data penjualan/penumpang/kapal tenant. Fee hanya berupa jumlah tiket & total nilai per bulan.'
        }
      ]

      setLangkah('Menyusun file Excel...')
      const namaFile = `Backup-Platform-${capWaktu()}.xlsx`
      const berkas = workbookKeBerkas(susunWorkbook(info, baris))
      const lokasi = await simpanBerkas(namaFile, berkas, caraSimpan)

      await catatAudit(profile, 'backup_data', {
        file: namaFile,
        cakupan: 'platform',
        cara: caraSimpan,
        otomatis,
        lokasi,
        jumlah_tenant: data.tenant.length,
        jumlah_master_kota: data.masterKota.length,
        jumlah_master_rute: data.masterRute.length,
        total_fee_platform: totalFee
      })

      setPesan(`${otomatis ? 'Backup otomatis berhasil' : 'Berhasil!'} ${namaFile} ${lokasi}`)
    } catch (err: any) {
      setGalat('Gagal membuat backup platform: ' + (err?.message || 'kesalahan tidak diketahui'))
    } finally {
      setProses(false)
      setLangkah('')
    }
  }

  async function jalankan(
    daftar: Tenant[],
    caraSimpan: CaraSimpan = 'unduh',
    otomatis = false
  ) {
    if (!profile) return
    setProses(true)
    setGalat('')
    setPesan('')

    try {
      const tenant = daftar[0]
      const data = await ambilDataTenant(tenant.operatorId, setLangkah)
      const baris = buatBarisExcel(data, tenant.nama, false)

      const info: Record<string, unknown>[] = [
        { Keterangan: 'Cakupan Backup', Nilai: tenant.nama },
        { Keterangan: 'ID Operator', Nilai: tenant.operatorId },
        { Keterangan: 'Dibuat', Nilai: `${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })} WITA` },
        { Keterangan: 'Dibuat Oleh', Nilai: `${profile.nama || '-'} (${profile.role})` },
        { Keterangan: 'Jumlah Kapal', Nilai: data.kapal.length },
        { Keterangan: 'Jumlah Template Jadwal', Nilai: data.template.length },
        { Keterangan: 'Jumlah Jadwal', Nilai: data.jadwal.length },
        { Keterangan: 'Jumlah Penjualan', Nilai: data.pesanan.length },
        { Keterangan: 'Jumlah Pembayaran', Nilai: data.pembayaran.length },
        { Keterangan: 'Jumlah Petugas/Agen', Nilai: data.staf.length },
        { Keterangan: 'Jumlah Master Rute', Nilai: data.masterRute.length },
        { Keterangan: 'Catatan', Nilai: 'Seluruh data perusahaan ini. Password staf tidak diekspor.' }
      ]

      setLangkah('Menyusun file Excel...')
      const namaFile = `Backup-${namaAman(tenant.nama)}-${capWaktu()}.xlsx`
      const berkas = workbookKeBerkas(susunWorkbook(info, baris))
      const lokasi = await simpanBerkas(namaFile, berkas, caraSimpan)

      await catatAudit(profile, 'backup_data', {
        file: namaFile,
        tenant: tenant.nama,
        cara: caraSimpan,
        otomatis,
        lokasi,
        kapal: data.kapal.length,
        jadwal: data.jadwal.length,
        penjualan: data.pesanan.length,
        pembayaran: data.pembayaran.length,
        master_rute: data.masterRute.length
      })

      setPesan(`${otomatis ? 'Backup otomatis berhasil' : 'Berhasil!'} ${namaFile} ${lokasi}`)
    } catch (err: any) {
      setGalat('Gagal membuat backup: ' + (err?.message || 'kesalahan tidak diketahui'))
    } finally {
      setProses(false)
      setLangkah('')
    }
  }

  if (memuat) {
    return <MemuatPenuh teks="Memuat data..." />
  }

  if (!profile) {
    return (
      <div className="min-h-[100dvh] bg-gray-100 p-4 flex items-center justify-center">
        <div className="bg-white rounded-xl shadow-md p-6 max-w-md w-full space-y-3 text-center">
          <p className="text-red-600 text-sm font-medium">{galat || 'Sesi tidak ditemukan.'}</p>
          <button onClick={() => router.push('/login')} className="w-full bg-gray-700 text-white py-2 rounded text-sm font-medium">
            Ke Halaman Login
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] bg-gray-100 p-3 md:p-6">
      <div className="max-w-4xl mx-auto space-y-3 md:space-y-4">
        <div className="flex items-start justify-between gap-2 bg-white rounded-xl shadow-md p-4 md:p-5 border border-gray-200">
          <div className="min-w-0">
            <h1 className="text-lg md:text-2xl font-bold text-gray-900">Backup Data (Excel)</h1>
            <p className="text-xs md:text-sm text-gray-600">
              {superadmin ? 'Superadmin — backup data platform (bukan data tenant)' : namaPerusahaan || profile.nama}
            </p>
          </div>
          <button
            onClick={() => router.push(superadmin ? '/dashboard-superadmin' : '/dashboard')}
            className="bg-gray-600 text-white px-3 py-1.5 md:px-4 md:py-2 rounded hover:bg-gray-700 text-[10px] md:text-sm font-medium shrink-0"
          >
            Kembali
          </button>
        </div>

        <div className="bg-white rounded-xl shadow-md p-4 md:p-6 border border-gray-200 space-y-4">
          <p className="text-sm md:text-base text-gray-800">
            {superadmin ? (
              <>
                Backup data <strong>milik platform</strong> jadi satu file Excel (.xlsx) berisi{' '}
                {DAFTAR_LEMBAR_PLATFORM.length} sheet. Data penjualan, penumpang, kapal, dan jadwal tenant
                <strong> tidak ikut</strong> — operasional tenant tetap aman.
              </>
            ) : (
              <>
                Semua data perusahaan Anda jadi <strong>satu file Excel (.xlsx)</strong> berisi{' '}
                {DAFTAR_LEMBAR.length} sheet, lengkap dengan <strong>Rekap Harian</strong> &amp;{' '}
                <strong>Rekap Bulanan</strong> yang siap dibaca. File bisa langsung disimpan ke folder{' '}
                <strong>Desktop</strong> di laptop ini, dan bisa dijadwalkan otomatis tiap hari pada jam
                pilihan Anda.
              </>
            )}
          </p>

          {/* ===== SIMPAN MANUAL ===== */}
          <div className="space-y-2">
            {bisaFolder && folder && (
              <button
                onClick={() => (superadmin ? backupPlatform('folder') : backupSatu('folder'))}
                disabled={proses}
                className="w-full bg-green-600 text-white font-bold py-3 rounded-lg hover:bg-green-700 disabled:bg-gray-400 text-sm md:text-base"
              >
                {proses ? 'Sedang Membuat Backup...' : `Simpan ke Folder "${folder.name}"`}
              </button>
            )}
            <button
              onClick={() => (superadmin ? backupPlatform('unduh') : backupSatu('unduh'))}
              disabled={proses}
              className={
                bisaFolder && folder
                  ? 'w-full bg-white text-green-700 border-2 border-green-600 font-bold py-2.5 rounded-lg hover:bg-green-50 disabled:border-gray-300 disabled:text-gray-400 text-sm md:text-base'
                  : 'w-full bg-green-600 text-white font-bold py-3 rounded-lg hover:bg-green-700 disabled:bg-gray-400 text-sm md:text-base'
              }
            >
              {proses
                ? 'Sedang Membuat Backup...'
                : superadmin
                  ? 'Unduh Backup Platform (Excel)'
                  : 'Unduh Backup Excel (Semua Data)'}
            </button>
          </div>

          {/* ===== SIMPAN OTOMATIS (langsung ke folder laptop/PC) ===== */}
          {bisaFolder === null ? null : bisaFolder ? (
            <div className="border border-indigo-300 bg-indigo-50 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs md:text-sm font-bold text-indigo-900">🕒 Simpan Otomatis ke Laptop/PC</p>
                <span
                  className={`text-[10px] md:text-xs font-bold px-2 py-0.5 rounded ${
                    autoAktif ? 'bg-green-600 text-white' : 'bg-gray-300 text-gray-700'
                  }`}
                >
                  {autoAktif ? 'AKTIF' : 'MATI'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={pilihFolder}
                  disabled={proses}
                  className="bg-indigo-600 text-white px-3 py-1.5 rounded text-[11px] md:text-sm font-semibold hover:bg-indigo-700 disabled:bg-gray-400"
                >
                  {folder ? `Ganti Folder (${folder.name})` : 'Pilih Folder Tujuan'}
                </button>
                {folder && (
                  <button
                    onClick={lupakanFolder}
                    className="text-gray-600 underline text-[11px] md:text-xs"
                  >
                    Lepas folder
                  </button>
                )}
                {folder && !folderSiap && (
                  <button
                    onClick={mintaIzinFolder}
                    className="bg-amber-600 text-white px-3 py-1.5 rounded text-[11px] md:text-sm font-semibold hover:bg-amber-700"
                  >
                    Beri Izin Lagi
                  </button>
                )}
              </div>

              <p className="text-[11px] md:text-xs text-indigo-900">
                {folder ? (
                  <>
                    Folder tujuan: <strong>{folder.name}</strong>
                    {folderSiap
                      ? ' — izin aktif ✓'
                      : ' — izin belum aktif, klik "Beri Izin Lagi"'}
                  </>
                ) : (
                  <>
                    Belum ada folder. Klik <strong>Pilih Folder Tujuan</strong>, lalu pilih{' '}
                    <strong>Desktop</strong> supaya file langsung masuk ke sana.
                  </>
                )}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="jam-backup-auto"
                  className="text-[11px] md:text-xs font-semibold text-indigo-900"
                >
                  Jam simpan otomatis (jam laptop)
                </label>
                <input
                  id="jam-backup-auto"
                  type="time"
                  value={autoJam}
                  onChange={(e) => ubahJamAuto(e.target.value)}
                  className="border border-indigo-300 rounded px-2 py-1 text-sm bg-white"
                />
                <button
                  onClick={toggleAuto}
                  disabled={proses}
                  className={`px-3 py-1.5 rounded text-[11px] md:text-sm font-semibold disabled:bg-gray-400 ${
                    autoAktif
                      ? 'bg-amber-600 text-white hover:bg-amber-700'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {autoAktif ? 'Matikan' : 'Aktifkan'}
                </button>
              </div>

              {autoAktif && (
                <p className="text-[11px] md:text-xs text-indigo-900">
                  Berikutnya: <strong>{berikutnya || 'menunggu jam yang dipilih'}</strong>
                </p>
              )}
              {terakhirAuto && (
                <p className="text-[11px] md:text-xs text-indigo-900">
                  Terakhir otomatis:{' '}
                  <strong>{new Date(terakhirAuto).toLocaleString('id-ID')}</strong>
                </p>
              )}

              <p className="text-[10px] md:text-xs text-indigo-800 bg-white/80 border border-indigo-200 rounded p-2">
                ⚠️ Browser tidak bisa menulis file kalau halaman ini sudah ditutup. Biarkan halaman
                Backup terbuka (boleh diminimize) dan laptop menyala pada jam tersebut. Kalau laptop
                mati/tertidur, backup akan menyusul otomatis begitu halaman ini dibuka lagi pada hari
                yang sama.
              </p>
            </div>
          ) : (
            <p className="text-[11px] md:text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded p-2">
              <strong>Simpan langsung ke folder Desktop</strong> hanya tersedia di{' '}
              <strong>Chrome/Edge pada laptop/PC</strong>. Di HP, Firefox, atau Safari, gunakan tombol{' '}
              <strong>Unduh</strong> di atas (file masuk ke folder Download).
            </p>
          )}
          {langkah && <p className="text-xs md:text-sm text-blue-700 font-medium">{langkah}</p>}
          {pesan && <p className="text-xs md:text-sm text-green-700 font-medium">{pesan}</p>}
          {galat && <p className="text-xs md:text-sm text-red-600 font-medium">{galat}</p>}

          <div className="border-t border-gray-200 pt-3">
            <p className="text-xs md:text-sm font-bold text-gray-900 mb-2">Isi file Excel:</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {(superadmin ? DAFTAR_LEMBAR_PLATFORM : DAFTAR_LEMBAR).map((l) => (
                <div key={l.nama} className="bg-gray-50 border border-gray-200 rounded-lg p-2">
                  <p className="text-xs md:text-sm font-bold text-gray-900">{l.nama}</p>
                  <p className="text-[11px] md:text-xs text-gray-600">{l.isi}</p>
                </div>
              ))}
            </div>
          </div>

          <p className="text-[11px] md:text-xs text-gray-500">
            {superadmin ? (
              <>
                Catatan: backup platform TIDAK memuat data penjualan/penumpang/kapal tenant — hanya data
                milik platform. Setiap backup tercatat di Audit Log. Setelan folder &amp; jam otomatis
                tersimpan di laptop ini saja.
              </>
            ) : (
              <>
                Catatan: password petugas/agen tidak pernah ikut diekspor. Setiap backup tercatat di Audit
                Log. Setelan folder &amp; jam otomatis tersimpan <strong>di laptop ini saja</strong> (tidak
                di server), jadi laptop lain perlu mengatur ulang. Simpan file di tempat aman karena file
                ini berisi data penumpang.
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  )
}

