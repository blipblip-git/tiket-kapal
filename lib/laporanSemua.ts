// lib/laporanSemua.ts
// ==================== LAPORAN PENJUALAN TIKET SEMUA KAPAL (SUPERADMIN) ====================
//
// Khusus pemilik platform (Superadmin). Menjawab pertanyaan: "penyewa X menjual
// berapa tiket hari/bulan ini, dan fee yang seharusnya masuk ke saya berapa?"
//
// Bentuk laporan (permintaan pemilik, 8 Des 2026):
//
//   NAMA KAPAL | PENJUALAN OFFLINE QRIS | CASH | ONLINE | FEE OFFLINE QRIS | CASH | ONLINE | AKSI
//
// Aturan angka (SAMA dengan laporan fee lain supaya tidak ada 2 versi kebenaran):
// - TIKET = baris `pesanan` status 'paid'. Bayi (< 3 th, `is_balita`) TIDAK
//   dihitung karena gratis & tanpa kursi. Anak > 3 th dihitung (bayar penuh).
// - TANGGAL = `jadwal.tanggal` (tanggal KEBERANGKATAN), bukan `created_at`.
//   Sama seperti Laporan Fee Harian/Bulanan.
// - PENJUALAN 1 tiket = `jadwal.harga` (harga milik pemilik). BUKAN
//   `pesanan.total_bayar`/`pembayaran.jumlah` yang sudah ditambah markup pembeli.
// - FEE 1 tiket = snapshot `pesanan.fee_platform` (dibekukan saat menjual).
//   Kalau kosong (tiket lama), dipakai fee penyewa pemilik jadwal yang berlaku
//   sekarang: `fee_offline` untuk kanal offline, `fee_online` untuk kanal web.
//   Kanal online TIDAK pernah ditambah tarif offline (dan sebaliknya).
// - QRIS / CASH diambil dari `pembayaran.metode` lewat `kelompokMetode()`
//   (satu aturan dengan laporan fee agen). Tiket `paid` tanpa baris pembayaran
//   masuk kelompok LAIN — tidak digabung ke CASH supaya uang tunai tidak
//   terlihat lebih besar dari kenyataan.
// - Pemilik tiket = `jadwal.operator_id`; kalau NULL (data lama) pakai
//   `kapal.operator_id` (lihat lib/tenant.ts). Inilah yang mencegah penjualan
//   satu penyewa "bocor" ke penyewa lain.
//
// PENTING: pembacaan memakai `ambilSemua()` (paging `.range()`), karena
// PostgREST membuang baris di atas 1.000 tanpa error — laporan bisa tampak
// wajar padahal tiket & fee-nya kurang. Ini justru inti laporan ini (mendeteksi
// penyewa yang jumlah tiketnya tidak cocok dengan fee yang dibayar).
import { supabase } from './supabase'
import { ambilSemua } from './ambilSemua'
import { KANAL_FEE_PLATFORM, feePesananAda, kelompokMetode } from './fee'
import { petaFeePenyewa, rapikanFee, type FeePenyewaProfil } from './feePenyewa'
import { ambilOperatorKapal, pemilikJadwal } from './tenant'
import { daftarTanggalBulan, formatTanggalPendek, labelBulan } from './periode'

export type ModePeriode = 'harian' | 'bulanan'

/** Kelompok uang: jumlah tiket + rupiah penjualan + rupiah fee. */
export type UangSemua = { tiket: number; penjualan: number; fee: number }

export function uangKosong(): UangSemua {
  return { tiket: 0, penjualan: 0, fee: 0 }
}

function angkaAman(nilai: unknown): number {
  const n = Number(nilai)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n)
}

/** Tambah 1 tiket ke satu kelompok uang. */
function tambahUang(target: UangSemua, harga: number, fee: number) {
  target.tiket += 1
  target.penjualan += angkaAman(harga)
  target.fee += angkaAman(fee)
}

/** Gabungkan dua kelompok uang (tanpa mengubah sumber). */
export function gabungUang(a: UangSemua, b: UangSemua): UangSemua {
  return { tiket: a.tiket + b.tiket, penjualan: a.penjualan + b.penjualan, fee: a.fee + b.fee }
}

