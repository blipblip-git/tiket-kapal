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
// Urutan penentuan angka (yang pertama menang):
// 1. `pengaturan_platform.biaya_layanan_aktif = false` -> 0 (saklar darurat:
//    harga online dibuat sama dengan harga loket).
// 2. `profiles.fee` penyewa > 0 -> nilai itu.
// 3. `pengaturan_platform.fee_online` -> tarif global (perilaku lama).
//
// Catatan kolom: `profiles.fee` nullable (default 0) dan juga dipakai akun Agen
// untuk komisi agen. Keduanya tidak pernah tercampur karena fungsi ini hanya
// membaca baris akun Admin Utama milik penyewa pemilik jadwal.
//
// Semua pembacaan aman untuk DB lama: kalau kolom/tabel belum ada, fungsi tetap
// mengembalikan angka bermakna dan tidak pernah melempar error.

import type { SupabaseClient } from '@supabase/supabase-js'

export type SumberBiayaAdmin = 'penyewa' | 'platform' | 'nonaktif'

export type HasilBiayaAdmin = {
  /** Rupiah per tiket dewasa yang DITAMBAHKAN ke harga tiket online. */
  biaya: number
  /** Dari mana angka itu diambil (dipakai untuk rincian di halaman bayar). */
  sumber: SumberBiayaAdmin
  /** Tarif global `fee_online` yang sedang berlaku (0 kalau belum diatur). */
  feeOnline: number
  /** Nilai yang tersimpan di profil penyewa (0 = belum diisi / ikut global). */
  feePenyewa: number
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
 * Normalisasi biaya admin yang diketik Superadmin di form penyewa.
 * Dipakai route tambah/edit penyewa (real & demo) supaya aturannya satu:
 * bilangan bulat rupiah, minimal 0, maksimal BATAS_ATAS.
 */
export function rapikanBiayaAdmin(nilai: unknown): number {
  return rupiah(nilai)
}

const KOSONG: HasilBiayaAdmin = {
  biaya: 0,
  sumber: 'nonaktif',
  feeOnline: 0,
  feePenyewa: 0,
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

/** Biaya admin yang tersimpan di profil penyewa pemilik jadwal. */
async function setelanPenyewa(admin: SupabaseClient, operatorId: string | null): Promise<number> {
  if (!operatorId) return 0
  const { data, error } = await admin
    .from('profiles')
    .select('fee')
    .eq('id', operatorId)
    .maybeSingle()
  // Kolom `fee` belum ada di DB lama -> anggap belum diatur.
  if (error || !data) return 0
  return rupiah((data as Record<string, unknown>).fee)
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
    setelanPenyewa(admin, pemilik || null),
  ])

  if (!platform.aktif) {
    return { ...KOSONG, feeOnline: platform.feeOnline, feePenyewa, aktif: false }
  }

  if (feePenyewa > 0) {
    return {
      biaya: feePenyewa,
      sumber: 'penyewa',
      feeOnline: platform.feeOnline,
      feePenyewa,
      aktif: true,
    }
  }

  return {
    biaya: platform.feeOnline,
    sumber: platform.feeOnline > 0 ? 'platform' : 'nonaktif',
    feeOnline: platform.feeOnline,
    feePenyewa,
    aktif: true,
  }
}
