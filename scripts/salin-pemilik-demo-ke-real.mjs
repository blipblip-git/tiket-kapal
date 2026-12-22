#!/usr/bin/env node
/**
 * Salin SEMUA data pemilik kapal (penyewa) dari database DEMO ke database REAL.
 *
 *   node scripts/salin-pemilik-demo-ke-real.mjs              # DRY-RUN (tidak menulis)
 *   node scripts/salin-pemilik-demo-ke-real.mjs --jalankan   # tulis ke REAL
 *
 * Alasan: akun REAL masih kosong (1 profil Superadmin) padahal data pemilik
 * kapal sudah lengkap di DEMO, dan Midtrans memeriksa situs REAL.
 *
 * Yang disalin (ID/uuid DIPERTAHANKAN supaya relasi utuh):
 *   1. profiles  — akun pemilik (admin_utama) + seluruh stafnya (agen/petugas)
 *   2. kapal     — armada milik pemilik
 *   3. template_jadwal — template jadwal/rute + harga
 *   4. jadwal    — jadwal yang sudah pernah digenerate dari template
 *   5. kursi     — kursi milik jadwal tersebut
 *
 * Yang SENGAJA TIDAK disalin:
 *   - tenant uji "Uji Demo Shipping" (data uji internal demo)
 *   - akun syahbandar (akun platform, bukan milik pemilik kapal)
 *   - pesanan / pembayaran / kursi_pakai / pesanan_nik / audit_log (transaksi
 *     fiktif demo; NIK & uang tidak boleh nyasar ke produksi)
 *   - master_kota / master_rute / pengaturan_* / metode_bayar (REAL sudah punya)
 *
 * Penyesuaian saat menyalin profiles:
 *   - auth_user_id = NULL  → akun Supabase Auth dibuat ulang saat login di REAL
 *     (`lib/akunAuth.ts`, pastikanSesiStaf)
 *   - sesi_aktif = NULL    → tidak ada sesi/perangkat menggantung. Kolomnya
 *     bertipe TEXT berisi token perangkat `1.<token>.<epoch>`; NULL = semua
 *     perangkat keluar (lihat docs/SESI-1-PERANGKAT.md). JANGAN diisi `false`
 *     karena akan tersimpan sebagai teks "false" (nilai lama yang bikin
 *     pemeriksaan sesi menganggapnya sesi versi lama).
 *   - password_plain = NULL; password_hash ikut disalin → password sama dengan DEMO
 *
 * Env yang dibaca (tidak pernah dicetak):
 *   DEMO: .env.local  → DEMO_SUPABASE_URL, DEMO_SUPABASE_SERVICE_ROLE_KEY
 *   REAL: .env.production.local → NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   (process.env didahulukan kalau sudah diset)
 *
 * Aman diulang: upsert `on_conflict=id` (merge-duplicates), jadi menjalankan
 * dua kali tidak menggandakan baris.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const AKAR = path.join(import.meta.dirname, '..')
const JALANKAN = process.argv.includes('--jalankan')
const UKURAN_BATCH = 200
const UKURAN_KURSIBATCH = 500
const PER_HALAMAN = 1000
const BATAS_WAKTU = 30000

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

async function bacaEnvFile(nama) {
  try {
    return bacaDotEnv(await readFile(path.join(AKAR, nama), 'utf8'))
  } catch {
    return {}
  }
}

async function ambilKonfigurasi() {
  const lokal = await bacaEnvFile('.env.local')
  const produksi = await bacaEnvFile('.env.production.local')

  const urlDemo = rapikanUrl(
    process.env.DEMO_SUPABASE_URL || lokal.DEMO_SUPABASE_URL
  )
  const keyDemo = String(
    process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY ||
      lokal.DEMO_SUPABASE_SERVICE_ROLE_KEY ||
      ''
  ).trim()
  const urlReal = rapikanUrl(
    process.env.NEXT_PUBLIC_SUPABASE_URL || produksi.NEXT_PUBLIC_SUPABASE_URL
  )
  const keyReal = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      produksi.SUPABASE_SERVICE_ROLE_KEY ||
      ''
  ).trim()

  if (!urlDemo || !keyDemo) {
    console.error(
      'GAGAL: DEMO_SUPABASE_URL dan DEMO_SUPABASE_SERVICE_ROLE_KEY harus ada di .env.local.'
    )
    process.exit(2)
  }
  if (!urlReal || !keyReal) {
    console.error(
      'GAGAL: NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY harus ada di .env.production.local.'
    )
    process.exit(2)
  }
  if (urlDemo === urlReal || keyDemo === keyReal) {
    console.error('GAGAL: sumber DEMO dan tujuan REAL ternyata database yang sama.')
    process.exit(2)
  }
  return { urlDemo, keyDemo, urlReal, keyReal }
}

function headerKey(key, tambahan = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, ...tambahan }
}

async function minta(url, opsi) {
  const kendali = new AbortController()
  const pewaktu = setTimeout(() => kendali.abort(), BATAS_WAKTU)
  try {
    return await fetch(url, { ...opsi, signal: kendali.signal })
  } finally {
    clearTimeout(pewaktu)
  }
}

/** Ambil SEMUA baris (paginasi 1000) dari satu tabel/query. */
async function ambilSemua(url, key, tabel, query = '') {
  const semua = []
  for (let halaman = 0; ; halaman++) {
    const pemisah = query ? '&' : ''
    const alamat =
      `${url}/rest/v1/${tabel}?select=*${pemisah}${query}` +
      `&limit=${PER_HALAMAN}&offset=${halaman * PER_HALAMAN}`
    const res = await minta(alamat, { headers: headerKey(key) })
    if (!res.ok) {
      throw new Error(
        `Gagal membaca ${tabel}: ${res.status} ${(await res.text()).slice(0, 300)}`
      )
    }
    const baris = await res.json()
    semua.push(...baris)
    if (baris.length < PER_HALAMAN) break
  }
  return semua
}

