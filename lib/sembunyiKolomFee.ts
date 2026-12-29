// lib/sembunyiKolomFee.ts
//
// Menyembunyikan kolom tabel FEE lewat kelas di <body> (lihat lib/saklarPlatform.ts):
//
//   1. saklar `fee_platform_tampil` mati  -> `.tanpa-fee-platform`
//      kolom "FEE PLTFRM / Fee Platform" + "Fee Online" disembunyikan
//      (fee online = fee platform untuk penjualan web, ikut aturan lama).
//   2. saklar `online_aktif` mati         -> `.tanpa-fee-online`
//      HANYA kolom "FEE ONLINE / Fee Online" yang disembunyikan; FEE PLTFRM
//      dan FEE AGEN tetap tampil (permintaan pemilik, 29 Des 2026).
//
// Cara kerjanya: setiap tabel dibaca sebagai GRID (colspan/rowspan dihitung),
// lalu setiap kolom yang kepala tabelnya berlabel fee ditandai dengan kelas
// kolom masing-masing mode. Tampil/tidaknya diatur CSS di app/globals.css:
//
//   .tanpa-fee-platform .kolom-pltfrm,
//   .tanpa-fee-platform .kolom-pltfrm-otomatis { display: none !important; }
//   .tanpa-fee-online .kolom-online-otomatis   { display: none !important; }
//
// Jadi kelas boleh menempel terus di sel (aman, tidak merusak React) dan
// ketika saklar dinyalakan lagi cukup kelas `tanpa-...` di <body> yang
// dilepas — kolom langsung tampil kembali tanpa render ulang.
//
// Tabel BERKEPALA GANDA (grup "FEE" dengan colSpan) TIDAK ditangani di sini
// karena menyembunyikan kolom lewat CSS akan menggeser colSpan grup; halaman
// seperti app/laporan, app/laporan-gabungan, laporan-semua dan komponen
// components/fee/* mengatur sendiri kolomnya lewat React.
//
// PENTING: yang disembunyikan hanya kolom fee MILIK PLATFORM. Fee Agen (fee
// penjual) tidak pernah ikut tersembunyi karena itu bagian dari penawaran
// penjualan offline.

export const KELAS_TANPA_FEE = 'tanpa-fee-platform'
export const KELAS_KOLOM = 'kolom-pltfrm-otomatis'
export const KELAS_TANPA_ONLINE = 'tanpa-fee-online'
export const KELAS_KOLOM_ONLINE = 'kolom-online-otomatis'

/**
 * Label kepala kolom yang dianggap "fee platform".
 *   FEE PLTFRM / FEE PLATFORM / Fee Platform (Rp) / PLTFRM
 *   FEE ONLINE / Fee Online (Rp)   <- fee platform untuk penjualan web
 * TIDAK termasuk: FEE AGEN, TOTAL FEE, POTONGAN FEE, FEE DEFAULT.
 */
const POLA_FEE_PLATFORM: RegExp[] = [
  /^(fee\s*)?(pltfrm|platform)\b/i,
  /^fee\s*online\b/i,
]

/**
 * Label kepala kolom yang dianggap "fee online" saja.
 * Sengaja TIDAK memuat /^online$/i: di laporan kanal, "ONLINE" bisa berarti
 * kolom PENJUALAN online (bukan fee), jadi hanya label yang menyebut "fee"
 * yang ditandai otomatis. Kolom berlabel "ONLINE" pada tabel berkepala ganda
 * diatur halaman masing-masing.
 */
const POLA_FEE_ONLINE: RegExp[] = [/^fee\s*online\b/i]

