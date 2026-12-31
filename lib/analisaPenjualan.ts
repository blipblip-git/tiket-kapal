// lib/analisaPenjualan.ts
// Data + perhitungan untuk Laporan Analisa Penjualan (harian, bulanan, kapal).
//
// Aturan yang sama dengan laporan lain:
// - Hanya pesanan berstatus 'paid'.
// - Balita tidak menambah pendapatan (harga dianggap 0) dan tidak dihitung tiket.
// - Data selalu disaring per operator/penyewa; jadwal lama yang operator_id-nya
//   NULL tetap dikenali dari pemilik kapal (lib/tenant.ts).
import { supabase, type Profile } from './supabase'
import { idOperator, cocokOperator, ambilOperatorKapal } from './tenant'
import { muatRutePemilik, ujungRute } from './rute'
import { urutkanLokasi } from './lokasi'
import { daftarTanggalBulan } from './periode'
import { kodeDaerah } from './fee'

export type KategoriAnalisaKey =
  | 'online'
  | 'agen'
  | 'loket_petugas'
  | 'lainnya'

type DefinisiKategori = {
  key: KategoriAnalisaKey
  label: string
  kanal: string[]
}

// Semua kanal penjualan harus masuk ke salah satu kategori supaya total
// laporan selalu sama dengan total penjualan sebenarnya.
//
// Kategori KEBERANGKATAN (SEMUA) DIHAPUS (permintaan pemilik, 31 Des 2026):
// kanal 'keberangkatan' sudah tidak dipakai lagi (tidak ada satu pun pesanan
// di database), jadi barisnya selalu 0 dan hanya memenuhi tabel. Tiket lama
// ber-kanal 'keberangkatan' tetap dihitung karena kanal itu milik petugas
// (sama dengan lib/fee.ts: KANAL_PETUGAS).
export const KATEGORI_ANALISA: DefinisiKategori[] = [
  { key: 'online', label: 'ONLINE', kanal: ['online'] },
  { key: 'agen', label: 'AGEN (SEMUA)', kanal: ['agen'] },
  { key: 'loket_petugas', label: 'LOKET / PETUGAS (SEMUA)', kanal: ['petugas', 'loket', 'mobile', 'keberangkatan'] },
  { key: 'lainnya', label: 'LAINNYA', kanal: [] }
]

/** Label pendek untuk kepala kolom (tabel bulanan yang sempit). */
const LABEL_KATEGORI_PENDEK: { [key in KategoriAnalisaKey]: string } = {
  online: 'ONLINE',
  agen: 'AGEN',
  loket_petugas: 'PETUGAS',
  lainnya: 'LAINNYA'
}

export function labelKategoriSingkat(key: KategoriAnalisaKey): string {
  return LABEL_KATEGORI_PENDEK[key] || 'LAINNYA'
}

/**
 * Urutan kolom tabel analisa BULANAN (permintaan pemilik):
 * PETUGAS | % | AGEN | % | ONLINE | %  (LAINNYA diselipkan kalau ada isinya).
 */
export const URUTAN_KOLOM_BULANAN: KategoriAnalisaKey[] = [
  'loket_petugas',
  'agen',
  'online',
  'lainnya'
]

const PETA_KANAL = new Map<string, KategoriAnalisaKey>()
KATEGORI_ANALISA.forEach((kategori) => {
  kategori.kanal.forEach((kanal) => PETA_KANAL.set(kanal, kategori.key))
})

export function kategoriDariKanal(kanal: string | null | undefined): KategoriAnalisaKey {
  const kunci = String(kanal || '').trim().toLowerCase()
  return PETA_KANAL.get(kunci) || 'lainnya'
}

export function labelKategori(key: KategoriAnalisaKey): string {
  return KATEGORI_ANALISA.find((kategori) => kategori.key === key)?.label || 'LAINNYA'
}

export type BarisAnalisa = {
  tanggal: string
  kanal: string
  kategori: KategoriAnalisaKey
  daerah: string
  kapalId: string
  kapal: string
  rute: string
  tiket: number
  penjualan: number
}

type JadwalAnalisa = {
  id?: string
  tanggal: string | null
  harga: number | null
  rute_asal: string | null
  rute_tujuan: string | null
  kapal_id: string | null
  operator_id?: string | null
}

type PesananAnalisa = {
  id: string
  is_balita: boolean | null
  kanal: string | null
  jadwal: JadwalAnalisa | null
}

