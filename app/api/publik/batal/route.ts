// app/api/publik/batal/route.ts
// Membatalkan pesanan ONLINE yang BELUM dibayar + mengosongkan kursinya.
// Pesanan yang sudah dibayar tidak boleh dihapus (harus lewat menu Refund).

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { lepasKunciKursi } from '@/lib/segmen'
import { ambilPetaKode, kodeTiketCocok } from '@/lib/publikKode'

const BATAS = 30
const JENDELA = 10 * 60 * 1000

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-batal')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' }, { status: 429 })
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const ids = [...new Set(
    (Array.isArray(body?.ids) ? body.ids : [])
      .map((x: any) => String(x))
      .filter((x: string) => /^[0-9a-f-]{36}$/i.test(x))
  )] as string[]

  if (ids.length === 0 || ids.length > 20) {
    return NextResponse.json({ error: 'Daftar pesanan tidak valid.' }, { status: 400 })
  }

  // Bukti pemilik tiket: kode tiket wajib cocok dengan yang tersimpan.
  const petaKode = ambilPetaKode(body)

  const { data: rows, error: errRows } = await admin
    .from('pesanan')
    .select('id, status, kursi_id, is_balita, kode_tiket')
    .in('id', ids)

  if (errRows) {
    return NextResponse.json({ error: 'Gagal membaca pesanan: ' + errRows.message }, { status: 500 })
  }

  const semua = (rows || []) as any[]
  if (semua.length !== ids.length) {
    return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
  }
  if (!kodeTiketCocok(semua, petaKode)) {
    return NextResponse.json(
      { error: 'Kode tiket tidak cocok. Muat ulang halaman lalu coba lagi.' },
      { status: 403 }
    )
  }
  if (semua.some((r) => r.status === 'paid')) {
    return NextResponse.json(
      { error: 'Pesanan sudah dibayar. Hubungi petugas untuk proses refund.' },
      { status: 400 }
    )
  }

  const kursiIds = [...new Set(semua.filter((r) => !r.is_balita && r.kursi_id).map((r) => r.kursi_id))] as string[]

  const { error: errHapus } = await admin.from('pesanan').delete().in('id', semua.map((r) => r.id))
  if (errHapus) {
    return NextResponse.json({ error: 'Gagal membatalkan pesanan: ' + errHapus.message }, { status: 500 })
  }

  // Lepas kunci per potongan jalan supaya kursi bisa dijual lagi.
  await lepasKunciKursi(admin, semua.map((r) => r.id))

  if (kursiIds.length > 0) {
    const { error: errKursi } = await admin
      .from('kursi')
      .update({ status: 'kosong', waktu_hold: null })
      .in('id', kursiIds)
    if (errKursi && /waktu_hold/i.test(errKursi.message || '')) {
      await admin.from('kursi').update({ status: 'kosong' }).in('id', kursiIds)
    }
  }

  catatPermintaan(kunci, JENDELA)
  return NextResponse.json({ success: true })
}
