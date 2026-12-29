// lib/pdfManifest.ts
// Pembuat berkas PDF manifest penumpang (A4 portrait) untuk ARSIP
// "Approval Manifest". Isinya SAMA dengan cetakan layar
// (components/ManifestPenumpang.tsx -> BlokCetakManifest):
//   - judul + kepala manifest (2 kolom)
//   - tabel NO | NAMA | L/P/A/B | NIK | NO TIKET | NO TELP | SCAN TIKET
//   - baris TOTAL PENUMPANG di halaman terakhir
//   - blok tanda tangan TANPA garis (Dibuat di / Kapten Kapal /
//     Diperiksa - Diketahui Oleh + gambar tanda tangan petugas)
//   - nomor halaman di tengah bawah
//
// Ditulis vektor (jsPDF) supaya teks tajam di semua ukuran layar/HP dan tidak
// bergantung pada html2canvas.

import { jsPDF } from 'jspdf'
import { formatNomorHalaman } from '@/lib/laporanCetak'
import { formatWaktuTtd, rapikanAlasanRevisi } from '@/lib/waktuTtd'
import {
  formatDaftarAbk,
  jamScanManifest,
  labelKelamin,
  nikCetakManifest,
  nomorTeleponManifest,
  nomorTiketManifest,
  type BarisManifest,
  type KepalaManifest,
} from '@/components/ManifestPenumpang'

const LEBAR = 210
const TINGGI = 297
const MARGIN = 15
const KONTEN = LEBAR - MARGIN * 2 // 180 mm
/** Batas bawah tabel; di bawahnya ada blok tanda tangan + nomor halaman. */
const BATAS_TABEL = 238

export type TandaTanganManifest = {
  gambar: string
  nama?: string | null
  jabatan?: string | null
  /**
   * Waktu petugas menandatangani (ISO / Date). WAJIB diisi supaya tanggal & jam
   * tanda tangan ikut tercetak di manifest (bisa dibandingkan dengan jam
   * keberangkatan). Lihat lib/waktuTtd.ts.
   */
  waktu?: string | Date | null
}

/** Kotak "REVISI KE-N" di atas tanda tangan (alasan revisi + waktu TT ulang). */
export type RevisiManifest = {
  ke: number
  alasan?: string | null
}

export type DataPdfManifest = {
  kepala: KepalaManifest
  /** Semua baris manifest SUDAH terurut (pakai urutkanManifest di pemanggil). */
  baris: BarisManifest[]
  total: number
  totalDewasa: number
  totalDewasaP: number
  totalDewasaL: number
  totalAnak?: number
  totalBalita: number
  tampilkanNik?: boolean
  ttd?: TandaTanganManifest | null
  /** Diisi kalau manifest ini dicetak ulang (revisi). */
  revisi?: RevisiManifest | null
}

type JenisKolom = 'no' | 'nama' | 'jk' | 'nik' | 'tiket' | 'telp' | 'scan'
type Kolom = { judul: string; lebar: number; jenis: JenisKolom }

type InfoTtd = {
  gambar: string
  ukuran: { w: number; h: number } | null
  nama: string | null
  jabatan: string | null
  /** '29 Des 2026 14:05 WITA' — tanggal & jam tanda tangan. */
  waktu: string
} | null

function definisiKolom(denganNik: boolean): Kolom[] {
  // Total lebar WAJIB 180 mm (= KONTEN).
  if (denganNik) {
    return [
      { judul: 'NO', lebar: 9, jenis: 'no' },
      { judul: 'NAMA', lebar: 42, jenis: 'nama' },
      { judul: 'L/P/A/B', lebar: 12, jenis: 'jk' },
      { judul: 'NIK', lebar: 26, jenis: 'nik' },
      { judul: 'NO TIKET', lebar: 46, jenis: 'tiket' },
      { judul: 'NO TELP', lebar: 25, jenis: 'telp' },
      { judul: 'SCAN TIKET', lebar: 20, jenis: 'scan' },
    ]
  }
  return [
    { judul: 'NO', lebar: 9, jenis: 'no' },
    { judul: 'NAMA', lebar: 52, jenis: 'nama' },
    { judul: 'L/P/A/B', lebar: 16, jenis: 'jk' },
    { judul: 'NO TIKET', lebar: 56, jenis: 'tiket' },
    { judul: 'NO TELP', lebar: 25, jenis: 'telp' },
    { judul: 'SCAN TIKET', lebar: 22, jenis: 'scan' },
  ]
}

