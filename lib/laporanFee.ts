// lib/laporanFee.ts
// Pengambilan + pengelompokan data Laporan Fee (per agen & per platform).
//
// Pembacaan memakai pola halaman laporan lain (klien anon + filter di browser),
// lalu hasilnya disaring per identitas penjual (pesanan.petugas_jual berisi
// nomor HP / email / nama).
import { supabase, type Profile } from './supabase'
import { ambilOperatorKapal, pemilikJadwal, idOperator } from './tenant'
import {
  KANAL_FEE_PLATFORM,
  KANAL_OFFLINE,
  feePesananAda,
  feeProfil,
  kodeUntukLokasi,
  petaKodeKota
} from './fee'
import { daftarTanggalBulan, parseBulan } from './periode'
import { petaFeePenyewa, type FeePenyewaProfil } from './feePenyewa'

export type PenjualFee = {
  id: string
  nama: string
  email: string
  nomor_hp: string
  lokasi: string
  fee: number
  kode: string
}

export type BarisFee = {
  kunci: string
  tanggal: string
  jam: string
  kapal: string
  tiket: number
  fee: number
  total: number
}

export type BlokFee = {
  penjual: PenjualFee
  baris: BarisFee[]
  tiket: number
  total: number
}

export type HasilLaporanFee = {
  blok: BlokFee[]
  totalTiket: number
  totalFee: number
  /** Tiket yang penjualnya tidak dikenali (mis. akun agen sudah dihapus). */
  tiketTanpaPenjual: number
  error?: string
}

export type OpsiLaporanFee = {
  profile: Profile
  mode: 'harian' | 'bulanan'
  /** Daerah (lokasi agen) yang dibuka. Kosong = mode "agen sendiri". */
  lokasi?: string
  /** Tanggal (YYYY-MM-DD) untuk mode harian. */
  tanggal?: string
  /** Bulan (YYYY-MM) untuk mode bulanan. */
  bulan?: string
  /** true = hanya data agen yang sedang login. */
  sayaSendiri?: boolean
}

// ==================== IDENTITAS PENJUAL ====================
function tambahVariasiHp(hasil: string[], nomor: string) {
  const digit = String(nomor || '').replace(/\D/g, '')
  if (!digit) return
  hasil.push(digit, digit.replace(/^62/, '0'), digit.replace(/^0/, '62'))
  if (digit.length > 9) hasil.push(digit.slice(-9))
}

function identitasProfil(p: {
  nama?: string | null
  email?: string | null
  nomor_hp?: string | null
}): Set<string> {
  const hasil: string[] = []
  const nama = String(p.nama || '').trim().toLowerCase()
  if (nama) hasil.push(nama)
  const email = String(p.email || '').trim().toLowerCase()
  if (email) hasil.push(email)
  tambahVariasiHp(hasil, String(p.nomor_hp || ''))
  return new Set(hasil)
}

function identitasPesanan(mentah: string | null): string[] {
  const teks = String(mentah || '').trim().toLowerCase()
  if (!teks) return []
  const hasil: string[] = [teks]
  const depan = teks.includes('@') ? teks.split('@')[0] : teks
  const digit = depan.replace(/\D/g, '')
  if (digit) {
    hasil.push(digit, digit.replace(/^62/, '0'), digit.replace(/^0/, '62'))
    if (digit.length > 9) hasil.push(digit.slice(-9))
  }
  return hasil
}

function cocokPenjual(petugasJual: string | null, identitas: Set<string>): boolean {
  return identitasPesanan(petugasJual).some((x) => identitas.has(x))
}

// ==================== DAFTAR PENJUAL (AGEN) ====================
export async function muatPenjualFee(opts: {
  profile: Profile
  lokasi?: string
  sayaSendiri?: boolean
}): Promise<PenjualFee[]> {
  const { profile, lokasi, sayaSendiri } = opts
  const petaKota = await petaKodeKota()

  const kePenjual = (p: any): PenjualFee => ({
    id: p.id,
    nama: String(p.nama || '').trim() || '-',
    email: String(p.email || '').trim(),
    nomor_hp: String(p.nomor_hp || '').trim(),
    lokasi: String(p.lokasi || '').trim(),
    fee: feeProfil(p),
    kode: kodeUntukLokasi(String(p.lokasi || '').trim(), petaKota)
  })

  if (sayaSendiri || profile.role === 'agen') {
    // Sesi login tidak menyimpan kolom fee, jadi ambil profil terbaru dari DB
    // (select * aman walau kolom fee belum ada).
    const { data } = await supabase.from('profiles').select('*').eq('id', profile.id).maybeSingle()
    return [kePenjual(data || profile)]
  }
  if (profile.role === 'superadmin') return []

  const operatorId = idOperator(profile)
  let query = supabase.from('profiles').select('*').eq('role', 'agen').order('nama')
  if (operatorId) query = query.eq('operator_id', operatorId)

  const { data } = await query
  let daftar = (data || []).map(kePenjual)

  if (lokasi) {
    const kunci = lokasi.trim().toLowerCase()
    daftar = daftar.filter((p) => p.lokasi.trim().toLowerCase() === kunci)
  }

  return daftar
}