function rapikanTeks(teks: string | null | undefined): string {
  return String(teks ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Apakah teks kepala kolom berisi fee platform (termasuk fee online)? */
export function labelFeePlatform(teks: string | null | undefined): boolean {
  const bersih = rapikanTeks(teks)
  if (!bersih) return false
  return POLA_FEE_PLATFORM.some((pola) => pola.test(bersih))
}

/** Apakah teks kepala kolom berisi fee online (fee platform kanal web)? */
export function labelFeeOnline(teks: string | null | undefined): boolean {
  const bersih = rapikanTeks(teks)
  if (!bersih) return false
  return POLA_FEE_ONLINE.some((pola) => pola.test(bersih))
}

type SelGrid = {
  sel: HTMLTableCellElement
  kolom: number
  rentang: number
}

/** Susun grid tabel: posisi kolom tiap sel (colspan & rowspan dihitung). */
function susunGrid(tabel: HTMLTableElement): SelGrid[] {
  const terpakai: boolean[][] = []
  const hasil: SelGrid[] = []
  const baris = Array.from(tabel.rows)

  baris.forEach((tr, r) => {
    if (!terpakai[r]) terpakai[r] = []
    let kolom = 0
    for (const sel of Array.from(tr.cells)) {
      while (terpakai[r][kolom]) kolom++
      const rentang = Math.max(1, sel.colSpan)
      const tinggi = Math.max(1, sel.rowSpan)
      for (let dr = 0; dr < tinggi; dr++) {
        const rr = r + dr
        if (!terpakai[rr]) terpakai[rr] = []
        for (let dc = 0; dc < rentang; dc++) terpakai[rr][kolom + dc] = true
      }
      hasil.push({ sel, kolom, rentang })
      kolom += rentang
    }
  })

  return hasil
}

function teksSel(sel: HTMLTableCellElement): string {
  return rapikanTeks(sel.textContent)
}

/** Tandai semua sel pada kolom yang kepala tabelnya cocok dengan `pola`. */
function tandaiKolom(
  akar: ParentNode | null,
  pola: (teks: string | null | undefined) => boolean,
  kelas: string
): number {
  if (typeof document === 'undefined') return 0
  const induk = akar || document.body
  if (!induk) return 0

  const daftarTabel = Array.from(induk.querySelectorAll('table'))
  let jumlah = 0

  for (const tabel of daftarTabel) {
    const sel = susunGrid(tabel as HTMLTableElement)
    const kolomSembunyi = new Set<number>()

    for (const s of sel) {
      if (String(s.sel.tagName).toUpperCase() !== 'TH') continue
      if (!pola(teksSel(s.sel))) continue
      for (let i = 0; i < s.rentang; i++) kolomSembunyi.add(s.kolom + i)
    }

    if (kolomSembunyi.size === 0) continue

    for (const s of sel) {
      let kena = false
      for (let i = 0; i < s.rentang; i++) {
        if (kolomSembunyi.has(s.kolom + i)) {
          kena = true
          break
        }
      }
      if (!kena || s.sel.classList.contains(kelas)) continue
      s.sel.classList.add(kelas)
      jumlah++
    }
  }

  return jumlah
}

/**
 * Tandai semua sel pada kolom fee platform. Mengembalikan jumlah sel yang
 * baru ditandai (0 = tidak ada tabel berlabel fee platform di halaman).
 */
export function tandaiKolomFeePlatform(akar: ParentNode | null = null): number {
  return tandaiKolom(akar, labelFeePlatform, KELAS_KOLOM)
}

/**
 * Tandai semua sel pada kolom FEE ONLINE saja (dipakai saat saklar
 * "Koneksi Penjualan Online" mati). Mengembalikan jumlah sel yang ditandai.
 */
export function tandaiKolomFeeOnline(akar: ParentNode | null = null): number {
  return tandaiKolom(akar, labelFeeOnline, KELAS_KOLOM_ONLINE)
}

/** Lepas semua tanda kolom fee platform (dipakai saat saklar dinyalakan lagi). */
export function bersihkanTandaKolom(akar: ParentNode | null = null): void {
  if (typeof document === 'undefined') return
  const induk = akar || document.body
  if (!induk) return
  induk.querySelectorAll(`.${KELAS_KOLOM}`).forEach((el) => el.classList.remove(KELAS_KOLOM))
}

/** Lepas semua tanda kolom fee online. */
export function bersihkanTandaKolomOnline(akar: ParentNode | null = null): void {
  if (typeof document === 'undefined') return
  const induk = akar || document.body
  if (!induk) return
  induk
    .querySelectorAll(`.${KELAS_KOLOM_ONLINE}`)
    .forEach((el) => el.classList.remove(KELAS_KOLOM_ONLINE))
}
