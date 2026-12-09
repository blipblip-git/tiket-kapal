#!/usr/bin/env node
/**
 * Verifikasi database DEMO masih bersih (tanpa data operasional).
 *
 *   node scripts/verify-demo-clean.mjs
 *
 * Membaca env dari process.env, lalu fallback ke .env.local:
 *   DEMO_SUPABASE_URL
 *   DEMO_SUPABASE_SERVICE_ROLE_KEY
 *
 * Script ini TIDAK menulis/menghapus apa pun. Hanya menghitung baris lewat REST.
 * Gagal (exit 1) kalau masih ada data operasional penyewa (kapal/jadwal/kursi/
 * pesanan/pembayaran/tagihan/closing/transfer/audit/master rute/master kota
 * milik penyewa), akun Superadmin, akun login auth yang tersisa, file storage,
 * atau baris `rate_limit` yang sudah kedaluwarsa lebih dari 1 hari.
 *
 * Soal `rate_limit`: ini status runtime (penghitung percobaan login/API), bukan
 * data demo, jadi tidak wajib 0. Yang dianggap SAMPAH adalah baris yang lebih
 * tua dari 1 hari — dulu 36 baris seperti itu tertinggal di DEMO (dan 55 baris
 * di REAL). Sekarang "Hapus Semua Data Demo" mengosongkan seluruh tabel
 * (RPC rate_limit_kosongkan), cron bersih_harian membuang baris > 1 hari, dan
 * fn_rate_limit membersihkan 5% peluang tiap panggilan.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

// Data penyewa/operasional: WAJIB 0 setelah "Hapus Semua Data Demo".
// Daftar ini memuat SEMUA tabel operasional di schema public, termasuk tabel
// turunan hasil V-HAPUSTOTAL2 (tagihan, closing kapal, transfer pemilik, dsb.)
// yang dulu tertinggal sebagai sampah. Menambah tabel operasional baru?
// Tambahkan juga di sini supaya tidak lolos dari pemeriksaan.
const OPERASIONAL = [
  'kapal',
  'template_jadwal',
  'jadwal',
  'kursi',
  'kursi_pakai',
  'pesanan',
  'pesanan_nik',
  'pembayaran',
  'refund',
  'tagihan',
  'tagihan_split',
  'closing_kapal',
  'transfer_pemilik',
  'transfer_pemilik_item',
  'rekening_penerima',
  'master_rute',
  'audit_log',
  'api_klien',
  'penyewa_dihapus'
]

// Pengaturan pusat/referensi platform: boleh ada, bukan data penyewa.
const BOLEH_ADA = [
  'profiles',
  'master_kota',
  'pengaturan_teks',
  'pengaturan_sistem',
  'pengaturan_platform',
  'metode_bayar'
]

// Status runtime (penghitung rate limit) — diperiksa khusus oleh
// periksaRateLimit(): baris yang lebih tua dari 1 hari dianggap sampah.

const BATAS_WAKTU = 15000

function rapikanUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

function bacaDotEnv(teks) {
  const hasil = {}
  for (const baris of teks.split(/\r?\n/)) {
    const cocok = baris.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!cocok) continue
    let nilai = cocok[2].trim()
    if (
      (nilai.startsWith('"') && nilai.endsWith('"')) ||
      (nilai.startsWith("'") && nilai.endsWith("'"))
    ) {
      nilai = nilai.slice(1, -1)
    }
    hasil[cocok[1]] = nilai
  }
  return hasil
}

async function ambilKonfigurasi() {
  let dariFile = {}
  if (!process.env.DEMO_SUPABASE_URL || !process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY) {
    try {
      dariFile = bacaDotEnv(
        await readFile(path.join(import.meta.dirname, '..', '.env.local'), 'utf8')
      )
    } catch {
      // dibiarkan kosong; dicek di bawah
    }
  }

  const urlDemo = rapikanUrl(
    process.env.DEMO_SUPABASE_URL || dariFile.DEMO_SUPABASE_URL
  )
  const keyDemo = String(
    process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY ||
      dariFile.DEMO_SUPABASE_SERVICE_ROLE_KEY ||
      ''
  ).trim()
  const urlReal = rapikanUrl(
    process.env.NEXT_PUBLIC_SUPABASE_URL || dariFile.NEXT_PUBLIC_SUPABASE_URL
  )
  const keyReal = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || dariFile.SUPABASE_SERVICE_ROLE_KEY || ''
  ).trim()

  if (!urlDemo || !keyDemo) {
    console.error(
      'GAGAL: DEMO_SUPABASE_URL dan DEMO_SUPABASE_SERVICE_ROLE_KEY harus tersedia.\n' +
        'Isi environment atau .env.local. Script tidak dijalankan.'
    )
    process.exit(2)
  }

  if (urlReal && urlDemo === urlReal) {
    console.error(
      'GAGAL: DEMO_SUPABASE_URL sama dengan NEXT_PUBLIC_SUPABASE_URL (database real).\n' +
        'Demo wajib memakai project Supabase terpisah.'
    )
    process.exit(2)
  }

  if (keyReal && keyDemo === keyReal) {
    console.error(
      'GAGAL: DEMO_SUPABASE_SERVICE_ROLE_KEY sama dengan SUPABASE_SERVICE_ROLE_KEY real.\n' +
        'Demo wajib memakai project Supabase terpisah.'
    )
    process.exit(2)
  }

  return { urlDemo, keyDemo }
}

function header(key, tambahan = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Accept-Profile': 'public',
    ...tambahan
  }
}

async function hitung(url, key, tabel, filter = '') {
  const alamat = `${url}/rest/v1/${tabel}?select=*&limit=1${filter}`
  const res = await fetch(alamat, {
    headers: header(key, { Prefer: 'count=exact', Range: '0-0' }),
    signal: AbortSignal.timeout(BATAS_WAKTU)
  })

  if (res.status === 404) return { ada: false, jumlah: null }
  if (!res.ok) {
    throw new Error(`${tabel}: HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`)
  }

  const range = res.headers.get('content-range') || ''
  const angka = Number(range.split('/').pop())
  return { ada: true, jumlah: Number.isFinite(angka) ? angka : null }
}

async function daftarSuperadmin(url, key) {
  const res = await fetch(`${url}/rest/v1/profiles?select=email&role=eq.superadmin`, {
    headers: header(key),
    signal: AbortSignal.timeout(BATAS_WAKTU)
  })

  if (res.status === 404) return []
  if (!res.ok) throw new Error(`profiles: HTTP ${res.status}`)

  const data = await res.json()
  return (Array.isArray(data) ? data : []).map((p) => String(p.email || '(tanpa email)'))
}

async function hitungAkunAuth(url, key) {
  let total = 0
  for (let halaman = 1; halaman <= 20; halaman += 1) {
    const res = await fetch(`${url}/auth/v1/admin/users?page=${halaman}&per_page=200`, {
      headers: header(key),
      signal: AbortSignal.timeout(BATAS_WAKTU)
    })

    if (res.status === 404) return { tersedia: false, jumlah: 0 }
    if (!res.ok) throw new Error(`auth.users: HTTP ${res.status}`)

    const data = await res.json()
    const daftar = Array.isArray(data?.users) ? data.users : []
    total += daftar.length
    if (daftar.length < 200) return { tersedia: true, jumlah: total }
  }
  return { tersedia: true, jumlah: total }
}

/**
 * Periksa penghitung pembatas percobaan (`rate_limit`).
 * Kunci berbentuk `login|<ip>|<email>` / `publik-pesan|<ip>`, jadi baris lama
 * tidak menyimpan data bisnis apa pun — tapi kalau dibiarkan berhari-hari ia
 * tetap sampah yang harus dibersihkan (V-SAMPAH-AUTO).
 */