/** Semua lokasi agen milik penyewa (untuk kartu "Laporan Fee <daerah>"). */
export async function muatLokasiAgen(profile: Profile): Promise<string[]> {
  // Superadmin memakai "Penerimaan Fee" (lintas penyewa), bukan laporan fee
  // milik satu penyewa.
  if (profile.role !== 'admin_utama') return []
  const operatorId = idOperator(profile)

  let query = supabase.from('profiles').select('lokasi, role').eq('role', 'agen')
  if (operatorId) query = query.eq('operator_id', operatorId)
  const { data } = await query

  const hasil: string[] = []
  ;(data || []).forEach((p: any) => {
    const lokasi = String(p.lokasi || '').trim()
    if (!lokasi) return
    if (hasil.some((x) => x.toLowerCase() === lokasi.toLowerCase())) return
    hasil.push(lokasi)
  })
  return hasil
}

// ==================== LAPORAN FEE AGEN ====================
type BarisPesananFee = {
  is_balita: boolean
  petugas_jual: string | null
  kanal: string | null
  fee_agen?: number | null
  fee_platform?: number | null
  jadwal: {
    tanggal: string | null
    jam_berangkat: string | null
    rute_asal: string | null
    operator_id: string | null
    kapal_id: string | null
    kapal?: { nama: string | null } | null
  } | null
}

export async function muatLaporanFee(opts: OpsiLaporanFee): Promise<HasilLaporanFee> {
  const { profile, mode, tanggal, bulan, sayaSendiri, lokasi } = opts
  const kosong: HasilLaporanFee = { blok: [], totalTiket: 0, totalFee: 0, tiketTanpaPenjual: 0 }

  const penjualList = await muatPenjualFee({ profile, lokasi, sayaSendiri })
  if (penjualList.length === 0) return kosong

  const pakaiSnapshot = await feePesananAda()
  const kolom = [
    'id, is_balita, kanal, petugas_jual',
    pakaiSnapshot ? 'fee_agen' : '',
    'jadwal:jadwal_id (tanggal, jam_berangkat, rute_asal, operator_id, kapal_id, kapal:kapal_id(nama))'
  ]
    .filter(Boolean)
    .join(', ')

  let query = supabase.from('pesanan').select(kolom).eq('status', 'paid').eq('kanal', 'agen')

  if (mode === 'harian') {
    query = query.eq('jadwal.tanggal', tanggal || '')
  } else {
    const tanggalList = daftarTanggalBulan(bulan || '')
    if (tanggalList.length === 0) return kosong
    query = query.gte('jadwal.tanggal', tanggalList[0]).lte('jadwal.tanggal', tanggalList[tanggalList.length - 1])
  }

  const { data, error } = await query
  if (error) return { ...kosong, error: 'Gagal memuat penjualan agen: ' + error.message }

  const operatorId = idOperator(profile)
  const petaOperatorKapal = await ambilOperatorKapal(
    ((data || []) as unknown as BarisPesananFee[]).map((p) => p.jadwal?.kapal_id)
  )

  const identitasPerPenjual = penjualList.map((p) => ({ penjual: p, identitas: identitasProfil(p) }))
  const petaBlok = new Map<string, BlokFee>()
  penjualList.forEach((p) => {
    petaBlok.set(p.id, { penjual: p, baris: [], tiket: 0, total: 0 })
  })

  let tiketTanpaPenjual = 0

  ;((data || []) as unknown as BarisPesananFee[]).forEach((pesanan) => {
    if (pesanan.is_balita) return // balita gratis: tidak kena fee
    const jadwal = pesanan.jadwal
    if (!jadwal || !jadwal.tanggal) return
    const pemilik = pemilikJadwal(jadwal, petaOperatorKapal)
    if (operatorId && pemilik !== operatorId) return

    const cocok = identitasPerPenjual.find((x) => cocokPenjual(pesanan.petugas_jual, x.identitas))
    if (!cocok) {
      tiketTanpaPenjual += 1
      return
    }

    const blok = petaBlok.get(cocok.penjual.id)
    if (!blok) return

    const jam = String(jadwal.jam_berangkat || '00:00').slice(0, 5)
    const kapal = String(jadwal.kapal?.nama || 'Kapal').trim() || 'Kapal'
    const snapshot = Number(pesanan.fee_agen || 0)
    const feeBaris = snapshot > 0 ? Math.round(snapshot) : cocok.penjual.fee

    const kunci = mode === 'harian' ? `${jam}|${kapal}` : `${jadwal.tanggal}|${kapal}`
    let baris = blok.baris.find((b) => b.kunci === kunci)
    if (!baris) {
      baris = { kunci, tanggal: jadwal.tanggal, jam, kapal, tiket: 0, fee: feeBaris, total: 0 }
      blok.baris.push(baris)
    }

    baris.tiket += 1
    baris.total = baris.tiket * baris.fee
    blok.tiket += 1
    blok.total += baris.fee
  })

  const blok = Array.from(petaBlok.values())
    .filter((b) => b.baris.length > 0)
    .sort((a, b) => a.penjual.nama.localeCompare(b.penjual.nama))

  blok.forEach((b) => {
    b.baris.sort((x, y) =>
      mode === 'harian'
        ? x.jam.localeCompare(y.jam) || x.kapal.localeCompare(y.kapal)
        : x.tanggal.localeCompare(y.tanggal) || x.kapal.localeCompare(y.kapal)
    )
    // Fee bisa berubah di tengah periode (snapshot), jadi total dihitung
    // ulang dari baris.
    b.total = b.baris.reduce((sum, x) => sum + x.total, 0)
  })

  return {
    blok,
    totalTiket: blok.reduce((sum, b) => sum + b.tiket, 0),
    totalFee: blok.reduce((sum, b) => sum + b.total, 0),
    tiketTanpaPenjual
  }
}

