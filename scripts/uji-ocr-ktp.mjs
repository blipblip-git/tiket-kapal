// Uji cepat bagian teks lib/ocrKtp.ts (pembacaan NIK & nama di layar Scan KTP).
// Tidak butuh browser: yang diuji hanya fungsi murni (angka & nama). Bagian
// gambar (<canvas>) baru bisa diuji di browser sungguhan.
//
//   npm run uji:ocr-ktp
//   node scripts/uji-ocr-ktp.mjs
//
// Butuh Node ≥ 22.18 karena berkas .ts diimpor langsung (type stripping bawaan).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah, supaya bisa dipakai di CI.
import { readFileSync } from 'node:fs'
import {
  BATAS_SUDUT_AI,
  LEBAR_GAMBAR_AI,
  RASIO_KTP,
  SUDUT_MINIMUM_AI,
  WILAYAH_KARTU,
  WILAYAH_NAMA,
  WILAYAH_NIK,
  WILAYAH_TEKS_AI,
  bagianMiring,
  cariKartuKtp,
  ekstrakNama,
  hitungSkala,
  hitungSkalaTeks,
  kandidatNik,
  kotakDiDalam,
  normalisasiAngka,
  perluasKotak,
  pesanKualitasFoto,
  pesanNikTidakWajar,
  pilihNik,
  rapikanNama,
  ringkasUkuranDataUrl,
  ukurKecerahan,
  ukurKetajaman,
  bacaJawaban,
  teksGemini,
} from '../lib/ocrKtp.ts'
import { SCAN_KTP_AKTIF } from '../lib/fiturKtp.ts'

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