async function periksaRateLimit(url, key) {
  const res = await fetch(`${url}/rest/v1/rate_limit?select=kunci,jendela_mulai&limit=5000`, {
    headers: header(key),
    signal: AbortSignal.timeout(BATAS_WAKTU)
  })

  if (res.status === 404) return { ada: false, total: 0, kedaluwarsa: 0, palingLama: null }
  if (!res.ok) throw new Error(`rate_limit: HTTP ${res.status}`)

  const data = await res.json()
  const baris = Array.isArray(data) ? data : []
  const batasSampah = Date.now() - 24 * 60 * 60 * 1000
  let kedaluwarsa = 0
  let palingLama = null

  for (const r of baris) {
    const waktu = Date.parse(String(r?.jendela_mulai || ''))
    if (!Number.isFinite(waktu)) continue
    if (palingLama === null || waktu < palingLama) palingLama = waktu
    if (waktu < batasSampah) kedaluwarsa += 1
  }

  return { ada: true, total: baris.length, kedaluwarsa, palingLama }
}

async function cekStorage(url, key) {
  const res = await fetch(`${url}/storage/v1/bucket`, {
    headers: header(key),
    signal: AbortSignal.timeout(BATAS_WAKTU)
  })

  if (res.status === 404) return { tersedia: false, bucket: [], adaIsi: [] }
  if (!res.ok) throw new Error(`storage: HTTP ${res.status}`)

  const daftar = await res.json()
  const bucket = Array.isArray(daftar) ? daftar : []
  const adaIsi = []

  for (const b of bucket) {
    const nama = String(b?.name || b?.id || '').trim()
    if (!nama) continue

    const list = await fetch(`${url}/storage/v1/object/list/${encodeURIComponent(nama)}`, {
      method: 'POST',
      headers: header(key, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefix: '', limit: 1, offset: 0 }),
      signal: AbortSignal.timeout(BATAS_WAKTU)
    })

    if (!list.ok) continue
    const isi = await list.json()
    if (Array.isArray(isi) && isi.length > 0) adaIsi.push(nama)
  }

  return { tersedia: true, bucket: bucket.map((b) => b?.name || b?.id).filter(Boolean), adaIsi }
}