// ==================== RINCIAN PER JAM (AGEN) ====================
export type RincianFee = {
  id: string
  nama_penumpang: string
  kursi: string
  kode_tiket: string
  metode: string
  harga: number
}

export async function muatRincianFee(opts: {
  penjual: PenjualFee
  tanggal: string
  jam?: string
  kapal?: string
}): Promise<{ baris: RincianFee[]; error?: string }> {
  const { penjual, tanggal, jam, kapal } = opts
  const identitas = identitasProfil(penjual)

  const { data, error } = await supabase
    .from('pesanan')
    .select(`
      id, nama_penumpang, kode_tiket, is_balita, petugas_jual, created_at,
      jadwal:jadwal_id (tanggal, jam_berangkat, kapal_id, harga, kapal:kapal_id(nama)),
      kursi:kursi_id (nomor_kursi),
      pembayaran:pembayaran (metode)
    `)
    .eq('status', 'paid')
    .eq('kanal', 'agen')
    .eq('jadwal.tanggal', tanggal)
    .order('created_at', { ascending: true })

  if (error) return { baris: [], error: 'Gagal memuat rincian: ' + error.message }

  const baris: RincianFee[] = []
  ;(data || []).forEach((item: any) => {
    if (item.is_balita) return
    if (!cocokPenjual(item.petugas_jual, identitas)) return
    const jamPesanan = String(item.jadwal?.jam_berangkat || '').slice(0, 5)
    const namaKapal = String(item.jadwal?.kapal?.nama || 'Kapal').trim()
    if (jam && jamPesanan !== jam) return
    if (kapal && namaKapal.toLowerCase() !== kapal.toLowerCase()) return

    let metode = 'cash'
    if (Array.isArray(item.pembayaran) && item.pembayaran.length > 0) metode = item.pembayaran[0].metode
    else if (item.pembayaran?.metode) metode = item.pembayaran.metode

    baris.push({
      id: item.id,
      nama_penumpang: item.nama_penumpang,
      kursi: item.kursi?.nomor_kursi || '-',
      kode_tiket: item.kode_tiket,
      metode,
      harga: Number(item.jadwal?.harga || 0)
    })
  })

  return { baris }
}

// ==================== LAPORAN FEE PLATFORM ====================
export type BarisPlatform = {
  kunci: string
  tanggal: string
  jam: string
  kapal: string
  tiket: number
  fee: number
  total: number
}

