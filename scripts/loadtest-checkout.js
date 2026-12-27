// scripts/loadtest-checkout.js
// UJI BEBAN (load testing) alur CHECKOUT halaman pembeli memakai Grafana k6.
//
// Tujuan: tahu kapan server mulai melambat / timeout / error sebelum hari promo.
// AMAN (bawaan): TIDAK membuat pesanan, TIDAK mengunci kursi, TIDAK memanggil
// Midtrans. Yang diuji hanya jalur BACA halaman checkout + POST
// /api/publik/pesan yang sengaja DITOLAK VALIDASI (kursi & penumpang kosong)
// sehingga berhenti sebelum menyentuh tabel pesanan/kursi.
//
// ---------------------------------------------------------------------------
// CARA PAKAI (dari root project tiket-kapal)
// ---------------------------------------------------------------------------
// 1) Target lokal (BAWAAN) — pakai BUILD PRODUKSI, bukan `next dev`:
//      set -a; . ./.env.development.local; set +a   # DB DEMO
//      npx next build && npx next start -p 3000
//    (`next dev` 3-5x lebih lambat karena kompilasi Turbopack -> angka palsu.)
//    K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=hasil-beban.html \
//      k6 run scripts/loadtest-checkout.js
//    Lalu buka browser: http://127.0.0.1:5665  (grafik real-time).
//
// 2) Target DEMO online (Vercel, project DEMO):
//    BASE_URL=https://demo.lintasair.com \
//      K6_WEB_DASHBOARD=true k6 run scripts/loadtest-checkout.js
//
// 3) Uji asap cepat (~25 detik) untuk memastikan skrip & target hidup:
//    SINGKAT=1 VUS=10 k6 run scripts/loadtest-checkout.js
//
// 4) Naik ke 1000 VU (hari promo):
//    VUS=1000 IP_POOL=30000 K6_WEB_DASHBOARD=true k6 run scripts/loadtest-checkout.js
//
// Variabel lingkungan (opsional):
//   BASE_URL=http://localhost:3000  target (http/https, tanpa / di akhir)
//   VUS=100                         puncak virtual users
//   IP_POOL=<VUS x 30>              jumlah IP palsu (x-forwarded-for) yang diputar
//   IP_PALSU=0                      matikan IP palsu (untuk melihat rate limit asli;
//                                   tanpa ini 100 VU kena 429 setelah 20 request)
//   JADWAL_ID=<uuid>                paksa satu jadwal (kalau /jadwal-hari-ini kosong)
//   SINGKAT=1                       skenario ~25 detik (uji asap); jumlah VU tetap
//   IZINKAN_PRODUKSI=1              izinkan target domain PRODUKSI
//   HASIL_JSON=nama.json            nama berkas ringkasan mentah (bawaan hasil-beban.json)
//
// CATATAN PENTING
// - Rate limit per IP di server (lib/rateLimit.ts): pesan 20/10 menit, kursi 240,
//   jadwal-hari-ini 120, metode 120. Karena itu tiap VU diberi IP palsu berbeda
//   lewat x-forwarded-for (1 VU = 1 pembeli berbeda, seperti kenyataan).
//   Kalau platform menimpa x-forwarded-for (Vercel) -> jawaban 429 akan muncul;
//   angka "Kena rate limit" di ringkasan menunjukkan itu (proteksi, bukan server
//   jenuh). Untuk mengukur kapasitas murni, jalankan ke lokal/staging.
// - /api/publik/pesan mencatat kunci rate_limit per IP di database; dengan
//   IP_POOL=3000 paling banyak ~3000 baris per endpoint di tabel rate_limit
//   (di DEMO aman: dibersihkan cron bersih_harian / "Hapus Semua Data Demo").
//   JANGAN pakai IP_POOL raksasa di database REAL.

import http from 'k6/http'
import { check, sleep } from 'k6'
import { Counter, Rate, Trend } from 'k6/metrics'

// ---------------------------------------------------------------------------
// 1. Konfigurasi + guardrail
// ---------------------------------------------------------------------------
const BASE_URL = String(__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '')
const VUS = Math.max(1, Number(__ENV.VUS) || 100)
const SINGKAT = __ENV.SINGKAT === '1'
const IP_PALSU = __ENV.IP_PALSU !== '0'
const IP_POOL = Math.max(10, Number(__ENV.IP_POOL) || VUS * 30)
const JADWAL_PAKSA = String(__ENV.JADWAL_ID || '').trim()

