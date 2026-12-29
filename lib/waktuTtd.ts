// lib/waktuTtd.ts
// Satu-satunya format "TANGGAL + JAM TANDA TANGAN" manifest Syahbandar:
// dipakai layar /syahbandar, kotak tanda tangan PDF manifest (lib/pdfManifest),
// blok cetak (components/ManifestPenumpang), dan daftar Approval Manifest.
//
// Kenapa dikunci WITA: petugas menandatangani di Tarakan / Tanjung Selor
// (UTC+8), sedangkan server Vercel & browser bisa memakai zona lain. Waktu
// tanda tangan WAJIB sebanding dengan jam keberangkatan (juga WITA), supaya
// bisa dinilai "ditandatangani sebelum atau sesudah kapal berangkat".
//
// Contoh: '2026-12-29T06:05:00.000Z' -> '29 Des 2026 14:05 WITA'

import { ZONA_WITA } from '@/lib/hariIni'

/** Batas panjang alasan revisi (layar, database, dan cetak memakai angka ini). */
export const ALASAN_REVISI_MAKS = 200

/** Rapikan alasan revisi: satu spasi, tanpa baris baru, dipotong ke batas. */
export function rapikanAlasanRevisi(teks?: string | null): string {
  return String(teks || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ALASAN_REVISI_MAKS)
}

/** ISO / Date -> '29 Des 2026 14:05 WITA'. String kosong kalau tidak valid. */
export function formatWaktuTtd(iso?: string | null): string {
  const teks = String(iso || '').trim()
  if (!teks) return ''
  const waktu = new Date(teks)
  if (Number.isNaN(waktu.getTime())) return ''

  try {
    const bagian = new Intl.DateTimeFormat('id-ID', {
      timeZone: ZONA_WITA,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(waktu)
    const ambil = (tipe: string) => bagian.find((b) => b.type === tipe)?.value || ''
    const tanggal = `${ambil('day')} ${ambil('month')} ${ambil('year')}`.trim()
    const jam = `${ambil('hour')}:${ambil('minute')}`
    if (tanggal && jam) return `${tanggal} ${jam} WITA`
  } catch {
    // Intl gagal di runtime tertentu -> pakai geseran tetap +08:00 di bawah.
  }

  const geser = new Date(waktu.getTime() + 8 * 60 * 60 * 1000)
  const dua = (n: number) => String(n).padStart(2, '0')
  const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  return `${dua(geser.getUTCDate())} ${bulan[geser.getUTCMonth()]} ${geser.getUTCFullYear()} ${dua(
    geser.getUTCHours()
  )}:${dua(geser.getUTCMinutes())} WITA`
}
