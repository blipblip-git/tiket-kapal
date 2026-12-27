// lib/beranda.ts
// Satu tempat untuk menjawab "halaman awal peran ini apa?".
//
// Dipakai tombol "Kembali" di halaman e-tiket/pembayaran dan layar galat
// (app/error.tsx). Sebelumnya tiap halaman menulis daftar role sendiri dan
// sebagian mengirim semua orang ke '/' — petugas/agen jadi kehilangan jalan
// pulang ke dasbornya setelah transaksi selesai.

import { getOperatorSession, type Profile } from '@/lib/supabase'
import { adalahKolektor } from '@/lib/kolektor'

type PenandaSesi = (Partial<Profile> & { role?: string | null; unit?: string | null }) | null | undefined

/** Rute dasbor untuk satu sesi operator. Tanpa sesi = beranda publik '/'. */
export function berandaUntuk(sesi: PenandaSesi): string {
  if (!sesi) return '/'
  const role = String(sesi.role || '').trim().toLowerCase()

  if (role === 'admin_utama') return '/dashboard'
  if (role === 'superadmin') return '/dashboard-superadmin'
  if (role === 'agen') return '/agen/jual-tiket'
  // Kolektor dicek lebih dulu: akun lama tersimpan sebagai petugas_loket + unit.
  if (adalahKolektor(sesi as { role?: string | null; unit?: string | null })) return '/dashboard/kolektor'
  if (role === 'petugas_loket' || role === 'petugas_mobile') return '/dashboard/loket'
  if (role === 'terminal_keberangkatan') return '/dashboard/keberangkatan'

  return '/'
}

/** Beranda berdasarkan sesi operator yang tersimpan di perangkat ini. */
export function berandaSesi(): string {
  return berandaUntuk(getOperatorSession())
}
