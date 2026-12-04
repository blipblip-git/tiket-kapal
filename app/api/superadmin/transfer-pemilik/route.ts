// app/api/superadmin/transfer-pemilik/route.ts
// ==================== TRANSFER KE PEMILIK (PER PT) ====================
//
// Alur uangnya (lihat supabase/wadah-kapal.sql):
//   1. wadah kapal ditutup per kapal/tanggal -> status 'dihitung'
//   2. semua wadah 'dihitung' milik SATU PT digabung jadi SATU transfer
//      (biaya transfer bank Rp3.000 tidak dikali jumlah kapal)
//   3. transfer dicatat bukti/statusnya ('menunggu' -> 'dikirim' -> 'selesai'
//      atau 'gagal'); saat 'selesai' semua wadah di dalamnya jadi 'selesai',
//      saat 'gagal' wadah dikembalikan jadi 'dibatalkan' agar bisa disiapkan ulang.
//
// Semua penulisan lewat RPC `siapkan_transfer_pemilik` + satu UPDATE terkendali
// di lib/payment/wadah.ts; tidak ada perhitungan uang di sisi browser.

import { NextResponse } from 'next/server'
import { uuidValid, wajibSuperadmin } from '@/lib/serverAuth'
import { daftarSiapTransfer, siapkanTransferPemilik, tandaiTransferPemilik } from '@/lib/payment/wadah'

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/
const STATUS_SAH = ['menunggu', 'dikirim', 'selesai', 'gagal'] as const
type StatusTransfer = (typeof STATUS_SAH)[number]

function bacaRentang(url: URL): { dari: string; sampai: string } | { error: string } {
  const dari = (url.searchParams.get('dari') || '').trim()
  const sampai = (url.searchParams.get('sampai') || '').trim()

  if (!POLA_TANGGAL.test(dari) || !POLA_TANGGAL.test(sampai)) {
    return { error: 'Tanggal "dari" dan "sampai" wajib diisi (format YYYY-MM-DD).' }
  }
  if (dari > sampai) {
    return { error: 'Tanggal "dari" tidak boleh melewati tanggal "sampai".' }
  }
  return { dari, sampai }
}

function teksAtauNull(nilai: unknown): string | null {
  const teks = typeof nilai === 'string' ? nilai.trim() : ''
  return teks ? teks : null
}

// ---------- BACA: PT yang siap ditransfer + daftar transfer ----------
export async function GET(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin } = auth

    const rentang = bacaRentang(new URL(request.url))
    if ('error' in rentang) {
      return NextResponse.json({ error: rentang.error }, { status: 400 })
    }

    const siapTransfer = await daftarSiapTransfer(admin, rentang)

    // Transfer yang PERIODENYA bersinggungan dengan rentang tanggal layar
    // (bukan hanya yang dibuat pada rentang itu) — supaya transfer lama yang
    // belum selesai tetap kelihatan dan bisa ditandai.
    const { data: transfer, error: errorTransfer } = await admin
      .from('transfer_pemilik')
      .select(
        'id, operator_id, nama_pt, periode_dari, periode_sampai, jumlah_kapal, nominal, rekening_id, bank_kode, nomor_rekening, nama_rekening, status, pg_ref, bukti_url, catatan, dibuat_at, dikirim_at'
      )
      .gte('periode_sampai', rentang.dari)
      .lte('periode_dari', rentang.sampai)
      .order('dibuat_at', { ascending: false })
      .limit(200)

    if (errorTransfer) {
      return NextResponse.json(
        { error: 'Gagal membaca transfer: ' + errorTransfer.message },
        { status: 500 }
      )
    }

    const daftarTransfer = (transfer || []) as Array<Record<string, unknown> & { id: string }>
    const ids = daftarTransfer.map((t) => t.id)

    // Rincian wadah kapal di dalam tiap transfer. Kolomnya dibaca LANGSUNG dari
    // `transfer_pemilik_item` (tabel ini sudah menyimpan nama_kapal/tanggal/nominal
    // saat transfer disiapkan) — tanpa join, jadi tidak bergantung pada nama
    // relasi PostgREST dan tetap benar walau data closing berubah kemudian.
    let item: Array<Record<string, unknown>> = []
    if (ids.length > 0) {
      const { data: itemData, error: errorItem } = await admin
        .from('transfer_pemilik_item')
        .select('transfer_id, closing_kapal_id, nominal, tanggal, nama_kapal')
        .in('transfer_id', ids)

      if (errorItem) {
        return NextResponse.json(
          { error: 'Gagal membaca rincian transfer: ' + errorItem.message },
          { status: 500 }
        )
      }
      item = (itemData || []) as Array<Record<string, unknown>>
    }

    return NextResponse.json({ ...rentang, siapTransfer, transfer: daftarTransfer, item })
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal memuat transfer.'
    console.error('API transfer pemilik:', err)
    return NextResponse.json({ error: pesan }, { status: 500 })
  }
}