export type BlokPlatform = {
  operatorId: string
  namaPenyewa: string
  /** Fee online & offline MILIK penyewa ini (bukan tarif global). */
  feeOnline: number
  feeOffline: number
  baris: BarisPlatform[]
  tiket: number
  total: number
}

export type HasilLaporanPlatform = {
  blok: BlokPlatform[]
  totalTiket: number
  totalFee: number
  /** Fee per penyewa (dipakai transaksi lama tanpa snapshot). */
  penyewa: FeePenyewaProfil[]
  error?: string
}

export async function muatLaporanFeePlatform(opts: {
  mode: 'harian' | 'bulanan'
  tanggal?: string
  bulan?: string
  /** Batasi ke 1 penyewa (dipakai Admin Utama). Kosong/undefined = semua penyewa. */
  operatorId?: string | null
  /** 'offline' = kanal petugas/agen (label lama ikut), 'online' = web. */
  kanal?: 'offline' | 'online'
}): Promise<HasilLaporanPlatform> {
  const { mode, tanggal, bulan, operatorId, kanal } = opts
  const daftarPenyewa = await petaFeePenyewa()
  const feePenyewa = new Map(daftarPenyewa.map((p) => [p.id, p]))
  const kosong: HasilLaporanPlatform = {
    blok: [],
    totalTiket: 0,
    totalFee: 0,
    penyewa: daftarPenyewa
  }

  const pakaiSnapshot = await feePesananAda()
  const kolom = [
    'id, is_balita, kanal, petugas_jual',
    pakaiSnapshot ? 'fee_platform' : '',
    'jadwal:jadwal_id (tanggal, jam_berangkat, rute_asal, operator_id, kapal_id, kapal:kapal_id(nama))'
  ]
    .filter(Boolean)
    .join(', ')

  const daftarKanal =
    kanal === 'online'
      ? ['online']
      : kanal === 'offline'
        ? [...KANAL_FEE_PLATFORM].filter((k) => k !== 'online')
        : [...KANAL_FEE_PLATFORM]

  let query = supabase.from('pesanan').select(kolom).eq('status', 'paid').in('kanal', daftarKanal)

  if (mode === 'harian') {
    query = query.eq('jadwal.tanggal', tanggal || '')
  } else {
    const tanggalList = daftarTanggalBulan(bulan || '')
    if (tanggalList.length === 0) return kosong
    query = query.gte('jadwal.tanggal', tanggalList[0]).lte('jadwal.tanggal', tanggalList[tanggalList.length - 1])
  }

  const { data, error } = await query
  if (error) return { ...kosong, error: 'Gagal memuat penjualan: ' + error.message }

  const petaOperatorKapal = await ambilOperatorKapal(
    ((data || []) as unknown as BarisPesananFee[]).map((p) => p.jadwal?.kapal_id)
  )

  const namaPenyewa = new Map<string, string>()
  daftarPenyewa.forEach((p) => namaPenyewa.set(p.id, p.nama))

  const petaBlok = new Map<string, BlokPlatform>()

  ;((data || []) as unknown as BarisPesananFee[]).forEach((pesanan) => {
    if (pesanan.is_balita) return
    const jadwal = pesanan.jadwal
    if (!jadwal || !jadwal.tanggal) return

    const pemilik = pemilikJadwal(jadwal, petaOperatorKapal) || 'tanpa-penyewa'
    if (operatorId && pemilik !== operatorId) return
    if (!petaBlok.has(pemilik)) {
      const feeMilik = feePenyewa.get(pemilik)
      petaBlok.set(pemilik, {
        operatorId: pemilik,
        namaPenyewa: namaPenyewa.get(pemilik) || 'Penyewa tidak terdaftar',
        feeOnline: feeMilik?.online || 0,
        feeOffline: feeMilik?.offline || 0,
        baris: [],
        tiket: 0,
        total: 0
      })
    }
    const blok = petaBlok.get(pemilik)!
    if (!blok) return

    const jam = String(jadwal.jam_berangkat || '00:00').slice(0, 5)
    const kapal = String(jadwal.kapal?.nama || 'Kapal').trim() || 'Kapal'
    const snapshot = Number(pesanan.fee_platform || 0)
    // Tanpa snapshot (tiket lama): pakai fee penyewa pemilik jadwal sesuai
    // kanal tiket itu. Tidak ada lagi tarif global.
    const online = String(pesanan.kanal || '').toLowerCase() === 'online'
    const cadangan = online ? blok.feeOnline : blok.feeOffline
    const feeBaris = snapshot > 0 ? Math.round(snapshot) : cadangan

    const kunci = mode === 'harian' ? `${jam}|${kapal}` : `${jadwal.tanggal}|${kapal}`
    let baris = blok.baris.find((b) => b.kunci === kunci)
    if (!baris) {
      baris = { kunci, tanggal: jadwal.tanggal, jam, kapal, tiket: 0, fee: feeBaris, total: 0 }
      blok.baris.push(baris)
    }

    baris.tiket += 1
    baris.total = baris.tiket * baris.fee
    blok.tiket += 1
    blok.total += baris.fee
  })

  const blok = Array.from(petaBlok.values()).sort((a, b) => a.namaPenyewa.localeCompare(b.namaPenyewa))
  blok.forEach((b) => {
    b.baris.sort((x, y) =>
      mode === 'harian'
        ? x.jam.localeCompare(y.jam) || x.kapal.localeCompare(y.kapal)
        : x.tanggal.localeCompare(y.tanggal) || x.kapal.localeCompare(y.kapal)
    )
    b.total = b.baris.reduce((sum, x) => sum + x.total, 0)
  })

  return {
    blok,
    totalTiket: blok.reduce((sum, b) => sum + b.tiket, 0),
    totalFee: blok.reduce((sum, b) => sum + b.total, 0),
    penyewa: daftarPenyewa
  }
}

