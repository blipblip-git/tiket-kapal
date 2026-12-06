// Uji pencarian CETAK ULANG TIKET untuk satu keluarga.
//
//   npm run uji:cetak-ulang
//   node scripts/uji-cetak-ulang.mjs
//
// Menirukan tiga langkah di app/cetak-ulang/page.tsx dan versi Superadmin:
//   1) cari tiket utama (induk_id null)
//   2) cari tiket ANAK (> 3 th, kode ANK-) — dulu terbuang karena induk_id
//   3) ambil seluruh anggota grup transaksi, buang BAYI (tanpa tiket sendiri)
//      lalu urutkan: orang tua dulu, anak sesudahnya.
// Kasus nyata yang dilaporkan pemilik (6 Des 2026): mencari "KOBOY" hanya
// memunculkan tiket KOBOY, tiket anaknya "Baboy" tidak muncul.
// Butuh Node >= 22.18 (impor .ts langsung / type stripping).
import {
  bayiMenempel,
  gabungTiketKeluarga,
  grupTransaksi,
  urutkanTiketKeluarga,
} from '../lib/cetakUlang.ts'

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ${JSON.stringify(harap)})`)
  )
}

const nama = (baris) => baris.map((b) => b.nama_penumpang)

// Satu keluarga: KOBOY (dewasa, kursi 5), Baboy (anak > 3 th, ANK-, kursi 6),
// Bebe (bayi < 3 th, tanpa tiket sendiri).
const KOBOY = {
  id: 'p1',
  nama_penumpang: 'Koboy',
  is_balita: false,
  is_anak: false,
  grup_transaksi_id: 'g1',
  induk_id: null,
}
const BABOY = {
  id: 'p2',
  nama_penumpang: 'Baboy',
  is_balita: false,
  is_anak: true,
  grup_transaksi_id: 'g1',
  induk_id: 'p1',
}
const BEBE = {
  id: 'p3',
  nama_penumpang: 'Bebe',
  is_balita: true,
  is_anak: false,
  grup_transaksi_id: 'g1',
  induk_id: 'p1',
}

// Keluarga lain, untuk menguji urutan antar transaksi.
const ANI = { id: 'q1', nama_penumpang: 'Ani', grup_transaksi_id: 'g2', induk_id: null }
const ANI_ANAK = {
  id: 'q2',
  nama_penumpang: 'Anak Ani',
  is_anak: true,
  grup_transaksi_id: 'g2',
  induk_id: 'q1',
}

// 1) Petugas mencari nama ORANG TUA -> tiket anak ikut tampil, bayi tidak.
cek(
  'cari nama orang tua: tiket anak ikut muncul',
  nama(urutkanTiketKeluarga([KOBOY], gabungTiketKeluarga([KOBOY], [KOBOY, BABOY, BEBE]))),
  ['Koboy', 'Baboy']
)

// 2) Petugas mencari nama ANAK -> tiket orang tuanya ikut, orang tua di atas.
cek(
  'cari nama anak: tiket orang tua ikut, urutan orang tua dulu',
  nama(urutkanTiketKeluarga([BABOY], gabungTiketKeluarga([BABOY], [KOBOY, BABOY, BEBE]))),
  ['Koboy', 'Baboy']
)

// 3) Baris yang sudah ada tidak digandakan (query tumpang tindih).
cek(
  'baris ganda tidak diduplikasi',
  nama(gabungTiketKeluarga([KOBOY, BABOY], [KOBOY, BABOY, BEBE])),
  ['Koboy', 'Baboy']
)

// 4) Bayi tidak pernah dicetak sendiri (tidak punya kursi/tiket).
cek(
  'bayi tidak ikut dalam hasil cetak ulang',
  nama(gabungTiketKeluarga([KOBOY], [BEBE])),
  ['Koboy']
)

// 5) Daftar grup untuk filter `.in('grup_transaksi_id', ...)`.
cek(
  'grup transaksi unik & tanpa nilai kosong',
  grupTransaksi([KOBOY, BABOY, { id: 'x1', grup_transaksi_id: null }, { id: 'x2' }]),
  ['g1']
)

// 6) Dua keluarga: urutan mengikuti hasil pencarian (yang cocok lebih dulu).
cek(
  'dua keluarga: urutan mengikuti hasil pencarian',
  nama(urutkanTiketKeluarga([ANI], gabungTiketKeluarga([ANI], [KOBOY, ANI_ANAK, ANI, BABOY]))),
  ['Ani', 'Anak Ani', 'Koboy', 'Baboy']
)

// 7) Tiket lama tanpa grup_transaksi_id tetap tampil sendiri-sendiri.
cek(
  'tiket lama tanpa grup tetap berdiri sendiri',
  nama(urutkanTiketKeluarga([{ id: 'lama', nama_penumpang: 'Lama' }], gabungTiketKeluarga([{ id: 'lama', nama_penumpang: 'Lama' }], []))),
  ['Lama']
)

// 8) Tanpa saudara sama sekali (kapal/transaksi lama) hasil tidak berubah.
cek(
  'tanpa saudara: hasil tidak berubah',
  nama(urutkanTiketKeluarga([KOBOY], gabungTiketKeluarga([KOBOY], []))),
  ['Koboy']
)

// 9) Bayi yang menempel ditampilkan di tiket orang tuanya ("Bayi menempel").
//    Anak > 3 th (Baboy) TIDAK ikut di sini karena ia punya tiket sendiri.
cek(
  'bayi menempel di tiket orang tua (induk_id)',
  Array.from(bayiMenempel([KOBOY], [KOBOY, BABOY, BEBE]).entries()),
  [['p1', ['Bebe']]]
)

// 10) Data lama: bayi tanpa induk_id tetap menempel ke dewasa pertama segrup.
const BAYI_LAMA = {
  id: 'l1',
  nama_penumpang: 'Bayi Lama',
  is_balita: true,
  grup_transaksi_id: 'g1',
  induk_id: null,
}
cek(
  'bayi lama tanpa induk_id menempel ke dewasa pertama segrup',
  Array.from(bayiMenempel([KOBOY], [KOBOY, BAYI_LAMA]).entries()),
  [['p1', ['Bayi Lama']]]
)

// 11) Dua dewasa satu grup: bayi mengikuti induk_id-nya, bukan sembarang dewasa.
const IBU = { id: 'a2', nama_penumpang: 'Ibu', grup_transaksi_id: 'g1', induk_id: null }
const BAYI_IBU = {
  id: 'a3',
  nama_penumpang: 'Bayi Ibu',
  is_balita: true,
  grup_transaksi_id: 'g1',
  induk_id: 'a2',
}
cek(
  'dua dewasa satu grup: bayi ikut induk_id yang benar',
  Array.from(bayiMenempel([KOBOY, IBU], [KOBOY, IBU, BAYI_IBU]).entries()),
  [['a2', ['Bayi Ibu']]]
)

// 12) Bayi yatim (tanpa grup & induk) tidak dipaksakan menempel ke siapa pun.
const BAYI_YATIM = { id: 'y1', nama_penumpang: 'Yatim', is_balita: true }
cek(
  'bayi tanpa grup/induk tidak menempel ke tiket mana pun',
  Array.from(bayiMenempel([KOBOY], [KOBOY, BAYI_YATIM]).entries()),
  []
)

console.log(gagal === 0 ? '\nSemua pemeriksaan OK.' : `\n${gagal} pemeriksaan SALAH.`)
process.exit(gagal === 0 ? 0 : 1)
