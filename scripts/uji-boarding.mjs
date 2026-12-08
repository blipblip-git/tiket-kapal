// Uji aturan jendela waktu scan boarding (lib/boardingBatas.ts).
//
//   npm run uji:boarding
//   node scripts/uji-boarding.mjs
//
// Latar belakang: 8 Des 2026 petugas melaporkan "scanner tidak bisa menyambung".
// Scanner ternyata sehat; /scan menolak tiket karena batas boarding dan pesan
// penolakannya menyesatkan. Uji ini mengunci ATURAN PEMILIK:
//   * scan dibuka 30 menit sebelum jam berangkat (boleh diatur),
//   * toleransi sesudah berangkat MAKSIMAL 5 MENIT — angka lebih besar
//     (mis. 120 menit) selalu dipaksa turun ke 5,
//   * kosong/ngawur -> nilai bawaan, bukan crash,
//   * data waktu aneh tidak mengunci petugas.
//
// Butuh Node >= 22.18 karena berkas .ts diimpor langsung (type stripping).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import {
  BATAS_BOARDING_BAWAAN,
  batasUntukForm,
  cekJendelaScan,
  labelBatasBoarding,
  normalisasiBatas,
  rapikanMenit,
  TUTUP_SESUDAH_MENIT_MAKS,
} from '../lib/boardingBatas.ts'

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
cek('bawaan buka', BATAS_BOARDING_BAWAAN.bukaSebelumMenit, 30)
cek('bawaan tutup (aturan maks 5)', BATAS_BOARDING_BAWAAN.tutupSesudahMenit, 5)
cek('batas keras tutup', TUTUP_SESUDAH_MENIT_MAKS, 5)

console.log('--- rapikanMenit ---')
cek('kosong -> bawaan', rapikanMenit('', 30), 30)
cek('null -> bawaan', rapikanMenit(null, 5), 5)
cek('teks ngawur -> bawaan', rapikanMenit('abc', 30), 30)
cek('angka teks dipakai', rapikanMenit('45', 30), 45)
cek('desimal dibulatkan', rapikanMenit(44.6, 30), 45)
cek('negatif -> 0', rapikanMenit(-10, 30), 0)
cek('terlalu besar -> 1440', rapikanMenit(99999, 30), 1440)

console.log('--- normalisasiBatas (tutup dipotong ke maks 5) ---')
cek('dua-duanya kosong', normalisasiBatas(undefined, null), {
  bukaSebelumMenit: 30,
  tutupSesudahMenit: 5,
})
cek('nol tetap nol', normalisasiBatas(0, 0), { bukaSebelumMenit: 0, tutupSesudahMenit: 0 })
cek('nilai penyewa wajar dipakai', normalisasiBatas('60', '4'), {
  bukaSebelumMenit: 60,
  tutupSesudahMenit: 4,
})
cek('penyewa minta 240 -> dipaksa 5', normalisasiBatas('60', '240'), {
  bukaSebelumMenit: 60,
  tutupSesudahMenit: 5,
})
cek('nilai lama 120 di database -> dipaksa 5', normalisasiBatas(30, 120), {
  bukaSebelumMenit: 30,
  tutupSesudahMenit: 5,
})

console.log('--- batasUntukForm ---')
cek('form kosong -> bawaan', batasUntukForm('', 30), '30')
cek('form ngawur -> bawaan', batasUntukForm('xyz', 5), '5')
cek('form angka dipakai', batasUntukForm('15', 120), '15')
cek('form tutup 9 -> dipotong 5', batasUntukForm('9', 5, TUTUP_SESUDAH_MENIT_MAKS), '5')

console.log('--- cekJendelaScan (bawaan 30 sebelum / maks 5 sesudah) ---')
cek('40 menit sebelum -> belum dibuka', cekJendelaScan(40, BATAS_BOARDING_BAWAAN), 'terlalu_awal')
cek('tepat 30 menit sebelum -> boleh', cekJendelaScan(30, BATAS_BOARDING_BAWAAN), 'boleh')
cek('tepat jam berangkat -> boleh', cekJendelaScan(0, BATAS_BOARDING_BAWAAN), 'boleh')
cek('tepat 5 menit sesudah -> boleh', cekJendelaScan(-5, BATAS_BOARDING_BAWAAN), 'boleh')
cek('6 menit sesudah -> terlambat', cekJendelaScan(-6, BATAS_BOARDING_BAWAAN), 'terlambat')
cek('batas 120 dari database diabaikan -> terlambat', cekJendelaScan(-30, { bukaSebelumMenit: 30, tutupSesudahMenit: 120 }), 'terlambat')
cek('selisih tidak valid -> jangan kunci', cekJendelaScan(Number.NaN, BATAS_BOARDING_BAWAAN), 'boleh')

console.log('--- skenario nyata 8 Des 2026 (kapal 15.00, scan 17.39) ---')
const selisihTelat = -159
cek('toleransi bawaan -> ditolak', cekJendelaScan(selisihTelat, BATAS_BOARDING_BAWAAN), 'terlambat')
cek('walau penyewa set 180 -> tetap ditolak', cekJendelaScan(selisihTelat, normalisasiBatas(30, 180)), 'terlambat')

console.log('--- labelBatasBoarding ---')
const label = labelBatasBoarding(BATAS_BOARDING_BAWAAN)
cek('label memuat angka buka', label.includes('30 menit sebelum'), true)
cek('label memuat angka tutup', label.includes('5 menit sesudah'), true)

console.log('')
if (gagal > 0) {
  console.log(`GAGAL: ${gagal} pemeriksaan tidak sesuai.`)
  process.exit(1)
}
console.log('SEMUA PEMERIKSAAN LULUS.')