type KapalAnalisa = {
  id: string
  nama: string | null
}

export type OpsiPeriodeAnalisa = {
  profile: Profile
  tanggal?: string
  bulan?: string
}

export type BarisKategoriAnalisa = {
  key: KategoriAnalisaKey
  label: string
  tiket: number
  penjualan: number
  persentase: number
}

export type BlokDaerahAnalisa = {
  daerah: string
  tiket: number
  total: number
  kategori: BarisKategoriAnalisa[]
}

export type HasilHarianAnalisa = {
  tanggal: string
  daerah: BlokDaerahAnalisa[]
  total: number
  totalTiket: number
  error?: string
}

export type KolomBulananAnalisa = {
  key: KategoriAnalisaKey
  label: string
}

/** Satu baris tabel analisa bulanan = satu TANGGAL (bisa diklik ke tampilan harian). */
export type BarisBulananAnalisa = {
  tanggal: string
  tiket: number
  total: number
  /** Nilai penjualan per kategori (lihat URUTAN_KOLOM_BULANAN). */
  nilai: { [key in KategoriAnalisaKey]: number }
}

export type HasilBulananAnalisa = {
  bulan: string
  kolom: KolomBulananAnalisa[]
  baris: BarisBulananAnalisa[]
  total: number
  totalTiket: number
  totalKategori: { [key in KategoriAnalisaKey]: number }
  error?: string
}

export type BarisKapalAnalisa = {
  kapalId: string
  nama: string
  rute: string
  hari: number
  tiket: number
  penjualan: number
  persentase: number
}

export type HasilKapalAnalisa = {
  mode: 'harian'
  periode: string
  baris: BarisKapalAnalisa[]
  total: number
  totalTiket: number
  error?: string
}

/** Satu kolom tabel analisa kapal bulanan = satu kapal. */
export type KolomKapalAnalisa = { kapalId: string; nama: string }

/** Satu baris tabel analisa kapal bulanan = satu TANGGAL (bisa diklik ke harian). */
export type BarisTanggalKapalAnalisa = {
  tanggal: string
  tiket: number
  total: number
  nilai: { [kapalId: string]: number }
}

export type HasilKapalBulananAnalisa = {
  bulan: string
  kolom: KolomKapalAnalisa[]
  baris: BarisTanggalKapalAnalisa[]
  total: number
  totalTiket: number
  totalKapal: { [kapalId: string]: number }
  error?: string
}

/** Tanggal hari ini menurut WITA (UTC+8), bukan zona waktu browser. */
export function tanggalWITA(): string {
  const now = new Date()
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** "2026-11-24" -> "Selasa, 24 November 2026" tanpa bergeser karena timezone. */
export function labelTanggal(tanggal: string): string {
  const cocok = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal)
  if (!cocok) return tanggal
  const tanggalUtc = new Date(Date.UTC(Number(cocok[1]), Number(cocok[2]) - 1, Number(cocok[3])))
  return tanggalUtc.toLocaleDateString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC'
  })
}

export function formatPersen(nilai: number): string {
  const aman = Number.isFinite(nilai) ? nilai : 0
  return `${aman.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`
}

function ruteSingkat(asal: string | null, tujuan: string | null): string {
  const kiri = kodeDaerah(String(asal || ''))
  const kanan = kodeDaerah(String(tujuan || ''))
  if (kiri === '-' && kanan === '-') return '-'
  if (kiri === '-') return kanan
  if (kanan === '-') return kiri
  return `${kiri} - ${kanan}`
}

