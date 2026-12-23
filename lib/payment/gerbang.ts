// lib/payment/gerbang.ts
// SEMUA saklar "boleh menagih uang sungguhan atau belum" ada di file ini.
// KHUSUS SERVER: memakai `node:crypto` dan membaca process.env, jangan diimpor
// dari komponen client, halaman `'use client'`, maupun proxy.ts (Edge).
//
// Urutan keputusan:
//   1. DEMO_MODE=true         -> gateway SELALU mati. Uji Midtrans hanya di REAL
//      (www.lintasair.com); demo.lintasair.com tidak boleh memanggil Midtrans.
//   2. PAYMENT_PROVIDER       -> 'midtrans' supaya gateway dipakai (bawaan 'manual').
//   3. PAYMENT_MODE           -> 'sandbox' | 'production'. SATU-SATUNYA sumber
//      mode; env `MIDTRANS_IS_PRODUCTION` sengaja TIDAK dipakai (kalau diisi beda,
//      hanya muncul peringatan dari `peringatanEnv()`).
//   4. ENABLE_PUBLIC_CHECKOUT -> 'true' = pembeli umum boleh membuat tagihan
//      NYATA di mode apa pun. Selain 'true' (bawaan kalau kosong): hanya tester
//      internal lewat `CHECKOUT_PREVIEW_KEY`, atau admin yang login.
//   5. ENABLE_SANDBOX_CHECKOUT -> 'true' = khusus UJI COBA: checkout publik
//      dibuka selama PAYMENT_MODE=sandbox (uang tidak ditarik, tagihan
//      ditandai is_test). Begitu PAYMENT_MODE=production saklar ini tidak
//      berlaku lagi, jadi lupa mematikannya tidak membuka penagihan nyata.
//
// Catatan: saklar DB `pengaturan_platform.online_aktif` (Pusat Kendali
// Lintasair) tetap menjadi tirai etalase: kalau MATI, /api/publik/pesan sudah
// menolak pesanan baru sebelum sampai ke file ini.

import { timingSafeEqual } from 'node:crypto'

function env(nama: string): string {
  return String(process.env[nama] || '').trim()
}

function envBenar(nama: string): boolean {
  return env(nama).toLowerCase() === 'true'
}

/** true = instalasi ini DEMO (demo.lintasair.com). */
export function apakahDemo(): boolean {
  return envBenar('DEMO_MODE') || envBenar('NEXT_PUBLIC_DEMO_MODE')
}

/** Provider gateway aktif. Bawaan 'manual' (belum ada gateway). */
export function providerGateway(): string {
  return (env('PAYMENT_PROVIDER') || 'manual').toLowerCase()
}

/** 'sandbox' | 'production'. Bawaan 'sandbox' supaya env yang lupa diisi tidak menagih uang nyata. */
export function modePembayaran(): 'sandbox' | 'production' {
  return env('PAYMENT_MODE').toLowerCase() === 'production' ? 'production' : 'sandbox'
}

/** Server key Midtrans sesuai mode (Sandbox & Production memakai key berbeda). */
export function serverKeyMidtrans(): string {
  return env('MIDTRANS_SERVER_KEY')
}

/** Client key hanya perlu kalau memakai Snap.js (UI sekarang custom / Core API). */
export function clientKeyMidtrans(): string {
  return env('MIDTRANS_CLIENT_KEY')
}

/**
 * true = Midtrans boleh dipanggil sama sekali: provider 'midtrans', server key
 * ada, dan BUKAN mode demo. Belum soal boleh/tidak publik memesan.
 */
export function gatewaySiap(): boolean {
  if (apakahDemo()) return false
  if (providerGateway() !== 'midtrans') return false
  return serverKeyMidtrans() !== ''
}

/** true = gateway sedang berjalan di mode UJI COBA (sandbox). */
export function modeSandbox(): boolean {
  return gatewaySiap() && modePembayaran() === 'sandbox'
}

/**
 * true = pengunjung umum boleh membuat tagihan NYATA.
 * Dua jalan: `ENABLE_PUBLIC_CHECKOUT=true` (etalase dibuka penuh), ATAU
 * `ENABLE_SANDBOX_CHECKOUT=true` selama mode sandbox (uji coba: VA/QRIS
 * sandbox, uang tidak ditarik, tagihan ditandai `is_test`).
 */
export function checkoutPublikTerbuka(): boolean {
  if (!gatewaySiap()) return false
  if (envBenar('ENABLE_PUBLIC_CHECKOUT')) return true
  return modePembayaran() === 'sandbox' && envBenar('ENABLE_SANDBOX_CHECKOUT')
}

/**
 * Cocokkan kunci pratinjau tester internal ke `CHECKOUT_PREVIEW_KEY`.
 * Kunci < 16 karakter dianggap tidak diatur (lebih baik tertutup daripada bocor).
 */
export function kunciPratinjauCocok(nilai: unknown): boolean {
  const kunci = env('CHECKOUT_PREVIEW_KEY')
  if (kunci.length < 16) return false
  const kirim = typeof nilai === 'string' ? nilai.trim() : ''
  if (!kirim) return false
  const a = Buffer.from(kirim)
  const b = Buffer.from(kunci)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * true = permintaan ini boleh membuat tagihan NYATA:
 * publik sudah dibuka ATAU tester internal membawa kunci pratinjau yang cocok.
 */
export function bolehBuatTagihan(kunciPratinjau?: unknown): boolean {
  if (checkoutPublikTerbuka()) return true
  if (!gatewaySiap()) return false
  return kunciPratinjauCocok(kunciPratinjau)
}

/**
 * Env yang saling bertentangan — untuk console.warn di server saat route
 * pembayaran mulai jalan. TIDAK mengubah keputusan apa pun.
 */
export function peringatanEnv(): string[] {
  const pesan: string[] = []

  const isProd = env('MIDTRANS_IS_PRODUCTION').toLowerCase()
  if (isProd === 'true' || isProd === 'false') {
    const diminta = isProd === 'true' ? 'production' : 'sandbox'
    if (diminta !== modePembayaran()) {
      pesan.push(
        `MIDTRANS_IS_PRODUCTION=${isProd} diabaikan; PAYMENT_MODE=${modePembayaran()} yang dipakai.`
      )
    }
  }

  const gateway = env('PAYMENT_GATEWAY').toLowerCase()
  if (gateway && gateway !== providerGateway()) {
    pesan.push(`PAYMENT_GATEWAY=${gateway} diabaikan; PAYMENT_PROVIDER=${providerGateway()} yang dipakai.`)
  }

  return pesan
}
