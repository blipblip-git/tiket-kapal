// app/api/superadmin/wadah/route.ts
// ==================== WADAH DANA PER KAPAL ====================
//
// Sumber angka: view `v_wadah_kapal` / `v_wadah_pemilik` di
// supabase/wadah-kapal.sql (dihitung dari `tagihan` + `tagihan_split` yang
// berstatus 'paid'). Satu baris = satu KAPAL pada satu TANGGAL, karena closing
// memang mengikuti jadwal kapal.
//
// Kenapa lewat API server (bukan langsung dari browser):
//  • Aksi "tutup wadah" hanya boleh Superadmin (policy `closing_kapal_kelola`).
//    Di server gerbangnya satu dan jelas: wajibSuperadmin().
//  • Penulisan memakai RPC atomik `tutup_wadah_kapal` — tidak ada UPDATE/DELETE
//    langsung dari aplikasi, jadi satu wadah tidak mungkin tertutup dua kali
//    atau kehilangan jejak siapa yang menutup.

import { NextResponse } from 'next/server'
import { uuidValid, wajibSuperadmin } from '@/lib/serverAuth'
import { daftarSiapTransfer, daftarWadahKapal, tutupWadahKapal } from '@/lib/payment/wadah'

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/

/**
 * Rentang tanggal WAJIB diisi & sah.
 * Tanpa batas ini, satu salah ketik (mis. tahun 2025 -> 2015) bisa menarik
 * puluhan ribu baris dan membuat halaman menggantung.
 */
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

// ---------- BACA: daftar wadah kapal + rekap PT + status closing ----------
export async function GET(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin } = auth

    const rentang = bacaRentang(new URL(request.url))
    if ('error' in rentang) {
      return NextResponse.json({ error: rentang.error }, { status: 400 })
    }

    // Wadah per kapal (baris tabel) + antrean PT yang siap ditransfer.
    // Rekap per PT (v_wadah_pemilik) tidak dikirim ke halaman ini: halaman
    // Transfer Pemilik memakai daftarSiapTransfer yang sudah menjumlahkan per PT.
    const [wadahKapal, siapTransfer] = await Promise.all([
      daftarWadahKapal(admin, rentang),
      daftarSiapTransfer(admin, rentang),
    ])

    // Status closing per (kapal, tanggal): dipakai halaman untuk menandai wadah
    // mana yang sudah ditutup / sudah ditransfer / masih perlu ditutup.
    const { data: closing, error: errorClosing } = await admin
      .from('closing_kapal')
      .select(
        'id, kapal_id, tanggal, status, rekening_id, bukti_url, catatan, ditutup_at, ditransfer_at, jumlah_tagihan, jumlah_tiket, bagian_pemilik'
      )
      .gte('tanggal', rentang.dari)
      .lte('tanggal', rentang.sampai)
      .order('tanggal', { ascending: true })

    if (errorClosing) {
      return NextResponse.json(
        { error: 'Gagal membaca status closing: ' + errorClosing.message },
        { status: 500 }
      )
    }

    return NextResponse.json({
      ...rentang,
      wadahKapal,
      siapTransfer,
      closing: closing || [],
    })
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal memuat wadah.'
    console.error('API wadah:', err)
    return NextResponse.json({ error: pesan }, { status: 500 })
  }
}

// ---------- TULIS: tutup wadah satu kapal pada satu tanggal ----------
export async function POST(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin, profile } = auth

    const body = (await request.json().catch(() => null)) as
      | { kapalId?: string; tanggal?: string }
      | null

    const kapalId = String(body?.kapalId || '').trim()
    const tanggal = String(body?.tanggal || '').trim()

    if (!uuidValid(kapalId)) {
      return NextResponse.json({ error: 'ID kapal tidak valid.' }, { status: 400 })
    }
    if (!POLA_TANGGAL.test(tanggal)) {
      return NextResponse.json({ error: 'Tanggal tidak valid (format YYYY-MM-DD).' }, { status: 400 })
    }

    const wadah = await tutupWadahKapal(admin, { kapalId, tanggal, oleh: profile.id })

    return NextResponse.json({
      success: true,
      message: `Wadah ${wadah.nama_kapal || 'kapal'} ${tanggal} ditutup: Rp ${Number(
        wadah.bagian_pemilik || 0
      ).toLocaleString('id-ID')} untuk pemilik.`,
      wadah,
    })
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal menutup wadah.'
    console.error('API wadah POST:', err)
    // 400 (bukan 500): pesan seperti "tidak ada tagihan lunas pada tanggal itu"
    // adalah kondisi wajar yang harus dibaca pengguna, bukan kerusakan server.
    return NextResponse.json({ error: pesan }, { status: 400 })
  }
}
