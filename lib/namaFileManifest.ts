// lib/namaFileManifest.ts
// Nama berkas PDF manifest (Approval Manifest) yang OTOMATIS, mengikuti pola
// permintaan pemilik:
//
//   minsenexpress14.00-25122026trk-bny
//   └─ kapal ─────┘└jam┘ └tanggal┘ └asal┘└tujuan┘
//
// Aturan:
//   - nama kapal  : huruf kecil, tanpa spasi/tanda baca; awalan "SB", "KM",
//                   "MV", "MT" dibuang supaya tinggal nama kapalnya.
//   - jam         : "14:00" -> "14.00" (titik dua tidak sah di nama berkas Windows).
//   - tanggal     : "2026-12-25" -> "25122026" (ddmmyyyy).
//   - asal/tujuan : singkatan kota dari tabel master_kota (Tarakan -> trk,
//                   Bunyu -> bny). Kalau belum ada di master, pakai 3 huruf
//                   pertama nama kota.

/** Peta singkatan kota: nama kota (huruf kecil) -> singkatan (mis. "Tarakan" -> "TRK"). */
export type PetaSingkatanKota = Record<string, string>

function rapikanKata(teks: string): string {
  return String(teks || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Bentuk peta singkatan dari baris `master_kota` (nama_kota + singkatan).
 * Nama kota kunci huruf kecil; nilai singkatan huruf besar (TRK, BNY, ...).
 */
export function buatPetaSingkatanKota(
  baris: { nama_kota?: string | null; singkatan?: string | null }[] | null | undefined
): PetaSingkatanKota {
  const peta: PetaSingkatanKota = {}
  ;(baris || []).forEach((b) => {
    const nama = rapikanKata(String(b.nama_kota || ''))
    const sing = String(b.singkatan || '').trim().toUpperCase()
    if (nama && sing) peta[nama] = sing
  })
  return peta
}

/** "Tarakan" -> "trk" (huruf kecil). Cadangan: 3 huruf pertama nama tempat. */
export function singkatanTempat(nama: string, peta?: PetaSingkatanKota | null): string {
  const bersih = rapikanKata(nama)
  if (!bersih) return 'xxx'
  if (peta) {
    if (peta[bersih]) return peta[bersih].toLowerCase()
    // Cocok sebagian: "SDF Tengkayu I Tarakan" -> "tarakan".
    const cocok = Object.keys(peta)
      .filter((kota) => bersih.split(' ').includes(kota))
      .sort((a, b) => b.length - a.length)[0]
    if (cocok) return peta[cocok].toLowerCase()
  }
  const huruf = bersih.replace(/[^a-z0-9]/g, '')
  return (huruf.slice(0, 3) || 'xxx').toLowerCase()
}

const AWALAN_KAPAL = ['sb', 'km', 'mv', 'mt', 'kapal', 'kapalcepat', 'speed', 'speedboat', 'boat', 'feri', 'ferry']

/** "SB Minsen Express" -> "minsenexpress". */
export function slugKapal(namaKapal: string): string {
  const kata = rapikanKata(namaKapal).split(' ').filter(Boolean)
  while (kata.length > 1 && AWALAN_KAPAL.includes(kata[0])) kata.shift()
  return kata.join('') || 'kapal'
}

/** "14:00" -> "14.00". */
export function jamNamaFile(jam: string): string {
  const teks = String(jam || '').trim()
  const cocok = /^(\d{1,2})[:.](\d{2})/.exec(teks)
  if (cocok) return `${cocok[1].padStart(2, '0')}.${cocok[2]}`
  return teks.replace(/[^0-9.]/g, '') || '00.00'
}

/** "2026-12-25" -> "25122026". */
export function tanggalNamaFile(tanggal: string): string {
  const cocok = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(tanggal || '').trim())
  if (!cocok) return String(tanggal || '').replace(/[^0-9]/g, '') || '00000000'
  return `${cocok[3]}${cocok[2]}${cocok[1]}`
}

export type DataNamaFileManifest = {
  namaKapal: string
  /** Jam berangkat "HH:MM". */
  jam: string
  /** Tanggal keberangkatan "YYYY-MM-DD". */
  tanggal: string
  /** Rute/pelabuhan asal (nama kota). */
  asal: string
  /** Rute/pelabuhan tujuan (nama kota). */
  tujuan: string
  petaSingkatan?: PetaSingkatanKota | null
}

/**
 * Nama berkas (tanpa ekstensi) untuk PDF manifest, mis.
 * "minsenexpress14.00-25122026trk-bny".
 */
export function namaFileManifest(data: DataNamaFileManifest): string {
  const kapal = slugKapal(data.namaKapal)
  const jam = jamNamaFile(data.jam)
  const tanggal = tanggalNamaFile(data.tanggal)
  const asal = singkatanTempat(data.asal, data.petaSingkatan)
  const tujuan = singkatanTempat(data.tujuan, data.petaSingkatan)
  return `${kapal}${jam}-${tanggal}${asal}-${tujuan}`
}
