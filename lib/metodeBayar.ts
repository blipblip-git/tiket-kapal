// lib/metodeBayar.ts
// Label metode bayar untuk CETAKAN tiket (kartu e-tiket & printer thermal).
//
// Nilai mentah yang ditulis aplikasi ke `pembayaran.metode` (lihat
// app/loket-jual & app/agen/loket-jual):
// - 'cash_loket'      -> Cash (penjualan loket petugas & agen)
// - 'cash'            -> Cash (data lama / tiket manual)
// - 'simulasi_online' -> Qris (tombol QRIS loket + pembelian web)
//
// Aturan pengelompokannya sama dengan `kelompokMetode()` di lib/fee.ts, tetapi
// fungsi di sini murni (tanpa Supabase) supaya aman dipakai lib/thermalPrinter
// dan komponen kartu tiket.
export type LabelMetodeBayar = 'Cash' | 'Qris'

/** Label pendek di kanan TOTAL. `null` = metode tidak dikenali (jangan dicetak). */
export function labelMetodeBayar(metode: string | null | undefined): LabelMetodeBayar | null {
  const k = String(metode || '').trim().toLowerCase()
  if (!k) return null
  if (k.includes('qris') || k.includes('online') || k.includes('transfer')) return 'Qris'
  if (k.includes('cash') || k.includes('tunai') || k.includes('lunas')) return 'Cash'
  return null
}
