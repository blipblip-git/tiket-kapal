// lib/penandaAkun.ts
// Satu pintu untuk label "halaman ini milik akun siapa" yang dicetak di
// PALING ATAS setiap halaman staf — ikut tercetak saat 🖨️ Cetak / simpan PDF
// (permintaan pemilik, 7 Des 2026).
//
// Bentuk teksnya:
//
//   ADMINUTAMA (SADEWA)
//   AGEN (Tg Batu ABC)
//   PETUGAS (hasan)
//
// Huruf peran memakai HURUF BESAR tanpa spasi ("ADMINUTAMA", bukan "ADMIN
// UTAMA") supaya sama persis dengan yang diminta pemilik, sedangkan nama
// diambil apa adanya dari profil yang sedang login.

/** Label peran pendek untuk penanda akun. */
export function labelPeranPendek(role: string | null | undefined): string {
  const r = String(role || '').trim().toLowerCase()
  if (r === 'admin_utama') return 'ADMINUTAMA'
  if (r === 'superadmin') return 'SUPERADMIN'
  if (r === 'agen' || r === 'agen_tenant') return 'AGEN'
  // Semua jenis petugas ditulis "PETUGAS" (permintaan pemilik: hanya tiga
  // sebutan — ADMINUTAMA / AGEN / PETUGAS), bukan PETUGAS TERMINAL/LOKET.
  if (r === 'terminal_keberangkatan' || r === 'petugas_mobile' || r === 'petugas_loket') {
    return 'PETUGAS'
  }
  if (r === 'asisten') return 'ASISTEN'
  if (r === 'kolektor') return 'KOLEKTOR'
  if (r === 'syahbandar') return 'SYAHBANDAR'
  return 'AKUN'
}

/** Teks penanda akun: "PERAN (nama)". */
export function teksPenandaAkun(
  nama: string | null | undefined,
  role: string | null | undefined
): string {
  const label = labelPeranPendek(role)
  const bersih = String(nama || '').trim()
  return bersih ? `${label} (${bersih})` : label
}

/**
 * Halaman staf yang WAJIB memakai penanda akun.
 *
 * Sengaja memakai daftar awalan (bukan daftar-kecuali) supaya halaman pembeli
 * — beranda, /pilih-jadwal, /kursi, /form, /pembayaran, /etiket, /cek-tiket,
 * /jadwal-kapal, /daftar-admin — tidak pernah kebagian penanda ini.
 *
 * Pencocokan memakai startsWith biasa (bukan `awalan + '/'`) karena banyak
 * halaman laporan justru bersambung tanpa garis miring:
 * /laporan-fee-daerah, /laporan-penjualan-admin, dst.
 */
const AWALAN_STAF = [
  '/dashboard', // termasuk /dashboard-superadmin/...
  '/agen', // termasuk /agen-tenant
  '/audit',
  '/backup-data',
  '/cari-tiket',
  '/cetak-ulang',
  '/daftar-penumpang',
  '/ganti-password',
  '/kapal', // /kapal & /kapal/<id> (halaman publik ada di /jadwal-kapal)
  '/laporan', // /laporan, /laporan-fee-*, /laporan-penjualan-*, /laporan-analisa, ...
  '/loket-jual',
  '/manajemen-asisten',
  '/pengaturan',
  '/pilih-mode',
  '/pusat-laporan-keberangkatan',
  '/rekap-bagi-hasil', // termasuk /rekap-bagi-hasil-kapal
  '/scan',
  '/superadmin', // halaman login superadmin tidak menampilkan apa pun (tanpa sesi)
  '/syahbandar',
  '/template-jadwal'
]

/** true = halaman ini halaman staf, jadi perlu penanda akun. */
export function perluPenandaAkun(pathname: string): boolean {
  const jalur = String(pathname || '').trim()
  if (!jalur || jalur === '/') return false
  return AWALAN_STAF.some((awalan) => jalur.startsWith(awalan))
}
