// Uji cepat bagian teks lib/ocrKtp.ts (pembacaan NIK & nama di layar Scan KTP).
// Tidak butuh browser: yang diuji hanya fungsi murni (angka & nama). Bagian
// gambar (<canvas>) baru bisa diuji di browser sungguhan.
//
//   npm run uji:ocr-ktp
//   node scripts/uji-ocr-ktp.mjs
//
// Butuh Node ≥ 22.18 karena berkas .ts diimpor langsung (type stripping bawaan).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import {
  RASIO_KTP,
  WILAYAH_KARTU,
  WILAYAH_NAMA,
  WILAYAH_NIK,
  ekstrakNama,
  hitungSkala,
  kandidatNik,
  kotakDiDalam,
  normalisasiAngka,
  pesanKualitasFoto,
  pesanNikTidakWajar,
  pilihNik,
  rapikanNama,
  ukurKecerahan,
  ukurKetajaman,
  bacaJawaban,
  teksGemini,
} from '../lib/ocrKtp.ts'

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ${JSON.stringify(harap)})`)
  )
}

// --- 1. Normalisasi angka -------------------------------------------------
// Huruf yang mirip angka (O, I, S, B, Z, T) dibetulkan dulu sebelum dihitung.
cek('normalisasiAngka(huruf mirip)', normalisasiAngka('6471O123456789OI'), '6471012345678901')
cek('normalisasiAngka(titik & spasi)', normalisasiAngka('6471 0123-4567 8901'), '6471012345678901')

// --- 2. Pencarian NIK ----------------------------------------------------
// Label "NIK" tidak boleh ikut jadi digit: huruf I/K pada label dulu berubah
// menjadi 1 sehingga muncul kandidat palsu.
cek(
  'kandidatNik(label NIK tidak jadi digit)',
  kandidatNik('PROVINSI KALIMANTAN UTARA\nNIK : 6471O123456789OI'),
  ['6471012345678901']
)
cek(
  'kandidatNik(kode provinsi diutamakan)',
  kandidatNik('NIK : 0123456789012345\nNIK : 6471015508900001'),
  ['6471015508900001']
)
cek('kandidatNik(teks tanpa NIK)', kandidatNik('Nama : BUDI'), [])

// --- 3. Kelayakan NIK ----------------------------------------------------
cek('pesanNikTidakWajar(wajar)', pesanNikTidakWajar('6471015508900001'), null)
cek(
  'pesanNikTidakWajar(kurang digit)',
  String(pesanNikTidakWajar('6471') || '').includes('16 digit'),
  true
)
cek(
  'pesanNikTidakWajar(bulan 45)',
  String(pesanNikTidakWajar('6471012345678901') || '').includes('Bulan'),
  true
)
cek(
  'pesanNikTidakWajar(provinsi 00)',
  String(pesanNikTidakWajar('0011015508900001') || '').includes('provinsi'),
  true
)
cek(
  'pesanNikTidakWajar(tanggal 99)',
  String(pesanNikTidakWajar('6471999908900001') || '').includes('Tanggal'),
  true
)

// --- 4. Pemilihan NIK terbaik -------------------------------------------
// NIK yang susunannya wajar menang walau keyakinan mesinnya lebih rendah.
cek(
  'pilihNik(utamakan yang wajar)',
  pilihNik([
    { nik: '6471012345678901', keyakinan: 95 },
    { nik: '6471015508900001', keyakinan: 40 },
  ]),
  { nik: '6471015508900001', keyakinan: 40, wajar: true }
)
cek('pilihNik(daftar kosong)', pilihNik([]), null)
cek(
  'pilihNik(keyakinan dibulatkan)',
  pilihNik([{ nik: '6471015508900001', keyakinan: 87.6 }]),
  { nik: '6471015508900001', keyakinan: 88, wajar: true }
)

// --- 5. Nama -------------------------------------------------------------
cek(
  'ekstrakNama(sebaris label)',
  ekstrakNama(
    'PROVINSI KALIMANTAN UTARA\nNIK : 6471015508900001\nNama : BUDI SANTOSO\nTempat/Tgl Lahir : TARAKAN'
  ),
  'Budi Santoso'
)
cek(
  'ekstrakNama(nilai di baris berikutnya)',
  ekstrakNama('NIK : 6471015508900001\nNAMA\nSITI AMINAH'),
  'Siti Aminah'
)
cek('ekstrakNama(tanpa label)', ekstrakNama('PROVINSI KALIMANTAN UTARA'), '')
cek('ekstrakNama(judul KTP)', ekstrakNama('KARTU TANDA PENDUDUK'), '')
cek('ekstrakNama(nama tanpa label)', ekstrakNama('AHMAD FAUZI'), 'Ahmad Fauzi')
// Potongan baris nama bisa ikut memuat baris berikutnya, atau label "Nama"
// terpotong sebagian ("ama :"). Nama tetap harus bersih.
cek(
  'ekstrakNama(ekor label Tempat/Tgl Lahir dibuang)',
  ekstrakNama('Nama : BUDI SANTOSO Tempat/Tgl Lahir : TARAKAN 12-05-1990'),
  'Budi Santoso'
)
cek(
  'ekstrakNama(label terpotong "ama :")',
  ekstrakNama('ama : SITI AMINAH'),
  'Siti Aminah'
)
cek('rapikanNama(angka & spasi ganda)', rapikanNama('  BUDI   SANTOSO 12 '), 'Budi Santoso')
cek('rapikanNama(terlalu pendek)', rapikanNama('AB'), '')

// --- 6. Wilayah & skala potong gambar -----------------------------------
cek('RASIO_KTP(85,6 x 54 mm)', Number(RASIO_KTP.toFixed(4)), 1.5852)

const wilayahWajar = [
  ...Object.values(WILAYAH_NIK),
  ...Object.values(WILAYAH_NAMA),
  ...Object.values(WILAYAH_KARTU),
]
cek(
  'wilayah di dalam kartu (0–1)',
  wilayahWajar.every((n) => n >= 0 && n <= 1),
  true
)
cek(
  'kotakDiDalam(kartu 1000x630)',
  kotakDiDalam(
    { x: 0, y: 0, lebar: 1000, tinggi: 630 },
    { x: 0.5, y: 0.5, lebar: 0.5, tinggi: 0.5 }
  ),
  { x: 500, y: 315, lebar: 500, tinggi: 315 }
)
cek(
  'hitungSkala(maks 6x)',
  hitungSkala({ x: 0, y: 0, lebar: 50, tinggi: 20 }),
  6
)
cek(
  'hitungSkala(minimal 1x)',
  hitungSkala({ x: 0, y: 0, lebar: 2000, tinggi: 900 }),
  1
)

// --- 7. Kualitas foto (saran "foto ulang") -------------------------------
// Ketajaman diukur dari variansi Laplacian; gambar uji dibuat langsung di sini
// supaya tidak butuh browser/kamera.
function pikselUji(lebar, tinggi, pola) {
  const data = new Uint8ClampedArray(lebar * tinggi * 4)
  for (let y = 0; y < tinggi; y += 1) {
    for (let x = 0; x < lebar; x += 1) {
      const abu = pola(x, y)
      const i = (y * lebar + x) * 4
      data[i] = abu
      data[i + 1] = abu
      data[i + 2] = abu
      data[i + 3] = 255
    }
  }
  return { data, width: lebar, height: tinggi }
}

// Garis hitam-putih berselang-seling = tepi tajam (angka KTP yang fokus).
const fotoTajam = pikselUji(60, 20, (x) => (x % 2 === 0 ? 0 : 255))
// Gradasi halus = tepi hilang (foto kabur).
const fotoKabur = pikselUji(60, 20, (x) => Math.round((x / 59) * 255))
const fotoRata = pikselUji(20, 10, () => 128)

cek('ukurKetajaman(foto tajam > 100)', ukurKetajaman(fotoTajam) > 100, true)
cek('ukurKetajaman(foto kabur < 25)', ukurKetajaman(fotoKabur) < 25, true)
cek('ukurKetajaman(gambar terlalu kecil)', ukurKetajaman({ data: [], width: 2, height: 2 }), 0)
cek('ukurKecerahan(rata 128)', ukurKecerahan(fotoRata), 128)

cek(
  'pesanKualitasFoto(terlalu gelap)',
  String(pesanKualitasFoto({ ketajaman: 300, kecerahan: 30 }) || '').includes('gelap'),
  true
)
cek(
  'pesanKualitasFoto(silau)',
  String(pesanKualitasFoto({ ketajaman: 300, kecerahan: 240 }) || '').includes('pantulan'),
  true
)
cek(
  'pesanKualitasFoto(kabur)',
  String(pesanKualitasFoto({ ketajaman: 5, kecerahan: 130 }) || '').includes('kabur'),
  true
)
cek('pesanKualitasFoto(foto bagus)', pesanKualitasFoto({ ketajaman: 300, kecerahan: 130 }), null)

// --- 8. Pengurai jawaban mesin AI (lib/ktpBaca.ts) -----------------------
cek(
  'bacaJawaban(JSON rapi)',
  bacaJawaban('{"nama":"BUDI SANTOSO","nik":"6471015508900001"}'),
  { nama: 'Budi Santoso', nik: '6471015508900001' }
)
cek(
  'bacaJawaban(huruf mirip angka di NIK)',
  bacaJawaban('{"nama":"BUDI","nik":"6471O155O89OOOO1"}'),
  { nama: 'Budi', nik: '6471015508900001' }
)
cek(
  'bacaJawaban(teks bebas)',
  bacaJawaban('Nama: SITI AMINAH\nNIK: 6471015508900001'),
  { nama: 'Siti Aminah', nik: '6471015508900001' }
)
cek('bacaJawaban(NIK kurang digit)', bacaJawaban('{"nama":"BUDI","nik":"64710155"}'), {
  nama: 'Budi',
  nik: '',
})
cek('bacaJawaban(jawaban kosong)', bacaJawaban(''), { nama: '', nik: '' })
cek(
  'teksGemini(gabung semua part)',
  teksGemini({ candidates: [{ content: { parts: [{ text: 'satu' }, { text: 'dua' }] } }] }),
  'satu\ndua'
)
cek('teksGemini(tanpa kandidat)', teksGemini(null), '')

console.log(gagal === 0 ? '\nSEMUA UJI LULUS' : `\n${gagal} UJI GAGAL`)
process.exit(gagal === 0 ? 0 : 1)