/** Empat kelompok + totalnya untuk satu baris/blok. */
export type RingkasSemua = {
  qris: UangSemua
  cash: UangSemua
  /** Offline tanpa catatan metode bayar (jarang; jangan digabung ke CASH). */
  lain: UangSemua
  online: UangSemua
  semua: UangSemua
}

export function ringkasKosong(): RingkasSemua {
  return { qris: uangKosong(), cash: uangKosong(), lain: uangKosong(), online: uangKosong(), semua: uangKosong() }
}

/** Hitung ulang `semua` dari 4 kelompok (offline = qris + cash + lain). */
export function tutupRingkas(r: RingkasSemua): RingkasSemua {
  r.semua = gabungUang(gabungUang(r.qris, r.cash), gabungUang(r.lain, r.online))
  return r
}

/** Satu tiket (dipakai halaman rincian sampai level penumpang). */
export type TiketSemua = {
  id: string
  namaPenumpang: string
  kodeTiket: string
  /** 'YYYY-MM-DD' tanggal keberangkatan. */
  tanggal: string
  jam: string
  kanal: string
  metode: string
  /** 'qris' | 'cash' | 'lain' untuk offline; 'online' untuk penjualan web. */
  kelompok: 'qris' | 'cash' | 'lain' | 'online'
  harga: number
  fee: number
  penjual: string
  /** true = ANAK (> 3 th, kode ANK-). */
  isAnak: boolean
}

/** Satu baris kapal milik satu penyewa. */
export type BarisKapalSemua = {
  /** `${operatorId}|${kapalId}` */
  kunci: string
  operatorId: string
  namaPenyewa: string
  kapalId: string
  namaKapal: string
  ringkas: RingkasSemua
  /** Tiket penyusun baris ini (hanya kalau `denganTiket: true`). */
  tiket: TiketSemua[]
}

/** Blok satu penyewa (admin utama) beserta kapal-kapalnya. */
export type BarisPenyewaSemua = {
  operatorId: string
  namaPenyewa: string
  /** Fee yang berlaku sekarang (cadangan tiket lama tanpa snapshot). */
  feeOffline: number
  feeOnline: number
  kapal: BarisKapalSemua[]
  ringkas: RingkasSemua
}

export type HasilLaporanSemua = {
  mode: ModePeriode
  /** "08/12/2026" (harian) atau "Desember 2026" (bulanan). */
  label: string
  penyewa: BarisPenyewaSemua[]
  total: RingkasSemua
  jumlahTiket: number
  /** true = ada tiket offline yang metodenya tidak tercatat. */
  adaLain: boolean
  /** true = pemanggilan berhenti di batas pengaman (data belum lengkap). */
  terpotong: boolean
  error?: string
}

type BarisMentah = {
  operatorId: string
  kapalId: string
  namaKapal: string
  tanggal: string
  jam: string
  kelompok: 'qris' | 'cash' | 'lain' | 'online'
  harga: number
  fee: number
  tiket: TiketSemua
}

/** Bentuk baris `pesanan` yang diambil (kolomnya dipilih di `muatLaporanSemuaKapal`). */
type BarisPesananSemua = {
  id: string | number
  nama_penumpang: string | null
  kode_tiket: string | null
  is_balita: boolean | null
  is_anak: boolean | null
  kanal: string | null
  petugas_jual: string | null
  fee_platform?: number | null
  /** Array atau objek tunggal (PostgREST mengembalikan array untuk relasi 1-N). */
  pembayaran?: { metode: string | null }[] | { metode: string | null } | null
  jadwal: {
    tanggal: string | null
    jam_berangkat: string | null
    operator_id: string | null
    kapal_id: string | null
    harga?: number | null
    kapal?: { id?: string | null; nama: string | null } | null
  } | null
}

/**
 * Muat laporan penjualan semua kapal semua penyewa untuk 1 tanggal (harian)
 * atau 1 bulan (bulanan, menurut tanggal keberangkatan).
 *
 * `operatorId`   = batasi ke 1 penyewa (dipakai halaman rincian).
 * `denganTiket`  = sertakan daftar tiket per kapal (halaman rincian saja).
 */
