// lib/sembunyiKolomFee.ts
//
// Menyembunyikan kolom tabel "FEE PLTFRM / Fee Platform / Fee Online" di
// SEMUA laporan sekaligus saat saklar `fee_platform_tampil` dimatikan
// (lihat lib/saklarPlatform.ts).
//
// Cara kerjanya: setiap tabel dibaca sebagai GRID (colspan/rowspan dihitung),
// lalu setiap kolom yang kepala tabelnya berlabel fee platform ditandai
// dengan kelas KELAS_KOLOM. Tampil/tidaknya diatur CSS di app/globals.css:
//
//   .tanpa-fee-platform .kolom-pltfrm,
//   .tanpa-fee-platform .kolom-pltfrm-otomatis { display: none !important; }
//
// Jadi kelas boleh menempel terus di sel (aman, tidak merusak React) dan
// ketika saklar dinyalakan lagi cukup kelas `tanpa-fee-platform` di <body>
// yang dilepas — kolom langsung tampil kembali tanpa render ulang.
//
// PENTING: yang disembunyikan hanya kolom fee MILIK PLATFORM. Fee Agen (fee
// penjual) tetap tampil karena itu bagian dari penawaran penjualan offline.

export const KELAS_TANPA_FEE = 'tanpa-fee-platform'
export const KELAS_KOLOM = 'kolom-pltfrm-otomatis'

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

/** Apakah teks kepala kolom berisi fee platform? */
export function labelFeePlatform(teks: string | null | undefined): boolean {
  const bersih = String(teks ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!bersih) return false
  return POLA_FEE_PLATFORM.some((pola) => pola.test(bersih))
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
  return (sel.textContent || '').replace(/\s+/g, ' ').trim()
}

/**
 * Tandai semua sel pada kolom fee platform. Mengembalikan jumlah sel yang
 * baru ditandai (0 = tidak ada tabel berlabel fee platform di halaman).
 */
export function tandaiKolomFeePlatform(akar: ParentNode | null = null): number {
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
      if (!labelFeePlatform(teksSel(s.sel))) continue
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
      if (!kena || s.sel.classList.contains(KELAS_KOLOM)) continue
      s.sel.classList.add(KELAS_KOLOM)
      jumlah++
    }
  }

  return jumlah
}

/** Lepas semua tanda kolom (dipakai saat saklar dinyalakan kembali). */
export function bersihkanTandaKolom(akar: ParentNode | null = null): void {
  if (typeof document === 'undefined') return
  const induk = akar || document.body
  if (!induk) return
  induk.querySelectorAll(`.${KELAS_KOLOM}`).forEach((el) => el.classList.remove(KELAS_KOLOM))
}
