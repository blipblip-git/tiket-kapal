// lib/sesiPerangkatServer.ts
// Bagian rahasia dari aturan "1 akun = 1 gadget" (HANYA SERVER).
// Token perangkat dibuat dengan crypto acak, bukan dari data yang bisa ditebak.

import crypto from 'crypto'
import { nilaiSesiPerangkat } from './sesiPerangkat'

/** Token acak 32 karakter hex untuk satu perangkat. */
export function buatTokenPerangkat(): string {
  return crypto.randomBytes(16).toString('hex')
}

/** Nilai siap simpan untuk profiles.sesi_aktif. */
export function nilaiSesiBaru(token: string, waktu = Date.now()): string {
  return nilaiSesiPerangkat(token, waktu)
}
