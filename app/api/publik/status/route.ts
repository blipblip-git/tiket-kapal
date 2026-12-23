// app/api/publik/status/route.ts
// Cek status pembayaran satu transaksi (dipakai halaman /pembayaran untuk
// polling). Membaca DATABASE saja — bukan Midtrans — supaya hemat kuota dan
// tidak kena rate limit gateway walau halaman terbuka lama.
//
// Kepemilikan dibuktikan dengan KODE TIKET (lib/publikKode.ts): ID pesanan di
// URL bisa ditebak orang lain, kode tiket hanya dipegang pembeli.
//
// Pemakaian:
//   GET /api/publik/status?pesanan=<uuid>&kode=<kode_tiket>
//   GET /api/publik/status?pesanan=<uuid>&kode=<kode_tiket>&cek=1
//     cek=1 -> tanya gateway (kalau tagihan masih pending) lalu simpan hasilnya.
//              Dipakai tester yang belum bisa menerima webhook publik; halaman
//              pembayaran memanggilnya sesekali, bukan setiap polling.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { kodeTiketCocok } from '@/lib/publikKode'
import { ambilKanalMidtrans } from '@/lib/payment/kanal'
import { gatewaySiap } from '@/lib/payment/gerbang'
import { ambilPaymentProvider } from '@/lib/payment'
import { terapkanStatusTagihan } from '@/lib/payment/notifikasi'

const BATAS = 600
const JENDELA = 10 * 60 * 1000

const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Kolom pesanan yang boleh dibaca route ini (kode_tiket TIDAK ikut dikirim). */
const KOLOM_GRUP = 'id, grup_transaksi_id, status, waktu_expired, tagihan_id, nama_penumpang, is_balita'

type BarisPesanan = {
  id: string
  grup_transaksi_id?: string | null
  kode_tiket?: string | null
  status?: string | null
  waktu_expired?: string | null
  tagihan_id?: string | null
  nama_penumpang?: string | null
  is_balita?: boolean | null
}

function tidakDitemukan() {
  return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
}

