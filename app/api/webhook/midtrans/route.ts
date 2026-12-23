// app/api/webhook/midtrans/route.ts
// PENERIMA NOTIFIKASI MIDTRANS (HTTP Notification URL).
//
// URL di dashboard Midtrans (Sandbox & Production):
//   https://www.lintasair.com/api/webhook/midtrans   <- PAKAI www
// Jangan pakai apex `lintasair.com`: Vercel mengalihkannya (308) ke www, dan
// redirect di tengah POST bisa membuang body notifikasi.
//
// Kenapa TIDAK memakai asalDiizinkan(): Midtrans adalah server, bukan browser,
// jadi tidak membawa Origin, Referer, maupun header x-lintasair-channel.
// Penggantinya: verifikasi `signature_key` =
//   sha512(order_id + status_code + gross_amount + MIDTRANS_SERVER_KEY)
// dengan timingSafeEqual (lib/payment/providers/midtrans.ts).
//
// Urutan kerja:
//   1. catat event (idempotency lewat unique `webhook_event.event_id`)
//   2. tolak kalau signature salah / tagihan tidak ada / nominal beda
//   3. terapkan status lewat RPC atomik (tandai_lunas_tagihan / batalkan_tagihan)
//   4. balas 200 supaya Midtrans tidak mengulang terus
//
// Notifikasi identik yang dikirim ulang Midtrans dijawab `{ duplikat: true }`
// tanpa menyentuh data.

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { gatewaySiap } from '@/lib/payment/gerbang'
import { idEventMidtrans, statusMidtrans, tandaTanganSah } from '@/lib/payment/providers/midtrans'
import { terapkanStatusTagihan } from '@/lib/payment/notifikasi'

// Catatan: `export const dynamic` tidak dipakai — `cacheComponents` di
// next.config.ts menolaknya. Route POST yang membaca request.json() otomatis
// dinamis, dan jawaban sudah diberi Cache-Control: no-store.
export const maxDuration = 20

const jawab = (isi: Record<string, unknown>, status = 200) =>
  NextResponse.json({ ok: status < 400, ...isi }, { status, headers: { 'Cache-Control': 'no-store' } })

/** Tutup baris webhook_event dengan hasil akhir (best effort, tidak menggagalkan jawaban). */
async function tutupEvent(admin: SupabaseClient, eventId: string, hasil: string) {
  const { error } = await admin
    .from('webhook_event')
    .update({ hasil, processed_at: new Date().toISOString() })
    .eq('event_id', eventId)
  if (error) console.warn('webhook midtrans: gagal menutup event:', error.message)
}

