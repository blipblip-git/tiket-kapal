// lib/batasJualOfflineDb.ts
//
// PEMBACA setelan batas penjualan tiket OFFLINE dari database.
// Aturan murninya (hitung tanggal maks, keputusan boleh jual) ada di
// lib/batasJualOffline.ts supaya bisa diuji tanpa browser.
//
// Batas disimpan per penyewa di `pengaturan_sistem.batas_jual_offline_hari`
// (SQL: supabase/batas-jual-offline.sql), bawaan 30 hari, rentang 1..365.
//
// Kalau kolomnya belum ada (SQL belum dijalankan), RLS menolak, atau jaringan
// bermasalah, fungsi di bawah SELALU mengembalikan nilai bawaan — layar
// penjualan tidak boleh rusak hanya karena setelan tidak terbaca.

import { supabase } from '@/lib/supabase'
import { BATAS_JUAL_OFFLINE_BAWAAN, rapikanBatasJualOffline } from './batasJualOffline'

export * from './batasJualOffline'

// Cache per operator: satu query per sesi perangkat.
const cache = new Map<string, number>()
const sedangMemuat = new Map<string, Promise<number>>()

/**
 * Ambil batas penjualan offline milik penyewa (Admin Utama) dari
 * pengaturan_sistem. `paksa = true` memaksa baca ulang dari database.
 */
export async function ambilBatasJualOffline(
  operatorId: string | null | undefined,
  paksa = false
): Promise<number> {
  const kunci = operatorId || 'platform'

  if (!paksa) {
    const tersimpan = cache.get(kunci)
    if (tersimpan !== undefined) return tersimpan

    const berjalan = sedangMemuat.get(kunci)
    if (berjalan) return berjalan
  }

  const janji = (async (): Promise<number> => {
    let query = supabase.from('pengaturan_sistem').select('batas_jual_offline_hari')

    query = operatorId ? query.eq('operator_id', operatorId) : query.is('operator_id', null)

    const { data, error } = await query
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error || !data) return BATAS_JUAL_OFFLINE_BAWAAN

    const baris = data as { batas_jual_offline_hari?: unknown }
    return rapikanBatasJualOffline(baris.batas_jual_offline_hari)
  })()

  sedangMemuat.set(kunci, janji)
  try {
    const nilai = await janji
    cache.set(kunci, nilai)
    return nilai
  } finally {
    sedangMemuat.delete(kunci)
  }
}

/** Buang cache (dipakai setelah Admin Utama menyimpan pengaturan). */
export function lupakanBatasJualOffline(): void {
  cache.clear()
}
