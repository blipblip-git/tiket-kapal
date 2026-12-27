# UJI BEBAN — CHECKOUT PUBLIK (k6)

Dokumen ini menjelaskan cara menjalankan, membaca, dan menindaklanjuti uji beban
alur **checkout pembeli** (`jadwal-hari-ini` → `kursi` → `pesan` → `metode`)
sebelum hari promo. Skrip: `scripts/loadtest-checkout.js`.

## 1. Apa yang diuji (dan yang TIDAK diuji)

| Langkah | Endpoint | Hasil yang diharapkan |
|---|---|---|
| 1 | `GET /api/publik/jadwal-hari-ini` | 200 (daftar rute hari ini) |
| 2 | `GET /api/publik/kursi?jadwal=<uuid>` | 200 (nomor kursi terpakai) |
| 3 | `POST /api/publik/pesan` dengan `kursi_ids: []`, `penumpang: []`, `nomor_hp: ''` | **400** (ditolak validasi) |
| 4 | `GET /api/publik/metode?pesanan=00000000-0000-0000-0000-000000000000` | **404** |

Semua langkah **aman**: tidak ada pesanan dibuat, tidak ada kursi dikunci, tidak
ada panggilan Midtrans. `pesan` berhenti di validasi (sebelum tabel `pesanan` /
`kursi`). `jadwal-hari-ini` **bisa membuat baris `jadwal` hari ini** (tanpa
kursi) — karena itu uji hanya boleh ke **lokal / DEMO**, bukan produksi.

Guard: host `tiket-kapal.vercel.app`, `lintasair.com`, `www.lintasair.com`,
`app.lintasair.com` ditolak sebelum satu request dikirim (exit 107). Buka hanya
dengan `IZINKAN_PRODUKSI=1` (butuh persetujuan pemilik).

## 2. Prasyarat

- k6 terpasang (`k6 version`). Panduan: https://grafana.com/docs/k6/latest/set-up/install-k6/
- Server target hidup + DB DEMO (`.env.development.local`).
  Untuk angka nyata **pakai build produksi**, bukan `next dev`:

```bash
set -a; . ./.env.development.local; set +a
npx next build && npx next start -p 3000
```

`next dev` 3–5x lebih lambat (kompilasi Turbopack) → hasil tidak mewakili produksi.

## 3. Menjalankan

```bash
# uji asap ~25 detik (skrip & target hidup?)
SINGKAT=1 VUS=10 npm run uji:beban

# skenario penuh (~5,5 menit: 10% -> 50% -> 100% -> tahan 2 menit -> turun)
npm run uji:beban

# + dashboard web real-time di http://127.0.0.1:5665
npm run uji:beban:dashboard

# ekspor laporan HTML (buka di browser setelah tes)
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=hasil-beban.html npm run uji:beban

# naik ke 1000 VU (hari promo)
VUS=1000 IP_POOL=30000 npm run uji:beban

# ke DEMO online
BASE_URL=https://demo.lintasair.com npm run uji:beban
```

Variabel lingkungan: `BASE_URL` (default `http://localhost:3000`),
`VUS` (default 100), `IP_POOL` (default `VUS × 30`), `IP_PALSU=0`,
`JADWAL_ID=<uuid>` (kalau jadwal hari ini kosong), `SINGKAT=1`,
`HASIL_JSON=<nama>.json`, `IZINKAN_PRODUKSI=1`.

Keluaran: ringkasan di terminal + `hasil-beban.json` (metrik mentah; jangan
di-commit — sudah pola berkas sementara).

## 4. Threshold (batas lulus/gagal)

| Metrik | Batas |
|---|---|
| `http_req_failed` | < 1% |
| `http_req_duration` | p95 < 1500 ms, p99 < 3000 ms |
| `waktu_jadwal` (langkah 1) | p95 < 800 ms, p99 < 2000 ms |
| `waktu_kursi` (langkah 2) | p95 < 1200 ms, p99 < 2500 ms |
| `waktu_pesan` (langkah 3) | p95 < 1500 ms, p99 < 3000 ms |
| `waktu_metode` (langkah 4) | p95 < 800 ms, p99 < 2000 ms |
| `checks` | > 99% |
| `kena_batas_429` | dilaporkan (bukan threshold) — penanda rate limit |

Timeout per request 15 detik (lewat itu dihitung gagal).

Catatan `kena_batas_429`: di Vercel `x-forwarded-for` ditimpa platform, jadi IP
palsu tidak berlaku → jawaban 429 wajar muncul dan itu **proteksi rate limit**,
bukan server jenuh. Untuk kapasitas murni, ukur di lokal/staging.

