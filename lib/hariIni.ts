// lib/hariIni.ts
// Sumber TUNGGAL "hari ini WITA" (UTC+8) dan pemeriksaan "keberangkatan sudah
// lewat". Aman dipakai server (Vercel = UTC) maupun browser (zona apa pun).
//
// Kenapa perlu: setiap halaman dulu menghitung "hari ini" dengan caranya sendiri
// (getHariIniLokal, witaTime manual), dan TIDAK ada yang menghitung ulang saat
// tanggal berganti. Tab loket yang dibiarkan terbuka lewat tengah malam tetap
// menampilkan tanggal kemarin dan menganggap semua jadwal 'open', sehingga tiket
// untuk keberangkatan yang sudah berangkat masih bisa dijual.

export const ZONA_WITA = 'Asia/Makassar'

/** Selisih WITA dari UTC. Dipakai membentuk waktu absolut tanpa bergantung zona mesin. */
export const OFFSET_WITA = '+08:00'

const formatTanggalWita = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_WITA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/** Tanggal WITA hari ini, format YYYY-MM-DD. */
export function tanggalWITA(sekarang: Date = new Date()): string {
  try {
    const bagian = formatTanggalWita.formatToParts(sekarang)
    const ambil = (tipe: string) => bagian.find((b) => b.type === tipe)?.value || ''
    const tanggal = `${ambil('year')}-${ambil('month')}-${ambil('day')}`
    if (/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return tanggal
  } catch {
    // Intl gagal di runtime tertentu → pakai geseran tetap di bawah.
  }
  return new Date(sekarang.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Waktu keberangkatan (tanggal + jam, keduanya WITA) sebagai Date. null kalau data tidak lengkap. */
export function waktuBerangkatWITA(tanggal: string, jam?: string | null): Date | null {
  const tgl = String(tanggal ?? '').slice(0, 10)
  const waktu = String(jam ?? '').slice(0, 5)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl) || !/^\d{2}:\d{2}$/.test(waktu)) return null

  const hasil = new Date(`${tgl}T${waktu}:00${OFFSET_WITA}`)
  return Number.isNaN(hasil.getTime()) ? null : hasil
}

/** Sisa menit menuju keberangkatan (negatif = sudah lewat). null kalau data tidak lengkap. */
export function menitKeBerangkatan(
  tanggal: string,
  jam?: string | null,
  sekarang: Date = new Date()
): number | null {
  const berangkat = waktuBerangkatWITA(tanggal, jam)
  if (!berangkat) return null
  return Math.floor((berangkat.getTime() - sekarang.getTime()) / 60000)
}

/**
 * true kalau jam keberangkatan sudah lewat.
 * `toleransiMenit` positif = masih dianggap belum berangkat selama N menit
 * pertama setelah jadwal (mis. kasih kelonggaran 5 menit di loket).
 */
export function sudahBerangkat(
  tanggal: string,
  jam?: string | null,
  opsi: { sekarang?: Date; toleransiMenit?: number } = {}
): boolean {
  const berangkat = waktuBerangkatWITA(tanggal, jam)
  if (!berangkat) return false
  const toleransi = Math.max(0, Math.round(opsi.toleransiMenit ?? 0))
  return (opsi.sekarang ?? new Date()).getTime() >= berangkat.getTime() + toleransi * 60_000
}

/** Tanggal lebih lampau dari hari ini (WITA). Dipakai untuk menutup tab yang basi. */
export function tanggalSudahLewat(tanggal: string, sekarang: Date = new Date()): boolean {
  const tgl = String(tanggal ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return false
  return tgl < tanggalWITA(sekarang)
}
