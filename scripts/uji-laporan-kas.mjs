#!/usr/bin/env node
/**
 * Uji IDENTITAS laporan KAS pada data nyata (docs/RENCANA-LAPORAN-KAS.md, C2).
 *
 *   node scripts/uji-laporan-kas.mjs             # REAL (BACA SAJA)
 *   node scripts/uji-laporan-kas.mjs --demo      # DEMO   (BACA SAJA)
 *   node scripts/uji-laporan-kas.mjs --hari=14   # jendela tanggal yang diuji
 *
 * Yang diperiksa (tidak mengubah data sama sekali):
 *   1. Identitas per tanggal, pesan yang dilihat pemilik di kartu Kas & Pendapatan
 *      (BASIS HARGA TIKET di kedua sisi):
 *        nilai tiket − diakui = carryOut + carryLampau − carryIn − dibayar setelah tanggal
 *   2. Data cacat: pesanan `paid` tanpa `waktu_bayar` atau tanpa baris `jadwal`.
 *   3. Saldo belum jatuh tempo: bucket D+1…D+30 + '>D+30' harus sama dengan
 *      total semua tiket yang keberangkatannya setelah hari ini (tidak ada yang hilang).
 *
 * Rumus di bawah SENGAJA mengulang aturan lib/laporanKas.ts: kas = `waktu_bayar`
 * pada hari WITA (+08:00), nilai tiket = `jadwal.harga`, balita = 0,
 * total (uang nyata) = `total_bayar` bila > 0 kalau tidak `harga + biaya_layanan`
 * (tiket BALITA yang punya `total_bayar` ikut dihitung uangnya).
 * Kalau aturan itu berubah, ubah juga di sini — maksud skrip ini membandingkan
 * angka DATABASE dengan rumus yang dipakai UI, bukan memanggil UI-nya.
 *
 * Butuh Node >= 22.18 (impor ./lib/hariIni.ts langsung, type stripping bawaan).
 * Keluar dengan kode 1 bila ada pemeriksaan yang tidak cocok.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { OFFSET_WITA, ZONA_WITA, tanggalWITA } from '../lib/hariIni.ts'

const AKAR = path.join(import.meta.dirname, '..')
const BATAS_WAKTU = 20000
const UKURAN = 1000
const MAKS_HALAMAN = 200
const JENDELA_DEFAULT = 30
const JENDELA_SALDO = 30

const argumen = process.argv.slice(2)
const modeDemo = argumen.includes('--demo')
const argHari = argumen.find((a) => a.startsWith('--hari='))
const jendelaMentah = Number(argHari ? argHari.split('=')[1] : JENDELA_DEFAULT)
const JENDELA_HARI = Math.max(1, Math.min(200, Number.isFinite(jendelaMentah) ? jendelaMentah : JENDELA_DEFAULT))

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = String(dapat) === String(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${dapat}` + (ok ? '' : ` (harap ${harap})`)
  )
}

function bacaDotEnv(teks) {
  const hasil = {}
  for (const baris of teks.split(/\r?\n/)) {
    const cocok = baris.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!cocok) continue
    let nilai = cocok[2].trim()
    if ((nilai.startsWith('"') && nilai.endsWith('"')) || (nilai.startsWith("'") && nilai.endsWith("'"))) {
      nilai = nilai.slice(1, -1)
    }
    hasil[cocok[1]] = nilai
  }
  return hasil
}

async function bacaEnv(namaFile) {
  try {
    return bacaDotEnv(await readFile(path.join(AKAR, namaFile), 'utf8'))
  } catch {
    return {}
  }
}

async function konfigurasi() {
  const produksi = await bacaEnv('.env.production.local')
  const lokal = await bacaEnv('.env.local')

  if (modeDemo) {
    const url = String(process.env.DEMO_SUPABASE_URL || lokal.DEMO_SUPABASE_URL || lokal.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '')
    const key = String(process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY || lokal.DEMO_SUPABASE_SERVICE_ROLE_KEY || '').trim()
    return { url, key, nama: 'DEMO' }
  }

  const url = String(process.env.SUPABASE_URL || produksi.NEXT_PUBLIC_SUPABASE_URL || lokal.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || produksi.SUPABASE_SERVICE_ROLE_KEY || lokal.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  return { url, key, nama: 'REAL' }
}

const KOLOM = 'id,is_balita,biaya_layanan,total_bayar,waktu_bayar,jadwal:jadwal_id(tanggal,harga)'

/** Ambil SEMUA pesanan paid (paging `Range`, sama seperti lib/ambilSemua.ts). */
async function ambilSemuaPaid(url, key) {
  const kumpulan = []
  for (let halaman = 0; halaman < MAKS_HALAMAN; halaman += 1) {
    const dari = halaman * UKURAN
    const res = await fetch(
      `${url}/rest/v1/pesanan?select=${encodeURIComponent(KOLOM)}&status=eq.paid&order=id.asc`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Range: `${dari}-${dari + UKURAN - 1}`,
          'Range-Unit': 'items'
        },
        signal: AbortSignal.timeout(BATAS_WAKTU)
      }
    )
    if (!res.ok) {
      const teks = (await res.text()).slice(0, 300)
      throw new Error(`Gagal membaca pesanan (HTTP ${res.status}): ${teks}`)
    }
    const potong = await res.json()
    kumpulan.push(...potong)
    if (potong.length < UKURAN) return kumpulan
  }
  return kumpulan
}