## 5. Hasil uji lokal — 27 Des 2026 (DB DEMO, `next start` 1 proses)

Laptop yang sama memikul k6 + server; DB DEMO di cloud (Singapura).

| VU (SINGKAT, 25 dtk) | Iterasi | Gagal | p95 jadwal | p95 kursi | p95 pesan | p95 metode | p95 total |
|---|---|---|---|---|---|---|---|
| 25 | 84 | 0% | 1.576 ms | 2.371 ms | 608 ms | 732 ms | 1.655 ms |
| 50 | 167 | 0% | 1.640 ms | 2.315 ms | 1.269 ms | 958 ms | 1.716 ms |
| 100 | 282 | 0% | 3.728 ms | 3.831 ms | 1.265 ms | 1.045 ms | 3.106 ms |
| 150 | 153 | 10,9% | 15.001 ms (timeout) | 8.989 ms | 1.671 ms | 1.126 ms | 15.000 ms |
| 300 | 308 | 25,7% | 15.001 ms | 15.001 ms | 11.069 ms | 4.227 ms | 15.001 ms |
| 1000 | 1044 | 30,2% | 15.001 ms | 15.001 ms | 15.001 ms | 13.602 ms | 15.001 ms |

Uji **skenario penuh** (ramp 30 dtk → 50 VU → 100 VU → tahan 2 menit → turun):

| VU | Iterasi | Gagal | p95 jadwal | p95 kursi | p95 pesan | p95 metode | p95 total |
|---|---|---|---|---|---|---|---|
| 100 (ramp penuh, ±5,5 mnt) | 2.650 | 0% | 2.796 ms | 2.687 ms | 1.086 ms | 850 ms | 2.185 ms |

Temuan:

- **Titik jenuh lokal: ~100–150 VU** (beban dinaikkan mendadak). Sampai 100 VU
  tidak ada request gagal; dengan ramp bertahap 100 VU bertahan 5,5 menit tanpa
  gagal (p95 total 2,2 dtk). Di 150 VU `jadwal-hari-ini` mulai timeout 15 dtk
  (10,9% gagal); di 1000 VU 30,2% gagal.
- **Plafon throughput ± 42 iterasi/detik (≈ 170 request/detik)** di 1000 VU —
  hanya ~4x throughput 100 VU walau beban 10x. Artinya antrean, bukan kapasitas.
- **Latensi dasar sudah tinggi di beban kecil** (`jadwal` 1,6 dtk, `kursi` 2,4
  dtk pada 25 VU). Penyebab: 3–4 perjalanan bolak-balik ke Supabase per request
  (rate limit RPC + jadwal + kursi_pakai + kapal/fee) dikerjakan berurutan, dari
  laptop Indonesia ke DB Singapura. Bukan karena jumlah VU.
- **Error server saat 1000 VU:** `TypeError: fetch failed` (642 kali di log) —
  `fetch` ke Supabase gagal saat ribuan koneksi mengantre di satu proses Node;
  `jadwal-hari-ini` sempat membalas 500 karenanya. `fn_rate_limit` juga ikut
  gagal (`rate limit bersama tidak tersedia: TypeError: fetch failed`) lalu jatuh
  ke penghitung memori (proteksi tetap jalan, tapi tidak bersama).
- **`kursi` paling berat**: 3 query berurutan + `Cache-Control: no-store`
  (tanpa cache CDN), padahal dipanggil setiap pembeli membuka peta kursi.
- **`jadwal-hari-ini` & `metode` punya cache CDN** (`s-maxage=30` / `s-maxage=60`)
  — di Vercel mayoritas permintaan dijawab CDN tanpa menyentuh DB, jadi angka di
  atas adalah skenario **terburuk** (cache kosong total).

## 6. Rekomendasi sebelum hari promo

1. **Ukur ulang di DEMO online (Vercel), bukan lokal.** Vercel menjalankan fungsi
   per-request (tidak berbagi satu proses Node); angkanya akan berbeda. Lokal
   hanya untuk mencari kemacetan logika query.
2. **Kurangi perjalanan DB berurutan (paling menguntungkan):** gabungkan
   `lepasKunciKedaluwarsa` + `nomorKursiTerpakai` di `kursi` jadi satu RPC
   (sekarang 3–4 round-trip), dan ambil `jadwal` + `kapal`/`fee` dengan
   `Promise.all`.