function ukuranGambar(dataUrl: string): Promise<{ w: number; h: number }> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.reject(new Error('Gambar tanda tangan hanya bisa dimuat di browser.'))
  }
  return new Promise((selesai, gagal) => {
    const img = new Image()
    img.onload = () => selesai({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height })
    img.onerror = () => gagal(new Error('Tanda tangan gagal dimuat.'))
    img.src = dataUrl
  })
}

async function siapkanTtd(ttd?: TandaTanganManifest | null): Promise<InfoTtd> {
  const gambar = String(ttd?.gambar || '').trim()
  if (!gambar) return null
  let ukuran: { w: number; h: number } | null = null
  try {
    ukuran = await ukuranGambar(gambar)
  } catch {
    ukuran = null
  }
  return {
    gambar,
    ukuran,
    nama: ttd?.nama || null,
    jabatan: ttd?.jabatan || null,
    waktu: formatWaktuTtd(ttd?.waktu instanceof Date ? ttd.waktu.toISOString() : ttd?.waktu || '')
  }
}

function gambarJudul(doc: jsPDF, kepala: KepalaManifest, lanjutan = false) {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(17, 24, 39)
  doc.text(`LAPORAN MANIFEST PENUMPANG JAM ${kepala.jam || '-'}`, LEBAR / 2, lanjutan ? 16 : 22, {
    align: 'center',
  })
  if (lanjutan) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text('(lanjutan)', LEBAR / 2, 21, { align: 'center' })
  }
}

function tulisData(
  doc: jsPDF,
  x: number,
  y: number,
  label: string,
  nilai: string,
  lebarLabel: number,
  lebarNilai: number
): number {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(17, 24, 39)
  doc.text(label, x, y)
  doc.text(':', x + lebarLabel, y)
  const potong = doc.splitTextToSize(String(nilai || '-'), lebarNilai) as string[]
  doc.text(potong, x + lebarLabel + 2, y)
  return y + Math.max(1, potong.length) * 4
}

/** Kepala manifest 2 kolom; mengembalikan posisi y setelah blok kepala. */
function gambarKepala(doc: jsPDF, data: DataPdfManifest): number {
  const kepala = data.kepala
  const lebarLabel = 28
  const lebarNilai = 58
  const kolomKanan = MARGIN + 90

  const kiri: [string, string][] = [
    ['Tanggal', kepala.tanggal || '-'],
    ['Operator', kepala.operator || '-'],
    ['Nama Kapten', kepala.nama_kapten || '-'],
    ['ABK', formatDaftarAbk(kepala.nama_abk)],
  ]
  const kanan: [string, string][] = [
    ['Pelabuhan Asal', kepala.pelabuhan_asal || '-'],
    ['Pelabuhan Tujuan', kepala.pelabuhan_tujuan || '-'],
    ['Nama Kapal', kepala.nama_kapal || '-'],
    ['Nomor Voy', kepala.nomor_voy || '-'],
  ]

  let yKiri = 30
  let yKanan = 30
  kiri.forEach(([label, nilai]) => {
    yKiri = tulisData(doc, MARGIN, yKiri, label, nilai, lebarLabel, lebarNilai)
  })
  kanan.forEach(([label, nilai]) => {
    yKanan = tulisData(doc, kolomKanan, yKanan, label, nilai, lebarLabel, lebarNilai)
  })

  let y = Math.max(yKiri, yKanan)
  const belumDiisi = Math.max(data.totalDewasa - data.totalDewasaP - data.totalDewasaL, 0)
  const anak = data.totalAnak ?? 0

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.text('Total Penumpang', MARGIN, y)
  doc.text(':', MARGIN + lebarLabel, y)
  doc.text(`${data.total} Orang`, MARGIN + lebarLabel + 2, y)
  y += 4

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  const rincian =
    `Dewasa (P) = ${data.totalDewasaP} / Dewasa (L) = ${data.totalDewasaL} / Anak = ${anak} / Bayi = ${data.totalBalita}` +
    (belumDiisi > 0 ? ` / Belum diisi = ${belumDiisi}` : '')
  const potong = doc.splitTextToSize(rincian, KONTEN) as string[]
  doc.text(potong, MARGIN, y)
  y += Math.max(1, potong.length) * 3.6
  return y
}