// Domain PRODUKSI (data penyewa asli). Uji beban tidak boleh menghajar ini
// tanpa izin tertulis -> skrip berhenti sebelum mengirim satu request pun.
const HOST_PRODUKSI = [
  'tiket-kapal.vercel.app',
  'lintasair.com',
  'www.lintasair.com',
  'app.lintasair.com',
]

function hostDari(url) {
  // Tidak memakai `new URL()` karena runtime k6 (goja) tidak menyediakan .hostname.
  const cocok = /^[a-z]+:\/\/([^/:?#]+)/i.exec(String(url || '').trim())
  return cocok ? cocok[1].toLowerCase() : ''
}

const HOST = hostDari(BASE_URL)
if (!HOST) {
  throw new Error(`BASE_URL tidak valid: "${BASE_URL}". Contoh: BASE_URL=http://localhost:3000`)
}
if (HOST_PRODUKSI.includes(HOST) && __ENV.IZINKAN_PRODUKSI !== '1') {
  throw new Error(
    `Menolak menguji domain PRODUKSI "${HOST}". Pakai lokal (http://localhost:3000) ` +
      'atau DEMO (https://demo.lintasair.com). Kalau memang sudah diizinkan, ' +
      'tambahkan IZINKAN_PRODUKSI=1.'
  )
}

// Header wajib API publik (lib/publikGuard.ts): kanal + Origin domain sendiri.
const HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'x-lintasair-channel': 'web',
  Origin: BASE_URL,
  Referer: `${BASE_URL}/`,
  'User-Agent': 'k6-loadtest-checkout/1.0 (uji beban internal)',
}

// ---------------------------------------------------------------------------
// 2. Skenario beban (ramp-up bertahap, lalu tahan di puncak VUS)
// ---------------------------------------------------------------------------
function tahap() {
  if (SINGKAT) {
    // SINGKAT hanya memendekkan durasi, jumlah VU tetap = VUS.
    return [
      { duration: '5s', target: VUS },
      { duration: '15s', target: VUS },
      { duration: '5s', target: 0 },
    ]
  }
  return [
    { duration: '30s', target: Math.max(1, Math.round(VUS * 0.1)) }, // pemanasan
    { duration: '1m', target: Math.max(1, Math.round(VUS * 0.5)) }, // naik
    { duration: '1m', target: VUS }, // capai puncak
    { duration: '2m', target: VUS }, // tahan di puncak (momen promo)
    { duration: '30s', target: 0 }, // turun
  ]
}

// ---------------------------------------------------------------------------
// 3. Threshold = batas lulus/gagal yang jelas
// ---------------------------------------------------------------------------
export const options = {
  scenarios: {
    checkout: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: tahap(),
      gracefulRampDown: '30s',
      gracefulStop: '30s',
    },
  },
  thresholds: {
    // < 1% request gagal (5xx, timeout, 429, kode tak terduga)
    http_req_failed: ['rate<0.01'],
    // Umum: 95% request di bawah 1,5 detik; 99% di bawah 3 detik
    http_req_duration: ['p(95)<1500', 'p(99)<3000'],
    // Per langkah checkout
    'waktu_jadwal{langkah:jadwal_hari_ini}': ['p(95)<800', 'p(99)<2000'],
    'waktu_kursi{langkah:peta_kursi}': ['p(95)<1200', 'p(99)<2500'],
    'waktu_pesan{langkah:pesan_validasi}': ['p(95)<1500', 'p(99)<3000'],
    'waktu_metode{langkah:metode_404}': ['p(95)<800', 'p(99)<2000'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  summaryTimeUnit: 'ms',
}

// Batas waktu satu request (kalau lewat -> dihitung gagal/timeout).
const TIMEOUT = '15s'

// ---------------------------------------------------------------------------
// 4. Metrik khusus per langkah
// ---------------------------------------------------------------------------
const waktuJadwal = new Trend('waktu_jadwal', true)
const waktuKursi = new Trend('waktu_kursi', true)
const waktuPesan = new Trend('waktu_pesan', true)
const waktuMetode = new Trend('waktu_metode', true)
const kenaBatas429 = new Rate('kena_batas_429')
const iterasi = new Counter('iterasi_checkout')

// ---------------------------------------------------------------------------
// 5. IP palsu per VU/iterasi (x-forwarded-for) — meniru pembeli berbeda
// ---------------------------------------------------------------------------
function ipPalsu(vu, urutan) {
  if (!IP_PALSU) return ''
  const indeks = (vu * 31 + urutan * 17) % IP_POOL
  const a = Math.floor(indeks / 65536) % 256
  const b = Math.floor(indeks / 256) % 256
  const c = indeks % 256
  return `10.${a}.${b}.${c}`
}

function headerIp(ip) {
  if (!ip) return HEADERS
  return { ...HEADERS, 'x-forwarded-for': ip }
}

// ---------------------------------------------------------------------------
// 6. setup(): sekali jalan sebelum VU mulai — ambil daftar jadwal dari target
// ---------------------------------------------------------------------------
export function setup() {
  const daftar = []
  if (JADWAL_PAKSA) daftar.push(JADWAL_PAKSA)

  if (daftar.length === 0) {
    // Endpoint ini bisa MEMBUAT baris jadwal hari ini bila belum ada
    // (perilaku normal /jadwal-kapal) — di DEMO/lokal aman, di REAL dilarang.
    const res = http.get(`${BASE_URL}/api/publik/jadwal-hari-ini`, {
      headers: headerIp(ipPalsu(1, 0)),
      tags: { langkah: 'setup_jadwal' },
      timeout: TIMEOUT,
    })
    let isi = null
    try {
      isi = res.json()
    } catch {
      isi = null
    }
    const rute = isi && Array.isArray(isi.rute) ? isi.rute : []
    for (const r of rute) {
      for (const j of r.jadwal || []) {
        if (j && j.id) daftar.push(String(j.id))
      }
    }
    console.log(
      `[setup] target=${BASE_URL} HTTP ${res.status} — ${daftar.length} jadwal ditemukan` +
        (daftar.length === 0
          ? ' (kosong! isi JADWAL_ID=<uuid> atau pakai DB DEMO yang ada jadwalnya)'
          : '')
    )
    if (daftar.length === 0) {
      throw new Error(
        'Tidak ada jadwal untuk diuji di target ini. Isi JADWAL_ID=<uuid jadwal> ' +
          'atau jalankan ke DEMO/lokal yang punya data jadwal.'
      )
    }
  }

  console.log(
    `[setup] VUS=${VUS} tahap=${JSON.stringify(tahap())} IP_PALSU=${IP_PALSU} IP_POOL=${IP_POOL}`
  )
  return { daftarJadwal: daftar }
}

// ---------------------------------------------------------------------------
// 7. Satu iterasi = satu pembeli membuka alur checkout
// ---------------------------------------------------------------------------
export default function checkout(data) {
  const daftar = data.daftarJadwal
  const jadwalId = daftar[(__VU + __ITER) % daftar.length]
  const ip = ipPalsu(__VU, __ITER)
  const headers = headerIp(ip)
  iterasi.add(1)

  // --- Langkah 1: beranda jadwal (GET /api/publik/jadwal-hari-ini) ---
  const rJadwal = http.get(`${BASE_URL}/api/publik/jadwal-hari-ini`, {
    headers,
    tags: { langkah: 'jadwal_hari_ini' },
    responseCallback: http.expectedStatuses(200),
    timeout: TIMEOUT,
  })
  waktuJadwal.add(rJadwal.timings.duration, { langkah: 'jadwal_hari_ini' })
  if (rJadwal.status === 429) kenaBatas429.add(1)
  check(rJadwal, { 'jadwal-hari-ini 200': (r) => r.status === 200 }, { langkah: 'jadwal_hari_ini' })

  sleep(0.3 + Math.random() * 0.7)

  // --- Langkah 2: peta kursi (GET /api/publik/kursi?jadwal=...) ---
  const rKursi = http.get(`${BASE_URL}/api/publik/kursi?jadwal=${encodeURIComponent(jadwalId)}`, {
    headers,
    tags: { langkah: 'peta_kursi' },
    responseCallback: http.expectedStatuses(200),
    timeout: TIMEOUT,
  })
  waktuKursi.add(rKursi.timings.duration, { langkah: 'peta_kursi' })
  if (rKursi.status === 429) kenaBatas429.add(1)
  check(rKursi, { 'peta kursi 200': (r) => r.status === 200 }, { langkah: 'peta_kursi' })

  sleep(0.3 + Math.random() * 0.7)

  // --- Langkah 3: POST /api/publik/pesan (DRY-RUN, berhenti di validasi) ---
  // kursi_ids & penumpang sengaja KOSONG -> server menjawab 400
  // "Pilih minimal 1 kursi dan isi minimal 1 penumpang." SEBELUM menyentuh
  // tabel pesanan/kursi. Yang terukur: jaringan + fungsi server + baca saklar
  // platform + RPC rate limit (2 perjalanan ke database).
  const payloadPesan = JSON.stringify({
    jadwal_id: jadwalId,
    kursi_ids: [],
    penumpang: [],
    nomor_hp: '',
  })
  const rPesan = http.post(`${BASE_URL}/api/publik/pesan`, payloadPesan, {
    headers,
    tags: { langkah: 'pesan_validasi' },
    responseCallback: http.expectedStatuses(400),
    timeout: TIMEOUT,
  })
  waktuPesan.add(rPesan.timings.duration, { langkah: 'pesan_validasi' })
  if (rPesan.status === 429) kenaBatas429.add(1)
  check(
    rPesan,
    { 'pesan ditolak validasi (400)': (r) => r.status === 400 },
    { langkah: 'pesan_validasi' }
  )

  sleep(0.3 + Math.random() * 0.7)

  // --- Langkah 4: GET /api/publik/metode (DRY-RUN, pesanan palsu -> 404) ---
  // Mengukur jalur baca "daftar metode & biaya" (halaman /pembayaran) tanpa
  // perlu pesanan sungguhan. UUID palsu -> server menjawab 404 setelah baca DB.
  const rMetode = http.get(
    `${BASE_URL}/api/publik/metode?pesanan=00000000-0000-0000-0000-000000000000`,
    {
      headers,
      tags: { langkah: 'metode_404' },
      responseCallback: http.expectedStatuses(404),
      timeout: TIMEOUT,
    }
  )
  waktuMetode.add(rMetode.timings.duration, { langkah: 'metode_404' })
  if (rMetode.status === 429) kenaBatas429.add(1)
  check(rMetode, { 'metode 404 (jalur baca)': (r) => r.status === 404 }, { langkah: 'metode_404' })

  // Jeda "berpikir" pembeli 1–3 detik sebelum membuka ulang (think time).
  sleep(1 + Math.random() * 2)
}

// ---------------------------------------------------------------------------
// 8. Ringkasan tambahan (dicetak di akhir tes + berkas hasil-beban.json)
// ---------------------------------------------------------------------------
export function handleSummary(data) {
  const ambil = (nama) => data.metrics[nama] && data.metrics[nama].values
  const ang = (v, d = 2) => (typeof v === 'number' ? v.toFixed(d) : '-')
  const baris = []
  baris.push('')
  baris.push('===== RINGKASAN UJI BEBAN CHECKOUT =====')
  baris.push(`Target           : ${BASE_URL}`)
  baris.push(`Puncak VU        : ${VUS}`)
  baris.push(`Total iterasi    : ${ambil('iterasi_checkout') ? ambil('iterasi_checkout').count : '-'}`)
  const gagal = ambil('http_req_failed')
  baris.push(`Request gagal    : ${gagal ? ang(gagal.rate * 100) + '%' : '-'}`)
  const k429 = ambil('kena_batas_429')
  baris.push(`Kena rate limit  : ${k429 ? ang(k429.rate * 100) + '%' : '-'}`)
  for (const m of ['waktu_jadwal', 'waktu_kursi', 'waktu_pesan', 'waktu_metode']) {
    const v = ambil(m)
    if (!v) continue
    baris.push(
      `${m.padEnd(16)} : avg ${ang(v.avg)}ms | p95 ${ang(v['p(95)'])}ms | p99 ${ang(v['p(99)'])}ms | max ${ang(v.max)}ms`
    )
  }
  const semua = ambil('http_req_duration')
  if (semua) {
    baris.push(
      `http_req_duration: avg ${ang(semua.avg)}ms | p95 ${ang(semua['p(95)'])}ms | p99 ${ang(semua['p(99)'])}ms`
    )
  }
  baris.push('========================================')
  baris.push('')
  const namaBerkas = __ENV.HASIL_JSON || 'hasil-beban.json'
  return {
    stdout: `${baris.join('\n')}\n`,
    [namaBerkas]: JSON.stringify(data, null, 2),
  }
}
