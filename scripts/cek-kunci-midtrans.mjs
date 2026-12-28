#!/usr/bin/env node
// scripts/cek-kunci-midtrans.mjs
// Uji cepat MIDTRANS_SERVER_KEY ke Midtrans Core API dari laptop: kunci benar
// atau tidak, dan pesan ASLI Midtrans waktu menolak (dulu cuma tampil "HTTP 403").
//
// Pemakaian (kunci diambil dari Dashboard Midtrans → Settings → Access Keys):
//   MIDTRANS_SERVER_KEY=SB-Mid-server-xxxx node scripts/cek-kunci-midtrans.mjs
//   MIDTRANS_SERVER_KEY=SB-Mid-server-xxxx node scripts/cek-kunci-midtrans.mjs --charge
//
// Opsi:
//   --key <server key>      alternatif env MIDTRANS_SERVER_KEY
//   --mode sandbox|production   bawaan sandbox (WAJIB cocok dengan kunci)
//   --charge                ikut kirim POST /v2/charge Rp 10.000 (bank_transfer bni)
//                           -> ini yang membuktikan izin tulis/kanal sudah aktif
//   --kanal <kode>          kanal untuk --charge (bawaan: bni_va)
//   --uji-webhook           sekalian GET /api/webhook/midtrans (harus 405/400, bukan 500)
//
// Balasan Midtrans yang perlu dikenali:
//   200/404 {status_code:"404"}  -> kunci SAH (transaksi cuma belum ada)
//   401 {"error":"Unauthorized"} -> kunci salah / sudah di-regenerate
//   403 {"error":"Forbidden"}    -> kunci ditolak gateway: izin Access Key belum
//                                   Core API/Write, atau kanal belum aktif
//   402 Payment channel is not activated -> kanal belum aktif di Dashboard

const BASIS = {
  sandbox: 'https://api.sandbox.midtrans.com',
  production: 'https://api.midtrans.com',
}

function arg(nama, bawaan = '') {
  const i = process.argv.indexOf(`--${nama}`)
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1]
  return bawaan
}

const kunci = arg('key', process.env.MIDTRANS_SERVER_KEY || '').trim()
const mode = (arg('mode', process.env.PAYMENT_MODE || 'sandbox').toLowerCase() === 'production')
  ? 'production'
  : 'sandbox'
const mauCharge = process.argv.includes('--charge')
const kanal = arg('kanal', 'bni_va').toLowerCase()
const basis = BASIS[mode]

if (!kunci) {
  console.error(
    'Pemakaian: MIDTRANS_SERVER_KEY=SB-Mid-server-xxx node scripts/cek-kunci-midtrans.mjs ' +
      '[--mode sandbox|production] [--charge] [--kanal bni_va]'
  )
  process.exit(1)
}