/** Rincian penjualan offline untuk Fee Platform (tanpa nama penumpang). */
export type RincianPlatform = {
  jam: string
  kapal: string
  penjual: string
  tiket: number
  fee: number
  total: number
}

export async function muatRincianPlatform(opts: {
  tanggal: string
  operatorId?: string
  jam?: string
  kapal?: string
  /** 'offline' = petugas/agen, 'online' = web. Kosong = semua kanal. */
  kanal?: 'offline' | 'online'
}): Promise<{ baris: RincianPlatform[]; error?: string }> {
  const { tanggal, operatorId, jam, kapal, kanal } = opts
  const daftarPenyewa = await petaFeePenyewa()
  const feePenyewa = new Map(daftarPenyewa.map((p) => [p.id, p]))
  const pakaiSnapshot = await feePesananAda()
  const kolom = [
    'id, is_balita, kanal, petugas_jual',
    pakaiSnapshot ? 'fee_platform' : '',
    'jadwal:jadwal_id (tanggal, jam_berangkat, operator_id, kapal_id, kapal:kapal_id(nama))'
  ]
    .filter(Boolean)
    .join(', ')

  const daftarKanal =
    kanal === 'online' ? ['online'] : kanal === 'offline' ? [...KANAL_OFFLINE] : [...KANAL_FEE_PLATFORM]

  const { data, error } = await supabase
    .from('pesanan')
    .select(kolom)
    .eq('status', 'paid')
    .in('kanal', daftarKanal)
    .eq('jadwal.tanggal', tanggal)

  if (error) return { baris: [], error: 'Gagal memuat rincian: ' + error.message }

  const petaOperatorKapal = await ambilOperatorKapal(((data || []) as any[]).map((p) => p.jadwal?.kapal_id))

  const peta = new Map<string, RincianPlatform>()
  ;((data || []) as any[]).forEach((pesanan) => {
    if (pesanan.is_balita) return
    const jadwal = pesanan.jadwal
    if (!jadwal) return
    const pemilik = pemilikJadwal(jadwal, petaOperatorKapal) || 'tanpa-penyewa'
    if (operatorId && pemilik !== operatorId) return

    const jamPesanan = String(jadwal.jam_berangkat || '00:00').slice(0, 5)
    const namaKapal = String(jadwal.kapal?.nama || 'Kapal').trim() || 'Kapal'
    if (jam && jamPesanan !== jam) return
    if (kapal && namaKapal.toLowerCase() !== kapal.toLowerCase()) return

    const penjual = String(pesanan.petugas_jual || 'Tanpa penjual').trim()
    const snapshot = Number(pesanan.fee_platform || 0)
    // Fee cadangan milik penyewa pemilik jadwal (bukan tarif global).
    const feeMilik = feePenyewa.get(pemilik)
    const online = String(pesanan.kanal || '').toLowerCase() === 'online'
    const cadangan = online ? feeMilik?.online || 0 : feeMilik?.offline || 0
    const feeBaris = snapshot > 0 ? Math.round(snapshot) : cadangan
    const kunci = `${jamPesanan}|${namaKapal}|${penjual}`

    let baris = peta.get(kunci)
    if (!baris) {
      baris = { jam: jamPesanan, kapal: namaKapal, penjual, tiket: 0, fee: feeBaris, total: 0 }
      peta.set(kunci, baris)
    }
    baris.tiket += 1
    baris.total = baris.tiket * baris.fee
  })

  return {
    baris: Array.from(peta.values()).sort(
      (a, b) => a.jam.localeCompare(b.jam) || a.kapal.localeCompare(b.kapal) || a.penjual.localeCompare(b.penjual)
    )
  }
}