async function muatBarisAnalisa(
  opsi: OpsiPeriodeAnalisa
): Promise<{ baris: BarisAnalisa[]; error?: string }> {
  const { profile, tanggal, bulan } = opsi
  const operatorId = idOperator(profile)

  let query = supabase
    .from('pesanan')
    .select(`
      id, is_balita, kanal,
      jadwal:jadwal_id!inner (
        id, tanggal, harga, rute_asal, rute_tujuan, kapal_id, operator_id
      )
    `)
    .eq('status', 'paid')

  if (tanggal) {
    query = query.eq('jadwal.tanggal', tanggal)
  } else {
    const tanggalList = daftarTanggalBulan(bulan || '')
    if (tanggalList.length === 0) return { baris: [] }
    query = query
      .gte('jadwal.tanggal', tanggalList[0])
      .lte('jadwal.tanggal', tanggalList[tanggalList.length - 1])
  }

  const { data, error } = await query
  if (error) return { baris: [], error: 'Gagal memuat penjualan: ' + error.message }

  const pesanan = (data || []) as unknown as PesananAnalisa[]
  const petaOperatorKapal = await ambilOperatorKapal(
    pesanan.map((item) => item.jadwal?.kapal_id)
  )

  const kapalIds = [
    ...new Set(pesanan.map((item) => item.jadwal?.kapal_id).filter(Boolean) as string[])
  ]
  const petaKapal = new Map<string, string>()
  if (kapalIds.length > 0) {
    const { data: kapalData } = await supabase
      .from('kapal')
      .select('id, nama')
      .in('id', kapalIds)
    ;(kapalData || []).forEach((kapal: KapalAnalisa) => {
      petaKapal.set(kapal.id, String(kapal.nama || '').trim() || 'Tanpa Nama')
    })
  }

  const baris: BarisAnalisa[] = []
  pesanan.forEach((item) => {
    const jadwal = item.jadwal
    if (!jadwal || !jadwal.tanggal) return
    if (!cocokOperator(jadwal, operatorId, petaOperatorKapal)) return

    const kapalId = jadwal.kapal_id || 'tanpa-kapal'
    const isBalita = item.is_balita === true
    baris.push({
      tanggal: jadwal.tanggal,
      kanal: String(item.kanal || '').trim().toLowerCase(),
      kategori: kategoriDariKanal(item.kanal),
      daerah: String(jadwal.rute_asal || '').trim() || 'Tanpa Daerah',
      kapalId,
      kapal: petaKapal.get(kapalId) || 'Tanpa Kapal',
      rute: ruteSingkat(jadwal.rute_asal, jadwal.rute_tujuan),
      tiket: isBalita ? 0 : 1,
      penjualan: isBalita ? 0 : Number(jadwal.harga || 0)
    })
  })

  return { baris }
}

async function daftarDaerahLaporan(
  profile: Profile,
  baris: BarisAnalisa[]
): Promise<string[]> {
  const rute = await muatRutePemilik(profile)
  return urutkanLokasi(
    Array.from(
      new Set([
        ...ujungRute(rute),
        ...baris.map((item) => item.daerah)
      ].filter(Boolean))
    )
  )
}

function kategoriKosong(): { [key in KategoriAnalisaKey]: { tiket: number; penjualan: number } } {
  return {
    online: { tiket: 0, penjualan: 0 },
    agen: { tiket: 0, penjualan: 0 },
    loket_petugas: { tiket: 0, penjualan: 0 },
    lainnya: { tiket: 0, penjualan: 0 }
  }
}

function nilaiKosong(): { [key in KategoriAnalisaKey]: number } {
  return { online: 0, agen: 0, loket_petugas: 0, lainnya: 0 }
}

/**
 * Daftar tanggal untuk tabel bulanan: SELURUH tanggal dalam bulan itu
 * (01 s.d. 28/29/30/31) ditambah tanggal lain yang punya data tapi berada di
 * luar bulan (seharusnya tidak terjadi karena query sudah dibatasi bulannya).
 */
function daftarTanggalLengkap(bulan: string, tanggalBerdata: string[]): string[] {
  const semua = daftarTanggalBulan(bulan)
  if (semua.length === 0) return [...tanggalBerdata].sort((a, b) => a.localeCompare(b))
  const sudahAda = new Set(semua)
  const tambahan = tanggalBerdata.filter((tanggal) => !sudahAda.has(tanggal)).sort((a, b) => a.localeCompare(b))
  return [...semua, ...tambahan]
}