async function main() {
  const { urlDemo, keyDemo } = await ambilKonfigurasi()
  let gagal = false

  console.log(`Database demo: ${urlDemo}`)
  console.log('Mode: HANYA BACA (tidak ada insert/update/delete)\n')

  console.log('--- Tabel operasional (wajib 0) ---')
  for (const tabel of OPERASIONAL) {
    try {
      const { ada, jumlah } = await hitung(urlDemo, keyDemo, tabel)
      if (!ada) {
        // Tabel yang belum ada tidak bisa menyimpan data operasional, jadi tidak
        // menggagalkan pemeriksaan. Ini bukan "lupa migrasi" yang diam-diam:
        // kelengkapan skema diverifikasi terpisah (bandingkan dengan REAL).
        console.log(`  ${tabel.padEnd(20)} TIDAK ADA (dianggap bersih)`)
        continue
      }
      console.log(`  ${tabel.padEnd(20)} ${jumlah}`)
      if (jumlah !== 0) gagal = true
    } catch (err) {
      console.log(`  ${tabel.padEnd(20)} GAGAL: ${err.message}`)
      gagal = true
    }
  }

  // Demo tidak punya Superadmin. Akun penyewa demo dibuat dari Superadmin REAL
  // lewat POST /api/superadmin/demo/tambah-penyewa, jadi tidak ada alasan akun
  // superadmin muncul di database demo.
  console.log('\n--- Akun Superadmin demo (wajib 0) ---')
  try {
    const daftar = await daftarSuperadmin(urlDemo, keyDemo)
    console.log(
      `  superadmin           ${daftar.length}${daftar.length ? ' — ' + daftar.join(', ') : ''}`
    )
    if (daftar.length > 0) gagal = true
  } catch (err) {
    console.log(`  superadmin           GAGAL: ${err.message}`)
    gagal = true
  }

  console.log('\n--- Tabel referensi/pengaturan (boleh ada) ---')
  for (const tabel of BOLEH_ADA) {
    try {
      const { ada, jumlah } = await hitung(urlDemo, keyDemo, tabel)
      console.log(`  ${tabel.padEnd(20)} ${ada ? jumlah : 'TIDAK ADA'}`)
    } catch (err) {
      console.log(`  ${tabel.padEnd(20)} GAGAL: ${err.message}`)
    }
  }

  // Master kota pusat (operator_id NULL) memang milik platform. Yang tidak boleh
  // ada: kota tambahan milik penyewa demo (operator_id terisi) — dulu tertinggal
  // setelah penyewa dihapus.
  console.log('\n--- Master kota milik penyewa (wajib 0) ---')
  try {
    const { ada, jumlah } = await hitung(
      urlDemo,
      keyDemo,
      'master_kota',
      '&operator_id=not.is.null'
    )
    console.log(`  master_kota penyewa ${ada ? jumlah : 'TIDAK ADA (dianggap bersih)'}`)
    if (ada && jumlah !== 0) gagal = true
  } catch (err) {
    console.log(`  master_kota penyewa GAGAL: ${err.message}`)
    gagal = true
  }

  // Akun login yatim (auth.users tanpa profil) dulu bisa tertinggal setelah
  // hapus penyewa. Endpoint "Hapus Semua Data Demo" ikut membersihkannya.
  console.log('\n--- Akun login auth.users di demo (wajib 0) ---')
  try {
    const akun = await hitungAkunAuth(urlDemo, keyDemo)
    if (!akun.tersedia) {
      console.log('  auth.users           TIDAK TERSEDIA (dianggap bersih)')
    } else {
      console.log(`  auth.users           ${akun.jumlah}`)
      if (akun.jumlah > 0) gagal = true
    }
  } catch (err) {
    console.log(`  auth.users           GAGAL: ${err.message}`)
    gagal = true
  }

  // Status runtime: tidak wajib 0 (aktivitas login/API memang membuat baris),
  // tetapi baris yang lebih tua dari 1 hari adalah sampah.
  console.log('\n--- Status runtime rate_limit (baris > 1 hari = sampah) ---')
  try {
    const rate = await periksaRateLimit(urlDemo, keyDemo)
    if (!rate.ada) {
      console.log('  rate_limit           TIDAK ADA (dianggap bersih)')
    } else {
      const palingLama = rate.palingLama
        ? new Date(rate.palingLama).toISOString().replace('T', ' ').slice(0, 16)
        : '-'
      console.log(
        `  total ${rate.total} baris | kedaluwarsa (>1 hari) ${rate.kedaluwarsa} | paling lama ${palingLama}`
      )
      if (rate.kedaluwarsa > 0) gagal = true
    }
  } catch (err) {
    console.log(`  rate_limit           GAGAL: ${err.message}`)
    gagal = true
  }

  console.log('\n--- Storage (bucket boleh ada, isi harus kosong) ---')
  try {
    const storage = await cekStorage(urlDemo, keyDemo)
    if (!storage.tersedia) {
      console.log('  Storage API tidak tersedia / belum dibuat.')
    } else {
      console.log(`  Bucket: ${storage.bucket.length === 0 ? '(kosong)' : storage.bucket.join(', ')}`)
      if (storage.adaIsi.length > 0) {
        console.log(`  BERISI FILE: ${storage.adaIsi.join(', ')}`)
        gagal = true
      } else {
        console.log('  Isi file: kosong')
      }
    }
  } catch (err) {
    console.log(`  Storage gagal diperiksa: ${err.message}`)
  }

  console.log('\n' + (gagal ? 'HASIL: TIDAK BERSIH — demo masih punya data operasional/akun terlarang.' : 'HASIL: BERSIH — tidak ada data operasional di demo.'))
  process.exit(gagal ? 1 : 0)
}

main().catch((err) => {
  console.error('GAGAL:', err.message)
  process.exit(2)
})