/** Bulan "YYYY-MM" yang valid, atau string kosong. */
export function bulanValid(bulan: string | null | undefined): string {
  return parseBulan(bulan) ? String(bulan) : ''
}

// ==================== REKAP NET PENJUALAN (OWNER) ====================
// Format laporan pemilik kapal:
//   Total Penjualan | FEE AGEN A | FEE AGEN B | FEE AGEN C | FEE Platform | Net
//
// Aturan hitung (per tiket DEWASA; balita gratis = 0):
// - Fee AGEN = komisi agen (profiles.fee akun agen), hanya penjualan kanal 'agen'.
//   Nilai dibekukan di `pesanan.fee_agen` saat menjual; kalau kosong (tiket lama)
//   dipakai fee agen yang berlaku sekarang.
// - Fee PLATFORM offline = fee_offline pemilik per tiket, POTONGAN penjualan.
//   Nilainya dibekukan di `pesanan.fee_platform`; kalau kosong dipakai fee
//   penyewa yang berlaku sekarang.
// - Fee PLATFORM online = biaya admin online yang DIBAYAR PEMBELI (menambah
//   harga tiket web), jadi TIDAK memotong net pemilik. Ditampilkan terpisah.
// - Net Penjualan = Total Penjualan - Fee Agen - Fee Platform offline.
// HANYA untuk laporan pemilik kapal (Admin Utama). Laporan agen/petugas tidak
// boleh menampilkan Fee Platform.

export type BarisRekapNet = {
  /** Kunci baris: jam keberangkatan (mode harian) atau tanggal (bulanan). */
  kunci: string
  totalPenjualan: number
  /** Fee agen per nama agen (hanya yang ada penjualannya). */
  feeAgen: { [nama: string]: number }
  totalFeeAgen: number
  totalFeePlatform: number
  net: number
}

export type RekapNetPenjualan = {
  baris: BarisRekapNet[]
  /** Nama kolom agen, urut abjad (termasuk agen tanpa penjualan). */
  agen: string[]
  totalPenjualan: number
  totalFeeAgen: { [nama: string]: number }
  totalFeePlatform: number
  totalNet: number
  /** Fee online yang dibayar pembeli (info, tidak memotong net). */
  feeOnlinePembeli: number
}

export type BarisRekapNetInput = {
  is_balita?: boolean | null
  kanal?: string | null
  harga?: number | null
  jam?: string | null
  petugas_jual?: string | null
  fee_agen?: number | null
  fee_platform?: number | null
}