export async function muatAnalisaPenjualanHarian(
  opsi: OpsiPeriodeAnalisa & { tanggal: string }
): Promise<HasilHarianAnalisa> {
  const { baris, error } = await muatBarisAnalisa(opsi)
  if (error) {
    return { tanggal: opsi.tanggal, daerah: [], total: 0, totalTiket: 0, error }
  }

  const daerahList = await daftarDaerahLaporan(opsi.profile, baris)
  const peta = new Map<string, ReturnType<typeof kategoriKosong>>()
  daerahList.forEach((daerah) => peta.set(daerah, kategoriKosong()))

  baris.forEach((item) => {
    if (!peta.has(item.daerah)) peta.set(item.daerah, kategoriKosong())
    const sel = peta.get(item.daerah)
    if (!sel) return
    sel[item.kategori].tiket += item.tiket
    sel[item.kategori].penjualan += item.penjualan
  })

  const daerah: BlokDaerahAnalisa[] = daerahList.map((nama) => {
    const isi = peta.get(nama) || kategoriKosong()
    const total = KATEGORI_ANALISA.reduce((sum, kategori) => sum + isi[kategori.key].penjualan, 0)
    const tiket = KATEGORI_ANALISA.reduce((sum, kategori) => sum + isi[kategori.key].tiket, 0)
    return {
      daerah: nama,
      total,
      tiket,
      kategori: KATEGORI_ANALISA.map((kategori) => {
        const sel = isi[kategori.key]
        return {
          key: kategori.key,
          label: kategori.label,
          tiket: sel.tiket,
          penjualan: sel.penjualan,
          persentase: total > 0 ? (sel.penjualan / total) * 100 : 0
        }
      })
    }
  })

  return {
    tanggal: opsi.tanggal,
    daerah,
    total: daerah.reduce((sum, blok) => sum + blok.total, 0),
    totalTiket: daerah.reduce((sum, blok) => sum + blok.tiket, 0)
  }
}

export async function muatAnalisaPenjualanBulanan(
  opsi: OpsiPeriodeAnalisa & { bulan: string }
): Promise<HasilBulananAnalisa> {
  const kosong: HasilBulananAnalisa = {
    bulan: opsi.bulan,
    kolom: [],
    baris: [],
    total: 0,
    totalTiket: 0,
    totalKategori: nilaiKosong()
  }

  const { baris, error } = await muatBarisAnalisa(opsi)
  if (error) return { ...kosong, error }

  // Satu baris = satu TANGGAL (transaksi hari itu), bukan per daerah seperti
  // versi lama. Pemilik cukup melihat tanggal, lalu mengklik barisnya kalau
  // mau masuk ke tampilan harian tanggal tersebut.
  const peta = new Map<string, { total: number; tiket: number; nilai: { [key in KategoriAnalisaKey]: number } }>()
  baris.forEach((item) => {
    if (!peta.has(item.tanggal)) {
      peta.set(item.tanggal, { total: 0, tiket: 0, nilai: nilaiKosong() })
    }
    const sel = peta.get(item.tanggal)
    if (!sel) return
    sel.total += item.penjualan
    sel.tiket += item.tiket
    sel.nilai[item.kategori] += item.penjualan
  })

  // Permintaan pemilik (31 Des 2026): baris tanggal HARUS lengkap 01 s.d. akhir
  // bulan (28/29/30/31) walaupun tidak ada penjualan, supaya bentuk laporan
  // selalu sama tiap bulan dan total di bawah mudah dicek.
  const daftarTanggal = daftarTanggalLengkap(opsi.bulan, [...peta.keys()])
  const barisBulanan: BarisBulananAnalisa[] = daftarTanggal.map((tanggal) => {
    const sel = peta.get(tanggal)
    return {
      tanggal,
      tiket: sel?.tiket || 0,
      total: sel?.total || 0,
      nilai: sel?.nilai || nilaiKosong()
    }
  })

  const totalKategori = nilaiKosong()
  barisBulanan.forEach((row) => {
    URUTAN_KOLOM_BULANAN.forEach((key) => {
      totalKategori[key] += row.nilai[key] || 0
    })
  })

  // Kolom: PETUGAS, AGEN, ONLINE selalu ada (walaupun 0) supaya bentuk tabel
  // tetap sama tiap bulan; LAINNYA hanya muncul kalau memang ada penjualan.
  const kolom: KolomBulananAnalisa[] = URUTAN_KOLOM_BULANAN
    .filter((key) => key !== 'lainnya' || totalKategori.lainnya > 0)
    .map((key) => ({ key, label: labelKategoriSingkat(key) }))

  return {
    bulan: opsi.bulan,
    kolom,
    baris: barisBulanan,
    total: barisBulanan.reduce((sum, row) => sum + row.total, 0),
    totalTiket: barisBulanan.reduce((sum, row) => sum + row.tiket, 0),
    totalKategori
  }
}

