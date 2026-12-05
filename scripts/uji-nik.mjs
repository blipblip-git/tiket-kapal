// Uji aturan NIK (lib/nik.ts): penyamaran untuk layar/cetak/publik dan
// penyimpanan ke kolom `pesanan.nik`.
//
//   npm run uji:nik
//   node scripts/uji-nik.mjs
//
// Butuh Node >= 22.18 karena berkas .ts diimpor langsung (type stripping).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import {
  bersihkanNik,
  maskNikCetak,
  maskNikLayar,
  nikTersamar,
  nikUtuh,
  pesanNikTidakValid,
  pesanNomorHpWajib,
} from '../lib/nik.ts'

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ${JSON.stringify(harap)})`)
  )
}

const NIK = '6471015508900001'

// --- 1. Masking layar: 4 digit depan & 4 digit belakang -------------------
cek('maskNikLayar(utuh)', maskNikLayar(NIK), '6471XXXXXXXX0001')
cek('maskNikLayar(idempoten)', maskNikLayar('6471XXXXXXXX0001'), '6471XXXXXXXX0001')
cek('maskNikLayar(data lama)', maskNikLayar('****************1234'), 'XXXXXXXXXXXX1234')
cek('maskNikLayar(kosong)', maskNikLayar(''), '')
cek('maskNikLayar(null)', maskNikLayar(null), '')
// NIK mentah yang tidak sengaja masuk tetap disamarkan, bukan ditampilkan.
cek('maskNikLayar(tidak membocorkan 8 digit tengah)', maskNikLayar(NIK).includes('0890'), false)

// --- 2. Masking cetak: 1234XXXX9012XXXX (kelompok ke-2 & ke-4) ------------
cek('maskNikCetak(utuh)', maskNikCetak(NIK), '6471XXXX0890XXXX')
cek('maskNikCetak(hanya 4 terakhir diketahui)', maskNikCetak('****************1234'), 'XXXXXXXXXXXX1234')
cek('maskNikCetak(sudah tersamar layar)', maskNikCetak('6471XXXXXXXX0001'), '6471XXXXXXXX0001')
cek('maskNikCetak(kosong)', maskNikCetak(''), '')

// --- 3. Nilai yang disimpan ke kolom pesanan.nik --------------------------
cek('nikTersamar(16 digit)', nikTersamar(NIK), '6471XXXXXXXX0001')
cek('nikTersamar(kurang digit)', nikTersamar('647101'), null)
cek('nikTersamar(kosong)', nikTersamar(''), null)
// cek-tiket membandingkan 4 digit terakhir NIK -> harus tetap utuh.
cek('nikTersamar(4 digit akhir tetap)', String(nikTersamar(NIK)).slice(-4), '0001')

// --- 4. NIK utuh untuk tabel tertutup ------------------------------------
cek('nikUtuh(berspasi)', nikUtuh('6471 0155 0890 0001'), NIK)
cek('nikUtuh(kurang digit)', nikUtuh('123'), null)
cek('nikUtuh(17 digit dipotong jadi 16)', nikUtuh('64710155089000019'), NIK)

// --- 5. Ketikan pengguna ---------------------------------------------------
cek('bersihkanNik(huruf dibuang)', bersihkanNik('6471aO155o0890-0001'), '647115508900001')
cek('bersihkanNik(maksimal 16)', bersihkanNik('1'.repeat(25)).length, 16)

// --- 6. Pesan galat (tidak berubah) --------------------------------------
cek('pesanNikTidakValid(kosong = boleh)', pesanNikTidakValid('', 'penumpang 1'), null)
cek(
  'pesanNikTidakValid(kurang digit)',
  String(pesanNikTidakValid('6471', 'penumpang 1') || '').includes('16 digit'),
  true
)
cek('pesanNikTidakValid(16 digit)', pesanNikTidakValid(NIK, 'penumpang 1'), null)
cek('pesanNomorHpWajib(kosong)', Boolean(pesanNomorHpWajib('')), true)
cek('pesanNomorHpWajib(wajar)', pesanNomorHpWajib('081234567890'), null)

console.log(gagal === 0 ? '\nSEMUA UJI LULUS' : `\n${gagal} UJI GAGAL`)
process.exit(gagal === 0 ? 0 : 1)
