// lib/ringkasanPenumpang.ts
// Satu pintu untuk menghitung komposisi penumpang yang dipakai SEMUA laporan:
//
//   TOTAL PENUMPANG = 4 ORANG
//   DEWASA (L) = 1    DEWASA (P) = 1
//   ANAK       = 1    BAYI       = 1
//
// Aturan (permintaan pemilik, 6 Des 2026):
//   - DEWASA : bayar penuh, bukan anak, bukan bayi. Dipecah L/P sesuai KTP.
//   - ANAK   : > 3 th. BAYAR PENUH 1 tiket & punya kursi sendiri (kode ANK-).
//   - BAYI   : < 3 th. GRATIS, dipangku, tanpa kursi (kolom is_balita).
// Total penumpang = DEWASA + ANAK + BAYI (semua yang ikut naik kapal).
//
// Baris "bayi" pada data lama hanya dikenali dari kode tiket BALITA-..., dan
// baris "anak" dari kode ANK-... — sama seperti lib/publikPesanan.ts — supaya
// laporan tetap benar walau RPC/kolom is_anak belum ada di database lama.

import { kategoriPenumpang, type KategoriPenumpang } from './kodePenumpang'

export type HitungPenumpang = {
  dewasaL: number
  dewasaP: number
  /** Dewasa yang jenis kelaminnya belum diisi (data lama) — tetap dihitung. */
  dewasaLain: number
  anak: number
  bayi: number
}

export function kosongPenumpang(): HitungPenumpang {
  return { dewasaL: 0, dewasaP: 0, dewasaLain: 0, anak: 0, bayi: 0 }
}

export function totalPenumpang(h: HitungPenumpang): number {
  return h.dewasaL + h.dewasaP + h.dewasaLain + h.anak + h.bayi
}

export function tambahPenumpang(a: HitungPenumpang, b: HitungPenumpang): HitungPenumpang {
  return {
    dewasaL: a.dewasaL + b.dewasaL,
    dewasaP: a.dewasaP + b.dewasaP,
    dewasaLain: a.dewasaLain + b.dewasaLain,
    anak: a.anak + b.anak,
    bayi: a.bayi + b.bayi
  }
}

type BarisPenumpang = {
  jenis_kelamin?: string | null
  is_balita?: boolean | null
  is_anak?: boolean | null
  kode_tiket?: string | null
}

/** Kategori satu baris; kode tiket jadi cadangan kalau kolomnya tidak ada. */
export function kategoriBaris(row: BarisPenumpang): KategoriPenumpang {
  const kode = String(row?.kode_tiket || '')
  return kategoriPenumpang({
    is_balita: typeof row?.is_balita === 'boolean' ? row.is_balita : /^BALITA/i.test(kode),
    is_anak: typeof row?.is_anak === 'boolean' ? row.is_anak : /^ANK-/i.test(kode)
  })
}

/** Hitung komposisi dari daftar baris pesanan (satu baris = satu penumpang). */
export function hitungPenumpang(rows: Iterable<BarisPenumpang>): HitungPenumpang {
  const hasil = kosongPenumpang()
  for (const row of rows) {
    tambahBaris(hasil, row)
  }
  return hasil
}

/** Tambahkan satu baris ke penghitung (dipakai saat data sudah berbentuk agregat). */
export function tambahBaris(h: HitungPenumpang, row: BarisPenumpang): void {
  const kategori = kategoriBaris(row)
  if (kategori === 'bayi') {
    h.bayi += 1
    return
  }
  if (kategori === 'anak') {
    h.anak += 1
    return
  }
  const jk = String(row?.jenis_kelamin || '').trim().toUpperCase()
  if (jk === 'L') h.dewasaL += 1
  else if (jk === 'P') h.dewasaP += 1
  else h.dewasaLain += 1
}
