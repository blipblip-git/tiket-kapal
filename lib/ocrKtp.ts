// lib/ocrKtp.ts
// Mesin bantu pembacaan KTP untuk layar "Scan KTP" (agen & petugas loket).
//
// Kenapa dipisah dari komponen:
//  • Fungsi teks (normalisasi angka, pencarian NIK, ekstraksi nama, penilaian
//    NIK) tidak butuh browser sama sekali sehingga bisa diuji langsung.
//  • Fungsi gambar hanya dipakai di browser; semuanya bekerja pada
//    <canvas>, jadi tidak perlu pustaka tambahan (yang sudah ada: tesseract.js).
//
// Inti perbaikan dibanding versi lama:
//  • Teks OCR "dibersihkan" dulu: O->0, I/l->1, S->5, B->8, Z->2, T->7,
//    karena tesseract sering menukar angka dengan huruf mirip.
//  • NIK dipilih dari SEMUA kandidat (bukan "kata angka terpanjang"), lalu
//    dinilai kelayakannya: 2 digit awal harus kode provinsi 11–94 dan
//    DDMMYY harus tanggal yang masuk akal.
//  • Nama diambil dari baris setelah label "NAMA", dengan cadangan baris
//    berikutnya, lalu dibersihkan dari angka/simbol sisa OCR.
//  • Yang dibaca HANYA Nama & NIK (permintaan pemilik, 5 Des 2026). Data lain
//    di KTP (tempat/tgl lahir, alamat, agama, pekerjaan, ...) sengaja tidak
//    dibaca: tidak dibutuhkan tiket, dan kalau dibaca justru memperlambat
//    proses serta menambah peluang salah baca.
//  • Sejak 5 Des 2026 (V-KTPCROP1) foto **dipotong dulu** ke area NIK + Nama
//    sebelum dikirim ke mesin AI (bagian 5) supaya kuota token Gemini hemat,
//    termasuk bila KTP difoto miring. Kalau potongan gagal dideteksi, foto
//    utuh dipakai sebagai cadangan — scan tidak pernah jadi error.

/** Perbandingan sisi KTP asli: 85,6 mm x 54 mm. */
export const RASIO_KTP = 85.6 / 54

/** Kotak dalam koordinat piksel gambar asli. */
export type Kotak = { x: number; y: number; lebar: number; tinggi: number }

// ---------------------------------------------------------------------------
// 1. Bagian teks (murni, tanpa browser)
// ---------------------------------------------------------------------------

/** Huruf yang sering salah dibaca sebagai angka, dipetakan ke angkanya. */
const HURUF_KE_ANGKA: Record<string, string> = {
  O: '0', o: '0', D: '0', Q: '0', U: '0',
  I: '1', l: '1', i: '1', '|': '1', '!': '1', J: '1',
  Z: '2', z: '2',
  E: '3',
  A: '4',
  S: '5', s: '5',
  G: '6', b: '6',
  T: '7', '?': '7',
  B: '8',
  g: '9', q: '9',
}

/**
 * Ubah teks hasil OCR menjadi deretan angka: huruf mirip angka diganti,
 * semua karakter lain (spasi, titik, strip) dibuang.
 */
export function normalisasiAngka(teks: unknown): string {
  let hasil = ''
  for (const huruf of String(teks ?? '')) {
    if (huruf >= '0' && huruf <= '9') {
      hasil += huruf
    } else if (HURUF_KE_ANGKA[huruf]) {
      hasil += HURUF_KE_ANGKA[huruf]
    }
  }
  return hasil
}

/** Label KTP dibuang sebelum mencari angka, supaya hurufnya tidak ikut jadi digit. */
const LABEL_ANGKA =
  /\b(NIK|NAMA|PROVINSI|KABUPATEN|KOTA|TEMPAT|TGL|LAHIR|JENIS|KELAMIN|ALAMAT|RT|RW|KEL|DESA|KECAMATAN|AGAMA|STATUS|PEKERJAAN|KEWARGANEGARAAN|BERLAKU|GOL|DARAH|SEUMUR|HIDUP)\b/gi

/**
 * Semua kemungkinan NIK (16 digit) di dalam teks OCR.
 * Dicari per baris lebih dulu supaya NIK tidak tercampur angka dari baris
 * lain; kalau tidak ketemu, seluruh teks digabung sebagai cadangan.
 * Urutan hasil: yang 2 digit awalnya kode provinsi (11–94) didahulukan.
 */
export function kandidatNik(teks: unknown): string[] {
  const mentah = String(teks ?? '')

  const ambil = (baris: string): string[] => {
    const angka = normalisasiAngka(baris.replace(LABEL_ANGKA, ' '))
    if (angka.length < 16) return []
    const hasil: string[] = []
    for (let i = 0; i + 16 <= angka.length; i += 1) hasil.push(angka.slice(i, i + 16))
    return hasil
  }

  let hasil: string[] = []
  for (const baris of mentah.split(/\r?\n/)) {
    if (baris.trim()) hasil.push(...ambil(baris))
  }
  if (hasil.length === 0) hasil = ambil(mentah)

  // Junk dari judul/foto biasanya diawali angka yang bukan kode provinsi.
  const masukAkal = hasil.filter((nik) => {
    const provinsi = Number(nik.slice(0, 2))
    return provinsi >= 11 && provinsi <= 94
  })
  const dipakai = masukAkal.length > 0 ? masukAkal : hasil

  return Array.from(new Set(dipakai))
}

/**
 * Pesan bila susunan NIK tidak wajar (hasil OCR biasanya salah di sini).
 * `null` = susunan NIK masuk akal.
 */
export function pesanNikTidakWajar(nik: unknown): string | null {
  const angka = String(nik ?? '')
  if (!/^\d{16}$/.test(angka)) return `NIK harus 16 digit angka (sekarang ${angka.length} digit).`

  const provinsi = Number(angka.slice(0, 2))
  if (provinsi < 11 || provinsi > 94) {
    return `2 digit awal NIK (${angka.slice(0, 2)}) bukan kode provinsi 11–94 — kemungkinan salah baca.`
  }

  const tanggal = Number(angka.slice(6, 8))
  const bulan = Number(angka.slice(8, 10))
  const hari = tanggal > 40 ? tanggal - 40 : tanggal
  if (bulan < 1 || bulan > 12) {
    return `Bulan lahir pada NIK (${angka.slice(8, 10)}) tidak masuk akal — kemungkinan salah baca.`
  }
  if (hari < 1 || hari > 31) {
    return `Tanggal lahir pada NIK (${angka.slice(6, 8)}) tidak masuk akal — kemungkinan salah baca.`
  }
  return null
}

/**
 * Nilai kelayakan satu kandidat NIK: makin besar makin dipercaya.
 * `keyakinan` = confidence tesseract (0–100).
 */
export function nilaiNik(nik: string, keyakinan = 0): number {
  if (!/^\d{16}$/.test(nik)) return -1
  let skor = Math.max(0, Math.min(100, keyakinan)) / 10
  if (pesanNikTidakWajar(nik) === null) skor += 100
  return skor
}

