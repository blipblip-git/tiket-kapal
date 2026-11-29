// lib/payment/biayaAdmin.ts
// BIAYA ADMIN ONLINE per penyewa (per pemilik kapal).
//
// Kenapa ada:
// - `jadwal.harga` adalah harga tiket di loket. Itu hak pemilik kapal.
// - Pembeli online membayar harga tiket + BIAYA ADMIN penyewa. Biaya admin
//   inilah pendapatan platform untuk penjualan online, sehingga pemilik tetap
//   menerima harga tiket penuh walau tiketnya dibeli lewat web.
// - Nilainya DIATUR PER PENYEWA oleh Superadmin (kolom `profiles.fee` pada akun
//   Admin Utama penyewa, halaman Data Penyewa). Jadi satu platform bisa punya
//   biaya admin berbeda antar pemilik kapal.
//
// Urutan penentuan angka:
// 1. `pengaturan_platform.biaya_layanan_aktif = false` -> 0 (saklar darurat:
//    harga online dibuat sama dengan harga loket).
// 2. `profiles.fee_online` penyewa -> nilai itu, TERMASUK 0.
//    Sesuai keputusan pemilik: kolom fee kosong / 0 = memang 0 (tidak lagi
//    mengambil tarif global `pengaturan_platform.fee_online`).
// 3. Database lama yang belum punya kolom `fee_online` -> `profiles.fee`
//    (perilaku lama), terakhir tarif global.
//
// Catatan kolom: `profiles.fee` khusus fee/komisi AGEN. Biaya admin online
// penyewa sekarang punya kolom sendiri (`fee_online`), jadi tidak tercampur.
//
// Semua pembacaan aman untuk DB lama: kalau kolom/tabel belum ada, fungsi tetap
// mengembalikan angka bermakna dan tidak pernah melempar error.

import type { SupabaseClient } from '@supabase/supabase-js'
import { ambilFeePenyewa, rapikanFee } from '../feePenyewa'

export type SumberBiayaAdmin = 'penyewa' | 'platform' | 'nonaktif'

export type HasilBiayaAdmin = {
  /** Rupiah per tiket dewasa yang DITAMBAHKAN ke harga tiket online. */
  biaya: number
  /** Dari mana angka itu diambil. */
  sumber: SumberBiayaAdmin
  /** Nilai `fee_online` penyewa yang dipakai (0 = tanpa biaya admin). */
  feeOnline: number
  /** Alias lama dari `feeOnline` (dipakai kode/halaman terdahulu). */
  feePenyewa: number
  /** Fee offline penyewa (potongan penjualan offline, dipakai laporan). */
  feeOffline: number
  /** Apakah saklar `biaya_layanan_aktif` menyala. */
  aktif: boolean
}

/** Batas atas kewajaran: salah input 5 juta tidak boleh mengunci penjualan. */
const BATAS_ATAS = 1_000_000

function rupiah(nilai: unknown): number {
  const n = Number(nilai)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(BATAS_ATAS, Math.round(n))
}

/**
 * Normalisasi angka fee yang diketik Superadmin di form penyewa
 * (online maupun offline). Aturannya satu: bilangan bulat rupiah, 0..BATAS.
 */
export function rapikanBiayaAdmin(nilai: unknown): number {
  return rapikanFee(nilai)
}

const KOSONG: HasilBiayaAdmin = {
  biaya: 0,
  sumber: 'nonaktif',
  feeOnline: 0,
  feePenyewa: 0,
  feeOffline: 0,
  aktif: false,
}

/** Tarif global + saklar on/off dari `pengaturan_platform` (baris terbaru). */
async function setelanPlatform(
  admin: SupabaseClient
): Promise<{ feeOnline: number; aktif: boolean }> {
  const { data, error } = await admin
    .from('pengaturan_platform')
    .select('fee_online, fee_platform, biaya_layanan_aktif')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!error) {
    const baris = (data || {}) as Record<string, unknown>
    // fee_online otoritatif; fee_platform hanya cadangan DB lama.
    return {
      feeOnline: rupiah(baris.fee_online) || rupiah(baris.fee_platform),
      aktif: baris.biaya_layanan_aktif !== false,
    }
  }

  // DB lama: `fee_online` sudah ada tetapi `biaya_layanan_aktif` belum
  // (persis kondisi project DEMO sebelum `supabase/tagihan-online.sql`
  // dijalankan ulang). Tanpa langkah ini seluruh select di atas gagal dan
  // tarif jatuh ke `fee_platform` - angka 3.000 - padahal `fee_online` = 5.000.
  const { data: tanpaSaklar, error: errTanpaSaklar } = await admin
    .from('pengaturan_platform')
    .select('fee_online, fee_platform')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!errTanpaSaklar) {
    const baris = (tanpaSaklar || {}) as Record<string, unknown>
    // Saklar dianggap menyala: kolomnya belum ada, jadi belum pernah dimatikan.
    return {
      feeOnline: rupiah(baris.fee_online) || rupiah(baris.fee_platform),
      aktif: true,
    }
  }

  // DB paling lama: baru punya `fee_platform`.
  const { data: lama } = await admin
    .from('pengaturan_platform')
    .select('fee_platform')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return { feeOnline: rupiah((lama as Record<string, unknown> | null)?.fee_platform), aktif: true }
}

/**
 * Biaya admin online per tiket untuk satu penyewa.
 * `operatorId` = pemilik kapal/jadwal (`jadwal.operator_id`), bukan penjual.
 */
export async function biayaAdminPenyewa(
  admin: SupabaseClient | null,
  operatorId: string | null | undefined
): Promise<HasilBiayaAdmin> {
  if (!admin) return KOSONG

  const pemilik = operatorId ? String(operatorId) : ''
  const [platform, feePenyewa] = await Promise.all([
    setelanPlatform(admin),
    ambilFeePenyewa(pemilik || null, admin),
  ])

  // 0 = memang tanpa biaya admin. Tarif global hanya dipakai kalau kolom per
  // penyewa belum ada sama sekali di database lama.
  const biaya = feePenyewa.kolomAda ? feePenyewa.online : feePenyewa.online || platform.feeOnline

  if (!platform.aktif) {
    return { ...KOSONG, feeOnline: biaya, feePenyewa: biaya, feeOffline: feePenyewa.offline, aktif: false }
  }

  return {
    biaya,
    sumber: biaya > 0 ? 'penyewa' : 'nonaktif',
    feeOnline: biaya,
    feePenyewa: biaya,
    feeOffline: feePenyewa.offline,
    aktif: true,
  }
}

