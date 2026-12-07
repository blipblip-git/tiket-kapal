// lib/saklarPlatform.ts
//
// SAKLAR TAMPILAN (mode presentasi) milik pemilik situs.
// Dua saklar yang disimpan di database supaya berlaku untuk SEMUA perangkat
// dan SEMUA domain (REAL & DEMO) tanpa ubah kode:
//
//   1. fee_platform_tampil  -> false = kolom & laporan FEE PLATFORM (fee
//      offline/online milik platform) disembunyikan di semua laporan.
//      fee_platform_sejak   = kapan saklar ini terakhir diubah.
//   2. online_aktif         -> false = penjualan tiket lewat web DIPUTUS:
//      /api/publik/pesan menolak pesanan baru dan etalase publik menampilkan
//      pemberitahuan "ditutup sementara". Penjualan offline (petugas/agen/
//      loket) sama sekali tidak terpengaruh.
//      online_sejak         = kapan saklar online terakhir diubah, sehingga
//      Pusat Kendali Lintasair bisa menulis "tersambung sejak ...".
//
// ATURAN PENTING (permintaan pemilik, 8 Des 2026): saklar TIDAK berlaku
// mundur. Tidak ada data lama yang diubah/dihapus — penjualan yang sudah
// tercatat tetap seperti apa adanya; saklar hanya mengatur tampilan kolom
// dan menutup/membuka koneksi penjualan online SEJAK saat diubah.
//
// Semua kolom di atas ada di tabel `pengaturan_platform` (satu baris, sama
// seperti tarif fee). Kalau kolomnya belum ada (DB lama / SQL belum jalan)
// saklar dianggap MENYALA supaya sistem tidak tiba-tiba menyembunyikan
// laporan atau menutup penjualan.
//
// CATATAN PEMISAHAN FILE:
// file ini TIDAK memakai React sama sekali, karena dipakai juga oleh route
// server (app/api/publik/pesan) yang tidak boleh mengimpor hook. Hook React-nya
// ada di lib/useSaklarPlatform.ts.

import { supabase } from '@/lib/supabase'

export type SaklarPlatform = {
  /** true = kolom/laporan Fee Platform tampil seperti biasa. */
  feeTampil: boolean
  /** Kapan saklar Fee Platform terakhir diubah (ISO, null = belum pernah). */
  feeSejak: string | null
  /** true = pembeli boleh memesan tiket lewat web. */
  onlineAktif: boolean
  /** Kapan saklar online terakhir diubah (ISO, null = belum pernah). */
  onlineSejak: string | null
}

/** Nilai aman: semua saklar menyala (perilaku sistem sebelum ada saklar). */
export const SAKLAR_AWAL: SaklarPlatform = {
  feeTampil: true,
  feeSejak: null,
  onlineAktif: true,
  onlineSejak: null,
}

const KOLOM_SAKLAR = 'fee_platform_tampil, fee_platform_sejak, online_aktif, online_sejak'

// Cache modul: satu query per sesi perangkat. Dipakai hook (React) dan kode
// non-React yang butuh nilai saklar tanpa menunggu render.
let cache: SaklarPlatform | null = null
let sedangMemuat: Promise<SaklarPlatform> | null = null
// ID baris `pengaturan_platform` yang terakhir dibaca. Disimpan supaya simpan
// saklar cukup satu perjalanan ke database (tanpa query "cari id" dulu).
let idBaris: string | null = null
const pendengar = new Set<(nilai: SaklarPlatform) => void>()

function sebarkan(nilai: SaklarPlatform) {
  cache = nilai
  pendengar.forEach((dengar) => {
    try {
      dengarkan(nilai)
    } catch {
      // pendengar rusak tidak boleh menghentikan saklar lain
    }
  })
}

/** Baris database -> nilai saklar (kolom kosong/belum ada = menyala). */
function bacaBaris(baris: Record<string, unknown> | null | undefined): SaklarPlatform {
  const b = baris || {}
  return {
    feeTampil: b.fee_platform_tampil !== false,
    feeSejak: (b.fee_platform_sejak as string | null) ?? null,
    onlineAktif: b.online_aktif !== false,
    onlineSejak: (b.online_sejak as string | null) ?? null,
  }
}

/** Saklar yang sudah termuat di memori (default menyala sebelum dimuat). */
export function saklarTersimpan(): SaklarPlatform {
  return cache ?? SAKLAR_AWAL
}

/** Apakah nilai saklar sudah pernah dibaca dari database di perangkat ini. */
export function saklarSiap(): boolean {
  return cache !== null
}

/**
 * Ambil saklar dari database. Hasil di-cache; `paksa = true` memaksa query
 * ulang (dipakai API publik supaya perubahan saklar langsung terasa).
 */
export async function muatSaklarPlatform(paksa = false): Promise<SaklarPlatform> {
  if (!paksa && cache) return cache
  if (!paksa && sedangMemuat) return sedangMemuat

  const janji = (async (): Promise<SaklarPlatform> => {
    const { data, error } = await supabase
      .from('pengaturan_platform')
      .select(`id, ${KOLOM_SAKLAR}`)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!error) {
      const baris = data as Record<string, unknown> | null
      if (baris && typeof baris.id === 'string') idBaris = baris.id
      return bacaBaris(baris)
    }

    // Kolom saklar belum ada di DB ini: anggap semua menyala (jangan
    // mengubah perilaku apa pun sebelum SQL migrasi dijalankan).
    return { ...SAKLAR_AWAL }
  })()

  sedangMemuat = janji
  try {
    const nilai = await janji
    sebarkan(nilai)
    return nilai
  } finally {
    sedangMemuat = null
  }
}