/** Ambil NIK terbaik dari sekumpulan kandidat. */
export function pilihNik(
  kandidat: { nik: string; keyakinan?: number }[],
): { nik: string; keyakinan: number; wajar: boolean } | null {
  if (kandidat.length === 0) return null
  let terbaik = kandidat[0]
  let skorTerbaik = nilaiNik(terbaik.nik, terbaik.keyakinan ?? 0)
  for (const calon of kandidat.slice(1)) {
    const skor = nilaiNik(calon.nik, calon.keyakinan ?? 0)
    if (skor > skorTerbaik) {
      terbaik = calon
      skorTerbaik = skor
    }
  }
  return {
    nik: terbaik.nik,
    keyakinan: Math.round(terbaik.keyakinan ?? 0),
    wajar: pesanNikTidakWajar(terbaik.nik) === null,
  }
}

/** Rapikan nama: buang angka/simbol sisa OCR, rapikan spasi, Title Case. */
export function rapikanNama(nama: unknown): string {
  const bersih = String(nama ?? '')
    .replace(/[^A-Za-z\u00C0-\u024F .'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (bersih.length < 3) return ''
  return bersih
    .toLowerCase()
    .replace(
      /(^|[\s.'`-])([a-z\u00C0-\u024F])/g,
      (_m, awal: string, huruf: string) => `${awal}${huruf.toUpperCase()}`,
    )
}

/** Label KTP yang tidak boleh dianggap nama. */
const LABEL_KTP =
  /^(NIK|NAMA|TEMPAT|TGL|LAHIR|JENIS|KELAMIN|ALAMAT|RT|RW|KEL|DESA|KECAMATAN|AGAMA|STATUS|PEKERJAAN|KEWARGANEGARAAN|BERLAKU|GOL|DARAH|PROVINSI|KABUPATEN|KOTA|SEUMUR|HIDUP|WNI|ISLAM|KRISTEN|KATOLIK|HINDU|BUDHA|BUDDHA|PROTESTAN|KAWIN|BELUM|CERAI)$/i

/**
 * Kata pembuka judul/label KTP. Dipakai pada cadangan terakhir `ekstrakNama`:
 * baris seperti "PROVINSI KALIMANTAN UTARA" seluruhnya huruf, jadi tanpa
 * pemeriksaan ini ia lolos dianggap nama orang.
 */
const LABEL_AWAL =
  /^(PROVINSI|PROPINSI|KABUPATEN|KOTA|NAMA|NIK|REPUBLIK|INDONESIA|KARTU|TANDA|PENDUDUK|TEMPAT|TGL|LAHIR|JENIS|KELAMIN|ALAMAT|AGAMA|STATUS|PEKERJAAN|KEWARGANEGARAAN|BERLAKU)\b/i

/**
 * Potong nilai nama bila potongan gambar ikut memuat baris berikutnya
 * ("Tempat/Tgl Lahir", "Jenis Kelamin", ...). Satu baris OCR kadang
 * menggabungkan dua baris KTP, jadi nama tidak boleh ikut menelan label itu.
 */
function buangEkorLabel(nilai: unknown): string {
  return String(nilai ?? '').split(
    /\b(?:TEMPAT|TGL|LAHIR|JENIS|KELAMIN|ALAMAT|AGAMA|STATUS|PEKERJAAN|KEWARGANEGARAAN|BERLAKU|GOL|DARAH|SEUMUR|HIDUP|PROVINSI|KABUPATEN)\b/i,
  )[0]
}

/**
 * Ambil nama dari teks OCR: cari baris berlabel "NAMA", pakai isinya;
 * kalau kosong pakai baris berikutnya. Cadangan terakhir: baris yang
 * seluruhnya huruf dan bukan label KTP.
 *
 * Catatan fokus (5 Des 2026): layar Scan KTP hanya mengambil **Nama & NIK**,
 * jadi teks yang masuk ke sini adalah potongan baris nama saja. Karena
 * potongannya bisa ikut memuat baris di bawahnya ("Tempat/Tgl Lahir"),
 * nilai nama dipotong lebih dulu di tanda label berikutnya.
 */
export function ekstrakNama(teks: unknown): string {
  const baris = String(teks ?? '')
    .split(/\r?\n/)
    .map((b) => b.replace(/\s+/g, ' ').trim())
    .filter((b) => b.length > 0)

  for (let i = 0; i < baris.length; i += 1) {
    const cocok = baris[i].match(/^[^A-Za-z0-9]*N\s*A\s*M\s*A\b\s*[:\-]?\s*(.*)$/i)
    if (!cocok) continue

    const sebaris = rapikanNama(buangEkorLabel(cocok[1] ?? ''))
    if (sebaris) return sebaris

    for (let j = i + 1; j < Math.min(i + 3, baris.length); j += 1) {
      const berikut = rapikanNama(buangEkorLabel(baris[j]))
      if (berikut) return berikut
    }
  }

  // Cadangan: baris pertama yang isinya hanya huruf/spasi dan bukan label.
  // Sisa huruf label yang terpotong ("ama :") dibuang dulu supaya nama tetap
  // terbaca saat potongan gambar tidak pas.
  for (const satu of baris) {
    const tanpaSisaLabel = satu
      .replace(/^[^A-Za-z]+/, '')
      .replace(/^[A-Za-z]{0,3}\s*[:\-]\s*/, '')
    if (!/^[A-Za-z .'`]{4,}$/.test(tanpaSisaLabel)) continue
    if (LABEL_KTP.test(tanpaSisaLabel.trim())) continue
    if (LABEL_AWAL.test(tanpaSisaLabel.trim())) continue
    const nama = rapikanNama(tanpaSisaLabel)
    if (nama) return nama
  }

  return ''
}

// ---------------------------------------------------------------------------
// 2. Bagian gambar (hanya jalan di browser — memakai <canvas>)
// ---------------------------------------------------------------------------

/** Muat data URL / blob URL menjadi <img> siap digambar ke kanvas. */
export function muatGambar(sumber: string): Promise<HTMLImageElement> {
  return new Promise((selesai, gagal) => {
    const gambar = new Image()
    gambar.onload = () => selesai(gambar)
    gambar.onerror = () => gagal(new Error('Gambar KTP tidak bisa dibuka.'))
    gambar.src = sumber
  })
}

function kanvasBaru(lebar: number, tinggi: number): HTMLCanvasElement {
  const kanvas = document.createElement('canvas')
  kanvas.width = Math.max(1, Math.round(lebar))
  kanvas.height = Math.max(1, Math.round(tinggi))
  return kanvas
}

function konteks(kanvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = kanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Browser tidak mendukung pengolahan gambar KTP.')
  return ctx
}

/**
 * Potong satu wilayah gambar lalu perbesar `skala` kali.
 * NIK di KTP tingginya hanya ~4 mm; diperbesar 3–5 kali baru terbaca stabil
 * oleh tesseract.
 */
export function potongGambar(
  gambar: CanvasImageSource & { width?: number; height?: number },
  kotak: Kotak,
  skala = 3,
): HTMLCanvasElement {
  const kanvas = kanvasBaru(kotak.lebar * skala, kotak.tinggi * skala)
  const ctx = konteks(kanvas)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    gambar,
    kotak.x,
    kotak.y,
    kotak.lebar,
    kotak.tinggi,
    0,
    0,
    kanvas.width,
    kanvas.height,
  )
  return kanvas
}

/** Baca piksel kanvas sebagai ImageData (aman untuk diubah langsung). */
export function ambilPiksel(kanvas: HTMLCanvasElement): ImageData {
  return konteks(kanvas).getImageData(0, 0, kanvas.width, kanvas.height)
}

/** Tulis kembali ImageData ke kanvas. */
export function tulisPiksel(kanvas: HTMLCanvasElement, data: ImageData): void {
  konteks(kanvas).putImageData(data, 0, 0)
}

/** Ubah isi ImageData menjadi abu-abu (rumus luminansi). */
export function jadikanAbuAbu(data: ImageData): void {
  const piksel = data.data
  for (let i = 0; i < piksel.length; i += 4) {
    const abu = Math.round(0.299 * piksel[i] + 0.587 * piksel[i + 1] + 0.114 * piksel[i + 2])
    piksel[i] = abu
    piksel[i + 1] = abu
    piksel[i + 2] = abu
  }
}

/**
 * Regangkan kontras: piksel tergelap `bawahPersen`% jadi hitam, paling terang
 * `atasPersen`% jadi putih. Foto KTP di loket sering pudar/silau; tanpa ini
 * tesseract sering gagal.
 */
export function regangkanKontras(data: ImageData, bawahPersen = 2, atasPersen = 98): void {
  const piksel = data.data
  const histogram = new Array<number>(256).fill(0)
  for (let i = 0; i < piksel.length; i += 4) histogram[piksel[i]] += 1

  const total = piksel.length / 4
  const batasBawah = (total * bawahPersen) / 100
  const batasAtas = (total * atasPersen) / 100
  let jumlah = 0
  let rendah = 0
  let tinggi = 255
  for (let nilai = 0; nilai < 256; nilai += 1) {
    jumlah += histogram[nilai]
    if (jumlah >= batasBawah) {
      rendah = nilai
      break
    }
  }
  jumlah = 0
  for (let nilai = 255; nilai >= 0; nilai -= 1) {
    jumlah += histogram[nilai]
    if (jumlah >= total - batasAtas) {
      tinggi = nilai
      break
    }
  }
  if (tinggi - rendah < 16) return

  const selisih = tinggi - rendah
  for (let i = 0; i < piksel.length; i += 4) {
    const hasil = Math.max(0, Math.min(255, Math.round(((piksel[i] - rendah) * 255) / selisih)))
    piksel[i] = hasil
    piksel[i + 1] = hasil
    piksel[i + 2] = hasil
  }
}

/**
 * Binarisasi Sauvola (ambang lokal). NIK dicetak tebal di atas latar berwarna
 * muda; ambang global (Otsu) sering menghapus sebagian angka karena gradasi
 * cahaya, sedangkan Sauvola menghitung ambang per titik.
 */
export function binarSauvola(data: ImageData, jendela = 25, k = 0.2): void {
  const lebar = data.width
  const tinggi = data.height
  const piksel = data.data

  const abu = new Float64Array(lebar * tinggi)
  for (let i = 0, p = 0; i < piksel.length; i += 4, p += 1) {
    abu[p] = 0.299 * piksel[i] + 0.587 * piksel[i + 1] + 0.114 * piksel[i + 2]
  }

  // Integral image untuk rata-rata & variansi lokal dengan biaya O(1)/titik.
  const lebarInt = lebar + 1
  const jumlah = new Float64Array(lebarInt * (tinggi + 1))
  const jumlahKuadrat = new Float64Array(lebarInt * (tinggi + 1))
  for (let y = 0; y < tinggi; y += 1) {
    let barisJumlah = 0
    let barisKuadrat = 0
    for (let x = 0; x < lebar; x += 1) {
      const nilai = abu[y * lebar + x]
      barisJumlah += nilai
      barisKuadrat += nilai * nilai
      const i = (y + 1) * lebarInt + (x + 1)
      jumlah[i] = jumlah[i - lebarInt] + barisJumlah
      jumlahKuadrat[i] = jumlahKuadrat[i - lebarInt] + barisKuadrat
    }
  }

  const radius = Math.max(2, Math.floor(jendela / 2))
  const dinamis = 128
  for (let y = 0; y < tinggi; y += 1) {
    const y1 = Math.max(0, y - radius)
    const y2 = Math.min(tinggi - 1, y + radius)
    for (let x = 0; x < lebar; x += 1) {
      const x1 = Math.max(0, x - radius)
      const x2 = Math.min(lebar - 1, x + radius)
      const a = y1 * lebarInt + x1
      const b = y1 * lebarInt + (x2 + 1)
      const c = (y2 + 1) * lebarInt + x1
      const e = (y2 + 1) * lebarInt + (x2 + 1)
      const luas = (x2 - x1 + 1) * (y2 - y1 + 1)

      const total = jumlah[e] - jumlah[b] - jumlah[c] + jumlah[a]
      const totalKuadrat = jumlahKuadrat[e] - jumlahKuadrat[b] - jumlahKuadrat[c] + jumlahKuadrat[a]
      const rata = total / luas
      const varian = Math.max(0, totalKuadrat / luas - rata * rata)
      const simpangan = Math.sqrt(varian)
      const ambang = rata * (1 + k * (simpangan / dinamis - 1))

      const p = y * lebar + x
      const nilai = abu[p] > ambang ? 255 : 0
      const o = p * 4
      piksel[o] = nilai
      piksel[o + 1] = nilai
      piksel[o + 2] = nilai
      piksel[o + 3] = 255
    }
  }
}

/**
 * Tambahkan bingkai putih di sekeliling gambar. Tesseract butuh jarak antara
 * tepi gambar dan huruf; tanpa ini angka pertama/terakhir NIK sering hilang.
 */
export function batasPutih(kanvas: HTMLCanvasElement, tebal = 24): HTMLCanvasElement {
  const baru = kanvasBaru(kanvas.width + tebal * 2, kanvas.height + tebal * 2)
  const ctx = konteks(baru)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, baru.width, baru.height)
  ctx.drawImage(kanvas, tebal, tebal)
  return baru
}

/** Kanvas -> data URL (dipakai untuk pratinjau hasil potong). */
export function kanvasKeDataUrl(kanvas: HTMLCanvasElement): string {
  return kanvas.toDataURL('image/png')
}

/** Wilayah (0–1) di dalam kartu KTP: baris NIK, di bawah judul PROVINSI. */
export const WILAYAH_NIK = { x: 0.03, y: 0.14, lebar: 0.95, tinggi: 0.16 }

/**
 * Seluruh kartu (0–1). Dipakai sebagai CADANGAN terakhir: kalau potongan baris
 * NIK/Nama gagal total — biasanya karena kartu tidak pas di bingkai kamera —
 * mesin membaca seluruh kartu lalu NIK & nama dicari dari semua teksnya.
 */
export const WILAYAH_KARTU = { x: 0, y: 0, lebar: 1, tinggi: 1 }

/**
 * Wilayah (0–1) di dalam kartu KTP: baris "Nama".
 * Sejak 5 Des 2026 potongannya **dimulai dari label "Nama"** (x 0.04) dan
 * berhenti sebelum foto (kanan 0.72): label yang ikut terbaca membuat
 * `ekstrakNama` memakai jalur label (paling yakin), dan tepi kanan yang
 * longgar menampung nama panjang tanpa memotong huruf.
 */
export const WILAYAH_NAMA = { x: 0.04, y: 0.27, lebar: 0.68, tinggi: 0.13 }

/** Terjemahkan wilayah 0–1 menjadi kotak piksel di dalam kotak kartu. */
export function kotakDiDalam(
  kartu: Kotak,
  wilayah: { x: number; y: number; lebar: number; tinggi: number },
): Kotak {
  return {
    x: Math.round(kartu.x + kartu.lebar * wilayah.x),
    y: Math.round(kartu.y + kartu.tinggi * wilayah.y),
    lebar: Math.max(1, Math.round(kartu.lebar * wilayah.lebar)),
    tinggi: Math.max(1, Math.round(kartu.tinggi * wilayah.tinggi)),
  }
}

/**
 * Hitung pembesaran potongan gambar: cukup besar supaya tinggi huruf ±150 px,
 * tetapi lebar hasil tidak melebihi `maksLebar` (menjaga memori HP).
 */
export function hitungSkala(kotak: Kotak, targetTinggi = 150, maksLebar = 2200): number {
  const skalaTinggi = targetTinggi / Math.max(1, kotak.tinggi)
  const skalaLebar = maksLebar / Math.max(1, kotak.lebar)
  const skala = Math.min(skalaTinggi, skalaLebar)
  return Math.max(1, Math.min(6, Number(skala.toFixed(2))))
}

/**
 * Siapkan potongan gambar untuk OCR angka: potong -> abu-abu -> regangkan
 * kontras -> (opsional) Sauvola -> bingkai putih.
 */
export function siapkanPotongan(
  gambar: HTMLImageElement,
  kotak: Kotak,
  opsi: { skala?: number; binar?: boolean; jendela?: number; k?: number; bingkai?: number } = {},
): HTMLCanvasElement {
  const { skala = 3, binar = false, jendela = 25, k = 0.2, bingkai = 24 } = opsi
  const kanvas = potongGambar(gambar, kotak, skala)
  const piksel = ambilPiksel(kanvas)
  jadikanAbuAbu(piksel)
  regangkanKontras(piksel)
  if (binar) binarSauvola(piksel, jendela, k)
  tulisPiksel(kanvas, piksel)
  return batasPutih(kanvas, bingkai)
}

// ---------------------------------------------------------------------------
// 3. Kualitas foto (5 Des 2026)
// ---------------------------------------------------------------------------
//
// Pengalaman pemilik: foto langsung dari kamera HP sering KABUR atau SILAU,
// dan tanpa peringatan pengguna baru sadar setelah NIK tidak terbaca — lalu
// menyalahkan mesinnya. Di sini foto dinilai dulu (ketajaman + kecerahan)
// supaya layar bisa menyarankan "foto ulang" sebelum proses yang lama.
//
// Ketajaman = variansi Laplacian pada derajat keabuan. Angka ini hanya untuk
// membandingkan foto satu KTP dengan KTP lain pada skala yang sama, jadi
// pemanggil selalu menormalkan lebar gambar lebih dulu (lihat ukurKualitasFoto).

/** Data piksel RGBA yang hanya dibaca (bisa berupa ImageData atau objek uji). */
export type PikselAbu = { data: ArrayLike<number>; width: number; height: number }

/** Variansi Laplacian: makin besar makin tajam. Tepi huruf yang hilang (kabur) menurunkan nilai ini. */
export function ukurKetajaman(piksel: PikselAbu): number {
  const { data, width, height } = piksel
  if (width < 3 || height < 3) return 0
  const abu = (x: number, y: number) => data[(y * width + x) * 4]
  let jumlah = 0
  let jumlahKuadrat = 0
  let n = 0
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      // 4 * tengah - 4 tetangga = Laplacian 4-tetangga.
      const nilai = 4 * abu(x, y) - abu(x - 1, y) - abu(x + 1, y) - abu(x, y - 1) - abu(x, y + 1)
      jumlah += nilai
      jumlahKuadrat += nilai * nilai
      n += 1
    }
  }
  if (n === 0) return 0
  const rata = jumlah / n
  return Math.max(0, jumlahKuadrat / n - rata * rata)
}

/** Rata-rata derajat keabuan (0–255). */
export function ukurKecerahan(piksel: PikselAbu): number {
  const { data, width, height } = piksel
  const n = width * height
  if (n <= 0) return 0
  let jumlah = 0
  for (let i = 0; i < n; i += 1) jumlah += data[i * 4]
  return jumlah / n
}

export type KualitasFoto = { ketajaman: number; kecerahan: number }

/**
 * Ambang batas kualitas foto. Angkanya hasil pengamatan foto KTP sungguhan di
 * HP loket; kalau di lapangan peringatan terlalu sering muncul, naikkan
 * `BATAS_KETAJAMAN` (mis. 40) — peringatan ini hanya saran, bukan penghalang.
 */
export const BATAS_KETAJAMAN = 25
export const BATAS_GELAP = 60
export const BATAS_SILAU = 225

/**
 * Peringatan yang ditampilkan ke pengguna, atau `null` kalau foto cukup baik.
 * Dipisah dari pengolahan piksel supaya bisa diuji tanpa browser.
 */
export function pesanKualitasFoto({ ketajaman, kecerahan }: KualitasFoto): string | null {
  if (kecerahan < BATAS_GELAP) {
    return 'Foto terlalu gelap — NIK biasanya tidak terbaca. Cari cahaya lebih terang lalu foto ulang.'
  }
  if (kecerahan > BATAS_SILAU) {
    return 'Foto terlalu terang / ada pantulan. Miringkan KTP sedikit supaya tidak silau lalu foto ulang.'
  }
  if (ketajaman < BATAS_KETAJAMAN) {
    return 'Foto tampak kabur. Pegang HP dengan mantap (atau sandarkan), tunggu fokus, lalu foto ulang.'
  }
  return null
}

/**
 * Ukur kualitas potongan baris NIK (bukan seluruh kartu): di situlah hurufnya
 * rapat, jadi angka ini paling mewakili "terbaca atau tidak". Lebar potongan
 * dinormalkan ke ±360 px supaya nilainya bisa dibandingkan antarperangkat.
 */
export function ukurKualitasFoto(gambar: HTMLImageElement, kotakKartu: Kotak): KualitasFoto {
  const kotakNik = kotakDiDalam(kotakKartu, WILAYAH_NIK)
  const skala = Math.max(0.2, Math.min(4, 360 / Math.max(1, kotakNik.lebar)))
  const kanvas = potongGambar(gambar, kotakNik, skala)
  const piksel = ambilPiksel(kanvas)
  jadikanAbuAbu(piksel)
  return { ketajaman: ukurKetajaman(piksel), kecerahan: ukurKecerahan(piksel) }
}

/**
 * Perkecil foto sebelum dikirim ke server AI (kalau mesin AI dipakai).
 * Foto kamera 1920x1080 ±400 KB; setelah diperkecil ke 1400 px menjadi ±150 KB
 * sehingga unggahan lebih cepat dan kuota AI tidak cepat habis — keterbacaan
 * NIK tidak berkurang karena huruf di KTP masih puluhan piksel.
 */
export async function kecilkanDataUrl(sumber: string, maksSisi = 1400, mutu = 0.85): Promise<string> {
  const gambar = await muatGambar(sumber)
  const sisi = Math.max(gambar.naturalWidth, gambar.naturalHeight)
  if (!sisi || sisi <= maksSisi) return sumber
  // Sejak V-KTPCROP1 jalur AI memakai `siapkanGambarAi` (potong dulu, baru
  // perkecil). Fungsi ini tinggal cadangan umum; isinya sama dengan
  // `perkecilSeluruhFoto` sehingga tidak ada dua salinan logika penskalaan.
  return perkecilSeluruhFoto(gambar, maksSisi, mutu).dataUrl
}

// ---------------------------------------------------------------------------
// 4. Jawaban mesin AI (dipakai app/api/ktp/baca/route.ts)
// ---------------------------------------------------------------------------
//
// Model AI (Gemini) diminta menjawab JSON, tapi jawabannya bisa terpotong atau
// berupa teks bebas. Fungsi di sini menormalkan dua-duanya menjadi {nama, nik}
// supaya route cukup memanggil satu tempat. Murni teks: bisa diuji tanpa
// jaringan maupun browser.

export type HasilBacaKtp = { nama: string; nik: string }

/** Ambil nama & NIK dari jawaban model; JSON penuh, potongan JSON, atau teks bebas. */
export function bacaJawaban(teks: unknown): HasilBacaKtp {
  const mentah = String(teks ?? '').trim()
  let nama = ''
  let nik = ''

  const cobaJson = (isi: string): boolean => {
    try {
      const data = JSON.parse(isi) as { nama?: unknown; nik?: unknown }
      if (data && typeof data === 'object') {
        nama = String(data.nama ?? '')
        nik = String(data.nik ?? '')
        return true
      }
    } catch {
      /* bukan JSON — lanjut ke pencarian teks */
    }
    return false
  }

  if (!cobaJson(mentah)) {
    const potongan = mentah.match(/\{[\s\S]*\}/)
    if (!potongan || !cobaJson(potongan[0])) {
      // Model membalas teks bebas: cari baris "Nama" dan kandidat 16 digit.
      // kandidatNik() dipakai (bukan sekadar deret angka) supaya huruf pada
      // label "Nama"/"NIK" tidak ikut menjadi digit.
      const barisNama = mentah.match(/nama\s*[:=]\s*(.+)/i)
      if (barisNama) nama = barisNama[1]
      const kandidat = kandidatNik(mentah)
      if (kandidat.length > 0) nik = kandidat[0]
    }
  }

  // NIK dari model bisa memakai huruf mirip angka (O/0, I/1) — normalisasiAngka
  // membetulkannya; kalau setelah itu tetap bukan 16 digit, dianggap gagal.
  const nikBersih = normalisasiAngka(nik)
  return {
    nama: rapikanNama(nama),
    nik: /^\d{16}$/.test(nikBersih) ? nikBersih : '',
  }
}

type BagianGemini = { text?: unknown }
export type JawabanGemini = { candidates?: { content?: { parts?: BagianGemini[] } }[] }

/** Teks jawaban pertama dari Gemini (semua part digabung jadi satu teks). */
export function teksGemini(json: JawabanGemini | null | undefined): string {
  const parts = json?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('\n')
    .trim()
}


// ---------------------------------------------------------------------------
// 5. Auto-crop area NIK & Nama sebelum dikirim ke mesin AI (5 Des 2026)
// ---------------------------------------------------------------------------
//
// Tujuan (permintaan pemilik): kuota token Gemini tidak cepat habis dan proses
// lebih cepat. Foto KTP **utuh tidak dikirim**; yang dikirim hanya potongan
// baris NIK (16 digit) + baris Nama.
//
// Cara kerja:
//  1. `cariKartuKtp` — fungsi MURNI (bisa diuji tanpa browser): cari bagian
//     TERANG terbesar (kartu KTP di atas meja biasanya paling terang), hitung
//     kotak pembatas + kemiringannya dari momen kedua piksel. Gambar dicari
//     pada skala kecil (±320 px) supaya cepat walau di HP kelas bawah.
//  2. `deteksiKartuDiGambar` — jalankan langkah 1 di <canvas> kecil, lalu
//     terjemahkan hasilnya kembali ke koordinat foto asli.
//  3. `siapkanGambarAi` — potong `WILAYAH_TEKS_AI` (gabungan baris NIK & Nama)
//     setelah gambar DIMIRINGKAN sesuai kemiringan kartu (toleransi ±25°),
//     lalu diskalakan ke lebar ±1152 px. Semua dalam SATU `drawImage` kualitas
//     tinggi, jadi huruf tidak pecah karena hanya sekali penskalaan.
//  4. CADANGAN (wajib): kalau kartu tidak ditemukan — foto gelap, kabur, atau
//     KTP tidak di atas meja — seluruh foto diperkecil seperti perilaku lama.
//     Fitur scan tidak boleh berakhir kosong/error hanya karena auto-crop.

/** Hasil pencarian kartu KTP di dalam sebuah gambar. */
export type KartuKtp = {
  /**
   * Letak & ukuran kartu (bukan kotak pembatas bbox): untuk kartu miring, ini
   * persegi kartu yang sudah "diluruskan", jadi potongan wilayah teks pas di
   * dalam kartu tanpa memuat latar gelap di sisi-sisinya.
   */
  kotak: Kotak
  /** Kemiringan kartu (derajat, searah jarum jam pada foto). 0 = lurus. */
  sudut: number
  /** 0–1: keyakinan bahwa kotak ini benar-benar kartu (bukan meja/dinding terang). */
  keyakinan: number
}

/**
 * Wilayah (0–1) di dalam kartu yang dikirim ke mesin AI: **hanya baris NIK +
 * baris Nama** beserta labelnya, selebar kartu.
 *
 * Diukur dari KTP asli (foto 876×558): baris NIK 16–25% dan baris Nama 27–31%
 * tinggi kartu, baris "Tempat/Tgl Lahir" mulai 32%. Tepi atas 7% & tinggi 34%
 * (sampai 41%) memberi ruang ±9% di atas NIK dan ±9% di bawah Nama — cukup untuk
 * menampung sisa kemiringan/kotak deteksi yang meleset beberapa persen, tanpa
 * ikut mengirim Alamat, RT/RW, Kel/Desa, dan sisa kartu.
 *
 * Lebar tetap 100% karena NIK 16 digit bisa memanjang sampai tepi kanan kartu —
 * memotong sisi kanan berarti kehilangan 4 digit terakhir.
 */
export const WILAYAH_TEKS_AI = { x: 0, y: 0.07, lebar: 1, tinggi: 0.34 }

/** Kemiringan maksimal yang masih dikoreksi. Lebih dari ini dianggap salah ukur. */
export const BATAS_SUDUT_AI = 25

/**
 * Kemiringan di bawah ini dianggap derau ukur (pita judul gelap, foto, & teks di
 * KTP sedikit menggeser momen kedua sehingga kartu lurus pun terukur ±3°) —
 * memutar potongan karena 3° hanya menambah buram tanpa manfaat.
 */
export const SUDUT_MINIMUM_AI = 4

/** Lebar gambar yang dikirim ke AI (±1152 px = ±2 petak 768 px Gemini). */
export const LEBAR_GAMBAR_AI = 1152

/**
 * Ambang Otsu: nilai yang memisahkan piksel gelap & terang secara otomatis.
 * Dipakai untuk memisahkan kartu (terang) dari meja/latar (gelap).
 */
function ambangOtsu(abu: Float32Array): number {
  const histogram = new Array<number>(256).fill(0)
  for (let i = 0; i < abu.length; i += 1) {
    const nilai = Math.max(0, Math.min(255, Math.round(abu[i])))
    histogram[nilai] += 1
  }

  const total = abu.length
  let jumlahSemua = 0
  for (let nilai = 0; nilai < 256; nilai += 1) jumlahSemua += nilai * histogram[nilai]

  let bobotLatar = 0
  let jumlahLatar = 0
  let terbaik = -1
  let ambang = 128
  for (let nilai = 0; nilai < 256; nilai += 1) {
    bobotLatar += histogram[nilai]
    if (bobotLatar === 0) continue
    const bobotDepan = total - bobotLatar
    if (bobotDepan === 0) break
    jumlahLatar += nilai * histogram[nilai]
    const rataLatar = jumlahLatar / bobotLatar
    const rataDepan = (jumlahSemua - jumlahLatar) / bobotDepan
    const selisih = rataLatar - rataDepan
    const antarKelas = bobotLatar * bobotDepan * selisih * selisih
    if (antarKelas > terbaik) {
      terbaik = antarKelas
      ambang = nilai
    }
  }
  return ambang
}


/**
 * Cari kartu KTP di dalam gambar: bagian TERANG terbesar dianggap kartu.
 *
 * Kemiringan & ukuran kartu dihitung dari 4 sudut ekstrem komponen (bukan momen
 * kedua): momen ikut tergeser oleh pita judul gelap, foto, dan teks di dalam
 * kartu sehingga kartu miring 15° bisa terukur hanya 11°. Sudut ekstrem tidak
 * terpengaruh isi kartu, jadi KTP miring tetap terukur tepat dan ukurannya pas.
 *
 * `null` = tidak ada kandidat yang wajar (mis. foto gelap, kabur, atau komponen
 * terang yang bentuknya bukan persegi panjang).
 *
 * Murni angka — tidak memakai <canvas>, jadi bisa diuji di Node.
 */
export function cariKartuKtp(piksel: PikselAbu): KartuKtp | null {
  const { data, width, height } = piksel
  if (width < 24 || height < 16) return null

  const jumlahTitik = width * height
  const abu = new Float32Array(jumlahTitik)
  // Keabuan = luminansi (bukan kanal merah saja): latar KTP biru-cyan punya kanal
  // merah rendah, sehingga dengan kanal merah separuh kartu tampak "gelap" dan
  // deteksi jadi tidak yakin (terukur 0,54 pada KTP biru asli). Dengan luminansi
  // kartu biru tetap terbaca terang.
  for (let p = 0; p < jumlahTitik; p += 1) {
    abu[p] = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2]
  }

  // Foto rata (gelap total / putih total) tidak punya kartu untuk dicari.
  let terkecil = 255
  let terbesar = 0
  for (let p = 0; p < jumlahTitik; p += 1) {
    if (abu[p] < terkecil) terkecil = abu[p]
    if (abu[p] > terbesar) terbesar = abu[p]
  }
  if (terbesar - terkecil < 20) return null

  const ambang = ambangOtsu(abu)
  const terang = new Uint8Array(jumlahTitik)
  // `>` (bukan `>=`): ambang Otsu biasanya jatuh TEPAT di puncak warna latar,
  // dan dengan `>=` seluruh latar ikut dianggap terang sehingga "kartu" menjadi
  // seluruh foto (potongan lalu tidak berguna).
  for (let p = 0; p < jumlahTitik; p += 1) terang[p] = abu[p] > ambang ? 1 : 0

  const dilihat = new Uint8Array(jumlahTitik)
  const tumpukan = new Int32Array(jumlahTitik)

  let luasTerbaik = 0
  // Empat sudut ekstrem komponen terbesar: kiri-atas (min x+y), kanan-atas
  // (max x−y), kanan-bawah (max x+y), kiri-bawah (min x−y).
  let s1x = 0
  let s1y = 0
  let s2x = 0
  let s2y = 0
  let s3x = 0
  let s3y = 0
  let s4x = 0
  let s4y = 0

  for (let awal = 0; awal < jumlahTitik; awal += 1) {
    if (terang[awal] === 0 || dilihat[awal] === 1) continue

    let tinggiTumpukan = 1
    tumpukan[0] = awal
    dilihat[awal] = 1

    let luas = 0
    let k1v = Infinity
    let k2v = -Infinity
    let k3v = -Infinity
    let k4v = Infinity
    let k1x = 0
    let k1y = 0
    let k2x = 0
    let k2y = 0
    let k3x = 0
    let k3y = 0
    let k4x = 0
    let k4y = 0

    while (tinggiTumpukan > 0) {
      tinggiTumpukan -= 1
      const p = tumpukan[tinggiTumpukan]
      const x = p % width
      const y = (p - x) / width

      luas += 1
      const diagonalA = x + y
      const diagonalB = x - y
      if (diagonalA < k1v) {
        k1v = diagonalA
        k1x = x
        k1y = y
      }
      if (diagonalB > k2v) {
        k2v = diagonalB
        k2x = x
        k2y = y
      }
      if (diagonalA > k3v) {
        k3v = diagonalA
        k3x = x
        k3y = y
      }
      if (diagonalB < k4v) {
        k4v = diagonalB
        k4x = x
        k4y = y
      }

      const tetangga = [
        x > 0 ? p - 1 : -1,
        x + 1 < width ? p + 1 : -1,
        y > 0 ? p - width : -1,
        y + 1 < height ? p + width : -1,
      ]
      for (const tetanggaP of tetangga) {
        if (tetanggaP >= 0 && terang[tetanggaP] === 1 && dilihat[tetanggaP] === 0) {
          dilihat[tetanggaP] = 1
          tumpukan[tinggiTumpukan] = tetanggaP
          tinggiTumpukan += 1
        }
      }
    }

    if (luas > luasTerbaik) {
      luasTerbaik = luas
      s1x = k1x
      s1y = k1y
      s2x = k2x
      s2y = k2y
      s3x = k3x
      s3y = k3y
      s4x = k4x
      s4y = k4y
    }
  }

  // Terlalu kecil = bukan kartu (noda/cahaya).
  if (luasTerbaik < jumlahTitik * 0.06) return null

  // Sisi-sisi kartu = jarak antar sudut ekstrem yang berurutan. Dua sisi yang
  // berbeda panjangnya; yang lebih panjang selalu lebar kartu (85,6 : 54).
  const sisiA = Math.hypot(s2x - s1x, s2y - s1y)
  const sisiB = Math.hypot(s3x - s2x, s3y - s2y)
  const lebarKartu = Math.max(sisiA, sisiB)
  const tinggiKartu = Math.min(sisiA, sisiB)
  if (!(lebarKartu >= 24) || !(tinggiKartu >= 16)) return null

  const rasio = lebarKartu / tinggiKartu
  if (rasio < 0.8 || rasio > 3.2) return null

  // Komponen harus benar-benar mengisi persegi itu; blob berantakan (bukan
  // kartu) menyisakan banyak ruang kosong. Isi kartu asli ±0,75–0,95 karena
  // pita judul, foto, dan teks memang gelap.
  const isiKartu = luasTerbaik / (lebarKartu * tinggiKartu)
  if (isiKartu < 0.5) return null

  // Sudut = arah sisi terpanjang; dinormalkan ke −45°…45°.
  let sudut = (Math.atan2(s2y - s1y, s2x - s1x) * 180) / Math.PI
  if (sisiB > sisiA) sudut = (Math.atan2(s3y - s2y, s3x - s2x) * 180) / Math.PI
  while (sudut > 45) sudut -= 90
  while (sudut < -45) sudut += 90
  // Terlalu besar = ukuran meleset; terlalu kecil = derau unsur gelap di kartu.
  if (Math.abs(sudut) > BATAS_SUDUT_AI || Math.abs(sudut) < SUDUT_MINIMUM_AI) sudut = 0

  // Titik tengah kartu = titik tengah keempat sudut (tahan terhadap isi kartu).
  const cx = (s1x + s2x + s3x + s4x) / 4
  const cy = (s1y + s2y + s3y + s4y) / 4

  // Isi 0,5 → keyakinan 0, 0,85 ke atas → 1.
  const dasar = Math.max(0, Math.min(1, (isiKartu - 0.5) / 0.35))
  const bentuk = Math.abs(rasio - RASIO_KTP) <= 0.7 ? 1 : 0.6

  return {
    kotak: {
      x: cx - lebarKartu / 2,
      y: cy - tinggiKartu / 2,
      lebar: lebarKartu,
      tinggi: tinggiKartu,
    },
    sudut: Number(sudut.toFixed(1)),
    keyakinan: Number((dasar * bentuk).toFixed(2)),
  }
}

/** Lebarkan kotak ke luar `bagian` (0–1 dari sisi masing-masing), tanpa keluar foto. */
export function perluasKotak(kotak: Kotak, bagian: number, lebarFoto: number, tinggiFoto: number): Kotak {
  const dx = kotak.lebar * bagian
  const dy = kotak.tinggi * bagian
  const x = Math.max(0, kotak.x - dx)
  const y = Math.max(0, kotak.y - dy)
  return {
    x,
    y,
    lebar: Math.max(1, Math.min(lebarFoto - x, kotak.lebar + dx * 2)),
    tinggi: Math.max(1, Math.min(tinggiFoto - y, kotak.tinggi + dy * 2)),
  }
}

/**
 * Jalankan `cariKartuKtp` pada <canvas> kecil, lalu kembalikan hasilnya dalam
 * koordinat foto asli. `kotakCari` = daerah yang dicari (biasanya bingkai
 * kamera yang dilebarkan sedikit); kosong = seluruh foto.
 */
export function deteksiKartuDiGambar(
  gambar: HTMLImageElement,
  kotakCari?: Kotak | null,
  maksSisi = 320,
): KartuKtp | null {
  const lebarFoto = gambar.naturalWidth || gambar.width
  const tinggiFoto = gambar.naturalHeight || gambar.height
  if (!lebarFoto || !tinggiFoto) return null

  const cari: Kotak = kotakCari && kotakCari.lebar > 0 && kotakCari.tinggi > 0
    ? kotakCari
    : { x: 0, y: 0, lebar: lebarFoto, tinggi: tinggiFoto }

  const skala = Math.min(1, maksSisi / Math.max(1, Math.max(cari.lebar, cari.tinggi)))
  const kanvas = kanvasBaru(cari.lebar * skala, cari.tinggi * skala)
  const ctx = konteks(kanvas)
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, kanvas.width, kanvas.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(gambar, cari.x, cari.y, cari.lebar, cari.tinggi, 0, 0, kanvas.width, kanvas.height)

  const piksel = ambilPiksel(kanvas)
  jadikanAbuAbu(piksel)
  const hasil = cariKartuKtp(piksel)
  if (!hasil) return null

  const balik = 1 / skala
  return {
    kotak: {
      x: cari.x + hasil.kotak.x * balik,
      y: cari.y + hasil.kotak.y * balik,
      lebar: hasil.kotak.lebar * balik,
      tinggi: hasil.kotak.tinggi * balik,
    },
    sudut: hasil.sudut,
    keyakinan: hasil.keyakinan,
  }
}

/**
 * Skala potongan gambar untuk mesin AI: lebar sedekat mungkin ke `targetLebar`
 * tanpa membuat tingginya melebihi `maksTinggi`, dan tidak pernah lebih dari
 * 3x (memperbesar gambar kecil tidak menambah informasi, hanya token).
 */
export function hitungSkalaTeks(kotak: Kotak, targetLebar = LEBAR_GAMBAR_AI, maksTinggi = 720): number {
  const skalaLebar = targetLebar / Math.max(1, kotak.lebar)
  const skalaTinggi = maksTinggi / Math.max(1, kotak.tinggi)
  const skala = Math.min(skalaLebar, skalaTinggi)
  return Number(Math.max(0.35, Math.min(3, skala)).toFixed(2))
}

/**
 * Ukuran berkas (byte) sebuah data URL — dipakai untuk menampilkan berapa besar
 * gambar yang benar-benar dikirim ke server, tanpa perlu memuat gambarnya.
 */
export function ringkasUkuranDataUrl(dataUrl: string): number {
  const teks = String(dataUrl ?? '')
  const koma = teks.indexOf(',')
  if (koma < 0) return 0
  const isi = teks.slice(koma + 1).replace(/=+$/, '')
  return Math.floor((isi.length * 3) / 4)
}

/** Hasil satu kali pemotongan gambar untuk mesin AI. */
export type HasilGambarAi = {
  /** Data URL JPEG yang siap dikirim ke /api/ktp/baca. */
  dataUrl: string
  /** Dari mana kotak kartunya: bingkai kamera, deteksi otomatis, atau foto utuh (cadangan). */
  sumber: 'bingkai' | 'deteksi' | 'penuh'
  /** Kemiringan kartu yang dikoreksi (derajat). 0 = tidak diputar. */
  sudut: number
  lebar: number
  tinggi: number
  /** Ukuran berkas hasil (byte). */
  byte: number
}

/** Letak & ukuran satu bagian kartu setelah kartu dimiringkan. */
export type BagianMiring = { cx: number; cy: number; lebar: number; tinggi: number }

/**
 * Hitung titik tengah & ukuran wilayah (mis. `WILAYAH_TEKS_AI`) di dalam kartu
 * yang miring `sudutDerajat` derajat. Murni angka → bisa diuji tanpa browser.
 */
export function bagianMiring(
  kartu: Kotak,
  wilayah: { x: number; y: number; lebar: number; tinggi: number },
  sudutDerajat: number,
): BagianMiring {
  const rad = (sudutDerajat * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  // Selisih titik tengah bagian terhadap titik tengah kartu, lalu ikut diputar.
  const dx = kartu.lebar * (wilayah.x + wilayah.lebar / 2) - kartu.lebar / 2
  const dy = kartu.tinggi * (wilayah.y + wilayah.tinggi / 2) - kartu.tinggi / 2

  return {
    cx: kartu.x + kartu.lebar / 2 + dx * cos - dy * sin,
    cy: kartu.y + kartu.tinggi / 2 + dx * sin + dy * cos,
    lebar: kartu.lebar * wilayah.lebar,
    tinggi: kartu.tinggi * wilayah.tinggi,
  }
}

/**
 * Potong wilayah (mis. `WILAYAH_TEKS_AI`) dari kamera miring sekaligus
 * diskalakan — semuanya dalam SATU `drawImage` supaya huruf tidak pecah karena
 * hanya sekali penskalaan (bukan potong lalu perbesar lagi).
 *
 * `null` = wilayah terlalu kecil untuk berguna (kartu tak masuk akal).
 */
function potongWilayahMiring(
  gambar: HTMLImageElement,
  kartu: Kotak,
  wilayah: { x: number; y: number; lebar: number; tinggi: number },
  sudutDerajat: number,
  targetLebar: number,
): { dataUrl: string; lebar: number; tinggi: number } | null {
  const bagian = bagianMiring(kartu, wilayah, sudutDerajat)
  if (bagian.lebar < 120 || bagian.tinggi < 40) return null

  const rad = (sudutDerajat * Math.PI) / 180
  const skala = hitungSkalaTeks(
    { x: 0, y: 0, lebar: bagian.lebar, tinggi: bagian.tinggi },
    targetLebar,
  )
  const kanvas = kanvasBaru(bagian.lebar * skala, bagian.tinggi * skala)
  const ctx = konteks(kanvas)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, kanvas.width, kanvas.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  // Lukis foto dalam keadaan diputar balik (kartu jadi lurus di tengah kanvas).
  ctx.translate(kanvas.width / 2, kanvas.height / 2)
  ctx.rotate(-rad)
  ctx.scale(skala, skala)
  ctx.translate(-bagian.cx, -bagian.cy)
  ctx.drawImage(gambar, 0, 0)

  return {
    dataUrl: kanvas.toDataURL('image/jpeg', 0.92),
    lebar: kanvas.width,
    tinggi: kanvas.height,
  }
}


/** Seluruh foto diperkecil — cadangan terakhir bila kartu tidak terdeteksi. */
function perkecilSeluruhFoto(
  gambar: HTMLImageElement,
  maksSisi: number,
  mutu: number,
): { dataUrl: string; lebar: number; tinggi: number } {
  const lebarFoto = gambar.naturalWidth || gambar.width
  const tinggiFoto = gambar.naturalHeight || gambar.height
  const skala = Math.min(1, maksSisi / Math.max(1, Math.max(lebarFoto, tinggiFoto)))
  const kanvas = kanvasBaru(lebarFoto * skala, tinggiFoto * skala)
  const ctx = konteks(kanvas)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(gambar, 0, 0, kanvas.width, kanvas.height)
  return {
    dataUrl: kanvas.toDataURL('image/jpeg', mutu),
    lebar: kanvas.width,
    tinggi: kanvas.height,
  }
}

/**
 * Siapkan gambar yang dikirim ke mesin AI (/api/ktp/baca): **hanya potongan
 * baris NIK + baris Nama**, bukan foto KTP utuh (hemat kuota token Gemini).
 *
 * Urutan keputusan:
 *  1. Cari kartu di sekitar `kotakKartu` (bingkai kamera) atau di seluruh foto;
 *     hasil deteksi yang cukup yakin dipakai sebagai kotak kartu.
 *  2. Kalau deteksi tidak yakin tapi bingkai kamera ada → pakai bingkai.
 *  3. Kalau tidak ada dua-duanya → **foto utuh diperkecil** (cadangan, ±1400 px).
 *
 * Kemiringan kartu dikoreksi dulu (toleransi ±25°), jadi KTP yang difoto agak
 * miring tetap menghasilkan potongan berisi baris NIK & Nama secara utuh.
 */
export function siapkanGambarAi(
  gambar: HTMLImageElement,
  opsi: { kotakKartu?: Kotak | null; targetLebar?: number } = {},
): HasilGambarAi {
  const lebarFoto = gambar.naturalWidth || gambar.width
  const tinggiFoto = gambar.naturalHeight || gambar.height
  const targetLebar = opsi.targetLebar ?? LEBAR_GAMBAR_AI
  const bingkai =
    opsi.kotakKartu && opsi.kotakKartu.lebar > 0 && opsi.kotakKartu.tinggi > 0
      ? opsi.kotakKartu
      : null

  // Daerah pencarian: seluruh foto, atau bingkai yang dilebarkan 6% supaya tepi
  // kartu yang sedikit keluar bingkai tetap ikut terdeteksi.
  const daerahCari = bingkai
    ? perluasKotak(bingkai, 0.06, lebarFoto, tinggiFoto)
    : { x: 0, y: 0, lebar: lebarFoto, tinggi: tinggiFoto }

  let kartu: Kotak | null = bingkai
  let sumber: HasilGambarAi['sumber'] = bingkai ? 'bingkai' : 'penuh'
  let sudut = 0

  try {
    const deteksi = deteksiKartuDiGambar(gambar, daerahCari)
    if (deteksi) {
      if (Math.abs(deteksi.sudut) <= BATAS_SUDUT_AI) sudut = deteksi.sudut
      // Deteksi yang yakin lebih tepat daripada bingkai (kartu bisa lebih kecil
      // dari bingkai). Tanpa bingkai, deteksi apa pun dipakai supaya tidak
      // mengirim foto utuh.
      if (deteksi.keyakinan >= 0.7 || !bingkai) {
        kartu = deteksi.kotak
        sumber = 'deteksi'
      }
    }
  } catch {
    // Kanvas tidak tersedia / gambar belum siap: lanjut ke cadangan.
  }

  if (kartu) {
    const potong = potongWilayahMiring(gambar, kartu, WILAYAH_TEKS_AI, sudut, targetLebar)
    if (potong) {
      return {
        ...potong,
        sumber,
        sudut: Number(sudut.toFixed(1)),
        byte: ringkasUkuranDataUrl(potong.dataUrl),
      }
    }
  }

  // CADANGAN: seluruh foto diperkecil (perilaku sebelum auto-crop).
  const penuh = perkecilSeluruhFoto(gambar, 1400, 0.85)
  return {
    ...penuh,
    sumber: 'penuh',
    sudut: 0,
    byte: ringkasUkuranDataUrl(penuh.dataUrl),
  }
}

