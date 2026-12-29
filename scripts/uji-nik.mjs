// Uji aturan identitas (lib/nik.ts): NIK (KTP 16 digit) dan nomor paspor
// (6–9 huruf+angka, penumpang warga negara asing) — penyamaran layar/cetak,
// nilai siap simpan, dan pesan galat.
//
//   npm run uji:nik
//   node scripts/uji-nik.mjs
//
// Butuh Node >= 22.18 karena berkas .ts diimpor langsung (type stripping).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import {
  bersihkanIdentitas,
  bersihkanNik,
  bersihkanPaspor,
  identitasTersamar,
  identitasUtuh,
  maskIdentitas,
  maskNikCetak,
  maskNikLayar,
  maskPaspor,
  nikTersamar,
  nikUtuh,
  normalisasiJenisIdentitas,
  pasporUtuh,
  pesanIdentitasTidakValid,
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

// --- 1. Masking layar: 4-4-4-4 (format sekarang, 8 Des 2026) ---------------
// 6471015508900001 -> 6471XXXX0890XXXX (4 awal & 4 tengah; 4 belakang XXXX).
// Ekspektasi lama (6471XXXXXXXX0001) sudah tidak dipakai lagi.
cek('maskNikLayar(utuh)', maskNikLayar(NIK), '6471XXXX0890XXXX')
cek('maskNikLayar(idempoten)', maskNikLayar('6471XXXX0890XXXX'), '6471XXXX0890XXXX')
cek('maskNikLayar(format lama dibiarkan)', maskNikLayar('6471XXXXXXXX0001'), '6471XXXXXXXX0001')
cek('maskNikLayar(data lama)', maskNikLayar('****************1234'), 'XXXXXXXXXXXX1234')
cek('maskNikLayar(kosong)', maskNikLayar(''), '')
cek('maskNikLayar(null)', maskNikLayar(null), '')
// NIK mentah yang tidak sengaja masuk tetap disamarkan, bukan ditampilkan.
cek('maskNikLayar(tidak membocorkan 4 digit tengah)', maskNikLayar(NIK).includes('0155'), false)

// --- 2. Masking cetak: 1234XXXX9012XXXX (kelompok ke-2 & ke-4) ------------
cek('maskNikCetak(utuh)', maskNikCetak(NIK), '6471XXXX0890XXXX')
cek('maskNikCetak(hanya 4 terakhir diketahui)', maskNikCetak('****************1234'), 'XXXXXXXXXXXX1234')
cek('maskNikCetak(sudah tersamar layar)', maskNikCetak('6471XXXXXXXX0001'), '6471XXXXXXXX0001')
cek('maskNikCetak(kosong)', maskNikCetak(''), '')

// --- 3. Nilai yang disimpan ke kolom pesanan.nik --------------------------
cek('nikTersamar(16 digit)', nikTersamar(NIK), '6471XXXX0890XXXX')
cek('nikTersamar(kurang digit)', nikTersamar('647101'), null)
cek('nikTersamar(kosong)', nikTersamar(''), null)
// cek-tiket tidak lagi membaca ekor dari kolom ini (4 belakang XXXX); ekor
// diambil dari versi utuh di tabel tertutup public.pesanan_nik.
cek('nikTersamar(4 belakang disamarkan)', String(nikTersamar(NIK)).slice(-4), 'XXXX')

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

// --- 7. Jenis identitas: KTP (NIK) atau PASPOR (warga negara asing) -------
// Permintaan pemilik 29 Des 2026. NIK tetap WAJIB 16 digit angka; paspor
// 6–9 karakter huruf besar + angka (ICAO Doc 9303: maksimal 9 karakter).
const PASPOR = 'A1234567'

cek('normalisasiJenisIdentitas(kosong = ktp)', normalisasiJenisIdentitas(''), 'ktp')
cek('normalisasiJenisIdentitas(PASPOR huruf besar)', normalisasiJenisIdentitas('PASPOR'), 'paspor')
cek('normalisasiJenisIdentitas(ktp)', normalisasiJenisIdentitas('ktp'), 'ktp')

// Ketikan pengguna: spasi/tanda baca dibuang, huruf jadi besar, maksimal 9.
cek('bersihkanPaspor(huruf kecil + spasi)', bersihkanPaspor('a 123-4567'), PASPOR)
cek('bersihkanPaspor(maksimal 9)', bersihkanPaspor('A1234567890XYZ').length, 9)
cek('bersihkanIdentitas(paspor)', bersihkanIdentitas('paspor', 'a1234567'), PASPOR)
cek('bersihkanIdentitas(ktp)', bersihkanIdentitas('ktp', NIK), NIK)

