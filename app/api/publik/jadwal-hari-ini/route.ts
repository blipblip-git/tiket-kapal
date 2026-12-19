// app/api/publik/jadwal-hari-ini/route.ts
// Ringkasan SEMUA rute untuk hari ini (WITA) untuk beranda pembeli.
//
// Sumber data:
//   1. template_jadwal  -> daftar rute + hari operasi (rute baru otomatis ikut,
//                          halaman tidak perlu diubah saat ada kapal baru).
//   2. jadwal           -> jam, kapal, status_jadwal ('open' / 'berangkat').
//
// Template yang beroperasi hari ini tetapi belum punya baris `jadwal` akan
// dibuatkan barisnya di sini (tanpa kursi). Kursi dibuat oleh
// /api/publik/siapkan-jadwal saat pembeli benar-benar mencari rute itu.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { beroperasiPada, gabungHariOperasi, type NamaHari } from '@/lib/hari'
import { jamPendek, kunciRuteJadwal } from '@/lib/jadwalHarian'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { petaFeeOnline } from '@/lib/feePenyewa'
import type { SupabaseClient } from '@supabase/supabase-js'

// Region fungsi diatur di vercel.json -> "regions": ["sin1"] (Singapura, satu
// region dengan database) supaya tiap query cukup milidetik, bukan ratusan
// milidetik lintas benua. `preferredRegion` sudah deprecated di Next 16.

const BATAS = 120
const JENDELA = 10 * 60 * 1000

const KOLOM_JADWAL =
  'id, kapal_id, rute_asal, rute_tujuan, jam_berangkat, harga, status_jadwal, operator_id'

type BarisJadwal = {
  id: string
  kapal_id: string | null
  rute_asal: string | null
  rute_tujuan: string | null
  jam_berangkat: string | null
  harga: number | string | null
  status_jadwal: string | null
  operator_id: string | null
}

type JadwalRingkas = {
  id: string
  nama_kapal: string
  jam_berangkat: string
  /** Harga yang DIBAYAR pembeli online (harga tiket + biaya admin penyewa). */
  harga: number
  status_jadwal: string
}

type RuteRingkas = {
  asal: string
  tujuan: string
  /** Hari operasi arah ini (dari template) -> dipakai saat arah tidak jalan hari ini. */
  hari_operasi: NamaHari[]
  jadwal: JadwalRingkas[]
}

type TemplateRingkas = {
  kapal_id: string | null
  rute_asal: string | null
  rute_tujuan: string | null
  jam_berangkat: string | null
  harga: number | string | null
  hari_operasi: string[] | null
  operator_id: string | null
}

