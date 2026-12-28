// Uji aturan BATAS PENJUALAN TIKET OFFLINE (lib/batasJualOffline.ts).
//
//   npm run uji:batas-jual
//   node scripts/uji-batas-jual.mjs
//
// Aturan pemilik (Des 2026):
//   * Admin Utama menentukan batas penjualan tiket OFFLINE (loket, agen,
//     terminal keberangkatan): 10, 15, 30 hari, ... hingga 1 tahun (365).
//   * bawaan 30 hari, rentang 1..365 — angka di luar itu dipotong,
//   * kosong/ngawur -> nilai bawaan (bukan crash),
//   * tanggal kosong/ngawur tidak boleh mengunci penjualan,
//   * patokan "hari ini" = WITA (UTC+8), bukan zona mesin.
//
// Butuh Node >= 22.18 karena berkas .ts diimpor langsung (type stripping).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import {
  BATAS_JUAL_OFFLINE_BAWAAN,
  BATAS_JUAL_OFFLINE_MAKS,
  BATAS_JUAL_OFFLINE_MIN,
  labelBatasJualOffline,
  lewatBatasJualOffline,
  pesanLewatBatasJualOffline,
  PILIHAN_BATAS_JUAL_OFFLINE,
  rapikanBatasJualOffline,
  tanggalMaksJualOffline,
  tanggalPanjangMaksJualOffline,
} from '../lib/batasJualOffline.ts'

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ${JSON.stringify(harap)})`)
  )
}

console.log('--- nilai bawaan ---')
cek('bawaan', BATAS_JUAL_OFFLINE_BAWAAN, 30)
cek('minimum', BATAS_JUAL_OFFLINE_MIN, 1)
cek('maksimum (1 tahun)', BATAS_JUAL_OFFLINE_MAKS, 365)
cek('pilihan cepat memuat 10/15/30/365', PILIHAN_BATAS_JUAL_OFFLINE, [10, 15, 30, 60, 90, 180, 365])

console.log('--- rapikanBatasJualOffline ---')
cek('kosong -> bawaan', rapikanBatasJualOffline(''), 30)
cek('undefined -> bawaan', rapikanBatasJualOffline(undefined), 30)
cek('null -> bawaan', rapikanBatasJualOffline(null), 30)
cek('teks ngawur -> bawaan', rapikanBatasJualOffline('abc'), 30)
cek('angka teks dipakai', rapikanBatasJualOffline('15'), 15)
cek('desimal dibulatkan', rapikanBatasJualOffline(14.6), 15)
cek('nol -> minimum 1', rapikanBatasJualOffline(0), 1)
cek('negatif -> minimum 1', rapikanBatasJualOffline(-5), 1)
cek('400 -> maksimum 365', rapikanBatasJualOffline(400), 365)
cek('365 tetap 365', rapikanBatasJualOffline(365), 365)

console.log('--- tanggalMaksJualOffline (patokan WITA) ---')
// 2026-12-28 10:00 WITA = 2026-12-28T02:00Z
const pagi = new Date('2026-12-28T02:00:00Z')
cek('30 hari dari 28 Des 2026', tanggalMaksJualOffline(30, pagi), '2027-01-27')
cek('15 hari dari 28 Des 2026', tanggalMaksJualOffline(15, pagi), '2027-01-12')
cek('10 hari dari 28 Des 2026', tanggalMaksJualOffline(10, pagi), '2027-01-07')
cek('365 hari (1 tahun)', tanggalMaksJualOffline(365, pagi), '2027-12-28')
// 2026-12-28 23:30 WITA = 2026-12-28T15:30Z (masih 28 Des di WITA)
const malam = new Date('2026-12-28T15:30:00Z')
cek('malam WITA tetap patokan 28 Des', tanggalMaksJualOffline(30, malam), '2027-01-27')
// 2026-12-28 00:30 WITA = 2026-12-27T16:30Z (di UTC masih 27 Des, di WITA sudah 28)
const dini = new Date('2026-12-27T16:30:00Z')
cek('dini hari WITA sudah 28 Des', tanggalMaksJualOffline(10, dini), '2027-01-07')

console.log('--- lewatBatasJualOffline ---')
cek('hari ini (28 Des) tidak lewat', lewatBatasJualOffline('2026-12-28', 30, pagi), false)
cek('tepat di batas (27 Jan) boleh', lewatBatasJualOffline('2027-01-27', 30, pagi), false)
cek('sehari setelah batas (28 Jan) ditolak', lewatBatasJualOffline('2027-01-28', 30, pagi), true)
cek('batas 15 hari: 12 Jan boleh', lewatBatasJualOffline('2027-01-12', 15, pagi), false)
cek('batas 15 hari: 13 Jan ditolak', lewatBatasJualOffline('2027-01-13', 15, pagi), true)
cek('batas 365: 28 Des 2027 boleh', lewatBatasJualOffline('2027-12-28', 365, pagi), false)
cek('batas 365: 29 Des 2027 ditolak', lewatBatasJualOffline('2027-12-29', 365, pagi), true)
cek('tanggal kosong -> jangan kunci', lewatBatasJualOffline('', 30, pagi), false)
cek('tanggal ngawur -> jangan kunci', lewatBatasJualOffline('besok', 30, pagi), false)
cek('nilai batas ngawur -> pakai bawaan 30', lewatBatasJualOffline('2027-02-01', 'xyz', pagi), true)

console.log('--- label & pesan ---')
cek('label', labelBatasJualOffline(15), '15 hari kedepan')
cek('tanggal panjang', tanggalPanjangMaksJualOffline(30, pagi), '27 Januari 2027')
const pesan = pesanLewatBatasJualOffline(30, pagi)
cek('pesan memuat angka batas', pesan.includes('maksimal 30 hari kedepan'), true)
cek('pesan memuat tanggal maks', pesan.includes('27 Januari 2027'), true)

console.log('')
if (gagal > 0) {
  console.log(`GAGAL: ${gagal} pemeriksaan tidak sesuai.`)
  process.exit(1)
}
console.log('SEMUA PEMERIKSAAN LULUS.')
