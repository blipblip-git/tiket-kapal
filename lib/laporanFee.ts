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
  kelompokMetode,
  petaKodeKota,
  type KelompokBayar
} from './fee'
import { daftarTanggalBulan, parseBulan } from './periode'
import { petaFeePenyewa, type FeePenyewaProfil } from './feePenyewa'
import {
  kategoriBaris,
  kosongPenumpang,
  tambahBaris,
  tambahPenumpang,
  type HitungPenumpang
} from './ringkasanPenumpang'

/**
 * NET yang DICETAK pada laporan.
 *
 * `net` di semua tipe di bawah adalah NET pemilik: SALES − FEE AGEN −
 * FEE PLTFRM − FEE ONLINE. Laporan yang dibuka AGEN / PETUGAS tidak boleh
 * menampilkan FEE PLTFRM, jadi potongan itu juga TIDAK boleh mengurangi angka
 * NET yang mereka lihat — kalau tetap dikurangkan, NET terlihat lebih kecil
 * dari harga − fee agen (pemilik: 315.000 − 5.000 harus 310.000, bukan
 * 307.000). Permintaan pemilik, 7 Des 2026.
 *
 * Aturan yang sama untuk FEE ONLINE (permintaan pemilik, 29 Des 2026): saat
 * saklar "Koneksi Penjualan Online" dimatikan, kolom & angka FEE ONLINE
 * disembunyikan, jadi potongan itu pun tidak boleh mengurangi NET yang
 * tercetak — semua baris harus menjumlah persis seperti yang terlihat.
 * Parameter ke-3 (`tampilkanFeeOnline`, default true = perilaku lama supaya
 * pemanggil lama tidak berubah) mengatur hal itu; nilai `feeOnline` boleh
 * tidak diisi kalau pemanggil yakin kolomnya tidak pernah tersembunyi.
 */
export function netTampil(
  nilai: { net: number; feePlatform: number; feeOnline?: number },
  tampilkanFeePlatform: boolean,
  tampilkanFeeOnline = true
): number {
  let hasil = nilai.net
  if (!tampilkanFeePlatform) hasil += nilai.feePlatform
  if (!tampilkanFeeOnline) hasil += nilai.feeOnline ?? 0
  return hasil
}

export type PenjualFee = {
  id: string
  nama: string
  email: string
  nomor_hp: string
  lokasi: string
  fee: number
  kode: string
}

/**
 * Uang pada SATU metode bayar (CASH / QRIS / LAIN).
 * `bersih` = NET pemilik = penjualan - fee agen - fee platform - fee online.
 *
 * Fee platform dipecah 2 kolom karena sumbernya beda kanal dan TIDAK PERNAH
 * dijumlah: `feePlatform` = tarif offline (petugas/agen), `feeOnline` = tarif
 * web. Keduanya potongan pemilik, jadi keduanya mengurangi `bersih`.
 */
export type KelompokUang = {
  tiket: number
  penjualan: number
  /** Fee agen (komisi penjual). */
  fee: number
  /** Fee platform offline (petugas/agen). */
  feePlatform: number
  /** Fee platform online (web). */
  feeOnline: number
  bersih: number
}

/** Kelompok uang kosong (semua nol). */
export function kelompokUangKosong(): KelompokUang {
  return { tiket: 0, penjualan: 0, fee: 0, feePlatform: 0, feeOnline: 0, bersih: 0 }
}

/** Tambah 1 tiket ke satu kelompok uang. */
function tambahKelompok(
  target: KelompokUang,
  penjualan: number,
  fee: number,
  feePlatform = 0,
  feeOnline = 0
) {
  target.tiket += 1
  target.penjualan += penjualan
  target.fee += fee
  target.feePlatform += feePlatform
  target.feeOnline += feeOnline
  target.bersih = target.penjualan - target.fee - target.feePlatform - target.feeOnline
}

/** Jumlahkan 2 kelompok uang (dipakai untuk total). */
export function gabungKelompok(target: KelompokUang, sumber: KelompokUang) {
  target.tiket += sumber.tiket
  target.penjualan += sumber.penjualan
  target.fee += sumber.fee
  target.feePlatform += sumber.feePlatform
  target.feeOnline += sumber.feeOnline
  target.bersih = target.penjualan - target.fee - target.feePlatform - target.feeOnline
}

export type BarisFee = {
  kunci: string
  tanggal: string
  jam: string
  /** Nama kapal (mode harian). Bulanan digabung per tanggal: lihat kapalList. */
  kapal: string
  /** Semua kapal yang tergabung di baris ini (bulanan dijumlah per tanggal). */
  kapalList: string[]
  tiket: number
  /** Fee 1 tiket pada baris ini (bisa beda antar tiket kalau tarif berubah). */
  fee: number
  /** Total fee seluruh tiket di baris ini. */
  total: number
  /** Total fee platform offline (petugas/agen) di baris ini. */
  feePlatform: number
  /** Total fee platform online (web) di baris ini. */
  feeOnline: number
  /** Total harga tiket dewasa (uang yang dibayar pembeli). */
  penjualan: number
  /** NET = penjualan − fee agen − fee platform − fee online. */
  net: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  /**
   * Komposisi penumpang keberangkatan ini (DEWASA L/P/T + ANAK > 3Th/< 3Th/T).
   * Bayi gratis IKUT dihitung karena tabel laporan menampilkannya.
   */
  penumpang: HitungPenumpang
}

