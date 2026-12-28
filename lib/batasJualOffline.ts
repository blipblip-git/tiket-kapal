// lib/batasJualOffline.ts
// ==================== BATAS PENJUALAN TIKET OFFLINE ====================
//
// Aturan pemilik (Des 2026): Admin Utama bisa membatasi PENJUALAN TIKET
// OFFLINE (petugas loket, agen, terminal keberangkatan) hanya sampai N hari
// ke depan — 10, 15, 30 hari, ... hingga 1 tahun (365 hari).
//
// Disimpan per penyewa di `pengaturan_sistem.batas_jual_offline_hari`
// (SQL: supabase/batas-jual-offline.sql).
//
// Penjualan ONLINE (pembeli lewat web) TIDAK dibatasi setelan ini.
//
// File ini MURNI (tanpa Supabase / DOM) dan sengaja TANPA import supaya bisa
// diuji langsung dengan Node: `npm run uji:batas-jual`.

export const BATAS_JUAL_OFFLINE_BAWAAN = 30
export const BATAS_JUAL_OFFLINE_MIN = 1
export const BATAS_JUAL_OFFLINE_MAKS = 365 // 1 tahun

/** Tombol cepat di /pengaturan (hari). */
export const PILIHAN_BATAS_JUAL_OFFLINE = [10, 15, 30, 60, 90, 180, 365] as const

const NAMA_BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]

/**
 * Tanggal WITA hari ini (YYYY-MM-DD).
 * Cermin `tanggalWITA()` di lib/hariIni.ts (sengaja ditulis ulang di sini
 * supaya file ini tetap tanpa import / bisa diuji Node).
 */
function tanggalWitaSekarang(sekarang: Date): string {
  const geser = new Date(sekarang.getTime() + 8 * 60 * 60 * 1000)
  if (Number.isNaN(geser.getTime())) return new Date().toISOString().slice(0, 10)
  return geser.toISOString().slice(0, 10)
}

/**
 * Angka batas yang aman dipakai di layar penjualan.
 * Kosong/ngawur -> bawaan (30). Di bawah 1 -> 1, di atas 365 -> 365.
 */
export function rapikanBatasJualOffline(nilai: unknown): number {
  const teks = String(nilai ?? '').trim()
  if (teks === '') return BATAS_JUAL_OFFLINE_BAWAAN
  const angka = Number(teks)
  if (!Number.isFinite(angka)) return BATAS_JUAL_OFFLINE_BAWAAN
  const bulat = Math.round(angka)
  if (bulat < BATAS_JUAL_OFFLINE_MIN) return BATAS_JUAL_OFFLINE_MIN
  if (bulat > BATAS_JUAL_OFFLINE_MAKS) return BATAS_JUAL_OFFLINE_MAKS
  return bulat
}

/** Tanggal paling jauh yang boleh dipilih / dijual (YYYY-MM-DD, WITA). */
export function tanggalMaksJualOffline(hari: unknown, sekarang: Date = new Date()): string {
  const n = rapikanBatasJualOffline(hari)
  const dasar = tanggalWitaSekarang(sekarang)
  const [th, bl, tg] = dasar.split('-').map(Number)
  const ms = Date.UTC(th, (bl || 1) - 1, tg || 1) + n * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * true kalau tanggal keberangkatan di luar batas penjualan offline.
 * Tanggal kosong/ngawur -> false (data aneh tidak boleh mengunci penjualan).
 */
export function lewatBatasJualOffline(
  tanggal: string,
  hari: unknown,
  sekarang: Date = new Date()
): boolean {
  const tgl = String(tanggal ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return false
  return tgl > tanggalMaksJualOffline(hari, sekarang)
}

/** "15 Januari 2027" — tanggal paling jauh versi manusia. */
export function tanggalPanjangMaksJualOffline(hari: unknown, sekarang: Date = new Date()): string {
  const tgl = tanggalMaksJualOffline(hari, sekarang)
  const [th, bl, tg] = tgl.split('-').map(Number)
  const namaBulan = NAMA_BULAN[(bl || 1) - 1] || ''
  return `${tg} ${namaBulan} ${th}`
}

/** "30 hari kedepan" untuk label pendek. */
export function labelBatasJualOffline(hari: unknown): string {
  return `${rapikanBatasJualOffline(hari)} hari kedepan`
}

/** Pesan penolakan seragam untuk semua layar penjualan offline. */
export function pesanLewatBatasJualOffline(hari: unknown, sekarang: Date = new Date()): string {
  const n = rapikanBatasJualOffline(hari)
  return (
    `Batas penjualan tiket offline: maksimal ${n} hari kedepan ` +
    `(sampai ${tanggalPanjangMaksJualOffline(n, sekarang)}). ` +
    'Pilih tanggal yang lebih dekat atau minta Admin Utama mengubah batasnya di menu Pengaturan.'
  )
}