export async function POST(request: Request) {
  if (!gatewaySiap()) {
    // Jangan proses notifikasi kalau gateway tidak aktif di server ini (mis.
    // DEMO_MODE atau PAYMENT_PROVIDER bukan midtrans): lebih baik Midtrans
    // mengulang beberapa jam lagi daripada data DEMO/REAL tercampur.
    console.warn('webhook midtrans: gateway belum siap (cek PAYMENT_PROVIDER, MIDTRANS_SERVER_KEY, DEMO_MODE)')
    return jawab({ error: 'Gateway belum siap.' }, 503)
  }

  let body: Record<string, any>
  try {
    const isi = await request.json()
    body = isi && typeof isi === 'object' ? (isi as Record<string, any>) : {}
  } catch {
    return jawab({ error: 'Body bukan JSON.' }, 400)
  }

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const orderId = String(body?.order_id ?? '').trim()
  const jenis = String(body?.transaction_status ?? '').trim().toLowerCase()
  const statusCode = String(body?.status_code ?? '').trim()
  const grossTeks = String(body?.gross_amount ?? '').trim()

  if (!orderId || !jenis) {
    return jawab({ error: 'order_id / transaction_status kosong.' }, 400)
  }

  const eventId = idEventMidtrans(body)
  const sah = tandaTanganSah(body)
  const nominal = Number(grossTeks)

  // 1) Catat event lebih dulu: unique index `event_id` yang mengunci
  //    idempotency. Kalau bentrok (23505) berarti notifikasi identik sudah
  //    pernah diterima -> langsung jawab duplikat tanpa memproses ulang.
  const { error: errCatat } = await admin.from('webhook_event').insert({
    pg_provider: 'midtrans',
    event_id: eventId,
    order_id: orderId,
    transaction_status: jenis,
    status_code: statusCode || null,
    gross_amount: Number.isFinite(nominal) ? Math.round(nominal) : null,
    signature_valid: sah,
    payload: body as never,
    hasil: 'diterima',
  })

  if (errCatat) {
    if (errCatat.code === '23505') return jawab({ duplikat: true, event_id: eventId })
    // Tabel webhook_event belum ada: tetap lanjut karena RPC status-nya
    // idempoten (paid/expired tidak bisa dobel), hanya idempotency hilang.
    console.warn('webhook midtrans: gagal mencatat webhook_event:', errCatat.message)
  }

  // 2) Signature wajib sah.
  if (!sah) {
    console.warn('webhook midtrans: signature tidak cocok untuk', orderId)
    await tutupEvent(admin, eventId, 'ditolak: signature tidak cocok')
    return jawab({ error: 'Signature tidak cocok.' }, 403)
  }

  const { data: tagihan, error: errTagihan } = await admin
    .from('tagihan')
    .select('id, kode_bayar, status, total_tagih')
    .eq('kode_bayar', orderId)
    .maybeSingle()

  if (errTagihan) {
    console.error('webhook midtrans: gagal membaca tagihan:', errTagihan.message)
    await tutupEvent(admin, eventId, 'galat: ' + errTagihan.message)
    return jawab({ error: 'Gagal membaca tagihan.' }, 500)
  }

  if (!tagihan) {
    await tutupEvent(admin, eventId, 'ditolak: tagihan tidak ditemukan')
    return jawab({ diterima: true, alasan: 'tagihan tidak ditemukan' })
  }

  // 3) Nominal harus sama dengan tagihan (mencegah notifikasi tagihan lain
  //    dipakai untuk melunasi tagihan bernilai berbeda).
  const totalTagih = Math.round(Number((tagihan as { total_tagih?: number | string }).total_tagih || 0))
  if (!Number.isFinite(nominal) || Math.round(nominal) !== totalTagih) {
    console.warn('webhook midtrans: nominal beda untuk', orderId, grossTeks, 'vs', totalTagih)
    await tutupEvent(admin, eventId, `ditolak: nominal ${grossTeks} != total_tagih ${totalTagih}`)
    return jawab({ diterima: true, alasan: 'nominal tidak cocok' })
  }

  // 4) Terapkan status.
  const status = statusMidtrans(jenis, body?.fraud_status)
  try {
    const hasil = await terapkanStatusTagihan(admin, {
      kodeBayar: orderId,
      status,
      pgRef: String(body?.transaction_id ?? '').trim() || null,
      mdrAktual: null, // Midtrans tidak mengirim MDR di notifikasi
      paidAt: String(body?.settlement_time || body?.transaction_time || '').trim() || null,
      sumber: 'webhook',
    })

    await tutupEvent(
      admin,
      eventId,
      `ok: ${hasil.aksi} (${hasil.status}${hasil.duplikat ? ', duplikat' : ''})`
    )

    return jawab({
      order_id: orderId,
      transaction_status: jenis,
      status,
      aksi: hasil.aksi,
      duplikat: Boolean(hasil.duplikat),
    })
  } catch (err: any) {
    console.error('webhook midtrans: gagal menerapkan status', orderId, err?.message || err)
    await tutupEvent(admin, eventId, 'galat: ' + String(err?.message || err).slice(0, 300))
    // 500 -> Midtrans mengulang; RPC idempoten jadi aman diproses lagi.
    return jawab({ error: 'Gagal memproses notifikasi.' }, 500)
  }
}