export type BlokFee = {
  penjual: PenjualFee
  baris: BarisFee[]
  tiket: number
  /** Total fee agen (dipakai laporan fee lama). */
  total: number
  /** Total fee platform offline di blok ini. */
  feePlatform: number
  /** Total fee platform online di blok ini. */
  feeOnline: number
  /** Total penjualan = penjualan cash + qris + lain. */
  penjualan: number
  /** NET = penjualan − fee agen − fee platform − fee online. */
  net: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  /** Fee per tiket terendah & tertinggi yang benar-benar dipakai (snapshot). */
  feeMin: number
  feeMax: number
  /** Komposisi penumpang seluruh baris agen ini. */
  penumpang: HitungPenumpang
}

export type HasilLaporanFee = {
  blok: BlokFee[]
  totalTiket: number
  totalFee: number
  /** Total penjualan semua agen (cash + qris + lain) = SALES. */
  totalPenjualan: number
  /** Total fee platform offline (potongan pemilik). */
  totalFeePlatform: number
  /** Total fee platform online (potongan pemilik). */
  totalFeeOnline: number
  /** NET = totalPenjualan − totalFee − totalFeePlatform − totalFeeOnline. */
  totalNet: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  feeMin: number
  feeMax: number
  /**
   * Rentang fee PLATFORM per tiket (snapshot yang benar-benar dipakai), untuk
   * judul kolom "PLTFRM (3.000)" dan catatan kaki.
   */
  feePlatform: { total: number; min: number; max: number }
  /** Rentang fee platform ONLINE per tiket (0 kalau tidak ada penjualan web). */
  feeOnline: { total: number; min: number; max: number }
  /** Tiket yang penjualnya tidak dikenali (mis. akun agen sudah dihapus). */
  tiketTanpaPenjual: number
  /** Komposisi penumpang seluruh laporan (semua agen). */
  penumpang: HitungPenumpang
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

/**
 * Semua bentuk identitas satu profil: nama, email, dan nomor HP beserta
 * variasinya (0811…, 62811…, 811…, 9 digit terakhir).
 *
 * DIEKSPOR karena dipakai juga oleh `/agen/laporan` (Laporan Penjualan agen).
 * Kolom `pesanan.petugas_jual` TIDAK SELALU berisi email: form jual agen menulis
 * `profile.nomor_hp || profile.email`, sedangkan form petugas menulis
 * `profile.nomor_hp || profile.email || profile.nama`. Jadi laporan yang hanya
 * menyaring email akan kosong untuk semua agen yang punya nomor HP.
 */
export function identitasProfil(p: {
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

/**
 * Saring baris pesanan dengan identitas penjual (nama / email / nomor HP).
 * Diekspor supaya `/agen/laporan` memakai aturan yang SAMA dengan Laporan Fee.
 */
export function cocokPenjual(petugasJual: string | null, identitas: Set<string>): boolean {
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
  /** true = ANAK (> 3 th): bayar penuh & punya kursi sendiri. */
  is_anak?: boolean | null
  /** 'L' / 'P' dari form penjualan (kosong untuk data lama & bayi). */
  jenis_kelamin?: string | null
  petugas_jual: string | null
  kanal: string | null
  fee_agen?: number | null
  fee_platform?: number | null
  /** Baris pembayaran tiket (metode = cash / cash_loket / simulasi_online). */
  pembayaran?: { metode: string | null }[] | { metode: string | null } | null
  jadwal: {
    tanggal: string | null
    jam_berangkat: string | null
    rute_asal: string | null
    operator_id: string | null
    kapal_id: string | null
    harga?: number | null
    kapal?: { nama: string | null } | null
  } | null
}

/** Ambil metode bayar dari relasi `pembayaran` (array atau objek tunggal). */
function metodePesanan(pembayaran: BarisPesananFee['pembayaran']): string {
  if (Array.isArray(pembayaran)) return String(pembayaran[0]?.metode || '')
  return String((pembayaran as { metode?: string | null } | null)?.metode || '')
}

export async function muatLaporanFee(opts: OpsiLaporanFee): Promise<HasilLaporanFee> {
  const { profile, mode, tanggal, bulan, sayaSendiri, lokasi } = opts
  const kosong: HasilLaporanFee = {
    blok: [],
    totalTiket: 0,
    totalFee: 0,
    totalPenjualan: 0,
    totalFeePlatform: 0,
    totalFeeOnline: 0,
    totalNet: 0,
    cash: kelompokUangKosong(),
    qris: kelompokUangKosong(),
    lain: kelompokUangKosong(),
    feeMin: 0,
    feeMax: 0,
    feePlatform: { total: 0, min: 0, max: 0 },
    feeOnline: { total: 0, min: 0, max: 0 },
    tiketTanpaPenjual: 0,
    penumpang: kosongPenumpang()
  }

  const penjualList = await muatPenjualFee({ profile, lokasi, sayaSendiri })
  if (penjualList.length === 0) return kosong

  const pakaiSnapshot = await feePesananAda()
  // Tarif platform MILIK PENYEWA pemilik jadwal (bukan tarif global): dipakai
  // sebagai cadangan tiket lama yang belum punya snapshot fee_platform.
  const daftarPenyewa = await petaFeePenyewa()
  const feePenyewa = new Map(daftarPenyewa.map((p) => [p.id, p]))

  // `!inner` WAJIB: di PostgREST, filter `jadwal.tanggal` pada embed tanpa
  // `!inner` hanya mengosongkan objek jadwal (left join) — baris induk tetap
  // terambil semua. Dengan `!inner` penyaringan benar-benar dilakukan di SQL,
  // jadi laporan tidak menyeret seluruh riwayat pesanan (batas 1000 baris
  // PostgREST bisa memotong data tanpa error).
  const kolom = [
    'id, is_balita, is_anak, jenis_kelamin, kanal, petugas_jual',
    pakaiSnapshot ? 'fee_agen, fee_platform' : '',
    'jadwal:jadwal_id!inner (tanggal, jam_berangkat, rute_asal, operator_id, kapal_id, harga, kapal:kapal_id(nama))',
    'pembayaran:pembayaran (metode)'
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
    petaBlok.set(p.id, {
      penjual: p,
      baris: [],
      tiket: 0,
      total: 0,
      feePlatform: 0,
      feeOnline: 0,
      penjualan: 0,
      net: 0,
      cash: kelompokUangKosong(),
      qris: kelompokUangKosong(),
      lain: kelompokUangKosong(),
      feeMin: 0,
      feeMax: 0,
      penumpang: kosongPenumpang()
    })
  })

  let tiketTanpaPenjual = 0
  // Rentang fee platform (offline & online) yang benar-benar dipakai.
  const infoPlatform = { total: 0, min: 0, max: 0 }
  const infoOnline = { total: 0, min: 0, max: 0 }

  ;((data || []) as unknown as BarisPesananFee[]).forEach((pesanan) => {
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
    const harga = Math.max(0, Math.round(Number(jadwal.harga || 0)))
    // Dua domain uang: CASH (tunai di agen) & QRIS (non-tunai). Tiket tanpa
    // baris pembayaran masuk LAIN, tidak dipaksa jadi CASH.
    const kelompok: KelompokBayar = kelompokMetode(metodePesanan(pesanan.pembayaran))

    // Fee platform: snapshot saat menjual; tiket lama memakai tarif penyewa
    // pemilik jadwal sesuai kanal tiket. Offline & online TIDAK PERNAH
    // dijumlah — satu tiket hanya kena salah satunya.
    const online = String(pesanan.kanal || '').trim().toLowerCase() === 'online'
    const snapshotPlatform = Math.max(0, Math.round(Number(pesanan.fee_platform || 0)))
    const tarifPenyewa = feePenyewa.get(String(pemilik || ''))
    const feePlatformTiket =
      snapshotPlatform > 0
        ? snapshotPlatform
        : online
          ? tarifPenyewa?.online || 0
          : tarifPenyewa?.offline || 0
    const feePlatformOffline = online ? 0 : feePlatformTiket
    const feeOnlineTiket = online ? feePlatformTiket : 0

    // Harian: per jam + kapal. Bulanan: per tanggal (kapal dijumlah, daftarnya
    // disimpan di kapalList) supaya tabel bulanan tetap ringkas.
    const kunci = mode === 'harian' ? `${jam}|${kapal}` : jadwal.tanggal
    let baris = blok.baris.find((b) => b.kunci === kunci)
    if (!baris) {
      baris = {
        kunci,
        tanggal: jadwal.tanggal,
        jam,
        kapal,
        kapalList: [],
        tiket: 0,
        fee: feeBaris,
        total: 0,
        feePlatform: 0,
        feeOnline: 0,
        penjualan: 0,
        net: 0,
        cash: kelompokUangKosong(),
        qris: kelompokUangKosong(),
        lain: kelompokUangKosong(),
        penumpang: kosongPenumpang()
      }
      blok.baris.push(baris)
    }
    if (kapal && !baris.kapalList.includes(kapal)) baris.kapalList.push(kapal)

    // Komposisi penumpang dihitung untuk SEMUA tiket (bayi gratis ikut),
    // supaya kolom DEWASA/ANAK sama dengan laporan admin/petugas.
    tambahBaris(baris.penumpang, pesanan)

    // Balita gratis: tidak kena fee, jadi tidak menambah angka uang.
    if (pesanan.is_balita) return

    const kelompokBaris = kelompok === 'cash' ? baris.cash : kelompok === 'qris' ? baris.qris : baris.lain
    const kelompokBlok = kelompok === 'cash' ? blok.cash : kelompok === 'qris' ? blok.qris : blok.lain

    baris.tiket += 1
    baris.penjualan += harga
    baris.fee = feeBaris
    tambahKelompok(kelompokBaris, harga, feeBaris, feePlatformOffline, feeOnlineTiket)

    blok.tiket += 1
    blok.penjualan += harga
    blok.total += feeBaris
    tambahKelompok(kelompokBlok, harga, feeBaris, feePlatformOffline, feeOnlineTiket)

    // Fee bisa berubah di tengah periode (snapshot), jadi rentangnya dicatat.
    blok.feeMin = blok.feeMin > 0 ? Math.min(blok.feeMin, feeBaris) : feeBaris
    blok.feeMax = Math.max(blok.feeMax, feeBaris)

    // Rentang tarif platform dipakai judul kolom "PLTFRM (3.000)" / "ONLINE".
    if (feePlatformTiket > 0) {
      const info = online ? infoOnline : infoPlatform
      info.total += feePlatformTiket
      info.min = info.min > 0 ? Math.min(info.min, feePlatformTiket) : feePlatformTiket
      info.max = Math.max(info.max, feePlatformTiket)
    }
  })

  // Baris yang hanya berisi bayi gratis (tiket 0) tidak ditampilkan: tabel fee
  // menghitung uang, bukan orang. Kalau tidak dibuang, muncul baris dengan
  // TIKET 0 dan NET 0 yang terlihat seperti data rusak.
  petaBlok.forEach((b) => {
    b.baris = b.baris.filter((x) => x.tiket > 0)
  })

  const blok = Array.from(petaBlok.values())
    .filter((b) => b.baris.length > 0)
    .sort((a, b) => a.penjual.nama.localeCompare(b.penjual.nama))

  blok.forEach((b) => {
    // Total penumpang agen = jumlah baris yang tampil, supaya subtotal di
    // kepala blok selalu sama dengan jumlah kolom DEWASA/ANAK di tabelnya.
    b.penumpang = b.baris.reduce((acc, x) => tambahPenumpang(acc, x.penumpang), kosongPenumpang())
    b.baris.sort((x, y) =>
      mode === 'harian'
        ? x.jam.localeCompare(y.jam) || x.kapal.localeCompare(y.kapal)
        : x.tanggal.localeCompare(y.tanggal) || x.kapal.localeCompare(y.kapal)
    )
    // Baris & blok dihitung ulang dari kelompok uang, supaya CASH + QRIS + LAIN
    // selalu sama dengan totalnya, dan NET selalu = SALES − AGEN − PLTFRM − ONLINE.
    b.baris.forEach((x) => {
      x.total = x.cash.fee + x.qris.fee + x.lain.fee
      x.feePlatform = x.cash.feePlatform + x.qris.feePlatform + x.lain.feePlatform
      x.feeOnline = x.cash.feeOnline + x.qris.feeOnline + x.lain.feeOnline
      x.penjualan = x.cash.penjualan + x.qris.penjualan + x.lain.penjualan
      x.net = x.penjualan - x.total - x.feePlatform - x.feeOnline
    })
    b.total = b.cash.fee + b.qris.fee + b.lain.fee
    b.feePlatform = b.cash.feePlatform + b.qris.feePlatform + b.lain.feePlatform
    b.feeOnline = b.cash.feeOnline + b.qris.feeOnline + b.lain.feeOnline
    b.penjualan = b.cash.penjualan + b.qris.penjualan + b.lain.penjualan
    b.net = b.penjualan - b.total - b.feePlatform - b.feeOnline
  })

  // Total seluruh agen (dipakai baris "TOTAL SEMUA AGEN").
  const total = {
    cash: kelompokUangKosong(),
    qris: kelompokUangKosong(),
    lain: kelompokUangKosong(),
    feeMin: 0,
    feeMax: 0
  }
  blok.forEach((b) => {
    gabungKelompok(total.cash, b.cash)
    gabungKelompok(total.qris, b.qris)
    gabungKelompok(total.lain, b.lain)
    total.feeMin = total.feeMin > 0 ? Math.min(total.feeMin, b.feeMin) : b.feeMin
    total.feeMax = Math.max(total.feeMax, b.feeMax)
  })

  return {
    blok,
    totalTiket: blok.reduce((sum, b) => sum + b.tiket, 0),
    totalFee: blok.reduce((sum, b) => sum + b.total, 0),
    totalPenjualan: blok.reduce((sum, b) => sum + b.penjualan, 0),
    totalFeePlatform: blok.reduce((sum, b) => sum + b.feePlatform, 0),
    totalFeeOnline: blok.reduce((sum, b) => sum + b.feeOnline, 0),
    totalNet: blok.reduce((sum, b) => sum + b.net, 0),
    cash: total.cash,
    qris: total.qris,
    lain: total.lain,
    feeMin: total.feeMin,
    feeMax: total.feeMax,
    feePlatform: infoPlatform,
    feeOnline: infoOnline,
    tiketTanpaPenjual,
    penumpang: blok.reduce((acc, b) => tambahPenumpang(acc, b.penumpang), kosongPenumpang())
  }
}


// ==================== REKAP SEMUA DAERAH ====================
/** Satu baris rekap daerah (seluruh agen di daerah itu digabung). */
export type BarisDaerahFee = {
  lokasi: string
  /** Kode daerah, mis. TRK / NNK. */
  kode: string
  /** Jumlah agen yang benar-benar menjual pada periode ini. */
  agen: number
  tiket: number
  /** SALES = total harga jadwal (harga pemilik). */
  penjualan: number
  /** Total fee agen. */
  feeAgen: number
  /** Total fee platform offline. */
  feePlatform: number
  /** Total fee platform online. */
  feeOnline: number
  /** NET = penjualan − feeAgen − feePlatform − feeOnline. */
  net: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  feeMin: number
  feeMax: number
  /** Komposisi penumpang daerah ini. */
  penumpang: HitungPenumpang
}

/**
 * Satu baris rekap PER TANGGAL (semua daerah/agen digabung untuk tanggal itu).
 * Dipakai mode Bulanan Rekap Semua Daerah: satu baris = satu tanggal, bukan
 * satu baris = satu daerah.
 */
export type BarisTanggalFee = {
  /** Tanggal YYYY-MM-DD. */
  tanggal: string
  /** Jumlah agen yang benar-benar menjual pada tanggal itu. */
  agen: number
  tiket: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  /** Total fee agen. */
  fee: number
  /** Total fee platform offline. */
  feePlatform: number
  /** Total fee platform online. */
  feeOnline: number
  /** NET = penjualan − fee − feePlatform − feeOnline. */
  net: number
  /** Komposisi penumpang tanggal ini (DEWASA L/P/T + ANAK > 3Th/< 3Th/T). */
  penumpang: HitungPenumpang
}

export type HasilDaerahFee = {
  baris: BarisDaerahFee[]
  /** Rekap per tanggal seluruh daerah (dipakai mode bulanan). */
  perTanggal: BarisTanggalFee[]
  agen: number
  tiket: number
  penjualan: number
  feeAgen: number
  feePlatform: number
  feeOnline: number
  net: number
  cash: KelompokUang
  qris: KelompokUang
  lain: KelompokUang
  feeMin: number
  feeMax: number
  feePlatformTarif: { total: number; min: number; max: number }
  feeOnlineTarif: { total: number; min: number; max: number }
  tiketTanpaPenjual: number
  /** Komposisi penumpang seluruh daerah (untuk kotak TOTAL PENUMPANG). */
  penumpang: HitungPenumpang
  error?: string
}

/**
 * Rekap fee SEMUA daerah milik penyewa dalam satu periode.
 *
 * Tiap daerah tetap dihitung lewat `muatLaporanFee` supaya aturan CASH/QRIS,
 * snapshot fee, dan pencocokan penjual tidak ditulis dua kali. Jumlah daerah
 * agen biasanya sedikit (5-10), jadi satu query per daerah masih ringan.
 */
export async function muatLaporanFeeDaerah(opts: {
  profile: Profile
  mode: 'harian' | 'bulanan'
  tanggal?: string
  bulan?: string
}): Promise<HasilDaerahFee> {
  const { profile, mode, tanggal, bulan } = opts
  const kosong: HasilDaerahFee = {
    baris: [],
    perTanggal: [],
    agen: 0,
    tiket: 0,
    penjualan: 0,
    feeAgen: 0,
    feePlatform: 0,
    feeOnline: 0,
    net: 0,
    cash: kelompokUangKosong(),
    qris: kelompokUangKosong(),
    lain: kelompokUangKosong(),
    feeMin: 0,
    feeMax: 0,
    feePlatformTarif: { total: 0, min: 0, max: 0 },
    feeOnlineTarif: { total: 0, min: 0, max: 0 },
    tiketTanpaPenjual: 0,
    penumpang: kosongPenumpang()
  }

  const lokasiList = await muatLokasiAgen(profile)
  if (lokasiList.length === 0) return kosong

  const petaKota = await petaKodeKota()
  const hasilList = await Promise.all(
    lokasiList.map((lokasi) => muatLaporanFee({ profile, mode, tanggal, bulan, lokasi }))
  )

  const galat = hasilList.find((h) => h.error)?.error
  const total = {
    agen: 0,
    tiket: 0,
    penjualan: 0,
    feeAgen: 0,
    feePlatform: 0,
    feeOnline: 0,
    net: 0,
    cash: kelompokUangKosong(),
    qris: kelompokUangKosong(),
    lain: kelompokUangKosong(),
    feeMin: 0,
    feeMax: 0,
    platform: { total: 0, min: 0, max: 0 },
    online: { total: 0, min: 0, max: 0 },
    tanpaPenjual: 0,
    penumpang: kosongPenumpang()
  }

  const baris: BarisDaerahFee[] = []
  hasilList.forEach((hasil, idx) => {
    const lokasi = lokasiList[idx]
    baris.push({
      lokasi,
      kode: kodeUntukLokasi(lokasi, petaKota),
      agen: hasil.blok.length,
      tiket: hasil.totalTiket,
      penjualan: hasil.totalPenjualan,
      feeAgen: hasil.totalFee,
      feePlatform: hasil.totalFeePlatform,
      feeOnline: hasil.totalFeeOnline,
      net: hasil.totalNet,
      cash: hasil.cash,
      qris: hasil.qris,
      lain: hasil.lain,
      feeMin: hasil.feeMin,
      feeMax: hasil.feeMax,
      penumpang: hasil.penumpang
    })

    total.agen += hasil.blok.length
    total.penumpang = tambahPenumpang(total.penumpang, hasil.penumpang)
    total.tiket += hasil.totalTiket
    total.penjualan += hasil.totalPenjualan
    total.feeAgen += hasil.totalFee
    total.feePlatform += hasil.totalFeePlatform
    total.feeOnline += hasil.totalFeeOnline
    total.net += hasil.totalNet
    gabungKelompok(total.cash, hasil.cash)
    gabungKelompok(total.qris, hasil.qris)
    gabungKelompok(total.lain, hasil.lain)
    total.tanpaPenjual += hasil.tiketTanpaPenjual
    total.platform.total += hasil.feePlatform.total
    if (hasil.feePlatform.min > 0)
      total.platform.min =
        total.platform.min > 0 ? Math.min(total.platform.min, hasil.feePlatform.min) : hasil.feePlatform.min
    total.platform.max = Math.max(total.platform.max, hasil.feePlatform.max)
    total.online.total += hasil.feeOnline.total
    if (hasil.feeOnline.min > 0)
      total.online.min =
        total.online.min > 0 ? Math.min(total.online.min, hasil.feeOnline.min) : hasil.feeOnline.min
    total.online.max = Math.max(total.online.max, hasil.feeOnline.max)
    if (hasil.feeMin > 0) total.feeMin = total.feeMin > 0 ? Math.min(total.feeMin, hasil.feeMin) : hasil.feeMin
    total.feeMax = Math.max(total.feeMax, hasil.feeMax)
  })

  // Daerah tanpa penjualan tetap ditampilkan di urutan akhir (tiket 0), supaya
  // admin tahu daerah itu memang kosong dan bukan tidak terbaca.
  baris.sort((a, b) => b.tiket - a.tiket || a.lokasi.localeCompare(b.lokasi))

  // ---- Rekap PER TANGGAL (mode bulanan) ----
  // Semua baris milik semua daerah dijumlah per tanggal. Penggabungan dilakukan
  // di sini (bukan mengandalkan bentuk `blok.baris`) supaya hasilnya SELALU satu
  // baris per tanggal, berapa pun granularitas baris dari muatLaporanFee
  // (per jam / per kapal / per tanggal).
  const petaTanggal = new Map<string, BarisTanggalFee & { penjual: Set<string> }>()
  hasilList.forEach((hasil) => {
    hasil.blok.forEach((b) => {
      b.baris.forEach((x) => {
        let rekap = petaTanggal.get(x.tanggal)
        if (!rekap) {
          rekap = {
            tanggal: x.tanggal,
            agen: 0,
            tiket: 0,
            cash: kelompokUangKosong(),
            qris: kelompokUangKosong(),
            lain: kelompokUangKosong(),
            fee: 0,
            feePlatform: 0,
            feeOnline: 0,
            net: 0,
            penumpang: kosongPenumpang(),
            penjual: new Set<string>()
          }
          petaTanggal.set(x.tanggal, rekap)
        }
        rekap.penjual.add(b.penjual.id)
        rekap.tiket += x.tiket
        rekap.penumpang = tambahPenumpang(rekap.penumpang, x.penumpang)
        gabungKelompok(rekap.cash, x.cash)
        gabungKelompok(rekap.qris, x.qris)
        gabungKelompok(rekap.lain, x.lain)
        rekap.fee += x.total
        rekap.feePlatform += x.feePlatform
        rekap.feeOnline += x.feeOnline
        rekap.net += x.net
      })
    })
  })

  const perTanggal: BarisTanggalFee[] = Array.from(petaTanggal.values())
    .map((r) => ({
      tanggal: r.tanggal,
      agen: r.penjual.size,
      tiket: r.tiket,
      cash: r.cash,
      qris: r.qris,
      lain: r.lain,
      fee: r.fee,
      feePlatform: r.feePlatform,
      feeOnline: r.feeOnline,
      net: r.net,
      penumpang: r.penumpang
    }))
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal))

  return {
    baris,
    perTanggal,
    agen: total.agen,
    tiket: total.tiket,
    penjualan: total.penjualan,
    feeAgen: total.feeAgen,
    feePlatform: total.feePlatform,
    feeOnline: total.feeOnline,
    net: total.net,
    cash: total.cash,
    qris: total.qris,
    lain: total.lain,
    feeMin: total.feeMin,
    feeMax: total.feeMax,
    feePlatformTarif: total.platform,
    feeOnlineTarif: total.online,
    tiketTanpaPenjual: total.tanpaPenjual,
    penumpang: total.penumpang,
    error: galat
  }
}