export async function muatLaporanSemuaKapal(opts: {
  mode: ModePeriode
  tanggal?: string
  bulan?: string
  operatorId?: string | null
  denganTiket?: boolean
}): Promise<HasilLaporanSemua> {
  const { mode, tanggal, bulan, operatorId, denganTiket } = opts

  const labelPeriode =
    mode === 'harian' ? formatTanggalPendek(String(tanggal || '')) : labelBulan(String(bulan || ''))

  const kosong = (): HasilLaporanSemua => ({
    mode,
    label: labelPeriode,
    penyewa: [],
    total: ringkasKosong(),
    jumlahTiket: 0,
    adaLain: false,
    terpotong: false
  })

  // ---- 1) Rentang tanggal (menurut tanggal keberangkatan) ----------------
  let dariTanggal = ''
  let sampaiTanggal = ''
  if (mode === 'harian') {
    dariTanggal = String(tanggal || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dariTanggal)) {
      return { ...kosong(), error: 'Tanggal belum dipilih.' }
    }
    sampaiTanggal = dariTanggal
  } else {
    const daftar = daftarTanggalBulan(String(bulan || ''))
    if (daftar.length === 0) return { ...kosong(), error: 'Bulan belum dipilih.' }
    dariTanggal = daftar[0]
    sampaiTanggal = daftar[daftar.length - 1]
  }

  // ---- 2) Fee per penyewa (cadangan tiket lama tanpa snapshot) ----------
  const daftarPenyewa: FeePenyewaProfil[] = await petaFeePenyewa()
  const petaFee = new Map(daftarPenyewa.map((p) => [p.id, p]))

  // ---- 3) Ambil SEMUA tiket lunas pada rentang tanggal ------------------
  const pakaiSnapshot = await feePesananAda()
  const kolom = [
    'id, nama_penumpang, kode_tiket, is_balita, is_anak, kanal, petugas_jual',
    pakaiSnapshot ? 'fee_platform' : '',
    'jadwal:jadwal_id!inner (tanggal, jam_berangkat, operator_id, kapal_id, harga, kapal:kapal_id(id, nama))',
    'pembayaran:pembayaran (metode)'
  ]
    .filter(Boolean)
    .join(', ')

  // `ambilSemua<unknown>` + cast: kolom dipilih sebagai string, jadi tipe
  // balik PostgREST tidak bisa ditebak. Pola ini sama dengan lib/laporanFee.ts.
  const hasilQuery = await ambilSemua<unknown>((dari, sampai) =>
    supabase
      .from('pesanan')
      .select(kolom)
      .eq('status', 'paid')
      .in('kanal', [...KANAL_FEE_PLATFORM])
      .gte('jadwal.tanggal', dariTanggal)
      .lte('jadwal.tanggal', sampaiTanggal)
      .order('id')
      .range(dari, sampai)
  )

  if (hasilQuery.error) {
    return { ...kosong(), error: 'Gagal memuat penjualan: ' + hasilQuery.error.message }
  }

  const baris = (hasilQuery.data || []) as unknown as BarisPesananSemua[]
  const petaOperatorKapal = await ambilOperatorKapal(baris.map((p) => p.jadwal?.kapal_id))

  // ---- 4) Kelompokkan per penyewa -> per kapal --------------------------
  const petaPenyewa = new Map<string, BarisPenyewaSemua>()

  const pastikanPenyewa = (id: string): BarisPenyewaSemua => {
    let blok = petaPenyewa.get(id)
    if (!blok) {
      const fee = petaFee.get(id)
      blok = {
        operatorId: id,
        namaPenyewa: fee?.nama || 'Penyewa tidak terdaftar',
        feeOffline: rapikanFee(fee?.offline),
        feeOnline: rapikanFee(fee?.online),
        kapal: [],
        ringkas: ringkasKosong()
      }
      petaPenyewa.set(id, blok)
    }
    return blok
  }

  const pastikanKapal = (blok: BarisPenyewaSemua, kapalId: string, namaKapal: string): BarisKapalSemua => {
    const kunci = `${blok.operatorId}|${kapalId}`
    let barisKapal = blok.kapal.find((k) => k.kunci === kunci)
    if (!barisKapal) {
      barisKapal = {
        kunci,
        operatorId: blok.operatorId,
        namaPenyewa: blok.namaPenyewa,
        kapalId,
        namaKapal,
        ringkas: ringkasKosong(),
        tiket: []
      }
      blok.kapal.push(barisKapal)
    }
    return barisKapal
  }

  const mentah: BarisMentah[] = []

  baris.forEach((pesanan) => {
    if (pesanan.is_balita) return // bayi gratis: bukan tiket berbayar
    const jadwal = pesanan.jadwal
    if (!jadwal || !jadwal.tanggal) return

    const pemilik = pemilikJadwal(jadwal, petaOperatorKapal)
    if (!pemilik) return
    if (operatorId && pemilik !== operatorId) return

    const online = String(pesanan.kanal || '').trim().toLowerCase() === 'online'
    const mentahMetode = Array.isArray(pesanan.pembayaran)
      ? String(pesanan.pembayaran[0]?.metode || '')
      : String(pesanan.pembayaran?.metode || '')
    const kelompok: BarisMentah['kelompok'] = online ? 'online' : kelompokMetode(mentahMetode)

    const harga = angkaAman(jadwal.harga)
    const snapshot = angkaAman(pesanan.fee_platform)
    // Tanpa snapshot: tarif milik penyewa pemilik jadwal sesuai kanal tiket.
    const feeBerlaku = petaFee.get(pemilik)
    const cadangan = online ? rapikanFee(feeBerlaku?.online) : rapikanFee(feeBerlaku?.offline)
    const fee = snapshot > 0 ? snapshot : cadangan

    mentah.push({
      operatorId: pemilik,
      kapalId: String(jadwal.kapal_id || '-'),
      namaKapal: String(jadwal.kapal?.nama || 'Kapal').trim() || 'Kapal',
      tanggal: String(jadwal.tanggal),
      jam: String(jadwal.jam_berangkat || '00:00').slice(0, 5),
      kelompok,
      harga,
      fee,
      tiket: {
        id: String(pesanan.id),
        namaPenumpang: String(pesanan.nama_penumpang || '-').trim() || '-',
        kodeTiket: String(pesanan.kode_tiket || '-'),
        tanggal: String(jadwal.tanggal),
        jam: String(jadwal.jam_berangkat || '00:00').slice(0, 5),
        kanal: String(pesanan.kanal || '-'),
        metode: mentahMetode || '-',
        kelompok,
        harga,
        fee,
        penjual: String(pesanan.petugas_jual || 'Tanpa penjual').trim() || 'Tanpa penjual',
        isAnak: pesanan.is_anak === true
      }
    })
  })

  // ---- 5) Susun angka ---------------------------------------------------
  mentah.forEach((m) => {
    const blok = pastikanPenyewa(m.operatorId)
    const barisKapal = pastikanKapal(blok, m.kapalId, m.namaKapal)

    tambahUang(blok.ringkas[m.kelompok], m.harga, m.fee)
    tambahUang(barisKapal.ringkas[m.kelompok], m.harga, m.fee)
    if (denganTiket) barisKapal.tiket.push(m.tiket)
  })

  petaPenyewa.forEach((blok) => {
    tutupRingkas(blok.ringkas)
    blok.kapal.forEach((k) => {
      tutupRingkas(k.ringkas)
      k.tiket.sort(
        (a, b) =>
          a.tanggal.localeCompare(b.tanggal) ||
          a.jam.localeCompare(b.jam) ||
          a.namaPenumpang.localeCompare(b.namaPenumpang)
      )
    })
    blok.kapal.sort((a, b) => a.namaKapal.localeCompare(b.namaKapal) || a.kunci.localeCompare(b.kunci))
  })

  const penyewa = Array.from(petaPenyewa.values()).sort((a, b) =>
    a.namaPenyewa.localeCompare(b.namaPenyewa) || a.operatorId.localeCompare(b.operatorId)
  )

  const total = ringkasKosong()
  penyewa.forEach((blok) => {
    ;(['qris', 'cash', 'lain', 'online'] as const).forEach((k) => {
      total[k] = gabungUang(total[k], blok.ringkas[k])
    })
  })
  tutupRingkas(total)

  return {
    mode,
    label: labelPeriode,
    penyewa,
    total,
    jumlahTiket: total.semua.tiket,
    adaLain: total.lain.tiket > 0,
    terpotong: hasilQuery.terpotong
  }
}
