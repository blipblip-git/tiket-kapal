// lib/laporanKas.ts
// ==================== LAPORAN KAS (UANG MASUK) vs PENDAPATAN DIAKUI ====================
//
// Latar (lihat docs/RENCANA-LAPORAN-KAS.md): SEMUA laporan yang ada menghitung
// per TANGGAL KEBERANGKATAN (`jadwal.tanggal`). Akibatnya tiket yang dibayar
// hari ini untuk keberangkatan besok/lusa TIDAK muncul di laporan hari ini,
// padahal uangnya sudah masuk. Pemilik lalu melihat "laporan 10jt tetapi uang
// tidak 10jt".
//
// Modul ini menyajikan sisi KAS (uang benar-benar diterima):
//   1. KAS DITERIMA — `pesanan.waktu_bayar` pada satu tanggal (WITA).
//   2. SALDO BELUM JATUH TEMPO — tiket paid dengan `jadwal.tanggal` > hari ini.
//   3. CARRY OUT / CARRY IN — dua arah selisih terhadap laporan lama:
//        kas − pendapatan diakui = (terjual hari ini untuk berangkat depan)
//                                  − (berangkat hari ini yang dibayar kemarin)
//
// Aturan angka (sama dengan laporan lain supaya tidak jadi sumber kebenaran baru):
// - Nilai tiket = `jadwal.harga` (harga milik pemilik), BUKAN `total_bayar`
//   pembeli. Balita = 0.
// - Biaya layanan (markup pembeli) ditampilkan TERPISAH: `pesanan.biaya_layanan`.
// - Total diterima per tiket = `pesanan.total_bayar` kalau > 0 (jalur bayar
//   online / tagihan sudah mengisi — termasuk tiket BALITA yang ikut porsi
//   tagihan), kalau tidak `jadwal.harga + pesanan.biaya_layanan`.
// - Identitas `kas − diakui = carryOut + carryLampau − carryIn` WAJIB memakai
//   basis yang sama (harga tiket / `nilaiTiket`). Kalau kiri pakai uang nyata
//   (`totalDiterima`) dan kanan pakai harga, selisih biaya layanan pembeli +
//   kode unik tagihan akan selalu muncul seperti "tidak balance".
// - Hanya `status = 'paid'`. pending/expired/cancel tidak dihitung.

import { supabase, type Profile } from './supabase'
import { ambilSemua } from './ambilSemua'
import { cocokOperator, idOperator, ambilOperatorKapal } from './tenant'
import { OFFSET_WITA, ZONA_WITA } from './hariIni'

const formatTanggalWita = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_WITA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

const formatJamWita = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA_WITA,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})

/** Tanggal WITA (YYYY-MM-DD) dari timestamp ISO/UTC. */
export function tanggalWitaDariIso(iso: string | null | undefined): string {
  const teks = String(iso || '')
  if (!teks) return ''
  const waktu = new Date(teks)
  if (Number.isNaN(waktu.getTime())) return teks.slice(0, 10)
  return formatTanggalWita.format(waktu)
}

/** Jam WITA (HH:mm) dari timestamp ISO/UTC. */
export function jamWitaDariIso(iso: string | null | undefined): string {
  const teks = String(iso || '')
  if (!teks) return ''
  const waktu = new Date(teks)
  if (Number.isNaN(waktu.getTime())) return ''
  return formatJamWita.format(waktu)
}