async function hitungBaris(url, key, tabel) {
  const res = await minta(`${url}/rest/v1/${tabel}?select=id&limit=1`, {
    method: 'HEAD',
    headers: headerKey(key, { Prefer: 'count=exact' })
  })
  const rentang = res.headers.get('content-range') || ''
  const angka = rentang.split('/')[1]
  return Number.isFinite(Number(angka)) ? Number(angka) : null
}

function potong(arr, n) {
  const keluar = []
  for (let i = 0; i < arr.length; i += n) keluar.push(arr.slice(i, i + n))
  return keluar
}

async function tulisBatch(url, key, tabel, baris, ukuranBatch) {
  let berhasil = 0
  for (const [i, bagian] of potong(baris, ukuranBatch).entries()) {
    const res = await minta(`${url}/rest/v1/${tabel}?on_conflict=id`, {
      method: 'POST',
      headers: headerKey(key, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      }),
      body: JSON.stringify(bagian)
    })
    if (!res.ok) {
      const teks = await res.text()
      throw new Error(
        `Gagal menulis ${tabel} (batch ${i + 1}): ${res.status} ${teks.slice(0, 500)}`
      )
    }
    berhasil += bagian.length
    process.stdout.write(`\r  ${tabel}: ${berhasil}/${baris.length}   `)
  }
  process.stdout.write('\n')
  return berhasil
}