export function rekapNetPenjualan(
  baris: BarisRekapNetInput[],
  opsi: {
    kunciBaris?: (b: BarisRekapNetInput) => string
    /** Nama penjual yang tampil (agen) dari identitas di `petugas_jual`. */
    namaPenjual: (identitas: string | null | undefined, kanal: string) => string
    /** Fee agen yang berlaku sekarang (cadangan tiket lama tanpa snapshot). */
    feeAgenBawaan?: (nama: string) => number
    /** Fee platform offline pemilik yang berlaku sekarang. */
    feeOfflinePenyewa?: number
    /** Daftar agen yang selalu tampil sebagai kolom (walau 0 penjualan). */
    agen?: string[]
  }
): RekapNetPenjualan {
  const ambilKunci = opsi.kunciBaris || ((b) => String(b.jam || '').slice(0, 5) || '-')
  const petaBaris = new Map<string, BarisRekapNet>()
  const namaAgen = new Set<string>()
  ;(opsi.agen || []).forEach((n) => {
    const nama = String(n || '').trim()
    if (nama) namaAgen.add(nama)
  })

  const totalFeeAgen: { [nama: string]: number } = {}
  let totalPenjualan = 0
  let totalFeePlatform = 0
  let feeOnlinePembeli = 0

  const barisKosong = (kunci: string): BarisRekapNet => ({
    kunci,
    totalPenjualan: 0,
    feeAgen: {},
    totalFeeAgen: 0,
    totalFeePlatform: 0,
    net: 0,
  })

  baris.forEach((b) => {
    if (b.is_balita) return // balita gratis: tidak kena fee
    const kanal = String(b.kanal || '').trim().toLowerCase()
    const online = kanal === 'online'
    const kunci = ambilKunci(b)
    let barisNet = petaBaris.get(kunci)
    if (!barisNet) {
      barisNet = barisKosong(kunci)
      petaBaris.set(kunci, barisNet)
    }

    const harga = Math.max(0, Math.round(Number(b.harga) || 0))
    barisNet.totalPenjualan += harga
    totalPenjualan += harga

    // Fee platform: snapshot pesanan; cadangan = fee penyewa sekarang (offline).
    const snapshotPlatform = Math.max(0, Math.round(Number(b.fee_platform) || 0))
    const feePlatform = snapshotPlatform > 0
      ? snapshotPlatform
      : online
        ? snapshotPlatform
        : Math.max(0, Math.round(Number(opsi.feeOfflinePenyewa) || 0))

    if (online) {
      // Dibayar pembeli di atas harga tiket -> bukan potongan pemilik.
      feeOnlinePembeli += feePlatform
    } else {
      barisNet.totalFeePlatform += feePlatform
      totalFeePlatform += feePlatform
    }

    if (kanal === 'agen') {
      const nama = opsi.namaPenjual(b.petugas_jual, kanal) || 'Agen'
      const snapshotAgen = Math.max(0, Math.round(Number(b.fee_agen) || 0))
      const feeAgen = snapshotAgen > 0
        ? snapshotAgen
        : Math.max(0, Math.round(Number(opsi.feeAgenBawaan?.(nama)) || 0))
      barisNet.feeAgen[nama] = (barisNet.feeAgen[nama] || 0) + feeAgen
      barisNet.totalFeeAgen += feeAgen
      totalFeeAgen[nama] = (totalFeeAgen[nama] || 0) + feeAgen
      namaAgen.add(nama)
    }
  })

  const daftar = Array.from(petaBaris.values())
    .map((b) => ({ ...b, net: b.totalPenjualan - b.totalFeeAgen - b.totalFeePlatform }))
    .sort((a, b) => a.kunci.localeCompare(b.kunci))

  return {
    baris: daftar,
    agen: Array.from(namaAgen).sort((a, b) => a.localeCompare(b)),
    totalPenjualan,
    totalFeeAgen,
    totalFeePlatform,
    totalNet: totalPenjualan - Object.values(totalFeeAgen).reduce((s, x) => s + x, 0) - totalFeePlatform,
    feeOnlinePembeli,
  }
}

/**
 * Peta identitas penjual -> nama & fee dari daftar `profiles`.
 * Dipakai laporan yang butuh kolom FEE AGEN per orang (bulanan, dll) tanpa
 * menyalin ulang logika pencocokan email / nomor HP / nama.
 */
