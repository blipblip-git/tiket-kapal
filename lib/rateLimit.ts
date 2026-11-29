// lib/rateLimit.ts
// Pembatas sederhana untuk API publik (anti-spam).
//
// Ada dua lapis:
// 1. `kenaBatasBersama` — memakai tabel `rate_limit` di database (lewat RPC
//    fn_rate_limit) sehingga SEMUA instance server melihat catatan yang sama.
//    Ini lapis utama; wajib untuk login & endpoint publik yang sensitif.
// 2. `kenaBatas` / `catatPermintaan` — cadangan di memori proses, dipakai kalau
//    RPC database belum tersedia (mis. SQL belum dijalankan) atau gagal.

import type { SupabaseClient } from '@supabase/supabase-js'

type Catatan = { jumlah: number; mulai: number }

const catatan = new Map<string, Catatan>()

export function kunciIp(request: Request, awalan: string) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'tanpa-ip'
  return `${awalan}|${ip}`
}

export function kenaBatas(kunci: string, batas: number, jendelaMs: number): boolean {
  const data = catatan.get(kunci)
  if (!data) return false
  if (Date.now() - data.mulai > jendelaMs) {
    catatan.delete(kunci)
    return false
  }
  return data.jumlah >= batas
}

export function catatPermintaan(kunci: string, jendelaMs: number) {
  const data = catatan.get(kunci)
  if (!data || Date.now() - data.mulai > jendelaMs) {
    catatan.set(kunci, { jumlah: 1, mulai: Date.now() })
    return
  }
  data.jumlah += 1
}

export function hapusKunci(kunci: string) {
  catatan.delete(kunci)
}

/**
 * True = batas TERCAPAI (permintaan harus ditolak). Penghitungan dilakukan di
 * database supaya tidak bisa dilewati dengan berpindah instance server.
 * Kalau RPC belum ada / error, otomatis memakai catatan memori.
 */
export async function kenaBatasBersama(
  sb: SupabaseClient | null,
  kunci: string,
  batas: number,
  jendelaMs: number
): Promise<boolean> {
  if (sb) {
    try {
      const { data, error } = await sb.rpc('fn_rate_limit', {
        p_kunci: kunci,
        p_batas: batas,
        p_jendela_detik: Math.max(1, Math.ceil(jendelaMs / 1000))
      })
      if (!error && typeof data === 'boolean') return !data
      if (error) {
        // PGRST202 = fungsi belum ada (SQL belum dijalankan) → pakai memori.
        console.warn('rate limit bersama tidak tersedia:', error.message)
      }
    } catch (err) {
      console.warn('rate limit bersama gagal:', err instanceof Error ? err.message : 'kesalahan tidak dikenal')
    }
  }

  if (kenaBatas(kunci, batas, jendelaMs)) return true
  catatPermintaan(kunci, jendelaMs)
  return false
}