/** Tanggal hari ini menurut WITA (UTC+8), bukan zona waktu server. */
function tanggalHariIniWita(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/**
 * Kunci satu ARAH rute (bukan pasangan): huruf kecil + spasi dirapikan supaya
 * "Tanjung Batu" dan "tanjung  batu" dianggap sama. String kosong kalau asal
 * atau tujuan tidak lengkap.
 */
function kunciArah(asal: string | null | undefined, tujuan: string | null | undefined): string {
  const a = String(asal || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const t = String(tujuan || '').trim().toLowerCase().replace(/\s+/g, ' ')
  return a && t ? `${a}|${t}` : ''
}

/** Kunci PASANGAN rute (dua arah dianggap satu kartu). */
function kunciPasangan(asal: string, tujuan: string): string {
  return [asal.trim().toLowerCase(), tujuan.trim().toLowerCase()].sort().join('|')
}

async function ambilJadwal(admin: SupabaseClient, tanggal: string): Promise<BarisJadwal[]> {
  const { data } = await admin
    .from('jadwal')
    .select(KOLOM_JADWAL)
    .eq('tanggal', tanggal)
    .eq('status', 'aktif')

  return (data || []) as unknown as BarisJadwal[]
}

export async function GET(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-jadwal-hari-ini')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, { status: 429 })
  }

  const tanggal = tanggalHariIniWita()

  try {
    // 1. Semua template aktif, lalu saring yang beroperasi hari ini.
    //    Template & jadwal diambil BERSAMAAN (dua request database sekaligus,
    //    bukan dua kali menunggu) supaya jawaban API lebih cepat.
    const [templateRes, jadwalAwal] = await Promise.all([
      admin
        .from('template_jadwal')
        .select('kapal_id, rute_asal, rute_tujuan, jam_berangkat, harga, hari_operasi, operator_id')
        .eq('aktif', true),
      ambilJadwal(admin, tanggal)
    ])

    const { data: templateData, error: errTemplate } = templateRes

    if (errTemplate) throw new Error('Gagal membaca template jadwal: ' + errTemplate.message)

    // Template aktif yang benar-benar bisa dijual (harga > 0 dan punya kapal).
    const semuaTemplate = ((templateData || []) as unknown as TemplateRingkas[]).filter(
      (t) => Number(t.harga) > 0 && t.kapal_id
    )

    const templatesOperasi = semuaTemplate.filter((t) =>
      beroperasiPada(tanggal, t.hari_operasi)
    )

    // Hari operasi per ARAH rute (dari template). Dipakai untuk menjelaskan ke
    // pembeli kenapa satu arah tidak ada kapal hari ini (mis. Tanjung Batu -
    // Tarakan hanya Selasa/Kamis/Sabtu).
    const daftarHariArah = new Map<string, (string[] | null)[]>()
    const hargaTemplate = new Map<string, number>()

    for (const t of semuaTemplate) {
      hargaTemplate.set(kunciRuteJadwal(t), Number(t.harga))
      const kunci = kunciArah(t.rute_asal, t.rute_tujuan)
      if (!kunci) continue
      const daftar = daftarHariArah.get(kunci) || []
      daftar.push(t.hari_operasi)
      daftarHariArah.set(kunci, daftar)
    }

    const hariArah = (asal: string, tujuan: string): NamaHari[] => {
      const daftar = daftarHariArah.get(kunciArah(asal, tujuan))
      return daftar ? gabungHariOperasi(daftar) : []
    }

    // 2. Jadwal yang sudah ada hari ini. HANYA yang masih punya template aktif
    //    (dan berharga) pada tanggal ini: baris yatim dari template yang sudah
    //    dihapus tidak boleh muncul lagi di beranda pembeli.
    const kunciTemplate = new Set(
      templatesOperasi.filter((t) => t.kapal_id).map((t) => kunciRuteJadwal(t))
    )
    const hanyaBertemplate = (rows: BarisJadwal[]) =>
      rows.filter((j) => kunciTemplate.has(kunciRuteJadwal(j)))

    let baris = hanyaBertemplate(jadwalAwal)

    // 3. Lengkapi jadwal yang belum dibuat (tanpa kursi).
    const kunciAda = new Set(baris.map((j) => kunciRuteJadwal(j)))
    const baru: Array<Record<string, unknown>> = []

    for (const t of templatesOperasi) {
      if (!t.kapal_id) continue
      const k = kunciRuteJadwal(t)
      if (kunciAda.has(k)) continue
      kunciAda.add(k)

      baru.push({
        kapal_id: t.kapal_id,
        rute_asal: t.rute_asal,
        rute_tujuan: t.rute_tujuan,
        tanggal,
        jam_berangkat: t.jam_berangkat,
        harga: Number(t.harga),
        status: 'aktif',
        status_jadwal: 'open',
        operator_id: t.operator_id || null
      })
    }

    if (baru.length > 0) {
      const { error: errInsert } = await admin.from('jadwal').upsert(baru, {
        onConflict: 'kapal_id,tanggal,jam_berangkat,rute_asal,rute_tujuan',
        ignoreDuplicates: true
      })
      if (errInsert) {
        console.warn('[jadwal-hari-ini] gagal melengkapi jadwal:', errInsert.message)
      } else {
        baris = hanyaBertemplate(await ambilJadwal(admin, tanggal))
      }
    }

    // 4 & 5. Nama kapal + biaya admin online per penyewa diambil BERSAMAAN
    // (sama dengan yang ditagih /pilih-jadwal & /api/publik/pesan):
    // harga tampil = harga tiket + fee online penyewa.
    const kapalIds = [...new Set(baris.map((j) => j.kapal_id).filter(Boolean) as string[])]
    const kapalMap = new Map<string, string>()
    const [kapalData, petaFee] = await Promise.all([
      kapalIds.length > 0
        ? admin
            .from('kapal')
            .select('id, nama')
            .in('id', kapalIds)
            .then((r) => (r.data || []) as { id?: string | null; nama?: string | null }[])
        : Promise.resolve([] as { id?: string | null; nama?: string | null }[]),
      petaFeeOnline(
        baris.map((j) => j.operator_id),
        admin
      )
    ])
    kapalData.forEach((k) => {
      kapalMap.set(String(k.id), String(k.nama || '').trim() || '-')
    })

    // 6. Kelompokkan per arah rute, buang duplikat kapal+jam.
    const peta = new Map<string, RuteRingkas>()
    const sudahTampil = new Set<string>()

    for (const j of baris) {
      const asal = String(j.rute_asal || '').trim()
      const tujuan = String(j.rute_tujuan || '').trim()
      if (!asal || !tujuan) continue

      const kunciRute = `${asal}|${tujuan}`
      const kunciBaris = `${kunciRute}|${j.kapal_id}|${jamPendek(j.jam_berangkat)}`
      if (sudahTampil.has(kunciBaris)) continue
      sudahTampil.add(kunciBaris)

      if (!peta.has(kunciRute)) {
        peta.set(kunciRute, { asal, tujuan, hari_operasi: hariArah(asal, tujuan), jadwal: [] })
      }

      // Harga baris `jadwal` otoritatif; kalau kosong (DB lama) pakai harga
      // template yang cocok. Biaya admin online ditambahkan di atasnya.
      const hargaTiket =
        Number(j.harga) > 0 ? Number(j.harga) : hargaTemplate.get(kunciRuteJadwal(j)) || 0
      const fee = petaFee[String(j.operator_id || '')] || 0

      peta.get(kunciRute)!.jadwal.push({
        id: String(j.id),
        nama_kapal: kapalMap.get(String(j.kapal_id)) || '-',
        jam_berangkat: jamPendek(j.jam_berangkat),
        harga: Math.round(hargaTiket + fee),
        status_jadwal: String(j.status_jadwal || 'open')
      })
    }

    // 7. Arah kebalikan yang template-nya aktif tapi TIDAK beroperasi hari ini
    //    tetap dikirim (jadwal kosong + hari_operasi) supaya halaman bisa
    //    menjelaskan "beroperasi Selasa, Kamis, Sabtu" saat arah diputar.
    const pasanganTampil = new Set(
      [...peta.values()].map((r) => kunciPasangan(r.asal, r.tujuan))
    )

    for (const t of semuaTemplate) {
      const asal = String(t.rute_asal || '').trim()
      const tujuan = String(t.rute_tujuan || '').trim()
      if (!asal || !tujuan) continue

      const kunciRute = `${asal}|${tujuan}`
      if (peta.has(kunciRute)) continue
      if (!pasanganTampil.has(kunciPasangan(asal, tujuan))) continue
      if (beroperasiPada(tanggal, t.hari_operasi)) continue

      peta.set(kunciRute, { asal, tujuan, hari_operasi: hariArah(asal, tujuan), jadwal: [] })
    }

    const rute = [...peta.values()]
      .map((r) => ({
        ...r,
        jadwal: r.jadwal.sort(
          (a, b) =>
            a.jam_berangkat.localeCompare(b.jam_berangkat) ||
            a.nama_kapal.localeCompare(b.nama_kapal)
        )
      }))
      .sort((a, b) => a.asal.localeCompare(b.asal) || a.tujuan.localeCompare(b.tujuan))

    catatPermintaan(kunci, JENDELA)

    // CACHE DI TEPI JARINGAN (Vercel CDN) — 30 detik.
    //
    // Isi jawaban ini sama untuk SEMUA pengunjung (tidak ada data pribadi), jadi
    // aman disajikan ulang tanpa menyentuh database. Efeknya: halaman publik
    // /jadwal-kapal yang dibuka berulang kali — atau 100 pembeli dalam 1 menit —
    // tidak lagi berarti 100 kali query template + jadwal + kapal.
    //   s-maxage=30             -> CDN menyimpan 30 detik
    //   stale-while-revalidate  -> selama CDN menyegarkan data, pembeli tetap
    //                              dapat jawaban lama (cepat) sampai 2 menit.
    // Endpoint TULIS (siapkan-jadwal / pesan / bayar / batal) sengaja TIDAK
    // diberi header ini: kursi & pesanan harus selalu segar.
    return NextResponse.json(
      { tanggal, rute },
      { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } }
    )
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'Gagal memuat jadwal hari ini.'
    console.error('API jadwal-hari-ini:', err)
    return NextResponse.json({ error: pesan }, { status: 500 })
  }
}

