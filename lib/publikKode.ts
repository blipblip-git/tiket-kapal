// lib/publikKode.ts
// Bukti kepemilikan tiket untuk aksi publik (batalkan / bayar).
//
// Halaman pembayaran & e-tiket membawa ID pesanan di URL. Supaya orang yang
// menebak/melihat ID pesanan orang lain tidak bisa membatalkan atau menandai
// lunas, setiap aksi wajib menyertakan KODE TIKET yang hanya dipegang pembeli
// (tercetak di halaman pembayaran/e-tiket).

export type BarisKodeTiket = { id: string; kode_tiket?: string | null }

/** Ambil peta { id: kode } dari body permintaan; hanya string tidak kosong. */
export function ambilPetaKode(body: unknown): Record<string, string> {
  const sumber = (body as { kode?: unknown } | null)?.kode
  const peta: Record<string, string> = {}
  if (!sumber || typeof sumber !== 'object') return peta
  for (const [id, nilai] of Object.entries(sumber as Record<string, unknown>)) {
    if (typeof nilai !== 'string') continue
    const kode = nilai.trim()
    if (kode) peta[String(id)] = kode
  }
  return peta
}

/** Samakan bentuk kode: buang spasi & samakan huruf besar/kecil. */
function normalKode(nilai: unknown): string {
  return String(nilai || '').trim().toUpperCase()
}

/**
 * True kalau SETIAP baris punya kode tiket yang cocok dengan kiriman pembeli.
 * Baris yang tidak punya kode tiket (data lama) dianggap TIDAK cocok supaya
 * tidak bisa dibatalkan/dibayar lewat jalur publik.
 */
export function kodeTiketCocok(rows: BarisKodeTiket[], peta: Record<string, string>): boolean {
  if (rows.length === 0) return false
  return rows.every((r) => {
    const dikirim = normalKode(peta[r.id])
    const tersimpan = normalKode(r.kode_tiket)
    return dikirim !== '' && tersimpan !== '' && dikirim === tersimpan
  })
}
