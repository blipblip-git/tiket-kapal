// lib/payment/providers/midtrans.ts
// Provider Midtrans CORE API (bukan Snap): tagihan NYATA lewat POST /v2/charge.
//
// Hanya untuk SERVER: memegang MIDTRANS_SERVER_KEY (Basic auth) dan memakai
// node:crypto untuk tanda tangan notifikasi. JANGAN diimpor komponen client.
//
// Base URL mengikuti PAYMENT_MODE (lib/payment/gerbang.ts):
//   sandbox    -> https://api.sandbox.midtrans.com
//   production -> https://api.midtrans.com
//
// Pemetaan kanal -> bentuk jawaban ada di lib/payment/kanal.ts (satu file):
//   va       -> va_numbers[0].va_number         (bank_transfer)
//   permata  -> permata_va_number               (payment_type permata)
//   echannel -> bill_key + biller_code           (Mandiri Bill)
//   qr       -> qr_string + actions[generate-qr-code]
//   deeplink -> actions[deeplink-redirect]       (GoPay/OVO/DANA)

import { createHash, timingSafeEqual } from 'node:crypto'
import { ambilKanalMidtrans, statusKanalEfektif, type BentukJawaban, type KanalMidtrans } from '../kanal'
import { gatewaySiap, modePembayaran, serverKeyMidtrans } from '../gerbang'
import {
  labelKunciMidtrans,
  periksaKunciMidtrans,
  petunjukPenolakan,
} from '../diagnostik'
import type {
  HasilCekStatus,
  PaymentProvider,
  PermintaanTagihan,
  StatusPembayaran,
  Tagihan,
} from '../types'

const BASIS: Record<'sandbox' | 'production', string> = {
  sandbox: 'https://api.sandbox.midtrans.com',
  production: 'https://api.midtrans.com',
}

const BATAS_WAKTU_MS = 15000

function basisApi(): string {
  return BASIS[modePembayaran()]
}

function rupiah(nilai: unknown): string {
  return 'Rp ' + Math.max(0, Math.round(Number(nilai) || 0)).toLocaleString('id-ID')
}

/** Midtrans membatasi `name` 50 karakter; jangan sampai ditolak validasi. */
function potong(teks: unknown, maks: number): string {
  const t = String(teks ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= maks) return t
  return t.slice(0, maks - 1) + '…'
}

