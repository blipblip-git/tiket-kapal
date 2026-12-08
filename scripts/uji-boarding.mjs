// Uji aturan jendela waktu scan boarding (lib/boardingBatas.ts).
//
//   npm run uji:boarding
//   node scripts/uji-boarding.mjs
//
// Latar belakang: 8 Des 2026 petugas melaporkan "scanner tidak bisa menyambung".
// Scanner ternyata sehat; /scan menolak semua tiket karena batas boarding lama
// hanya 5 menit sesudah jam berangkat. Uji ini mengunci perilaku baru:
//   * kosong/ngawur -> nilai bawaan, bukan crash,
//   * batas 0/120 menit dihitung dengan benar (termasuk tepat di batas),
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
cek('bawaan tutup', BATAS_BOARDING_BAWAAN.tutupSesudahMenit, 120)

console.log('--- rapikanMenit ---')
cek('kosong -> bawaan', rapikanMenit('', 30), 30)
cek('null -> bawaan', rapikanMenit(null, 120), 120)
cek('teks ngawur -> bawaan', rapikanMenit('abc', 30), 30)
cek('angka teks dipakai', rapikanMenit('45', 30), 45)
cek('desimal dibulatkan', rapikanMenit(44.6, 30), 45)
cek('negatif -> 0', rapikanMenit(-10, 30), 0)
cek('terlalu besar -> 1440', rapikanMenit(99999, 30), 1440)

console.log('--- normalisasiBatas ---')
cek('dua-duanya kosong', normalisasiBatas(undefined, null), {
  bukaSebelumMenit: 30,
  tutupSesudahMenit: 120,
})
cek('nol tetap nol', normalisasiBatas(0, 0), { bukaSebelumMenit: 0, tutupSesudahMenit: 0 })
cek('nilai penyewa dipakai', normalisasiBatas('60', '240'), {
  bukaSebelumMenit: 60,
  tutupSesudahMenit: 240,
})

console.log('--- batasUntukForm ---')
cek('form kosong -> bawaan', batasUntukForm('', 30), '30')
cek('form ngawur -> bawaan', batasUntukForm('xyz', 120), '120')
cek('form angka dipakai', batasUntukForm('15', 120), '15')

console.log('--- cekJendelaScan (bawaan 30 sebelum / 120 sesudah) ---')
cek('40 menit sebelum -> belum dibuka', cekJendelaScan(40, BATAS_BOARDING_BAWAAN), 'terlalu_awal')
cek('tepat 30 menit sebelum -> boleh', cekJendelaScan(30, BATAS_BOARDING_BAWAAN), 'boleh')
cek('tepat jam berangkat -> boleh', cekJendelaScan(0, BATAS_BOARDING_BAWAAN), 'boleh')
cek('5 menit sesudah (dulu DITOLAK) -> boleh', cekJendelaScan(-5, BATAS_BOARDING_BAWAAN), 'boleh')
cek('tepat 120 menit sesudah -> boleh', cekJendelaScan(-120, BATAS_BOARDING_BAWAAN), 'boleh')
cek('121 menit sesudah -> terlambat', cekJendelaScan(-121, BATAS_BOARDING_BAWAAN), 'terlambat')
cek('selisih tidak valid -> jangan kunci', cekJendelaScan(Number.NaN, BATAS_BOARDING_BAWAAN), 'boleh')

console.log('--- skenario nyata 8 Des 2026 (kapal 15.00, scan 17.39) ---')
const selisihTelat = -159
cek('toleransi bawaan 120 -> masih ditolak', cekJendelaScan(selisihTelat, BATAS_BOARDING_BAWAAN), 'terlambat')
cek('toleransi lama 5 -> juga ditolak', cekJendelaScan(selisihTelat, { bukaSebelumMenit: 30, tutupSesudahMenit: 5 }), 'terlambat')
cek('penyewa set 180 -> diterima', cekJendelaScan(selisihTelat, { bukaSebelumMenit: 30, tutupSesudahMenit: 180 }), 'boleh')

console.log('--- labelBatasBoarding ---')
const label = labelBatasBoarding(BATAS_BOARDING_BAWAAN)
cek('label memuat angka buka', label.includes('30 menit sebelum'), true)
cek('label memuat angka tutup', label.includes('120 menit sesudah'), true)

console.log('')
if (gagal > 0) {
  console.log(`GAGAL: ${gagal} pemeriksaan tidak sesuai.`)
  process.exit(1)
}
console.log('SEMUA PEMERIKSAAN LULUS.')