export async function GET(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-status')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' },
      { status: 429 }
    )
  }

  const url = new URL(request.url)
  const id = String(url.searchParams.get('pesanan') || '').trim()
  const kode = String(url.searchParams.get('kode') || '').trim()
  const mintaCek = ['1', 'true', 'ya'].includes(
    String(url.searchParams.get('cek') || '').trim().toLowerCase()
  )

  if (!POLA_UUID.test(id) || !kode) {
    return NextResponse.json(
      { error: 'Permintaan tidak lengkap: butuh ?pesanan=<id>&kode=<kode tiket>.' },
      { status: 400 }
    )
  }

  const { data: utama, error: errUtama } = await admin
    .from('pesanan')
    .select(`${KOLOM_GRUP}, kode_tiket`)
    .eq('id', id)
    .maybeSingle()

  if (errUtama) {
    return NextResponse.json({ error: 'Gagal membaca pesanan: ' + errUtama.message }, { status: 500 })
  }
  if (!utama) return tidakDitemukan()

  const barisUtama = utama as unknown as BarisPesanan
  if (!kodeTiketCocok([barisUtama], { [id]: kode })) {
    return NextResponse.json(
      { error: 'Kode tiket tidak cocok. Muat ulang halaman lalu coba lagi.' },
      { status: 403 }
    )
  }

  // Semua pesanan dalam satu transaksi (grup_transaksi_id) supaya halaman
  // pembayaran tahu siapa saja yang sudah lunas.
  let grup: BarisPesanan[] = [barisUtama]
  if (barisUtama.grup_transaksi_id) {
    const { data: saudara, error: errSaudara } = await admin
      .from('pesanan')
      .select(KOLOM_GRUP)
      .eq('grup_transaksi_id', barisUtama.grup_transaksi_id)
    if (errSaudara) {
      return NextResponse.json({ error: 'Gagal membaca pesanan: ' + errSaudara.message }, { status: 500 })
    }
    if (saudara && saudara.length > 0) grup = saudara as unknown as BarisPesanan[]
  }

  const tagihanIds = [...new Set(grup.map((r) => String(r.tagihan_id || '')).filter(Boolean))]
  let tagihan: Record<string, any> | null = null
  if (tagihanIds.length > 0) {
    // select('*') supaya tetap jalan di database yang belum punya kolom Midtrans.
    const { data: barisTagihan, error: errTagihan } = await admin
      .from('tagihan')
      .select('*')
      .in('id', tagihanIds)
      .order('created_at', { ascending: false })
      .limit(1)
    if (!errTagihan && barisTagihan && barisTagihan.length > 0) {
      tagihan = barisTagihan[0] as Record<string, any>
    }
  }

  // Rekonsiliasi manual (?cek=1): tanya langsung ke gateway kalau tagihan masih
  // pending. Dipakai tester yang belum bisa menerima webhook publik; halaman
  // pembayaran memanggilnya sesekali, bukan setiap polling.
  if (mintaCek && tagihan && String(tagihan.status) === 'pending' && gatewaySiap()) {
    try {
      const provider = ambilPaymentProvider(String(tagihan.pg_provider || ''))
      if (provider.otomatis) {
        const kabar = await provider.cekStatus(String(tagihan.kode_bayar))
        if (kabar.status !== 'pending') {
          await terapkanStatusTagihan(admin, {
            kodeBayar: String(tagihan.kode_bayar),
            status: kabar.status,
            pgRef: kabar.pgRef || null,
            mdrAktual: kabar.mdrAktual ?? null,
            paidAt: kabar.paidAt || null,
            sumber: 'cek-status',
          })
          const { data: segar } = await admin
            .from('tagihan')
            .select('*')
            .eq('id', tagihan.id)
            .maybeSingle()
          if (segar) tagihan = segar as Record<string, any>

          const { data: grupBaru } = await admin
            .from('pesanan')
            .select(KOLOM_GRUP)
            .in(
              'id',
              grup.map((r) => r.id)
            )
          if (grupBaru && grupBaru.length > 0) grup = grupBaru as unknown as BarisPesanan[]
        }
      }
    } catch (err: any) {
      console.warn('publik/status: cek ke gateway gagal:', err?.message || err)
    }
  }

  const semuaLunas = grup.length > 0 && grup.every((r) => String(r.status || '') === 'paid')
  const statusTagihan = tagihan ? String(tagihan.status || '') : ''

  const waktuTeks = String(barisUtama.waktu_expired || tagihan?.expired_at || '')
  const waktuMs = waktuTeks ? new Date(waktuTeks).getTime() : NaN
  const kedaluwarsa = Number.isFinite(waktuMs) && waktuMs < Date.now()
  const detikTersisa = Number.isFinite(waktuMs) ? Math.max(0, Math.floor((waktuMs - Date.now()) / 1000)) : 0

  const semuaBatal = grup.length > 0 && grup.every((r) => String(r.status || '') === 'batal')

  let status = 'pending'
  if (semuaLunas || statusTagihan === 'paid') status = 'paid'
  else if (statusTagihan) status = statusTagihan
  else if (semuaBatal) status = 'batal'
  else if (kedaluwarsa) status = 'expired'

  const kanal = tagihan ? ambilKanalMidtrans(String(tagihan.pg_channel || '')) : null

  const infoTagihan = tagihan
    ? {
        id: tagihan.id,
        kode_bayar: tagihan.kode_bayar,
        status: tagihan.status,
        pg_provider: tagihan.pg_provider,
        is_test: Boolean(tagihan.is_test),
        metode_kode: tagihan.metode_kode,
        kanal: tagihan.pg_channel || null,
        nama_kanal: kanal?.nama || null,
        tipe_kanal: kanal?.tipe || null,
        payment_type: tagihan.payment_type || null,
        va_bank: tagihan.va_bank || null,
        va_nomor: tagihan.va_nomor || null,
        bill_key: tagihan.bill_key || null,
        biller_code: tagihan.biller_code || null,
        qr_string: tagihan.qr_string || null,
        qr_url: tagihan.qr_url || null,
        deeplink_url: tagihan.deeplink_url || null,
        instruksi: tagihan.instruksi || null,
        dasar: Number(tagihan.dasar || 0),
        biaya_layanan: Number(tagihan.biaya_layanan || 0),
        total_tagih: Number(tagihan.total_tagih || 0),
        expired_at: tagihan.expired_at || null,
        paid_at: tagihan.paid_at || null,
      }
    : null

  catatPermintaan(kunci, JENDELA)

  return NextResponse.json(
    {
      status,
      kedaluwarsa,
      detik_tersisa: detikTersisa,
      waktu_expired: waktuTeks || null,
      grup_transaksi_id: barisUtama.grup_transaksi_id || null,
      pesanan: grup.map((r) => ({
        id: r.id,
        status: r.status || 'pending',
        nama_penumpang: r.nama_penumpang || '',
        is_balita: Boolean(r.is_balita),
      })),
      tagihan: infoTagihan,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