// ---- 1. Periksa bentuk kunci (sama dengan lib/payment/diagnostik.ts) ----------
const awalanCocok = kunci.match(/^([A-Za-z]+(?:-[A-Za-z]+)*-(?:server|client)-)/)
const awalan = awalanCocok ? awalanCocok[1] : ''
const masalah = []
if (/\s/.test(kunci)) masalah.push('kunci mengandung spasi/baris baru')
if (/^["']|["']$/.test(kunci)) masalah.push('kunci dibungkus tanda kutip')
if (/^(SB-)?Mid-client-/i.test(kunci)) masalah.push('ini CLIENT key, Core API butuh SERVER key')
if (mode === 'sandbox' && /^Mid-server-/.test(kunci)) masalah.push('kunci PRODUCTION dipakai di sandbox')
if (mode === 'production' && /^SB-Mid-server-/.test(kunci)) masalah.push('kunci SANDBOX dipakai di production')
if (!/^(SB-Mid-server-|Mid-server-)/.test(kunci)) masalah.push('awalan kunci tidak dikenal')

console.log('mode          :', mode)
console.log('kunci terbaca :', `${awalan || '(tanpa awalan)'}… (${kunci.length} karakter)`)
console.log('bentuk kunci  :', masalah.length ? 'MASALAH -> ' + masalah.join('; ') : 'OK')

// ---- 2. GET /v2/{order_id}/status — tidak membuat transaksi -------------------
async function panggil(jalur, init) {
  const res = await fetch(`${basis}${jalur}`, {
    method: init?.method || 'GET',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${kunci}:`).toString('base64'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  const teks = await res.text()
  return { http: res.status, teks }
}

const uji = await panggil(`/v2/CEK-${Date.now()}/status`)
console.log('\n[1] GET /v2/CEK-xxxx/status -> HTTP', uji.http)
console.log('    body:', uji.teks.slice(0, 400) || '(kosong)')

let saran = ''
if (uji.http === 401) saran = 'KUNCI SALAH: salin ulang Server Key dari Dashboard Midtrans.'
else if (uji.http === 403) saran = 'KUNCI DITOLAK GATEWAY: cek izin Access Key (Core API/Write) & kanal Active.'
else if (uji.http === 200 || uji.http === 404) saran = 'KUNCI SAH (transaksi memang belum ada).'
console.log('    arti:', saran || 'lihat body di atas')

// ---- 3. POST /v2/charge (opsional) -------------------------------------------
if (mauCharge) {
  const petaKanal = {
    bni_va: { payment_type: 'bank_transfer', bank_transfer: { bank: 'bni' } },
    bri_va: { payment_type: 'bank_transfer', bank_transfer: { bank: 'bri' } },
    cimb_va: { payment_type: 'bank_transfer', bank_transfer: { bank: 'cimb' } },
    // Danamon: di /v2/charge dijawab 201 TAPI tanpa va_numbers (VA Danamon hanya
    // lewat Core API BI-SNAP /v1.0/transfer-va/create-va) -> terbukti lewat uji ini.
    danamon_va: { payment_type: 'bank_transfer', bank_transfer: { bank: 'danamon' } },
    permata_va: { payment_type: 'permata' },
    mandiri_bill: { payment_type: 'echannel', echannel: { bill_info1: 'Pembayaran', bill_info2: 'Uji kunci' } },
    gopay: { payment_type: 'gopay' },
    // QRIS (GoPay Dynamic QRIS): di sandbox sudah menyala, di production masih
    // menunggu aktivasi — lihat KANAL_UJI_SANDBOX di lib/payment/kanal.ts.
    qris: { payment_type: 'qris', qris: { acquirer: 'gopay' } },
  }
  const kanalBody = petaKanal[kanal]
  if (!kanalBody) {
    console.error('kanal tidak dikenal untuk --charge:', kanal, '| pilihan:', Object.keys(petaKanal).join(', '))
    process.exit(1)
  }
  const orderId = `CEK-${Date.now()}`
  const charge = await panggil('/v2/charge', {
    method: 'POST',
    body: {
      ...kanalBody,
      transaction_details: { order_id: orderId, gross_amount: 10000 },
      custom_expiry: { expiry_duration: 15, unit: 'minute' },
    },
  })
  console.log(`\n[2] POST /v2/charge (${kanal}) -> HTTP`, charge.http)
  console.log('    body:', charge.teks.slice(0, 600) || '(kosong)')
  if (charge.http === 403) {
    console.log('    arti: izin tulis / kanal belum aktif -> Dashboard → Access Keys (Core API: Write) & Payment Channels.')
  } else if (charge.http === 401) {
    console.log('    arti: kunci salah.')
  } else if (charge.teks.includes('"201"') && /va_number|bill_key|qr_string|deeplink-redirect/.test(charge.teks)) {
    console.log('    arti: BERHASIL. Kunci + kanal siap dipakai. order_id:', orderId)
    if (kanal === 'qris') {
      console.log('    QRIS sandbox: buka https://simulator.sandbox.midtrans.com/qris/index lalu scan QR di atas.')
    }
  } else if (charge.teks.includes('"201"')) {
    console.log('    arti: charge DITERIMA tapi TANPA nomor pembayaran -> kanal belum didukung /v2/charge (mis. Danamon/BSI perlu BI-SNAP).')
  }
}

console.log('\nSelesai. Jangan pernah menempel kunci ini ke chat/commit.')