3. **Jangan panggil `fn_rate_limit` sebagai round-trip tambahan di endpoint baca
   publik yang sudah di-cache CDN.** `jadwal-hari-ini`/`metode` dilindungi CDN
   30–60 dtk; rate limit bisa dipasang setelah cache atau batasnya dinaikkan.
4. **Peta kursi boleh `s-maxage=5..10`** (sekarang `no-store`). Paling lama
   pembeli melihat kursi terisi 10 dtk lebih lama; keamanan kursi tetap dijaga di
   POST `pesan`.
5. **Pantau 5xx + `fetch failed` di log Vercel** selama promo; kalau muncul,
   penyebabnya hampir pasti koneksi ke Supabase (pakai pooler, bukan koneksi
   langsung per request).
6. **Angka perencanaan:** desain sekarang ≈ 100 VU bersamaan / ± 42 checkout
   selesai per detik di satu proses lokal. Kalau promo memperkirakan > 300
   pembeli bersamaan, kerjakan dulu butir 2 dan 3.

## 7. Setelah uji — bersih-bersih

`/api/publik/pesan` mencatat baris `public.rate_limit` per IP palsu
(`publik-pesan|10.x.y.z`, `publik-kursi|...`, dst) di **DB DEMO**. Baris
kedaluwarsa disapu `fn_rate_limit` (peluang 5% per panggilan, umur > 1 hari).
Bersihkan sekarang lewat SQL Editor DEMO:

```sql
-- Khusus DB DEMO (wymrqolithdsreganqpr). JANGAN dijalankan di REAL.
delete from public.rate_limit where kunci like 'publik-%|10.%';
```

`jadwal-hari-ini` bisa menambah baris `jadwal` hari ini (tanpa kursi) untuk
template yang belum punya — itu jadwal yang benar untuk hari ini dan ikut
terhapus oleh tombol **Hapus Semua Data Demo**.

## 8. Hasil DEMO online (Vercel, `demo.lintasair.com`) — 27 Des 2026

Uji yang sama dijalankan ke **deployment Vercel** (kode sama, DB DEMO), bukan
lokal. Ini yang mendekati "real": fungsi jalan di region `sin1` (satu region
dengan database), `jadwal-hari-ini` & `metode` dilayani cache CDN.

| VU (SINGKAT) | Iterasi | p95 jadwal | p95 kursi | p95 pesan | p95 metode | p95 total | p99 total |
|---|---|---|---|---|---|---|---|
| 100 | 411 | 520 ms | 1.469 ms | 723 ms | 459 ms | 929 ms | 1.585 ms |
| 300 | 789 | 4.142 ms | 2.758 ms | 2.655 ms | 2.504 ms | 3.273 ms | 4.279 ms |

- **Jauh lebih cepat dari lokal** pada 100 VU: `jadwal-hari-ini` 520 ms (lokal
  3,7 dtk), `kursi` 1,47 dtk (lokal 3,8 dtk), total p95 929 ms (lokal 3,1 dtk).
  Dua sebab: CDN cache (`x-vercel-cache: STALE`, `age` puluhan detik) dan DB satu
  region dengan fungsi.
- **Tetapi 51,9% (100 VU) / 75% (300 VU) request gagal karena 429 rate limit,
  BUKAN karena server jenuh.** Vercel menimpa `x-forwarded-for` sehingga semua VU
  dihitung **satu IP** (`publik-kursi|114.122.238.175` = 1.200 panggilan dalam
  25 dtk). Batas `pesan` 20/10 menit, `jadwal`/`metode` 120, `kursi` 240 → habis
  dalam hitungan detik. Jadi **uji >100 VU ke Vercel tidak bisa mengukur
  kapasitas** tanpa menaikkan batas rate limit dulu (atau mengecualikan IP
  penguji).
- **Temuan untuk hari promo:** batas 120 permintaan/10 menit per IP untuk
  `jadwal-hari-ini` dan `metode` juga dirasakan pembeli nyata yang berbagi IP
  (kantor/warnet/NAT operator). Kalau satu IP dipakai > ~20 pembeli sekaligus,
  mereka akan melihat "Terlalu banyak permintaan" — pertimbangkan menaikkan batas
  endpoint BACA (bukan `pesan`) atau menghitung per kombinasi IP+UA.
- Angka p95 300 VU di tabel atas **tidak murni** — k6 ikut berjalan di laptop
  yang sama (300 VU + TLS) sehingga sebagian kelambatan berasal dari sisi penguji.
- **Produksi (REAL) belum diuji** — guard menolak, perlu izin pemilik
  (`IZINKAN_PRODUKSI=1`) + jam sepi + batas rate limit REAL dinaikkan sementara.

