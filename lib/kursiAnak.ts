// lib/kursiAnak.ts
// ==================== KURSI OTOMATIS UNTUK ANAK (> 3 th) ====================
//
// Aturan bisnis (permintaan pemilik, Des 2026):
//  - Anak > 3 th membayar PENUH, jadi WAJIB punya kursi sendiri. Tidak ada lagi
//    tiket "tanpa kursi" seperti perilaku lama.
//  - Kursi anak dipilih SISTEM, bukan pembeli: sebelah kiri/kanan kursi orang
//    tuanya (satu sisi, tanpa menyeberang lorong). Kalau kedua kursi sebelah
//    sudah dipesan orang lain, dipakai kursi TERDEKAT yang masih kosong
//    (sebaris dulu, baru baris berikutnya).
//  - Kalau kursi sebelah ternyata direbut pembeli lain tepat saat menyimpan,
//    tiket tetap terbit dengan kursi terdekat + pesan popup supaya petugas
//    menukar kursinya di kapal (lihat `pesanKursiAnakBergeser`).
//
// Fungsi di sini MURNI (tanpa Supabase / DOM) supaya dipakai bersama oleh
// server (/api/publik/pesan) dan form pembeli (/form) sehingga hasil yang
// ditampilkan sama dengan yang disimpan.

export type KursiPeta = {
  id: string
  nomor_kursi: string
  status?: string | null
}

/** Bentuk denah kursi kapal. `kiriCount` = jumlah kursi di sisi kiri lorong. */
const BENTUK_LAYOUT: Record<string, { perBaris: number; kiriCount: number }> = {
  '2-2': { perBaris: 4, kiriCount: 2 },
  '2-3': { perBaris: 5, kiriCount: 2 },
  '3-2': { perBaris: 5, kiriCount: 3 }
}

/**
 * Terjemahkan `kapal.layout_kursi` ('2-2', '2-3', '3-2') menjadi jumlah kursi
 * per baris + jumlah kursi di sisi kiri lorong. Layout tak dikenal memakai
 * 2-2 seperti tampilan denah di halaman /kursi.
 */
export function bentukBaris(layout?: string | null): { perBaris: number; kiriCount: number } {
  return BENTUK_LAYOUT[String(layout || '').trim()] || BENTUK_LAYOUT['2-2']
}

/** Urutkan kursi berdasarkan nomor (1, 2, 3, ...) dan buang nomor kembar. */
export function urutkanKursi<T extends KursiPeta>(kursi: T[]): T[] {
  const perNomor = new Map<string, T>()
  for (const k of kursi) {
    const nomor = String(k.nomor_kursi ?? '').trim()
    if (!nomor) continue
    if (!perNomor.has(nomor)) perNomor.set(nomor, k)
  }
  return Array.from(perNomor.values()).sort((a, b) => {
    const na = Number(String(a.nomor_kursi).replace(/[^\d]/g, ''))
    const nb = Number(String(b.nomor_kursi).replace(/[^\d]/g, ''))
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb
    return String(a.nomor_kursi).localeCompare(String(b.nomor_kursi))
  })
}

/**
 * Jarak "rasa" dari kursi orang tua ke kursi kandidat. Angka kecil = lebih
 * dekat; 0 = benar-benar sebelah kiri/kanan (satu sisi, tanpa lewat lorong).
 */
export function skorKedekatan(
  posisiInduk: number,
  posisiKandidat: number,
  perBaris: number,
  kiriCount: number
): number {
  const barisInduk = Math.floor(posisiInduk / perBaris)
  const barisKandidat = Math.floor(posisiKandidat / perBaris)
  const kolomInduk = posisiInduk % perBaris
  const kolomKandidat = posisiKandidat % perBaris
  const sisiInduk = kolomInduk < kiriCount ? 0 : 1
  const sisiKandidat = kolomKandidat < kiriCount ? 0 : 1
  const selisihKolom = kolomKandidat - kolomInduk

  if (barisInduk === barisKandidat) {
    // Sebelah kiri/kanan pada sisi yang sama.
    if (sisiInduk === sisiKandidat && Math.abs(selisihKolom) === 1) return 0
    // Masih sebaris & sesisi, hanya tidak persis di sebelahnya.
    if (sisiInduk === sisiKandidat) return 10 + Math.abs(selisihKolom)
    // Seberang lorong: dilihat mata masih dekat, tetapi bukan "sebelah".
    return 30 + Math.abs(selisihKolom)
  }

  // Baris lain: baris terdekat lebih dulu, lalu kolom terdekat.
  return 100 + Math.abs(barisKandidat - barisInduk) * 10 + Math.abs(selisihKolom)
}

