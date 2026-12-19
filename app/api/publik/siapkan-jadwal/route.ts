// app/api/publik/siapkan-jadwal/route.ts
// Halaman publik /pilih-jadwal butuh jadwal harian yang dibuat otomatis dari
// template. Dulu pembuatan ini dilakukan dari browser dengan kunci anon →
// sekarang dipindah ke server supaya pengunjung tidak punya hak tulis.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { beroperasiPada } from '@/lib/hari'
import { kunciRuteJadwal } from '@/lib/jadwalHarian'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'

// Region fungsi diatur di vercel.json -> "regions": ["sin1"] (Singapura, satu
// region dengan database) supaya tiap query cukup milidetik.

const BATAS = 60
const JENDELA = 10 * 60 * 1000

function tanggalValid(t: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(new Date(`${t}T00:00:00`).getTime())
}

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-siapkan-jadwal')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, { status: 429 })
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const tanggal = String(body.tanggal || '')
  const asal = String(body.rute_asal || '').trim()
  const tujuan = String(body.rute_tujuan || '').trim()
  const operatorId = String(body.operator_id || '').trim()

  if (!tanggalValid(tanggal) || !asal || !tujuan || asal.length > 80 || tujuan.length > 80) {
    return NextResponse.json({ error: 'Parameter jadwal tidak valid.' }, { status: 400 })
  }
  if (operatorId && !/^[0-9a-f-]{36}$/i.test(operatorId)) {
    return NextResponse.json({ error: 'Operator tidak valid.' }, { status: 400 })
  }

  try {
    let qTemplate = admin
      .from('template_jadwal')
      .select('*, kapal:kapal_id(kapasitas)')
      .eq('aktif', true)
      .eq('rute_asal', asal)
      .eq('rute_tujuan', tujuan)

    if (operatorId) qTemplate = qTemplate.eq('operator_id', operatorId)

    let qJadwal = admin
      .from('jadwal')
      .select('id, jam_berangkat, harga, kapal_id, status_jadwal')
      .eq('tanggal', tanggal)
      .eq('status', 'aktif')
      .eq('rute_asal', asal)
      .eq('rute_tujuan', tujuan)

    if (operatorId) qJadwal = qJadwal.eq('operator_id', operatorId)

    // Template & jadwal diambil BERSAMAAN: satu kali menunggu, bukan dua.
    const [{ data: templates, error: errTemplate }, { data: jadwalAwal }] = await Promise.all([
      qTemplate,
      qJadwal
    ])
    if (errTemplate) throw new Error('Gagal membaca template: ' + errTemplate.message)

    const templatesOperasi = (templates || []).filter((t: any) => beroperasiPada(tanggal, t.hari_operasi))
    if (templatesOperasi.length === 0) {
      return NextResponse.json({ success: true, dibuat: 0 })
    }

    let jadwalData = (jadwalAwal || []) as any[]

    const baru: any[] = []
    for (const t of templatesOperasi as any[]) {
      // Harga WAJIB dari Manajemen Jadwal (template_jadwal). Tanpa harga, jadwal tidak dibuat.
      const hargaTemplate = Number(t.harga)
      if (!(hargaTemplate > 0)) continue

      // Satu kapal + jam bisa punya beberapa tujuan, jadi kunci harus lengkap.
      const sudahAda = jadwalData.find(
        (j) => kunciRuteJadwal(j) === kunciRuteJadwal(t)
      )
      if (!sudahAda) {
        baru.push({
          kapal_id: t.kapal_id,
          rute_asal: t.rute_asal,
          rute_tujuan: t.rute_tujuan,
          tanggal,
          jam_berangkat: t.jam_berangkat,
          harga: hargaTemplate,
          status: 'aktif',
          status_jadwal: 'open',
          operator_id: operatorId || t.operator_id || null
        })
      }
    }

    if (baru.length > 0) {
      const { error: errInsert } = await admin.from('jadwal').upsert(baru, {
        onConflict: 'kapal_id,tanggal,jam_berangkat,rute_asal,rute_tujuan',
        ignoreDuplicates: true
      })
      if (errInsert) throw new Error('Gagal membuat jadwal: ' + errInsert.message)

      const { data: refreshed } = await qJadwal
      jadwalData = (refreshed || []) as any[]
    }

    // Buat kursi untuk jadwal yang belum punya kursi sama sekali.
    // Dulu: 1 query `kursi` + 1 query `kapal` PER jadwal. Sekarang: 1 query
    // gabungan untuk semua jadwal + 1 query kapal, jadi jumlah perjalanan
    // jaringan tidak lagi bertambah mengikuti banyaknya jadwal.
    const kursiBaru: any[] = []

    if (jadwalData.length > 0) {
      const idJadwal = jadwalData.map((j) => String(j.id))
      const { data: punyaKursi } = await admin
        .from('kursi')
        .select('jadwal_id')
        .in('jadwal_id', idJadwal)
      const sudahAdaKursi = new Set(
        ((punyaKursi || []) as { jadwal_id?: string | null }[]).map((k) => String(k.jadwal_id))
      )

      const kapasitasKapal = new Map<string, number>()
      for (const t of templatesOperasi as any[]) {
        const kap = Number(t?.kapal?.kapasitas || 0)
        if (kap > 0 && t?.kapal_id) kapasitasKapal.set(String(t.kapal_id), kap)
      }

      const perluKapasitas = [
        ...new Set(
          jadwalData
            .filter((j) => !sudahAdaKursi.has(String(j.id)))
            .map((j) => String(j.kapal_id || ''))
            .filter((id) => id && !kapasitasKapal.has(id))
        )
      ]
      if (perluKapasitas.length > 0) {
        const { data: kapalData } = await admin
          .from('kapal')
          .select('id, kapasitas')
          .in('id', perluKapasitas)
        ;((kapalData || []) as { id?: string | null; kapasitas?: number | null }[]).forEach((k) => {
          const kap = Number(k?.kapasitas || 0)
          if (kap > 0 && k?.id) kapasitasKapal.set(String(k.id), kap)
        })
      }

      for (const j of jadwalData) {
        if (sudahAdaKursi.has(String(j.id))) continue
        const kapasitas = kapasitasKapal.get(String(j.kapal_id || '')) || 0
        if (kapasitas <= 0) continue

        for (let i = 1; i <= Math.min(kapasitas, 500); i++) {
          kursiBaru.push({ jadwal_id: j.id, nomor_kursi: String(i), status: 'kosong' })
        }
      }
    }

    // Insert dipecah per 500 baris supaya isi permintaan tetap kecil.
    for (let mulai = 0; mulai < kursiBaru.length; mulai += 500) {
      const { error: errKursi } = await admin.from('kursi').insert(kursiBaru.slice(mulai, mulai + 500))
      if (errKursi) console.error('Gagal membuat kursi:', errKursi.message)
    }

    catatPermintaan(kunci, JENDELA)
    return NextResponse.json({ success: true, dibuat: baru.length, kursi: kursiBaru.length })
  } catch (err: any) {
    console.error('API siapkan-jadwal:', err)
    return NextResponse.json({ error: err?.message || 'Gagal menyiapkan jadwal.' }, { status: 500 })
  }
}