/**
 * PENTING: di jsPDF, `setTextColor` menulis operator warna FILL (`rg`) juga —
 * jadi warna isi kotak harus dipasang TEPAT SEBELUM tiap `rect`, bukan sekali
 * di awal fungsi (kalau tidak, latar kotak ikut berubah jadi warna teks).
 */
function kotak(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  isi: [number, number, number] | null
) {
  doc.setDrawColor(156, 163, 175)
  doc.setLineWidth(0.2)
  if (isi) {
    doc.setFillColor(isi[0], isi[1], isi[2])
    doc.rect(x, y, w, h, 'FD')
  } else {
    doc.rect(x, y, w, h)
  }
}

function gambarKepalaTabel(doc: jsPDF, kolom: Kolom[], y: number) {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.2)
  doc.setTextColor(17, 24, 39)
  let x = MARGIN
  kolom.forEach((k) => {
    kotak(doc, x, y, k.lebar, 7, [229, 231, 235])
    doc.text(k.judul, x + k.lebar / 2, y + 4.4, { align: 'center' })
    x += k.lebar
  })
}

function ukurBaris(doc: jsPDF, p: BarisManifest, kolom: Kolom[]): { lines: string[]; h: number } {
  const kolNama = kolom.find((k) => k.jenis === 'nama') as Kolom
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  const potong = doc.splitTextToSize(String(p.nama || '-'), kolNama.lebar - 2) as string[]
  const lines = (potong.length ? potong : ['-']).slice(0, 3)
  return { lines, h: Math.max(5.4, lines.length * 3.1 + 2.6) }
}

function nilaiSel(p: BarisManifest, jenis: JenisKolom, no: number): string {
  switch (jenis) {
    case 'no':
      return String(no)
    case 'jk':
      return labelKelamin(p)
    case 'nik':
      return nikCetakManifest(p)
    case 'tiket':
      return nomorTiketManifest(p)
    case 'telp':
      return nomorTeleponManifest(p)
    case 'scan':
      return jamScanManifest(p)
    default:
      return ''
  }
}

function gambarBarisData(
  doc: jsPDF,
  kolom: Kolom[],
  p: BarisManifest,
  y: number,
  ukuran: { lines: string[]; h: number },
  no: number
) {
  doc.setTextColor(17, 24, 39)
  let x = MARGIN
  kolom.forEach((k) => {
    kotak(doc, x, y, k.lebar, ukuran.h, null)
    if (k.jenis === 'nama') {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(7.5)
      const mulaiY = y + (ukuran.h - ukuran.lines.length * 3.1) / 2 + 2.5
      ukuran.lines.forEach((teksBaris, i) => {
        doc.text(teksBaris, x + 1, mulaiY + i * 3.1)
      })
    } else {
      const tebal = k.jenis === 'no' || k.jenis === 'jk'
      doc.setFont('helvetica', tebal ? 'bold' : 'normal')
      doc.setFontSize(tebal ? 7 : 6.4)
      doc.text(nilaiSel(p, k.jenis, no), x + k.lebar / 2, y + ukuran.h / 2 + 1.05, { align: 'center' })
    }
    x += k.lebar
  })
}