export type HasilKursiAnak<T extends KursiPeta> = {
  /** Kursi yang diberikan ke anak (null = kapal sudah penuh). */
  kursi: T | null
  /** Kursi yang seharusnya didapat (sebelah orang tua), walau sudah terisi. */
  kursiSebelah: T | null
  /** true = kursi sebelah sudah dipakai orang lain → perlu popup. */
  sebelahTerisi: boolean
  /** Nomor kursi orang tua (untuk pesan popup). */
  nomorInduk: string
}

/**
 * Pilih kursi untuk ANAK berdasarkan kursi orang tuanya.
 *
 * @param semuaKursi   seluruh kursi jadwal (boleh tidak urut / ada kembar)
 * @param kursiIndukId id kursi orang tua (null = tidak diketahui → kursi kosong pertama)
 * @param terpakai     id kursi yang TIDAK boleh dipakai (terisi orang lain +
 *                     kursi dewasa/anak lain di transaksi yang sama)
 * @param layout       `kapal.layout_kursi`
 */
export function pilihKursiAnak<T extends KursiPeta>(args: {
  semuaKursi: T[]
  kursiIndukId?: string | null
  terpakai: Set<string>
  layout?: string | null
}): HasilKursiAnak<T> {
  const { perBaris, kiriCount } = bentukBaris(args.layout)
  const urut = urutkanKursi(args.semuaKursi)
  const posisiInduk = args.kursiIndukId ? urut.findIndex((k) => k.id === args.kursiIndukId) : -1
  const nomorInduk = posisiInduk >= 0 ? String(urut[posisiInduk].nomor_kursi) : ''

  if (urut.length === 0) {
    return { kursi: null, kursiSebelah: null, sebelahTerisi: false, nomorInduk }
  }

  // Kursi orang tua tidak diketahui: pakai kursi kosong pertama supaya anak
  // tetap dapat kursi (data jadwal lama / kursi induk tidak ditemukan).
  if (posisiInduk < 0) {
    const kosong = urut.find((k) => !args.terpakai.has(k.id)) || null
    return { kursi: kosong, kursiSebelah: kosong, sebelahTerisi: false, nomorInduk }
  }

  const kandidat = urut
    .map((kursi, posisi) => ({
      kursi,
      posisi,
      skor: skorKedekatan(posisiInduk, posisi, perBaris, kiriCount)
    }))
    // Kursi orang tua sendiri tidak boleh jadi kandidat (anak duduk di kursi
    // lain). Tanpa saringan ini, kursi induk yang belum masuk `terpakai` akan
    // dipilih ulang untuk anaknya.
    .filter((x) => x.posisi !== posisiInduk)
    .sort((a, b) => a.skor - b.skor || a.posisi - b.posisi)

  const kursiSebelah = kandidat[0]?.kursi || null
  const pilihan = kandidat.find((x) => !args.terpakai.has(x.kursi.id))

  return {
    kursi: pilihan?.kursi || null,
    kursiSebelah,
    sebelahTerisi: Boolean(kursiSebelah && args.terpakai.has(kursiSebelah.id)),
    nomorInduk
  }
}

/**
 * Pesan popup saat kursi sebelah kursi orang tua sudah terisi orang lain.
 * Dipakai di form pembeli (tampilan) dan di jawaban server (`peringatan`).
 */
export function pesanKursiAnakBergeser(args: {
  nama: string
  nomorDiberi: string
  nomorInduk: string
  nomorSebelah?: string
}): string {
  const nama = String(args.nama || '').trim()
  const anak = nama ? `${nama} ` : ''
  const nomorSebelah = String(args.nomorSebelah || '').trim()
  const sumber = nomorSebelah
    ? `Kursi No.${nomorSebelah} (sebelah Kursi No.${args.nomorInduk})`
    : `Kursi sebelah Kursi No.${args.nomorInduk}`

  return (
    `${sumber} untuk anak Anda ${anak}sudah terisi. ` +
    `Sistem memberi Kursi No.${args.nomorDiberi}. ` +
    `Silakan lapor petugas untuk menukar kursi.`
  )
    .replace(/\s+/g, ' ')
    .trim()
}