export function petaPenjualProfil(profiles: any[] | null | undefined): {
  namaPenjual: (identitas: string | null | undefined, kanal: string) => string
  feeAgenBawaan: (nama: string) => number
  agen: string[]
} {
  type Info = { nama: string; fee: number; role: string }
  const peta = new Map<string, Info>()

  ;(profiles || []).forEach((p: any) => {
    const nama = String(p.nama || '').trim()
    if (!nama) return
    const info: Info = {
      nama,
      fee: Math.max(0, Math.round(Number(p.fee) || 0)),
      role: String(p.role || '').trim().toLowerCase(),
    }
    if (p.email) peta.set(String(p.email).trim().toLowerCase(), info)
    const digit = String(p.nomor_hp || '').replace(/\D/g, '')
    if (digit) {
      peta.set(digit, info)
      peta.set(digit.replace(/^62/, '0'), info)
      peta.set(digit.replace(/^0/, '62'), info)
      if (digit.length > 9) peta.set(digit.slice(-9), info)
    }
    peta.set(nama.toLowerCase(), info)
  })

  const cari = (identitas: string | null | undefined): Info | null => {
    if (!identitas) return null
    const mentah = String(identitas).trim()
    if (!mentah) return null
    const email = mentah.toLowerCase()
    const langsung = peta.get(email) || peta.get(mentah)
    if (langsung) return langsung

    const tanpaDomain = email.includes('@') ? email.split('@')[0] : email
    const digit = tanpaDomain.replace(/\D/g, '')
    if (digit) {
      const variasi = [digit, digit.replace(/^62/, '0'), digit.replace(/^0/, '62')]
      if (digit.length > 9) variasi.push(digit.slice(-9))
      for (const v of variasi) {
        const ketemu = peta.get(v)
        if (ketemu) return ketemu
      }
    }
    return null
  }

  const agen = Array.from(
    new Set(
      (profiles || [])
        .filter((p: any) => String(p.role || '').trim().toLowerCase() === 'agen')
        .map((p: any) => String(p.nama || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b))

  return {
    namaPenjual: (identitas, kanal) => {
      const ketemu = cari(identitas)
      if (ketemu) return ketemu.nama
      return kanal === 'online' ? 'ONLINE' : 'Agen'
    },
    feeAgenBawaan: (nama) => {
      const kunci = String(nama || '').trim().toLowerCase()
      const ketemu = peta.get(kunci)
      return ketemu && ketemu.role === 'agen' ? ketemu.fee : 0
    },
    agen,
  }
}


// ==================== BIAYA 1 TIKET (FEE AGEN / PLATFORM / NET) ====================
export type BiayaBaris = {
  /** Komisi agen (hanya penjualan kanal 'agen'). */
  feeAgen: number
  /** Potongan platform offline. Penjualan online = 0 (dibayar pembeli). */
  feePlatform: number
  /** Fee online yang dibayar pembeli (info, tidak memotong net pemilik). */
  feeOnlinePembeli: number
  /** Harga tiket dasar - fee agen - fee platform offline. */
  net: number
}

/**
 * Hitung fee & net untuk 1 tiket dewasa. Dipakai semua laporan pemilik supaya
 * angka FEE AGEN / FEE Platform / Net selalu konsisten:
 * - feeAgen: snapshot `pesanan.fee_agen`, cadangan fee agen yang berlaku.
 * - feePlatform: snapshot `pesanan.fee_platform`; tiket lama memakai fee offline
 *   penyewa pemilik jadwal (`feeOffline`). Kanal online TIDAK memotong net.
 * - balita: pemanggil wajib melewati baris balita (fee 0).
 */
export function hitungBiayaBaris(
  baris: BarisRekapNetInput,
  opsi: {
    namaPenjual: (identitas: string | null | undefined, kanal: string) => string
    feeAgenBawaan: (nama: string) => number
    /** Fee offline milik penyewa pemilik jadwal. */
    feeOffline: number
    /** Harga dasar tiket (dibayar pemilik, tanpa fee online). */
    harga: number
  }
): BiayaBaris {
  const kanal = String(baris.kanal || '').trim().toLowerCase()
  const online = kanal === 'online'
  const harga = Math.max(0, Math.round(Number(opsi.harga) || 0))
  const snapshotPlatform = Math.max(0, Math.round(Number(baris.fee_platform) || 0))

  if (online) {
    // Biaya admin online ditambahkan ke harga pembeli, bukan potongan pemilik.
    return { feeAgen: 0, feePlatform: 0, feeOnlinePembeli: snapshotPlatform, net: harga }
  }

  const feePlatform = snapshotPlatform > 0
    ? snapshotPlatform
    : Math.max(0, Math.round(Number(opsi.feeOffline) || 0))

  let feeAgen = 0
  if (kanal === 'agen') {
    const nama = opsi.namaPenjual(baris.petugas_jual, kanal) || 'Agen'
    const snapshotAgen = Math.max(0, Math.round(Number(baris.fee_agen) || 0))
    feeAgen = snapshotAgen > 0
      ? snapshotAgen
      : Math.max(0, Math.round(Number(opsi.feeAgenBawaan(nama)) || 0))
  }

  return {
    feeAgen,
    feePlatform,
    feeOnlinePembeli: 0,
    net: harga - feeAgen - feePlatform,
  }
}

/**
 * Muat peta penjual (nama + fee agen) dari tabel `profiles` untuk laporan
 * petugas / keberangkatan / keuangan yang butuh kolom FEE AGEN.
 * Gagal baca -> peta kosong (laporan tetap tampil, fee agen 0).
 */
export async function muatPetaPenjual(): Promise<ReturnType<typeof petaPenjualProfil>> {
  const { data } = await supabase.from('profiles').select('id, nama, email, nomor_hp, role, fee')
  return petaPenjualProfil(data || [])
}

