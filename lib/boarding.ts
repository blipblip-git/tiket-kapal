// lib/boarding.ts
//
// PEMBACA setelan jendela scan boarding dari database.
// Aturan murninya (hitung menit, keputusan boleh scan) ada di
// lib/boardingBatas.ts supaya bisa diuji tanpa browser.
//
// Batas disimpan per penyewa di `pengaturan_sistem`:
//   boarding_buka_menit   -> default 30 (boleh diatur)
//   boarding_tutup_menit  -> default 5, MAKSIMAL 5 (aturan pemilik)
// (SQL: supabase/boarding-toleransi.sql)
//
// Kalau kolomnya belum ada, RLS menolak, atau jaringan bermasalah, fungsi di
// bawah SELALU mengembalikan nilai bawaan - halaman /scan tidak boleh rusak
// hanya karena setelan tidak terbaca.

import { supabase } from '@/lib/supabase'
import { BATAS_BOARDING_BAWAAN, normalisasiBatas, type BatasBoarding } from './boardingBatas'

export * from './boardingBatas'

// Cache per operator: satu query per sesi perangkat. /scan memanggil ini sekali
// saat halaman dibuka, bukan setiap tembakan, supaya tembakan tetap instan.
const cache = new Map<string, BatasBoarding>()
const sedangMemuat = new Map<string, Promise<BatasBoarding>>()

/**
 * Ambil batas boarding milik penyewa (Admin Utama) dari pengaturan_sistem.
 * `paksa = true` memaksa baca ulang dari database.
 */
export async function ambilBatasBoarding(
  operatorId: string | null | undefined,
  paksa = false
): Promise<BatasBoarding> {
  const kunci = operatorId || 'platform'

  if (!paksa) {
    const tersimpan = cache.get(kunci)
    if (tersimpan) return tersimpan

    const berjalan = sedangMemuat.get(kunci)
    if (berjalan) return berjalan
  }

  const janji = (async (): Promise<BatasBoarding> => {
    let query = supabase
      .from('pengaturan_sistem')
      .select('boarding_buka_menit, boarding_tutup_menit')

    query = operatorId ? query.eq('operator_id', operatorId) : query.is('operator_id', null)

    const { data, error } = await query
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error || !data) return { ...BATAS_BOARDING_BAWAAN }

    const baris = data as { boarding_buka_menit?: unknown; boarding_tutup_menit?: unknown }
    return normalisasiBatas(baris.boarding_buka_menit, baris.boarding_tutup_menit)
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
export function lupakanBatasBoarding(): void {
  cache.clear()
}
