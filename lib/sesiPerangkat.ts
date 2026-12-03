// lib/sesiPerangkat.ts
// ATURAN "1 AKUN = 1 GADGET".
//
// profiles.sesi_aktif (kolom text, sudah ada sejak dulu) sekarang dipakai sebagai
// PENANDA PERANGKAT, bukan sekadar tanda online. Isinya:
//
//     1.<token 32 hex>.<epoch-ms>
//
// contoh: 1.9f3c...a71b.1764835200000
//
// * `token` dibuat acak di server setiap kali login berhasil, lalu dikirim ke
//   browser yang login dan disimpan di localStorage (KUNCI_TOKEN_SESI).
// * Login dari perangkat lain MENIMPA nilai ini, sehingga perangkat lama
//   kehilangan haknya dan otomatis keluar pada pemeriksaan berikutnya
//   (lihat SessionGuard -> periksaSesiPerangkat).
// * `epoch` hanya catatan kapan token terakhir diperbarui (dipakai untuk
//   heartbeat supaya tidak menulis ke database setiap detik).
//
// Nilai lama ('true' / 'false' dari versi sebelumnya) dianggap 'lama': tidak
// menendang siapa pun, lalu diadopsi (diambil alih) oleh perangkat yang sedang
// aktif supaya migrasi berjalan tanpa memaksa semua orang login ulang.
//
// File ini AMAN di-import dari client maupun server (tidak memakai secret).

export const AWALAN_SESI_PERANGKAT = '1.'
export const KUNCI_TOKEN_SESI = 'sesi_perangkat_token'
/** Jeda minimum sebelum heartbeat menulis ulang nilai ke database. */
export const JEDA_HEARTBEAT_MS = 30 * 1000

export type SesiPerangkat = { token: string; waktu: number }

/** Baca nilai profiles.sesi_aktif. null = bukan format perangkat (nilai lama). */
export function uraiSesiPerangkat(nilai: unknown): SesiPerangkat | null {
  if (typeof nilai !== 'string') return null
  if (!nilai.startsWith(AWALAN_SESI_PERANGKAT)) return null

  const bagian = nilai.slice(AWALAN_SESI_PERANGKAT.length).split('.')
  if (bagian.length !== 2) return null

  const [token, waktuTeks] = bagian
  const waktu = Number(waktuTeks)
  if (!token || !/^[0-9a-f]{8,128}$/i.test(token)) return null
  if (!Number.isFinite(waktu) || waktu <= 0) return null

  return { token, waktu }
}

/** Susun nilai yang disimpan di profiles.sesi_aktif. */
export function nilaiSesiPerangkat(token: string, waktu = Date.now()): string {
  return `${AWALAN_SESI_PERANGKAT}${token}.${Math.round(waktu)}`
}

/** Nilai kolom masih kosong/terhapus = sesi sudah ditutup (logout / dinonaktifkan). */
export function sesiPerangkatKosong(nilai: unknown): boolean {
  return nilai === null || nilai === undefined || String(nilai).trim() === '' || nilai === false
}

/** Bandingkan token perangkat dengan nilai kolom. */
export function tokenSesiCocok(nilai: unknown, token: string | null): boolean {
  const tersimpan = uraiSesiPerangkat(nilai)
  if (!tersimpan || !token) return false
  return tersimpan.token === token
}