/** Satu panggilan HTTP ke Midtrans Core API (Basic auth server key). */
async function panggil(
  jalur: string,
  init?: { method?: string; body?: unknown }
): Promise<Record<string, any>> {
  const kunci = serverKeyMidtrans()
  if (!kunci) throw new Error('MIDTRANS_SERVER_KEY belum diisi di environment server.')

  // Bentuk kunci diperiksa DULU supaya kesalahan sepele (salah salin client key,
  // spasi, kutip, key sandbox dipakai di production) tidak jadi "HTTP 403" misterius.
  const masalahKunci = periksaKunciMidtrans(kunci)
  if (masalahKunci) throw new Error(masalahKunci)

  const res = await fetch(`${basisApi()}${jalur}`, {
    method: init?.method || 'GET',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${kunci}:`).toString('base64'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(BATAS_WAKTU_MS),
  })

  const teks = await res.text()
  let data: Record<string, any> = {}
  try {
    data = teks ? JSON.parse(teks) : {}
  } catch {
    // Balasan bukan JSON (mis. halaman HTML dari gateway/WAF): simpan potongannya.
    data = { error: teks.replace(/\s+/g, ' ').trim().slice(0, 200) }
  }

  if (!res.ok) {
    // Midtrans memakai DUA bentuk balasan galat:
    //   Core API  : { status_code, status_message, error_messages[] }
    //   Gateway   : { error: "Unauthorized" | "Forbidden" }   <- 401/403
    // Bentuk kedua dulu tidak terbaca sehingga pesan di layar cuma "HTTP 403".
    const pesanInti =
      data?.status_message ||
      (Array.isArray(data?.error_messages) ? data.error_messages.join(', ') : '') ||
      (typeof data?.error === 'string' ? data.error : '') ||
      (teks ? `respons: ${teks.replace(/\s+/g, ' ').trim().slice(0, 200)}` : 'respons kosong')

    console.error(
      'midtrans: ditolak',
      JSON.stringify({
        jalur,
        method: init?.method || 'GET',
        http: res.status,
        status_code: data?.status_code ?? null,
        status_message: data?.status_message ?? null,
        error: data?.error ?? null,
        mentah: teks.slice(0, 300),
      })
    )

    throw new Error(
      `Midtrans menolak permintaan (${res.status}) ${jalur}: ${pesanInti}. ` +
        `${petunjukPenolakan(res.status)} Kunci terbaca: ${labelKunciMidtrans(kunci)}, mode ${modePembayaran()}.`
    )
  }

  return data
}

/** Sisa menit dari `expiredAt` untuk `custom_expiry` (bawaan 15 menit). */
function menitKedaluwarsa(expiredAt?: string | null): number {
  if (!expiredAt) return 15
  const sisa = new Date(expiredAt).getTime() - Date.now()
  if (!Number.isFinite(sisa)) return 15
  return Math.min(1440, Math.max(1, Math.ceil(sisa / 60000)))
}

/** Susun body POST /v2/charge untuk satu kanal. */
function badanCharge(
  permintaan: PermintaanTagihan,
  kanal: KanalMidtrans,
  total: number
): Record<string, unknown> {
  const meta = permintaan.metadata || {}

  const badan: Record<string, unknown> = {
    payment_type: kanal.midtrans.payment_type,
    transaction_details: { order_id: permintaan.kodeBayar, gross_amount: total },
    custom_expiry: { expiry_duration: menitKedaluwarsa(permintaan.expiredAt), unit: 'minute' },
    metadata: {
      ...meta,
      kanal: kanal.kode,
      kode_kapal: permintaan.kodeKapal || null,
      nama_kapal: permintaan.namaKapal || null,
      nama_pt: permintaan.namaPt || null,
    },
  }

  // item_details WAJIB berjumlah sama dengan gross_amount; kalau tidak,
  // Midtrans menolak charge. Karena itu hanya dikirim kalau jumlahnya pas.
  const item: Array<Record<string, unknown>> = []
  const dasar = Math.max(0, Math.round(Number(permintaan.dasar) || 0))
  const biaya = Math.max(0, Math.round(Number(permintaan.biayaLayanan) || 0))
  if (dasar > 0) {
    item.push({
      id: 'tiket',
      price: dasar,
      quantity: 1,
      name: potong(permintaan.deskripsi || 'Tiket kapal', 50),
    })
  }
  if (biaya > 0) {
    item.push({ id: 'biaya_layanan', price: biaya, quantity: 1, name: 'Biaya layanan' })
  }
  const jumlahItem = item.reduce((n, i) => n + Number(i.price) * Number(i.quantity), 0)
  if (item.length > 0 && jumlahItem === total) badan.item_details = item

  const nama = String(meta.nama_pembeli || '').trim()
  const hp = String(meta.nomor_hp || '').replace(/[^\d+]/g, '')
  if (nama || hp) {
    badan.customer_details = {
      ...(nama ? { first_name: potong(nama, 50) } : {}),
      ...(hp ? { phone: hp } : {}),
    }
  }

  switch (kanal.midtrans.payment_type) {
    case 'bank_transfer':
      badan.bank_transfer = { bank: kanal.midtrans.bank }
      break
    case 'echannel':
      // Mandiri Bill: bill_info1/2 muncul di struk ATM. Nama kapal membantu
      // pembeli memastikan tagihannya benar.
      badan.echannel = {
        bill_info1: 'Pembayaran',
        bill_info2: potong(permintaan.namaKapal || 'Tiket kapal', 50),
      }
      break
    case 'qris':
      badan.qris = { acquirer: 'gopay' }
      break
    default:
      // permata: cukup payment_type; gopay/ovo/dana: tanpa objek tambahan.
      break
  }

  return badan
}

/** Teks instruksi bayar untuk layar pembayaran & e-tiket (cadangan kalau UI kosong). */
function instruksiBayar(kanal: KanalMidtrans, tagihan: Tagihan): string {
  const baris: string[] = []
  const total = rupiah(tagihan.total)

  switch (kanal.midtrans.bentuk) {
    case 'va':
      baris.push(`Transfer ke Virtual Account ${kanal.nama} (${String(tagihan.vaBank || 'va').toUpperCase()})`)
      baris.push(`Nomor VA: ${tagihan.vaNomor || '-'}`)
      baris.push(`Nominal: ${total} (tepat sesuai tagihan)`)
      baris.push('Bisa lewat m-banking, ATM, atau minimarket yang melayani VA bank tersebut.')
      break
    case 'permata':
      baris.push('Transfer ke Virtual Account PermataBank')
      baris.push(`Nomor VA: ${tagihan.vaNomor || '-'}`)
      baris.push(`Nominal: ${total}`)
      break
    case 'echannel':
      baris.push('Bayar lewat Mandiri Bill Payment (ATM / Livin\' / m-banking Mandiri)')
      baris.push(`Kode Perusahaan (biller): ${tagihan.billerCode || '-'}`)
      baris.push(`Bill Key: ${tagihan.billKey || '-'}`)
      baris.push(`Nominal: ${total}`)
      baris.push('Menu ATM: Bayar/Beli -> Lainnya -> Multi Payment -> masukkan kode perusahaan & Bill Key.')
      break
    case 'qr':
      baris.push(`Scan QRIS ${kanal.nama} dengan aplikasi e-wallet/banking yang mendukung QRIS.`)
      baris.push(`Nominal: ${total}`)
      break
    case 'deeplink':
      baris.push(`Buka tautan ${kanal.nama} untuk menyelesaikan pembayaran:`)
      baris.push(tagihan.deeplinkUrl || '(tautan belum tersedia)')
      baris.push(`Nominal: ${total}`)
      break
  }

  baris.push(`Kode bayar: ${tagihan.kodeBayar}`)
  baris.push('Tiket diterbitkan otomatis setelah pembayaran diterima (notifikasi Midtrans).')
  return baris.join('\n')
}

/**
 * Nomor VA bisa datang dengan nama berbeda tergantung kanal:
 *   va_numbers[0].va_number  -> bca / bni / bri / cimb
 *   permata_va_number        -> permata
 *   va_number                -> balasan gaya lama
 * Kalau salah satu terlewat, nomor VA hilang dan layar menampilkan "Nomor VA: -".
 */
function nomorVa(jawaban: Record<string, any>, va: Record<string, any> | null): string | null {
  for (const kandidat of [
    va?.va_number,
    jawaban?.va_number,
    jawaban?.permata_va_number,
    jawaban?.virtual_account_number,
  ]) {
    const teks = String(kandidat ?? '').trim()
    if (teks) return teks
  }
  return null
}

/** true kalau nomor yang dibutuhkan pembeli sudah terbaca dari jawaban charge. */
function nomorKanalAda(bentuk: BentukJawaban, hasil: Tagihan): boolean {
  if (bentuk === 'va' || bentuk === 'permata') return !!String(hasil.vaNomor || '').trim()
  if (bentuk === 'echannel') return !!String(hasil.billKey || '').trim() && !!String(hasil.billerCode || '').trim()
  if (bentuk === 'qr') return !!String(hasil.qrString || '').trim() || !!String(hasil.qrUrl || '').trim()
  if (bentuk === 'deeplink') return !!String(hasil.deeplinkUrl || '').trim()
  return true
}

/**
 * Charge 201 tetapi nomor kanal kosong = pembeli tidak punya apa pun untuk dibayar.
 * Jangan sampai tersimpan sebagai tagihan dengan "Nomor VA: -": catat jawaban
 * Midtrans (tanpa kunci) lalu gagalkan dengan pesan yang menyebut sebabnya.
 */
function galatNomorKosong(kanal: KanalMidtrans, jawaban: Record<string, any>): Error {
  console.error(
    'midtrans: charge tanpa nomor kanal',
    JSON.stringify({
      kanal: kanal.kode,
      payment_type: kanal.midtrans.payment_type,
      bank: kanal.midtrans.bank ?? null,
      bentuk: kanal.midtrans.bentuk,
      status_code: jawaban?.status_code ?? null,
      status_message: jawaban?.status_message ?? null,
      kolom_jawaban: Object.keys(jawaban || {}),
      mentah: JSON.stringify(jawaban ?? {}).slice(0, 400),
    })
  )

  const belumDidukung =
    kanal.midtrans.payment_type === 'bank_transfer'
      ? ' VA Danamon/BSI/SeaBank/Saqu hanya bisa lewat Core API BI-SNAP (/v1.0/transfer-va/create-va), bukan /v2/charge.'
      : ''
  return new Error(
    `Midtrans menerima tagihan (${jawaban?.status_code || '?'}) tetapi tidak mengirim nomor pembayaran ` +
      `untuk kanal ${kanal.nama}.` +
      (jawaban?.status_message ? ` Pesan Midtrans: ${jawaban.status_message}.` : '') +
      belumDidukung +
      ' Pilih kanal lain dulu.'
  )
}

/** Baca jawaban charge sesuai bentuk kanal -> kolom tagihan. */
function bacaTagihan(
  kanal: KanalMidtrans,
  jawaban: Record<string, any>,
  kodeBayar: string,
  total: number
): Tagihan {
  const aksi: Array<{ name?: string; url?: string }> = Array.isArray(jawaban?.actions)
    ? jawaban.actions
    : []
  const urlAksi = (nama: string) =>
    String(aksi.find((a) => String(a?.name || '').toLowerCase() === nama)?.url || '').trim()
  const va = Array.isArray(jawaban?.va_numbers) ? jawaban.va_numbers[0] : null

  const hasil: Tagihan = {
    kodeBayar,
    total,
    metodeKode: kanal.kode,
    kanal: kanal.kode,
    paymentType: kanal.midtrans.payment_type,
    isTest: modePembayaran() === 'sandbox',
    pgRef: String(jawaban?.transaction_id || jawaban?.order_id || '') || null,
    raw: jawaban,
  }

  switch (kanal.midtrans.bentuk) {
    case 'va':
      hasil.vaBank = String(va?.bank || kanal.midtrans.bank || '').toLowerCase() || null
      hasil.vaNomor = nomorVa(jawaban, va)
      break
    case 'permata':
      hasil.vaBank = 'permata'
      hasil.vaNomor = String(jawaban?.permata_va_number || '').trim() || null
      break
    case 'echannel':
      hasil.billKey = String(jawaban?.bill_key || '').trim() || null
      hasil.billerCode = String(jawaban?.biller_code || '').trim() || null
      break
    case 'qr':
      hasil.qrString = String(jawaban?.qr_string || '').trim() || null
      hasil.qrUrl = urlAksi('generate-qr-code') || null
      hasil.deeplinkUrl = urlAksi('deeplink-redirect') || null
      break
    case 'deeplink':
      hasil.deeplinkUrl = urlAksi('deeplink-redirect') || urlAksi('mobile-redirect') || null
      hasil.qrUrl = urlAksi('generate-qr-code') || null
      break
  }

  hasil.instruksi = instruksiBayar(kanal, hasil)
  return hasil
}

/**
 * transaction_status + fraud_status Midtrans -> StatusPembayaran internal.
 * `capture` HANYA dianggap lunas kalau `fraud_status = accept` (kalau tidak,
 * uang sudah ditahan tapi masih bisa dibatalkan Midtrans).
 */
export function statusMidtrans(transactionStatus: unknown, fraudStatus?: unknown): StatusPembayaran {
  const t = String(transactionStatus ?? '').trim().toLowerCase()
  const f = String(fraudStatus ?? '').trim().toLowerCase()

  if (t === 'capture') return f === 'accept' ? 'paid' : f === 'deny' ? 'gagal' : 'pending'
  if (t === 'settlement') return 'paid'
  if (t === 'pending') return 'pending'
  if (t === 'deny' || t === 'cancel' || t === 'failure') return 'gagal'
  if (t === 'expire') return 'expired'
  if (t === 'refund' || t === 'partial_refund' || t === 'chargeback' || t === 'partial_chargeback') {
    return 'refund'
  }
  return 'pending'
}

/**
 * Verifikasi `signature_key` notifikasi Midtrans:
 *   sha512(order_id + status_code + gross_amount + server_key)
 * Dibandingkan dengan timingSafeEqual supaya tidak bocor lewat waktu respons.
 */
export function tandaTanganSah(payload: Record<string, unknown>): boolean {
  const kunci = serverKeyMidtrans()
  if (!kunci) return false

  const dikirim = String(payload?.signature_key ?? '').trim().toLowerCase()
  if (!dikirim) return false

  const bahan = `${payload?.order_id ?? ''}${payload?.status_code ?? ''}${payload?.gross_amount ?? ''}${kunci}`
  const dihitung = createHash('sha512').update(bahan).digest('hex')

  const a = Buffer.from(dihitung, 'utf8')
  const b = Buffer.from(dikirim, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * Kunci idempotency notifikasi (Midtrans tidak mengirim event_id):
 *   sha256(order_id | transaction_status | status_code | gross_amount)
 * Notifikasi identik yang datang berulang akan punya event_id sama.
 */
export function idEventMidtrans(payload: Record<string, unknown>): string {
  const bahan = [
    payload?.order_id,
    payload?.transaction_status,
    payload?.status_code,
    payload?.gross_amount,
  ]
    .map((x) => String(x ?? ''))
    .join('|')
  return createHash('sha256').update(bahan).digest('hex')
}

export const paymentMidtrans: PaymentProvider = {
  kode: 'midtrans',
  otomatis: true,

  async buatTagihan(permintaan: PermintaanTagihan): Promise<Tagihan> {
    if (!gatewaySiap()) {
      throw new Error(
        'Midtrans belum aktif: butuh PAYMENT_PROVIDER=midtrans, MIDTRANS_SERVER_KEY terisi, dan bukan DEMO_MODE.'
      )
    }

    const kanal = ambilKanalMidtrans(permintaan.metodeKode)
    if (!kanal) {
      throw new Error(`Kanal "${permintaan.metodeKode}" tidak terdaftar di lib/payment/kanal.ts.`)
    }
    // Mode sandbox membuka kanal uji coba (QRIS) — lihat lib/payment/kanal.ts.
    if (statusKanalEfektif(kanal, modePembayaran() === 'sandbox') !== 'active') {
      throw new Error(`Kanal ${kanal.nama} belum aktif di Midtrans (${kanal.catatan || 'coming soon'}).`)
    }

    const total = Math.max(1, Math.round(Number(permintaan.total) || 0))
    const jawaban = await panggil('/v2/charge', {
      method: 'POST',
      body: badanCharge(permintaan, kanal, total),
    })

    // Charge sukses selalu status_code 201. Selain itu berarti ditolak.
    const statusJawaban = String(jawaban?.status_code ?? '')
    if (statusJawaban && statusJawaban !== '201') {
      throw new Error(
        `Midtrans menolak tagihan (${statusJawaban}): ${jawaban?.status_message || jawaban?.status || 'tanpa pesan'}`
      )
    }

    const hasil = bacaTagihan(kanal, jawaban, permintaan.kodeBayar, total)
    if (!nomorKanalAda(kanal.midtrans.bentuk, hasil)) throw galatNomorKosong(kanal, jawaban)
    return hasil
  },

  async cekStatus(kodeBayar: string): Promise<HasilCekStatus> {
    const jawaban = await panggil(`/v2/${encodeURIComponent(kodeBayar)}/status`, { method: 'GET' })

    // Transaksi belum ada di Midtrans: tetap pending, bukan galat.
    const kode = String(jawaban?.status_code ?? '')
    if (kode === '404' || String(jawaban?.transaction_status || '') === 'not_found') {
      return { status: 'pending', pgRef: null, mdrAktual: null, paidAt: null, raw: jawaban }
    }

    return {
      status: statusMidtrans(jawaban?.transaction_status, jawaban?.fraud_status),
      pgRef: String(jawaban?.transaction_id || '') || null,
      // Midtrans tidak mengirim MDR di endpoint status; biarkan null supaya
      // pemanggil memakai mdr_estimasi yang tersimpan di tagihan.
      mdrAktual: null,
      paidAt: String(jawaban?.settlement_time || jawaban?.transaction_time || '') || null,
      raw: jawaban,
    }
  },
}