/**
 * Pasang nilai saklar di layar SEKARANG (optimistic UI), tanpa menunggu
 * database. Dipakai tombol saklar supaya geseran langsung terasa.
 */
export function terapkanSaklarLokal(ubah: Partial<SaklarPlatform>): SaklarPlatform {
  const baru: SaklarPlatform = { ...saklarTersimpan(), ...ubah }
  sebarkan(baru)
  return baru
}

/**
 * Simpan saklar (khusus Superadmin — RLS pengaturan_platform mengizinkan).
 * Kolom `*_sejak` otomatis diisi waktu sekarang setiap kali saklar diubah,
 * sehingga "berlaku sejak" selalu jujur terhadap jam server.
 *
 * PENTING (permintaan pemilik, 8 Des 2026 — "toggle-nya lambat/melawan"):
 * nilai baru dipasang di layar LEBIH DULU lalu dikirim ke database. Versi lama
 * menunggu tiga perjalanan database berurutan (cari id -> update -> baca ulang)
 * sebelum tombol bergeser, jadi terasa macet. Kalau penyimpanan gagal, tampilan
 * dikembalikan ke nilai sebelumnya.
 */
export async function simpanSaklarPlatform(
  ubah: Partial<Pick<SaklarPlatform, 'feeTampil' | 'onlineAktif'>>,
  oleh?: string
): Promise<{ error?: string }> {
  const sekarang = new Date().toISOString()
  const isi: Record<string, unknown> = {}
  const tampilSekarang: Partial<SaklarPlatform> = {}

  if (typeof ubah.feeTampil === 'boolean') {
    isi.fee_platform_tampil = ubah.feeTampil
    isi.fee_platform_sejak = sekarang
    tampilSekarang.feeTampil = ubah.feeTampil
    tampilSekarang.feeSejak = sekarang
  }
  if (typeof ubah.onlineAktif === 'boolean') {
    isi.online_aktif = ubah.onlineAktif
    isi.online_sejak = sekarang
    tampilSekarang.onlineAktif = ubah.onlineAktif
    tampilSekarang.onlineSejak = sekarang
  }
  if (Object.keys(isi).length === 0) return {}

  isi.updated_at = sekarang
  if (oleh) isi.updated_by = oleh

  const sebelum = saklarTersimpan()
  sebarkan({ ...sebelum, ...tampilSekarang }) // geser tombol dulu (instan)

  // 1) Cari baris. Dilewati kalau id-nya sudah diingat dari pembacaan awal.
  if (!idBaris) {
    const { data: lama, error: errBaca } = await supabase
      .from('pengaturan_platform')
      .select('id')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (errBaca) {
      sebarkan(sebelum) // batalkan tampilan optimistis
      return { error: 'Gagal membaca pengaturan platform: ' + errBaca.message }
    }
    if (lama && typeof (lama as { id?: unknown }).id === 'string') {
      idBaris = (lama as { id: string }).id
    }
  }

  // 2) Simpan.
  const barisTersimpan = idBaris
    ? await supabase.from('pengaturan_platform').update(isi).eq('id', idBaris)
    : await supabase.from('pengaturan_platform').insert([isi])
  const error = barisTersimpan.error

  if (error) {
    sebarkan(sebelum) // gagal simpan -> kembalikan tombol ke posisi semula
    // Kolom saklar belum ada -> beri pesan yang jelas, bukan error mentah.
    if (
      /column .*(fee_platform_tampil|online_aktif|fee_platform_sejak|online_sejak).* does not exist/i.test(
        error.message
      )
    ) {
      return {
        error:
          'Kolom saklar belum ada di database. Jalankan SQL migrasi saklar (supabase/saklar-tampilan.sql) dulu.',
      }
    }
    return { error: 'Gagal menyimpan saklar: ' + error.message }
  }

  // 3) Baris baru hasil insert belum punya id di memori: baca ulang supaya
  //    penyimpanan berikutnya cukup update (bukan insert lagi). Untuk update
  //    biasa tidak perlu query tambahan, jadi tombol tetap terasa instan.
  if (!idBaris) {
    await muatSaklarPlatform(true)
  }

  return {}
}

/** Dengar perubahan saklar dari komponen lain di perangkat yang sama. */
export function pantauSaklarPlatform(dengar: (nilai: SaklarPlatform) => void): () => void {
  pendengar.add(dengar)
  if (cache) {
    try {
      dengarkan(cache)
    } catch {
      // abaikan
    }
  }
  return () => {
    pendengar.delete(dengar)
  }
}

/**
 * Hook React-nya ada di lib/useSaklarPlatform.ts (jangan di-re-export dari
 * sini): route server app/api/publik/pesan mengimpor file ini, dan modul yang
 * bergantung pada useEffect tidak boleh ikut masuk bundel Server Component.
 *
 * Teks status untuk ditampilkan di Pusat Kontrol.
 */
export function labelSejak(
  waktu: string | null,
  aktif: boolean,
  kataAktif: string,
  kataMati: string
): string {
  if (!waktu) return aktif ? kataAktif : kataMati
  const tgl = new Date(waktu)
  if (Number.isNaN(tgl.getTime())) return aktif ? kataAktif : kataMati
  const teks = tgl.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return `${aktif ? kataAktif : kataMati} sejak ${teks}`
}