// ==================== RUMUS (cermin lib/laporanKas.ts) ====================

const formatTanggalWita = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_WITA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

function tanggalWitaDariIso(iso) {
  if (!iso) return ''
  const waktu = new Date(iso)
  if (Number.isNaN(waktu.getTime())) return ''
  return formatTanggalWita.format(waktu)
}

function geserTanggal(tanggal, hari) {
  const dasar = new Date(`${String(tanggal).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dasar.getTime())) return tanggal
  dasar.setUTCDate(dasar.getUTCDate() + hari)
  return dasar.toISOString().slice(0, 10)
}

function awalHariWita(tanggal) {
  return new Date(`${String(tanggal).slice(0, 10)}T00:00:00${OFFSET_WITA}`).getTime()
}

/** Jumlahkan nilai rupiah (dibulatkan supaya tidak ada sisa pecahan). */
function jumlah(daftar, ambil) {
  return daftar.reduce((total, b) => total + Math.round(ambil(b)), 0)
}

function rupiah(angka) {
  return 'Rp ' + new Intl.NumberFormat('id-ID').format(Math.round(angka))
}

// ==================== PEMERIKSAAN ====================

async function main() {
  const { url, key, nama } = await konfigurasi()

  console.log(`Project ${nama}: ${url || '(URL tidak ditemukan)'}`)
  if (!url || !key) {
    console.error('URL atau service role key tidak ditemukan di .env.local / .env.production.local.')
    process.exit(1)
  }

  const mentah = await ambilSemuaPaid(url, key)
  console.log(`pesanan status=paid: ${mentah.length} baris`)

  const hariIni = tanggalWITA()
  const batasAwal = geserTanggal(hariIni, -JENDELA_HARI)

  const baris = []
  let tanpaWaktuBayar = 0
  let tanpaJadwal = 0
  let hargaNol = 0

  for (const p of mentah) {
    if (!p.waktu_bayar) {
      tanpaWaktuBayar += 1
      continue
    }
    if (!p.jadwal || !p.jadwal.tanggal) {
      tanpaJadwal += 1
      continue
    }
    const isBalita = p.is_balita === true
    const harga = isBalita ? 0 : Math.round(Number(p.jadwal.harga || 0))
    const biaya = Math.round(Number(p.biaya_layanan || 0))
    const totalBayar = Math.round(Number(p.total_bayar || 0))
    if (!isBalita && harga <= 0) hargaNol += 1
    baris.push({
      tglBayar: tanggalWitaDariIso(p.waktu_bayar),
      msBayar: new Date(p.waktu_bayar).getTime(),
      tglBerangkat: String(p.jadwal.tanggal || '').slice(0, 10),
      isBalita,
      harga,
      // Sama dengan lib/laporanKas.ts: `total_bayar` dipakai lebih dulu, termasuk
      // untuk tiket BALITA (porsi tagihan online). Kalau 0 → harga + biaya layanan.
      total: totalBayar > 0 ? totalBayar : harga + biaya
    })
  }

  console.log(`dipakai untuk uji: ${baris.length} baris (jendela ${JENDELA_HARI} hari s/d ${hariIni})`)

  // --- 0. Data cacat ------------------------------------------------------
  cek('paid tanpa waktu_bayar', tanpaWaktuBayar, 0)
  cek('paid tanpa jadwal/tanggal berangkat', tanpaJadwal, 0)
  if (hargaNol > 0) {
    console.log(`INFO  ${hargaNol} tiket non-balita berharga 0 (jadwal tanpa harga) — bukan gagal uji, tapi bikin "diakui" kecil`)
  }

  // --- 1. Identitas per tanggal ------------------------------------------
  const tanggalUji = [
    ...new Set([
      ...baris.map((b) => b.tglBayar),
      ...baris.map((b) => b.tglBerangkat),
      hariIni
    ])
  ]
    .filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && t >= batasAwal)
    .sort()

  console.log(`\n== Identitas NILAI TIKET − diakui = carryOut + carryLampau − carryIn − dibayar-setelah (${tanggalUji.length} tanggal) ==`)

  for (const t of tanggalUji) {
    const awal = awalHariWita(t)
    const akhir = awal + 86400000
    const dibayar = baris.filter((b) => b.tglBayar === t)
    // BASIS HARGA TIKET di kedua sisi (sama dengan kartu Kas & Pendapatan).
    // Uang nyata (`total`) = harga + biaya layanan pembeli + kode unik tagihan,
    // jadi kalau dipakai di kiri/kanan tidak akan pernah balance.
    const kas = jumlah(dibayar, (b) => b.harga)
    const diakui = jumlah(baris.filter((b) => b.tglBerangkat === t), (b) => b.harga)
    const carryOut = jumlah(dibayar.filter((b) => b.tglBerangkat > t), (b) => b.harga)
    const carryLampau = jumlah(dibayar.filter((b) => b.tglBerangkat < t), (b) => b.harga)
    const carryIn = jumlah(
      baris.filter((b) => b.tglBerangkat === t && b.msBayar < awal),
      (b) => b.harga
    )
    const dibayarSetelah = jumlah(
      baris.filter((b) => b.tglBerangkat === t && b.msBayar >= akhir),
      (b) => b.harga
    )

    const kiri = kas - diakui
    const kanan = carryOut + carryLampau - carryIn - dibayarSetelah
    cek(
      `${t} (nilai tiket ${rupiah(kas)}, diakui ${rupiah(diakui)}, carryOut ${rupiah(carryOut)}, lampau ${rupiah(carryLampau)}, carryIn ${rupiah(carryIn)}, dibayar setelah ${rupiah(dibayarSetelah)})`,
      kiri,
      kanan
    )
  }

  // --- 2. Saldo belum jatuh tempo ----------------------------------------
  const batasSaldo = geserTanggal(hariIni, JENDELA_SALDO)
  const depan = baris.filter((b) => b.tglBerangkat > hariIni)
  const dalamJendela = depan.filter((b) => b.tglBerangkat <= batasSaldo)
  const diAtasJendela = depan.filter((b) => b.tglBerangkat > batasSaldo)

  console.log(`\n== Saldo belum jatuh tempo per ${hariIni} ==`)
  console.log(
    `INFO  D+1..D+${JENDELA_SALDO} = ${rupiah(jumlah(dalamJendela, (b) => b.total))}` +
      ` · >D+${JENDELA_SALDO} = ${rupiah(jumlah(diAtasJendela, (b) => b.total))}` +
      ` · total semua tiket depan = ${rupiah(jumlah(depan, (b) => b.total))}`
  )
  cek(
    'bucket D+1..D+30 + >D+30 = total tiket depan',
    jumlah(dalamJendela, (b) => b.total) + jumlah(diAtasJendela, (b) => b.total),
    jumlah(depan, (b) => b.total)
  )

  // --- 3. Hasil -----------------------------------------------------------
  console.log('')
  if (gagal > 0) {
    console.log(`GAGAL: ${gagal} pemeriksaan tidak cocok.`)
    process.exit(1)
  }
  console.log('SEMUA COCOK: identitas kas seimbang, tidak ada data cacat.')
}

main().catch((err) => {
  console.error('Gagal menjalankan uji:', err?.message || err)
  process.exit(1)
})