// Keutuhan sesuai jenis.
cek('pasporUtuh(6 karakter)', pasporUtuh('A12345'), 'A12345')
cek('pasporUtuh(9 karakter)', pasporUtuh('A12345678'), 'A12345678')
cek('pasporUtuh(terlalu pendek)', pasporUtuh('A123'), null)
cek('identitasUtuh(paspor)', identitasUtuh('paspor', PASPOR), PASPOR)
cek('identitasUtuh(ktp)', identitasUtuh('ktp', NIK), NIK)
// BATASAN 16 DIGIT NIK TETAP ADA: NIK kurang digit harus ditolak.
cek('identitasUtuh(ktp kurang digit)', identitasUtuh('ktp', '647101550890000'), null)
cek('identitasUtuh(ktp 17 digit dipotong 16)', identitasUtuh('ktp', '64710155089000019'), NIK)

// Penyamaran paspor: 2 karakter awal + bintang + 2 karakter akhir.
cek('maskPaspor(utuh)', maskPaspor(PASPOR), 'A1****67')
cek('maskPaspor(idempoten)', maskPaspor('A1****67'), 'A1****67')
cek('maskPaspor(huruf kecil)', maskPaspor('a1234567'), 'A1****67')
cek('maskPaspor(kosong)', maskPaspor(''), '')
cek('maskPaspor(6 karakter)', maskPaspor('A12345'), 'A1**45')
cek('maskPaspor(tidak membocorkan tengah)', maskPaspor(PASPOR).includes('2345'), false)
cek('maskIdentitas(paspor)', maskIdentitas(PASPOR, 'paspor'), 'A1****67')
cek('maskIdentitas(paspor sudah tersamar)', maskIdentitas('A1****67', 'paspor'), 'A1****67')
cek('maskIdentitas(ktp)', maskIdentitas(NIK, 'ktp'), '6471XXXX0890XXXX')
// Pemanggil lama (tanpa jenis) tetap benar: huruf/'*' dikenali sebagai paspor.
cek('maskNikLayar(paspor tersamar)', maskNikLayar('A1****67'), 'A1****67')
cek('maskNikLayar(paspor mentah)', maskNikLayar(PASPOR), 'A1****67')
cek('maskNikCetak(paspor tersamar)', maskNikCetak('A1****67'), 'A1****67')

// Nilai siap simpan ke kolom pesanan.nik.
cek('identitasTersamar(paspor)', identitasTersamar('paspor', PASPOR), 'A1****67')
cek('identitasTersamar(paspor belum sah)', identitasTersamar('paspor', 'A123'), null)
cek('identitasTersamar(paspor kosong)', identitasTersamar('paspor', ''), null)
cek('identitasTersamar(ktp)', identitasTersamar('ktp', NIK), '6471XXXX0890XXXX')
// cek-tiket memakai 4 karakter terakhir -> ekor paspor harus tetap utuh.
cek('identitasTersamar(ekor paspor tetap)', String(identitasTersamar('paspor', PASPOR)).slice(-4), '**67')

// Pesan galat.
cek('pesanIdentitasTidakValid(paspor kosong = boleh)', pesanIdentitasTidakValid('paspor', '', 'penumpang 1'), null)
cek('pesanIdentitasTidakValid(paspor sah)', pesanIdentitasTidakValid('paspor', PASPOR, 'penumpang 1'), null)
cek(
  'pesanIdentitasTidakValid(paspor pendek)',
  String(pesanIdentitasTidakValid('paspor', 'A123', 'penumpang 1') || '').includes('6–9'),
  true
)
cek(
  'pesanIdentitasTidakValid(ktp kurang digit)',
  String(pesanIdentitasTidakValid('ktp', '6471', 'penumpang 1') || '').includes('16 digit'),
  true
)
cek('pesanIdentitasTidakValid(ktp sah)', pesanIdentitasTidakValid('ktp', NIK, 'penumpang 1'), null)

console.log(gagal === 0 ? '\nSEMUA UJI LULUS' : `\n${gagal} UJI GAGAL`)
process.exit(gagal === 0 ? 0 : 1)
