// lib/payment/kanal.ts
// DAFTAR KANAL PEMBAYARAN MIDTRANS — satu file untuk menyalakan/mematikan kanal.
//
// Kenapa dipisah dari tabel `metode_bayar`: tabel itu menyimpan TARIF (diatur
// Superadmin di DB), sedangkan file ini menyimpan STATUS kanal
// (active / coming_soon) + pemetaan ke `payment_type` Midtrans Core API.
// Dengan begitu menyalakan QRIS nanti cukup mengubah `status` satu baris di
// sini, tanpa menyentuh UI, route, maupun webhook (lihat docs/PAYMENT.md).
//
// Status per 24 Des 2026 (dashboard Midtrans + uji charge sandbox 24 Des 2026):
//   aktif  : CIMB Niaga, BNI, BRI, Mandiri Bill (echannel), PermataBank, GoPay
//            -> semuanya didukung Core API lama `POST /v2/charge`
//   proses : Danamon, BSI (VA-nya HANYA lewat Core API BI-SNAP
//            `/v1.0/transfer-va/create-va`; di `/v2/charge` charge dijawab 201
//            tapi TANPA nomor VA), GoPay Dynamic QRIS, OVO, DANA
//            -> tampil "Segera hadir" (disabled, tidak bisa dipilih)
//   uji coba: QRIS (GoPay Dynamic QRIS) memang masih `coming_soon` di
//            PRODUCTION, tetapi DIBUKA khusus saat PAYMENT_MODE=sandbox
//            (daftar KANAL_UJI_SANDBOX di bawah) supaya alurnya bisa diuji
//            ujung-ke-ujung — charge → bayar di simulator sandbox → webhook —
//            sebelum aktivasi production selesai.
//
// Catatan: jalur NON-gateway (`transfer_manual`, diverifikasi admin) tidak ada
// di sini. Kanal itu hidup di tabel `metode_bayar` dan tidak pernah memanggil
// Midtrans.
//
// PENTING: file ini murni (tanpa I/O, tanpa env) supaya aman dipakai halaman
// checkout (client) maupun route server.

export type TipeKanal = 'va' | 'ewallet' | 'qris' | 'retail'

export type StatusKanal = 'active' | 'coming_soon'

/** Bentuk jawaban Midtrans Core API yang harus dibaca UI. */
export type BentukJawaban =
  | 'va' // va_numbers[].va_number  (bank_transfer)
  | 'permata' // permata_va_number
  | 'echannel' // bill_key + biller_code (Mandiri)
  | 'qr' // qr_string / actions[].url (QRIS, GoPay QR)
  | 'deeplink' // actions[].url (GoPay deeplink)

export type KanalMidtrans = {
  /** Kode internal; dipakai sebagai `tagihan.pg_channel` dan kunci tarif `metode_bayar`. */
  kode: string
  nama: string
  tipe: TipeKanal
  status: StatusKanal
  /** Urutan tampil di halaman pembayaran. */
  urutan: number
  /** Pemetaan ke `POST /v2/charge` (Midtrans Core API). */
  midtrans: {
    payment_type: 'bank_transfer' | 'echannel' | 'permata' | 'gopay' | 'qris' | 'ovo' | 'dana'
    /** `bank` hanya dipakai untuk payment_type 'bank_transfer'. */
    bank?: string
    bentuk: BentukJawaban
  }
  /** Alasan masih coming_soon (ditampilkan kecil di UI). */
  catatan?: string
}

