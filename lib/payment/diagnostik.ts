// lib/payment/diagnostik.ts
// Pemeriksa bentuk MIDTRANS_SERVER_KEY + penerjemah penolakan Midtrans.
// KHUSUS SERVER (membaca process.env). Dipakai lib/payment/providers/midtrans.ts
// supaya pesan galat di layar pembeli menyebutkan SEBABNYA, bukan cuma "HTTP 403".
//
// Catatan hasil uji nyata (24 Des 2026) ke api.sandbox.midtrans.com:
//   - kunci asal/tidak sah  -> HTTP 401 body `{"error":"Unauthorized"}`
//     (BUKAN `status_message`! karena itu pesan lama jatuh ke "HTTP 401")
//   - 403 dari lapisan gateway (istio-envoy) juga memakai bentuk `{"error":...}`,
//     artinya permintaan ditolak SEBELUM sampai ke layanan transaksi: ini soal
//     izin Access Key (Core API/Write) atau kanal belum aktif, bukan nominal.

import { modePembayaran, serverKeyMidtrans } from './gerbang'

export type BentukKunci = {
  terisi: boolean
  /** Awalan saja (tidak rahasia): 'SB-Mid-server-' | 'Mid-server-' | 'SB-Mid-client-' | ... */
  awalan: string
  panjang: number
  adaSpasi: boolean
  adaKutip: boolean
}

function awalanKunci(kunci: string): string {
  const cocok = kunci.match(/^([A-Za-z]+(?:-[A-Za-z]+)*-(?:server|client)-)/)
  return cocok ? cocok[1] : ''
}

/** Ringkasan bentuk kunci untuk pesan galat/log — TIDAK pernah memuat isi rahasia. */
export function bentukKunciMidtrans(kunci: string = serverKeyMidtrans()): BentukKunci {
  return {
    terisi: kunci !== '',
    awalan: awalanKunci(kunci),
    panjang: kunci.length,
    adaSpasi: /\s/.test(kunci),
    adaKutip: /^["']|["']$/.test(kunci),
  }
}

/** Label pendek buat pesan galat, mis. "SB-Mid-server-… (46 karakter)". */
export function labelKunciMidtrans(kunci: string = serverKeyMidtrans()): string {
  const b = bentukKunciMidtrans(kunci)
  if (!b.terisi) return 'kosong'
  return `${b.awalan || '(awalan tak dikenal)'}… (${b.panjang} karakter)`
}

/**
 * Periksa bentuk MIDTRANS_SERVER_KEY sebelum memanggil Midtrans.
 * null = bentuk aman; string = pesan masalah yang harus diperbaiki di Vercel.
 */
export function periksaKunciMidtrans(kunci: string = serverKeyMidtrans()): string | null {
  if (!kunci) return 'MIDTRANS_SERVER_KEY belum diisi di environment server.'

  const b = bentukKunciMidtrans(kunci)
  if (b.adaSpasi) {
    return 'MIDTRANS_SERVER_KEY mengandung spasi/baris baru. Salin ulang dari Dashboard Midtrans tanpa spasi.'
  }
  if (b.adaKutip) {
    return 'MIDTRANS_SERVER_KEY dibungkus tanda kutip. Hapus tanda kutipnya di Vercel.'
  }
  if (/^SB-Mid-client-/i.test(kunci) || /^Mid-client-/i.test(kunci)) {
    return `MIDTRANS_SERVER_KEY berisi CLIENT key (${b.awalan}). Core API butuh SERVER key (SB-Mid-server-… di sandbox).`
  }

  const sandbox = modePembayaran() === 'sandbox'
  if (/^SB-Mid-server-/.test(kunci) && !sandbox) {
    return 'MIDTRANS_SERVER_KEY = key SANDBOX (SB-Mid-server-…) tapi PAYMENT_MODE=production.'
  }
  if (/^Mid-server-/.test(kunci) && sandbox) {
    return 'MIDTRANS_SERVER_KEY = key PRODUCTION (Mid-server-…) tapi PAYMENT_MODE=sandbox.'
  }
  if (!/^(SB-Mid-server-|Mid-server-)/.test(kunci)) {
    return `Bentuk MIDTRANS_SERVER_KEY tidak dikenal (${b.awalan || 'tanpa awalan'}). Harus berawalan SB-Mid-server- (sandbox) atau Mid-server- (production).`
  }
  return null
}

/** Terjemahan kode HTTP Midtrans -> saran perbaikan (dipakai di pesan galat). */
export function petunjukPenolakan(http: number): string {
  if (http === 401) {
    return 'Server Key salah/kedaluwarsa: cocokkan MIDTRANS_SERVER_KEY dengan Dashboard (Settings → Access Keys) dan PAYMENT_MODE.'
  }
  if (http === 403) {
    return 'Server Key ditolak: beri izin Core API/Write di Dashboard Midtrans (Settings → Access Keys) dan pastikan kanal sudah Active di Payment Channels.'
  }
  if (http === 402) {
    return 'Kanal belum aktif di Dashboard Midtrans (Settings → Payment Channels).'
  }
  if (http === 400 || http === 406) {
    return 'Data permintaan ditolak Midtrans: periksa nominal/order_id/parameter kanal.'
  }
  return 'Cek Dashboard Midtrans (Access Keys & Payment Channels).'
}