// --- 9. Auto-crop area NIK & Nama untuk mesin AI (V-KTPCROP1) --------------
// Tujuan: foto KTP utuh TIDAK dikirim ke Gemini — hanya potongan baris NIK &
// Nama. Yang diuji di sini bagian murninya (tanpa <canvas>): pencarian kartu,
// toleransi kemiringan, skala potongan, dan hitungan ukuran berkas.
function cekMirip(nama, dapat, harap, toleransi = 0.5) {
  const kunci = dapat ? Object.keys(harap) : []
  const ok = Boolean(dapat) && kunci.every((k) => Math.abs(dapat[k] - harap[k]) <= toleransi)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ±${toleransi} dari ${JSON.stringify(harap)})`)
  )
}

// Kartu terang 230 di atas meja gelap 35 — kasus normal foto di loket.
const kartuLurus = pikselUji(320, 220, (x, y) => (x >= 40 && x < 280 && y >= 35 && y < 185 ? 230 : 35))
const hasilLurus = cariKartuKtp(kartuLurus)
// Jarak antar sudut = 239 px untuk kotak 240 px (pusat piksel pertama↔terakhir),
// jadi toleransi 2 px.
cekMirip(
  'cariKartuKtp(kartu lurus: posisi)',
  hasilLurus?.kotak,
  { x: 40, y: 35, lebar: 240, tinggi: 150 },
  2
)
cek('cariKartuKtp(kartu lurus: sudut 0)', hasilLurus?.sudut, 0)
cek('cariKartuKtp(kartu lurus: yakin)', hasilLurus?.keyakinan >= 0.7, true)

// KTP BIRU: latar biru-cyan dengan kanal MERAH RENDAH (40) — praktis sama
// terangnya dengan meja (45) kalau keabuan dihitung dari kanal merah saja,
// padahal luminansinya jauh lebih terang (154). Dengan luminansi kartu biru
// tetap terdeteksi & yakin; dengan kanal merah deteksi gagal (uji ini yang
// menjaga perbaikan tersebut).
const kartuBiru = (() => {
  const lebar = 320
  const tinggi = 220
  const data = new Uint8ClampedArray(lebar * tinggi * 4)
  for (let y = 0; y < tinggi; y += 1) {
    for (let x = 0; x < lebar; x += 1) {
      const i = (y * lebar + x) * 4
      const diKartu = x >= 40 && x < 280 && y >= 35 && y < 185
      // Meja gelap netral / kertas biru ber-garis putih / teks gelap.
      const garisPutih = diKartu && (x + y) % 9 === 0
      const teksGelap = diKartu && y >= 70 && y <= 100 && x >= 60 && x < 260 && x % 4 !== 0
      const [r, g, b] = teksGelap
        ? [12, 30, 60]
        : garisPutih
          ? [190, 245, 252]
          : diKartu
            ? [40, 190, 215]
            : [45, 45, 45]
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
  return { data, width: lebar, height: tinggi }
})()
const hasilBiru = cariKartuKtp(kartuBiru)
cekMirip('cariKartuKtp(kartu biru: posisi)', hasilBiru?.kotak, { x: 40, y: 35, lebar: 240, tinggi: 150 }, 2)
cek('cariKartuKtp(kartu biru: tetap yakin)', (hasilBiru?.keyakinan ?? 0) >= 0.7, true)

// KTP difoto MIRING 15°: titik uji diputar balik dulu supaya bentuknya persegi
// panjang miring (bukan bayangan kotak pembatasnya).
function diDalamKartuMiring(x, y, cx, cy, lebar, tinggi, derajat) {
  const rad = (derajat * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  const px = dx * Math.cos(rad) + dy * Math.sin(rad)
  const py = -dx * Math.sin(rad) + dy * Math.cos(rad)
  return Math.abs(px) <= lebar / 2 && Math.abs(py) <= tinggi / 2
}

const kartuMiring = pikselUji(320, 220, (x, y) =>
  diDalamKartuMiring(x, y, 160, 110, 240, 150, 15) ? 230 : 35
)
const hasilMiring = cariKartuKtp(kartuMiring)
cek(
  'cariKartuKtp(kartu miring 15°: sudut terdeteksi ±2°)',
  Math.abs(Math.abs(hasilMiring?.sudut ?? 0) - 15) <= 2,
  true
)
// Kotak yang dikembalikan = ukuran kartu sebenarnya (bukan bbox yang lebih besar).
cekMirip('cariKartuKtp(kartu miring: ukuran kartu asli)', hasilMiring?.kotak, {
  x: 40,
  y: 35,
  lebar: 240,
  tinggi: 150,
}, 2)
cek('cariKartuKtp(kartu miring: tetap yakin)', (hasilMiring?.keyakinan ?? 0) >= 0.7, true)
cek('BATAS_SUDUT_AI(sudut koreksi 25°)', BATAS_SUDUT_AI, 25)
cek('SUDUT_MINIMUM_AI(derau < 4° diabaikan)', SUDUT_MINIMUM_AI, 4)

// CADANGAN: foto rata (gelap/putih total) & gambar terlalu kecil → tidak ada kartu,
// sehingga pemanggil memakai foto utuh. Scan tidak boleh error.
cek('cariKartuKtp(foto rata: null)', cariKartuKtp(fotoRata), null)
cek('cariKartuKtp(gambar terlalu kecil: null)', cariKartuKtp({ data: [], width: 8, height: 8 }), null)
cek(
  'cariKartuKtp(meja gelap tanpa kartu: null)',
  cariKartuKtp(pikselUji(120, 80, (x) => 30 + (x % 5))),
  null
)

// Wilayah potongan WAJIB menutup baris NIK (14–30%) dan baris Nama (27–40%).
cek(
  'WILAYAH_TEKS_AI(menutup baris NIK & Nama)',
  WILAYAH_TEKS_AI.y <= WILAYAH_NIK.y &&
    WILAYAH_TEKS_AI.y + WILAYAH_TEKS_AI.tinggi >= WILAYAH_NAMA.y + WILAYAH_NAMA.tinggi &&
    WILAYAH_TEKS_AI.x <= 0.04 &&
    WILAYAH_TEKS_AI.x + WILAYAH_TEKS_AI.lebar >= 0.72,
  true
)
// Potongan hanya sebagian kartu: itulah sumber penghematan token. Batas 36%
// tinggi kartu = NIK + Nama + ruang aman, tanpa Alamat/RT-RW/Kel-Desa.
cek('WILAYAH_TEKS_AI(±sepertiga tinggi kartu)', WILAYAH_TEKS_AI.tinggi <= 0.36, true)

cek('hitungSkalaTeks(kartu 1000x230)', hitungSkalaTeks({ x: 0, y: 0, lebar: 1000, tinggi: 230 }), 1.15)
cek('LEBAR_GAMBAR_AI(1152 px)', LEBAR_GAMBAR_AI, 1152)
cek('hitungSkalaTeks(maksimal 3x)', hitungSkalaTeks({ x: 0, y: 0, lebar: 200, tinggi: 60 }), 3)
cek('hitungSkalaTeks(minimal 0,35x)', hitungSkalaTeks({ x: 0, y: 0, lebar: 4000, tinggi: 1000 }), 0.35)
cek(
  'hitungSkalaTeks(tinggi dibatasi 720 px)',
  hitungSkalaTeks({ x: 0, y: 0, lebar: 1000, tinggi: 900 }),
  0.8
)
cek(
  'perluasKotak(6% tiap sisi, tidak keluar foto)',
  perluasKotak({ x: 100, y: 50, lebar: 200, tinggi: 100 }, 0.1, 500, 400),
  { x: 80, y: 40, lebar: 240, tinggi: 120 }
)
cek(
  'perluasKotak(dipotong di tepi foto)',
  perluasKotak({ x: 0, y: 0, lebar: 100, tinggi: 50 }, 0.2, 100, 50),
  { x: 0, y: 0, lebar: 100, tinggi: 50 }
)
cek('ringkasUkuranDataUrl(4 huruf base64)', ringkasUkuranDataUrl('data:image/jpeg;base64,AAAA'), 3)
cek('ringkasUkuranDataUrl(bukan data URL)', ringkasUkuranDataUrl(''), 0)

// Geometri potongan: KTP miring membuat titik tengah potongan ikut bergeser —
// inilah yang membuat baris NIK & Nama tetap masuk walau kartu difoto miring.
const kartuUji = { x: 0, y: 0, lebar: 1000, tinggi: 630 }
cekMirip('bagianMiring(kartu lurus: tengah & ukuran)', bagianMiring(kartuUji, WILAYAH_TEKS_AI, 0), {
  cx: 500,
  cy: 151.2,
  lebar: 1000,
  tinggi: 214.2,
}, 0.2)
cekMirip(
  'bagianMiring(kartu miring 15°: tengah bergeser)',
  bagianMiring(kartuUji, WILAYAH_TEKS_AI, 15),
  { cx: 542.39, cy: 156.78, lebar: 1000, tinggi: 214.2 },
  0.2
)
// Bagian tidak boleh membesar/berubah ukuran karena kemiringan (yang berubah
// hanya posisinya) — kalau membesar, potongan ikut memuat area lain.
cek(
  'bagianMiring(ukuran tetap walau miring)',
  bagianMiring(kartuUji, WILAYAH_TEKS_AI, 20).lebar === 1000,
  true
)

// --- 12. Saklar fitur "Scan KTP" (lib/fiturKtp) --------------------------
// 5 Des 2026: pemilik mematikan Scan KTP (hasil baca kamera HP belum layak) →
// Nama & NIK diisi manual. Uji ini menjaga dua hal:
//   (a) saklar tidak "hidup sendiri" tanpa disadari;
//   (b) tombol & panel kamera tetap TERGANTUNG pada saklar — kalau penjaganya
//       hilang dari salah satu halaman, kamera muncul lagi di form pembeli.
cek('SCAN_KTP_AKTIF(mati → input manual)', SCAN_KTP_AKTIF, false)

/** Isi berkas relatif terhadap folder scripts/ (bukan cwd). */
function bacaBerkas(jalur) {
  return readFileSync(new URL(`../${jalur}`, import.meta.url), 'utf8')
}

const halamanScan = ['app/form/page.tsx', 'app/loket-jual/page.tsx', 'app/agen/loket-jual/page.tsx']
for (const berkas of halamanScan) {
  const isi = bacaBerkas(berkas)
  cek(`${berkas}: tombol "Scan KTP" memakai saklar`, isi.includes('SCAN_KTP_AKTIF && showScannerIndex !== idx'), true)
  cek(`${berkas}: panel <KtpScanner> dijaga saklar`, isi.includes('SCAN_KTP_AKTIF && showScannerIndex === idx'), true)
}

// Route AI wajib berhenti SEBELUM menghubungi Gemini (kuota tidak terpakai).
{
  const isi = bacaBerkas('app/api/ktp/baca/route.ts')
  const posisiSaklar = isi.indexOf('if (!SCAN_KTP_AKTIF)')
  const posisiGemini = isi.indexOf('generativelanguage.googleapis.com')
  cek(
    'route /api/ktp/baca: menolak sebelum memanggil Gemini',
    posisiSaklar > -1 && posisiGemini > -1 && posisiSaklar < posisiGemini,
    true
  )
}

console.log(gagal === 0 ? '\nSEMUA UJI LULUS' : `\n${gagal} UJI GAGAL`)
process.exit(gagal === 0 ? 0 : 1)
