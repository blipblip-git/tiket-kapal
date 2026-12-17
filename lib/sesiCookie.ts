// lib/sesiCookie.ts
// Token sesi yang bersifat RAHASIA disimpan di cookie HttpOnly — bukan
// localStorage — supaya tidak bisa dibaca JavaScript (XSS tidak bisa mencurinya).
//
//   lintasair_sesi     = token perangkat "1 akun = 1 gadget" (heartbeat /api/auth/sesi)
//   lintasair_kolektor = token API laporan kolektor (read-only, terkunci ke akun)
//
// Atribut: HttpOnly + SameSite=Lax + Path=/ + Secure (hanya di produksi, karena
// pengembangan lokal memakai http://localhost).
//
// HANYA SERVER.

import type { NextResponse } from 'next/server'

export const COOKIE_SESI_PERANGKAT = 'lintasair_sesi'
export const COOKIE_KOLEKTOR = 'lintasair_kolektor'

const AMAN = process.env.NODE_ENV === 'production'
const UMUR_PERANGKAT_DETIK = 30 * 24 * 60 * 60 // 30 hari (diperbarui tiap login)
const UMUR_KOLEKTOR_DETIK = 12 * 60 * 60 // sama dengan umur token kolektor

function opsi(httpOnly: boolean, maxAgeDetik: number) {
  return {
    httpOnly,
    secure: AMAN,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeDetik
  }
}

/** Baca satu cookie dari header request (tanpa pustaka tambahan). */
export function bacaCookie(request: Request, nama: string): string {
  const mentah = request.headers.get('cookie') || ''
  for (const bagian of mentah.split(';')) {
    const potong = bagian.trim()
    const sama = potong.indexOf('=')
    if (sama < 1) continue
    if (potong.slice(0, sama) === nama) {
      try {
        return decodeURIComponent(potong.slice(sama + 1))
      } catch {
        return potong.slice(sama + 1)
      }
    }
  }
  return ''
}

export function pasangCookiePerangkat(res: NextResponse, token: string): void {
  if (!token) return
  res.cookies.set(COOKIE_SESI_PERANGKAT, token, opsi(true, UMUR_PERANGKAT_DETIK))
}

export function pasangCookieKolektor(res: NextResponse, token: string): void {
  if (!token) return
  res.cookies.set(COOKIE_KOLEKTOR, token, opsi(true, UMUR_KOLEKTOR_DETIK))
}

/** Dipanggil saat login berhasil: pasang token perangkat + (bila kolektor) token laporan. */
export function pasangCookieSesi(
  res: NextResponse,
  data: { tokenPerangkat?: string | null; tokenKolektor?: string | null }
): void {
  if (data.tokenPerangkat) pasangCookiePerangkat(res, data.tokenPerangkat)
  if (data.tokenKolektor) pasangCookieKolektor(res, data.tokenKolektor)
}

/** Hapus cookie sesi (logout / sesi tidak sah). */
export function hapusCookieSesi(res: NextResponse): void {
  res.cookies.set(COOKIE_SESI_PERANGKAT, '', opsi(true, 0))
  res.cookies.set(COOKIE_KOLEKTOR, '', opsi(true, 0))
}