function gambarBarisKosong(doc: jsPDF, y: number) {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(17, 24, 39)
  kotak(doc, MARGIN, y, KONTEN, 6, null)
  doc.text('Belum ada penumpang pada jam ini.', LEBAR / 2, y + 4, { align: 'center' })
}

function gambarBarisTotal(doc: jsPDF, kolom: Kolom[], y: number, data: DataPdfManifest) {
  const h = 6
  const [k0, k1, k2] = kolom
  const lebarAwal = k0.lebar + k1.lebar
  const lebarSisa = KONTEN - lebarAwal - k2.lebar
  const anak = data.totalAnak ?? 0

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(17, 24, 39)

  const isi: [number, number, number] = [209, 213, 219]
  let x = MARGIN
  kotak(doc, x, y, lebarAwal, h, isi)
  doc.text('TOTAL PENUMPANG', x + lebarAwal / 2, y + 4, { align: 'center' })
  x += lebarAwal

  kotak(doc, x, y, k2.lebar, h, isi)
  doc.text(String(data.total), x + k2.lebar / 2, y + 4, { align: 'center' })
  x += k2.lebar

  kotak(doc, x, y, lebarSisa, h, isi)
  doc.text(`Dewasa ${data.totalDewasa} + Anak ${anak} + Bayi ${data.totalBalita}`, x + lebarSisa / 2, y + 4, {
    align: 'center',
  })
}

/**
 * Kotak "REVISI KE-N — Alasan revisi: ..." di ATAS tanda tangan (permintaan
 * pemilik 29 Des 2026). Ditaruh di pita kosong antara batas tabel (238 mm) dan
 * blok tanda tangan (250 mm), jadi tidak menimpa baris penumpang.
 */
function gambarKotakRevisi(doc: jsPDF, revisi: RevisiManifest | null | undefined) {
  const ke = Number(revisi?.ke || 0)
  const alasan = rapikanAlasanRevisi(revisi?.alasan)
  if (ke <= 0 && !alasan) return

  const y = 238.5
  const h = 10
  doc.setDrawColor(217, 119, 6)
  doc.setLineWidth(0.2)
  doc.setFillColor(255, 251, 235)
  doc.rect(MARGIN, y, KONTEN, h, 'FD')

  doc.setTextColor(120, 53, 15)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  const judul = ke > 0 ? `REVISI KE-${ke} — ALASAN REVISI` : 'ALASAN REVISI'
  doc.text(judul, MARGIN + 2, y + 3.6)

  if (alasan) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    const potong = doc.splitTextToSize(alasan, KONTEN - 4) as string[]
    const duaBaris = (potong.length ? potong : [alasan]).slice(0, 2)
    duaBaris.forEach((baris, i) => {
      doc.text(i === 1 && potong.length > 2 ? `${baris}…` : baris, MARGIN + 2, y + 7 + i * 3)
    })
  }
}