/** Geser tanggal YYYY-MM-DD sebanyak `hari` (boleh negatif). */
export function geserTanggal(tanggal: string, hari: number): string {
  const dasar = new Date(`${String(tanggal).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dasar.getTime())) return tanggal
  dasar.setUTCDate(dasar.getUTCDate() + hari)
  return dasar.toISOString().slice(0, 10)
}

/** Batas satu hari WITA dalam UTC (dipakai filter `waktu_bayar`). */
export function batasHariWita(tanggal: string): { mulaiIso: string; selesaiIso: string } {
  const mulai = new Date(`${String(tanggal).slice(0, 10)}T00:00:00${OFFSET_WITA}`)
  if (Number.isNaN(mulai.getTime())) {
    return {
      mulaiIso: `${String(tanggal).slice(0, 10)}T00:00:00${OFFSET_WITA}`,
      selesaiIso: `${String(tanggal).slice(0, 10)}T23:59:59${OFFSET_WITA}`
    }
  }
  const selesai = new Date(mulai.getTime() + 24 * 60 * 60 * 1000)
  return { mulaiIso: mulai.toISOString(), selesaiIso: selesai.toISOString() }
}

export type BarisKas = {
  id: string
  nama_penumpang: string
  kode_tiket: string
  kanal: string
  nama_penjual: string
  /** waktu_bayar mentah (UTC) */
  waktu_bayar: string
  /** tanggal & jam bayar dalam WITA */
  tanggal_beli: string
  jam_bayar: string
  tanggal_berangkat: string
  jam_berangkat: string
  rute: string
  nama_kapal: string
  is_balita: boolean
  is_anak: boolean
  nilai_tiket: number
  biaya_layanan: number
  total_diterima: number
}

export type RingkasKas = {
  jumlahTiket: number
  nilaiTiket: number
  biayaLayanan: number
  totalDiterima: number
}

export type KasPerTanggal = RingkasKas & {
  tanggal: string
  baris: BarisKas[]
  /** Terjual tanggal ini untuk keberangkatan SESUDAH tanggal ini. */
  carryOut: RingkasKas
  /** Berangkat tanggal ini, tetapi dibayar SEBELUM tanggal ini. */
  carryIn: RingkasKas
  /** Terjual tanggal ini untuk keberangkatan yang SUDAH lewat (susulan). */
  carryLampau: RingkasKas
}

export type SaldoBelumJatuhTempo = RingkasKas & {
  hariIni: string
  /** D+1 … D+30, lalu satu bucket `>D+30` supaya total tetap utuh. */
  perTanggal: { tanggal: string; label: string; jumlahTiket: number; totalDiterima: number }[]
  /** Rincian tiket (urut tanggal berangkat) untuk halaman cetak. */
  baris: BarisKas[]
}

export type OpsiKas = {
  profile: Profile | null | undefined
  /** Hanya pesanan yang rute asalnya = lokasi ini (null = semua). */
  lokasi?: string | null
}

type BarisPesananKas = {
  id: string
  nama_penumpang: string | null
  kode_tiket: string | null
  kanal: string | null
  petugas_jual: string | null
  is_balita: boolean | null
  is_anak: boolean | null
  biaya_layanan: number | null
  total_bayar: number | null
  waktu_bayar: string | null
  jadwal:
    | {
        tanggal: string | null
        jam_berangkat: string | null
        rute_asal: string | null
        rute_tujuan: string | null
        harga: number | null
        kapal_id: string | null
        operator_id: string | null
      }
    | null
}

const KOLOM_PESANAN =
  'id, nama_penumpang, kode_tiket, kanal, petugas_jual, is_balita, is_anak, biaya_layanan, total_bayar, waktu_bayar, ' +
  'jadwal:jadwal_id (tanggal, jam_berangkat, rute_asal, rute_tujuan, harga, kapal_id, operator_id)'

/** Saringan tambahan; dikirim sebagai data (bukan callback) supaya tipe query
 *  tetap terbaca TypeScript dan tidak perlu `any`. */
type SaringanKas = {
  /** `waktu_bayar >= …` (ISO) */
  bayarMulai?: string
  /** `waktu_bayar < …` (ISO) */
  bayarSebelum?: string
  /** `jadwal.tanggal = …` */
  tanggalBerangkat?: string
  /** `jadwal.tanggal > …` */
  berangkatSetelah?: string
}

/** Ambil pesanan paid + data jadwalnya, sudah disaring per penyewa/lokasi/penjual. */
async function ambilPesananPaid(
  opsi: OpsiKas,
  saring: SaringanKas = {}
): Promise<{ baris: BarisPesananKas[]; error: string | null }> {
  const operatorId = idOperator(opsi.profile)
  const role = String(opsi.profile?.role || '')
  // Agen & petugas keberangkatan hanya melihat penjualannya sendiri.
  const hanyaPenjualSendiri = role === 'agen' || role === 'terminal_keberangkatan'
  const nomorHp = String(opsi.profile?.nomor_hp || '').trim()

  // `ambilSemua<unknown>` + cast: kolom dipilih sebagai string, jadi tipe balik
  // PostgREST tidak bisa ditebak (pola sama dengan lib/laporanSemua.ts).
  const hasil = await ambilSemua<unknown>((dari, sampai) => {
    let query = supabase.from('pesanan').select(KOLOM_PESANAN).eq('status', 'paid')
    if (saring.bayarMulai) query = query.gte('waktu_bayar', saring.bayarMulai)
    if (saring.bayarSebelum) query = query.lt('waktu_bayar', saring.bayarSebelum)
    if (saring.tanggalBerangkat) query = query.eq('jadwal.tanggal', saring.tanggalBerangkat)
    if (saring.berangkatSetelah) query = query.gt('jadwal.tanggal', saring.berangkatSetelah)
    if (opsi.lokasi) query = query.eq('jadwal.rute_asal', opsi.lokasi)
    if (hanyaPenjualSendiri && nomorHp) query = query.ilike('petugas_jual', `%${nomorHp}%`)
    return query.order('id').range(dari, sampai)
  })


  if (hasil.error) return { baris: [], error: hasil.error.message }

  // Pemisahan penyewa: jadwal lama bisa `operator_id` NULL, jadi kapal_id dipakai.
  let baris = (hasil.data || []) as unknown as BarisPesananKas[]
  if (operatorId) {
    const petaOperatorKapal = await ambilOperatorKapal(baris.map((b) => b.jadwal?.kapal_id))
    baris = baris.filter((b) => cocokOperator(b.jadwal, operatorId, petaOperatorKapal))
  }

  return { baris, error: null }
}

/** Ubah baris pesanan jadi baris kas (angka + tanggal WITA). */
function keBarisKas(b: BarisPesananKas, namaKapal: Map<string, string>): BarisKas {
  const isBalita = b.is_balita === true
  const harga = isBalita ? 0 : Number(b.jadwal?.harga || 0)
  const biaya = Number(b.biaya_layanan || 0)
  const totalBayar = Number(b.total_bayar || 0)
  // total_diterima = UANG yang benar-benar masuk. `total_bayar` (jalur tagihan
  // online) bisa berisi porsi tagihan milik tiket BALITA — dulu balita dipaksa
  // `biaya_layanan` saja sehingga uang yang sudah masuk hilang dari KAS.
  // Sekarang `total_bayar` dipakai lebih dulu; kalau 0 baru `harga + biaya`.
  const total = totalBayar > 0 ? totalBayar : harga + biaya
  const tanggalBerangkat = String(b.jadwal?.tanggal || '').slice(0, 10)

  return {
    id: b.id,
    nama_penumpang: String(b.nama_penumpang || ''),
    kode_tiket: String(b.kode_tiket || ''),
    kanal: String(b.kanal || 'loket'),
    nama_penjual: String(b.petugas_jual || ''),
    waktu_bayar: String(b.waktu_bayar || ''),
    tanggal_beli: tanggalWitaDariIso(b.waktu_bayar),
    jam_bayar: jamWitaDariIso(b.waktu_bayar),
    tanggal_berangkat: tanggalBerangkat,
    jam_berangkat: String(b.jadwal?.jam_berangkat || '').slice(0, 5),
    rute: `${b.jadwal?.rute_asal || '-'} - ${b.jadwal?.rute_tujuan || '-'}`,
    nama_kapal: namaKapal.get(String(b.jadwal?.kapal_id || '')) || '-',
    is_balita: isBalita,
    is_anak: b.is_anak === true,
    nilai_tiket: harga,
    biaya_layanan: biaya,
    total_diterima: total
  }
}

/** Jumlahkan baris kas (tiket balita tidak dihitung sebagai tiket terjual). */
export function ringkasKas(baris: BarisKas[]): RingkasKas {
  const hasil: RingkasKas = { jumlahTiket: 0, nilaiTiket: 0, biayaLayanan: 0, totalDiterima: 0 }
  for (const b of baris) {
    if (!b.is_balita) hasil.jumlahTiket += 1
    hasil.nilaiTiket += b.nilai_tiket
    hasil.biayaLayanan += b.biaya_layanan
    hasil.totalDiterima += b.total_diterima
  }
  return hasil
}

/** Peta id kapal → nama kapal untuk sekumpulan baris pesanan. */
async function petaNamaKapal(baris: BarisPesananKas[]): Promise<Map<string, string>> {
  const peta = new Map<string, string>()
  const ids = [...new Set(baris.map((b) => b.jadwal?.kapal_id).filter(Boolean) as string[])]
  if (ids.length === 0) return peta
  const { data } = await supabase.from('kapal').select('id, nama').in('id', ids)
  const daftar = (data || []) as { id: string; nama: string | null }[]
  daftar.forEach((k) => peta.set(k.id, String(k.nama || '-')))
  return peta
}

/**
 * KAS DITERIMA pada satu tanggal (WITA) + dua sisi selisih terhadap laporan
 * berbasis tanggal keberangkatan (carry out & carry in).
 */
export async function muatKasPerTanggal(
  opsi: OpsiKas & { tanggal: string }
): Promise<{ data: KasPerTanggal | null; error: string | null }> {
  const tanggal = String(opsi.tanggal || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    return { data: null, error: 'Tanggal kas tidak valid (harus YYYY-MM-DD).' }
  }
  const { mulaiIso, selesaiIso } = batasHariWita(tanggal)

  // 1) Uang yang MASUK tanggal ini (waktu_bayar di dalam hari WITA).
  const masuk = await ambilPesananPaid(opsi, { bayarMulai: mulaiIso, bayarSebelum: selesaiIso })
  if (masuk.error) return { data: null, error: masuk.error }

  // 2) CARRY IN: keberangkatan tanggal ini, tetapi dibayar SEBELUM tanggal ini.
  const masukSebelum = await ambilPesananPaid(opsi, { tanggalBerangkat: tanggal, bayarSebelum: mulaiIso })
  if (masukSebelum.error) return { data: null, error: masukSebelum.error }

  const namaKapal = await petaNamaKapal([...masuk.baris, ...masukSebelum.baris])
  const baris = masuk.baris
    .filter((b) => b.jadwal)
    .map((b) => keBarisKas(b, namaKapal))
    .sort((a, b) => (a.jam_bayar || '').localeCompare(b.jam_bayar || ''))
  const barisCarryIn = masukSebelum.baris.filter((b) => b.jadwal).map((b) => keBarisKas(b, namaKapal))

  return {
    data: {
      tanggal,
      baris,
      ...ringkasKas(baris),
      carryOut: ringkasKas(baris.filter((b) => b.tanggal_berangkat > tanggal)),
      carryIn: ringkasKas(barisCarryIn),
      carryLampau: ringkasKas(
        baris.filter((b) => Boolean(b.tanggal_berangkat) && b.tanggal_berangkat < tanggal)
      )
    },
    error: null
  }
}

/**
 * SALDO BELUM JATUH TEMPO: tiket `paid` yang keberangkatannya masih di depan
 * (`jadwal.tanggal` > hari ini), dikelompokkan per tanggal berangkat.
 * D+1…D+`hari` dirinci, sisanya digabung ke satu bucket agar total tetap utuh.
 */
export async function muatSaldoBelumJatuhTempo(
  opsi: OpsiKas & { hariIni: string; hari?: number }
): Promise<{ data: SaldoBelumJatuhTempo | null; error: string | null }> {
  const hariIni = String(opsi.hariIni || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hariIni)) {
    return { data: null, error: 'Tanggal hari ini tidak valid (harus YYYY-MM-DD).' }
  }
  const jendela = Math.max(1, Math.min(120, Math.round(opsi.hari ?? 30)))
  const batasAkhir = geserTanggal(hariIni, jendela)

  const hasil = await ambilPesananPaid(opsi, { berangkatSetelah: hariIni })
  if (hasil.error) return { data: null, error: hasil.error }

  const namaKapal = await petaNamaKapal(hasil.baris)
  const semua = hasil.baris
    .filter((b) => b.jadwal)
    .map((b) => keBarisKas(b, namaKapal))
    .sort(
      (a, b) =>
        a.tanggal_berangkat.localeCompare(b.tanggal_berangkat) ||
        a.jam_berangkat.localeCompare(b.jam_berangkat) ||
        a.nama_kapal.localeCompare(b.nama_kapal)
    )

  const perTanggal = new Map<string, { jumlahTiket: number; totalDiterima: number }>()
  let diAtasBatas: { jumlahTiket: number; totalDiterima: number } | null = null

  for (const b of semua) {
    const tiket = b.is_balita ? 0 : 1
    if (b.tanggal_berangkat > batasAkhir) {
      if (!diAtasBatas) diAtasBatas = { jumlahTiket: 0, totalDiterima: 0 }
      diAtasBatas.jumlahTiket += tiket
      diAtasBatas.totalDiterima += b.total_diterima
      continue
    }
    const isi = perTanggal.get(b.tanggal_berangkat) || { jumlahTiket: 0, totalDiterima: 0 }
    isi.jumlahTiket += tiket
    isi.totalDiterima += b.total_diterima
    perTanggal.set(b.tanggal_berangkat, isi)
  }

  const daftar = [...perTanggal.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([tanggal, isi]) => ({ tanggal, label: tanggal, ...isi }))
  if (diAtasBatas) daftar.push({ tanggal: '+', label: `> ${batasAkhir}`, ...diAtasBatas })

  return { data: { hariIni, perTanggal: daftar, baris: semua, ...ringkasKas(semua) }, error: null }
}



