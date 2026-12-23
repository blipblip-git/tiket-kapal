// lib/payment/infoPublik.ts
// Bentuk satu baris `tagihan` yang boleh dibaca PEMBELI di layar pembayaran.
//
// Dipakai DUA route supaya halaman /pembayaran cukup punya satu bentuk data:
//   - GET  /api/publik/status  -> tagihan yang sedang dipoll
//   - POST /api/publik/tagihan -> tagihan yang baru dibuat
//
// Murni (tanpa I/O, tanpa env) sehingga aman diimpor route server mana pun.

import { ambilKanalMidtrans } from './kanal'

export type InfoTagihanPublik = {
  id: string
  kode_bayar: string
  status: string
  pg_provider: string | null
  is_test: boolean
  metode_kode: string | null
  kanal: string | null
  nama_kanal: string | null
  tipe_kanal: string | null
  payment_type: string | null
  va_bank: string | null
  va_nomor: string | null
  bill_key: string | null
  biller_code: string | null
  qr_string: string | null
  qr_url: string | null
  deeplink_url: string | null
  instruksi: string | null
  dasar: number
  biaya_layanan: number
  total_tagih: number
  expired_at: string | null
  paid_at: string | null
}

/** Baris tabel `tagihan` -> bentuk yang aman dikirim ke browser pembeli. */
export function infoTagihanPublik(
  tagihan: Record<string, any> | null | undefined
): InfoTagihanPublik | null {
  if (!tagihan) return null
  const kanal = ambilKanalMidtrans(String(tagihan.pg_channel || ''))
  return {
    id: String(tagihan.id || ''),
    kode_bayar: String(tagihan.kode_bayar || ''),
    status: String(tagihan.status || ''),
    pg_provider: tagihan.pg_provider || null,
    is_test: Boolean(tagihan.is_test),
    metode_kode: tagihan.metode_kode || null,
    kanal: tagihan.pg_channel || null,
    nama_kanal: kanal?.nama || null,
    tipe_kanal: kanal?.tipe || null,
    payment_type: tagihan.payment_type || null,
    va_bank: tagihan.va_bank || null,
    va_nomor: tagihan.va_nomor || null,
    bill_key: tagihan.bill_key || null,
    biller_code: tagihan.biller_code || null,
    qr_string: tagihan.qr_string || null,
    qr_url: tagihan.qr_url || null,
    deeplink_url: tagihan.deeplink_url || null,
    instruksi: tagihan.instruksi || null,
    dasar: Number(tagihan.dasar || 0),
    biaya_layanan: Number(tagihan.biaya_layanan || 0),
    total_tagih: Number(tagihan.total_tagih || 0),
    expired_at: tagihan.expired_at || null,
    paid_at: tagihan.paid_at || null,
  }
}