// ==================== RINCIAN PER TIKET (AGEN) ====================
export type RincianFee = {
  id: string
  nama_penumpang: string
  kursi: string
  kode_tiket: string
  /** Metode bayar mentah dari tabel pembayaran ('' kalau tidak ada). */
  metode: string
  /** CASH / QRIS / LAIN (aturan sama dengan laporan fee). */
  kelompok: KelompokBayar
  /** Harga tiket = uang yang dibayar pembeli. */
  harga: number
  /** Fee agen untuk tiket ini (snapshot kalau ada, kalau tidak tarif profil). */
  fee: number
  /** Fee platform offline (potongan pemilik). */
  feePlatform: number
  /** Fee platform online (potongan pemilik; 0 untuk kanal agen). */
  feeOnline: number
  /** NET = harga − fee − feePlatform − feeOnline. */
  net: number
  /** 'L' / 'P' dari form penjualan (kosong untuk data lama). */
  jenis_kelamin: string | null
  /** true = ANAK (> 3 th): bayar penuh, kursi sendiri (kode ANK-). */
  is_anak: boolean
}

export async function muatRincianFee(opts: {
  penjual: PenjualFee
  tanggal: string
  jam?: string
  kapal?: string
}): Promise<{ baris: RincianFee[]; penumpang: HitungPenumpang; error?: string }> {
  const { penjual, tanggal, jam, kapal } = opts
  const identitas = identitasProfil(penjual)
  const pakaiSnapshot = await feePesananAda()
  const daftarPenyewa = await petaFeePenyewa()
  const feePenyewa = new Map(daftarPenyewa.map((p) => [p.id, p]))

  const { data, error } = await supabase
    .from('pesanan')
    .select(
      `
      id, nama_penumpang, kode_tiket, is_balita, is_anak, jenis_kelamin, petugas_jual, created_at,
      ${pakaiSnapshot ? 'fee_agen, fee_platform,' : ''}
      jadwal:jadwal_id!inner (tanggal, jam_berangkat, kapal_id, operator_id, harga, kapal:kapal_id(nama)),
      kursi:kursi_id (nomor_kursi),
      pembayaran:pembayaran (metode)
    `
    )
    .eq('status', 'paid')
    .eq('kanal', 'agen')
    .eq('jadwal.tanggal', tanggal)
    .order('created_at', { ascending: true })

  if (error)
    return { baris: [], penumpang: kosongPenumpang(), error: 'Gagal memuat rincian: ' + error.message }

  const baris: RincianFee[] = []
  // Komposisi penumpang dihitung dari SEMUA tiket yang cocok (bayi gratis ikut)
  // untuk kotak TOTAL PENUMPANG di cetakan; tabelnya sendiri hanya tiket
  // berbayar karena kolom uangnya tidak berlaku untuk bayi.
  const penumpang = kosongPenumpang()
  ;(data || []).forEach((item: any) => {
    if (!cocokPenjual(item.petugas_jual, identitas)) return
    const jamPesanan = String(item.jadwal?.jam_berangkat || '').slice(0, 5)
    const namaKapal = String(item.jadwal?.kapal?.nama || 'Kapal').trim()
    if (jam && jamPesanan !== jam) return
    if (kapal && namaKapal.toLowerCase() !== kapal.toLowerCase()) return

    tambahBaris(penumpang, item)
    if (item.is_balita) return

    // Kosong = tidak ada baris pembayaran. Jangan dianggap CASH, karena uangnya
    // tidak diketahui masuk tunai atau tidak.
    let metode = ''
    if (Array.isArray(item.pembayaran) && item.pembayaran.length > 0)
      metode = String(item.pembayaran[0].metode || '')
    else if (item.pembayaran?.metode) metode = String(item.pembayaran.metode)

    const snapshot = Number(item.fee_agen || 0)
    const harga = Math.max(0, Math.round(Number(item.jadwal?.harga || 0)))
    const snapshotPlatform = Math.max(0, Math.round(Number(item.fee_platform || 0)))
    // Rincian ini selalu kanal agen -> fee platform OFFLINE (online tidak
    // pernah ditambahkan, karena kanal online tidak masuk laporan agen).
    const tarifPenyewa = feePenyewa.get(String(item.jadwal?.operator_id || ''))
    const feePlatform = snapshotPlatform > 0 ? snapshotPlatform : tarifPenyewa?.offline || 0
    const fee = snapshot > 0 ? Math.round(snapshot) : penjual.fee

    // Kategori penumpang per tiket (untuk kolom DEWASA/ANAK di rincian).
    // Bayi tidak pernah sampai di sini (baris balita dilewati di atas), jadi
    // cukup dewasa (L/P) atau anak > 3 th.
    const isAnak = kategoriBaris(item) === 'anak'

    baris.push({
      id: item.id,
      nama_penumpang: item.nama_penumpang,
      kursi: item.kursi?.nomor_kursi || '-',
      kode_tiket: item.kode_tiket,
      metode,
      kelompok: kelompokMetode(metode),
      harga,
      fee,
      feePlatform,
      feeOnline: 0,
      net: harga - fee - feePlatform,
      jenis_kelamin: item.jenis_kelamin || null,
      is_anak: isAnak
    })
  })

  return { baris, penumpang }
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
    'jadwal:jadwal_id!inner (tanggal, jam_berangkat, rute_asal, operator_id, kapal_id, kapal:kapal_id(nama))'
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
    'jadwal:jadwal_id!inner (tanggal, jam_berangkat, operator_id, kapal_id, kapal:kapal_id(nama))'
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
// - SALES = harga jadwal (harga milik pemilik). BUKAN total_bayar pembeli.
// - Fee AGEN = komisi agen (profiles.fee akun agen), hanya penjualan kanal 'agen'.
//   Nilai dibekukan di `pesanan.fee_agen` saat menjual; kalau kosong (tiket lama)
//   dipakai fee agen yang berlaku sekarang.
// - Fee PLTFRM = fee platform OFFLINE pemilik per tiket (petugas/agen),
//   POTONGAN penjualan. Dibekukan di `pesanan.fee_platform`; kalau kosong
//   dipakai fee penyewa yang berlaku sekarang.
// - Fee ONLINE = fee platform ONLINE pemilik per tiket (kanal web), juga
//   POTONGAN penjualan pemilik. Satu tiket hanya kena salah satu tarif.
// - NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE (REAL maupun DEMO).
// HANYA untuk laporan pemilik kapal (Admin Utama). Laporan agen/petugas tidak
// boleh menampilkan Fee Platform.

export type BarisRekapNet = {
  /** Kunci baris: jam keberangkatan (mode harian) atau tanggal (bulanan). */
  kunci: string
  totalPenjualan: number
  /** Fee agen per nama agen (hanya yang ada penjualannya). */
  feeAgen: { [nama: string]: number }
  totalFeeAgen: number
  /** Fee platform OFFLINE (potongan pemilik). */
  totalFeePlatform: number
  /** Fee platform ONLINE (potongan pemilik, kanal web). */
  totalFeeOnline: number
  net: number
}

export type RekapNetPenjualan = {
  baris: BarisRekapNet[]
  /** Nama kolom agen, urut abjad (termasuk agen tanpa penjualan). */
  agen: string[]
  totalPenjualan: number
  totalFeeAgen: { [nama: string]: number }
  totalFeePlatform: number
  totalFeeOnline: number
  totalNet: number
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
    /** Fee platform online pemilik yang berlaku sekarang (kanal web). */
    feeOnlinePenyewa?: number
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
  let totalFeeOnline = 0

  const barisKosong = (kunci: string): BarisRekapNet => ({
    kunci,
    totalPenjualan: 0,
    feeAgen: {},
    totalFeeAgen: 0,
    totalFeePlatform: 0,
    totalFeeOnline: 0,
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

    // Fee platform per kanal — TIDAK PERNAH dijumlah antar kanal:
    // offline -> FEE PLTFRM, online -> FEE ONLINE. Keduanya potongan pemilik.
    // Tiket lama tanpa snapshot memakai tarif penyewa yang berlaku sekarang.
    const snapshotPlatform = Math.max(0, Math.round(Number(b.fee_platform) || 0))
    const feePlatform = online
      ? snapshotPlatform > 0
        ? snapshotPlatform
        : Math.max(0, Math.round(Number(opsi.feeOnlinePenyewa) || 0))
      : snapshotPlatform > 0
        ? snapshotPlatform
        : Math.max(0, Math.round(Number(opsi.feeOfflinePenyewa) || 0))

    if (online) {
      barisNet.totalFeeOnline += feePlatform
      totalFeeOnline += feePlatform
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
    .map((b) => ({
      ...b,
      net: b.totalPenjualan - b.totalFeeAgen - b.totalFeePlatform - b.totalFeeOnline,
    }))
    .sort((a, b) => a.kunci.localeCompare(b.kunci))

  const totalFeeAgenSemua = Object.values(totalFeeAgen).reduce((s, x) => s + x, 0)

  return {
    baris: daftar,
    agen: Array.from(namaAgen).sort((a, b) => a.localeCompare(b)),
    totalPenjualan,
    totalFeeAgen,
    totalFeePlatform,
    totalFeeOnline,
    totalNet: totalPenjualan - totalFeeAgenSemua - totalFeePlatform - totalFeeOnline,
  }
}

/**
 * Peta identitas penjual -> nama & fee dari daftar `profiles`.
 * Dipakai laporan yang butuh kolom FEE AGEN per orang (bulanan, dll) tanpa
 * menyalin ulang logika pencocokan email / nomor HP / nama.
 */
export function petaPenjualProfil(profiles: unknown[] | null | undefined): {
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
  /** Fee platform offline (petugas/agen). 0 untuk penjualan online. */
  feePlatform: number
  /** Fee platform online (web). 0 untuk penjualan offline. */
  feeOnline: number
  /** SALES − fee agen − fee platform offline − fee online. */
  net: number
}

/**
 * Hitung fee & net untuk 1 tiket dewasa. Dipakai semua laporan pemilik supaya
 * angka FEE AGEN / FEE PLTFRM / FEE ONLINE / NET selalu konsisten:
 * - feeAgen: snapshot `pesanan.fee_agen`, cadangan fee agen yang berlaku.
 * - feePlatform: snapshot `pesanan.fee_platform` untuk kanal offline; tiket
 *   lama memakai fee offline penyewa pemilik jadwal.
 * - feeOnline: snapshot `pesanan.fee_platform` untuk kanal online; tiket lama
 *   memakai fee online penyewa. Offline & online tidak pernah dijumlah.
 * - net = harga − feeAgen − feePlatform − feeOnline (potongan nyata pemilik).
 * - balita: pemanggil wajib melewati baris balita (fee 0).
 */
export function hitungBiayaBaris(
  baris: BarisRekapNetInput,
  opsi: {
    namaPenjual: (identitas: string | null | undefined, kanal: string) => string
    feeAgenBawaan: (nama: string) => number
    /** Fee offline milik penyewa pemilik jadwal. */
    feeOffline: number
    /** Fee online milik penyewa pemilik jadwal (kanal web). */
    feeOnline?: number
    /** Harga dasar tiket (harga pemilik, tanpa biaya admin pembeli). */
    harga: number
  }
): BiayaBaris {
  const kanal = String(baris.kanal || '').trim().toLowerCase()
  const online = kanal === 'online'
  const harga = Math.max(0, Math.round(Number(opsi.harga) || 0))
  const snapshotPlatform = Math.max(0, Math.round(Number(baris.fee_platform) || 0))

  if (online) {
    // Kanal web: hanya tarif online, dan tetap memotong NET pemilik.
    const feeOnline =
      snapshotPlatform > 0 ? snapshotPlatform : Math.max(0, Math.round(Number(opsi.feeOnline) || 0))
    return { feeAgen: 0, feePlatform: 0, feeOnline, net: harga - feeOnline }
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
    feeOnline: 0,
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