// ---------- TULIS: siapkan satu transfer untuk satu PT ----------
export async function POST(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin, profile } = auth

    const body = (await request.json().catch(() => null)) as
      | { operatorId?: string; dari?: string; sampai?: string }
      | null

    const operatorId = String(body?.operatorId || '').trim()
    const dari = String(body?.dari || '').trim()
    const sampai = String(body?.sampai || '').trim()

    if (!uuidValid(operatorId)) {
      return NextResponse.json({ error: 'ID PT/pemilik tidak valid.' }, { status: 400 })
    }
    if (!POLA_TANGGAL.test(dari) || !POLA_TANGGAL.test(sampai) || dari > sampai) {
      return NextResponse.json({ error: 'Rentang tanggal tidak valid.' }, { status: 400 })
    }

    const transfer = await siapkanTransferPemilik(admin, {
      operatorId,
      dari,
      sampai,
      oleh: profile.id,
    })

    return NextResponse.json({
      success: true,
      message:
        `Transfer untuk ${transfer.nama_pt || 'PT'} dibuat: Rp ` +
        `${Number(transfer.nominal || 0).toLocaleString('id-ID')} ke ${transfer.bank_kode || ''} ` +
        `${transfer.nomor_rekening || ''}.`.trim(),
      transfer,
    })
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal menyiapkan transfer.'
    console.error('API transfer pemilik POST:', err)
    // 400: mis. "PT X belum punya rekening bank berstatus aktif" atau
    // "Tidak ada wadah kapal yang siap ditransfer" — kondisi wajar, bukan crash.
    return NextResponse.json({ error: pesan }, { status: 400 })
  }
}

// ---------- TULIS: catat bukti / ubah status transfer ----------
export async function PATCH(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin } = auth

    const body = (await request.json().catch(() => null)) as
      | { transferId?: string; status?: string; buktiUrl?: string; pgRef?: string; catatan?: string }
      | null

    const transferId = String(body?.transferId || '').trim()
    const status = String(body?.status || 'dikirim').trim().toLowerCase() as StatusTransfer

    if (!uuidValid(transferId)) {
      return NextResponse.json({ error: 'ID transfer tidak valid.' }, { status: 400 })
    }
    if (!STATUS_SAH.includes(status)) {
      return NextResponse.json(
        { error: `Status harus salah satu dari: ${STATUS_SAH.join(', ')}.` },
        { status: 400 }
      )
    }

    // Pastikan transfernya benar-benar ada (pesan jelas, bukan "0 baris berubah").
    const { data: ada, error: errorCari } = await admin
      .from('transfer_pemilik')
      .select('id')
      .eq('id', transferId)
      .maybeSingle()

    if (errorCari) {
      return NextResponse.json(
        { error: 'Gagal memeriksa transfer: ' + errorCari.message },
        { status: 500 }
      )
    }
    if (!ada) {
      return NextResponse.json({ error: 'Transfer tidak ditemukan.' }, { status: 404 })
    }

    await tandaiTransferPemilik(admin, {
      transferId,
      status,
      buktiUrl: teksAtauNull(body?.buktiUrl),
      pgRef: teksAtauNull(body?.pgRef),
      catatan: teksAtauNull(body?.catatan),
    })

    return NextResponse.json({ success: true, message: `Status transfer diperbarui: ${status}.` })
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal memperbarui transfer.'
    console.error('API transfer pemilik PATCH:', err)
    return NextResponse.json({ error: pesan }, { status: 500 })
  }
}
