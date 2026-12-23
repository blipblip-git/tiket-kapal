#!/usr/bin/env node
// scripts/uji-signature-midtrans.mjs
// Kirim notifikasi Midtrans TIRUAN yang ditandatangani Server Key Sandbox ke
// /api/webhook/midtrans — untuk menguji webhook dari laptop tanpa menunggu
// pembayaran sungguhan di simulator Midtrans.
//
// Pemakaian:
//   MIDTRANS_SERVER_KEY=SB-Mid-server-xxxx \
//     node scripts/uji-signature-midtrans.mjs --kode SDW-261223-K7Q2 --total 154000 --status settlement
//
// Opsi:
//   --kode <kode_bayar>    (wajib) order_id yang dikirim saat /v2/charge
//   --total <rupiah>       (wajib) gross_amount, mis. 154000 (harus = total_tagih)
//   --status <transaction_status>  settlement | capture | pending | expire | deny | cancel | refund
//                          (bawaan: settlement)
//   --url <url>            bawaan http://localhost:3000/api/webhook/midtrans
//   --key <server key>     alternatif env MIDTRANS_SERVER_KEY
//   --transaction-id <id>  bawaan: uji-<waktu>
//   --fraud <accept|challenge|deny>   hanya dipakai untuk status capture
//
// Rumus tanda tangan (dokumentasi Midtrans):
//   signature_key = sha512(order_id + status_code + gross_amount + server_key)

import { createHash } from 'node:crypto'

function arg(nama, bawaan = '') {
  const i = process.argv.indexOf(`--${nama}`)
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1]
  return bawaan
}

const kode = arg('kode')
const total = Number(arg('total', '0'))
const status = arg('status', 'settlement').toLowerCase()
const url = arg('url', process.env.WEBHOOK_URL || 'http://localhost:3000/api/webhook/midtrans')
const kunci = arg('key', process.env.MIDTRANS_SERVER_KEY || '')
const fraud = arg('fraud', status === 'capture' ? 'accept' : '')

if (!kode || !Number.isFinite(total) || total <= 0 || !kunci) {
  console.error(
    'Pemakaian: MIDTRANS_SERVER_KEY=SB-Mid-server-xxx node scripts/uji-signature-midtrans.mjs ' +
      '--kode <kode_bayar> --total <rupiah> [--status settlement|capture|pending|expire|deny|cancel|refund] ' +
      '[--url http://localhost:3000/api/webhook/midtrans]'
  )
  process.exit(1)
}

// status_code yang biasa dikirim Midtrans untuk tiap transaction_status.
const KODE_STATUS = {
  settlement: '200',
  capture: '200',
  pending: '201',
  deny: '202',
  cancel: '202',
  expire: '203',
  refund: '200',
  partial_refund: '200',
}
const statusCode = arg('status-code', KODE_STATUS[status] || '200')
const grossAmount = `${total}.00`

const signature = createHash('sha512')
  .update(`${kode}${statusCode}${grossAmount}${kunci}`)
  .digest('hex')

const sekarang = new Date().toISOString()
const payload = {
  transaction_time: sekarang,
  transaction_status: status,
  transaction_id: arg('transaction-id', `uji-${Date.now()}`),
  status_message: 'midtrans webhook test (notifikasi tiruan)',
  status_code: statusCode,
  signature_key: signature,
  payment_type: 'bank_transfer',
  order_id: kode,
  gross_amount: grossAmount,
  currency: 'IDR',
  ...(fraud ? { fraud_status: fraud } : {}),
  ...(status === 'settlement' ? { settlement_time: sekarang } : {}),
}

console.log(`POST ${url}`)
console.log(JSON.stringify(payload, null, 2))

let res
try {
  res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
} catch (err) {
  console.error('Gagal menghubungi', url, '-', err?.message || err)
  process.exit(1)
}

const teks = await res.text()
console.log(`\nHTTP ${res.status}`)
console.log(teks)

process.exit(res.ok ? 0 : 1)
