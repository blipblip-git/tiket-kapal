// lib/totp.ts
// TOTP (RFC 6238) untuk 2FA: 6 digit, 30 detik, HMAC-SHA1 — kompatibel dengan
// Google Authenticator, Authy, Microsoft Authenticator, dsb.
// Ditulis sendiri supaya tidak menambah dependensi baru.
//
// HANYA SERVER (memakai node:crypto). Jangan di-import dari komponen client.

import crypto from 'crypto'

const ALFABET_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const LANGKAH_DETIK = 30
const DIGIT = 6

/** Encode buffer ke base32 (format rahasia authenticator, tanpa padding). */
export function base32Encode(buf: Buffer): string {
  let bit = ''
  for (const b of buf) bit += b.toString(2).padStart(8, '0')

  let hasil = ''
  for (let i = 0; i < bit.length; i += 5) {
    hasil += ALFABET_BASE32[parseInt(bit.slice(i, i + 5).padEnd(5, '0'), 2)]
  }
  return hasil
}

/** Decode base32 (spasi/strip diabaikan, huruf kecil diterima). */
export function base32Decode(teks: string): Buffer {
  const bersih = String(teks || '').toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bit = ''
  for (const c of bersih) bit += ALFABET_BASE32.indexOf(c).toString(2).padStart(5, '0')

  const bytes: number[] = []
  for (let i = 0; i + 8 <= bit.length; i += 8) {
    bytes.push(parseInt(bit.slice(i, i + 8), 2))
  }
  return Buffer.from(bytes)
}

/** Rahasia baru: 20 byte acak (160 bit) dalam base32. */
export function buatRahasiaTotp(): string {
  return base32Encode(crypto.randomBytes(20))
}

function kodePadaLangkah(rahasia: Buffer, langkah: number): string {
  const buf = Buffer.alloc(8)
  // 64-bit counter big-endian; langkah masih jauh di bawah 2^32 sehingga
  // bagian atas selalu 0.
  buf.writeUInt32BE(Math.floor(langkah / 0x100000000), 0)
  buf.writeUInt32BE(langkah % 0x100000000, 4)

  const h = crypto.createHmac('sha1', rahasia).update(buf).digest()
  const offset = h[h.length - 1] & 0x0f
  const kode =
    ((h[offset] & 0x7f) << 24) |
    (h[offset + 1] << 16) |
    (h[offset + 2] << 8) |
    h[offset + 3]

  return String(kode % 10 ** DIGIT).padStart(DIGIT, '0')
}

/** Kode TOTP untuk waktu tertentu (default sekarang). */
export function kodeTotp(rahasiaBase32: string, waktuMs = Date.now()): string {
  const rahasia = base32Decode(rahasiaBase32)
  if (rahasia.length === 0) return ''
  return kodePadaLangkah(rahasia, Math.floor(waktuMs / 1000 / LANGKAH_DETIK))
}

function samaPersis(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/**
 * Verifikasi kode 6 digit. Toleransi ±1 langkah (total ±30 detik) untuk
 * selisih jam HP pengguna terhadap server.
 */
export function verifikasiTotp(
  kode: string,
  rahasiaBase32: string,
  opsi: { jendela?: number; waktuMs?: number } = {}
): boolean {
  const bersih = String(kode || '').replace(/\D/g, '')
  if (bersih.length !== DIGIT) return false

  const rahasia = base32Decode(rahasiaBase32)
  if (rahasia.length === 0) return false

  const jendela = opsi.jendela ?? 1
  const langkahSekarang = Math.floor((opsi.waktuMs ?? Date.now()) / 1000 / LANGKAH_DETIK)

  for (let geser = -jendela; geser <= jendela; geser++) {
    const langkah = langkahSekarang + geser
    if (langkah < 0) continue
    if (samaPersis(bersih, kodePadaLangkah(rahasia, langkah))) return true
  }
  return false
}

/** URI otpauth:// untuk ditampilkan sebagai QR atau ditulis manual di aplikasi. */
export function uriOtpauth(opsi: { rahasia: string; akun: string; penerbit?: string }): string {
  const penerbit = opsi.penerbit || 'Lintasair'
  const akun = String(opsi.akun || 'akun')
  const label = `${encodeURIComponent(penerbit)}:${encodeURIComponent(akun)}`
  const parameter = new URLSearchParams({
    secret: opsi.rahasia,
    issuer: penerbit,
    algorithm: 'SHA1',
    digits: String(DIGIT),
    period: String(LANGKAH_DETIK)
  })
  return `otpauth://totp/${label}?${parameter.toString()}`
}

/** Kode cadangan sekali pakai, format "xxxxx-xxxxx" (50 bit acak). */
export function buatKodeCadangan(jumlah = 8): string[] {
  const hasil: string[] = []
  for (let i = 0; i < jumlah; i++) {
    const acak = crypto.randomBytes(5).toString('hex') // 10 karakter hex
    hasil.push(`${acak.slice(0, 5)}-${acak.slice(5)}`)
  }
  return hasil
}