export const KANAL_MIDTRANS: KanalMidtrans[] = [
  // ---------- AKTIF (didukung /v2/charge + sudah menyala di dashboard) ----------
  {
    kode: 'cimb_va',
    nama: 'CIMB Niaga',
    tipe: 'va',
    status: 'active',
    urutan: 2,
    midtrans: { payment_type: 'bank_transfer', bank: 'cimb', bentuk: 'va' },
  },
  {
    kode: 'bni_va',
    nama: 'BNI',
    tipe: 'va',
    status: 'active',
    urutan: 3,
    midtrans: { payment_type: 'bank_transfer', bank: 'bni', bentuk: 'va' },
  },
  {
    kode: 'bri_va',
    nama: 'BRI',
    tipe: 'va',
    status: 'active',
    urutan: 4,
    midtrans: { payment_type: 'bank_transfer', bank: 'bri', bentuk: 'va' },
  },
  {
    kode: 'mandiri_echannel',
    nama: 'Bank Mandiri (Mandiri Bill)',
    tipe: 'va',
    status: 'active',
    urutan: 5,
    midtrans: { payment_type: 'echannel', bentuk: 'echannel' },
  },
  {
    kode: 'permata_va',
    nama: 'PermataBank',
    tipe: 'va',
    status: 'active',
    urutan: 6,
    midtrans: { payment_type: 'permata', bentuk: 'permata' },
  },
  {
    kode: 'gopay',
    nama: 'GoPay',
    tipe: 'ewallet',
    status: 'active',
    urutan: 7,
    midtrans: { payment_type: 'gopay', bentuk: 'deeplink' },
  },

  // ---------- COMING SOON (permintaan aktivasi / integrasi belum siap) ----------
  {
    kode: 'danamon_va',
    nama: 'Danamon',
    tipe: 'va',
    status: 'coming_soon',
    urutan: 12,
    midtrans: { payment_type: 'bank_transfer', bank: 'danamon', bentuk: 'va' },
    catatan: 'VA Danamon hanya lewat Core API BI-SNAP (/v1.0/transfer-va/create-va), belum didukung /v2/charge.',
  },
  {
    kode: 'qris',
    nama: 'QRIS',
    tipe: 'qris',
    status: 'coming_soon',
    urutan: 8,
    midtrans: { payment_type: 'qris', bentuk: 'qr' },
    catatan: 'Aktivasi GoPay Dynamic QRIS masih diproses Midtrans.',
  },
  {
    kode: 'bsi_va',
    nama: 'BSI',
    tipe: 'va',
    status: 'coming_soon',
    urutan: 9,
    midtrans: { payment_type: 'bank_transfer', bank: 'bsi', bentuk: 'va' },
    catatan: 'VA BSI hanya lewat Core API BI-SNAP (/v1.0/transfer-va/create-va), belum didukung /v2/charge.',
  },
  {
    kode: 'ovo',
    nama: 'OVO',
    tipe: 'ewallet',
    status: 'coming_soon',
    urutan: 10,
    midtrans: { payment_type: 'ovo', bentuk: 'deeplink' },
    catatan: 'Aktivasi OVO masih diproses Midtrans.',
  },
  {
    kode: 'dana',
    nama: 'DANA',
    tipe: 'ewallet',
    status: 'coming_soon',
    urutan: 11,
    midtrans: { payment_type: 'dana', bentuk: 'deeplink' },
    catatan: 'Aktivasi DANA masih diproses Midtrans.',
  },
]

/**
 * Kanal yang di PRODUCTION masih `coming_soon` tetapi DIBUKA KHUSUS saat
 * PAYMENT_MODE=sandbox (uji coba). Di dashboard Midtrans Sandbox semua kanal
 * sudah menyala secara bawaan, jadi QRIS bisa diuji ujung-ke-ujung sebelum
 * aktivasi GoPay Dynamic QRIS di Production selesai.
 *
 * PENTING: hanya berlaku di sandbox. Di production daftar ini DIABAIKAN —
 * QRIS tetap "Segera hadir" sampai `status` barisnya diubah menjadi `active`.
 */
export const KANAL_UJI_SANDBOX: readonly string[] = ['qris']

/** Semua kanal Midtrans, urut seperti di halaman pembayaran. */
export function daftarKanalMidtrans(): KanalMidtrans[] {
  return [...KANAL_MIDTRANS].sort((a, b) => a.urutan - b.urutan)
}

/**
 * Status kanal pada mode yang sedang berjalan. `sandbox = true` membuka kanal
 * uji coba (KANAL_UJI_SANDBOX) yang di production masih `coming_soon`.
 */
export function statusKanalEfektif(kanal: KanalMidtrans, sandbox: boolean): StatusKanal {
  if (kanal.status === 'active') return 'active'
  if (sandbox && KANAL_UJI_SANDBOX.includes(kanal.kode)) return 'active'
  return kanal.status
}

/** Catatan kanal untuk layar pembayaran (ikut menyesuaikan mode sandbox). */
export function catatanKanal(kanal: KanalMidtrans, sandbox: boolean): string | null {
  if (sandbox && kanal.status !== 'active' && KANAL_UJI_SANDBOX.includes(kanal.kode)) {
    return 'Dibuka khusus mode sandbox (uji coba). Di production masih menunggu aktivasi Midtrans.'
  }
  return kanal.catatan || null
}

/** Kanal yang boleh dipakai pembeli sekarang (production: hanya `active`). */
export function kanalAktif(): KanalMidtrans[] {
  return daftarKanalMidtrans().filter((k) => k.status === 'active')
}

/** Kanal yang tampil tapi belum bisa dipilih ("Segera hadir"). */
export function kanalSegeraHadir(): KanalMidtrans[] {
  return daftarKanalMidtrans().filter((k) => k.status === 'coming_soon')
}

/** Cari kanal berdasarkan kode (mis. 'bni_va'); null kalau tidak terdaftar. */
export function ambilKanalMidtrans(kode: string | null | undefined): KanalMidtrans | null {
  const dicari = String(kode || '').trim().toLowerCase()
  if (!dicari) return null
  return KANAL_MIDTRANS.find((k) => k.kode === dicari) || null
}

/**
 * true hanya kalau kanal terdaftar DAN boleh dipilih pada mode sekarang.
 * `sandbox = true` (PAYMENT_MODE=sandbox) ikut membuka kanal uji coba.
 */
export function kanalBolehDipakai(kode: string | null | undefined, sandbox = false): boolean {
  const kanal = ambilKanalMidtrans(kode)
  return !!kanal && statusKanalEfektif(kanal, sandbox) === 'active'
}
