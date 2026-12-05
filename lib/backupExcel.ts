// lib/backupExcel.ts
//
// Bagian "murni" pembuat file backup Excel: menyusun lembar, memberi format
// ribuan, dan membuat ringkasan (rekap) harian/bulanan. Dipisah dari halaman
// supaya bisa diuji tanpa browser.

import * as XLSX from 'xlsx'

/** Kolom yang berisi uang → diberi format ribuan (1.250.000) di Excel. */
export const POLA_UANG = /harga|fee|jumlah|pendapatan|bersih|total/i

/** Huruf kolom Excel dari indeks (0 → A, 25 → Z, 26 → AA). */
export function kolomKeHuruf(indeks: number): string {
  let hasil = ''
  let n = indeks
  while (n >= 0) {
    hasil = String.fromCharCode((n % 26) + 65) + hasil
    n = Math.floor(n / 26) - 1
  }
  return hasil
}

/** Baca angka dari sel: 150000, "150000", "Rp 150.000", atau "1.250.000". */
export function keAngka(nilai: unknown): number {
  if (typeof nilai === 'number') return Number.isFinite(nilai) ? nilai : 0
  let teks = String(nilai ?? '')
    .trim()
    .replace(/rp/gi, '')
    .replace(/\s/g, '')
  if (!teks) return 0
  // Pemisah ribuan gaya Indonesia: 1.250.000 → 1250000
  if (/^-?\d{1,3}(\.\d{3})+$/.test(teks)) teks = teks.replace(/\./g, '')
  // Koma desimal gaya Indonesia: 1500,5 → 1500.5
  teks = teks.replace(/,/g, '.')
  const n = parseFloat(teks.replace(/[^0-9.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

/**
 * Lembar Excel siap baca:
 * filter otomatis di baris judul, lebar kolom menyesuaikan isi, dan kolom uang
 * diformat ribuan (bukan angka mentah 1250000).
 */
export function buatLembar(baris: Record<string, unknown>[]): XLSX.WorkSheet {
  const lembar = XLSX.utils.json_to_sheet(baris)
  const kunci = baris.length > 0 ? Object.keys(baris[0]) : []
  lembar['!cols'] = kunci.map((k) => {
    const terpanjang = baris
      .slice(0, 100)
      .reduce((maks, b) => Math.max(maks, String(b[k] ?? '').length), k.length)
    return { wch: Math.min(45, Math.max(12, terpanjang + 2)) }
  })

  // Filter di baris judul: pemilik bisa saring per tanggal/kapal/petugas.
  if (baris.length > 0 && kunci.length > 0) {
    lembar['!autofilter'] = { ref: `A1:${kolomKeHuruf(kunci.length - 1)}${baris.length + 1}` }
  }

  // Format ribuan untuk kolom uang.
  kunci.forEach((k, c) => {
    if (!POLA_UANG.test(k)) return
    for (let r = 0; r < baris.length; r++) {
      const sel = lembar[XLSX.utils.encode_cell({ r: r + 1, c })]
      if (sel && sel.t === 'n') sel.z = '#,##0'
    }
  })

  return lembar
}

/**
 * Ringkasan penjualan per tanggal (atau per bulan) dari lembar Penjualan.
 *
 * Ini yang membuat file backup enak dibaca pemilik: tanpa sheet rekap, orang
 * harus bikin pivot sendiri untuk tahu "tanggal 3 Desember dapat berapa".
 * Tiket balita tidak dihitung sebagai pendapatan (memang gratis).
 */
export function buatRekap(
  penjualan: Record<string, unknown>[],
  per: 'hari' | 'bulan'
): Record<string, unknown>[] {
  type Rekap = {
    tiket: number
    penumpang: number
    anak: number
    balita: number
    lunas: number
    pendapatan: number
    feeAgen: number
    feePlatform: number
  }
  const peta = new Map<string, Rekap>()

  penjualan.forEach((p) => {
    const tanggal = String(p.Tanggal ?? '').trim()
    if (!tanggal) return
    const kunci = per === 'hari' ? tanggal : tanggal.slice(0, 7)
    if (!peta.has(kunci)) {
      peta.set(kunci, {
        tiket: 0,
        penumpang: 0,
        anak: 0,
        balita: 0,
        lunas: 0,
        pendapatan: 0,
        feeAgen: 0,
        feePlatform: 0
      })
    }
    const r = peta.get(kunci)!
    const balita = String(p.Balita ?? '').toLowerCase() === 'ya'
    // ANAK (> 3 th) tetap BAYAR penuh, jadi masuk juga ke Penumpang &
    // Pendapatan; kolom Anak hanya memecah komposisinya.
    const anak = !balita && String(p.Anak ?? '').toLowerCase() === 'ya'
    r.tiket += 1
    if (anak) r.anak += 1
    if (balita) {
      r.balita += 1
    } else {
      r.penumpang += 1
      r.pendapatan += keAngka(p['Harga Tiket'])
    }
    if (String(p.Status ?? '') === 'paid') r.lunas += 1
    r.feeAgen += keAngka(p['Fee Agen'])
    r.feePlatform += keAngka(p['Fee Platform'])
  })

  const labelKunci = (kunci: string): string => {
    const d = per === 'bulan' ? new Date(`${kunci}-01T00:00:00`) : new Date(`${kunci}T00:00:00`)
    if (Number.isNaN(d.getTime())) return kunci
    return per === 'bulan'
      ? d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
      : d.toLocaleDateString('id-ID')
  }

  const hasil: Record<string, unknown>[] = [...peta.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kunci, r]) => ({
      [per === 'hari' ? 'Tanggal' : 'Bulan']: labelKunci(kunci),
      'Jumlah Tiket': r.tiket,
      Penumpang: r.penumpang,
      Anak: r.anak,
      Balita: r.balita,
      'Tiket Lunas': r.lunas,
      Pendapatan: r.pendapatan,
      'Fee Agen': r.feeAgen,
      'Fee Platform': r.feePlatform,
      'Pendapatan Bersih': r.pendapatan - r.feeAgen - r.feePlatform
    }))

  if (hasil.length > 0) {
    const jumlah = (kolom: string) => hasil.reduce((s, b) => s + keAngka(b[kolom]), 0)
    const satuan = per === 'hari' ? 'hari' : 'bulan'
    hasil.push({
      [per === 'hari' ? 'Tanggal' : 'Bulan']: `TOTAL (${hasil.length} ${satuan})`,
      'Jumlah Tiket': jumlah('Jumlah Tiket'),
      Penumpang: jumlah('Penumpang'),
      Anak: jumlah('Anak'),
      Balita: jumlah('Balita'),
      'Tiket Lunas': jumlah('Tiket Lunas'),
      Pendapatan: jumlah('Pendapatan'),
      'Fee Agen': jumlah('Fee Agen'),
      'Fee Platform': jumlah('Fee Platform'),
      'Pendapatan Bersih': jumlah('Pendapatan Bersih')
    })
  }

  return hasil
}

/** Susun workbook (SheetJS) dari lembar Info + seluruh lembar data. */
export function susunWorkbook(
  info: Record<string, unknown>[],
  baris: Record<string, Record<string, unknown>[]>
): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, buatLembar(info), 'Info Backup')
  Object.entries(baris).forEach(([nama, isi]) => {
    XLSX.utils.book_append_sheet(workbook, buatLembar(isi), nama)
  })
  return workbook
}

/** Workbook → berkas .xlsx di memori (bisa ditulis ke folder atau diunduh). */
export function workbookKeBerkas(workbook: XLSX.WorkBook): Blob {
  const isi = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  return new Blob([isi], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  })
}