async function main() {
  const { urlDemo, keyDemo, urlReal, keyReal } = await ambilKonfigurasi()
  console.log(`Sumber DEMO : ${urlDemo}`)
  console.log(`Tujuan REAL : ${urlReal}`)
  console.log(
    `Mode        : ${JALANKAN ? 'TULIS (--jalankan)' : 'DRY-RUN (tidak menulis)'}\n`
  )

  // 1) Pemilik kapal di DEMO = profiles role admin_utama (operator_id NULL;
  //    id-nya sendirilah operator_id semua data miliknya — lihat lib/tenant.ts
  //    idOperator(): profile.operator_id || profile.id).
  const semuaProfil = await ambilSemua(urlDemo, keyDemo, 'profiles')
  const pemilik = semuaProfil.filter(
    (p) =>
      p.role === 'admin_utama' &&
      !/uji demo/i.test(`${p.nama_perusahaan || ''} ${p.nama || ''}`)
  )
  const idPemilik = pemilik.map((p) => p.id)
  console.log(`Pemilik kapal (admin_utama) : ${idPemilik.length} akun`)
  if (idPemilik.length === 0) {
    console.error('GAGAL: tidak ada admin_utama di DEMO.')
    process.exit(2)
  }
  const setPemilik = new Set(idPemilik)

  // 2) Profil yang disalin: pemilik + semua staf (operator_id = id pemilik).
  const profilSalin = semuaProfil
    .filter((p) => setPemilik.has(p.id) || setPemilik.has(p.operator_id))
    .map((p) => ({
      ...p,
      // Akun Auth REAL belum punya user ini; dibuat ulang saat login pertama.
      auth_user_id: null,
      // Kolom TEXT: NULL = tidak ada perangkat yang menggantung. (Jangan `false`
      // — PostgREST menyimpannya jadi teks "false".)
      sesi_aktif: null,
      password_plain: null
    }))

  // 3) Armada milik pemilik → template → jadwal → kursi (urutan FK).
  const semuaKapal = await ambilSemua(urlDemo, keyDemo, 'kapal')
  const kapalSalin = semuaKapal.filter((k) => setPemilik.has(k.operator_id))
  const setKapal = new Set(kapalSalin.map((k) => k.id))

  const semuaTemplate = await ambilSemua(urlDemo, keyDemo, 'template_jadwal')
  const templateSalin = semuaTemplate.filter(
    (t) => setKapal.has(t.kapal_id) || setPemilik.has(t.operator_id)
  )

  const semuaJadwal = await ambilSemua(urlDemo, keyDemo, 'jadwal')
  const jadwalSalin = semuaJadwal.filter(
    (j) => setKapal.has(j.kapal_id) || setPemilik.has(j.operator_id)
  )
  const setJadwal = new Set(jadwalSalin.map((j) => j.id))

  const semuaKursi = await ambilSemua(urlDemo, keyDemo, 'kursi')
  const kursiSalin = semuaKursi.filter((k) => setJadwal.has(k.jadwal_id))

  const rencana = [
    ['profiles', profilSalin, UKURAN_BATCH],
    ['kapal', kapalSalin, UKURAN_BATCH],
    ['template_jadwal', templateSalin, UKURAN_BATCH],
    ['jadwal', jadwalSalin, UKURAN_BATCH],
    ['kursi', kursiSalin, UKURAN_KURSIBATCH]
  ]

  console.log('\nRencana salin DEMO → REAL:')
  for (const [tabel, baris] of rencana) {
    console.log(`  ${tabel.padEnd(16)} ${String(baris.length).padStart(5)} baris`)
  }
  const kosong = rencana.filter(([, b]) => b.length === 0)
  if (kosong.length > 0) {
    console.log(
      `\nCatatan: ${kosong.map(([t]) => t).join(', ')} kosong di DEMO (tidak ada yang disalin).`
    )
  }

  if (!JALANKAN) {
    console.log(
      '\nDRY-RUN selesai. Jalankan ulang dengan --jalankan untuk menulis ke REAL.'
    )
    return
  }

  console.log('\nMenulis ke REAL (upsert on_conflict=id)...')
  for (const [tabel, baris, ukuran] of rencana) {
    if (baris.length === 0) {
      console.log(`  ${tabel}: 0 baris, dilewati`)
      continue
    }
    await tulisBatch(urlReal, keyReal, tabel, baris, ukuran)
  }

  console.log('\nVerifikasi jumlah baris di REAL:')
  for (const [tabel, baris] of rencana) {
    const total = await hitungBaris(urlReal, keyReal, tabel)
    console.log(
      `  ${tabel.padEnd(16)} disalin ${String(baris.length).padStart(5)}  →  total di REAL ${total}`
    )
  }
  console.log(
    '\nSELESAI. Password akun salinan = password DEMO-nya (password_hash ikut disalin).'
  )
}

main().catch((err) => {
  console.error(`\nGAGAL: ${err.message}`)
  process.exit(1)
})
