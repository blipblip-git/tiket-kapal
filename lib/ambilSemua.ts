// lib/ambilSemua.ts
// ==================== AMBIL SEMUA BARIS (MELEWATI BATAS 1.000) ====================
//
// Supabase/PostgREST hanya mengirim maksimal 1.000 baris per permintaan (setelan
// "Max Rows" di dashboard). Kalau datanya lebih, sisanya DIBUANG TANPA ERROR —
// responsnya tetap 200 OK. Akibatnya laporan/rekap bisa tampak wajar padahal
// omzet, jumlah penumpang, atau fee-nya kurang.
//
// Helper ini mengambil SEMUA baris dengan paging `.range()` sampai habis.
//
// WAJIB: query pemanggil memakai `.order(...)` yang stabil (mis. `.order('id')`).
// Tanpa urutan yang tetap, halaman berikutnya bisa mengembalikan baris yang sama
// atau melewatkan baris (urutan tidak dijamin Postgres tanpa ORDER BY).
//
// Contoh:
//   const hasil = await ambilSemua<any>((dari, sampai) =>
//     supabase
//       .from('pesanan')
//       .select('id, harga, jadwal:jadwal_id (tanggal)')
//       .eq('status', 'paid')
//       .eq('jadwal.tanggal', tanggal)
//       .order('id')
//       .range(dari, sampai)
//   )
//   if (hasil.error) { ... }
//   data = hasil.data

export const UKURAN_HALAMAN = 1000

/** Batas pengaman: 200 halaman = 200.000 baris. Kalau sampai di sini, query
 *  pemanggil terlalu luas (biasanya lupa filter tanggal) — lebih baik berhenti
 *  dan memberi tanda daripada terus membanjiri jaringan. */
const MAKS_HALAMAN = 200

type Galat = { message: string } | null

export type HasilSemua<T> = {
  data: T[]
  error: Galat
  /** true = berhenti karena batas pengaman (data belum lengkap). */
  terpotong: boolean
}

export async function ambilSemua<T>(
  buatQuery: (dari: number, sampai: number) => PromiseLike<{ data: T[] | null; error: Galat }>,
  ukuran: number = UKURAN_HALAMAN
): Promise<HasilSemua<T>> {
  const kumpulan: T[] = []

  for (let halaman = 0; halaman < MAKS_HALAMAN; halaman += 1) {
    const dari = halaman * ukuran
    const { data, error } = await buatQuery(dari, dari + ukuran - 1)

    if (error) return { data: kumpulan, error, terpotong: false }

    const baris = data || []
    kumpulan.push(...baris)
    if (baris.length < ukuran) return { data: kumpulan, error: null, terpotong: false }
  }

  return { data: kumpulan, error: null, terpotong: true }
}

/** Jumlah kunci per `.in(...)`. Daftar UUID yang terlalu panjang membuat URL
 *  GET melebihi batas gateway Supabase (galat 414 / "URI too long"), jadi
 *  daftarnya dipotong dulu lalu tiap potongan di-paging penuh. */
const UKURAN_POTONG = 150

/**
 * Seperti `ambilSemua`, tetapi untuk query dengan daftar `.in(kolom, kunci)`.
 * Kunci dipotong per `ukuranPotong`, tiap potongan diambil SEMUA barisnya.
 *
 * Contoh:
 *   const hasil = await ambilSemuaIn<any>(pesananIds, (sebagian, dari, sampai) =>
 *     supabase
 *       .from('pembayaran')
 *       .select('pesanan_id, metode')
 *       .in('pesanan_id', sebagian)
 *       .order('id')
 *       .range(dari, sampai)
 *   )
 */
export async function ambilSemuaIn<T>(
  kunci: string[],
  buatQuery: (
    sebagian: string[],
    dari: number,
    sampai: number
  ) => PromiseLike<{ data: T[] | null; error: Galat }>,
  opsi: { ukuranPotong?: number; ukuranHalaman?: number } = {}
): Promise<HasilSemua<T>> {
  const potong = Math.max(1, opsi.ukuranPotong || UKURAN_POTONG)
  const ukuran = Math.max(1, opsi.ukuranHalaman || UKURAN_HALAMAN)
  const unik = Array.from(new Set(kunci.filter(Boolean)))
  const kumpulan: T[] = []

  for (let mulai = 0; mulai < unik.length; mulai += potong) {
    const sebagian = unik.slice(mulai, mulai + potong)

    for (let halaman = 0; halaman < MAKS_HALAMAN; halaman += 1) {
      const dari = halaman * ukuran
      const { data, error } = await buatQuery(sebagian, dari, dari + ukuran - 1)

      if (error) return { data: kumpulan, error, terpotong: false }

      const baris = data || []
      kumpulan.push(...baris)
      if (baris.length < ukuran) break
      // Potongan terakhir yang sudah genap penuh: lanjut ke halaman berikutnya,
      // kalau sudah halaman terakhir berarti batas pengaman tercapai.
      if (halaman === MAKS_HALAMAN - 1) return { data: kumpulan, error: null, terpotong: true }
    }
  }

  return { data: kumpulan, error: null, terpotong: false }
}