export async function muatAnalisaPenjualanKapal(
  opsi: OpsiPeriodeAnalisa & { tanggal: string }
): Promise<HasilKapalAnalisa> {
  const { baris, error } = await muatBarisAnalisa(opsi)
  if (error) {
    return { mode: 'harian', periode: opsi.tanggal, baris: [], total: 0, totalTiket: 0, error }
  }

  const peta = new Map<string, {
    kapalId: string
    nama: string
    rute: Set<string>
    tiket: number
    penjualan: number
  }>()

  baris.forEach((item) => {
    if (!peta.has(item.kapalId)) {
      peta.set(item.kapalId, {
        kapalId: item.kapalId,
        nama: item.kapal,
        rute: new Set<string>(),
        tiket: 0,
        penjualan: 0
      })
    }
    const kapal = peta.get(item.kapalId)
    if (!kapal) return
    if (item.rute && item.rute !== '-') kapal.rute.add(item.rute)
    kapal.tiket += item.tiket
    kapal.penjualan += item.penjualan
  })

  const total = [...peta.values()].reduce((sum, item) => sum + item.penjualan, 0)
  const totalTiket = [...peta.values()].reduce((sum, item) => sum + item.tiket, 0)
  const daftar: BarisKapalAnalisa[] = [...peta.values()]
    .map((item) => ({
      kapalId: item.kapalId,
      nama: item.nama,
      rute: [...item.rute].join(' / ') || '-',
      hari: 1,
      tiket: item.tiket,
      penjualan: item.penjualan,
      persentase: total > 0 ? (item.penjualan / total) * 100 : 0
    }))
    .sort((a, b) => b.penjualan - a.penjualan || a.nama.localeCompare(b.nama))

  return { mode: 'harian', periode: opsi.tanggal, baris: daftar, total, totalTiket }
}

/**
 * Analisa kapal BULANAN: satu baris = satu TANGGAL, satu kolom = satu kapal.
 * Bentuknya disamakan dengan analisa penjualan bulanan supaya pemilik bisa
 * mengklik baris tanggal untuk masuk ke tampilan harian tanggal itu.
 */
export async function muatAnalisaPenjualanKapalBulanan(
  opsi: OpsiPeriodeAnalisa & { bulan: string }
): Promise<HasilKapalBulananAnalisa> {
  const kosong: HasilKapalBulananAnalisa = {
    bulan: opsi.bulan,
    kolom: [],
    baris: [],
    total: 0,
    totalTiket: 0,
    totalKapal: {}
  }

  const { baris, error } = await muatBarisAnalisa(opsi)
  if (error) return { ...kosong, error }

  const namaKapal = new Map<string, string>()
  const totalKapal: { [kapalId: string]: number } = {}
  const petaTanggal = new Map<string, { tiket: number; total: number; nilai: { [kapalId: string]: number } }>()

  baris.forEach((item) => {
    namaKapal.set(item.kapalId, item.kapal)
    totalKapal[item.kapalId] = (totalKapal[item.kapalId] || 0) + item.penjualan

    if (!petaTanggal.has(item.tanggal)) {
      petaTanggal.set(item.tanggal, { tiket: 0, total: 0, nilai: {} })
    }
    const sel = petaTanggal.get(item.tanggal)
    if (!sel) return
    sel.total += item.penjualan
    sel.tiket += item.tiket
    sel.nilai[item.kapalId] = (sel.nilai[item.kapalId] || 0) + item.penjualan
  })

  const kolom: KolomKapalAnalisa[] = [...namaKapal.entries()]
    .map(([kapalId, nama]) => ({ kapalId, nama }))
    .sort(
      (a, b) =>
        (totalKapal[b.kapalId] || 0) - (totalKapal[a.kapalId] || 0) ||
        a.nama.localeCompare(b.nama)
    )

  // Sama seperti analisa penjualan bulanan: semua tanggal 01 s.d. akhir bulan
  // tetap ditampilkan walaupun tidak ada penjualan kapal hari itu.
  const barisTanggal: BarisTanggalKapalAnalisa[] = daftarTanggalLengkap(opsi.bulan, [...petaTanggal.keys()])
    .map((tanggal) => {
      const sel = petaTanggal.get(tanggal)
      return {
        tanggal,
        tiket: sel?.tiket || 0,
        total: sel?.total || 0,
        nilai: sel?.nilai || {}
      }
    })

  return {
    bulan: opsi.bulan,
    kolom,
    baris: barisTanggal,
    total: barisTanggal.reduce((sum, row) => sum + row.total, 0),
    totalTiket: barisTanggal.reduce((sum, row) => sum + row.tiket, 0),
    totalKapal
  }
}