/** Blok tanda tangan di dasar halaman terakhir (TANPA garis, sesuai cetak). */
function gambarBlokTtd(doc: jsPDF, data: DataPdfManifest, ttd: InfoTtd) {
  const kepala = data.kepala
  const daerah = String(kepala.daerah || '').trim() || kepala.pelabuhan_asal || '-'
  const namaKapten = String(kepala.nama_kapten || '').trim()
  const kaptenTampil = namaKapten && namaKapten !== '-' ? namaKapten : '................................'
  const namaTtd = String(ttd?.nama || '').trim()
  const jabatanTtd = String(ttd?.jabatan || '').trim() || 'Petugas Syahbandar / KSOP'
  const waktuTtd = String(ttd?.waktu || '').trim()

  const xKiri = MARGIN
  const xKanan = MARGIN + 90
  const y1 = 250
  const y2 = 254.5

  // Kotak alasan revisi selalu di ATAS tanda tangan.
  gambarKotakRevisi(doc, data.revisi)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(17, 24, 39)
  doc.text(`Dibuat di   : ${daerah}`, xKiri, y1)
  doc.text('Diperiksa / Diketahui Oleh :', xKanan, y1)
  doc.text(`Kapten Kapal : ${kaptenTampil}`, xKiri, y2)

  let yLanjut = y2 + 4.5
  if (ttd?.gambar && ttd.ukuran) {
    const tinggiMaks = 17
    const lebarMaks = 70
    let tinggi = tinggiMaks
    let lebar = tinggi * (ttd.ukuran.w / ttd.ukuran.h)
    if (lebar > lebarMaks) {
      lebar = lebarMaks
      tinggi = lebar * (ttd.ukuran.h / ttd.ukuran.w)
    }
    const yGambar = y2 + 2
    try {
      doc.addImage(ttd.gambar, 'PNG', xKanan, yGambar, lebar, tinggi)
    } catch {
      // Gambar gagal dimuat: teks nama + jabatan tetap dicetak.
    }
    yLanjut = yGambar + tinggi + 3.5
  }

  if (namaTtd) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.text(namaTtd, xKanan, yLanjut)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.text(jabatanTtd, xKanan, yLanjut + 3.5)
    // Tanggal & jam tanda tangan WAJIB tercetak (permintaan pemilik 29 Des 2026).
    if (waktuTtd) doc.text(`Ditandatangani: ${waktuTtd}`, xKanan, yLanjut + 6.8)
  } else {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.text(jabatanTtd, xKanan, yLanjut + 1)
    if (waktuTtd) {
      doc.setFontSize(7.5)
      doc.text(`Ditandatangani: ${waktuTtd}`, xKanan, yLanjut + 4.5)
    }
  }
}

/**
 * Bangun PDF manifest sebagai Blob (A4, multi-halaman, 1 berkas utuh).
 * Tidak mengunduh apa pun — pemanggil yang menyimpan/mengunggah.
 */
export async function buatBlobPdfManifest(data: DataPdfManifest): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  const infoTtd = await siapkanTtd(data.ttd)
  const baris = data.baris || []
  const kolom = definisiKolom(Boolean(data.tampilkanNik))

  gambarJudul(doc, data.kepala)
  const yKepala = gambarKepala(doc, data)
  const yTabel = yKepala + 2
  gambarKepalaTabel(doc, kolom, yTabel)
  let yBaris = yTabel + 7

  if (baris.length === 0) {
    gambarBarisKosong(doc, yBaris)
    yBaris += 6
  }

  for (let i = 0; i < baris.length; i += 1) {
    const p = baris[i]
    const ukuran = ukurBaris(doc, p, kolom)
    if (yBaris + ukuran.h > BATAS_TABEL) {
      doc.addPage()
      gambarJudul(doc, data.kepala, true)
      gambarKepalaTabel(doc, kolom, 27)
      yBaris = 34
    }
    gambarBarisData(doc, kolom, p, yBaris, ukuran, i + 1)
    yBaris += ukuran.h
  }

  if (baris.length > 0) {
    if (yBaris + 6 > BATAS_TABEL) {
      doc.addPage()
      gambarJudul(doc, data.kepala, true)
      gambarKepalaTabel(doc, kolom, 27)
      yBaris = 34
    }
    gambarBarisTotal(doc, kolom, yBaris, data)
  }

  gambarBlokTtd(doc, data, infoTtd)

  const jumlahHalaman = doc.getNumberOfPages()
  for (let hal = 1; hal <= jumlahHalaman; hal += 1) {
    doc.setPage(hal)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(17, 24, 39)
    doc.text(formatNomorHalaman(hal), LEBAR / 2, TINGGI - 8, { align: 'center' })
  }

  return doc.output('blob')
}
