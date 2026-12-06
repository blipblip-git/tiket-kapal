// lib/cetakUlang.ts
// ==================== GABUNGKAN TIKET SATU KELUARGA ====================
//
// Halaman cetak ulang (`/cetak-ulang` untuk petugas & agen, dan versi
// Superadmin) dulu hanya mencari baris dengan `induk_id` kosong. Baris
// TIKET ANAK (> 3 th, kode ANK-) menyimpan `induk_id` ke tiket orang tuanya,
// jadi ikut terbuang: petugas/agen hanya melihat tiket orang tua (mis. KOBOY)
// dan tidak bisa mencetak ulang tiket anaknya (mis. Baboy) — laporan pemilik
// 6 Des 2026.
//
// Sekarang halaman mencari tiga hal: tiket utama, tiket ANAK, lalu seluruh
// anggota grup transaksi yang sama supaya satu keluarga tampil bersama (cari
// nama orang tua → tiket anak ikut muncul, dan sebaliknya). Fungsi di sini
// MURNI (tanpa Supabase) supaya mudah dipakai dua halaman sekaligus dan bisa
// diuji lewat `npm run uji:cetak-ulang`.

/** Kolom minimum yang dibutuhkan untuk menggabungkan tiket satu keluarga. */
export type BarisTiketCetak = {
  id: string
  nama_penumpang?: string | null
  /** true = BAYI (< 3 th): tidak punya tiket sendiri, menempel di tiket ortu. */
  is_balita?: boolean | null
  /** true = ANAK (> 3 th): tiket & kursi sendiri (kode ANK-). */
  is_anak?: boolean | null
  grup_transaksi_id?: string | null
  induk_id?: string | null
}

/** Kunci grup satu keluarga; tiket lama tanpa grup berdiri sendiri. */
function kunciGrup(baris: BarisTiketCetak): string {
  return String(baris.grup_transaksi_id || baris.id)
}

/**
 * Daftar `grup_transaksi_id` dari hasil pencarian (tanpa duplikat, tanpa
 * nilai kosong). Dipakai sebagai filter `.in('grup_transaksi_id', ...)`.
 */
export function grupTransaksi(hasil: BarisTiketCetak[]): string[] {
  const grup = new Set<string>()
  for (const baris of hasil) {
    const id = baris.grup_transaksi_id ? String(baris.grup_transaksi_id) : ''
    if (id) grup.add(id)
  }
  return Array.from(grup)
}

/**
 * Gabungkan hasil pencarian dengan saudara satu grup.
 * BAYI dibuang (namanya sudah tercetak di tiket orang tuanya) dan baris yang
 * id-nya sudah ada tidak digandakan.
 */
export function gabungTiketKeluarga<T extends BarisTiketCetak>(hasil: T[], saudara: T[]): T[] {
  const gabungan = [...hasil]
  const sudahAda = new Set(gabungan.map((baris) => String(baris.id)))
  for (const baris of saudara) {
    if (baris.is_balita) continue
    const id = String(baris.id)
    if (sudahAda.has(id)) continue
    sudahAda.add(id)
    gabungan.push(baris)
  }
  return gabungan
}

/**
 * Urutkan hasil gabungan: kelompok transaksi mengikuti urutan hasil pencarian,
 * dan di dalam satu keluarga tiket orang tua (dewasa) tampil lebih dulu, baru
 * tiket anak.
 */
export function urutkanTiketKeluarga<T extends BarisTiketCetak>(
  hasilPencarian: T[],
  gabungan: T[]
): T[] {
  const urutanGrup = new Map<string, number>()
  for (const baris of hasilPencarian) {
    const grup = kunciGrup(baris)
    if (!urutanGrup.has(grup)) urutanGrup.set(grup, urutanGrup.size)
  }

  const nilaiUrut = (baris: T): number => {
    const urut = urutanGrup.get(kunciGrup(baris))
    return urut === undefined ? Number.MAX_SAFE_INTEGER : urut
  }

  // `sort` di JS stabil: anggota satu grup yang tidak dikenali tetap pada
  // urutan aslinya.
  return [...gabungan].sort((a, b) => {
    const selisihGrup = nilaiUrut(a) - nilaiUrut(b)
    if (selisihGrup !== 0) return selisihGrup
    return Number(Boolean(a.is_anak)) - Number(Boolean(b.is_anak))
  })
}

/**
 * Nama BAYI (< 3 th) yang menempel pada tiap tiket orang tua, dipetakan per id
 * tiket orang tua.
 *
 * Bayi tidak punya e-tiket sendiri (namanya tercetak di tiket orang tuanya),
 * jadi daftar ini dipakai halaman cetak ulang untuk memberi tahu petugas bahwa
 * "anak yang dicari" ternyata tersimpan sebagai BAYI — mis. data lama sebelum
 * anak > 3 th dipisah. Dengan begitu pencarian nama bayi tetap menemukan tiket
 * orang tuanya.
 *
 * `semua` sebaiknya berisi seluruh baris satu kelompok transaksi (termasuk
 * baris bayi); `hasil` = baris yang akan ditampilkan.
 */
export function bayiMenempel<T extends BarisTiketCetak>(
  hasil: T[],
  semua: T[]
): Map<string, string[]> {
  const peta = new Map<string, string[]>()
  const dewasaPerGrup = new Map<string, string[]>()
  const idDewasa = new Set<string>()

  for (const baris of [...hasil, ...semua]) {
    if (baris.is_balita) continue
    const id = String(baris.id)
    idDewasa.add(id)
    const grup = baris.grup_transaksi_id ? String(baris.grup_transaksi_id) : ''
    if (!grup) continue
    const daftar = dewasaPerGrup.get(grup) || []
    if (!daftar.includes(id)) daftar.push(id)
    dewasaPerGrup.set(grup, daftar)
  }

  for (const baris of semua) {
    if (!baris.is_balita) continue
    const nama = String(baris.nama_penumpang || '').trim()
    if (!nama) continue

    // Induk langsung dari `induk_id`; kalau kosong/data lama, pakai dewasa
    // pertama di grup yang sama (sama dengan aturan `susunBarisTiket`).
    let induk = baris.induk_id ? String(baris.induk_id) : ''
    if (!induk || !idDewasa.has(induk)) {
      const grup = baris.grup_transaksi_id ? String(baris.grup_transaksi_id) : ''
      induk = (grup && dewasaPerGrup.get(grup)?.[0]) || ''
    }
    if (!induk) continue

    const daftar = peta.get(induk) || []
    if (!daftar.includes(nama)) daftar.push(nama)
    peta.set(induk, daftar)
  }

  return peta
}
