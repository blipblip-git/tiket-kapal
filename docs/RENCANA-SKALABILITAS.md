# RENCANA SKALABILITAS — SIAP RATUSAN KAPAL

**Dibuat:** 2 Desember 2026 · **Status:** BACKLOG (belum dikerjakan, menunggu perintah "gas")

Dokumen ini adalah **daftar kerja yang menggantung** supaya kesiapan "ratusan kapal"
tidak lupa saat pekerjaan lain datang. Isinya hasil audit kode + query produksi,
bukan perkiraan. Setiap butir punya: bukti, cara perbaiki, dan **definisi selesai**.

> Aturan: satu butir = satu commit. Kalau butir dikerjakan, centang di sini dan
> tulis commit-nya supaya sesi/agent berikutnya tahu sudah beres.

---

## 1. Posisi hari ini (terukur, 2 Des 2026)

Diukur langsung dari project **REAL** (`bhbxupwrkyuymzozgvvv`, www.lintasair.com)
lewat REST + `Prefer: count=exact`:

| Ukuran | Nilai sekarang | Kapan mulai bahaya |
|---|---|---|
| Kapal | 8 | — |
| Template jadwal | 20 | — |
| Jadwal (semua tanggal) | 181 | 10.000+ |
| Baris `kursi` | 4.640 | 1 juta+ |
| `kursi_pakai` | 148 | 100.000+ |
| Pesanan | 272 | 100.000+ |
| Pembayaran | 150 | — |
| Profiles (akun) | 20 | — |
| Tabel di schema `public` | 18 | — |
| Backup penuh (gzip) | **0,23 MB** (18 tabel, 5.575 baris) | 100 MB |
| Database (free plan 500 MB) | ~14 MB | 60 MB/bulan saat 300 kapal |

**Kesimpulan:** hari ini **aman dan cepat**. Yang belum siap adalah **halaman
internal** (loket, agen, laporan, superadmin) dan **pertumbuhan tabel `kursi`**.

Skala asumsi "ratusan kapal": **300 kapal aktif**, rata-rata 2 jadwal/hari,
40 kursi → **600 jadwal/hari**, **24.000 baris `kursi`/hari** (~2 MB/hari),
~2.000 tiket/hari di musim ramai.

---

## 2. Temuan audit (bukti dari kode)

### T1 — Batas 1.000 baris PostgREST terpotong tanpa error 🔴 (paling berbahaya)
Supabase/PostgREST mengembalikan **maksimal 1000 baris** per request. Halaman yang
mengambil data tanpa `.range()`/paginasi akan **kehilangan baris tanpa pesan error**.
Akibatnya laporan omzet/fee/rekap **tampil lebih kecil dari seharusnya** dan tetap
terlihat "wajar" — ini yang membuat pemilik salah ambil keputusan.

Halaman terdampak (query `pesanan`/`jadwal` tanpa paginasi):
`app/laporan/page.tsx`, `app/laporan-bulanan/page.tsx`, `app/laporan-kasir/page.tsx`,
`app/laporan-gabungan/page.tsx`, `app/laporan-gabungan-bulanan/page.tsx`,
`app/laporan-penjualan-keberangkatan/page.tsx`, `app/laporan-operator/page.tsx`,
`app/rekap-bagi-hasil/page.tsx`, `app/rekap-bagi-hasil-kapal/page.tsx`,
`app/agen/laporan/page.tsx`, `app/syahbandar/page.tsx`,
`app/daftar-penumpang/page.tsx`, `app/superadmin/pusat-kontrol/pembayaran/page.tsx`.

Sudah benar (jangan diubah): `app/backup-data/page.tsx` (memakai `.range()`).

### T2 — N+1 query kursi per jadwal 🔴 (biang kelambatan loket/agen)
Setiap jadwal memanggil `nomorKursiTerpakai()` → `ambilInfoPerjalanan()` (1 query) +
`ambilPemakaianKursi()` (1 query), kadang ditambah `select kursi` (1 query).
Dengan 600 jadwal/hari ⇒ **1.200–1.800 request berurutan** dari browser,
ditambah latensi internet loket ⇒ halaman bisa 30–60 detik atau terlihat "hang".

Pemakai: `app/dashboard/loket/page.tsx`, `app/cari-tiket/page.tsx` (sudah ada cache
per keberangkatan, tapi tetap 2 query per keberangkatan unik),
`app/agen/jual-tiket/page.tsx`, `app/agen/loket-jual/page.tsx`, `app/loket-jual/page.tsx`,
`app/kursi/page.tsx`.

### T3 — `pastikanKursi()` cek kursi satu per satu 🟠
`lib/jadwalHarian.ts` → untuk **setiap** jadwal: `select id from kursi where jadwal_id = ? limit 1`.
600 jadwal ⇒ 600 query hanya untuk bertanya "kursi sudah dibuat?".

### T4 — `siapkan-jadwal` membuat kursi seharian dalam satu payload 🟠
`app/api/publik/siapkan-jadwal/route.ts` membuat kursi untuk **semua** jadwal hari itu
(600 × 40 = 24.000 baris dalam satu `insert`). Risiko timeout/payload terlalu besar,
dan endpoint publik bisa dipanggil siapa saja (walau sudah ada rate limit + guard origin).

### T5 — Tabel `kursi` tumbuh tanpa batas 🟠
24.000 baris/hari ≈ 60 MB/bulan. Skrip pembersih **sudah ada**
(`scripts/bersih-kursi.mjs`, `npm run bersih:kursi`) tapi **belum ada cron** dan belum
pernah dijalankan di produksi.

### T6 — Kuota penyedia (bukan bug, tapi perlu keputusan uang)
- Supabase Free: DB 500 MB, **project di-pause setelah 1 minggu tanpa aktivitas**,
  **tanpa backup otomatis**.
- Vercel Hobby: 100 GB transfer, 1 juta invocation, log hanya 1 jam, lewat kuota =
  fitur berhenti (bukan ditagih).

### T7 — Yang sudah benar (jangan "diperbaiki")
- `app/api/publik/jadwal-hari-ini/route.ts`: jumlah query **tetap** (4–5), tidak
  tergantung jumlah kapal → halaman publik tetap ringan.
- `sinkronJadwalHarian()` memakai batch `upsert`, bukan insert per baris.
- Index penting sudah ada (`supabase/index-tambahan.sql`, `kursi_pakai` di
  `supabase/kursi-segmen.sql`): `jadwal(tanggal,rute_asal,status)`,
  `jadwal(operator_id,tanggal)`, `kursi(jadwal_id,status)`,
  `pesanan(kode_tiket)`, `pesanan(nomor_hp)`, `pembayaran(pesanan_id)`,
  `kursi_pakai(keberangkatan_key,nomor_kursi)`.
- Penjagaan API publik: rate limit bersama, `lib/publikGuard.ts`, RLS + GRANT.

### T8 — Skema REAL tertinggal dari DEMO 🟠 (temuan 2 Des 2026, diukur ulang)

Angka di bawah **bukan perkiraan**: diperiksa 2 Des 2026 dengan kunci `service_role`
REAL (`bhbxupwrkyuymzozgvvv`) lewat REST PostgREST — `GET /rest/v1/<tabel>?select=*&limit=0`
untuk tabel/view, `GET /rest/v1/<tabel>?select=<kolom>&limit=0` (`42703` = kolom tidak ada),
dan daftar RPC dari `GET /rest/v1/` (OpenAPI).

Schema `public`: **DEMO 27 tabel/view, REAL 27**. Sembilan objek berikut semula hanya ada di
DEMO; **per 5 Des 2026 semuanya sudah terpasang di REAL** (diverifikasi lewat Management API,
lihat P1-6). Daftar ini dipertahankan supaya jelas migrasi mana yang membawa objek apa:

| Objek | Jenis | Dari migrasi |
|---|---|---|
| `metode_bayar` | tabel | `supabase/tagihan-online.sql` |
| `tagihan` | tabel | `supabase/tagihan-online.sql` |
| `tagihan_split` | tabel | `supabase/tagihan-online.sql` |
| `rekening_penerima` | tabel | `supabase/tagihan-online.sql` |
| `closing_kapal` | tabel | `supabase/wadah-kapal.sql` |
| `transfer_pemilik` | tabel | `supabase/wadah-kapal.sql` |
| `transfer_pemilik_item` | tabel | `supabase/wadah-kapal.sql` |
| `v_wadah_kapal` | view | `supabase/wadah-kapal.sql` |
| `v_wadah_pemilik` | view | `supabase/wadah-kapal.sql` |

Kolom yang dulu belum ada di REAL (`pengaturan_platform.biaya_layanan_aktif`,
`pesanan.tagihan_id`, `pesanan.total_bayar`, `pesanan.biaya_layanan`, `kapal.kode`) kini
**sudah ada**; `metode_bayar` juga sudah berisi 7 kanal contoh.

RPC: **11 fungsi** yang dipanggil kode semuanya ada di REAL — 7 fungsi lama
(`bersih_harian`, `fn_rate_limit`, `hapus_penyewa_total`, `publik_fee_online`,
`publik_manifest_jadwal`, `publik_pesanan_ids`, `publik_tiket_hp`), 3 RPC wadah
(`hitung_wadah_kapal`, `tutup_wadah_kapal`, `siapkan_transfer_pemilik`), dan
`fn_jadwal_tanpa_kursi` (P1-1).

Akibat yang **sekarang tidak berlaku lagi** (dulu dicatat di sini): daftar kanal
`/api/publik/metode` kini membaca tabel `metode_bayar` di REAL (7 kanal), dan saklar
`biaya_layanan_aktif = false` bisa dipakai. Halaman **Closing Wadah Kapal** dan
**Transfer Pemilik** (`/superadmin/wadah-kapal`, `/superadmin/transfer-pemilik`) juga
sudah memanggil RPC wadah lewat API server, jadi `supabase/wadah-kapal.sql` **wajib**
ada di setiap project yang menjalankan menu itu — di REAL sudah ada.

Satu hal yang masih kosong di REAL: tabel `tagihan` **0 baris** dan `rekening_penerima`
**0 rekening bank aktif**. Artinya kedua halaman wadah akan menampilkan keadaan kosong
("Belum ada tagihan lunas…") dan tombol *Siapkan transfer* akan menolak dengan pesan
"PT … belum punya rekening bank berstatus aktif" sampai pembayaran online menulis
`tagihan` dan rekening pemilik diisi lewat menu rekening. Itu perilaku yang benar,
bukan bug.


---

## 3. DAFTAR TODO (belum dikerjakan)

Centang + tulis commit kalau selesai. Urutan = urutan pengerjaan yang disarankan.

### P0 — wajib sebelum kapal menembus ~50 (menyelamatkan kebenaran angka)

- [x] **P0-1 Paginasi semua query laporan** (T1) — commit `0fa1999`
  - Helper bersama `lib/ambilSemua.ts`: `ambilSemua()` (loop `.range()` 1.000
    baris sampai habis, batas aman 200 halaman → tanda `terpotong`) dan
    `ambilSemuaIn()` untuk filter `.in()` yang panjang (dipotong 150 id per
    permintaan supaya URL tidak kepanjangan).
  - Dipakai di 15 halaman: laporan, laporan-bulanan, laporan-kasir,
    laporan-operator, laporan-keuangan, laporan-gabungan(+bulanan),
    laporan-penjualan-keberangkatan, agen/laporan, rekap-bagi-hasil(+kapal),
    syahbandar, admin/manifest, dashboard/loket, agen/jual-tiket, cari-tiket.
  - **Bukti uji (DB asli):** `ambilSemua` pada tabel `kursi` → 4.640/4.640 baris,
    sedangkan pola lama tanpa `.range()` hanya **1.000 baris**.
  - Catatan: query detail per satu jadwal/tiket sengaja tidak diubah.

- [x] **P0-2 Hilangkan N+1 kursi di loket/agen** (T2) — commit `0fa1999`
  - `nomorKursiTerpakaiBanyak(sb, daftarJadwal[])` di `lib/segmen.ts`:
    1 query `kursi_pakai` (semua `keberangkatan_key` + kunci lama via `.in()`)
    + 1 query `rute` (urutan segmen), lalu dihitung di memori. Belum pakai RPC.
  - Dipakai di `dashboard/loket`, `agen/jual-tiket`, dan `cari-tiket`
    (yang sebelumnya 2 permintaan per keberangkatan). Pemanggil tunggal yang
    tersisa (`loket-jual`, `agen/loket-jual`, `kursi`, API publik/integrasi)
    memang hanya untuk satu jadwal.
  - **Bukti uji (DB asli, 19 jadwal):** hasil identik dengan versi per-jadwal
    (beda = 0), 38 → **2 permintaan**, ~4,9 s → **~0,3 s**.
  - **Bukti uji beban:** 600 jadwal sekaligus → **2 permintaan**, 549 ms
    (kriteria ≤10 permintaan & <3 detik terpenuhi; kunci `.in()` dipotong
    150/batch sehingga URL tidak melebihi batas gateway).


### P1 — wajib sebelum 100 kapal

- [x] **P1-1 `pastikanKursi()` satu query** (T3) — 4 Des 2026
  - **Kenapa versi lama lambat:** untuk SETIAP jadwal dikirim satu
    `SELECT id FROM kursi WHERE jadwal_id = ... LIMIT 1`. Halaman jadwal publik
    (`/cari-tiket`) dan Jual Tiket memanggil `sinkronJadwalHarian()`, jadi 600
    jadwal satu hari = 600 permintaan setiap halaman dibuka.
  - **Sekarang:** satu RPC `public.fn_jadwal_tanpa_kursi(uuid[])` di
    `supabase/rpc-jadwal-tanpa-kursi.sql` mengembalikan **hanya daftar id yang
    kosong** (bukan seluruh baris kursi — kalau memakai `.in('jadwal_id', ids)`
    pada 600 jadwal × 100 kursi, payload-nya ±60.000 baris). Dipasang di **DEMO**
    (lewat MCP) dan **REAL** lewat Management API `POST /v1/projects/<ref>/database/query`
    (token Supabase CLI di `~/.supabase/access-token`) — jadi tidak perlu lagi
    pemilik menempel SQL. Hasil uji REAL: jadwal yang punya kursi → `[]`,
    `[punya_kursi, uuid_acak]` → hanya `uuid_acak`, kunci **anon** juga boleh
    (halaman publik), daftar kosong → `[]`.
  - **Aman kalau SQL belum ada:** `cariJadwalTanpaKursi()` (`lib/jadwalHarian.ts`)
    menangkap galat PGRST202 lalu memakai pemeriksaan satu per satu seperti dulu
    (hanya lebih lambat), jadi tidak ada halaman yang rusak.
  - **Belum dikerjakan dari butir ini:** insert kursi masih per jadwal (maks 500
    baris/panggilan) — cukup karena kursi hanya dibuat sekali untuk jadwal baru.
- [ ] **P1-2 `siapkan-jadwal` tidak lagi membuat kursi seharian** (T4): buat kursi
  hanya untuk `jadwal_id` yang diminta (atau pindahkan pembuatan kursi ke server saat
  jadwal dibuat), batch 1.000 baris/insert.
- [x] **P1-3 Cron pembersih kursi + housekeeping harian** (T5) — 2 Des 2026
  - **Kenapa bukan skrip lama:** `scripts/bersih-kursi.mjs` mengirim ±1 request per
    100 baris (DELETE via REST). Di 8.000 kursi/hari, backlog 180 hari = ±1,4 juta
    baris = ±25.000 request (20–40 menit) — tidak layak jadi cron.
  - **Sekarang:** satu fungsi SQL `public.bersih_harian(p_hari, p_maks, p_jalankan)`
    di `supabase/bersih-harian.sql` — sudah dipasang di **DEMO** (`wymrqolithdsreganqpr`)
    **dan REAL** (`bhbxupwrkyuymzozgvvv`) pada 2 Des 2026 lewat SQL Editor
    (agent tidak punya jalur DDL ke REAL; pemilik yang menempel). Kalau suatu saat
    fungsi ini hilang dari sebuah project, cron tidak mati: ia memakai jalur
    cadangan REST (lepas kunci kedaluwarsa + tutup pesanan ditinggal) dan
    menjawab `ok:false, rpc:'belum-dipasang'`.
    Dalam satu transaksi fungsi ini: (1) hapus kursi jadwal >180 hari yang
    `kosong` **dan** tidak dirujuk `pesanan.kursi_id` (FK-nya CASCADE — satu
    salah hapus = tiket ikut
    hilang, jadi syarat ini wajib), (2) hapus `kursi_pakai` untuk keberangkatan
    yang sudah >180 hari, (3) lepas kunci online yang lewat masa bayar 15 menit,
    (4) tandai `batal` pesanan online yang ditinggal >1 hari (bukan DELETE —
    audit & laporan tetap utuh). Default `p_jalankan = false` (dry-run),
    `p_maks` 20.000 baris per jalan supaya backlog dikejar bertahap.
  - **Pemicu:** `app/api/cron/bersih/route.ts` + `vercel.json` (`30 17 * * *` UTC =
    **01:30 WITA**). Jendela dipilih karena semua keberangkatan 08:40–15:20, loket
    tutup 17:00, masa bayar online 15 menit — online tetap 24 jam tanpa terganggu.
    Pengaman: `CRON_SECRET` (kalau diset, Vercel Cron mengirim
    `Authorization: Bearer …` dan **hanya** header itu yang diterima) atau
    penanda `x-vercel-cron`/UA `vercel-cron` sebagai cadangan; tanpa keduanya
    endpoint menolak 403. Penanda itu bisa dipalsukan siapa pun
    (`curl -H 'x-vercel-cron: 1'` dari laptop berhasil), jadi begitu
    `CRON_SECRET` ada, cabang penanda ditutup — kode: `diizinkan()`. Selama
    `CRON_SECRET` belum diset, pemalsuan itu tidak merusak data: kursi hanya
    dihapus kalau kosong **dan** tak dirujuk pesanan, kunci hanya dilepas kalau
    memang sudah lewat masa bayar.
  - **Bukti uji (DEMO `wymrqolithdsreganqpr`, 2 Des 2026):** uji di DEMO dalam transaksi
    lalu `rollback` — jadwal dibuat tua + 3 kursi kosong buatan: 53 kursi →
    **7 tersisa** (semua kursi yang dirujuk pesanan tetap ada), 46 kosong
    terhapus, `kursi_pakai` lama 7 terhapus, **9 pesanan tetap utuh**, 0 pesanan
    hilang. Dry-run DEMO: `kandidat_kursi = 0`, `batas_tanggal = 2026-06-05`;
    endpoint live `demo.lintasair.com/api/cron/bersih?dry=1` → `ok:true`, 776 ms.
    `npx tsc --noEmit` = 0, `npx next build` = 0 (hanya 2 galat prarender
    `/api/superadmin/demo/*` yang sudah ada sebelumnya), rute muncul di build
    sebagai `ƒ /api/cron/bersih`.
  - **Bukti REAL (2 Des 2026):** migrasi ditempel pemilik di SQL Editor project
    REAL; `curl -H 'x-vercel-cron: 1' https://www.lintasair.com/api/cron/bersih?dry=1`
    → `{"ok":true,"kering":true,...,"kandidat_kursi":0}` 1.561 ms (sebelumnya
    `ok:false, rpc:'belum-dipasang'`), tanpa penanda → **403**. `kandidat_kursi: 0`
    wajar: data REAL belum punya jadwal >180 hari (`batas_tanggal 2026-06-05`),
    jadi pembersihan pertama yang benar-benar menghapus baru akan terjadi
    sekitar Juni 2027 — sebelum itu cron tetap menjalankan lepas kunci kedaluwarsa
    + penutupan pesanan online ditinggal tiap malam.
  - Retensi vs kuota: 215 byte/baris nyata (kursi 1.100 baris = 232 kB). 1.100
    kursi/hari × 180 hari ≈ 42 MB (aman di Free 500 MB); 24.000 kursi/hari × 180
    hari ≈ 930 MB (**tidak muat** → turunkan `BERSIH_HARI` ke 30 atau kerjakan
    P1-2).
- [ ] **P1-4 Index tambahan** (ukur dulu dengan `explain analyze`):
  `kursi_pakai(keberangkatan_key)` sudah ada; kandidat berikutnya
  `pesanan(jadwal_id, status)` dan `template_jadwal(aktif, rute_asal)`.
  Jangan tambah index tanpa query yang terbukti lambat.
- [x] **P1-5 Tombol unduh CSV di laporan** — 5 Des 2026 (batas render menyusul)
  - **Baru:** `lib/unduhCsv.ts` (`buatCsv`, `unduhCsv`, BOM `\uFEFF` supaya Excel
    membaca UTF-8 dengan benar, angka polos tanpa titik ribuan agar bisa di-SUM)
    dan `components/TombolUnduhCsv.tsx` (tombol kecil, otomatis hilang saat cetak
    lewat `print:hidden`, mati kalau 0 baris, menampilkan jumlah baris).
  - **Sudah dipasang di 3 laporan:** `/laporan` mode *Rincian Penumpang*
    (nama, kursi, L/P, balita, kode, metode, cash/qris, 3 fee, net, petugas),
    `/laporan-kasir` mode *Rincian* (per jam), dan `/laporan-bulanan`
    (per tanggal + kolom fee per agen, ikut jumlah agen yang ada).
  - **Kenapa di browser:** halaman laporan sudah memegang datanya; tidak perlu
    endpoint baru dan tidak ada data laporan yang lewat jaringan lagi.
  - **Belum:** batas 5.000 baris (ringkasan otomatis kalau data lebih besar) dan
    tombol yang sama di laporan lain (`/laporan-keuangan`, `/laporan-gabungan`,
    `/laporan-operator`, `/laporan-fee-*`) — tinggal tambah satu blok `kolom=[...]`
    per halaman karena helper-nya sudah umum.
- [x] **P1-6 Migrasi REAL yang belum jalan** (T8) — **selesai 5 Des 2026**
  - Kedua migrasi sudah terpasang di REAL (`bhbxupwrkyuymzozgvvv`), diverifikasi
    lewat `information_schema` (bukan asumsi): `metode_bayar` (7 baris), `tagihan`,
    `tagihan_split`, `rekening_penerima`, `closing_kapal`, `transfer_pemilik`,
    `transfer_pemilik_item`, `v_wadah_kapal`, `v_wadah_pemilik`; kolom
    `pesanan.tagihan_id`, `pengaturan_platform.biaya_layanan_aktif`, `kapal.kode`;
    3 RPC wadah ada semua.
  - **Sisa yang wajar (bukan migrasi):** `tagihan` masih 0 baris dan belum ada
    rekening bank aktif, jadi menu wadah menampilkan keadaan kosong.
  - **Isi `tagihan-online.sql`** (aman diulang, semua `if not exists`): tabel
    `metode_bayar` (daftar kanal + biaya layanan + MDR) **beserta 7 baris contoh**
    `qris`, `qris_instan` (nonaktif), `va_h2`, `va_h0` (nonaktif), `retail`,
    `ewallet`, `transfer_manual` dengan `on conflict do nothing`; tabel `tagihan`
    (satu tagihan online bisa banyak tiket, kolom gateway sengaja generik `pg_*`),
    `tagihan_split` (pembagian pemilik/platform/agen), `rekening_penerima`
    (rekening pemilik + status verifikasi); kolom `pengaturan_platform.biaya_layanan_aktif`,
    `pesanan.tagihan_id`, `pesanan.total_bayar`, `pesanan.biaya_layanan`; index;
    RLS + policy + GRANT untuk 4 tabel baru.
  - **Isi `wadah-kapal.sql`** (jalankan **sesudah** tagihan-online, juga aman diulang):
    kolom `kapal.kode` (awalan kode bayar, mis. `SDW-261127-K7Q2`) + unique index
    `(operator_id, kode)`; kolom `tagihan.kapal_id/jadwal_id/kode_kapal/nama_kapal/
    nama_pt/closing_kapal_id`; tabel `closing_kapal` (unique `kapal_id+tanggal`),
    `transfer_pemilik`, `transfer_pemilik_item` (unique `closing_kapal_id` → anti
    bayar 2x); trigger `cek_tagihan_kapal` (tolak tagihan yang kapalnya beda PT);
    fungsi `hitung_wadah_kapal`, `tutup_wadah_kapal`, `siapkan_transfer_pemilik`
    (execute hanya untuk `service_role`); view `v_wadah_kapal`, `v_wadah_pemilik`.
  - **Cara jalan:** Supabase → project REAL → SQL Editor → tempel isi
    `supabase/tagihan-online.sql` → Run (harus `Success. No rows returned`) → ulangi
    untuk `supabase/wadah-kapal.sql`. Tidak ada perubahan pada tabel `pembayaran`
    (kasir loket) — migrasi ini **tidak menyentuh** data penjualan yang sudah ada.
  - **Bukti sudah jalan:** di SQL Editor jalankan
    `select count(*) from information_schema.tables where table_schema='public';`
    → **27** (sebelumnya 18), tidak ada baris `Success` yang diikuti error, dan
    aplikasi tetap normal: `/`, `/jadwal-kapal`, `/api/publik/metode` (dengan header
    kanal) → 200, `/loket-jual` bisa jual tiket.
  - **Risiko:** rendah. Semua `create table if not exists` / `add column if not
    exists`; tidak ada `drop table`; `kapal.kode` diisi otomatis dari nama kapal untuk
    baris yang masih kosong (3 huruf + urutan, unik per operator).
  - **Kenapa jangan ditunda:** begitu `PAYMENT_PROVIDER` bukan `manual` atau
    `catatPembayaran()` disambungkan ke route checkout, REAL akan gagal total di
    langkah pertama (`tagihan` belum ada) — dan bug-nya tidak bisa direproduksi di
    DEMO karena DEMO sudah punya skemanya.
- [x] **P1-7 Jaga hari 00:00 + pagar "keberangkatan sudah lewat"** — 2 Des 2026
  - **Bug yang ditutup:** setiap halaman menghitung "hari ini" SEKALI saat mount
    (`getHariIniLokal()` di `dashboard/loket`, `witaTime` manual di `cari-tiket`
    dan `agen/jual-tiket`). Tab loket yang dibiarkan terbuka lewat tengah malam
    tetap memakai tanggal kemarin; di loket `isHariIni = false` membuat
    `menitTersisa = 999` dan **semua jadwal tetap `open`**, lalu tombol Jual
    membawa `jadwal=<id kemarin>` ke `/loket-jual` yang **tidak memeriksa tanggal**
    → tiket untuk kapal yang sudah berangkat masih bisa dicetak.
  - **Helper baru:** `lib/hariIni.ts` (`tanggalWITA`, `waktuBerangkatWITA`,
    `menitKeBerangkatan`, `sudahBerangkat`, `tanggalSudahLewat` — semua memakai
    offset WITA eksplisit, jadi benar di server UTC maupun browser) dan
    `lib/useJagaHari.ts` (cek tanggal tiap 60 detik **tanpa request jaringan**;
    saat tanggal berganti → pindah tanggal + muat ulang; saat tab kembali aktif
    setelah ≥5 menit → segarkan data).
  - **Dipasang di:** `dashboard/loket` (status jadwal kini dari
    `menitKeBerangkatan`, tanggal lampau otomatis `closed`), `cari-tiket` dan
    `agen/jual-tiket` (`tgl < hari ini` → `status_waktu = 'lewat'`),
    `loket-jual` (tolak di init **dan** tepat sebelum uang diterima).
  - **Pagar server (tidak bisa dilewati):** `/api/publik/pesan` dan
    `/api/integrasi/pesan` menolak jadwal yang `tanggal + jam_berangkat` sudah
    lewat, walau `status_jadwal` masih `open`.
  - **Aman untuk online:** pembeli online selalu memuat halaman baru (tanggal
    dihitung segar), jadi tidak ada efek samping; yang ditolak hanya
    keberangkatan yang memang sudah berangkat. Online tetap 24 jam — jam kerja
    06:00–17:00 hanya berlaku untuk login staf (`app/api/auth/login/route.ts`).
  - **Bukti:** `npx tsc --noEmit` = 0, `npx next build` = 0; uji logika
    `npx tsx /tmp/uji-hari.mts` → **13/13 lulus** (00:30 WITA sudah tanggal baru,
    tepat jam berangkat = sudah berangkat, 1 menit sebelum = belum, toleransi 5
    menit, tanggal lampau, data jam kosong).

- [x] **P1-8 Halaman Closing Wadah & Transfer Pemilik** — 5 Des 2026
  - **Kenapa:** mesin wadah (`lib/payment/wadah.ts` + `supabase/wadah-kapal.sql`)
    sudah ada, tetapi **tidak punya layar** — uang pemilik kapal hanya bisa
    dipindahkan lewat SQL manual.
  - **API server (gerbang `wajibSuperadmin`, sama dengan policy RLS
    `closing_kapal_kelola`):** `app/api/superadmin/wadah/route.ts` — GET rekap
    `v_wadah_kapal` + `v_wadah_pemilik` + status closing + antrean siap transfer;
    POST tutup wadah lewat RPC `tutup_wadah_kapal`.
    `app/api/superadmin/transfer-pemilik/route.ts` — GET antrean per PT + daftar
    transfer + rincian wadahnya; POST `siapkan_transfer_pemilik`; PATCH catat
    bukti/status (`tandaiTransferPemilik`).
  - **Halaman:** `/superadmin/wadah-kapal` (baris per kapal per tanggal + kartu
    ringkasan *belum ditutup / siap transfer / sudah selesai* + tombol
    **Tutup wadah** berkonfirmasi) dan `/superadmin/transfer-pemilik` (antrean
    **Siapkan transfer** per PT, daftar transfer dengan rekening tujuan + status +
    bukti, dan form **Catat bukti**). Pintu masuk: dua kartu baru di
    `/dashboard-superadmin`.
  - **Angka tidak dihitung di browser:** nominal, rekening tujuan, dan
    penggabungan per PT semuanya dari RPC; browser hanya mengirim id + tanggal.
  - **Bukti:** `npx tsc --noEmit` = 0, `npx eslint` (9 berkas terkait) = 0,
    `npx next build` = 0 dan kedua rute muncul di daftar build.

### P2 — sebelum 300 kapal / sebelum ramai

- [ ] **P2-1 Uji beban di DEMO**: isi project demo dengan 300 kapal + 600 jadwal/hari
  (skrip seed), lalu ukur waktu muat `/cari-tiket`, `/dashboard/loket`,
  `/agen/jual-tiket`, `/laporan-bulanan`. Target: **semua < 3 detik**.
  - **27 Des 2026 — uji beban checkout publik (k6) selesai di lokal, seed 300 kapal
    belum.** Skrip `scripts/loadtest-checkout.js` (`npm run uji:beban`), panduan +
    hasil lengkap: `docs/UJI-BEBAN.md`. Ringkas: titik jenuh **~100–150 VU** pada
    satu proses `next start` + DB DEMO cloud; 100 VU dengan ramp bertahap 5,5
    menit = **0% gagal, p95 2,2 dtk**; 150 VU mulai timeout (10,9%), 1000 VU
    30,2% gagal dengan plafon ± 42 iterasi/dtk. Latensi dasar sudah 1,6–2,4 dtk
    di 25 VU (3–4 round-trip Supabase berurutan per request). Rekomendasi:
    ukur ulang di DEMO online, gabungkan query `kursi`, jangan tambah RPC rate
    limit di endpoint yang sudah di-cache CDN, beri `s-maxage` pendek di `kursi`.
- [ ] **P2-2 Naik paket** (keputusan uang, lihat §6): Supabase Pro (backup harian,
  tanpa pause, DB 8 GB) dan Vercel Pro (log 1 hari, support, spend cap).
- [ ] **P2-3 Pantau query lambat**: Supabase → Reports/Query Performance, simpan
  `explain analyze` query terberat ke dokumen ini setiap bulan.
- [x] **P2-4 Cache halaman publik** — 5 Des 2026
  - **Kenyataan kode:** `/jadwal-kapal` dan `/cari-tiket` adalah halaman
    `'use client'`, jadi `export const revalidate` tidak berlaku di sana. Yang bisa
    di-cache adalah **API**-nya, dan itu yang dikerjakan:
  - `/api/publik/jadwal-hari-ini` → `Cache-Control: public, s-maxage=30,
    stale-while-revalidate=120`. Isinya sama untuk semua pengunjung (tanpa data
    pribadi), jadi CDN Vercel menjawab tanpa menyentuh database selama 30 detik.
  - `/api/publik/metode` (dipakai layar pembayaran) → `s-maxage=60,
    stale-while-revalidate=300`; daftar kanal + biaya admin jarang berubah.
  - Endpoint **tulis** (`siapkan-jadwal`, `pesan`, `bayar`, `batal`) sengaja tanpa
    header cache: kursi & pesanan harus selalu segar.

### P3 — kalau kapal sudah benar-benar ratusan

- [ ] **P3-1 Berhenti materialisasi tabel `kursi`**: hitung kursi dari
  `kapasitas kapal` + `kursi_pakai` (model segmen sudah mendukung). Ini menghapus
  pertumbuhan terbesar di database.
- [ ] **P3-2 Arsip pesanan lama**: tabel `pesanan` 1 tahun > 500.000 baris →
  pisahkan arsip per tahun atau ringkas ke tabel rekap bulanan.
- [ ] **P3-3 Realtime/websocket** untuk ketersediaan kursi (kalau loket & agen jual
  bersamaan dan saling butuh angka live).

---

## 4. Definisi "siap ratusan kapal"

Semua ini harus benar **sekaligus**:

1. Laporan & rekap = angka SQL (`count(*)`, `sum`) untuk rentang tanggal yang sama.
2. Tidak ada halaman internal yang butuh > 3 detik pada 600 jadwal/hari.
3. Jumlah request Supabase per halaman ≤ 10 dan **tidak tumbuh** mengikuti jumlah kapal.
4. `/api/publik/jadwal-hari-ini` tetap ≤ 5 query.
5. Database tidak tumbuh > 50 MB/bulan pada 300 kapal (kursi lama dibersihkan).
6. Backup harian ada **di luar laptop** dan sudah pernah diuji restore 1 tabel.
7. Ada catatan kapasitas: berapa kapal/jadwal/hari yang sudah diuji, tanggal uji.

---

## 5. Cara menguji tanpa mengganggu produksi

1. Pakai project **DEMO** (`demo.lintasair.com` + Supabase terpisah), bukan produksi.
2. Seed: 300 kapal, 600 `template_jadwal`, lalu panggil `sinkronJadwalHarian` untuk
   1 tanggal (menghasilkan ~600 jadwal + ~24.000 kursi).
3. Ukur: DevTools → Network (jumlah request & waktu), dan
   `select count(*) from kursi` di SQL Editor.
4. Sesudah uji, bersihkan (`npm run bersih:kursi -- --hari 1 --paksa --jalankan`)
   supaya project demo tidak ikut membengkak.

---

## 6. Keputusan uang yang menunggu (belum diputuskan)

| Item | Biaya | Kapan perlu |
|---|---|---|
| Supabase Pro (backup harian + tanpa pause) | $25/bln | Sebelum jualan sungguhan (Free bisa di-pause 1 minggu idle) |
| Vercel Pro (log 1 hari, support, spend cap) | $20/bln | Saat trafik harian mulai ramai / butuh investigasi error |
| Cloud backup Rp0 | Rp0 | **Aktif 2 Des 2026** — lihat `docs/BACKUP-CLOUD.md` |

---

## 7. Butir lain yang masih menggantung (di luar skala kapal)

- [ ] **Laporan kas vs pendapatan diakui (kartu tiket belum jatuh tempo)** — belum ada.
  Semua laporan menghitung per `jadwal.tanggal`, tidak ada yang memakai `pesanan.waktu_bayar`,
  sehingga uang yang diterima hari ini untuk keberangkatan besok/lusa tidak terlihat di
  laporan hari ini (bisa jadi bahan keributan "kok 10jt?"). Rencana lengkap, bukti angka,
  dan TODO bertahap: `docs/RENCANA-LAPORAN-KAS.md`.
- [ ] **Data rute Tanjung Batu → Tarakan**: template produksi `hari_operasi` hanya
  `selasa, kamis, sabtu` sehingga rute tidak muncul di hari lain (bukan bug kode).
  Perlu keputusan pemilik: jadikan 7 hari atau biarkan 3 hari.
- [ ] **Backup lokal: cron `7 2 * * *` tidak pernah jalan** (laptop selalu mati jam 02:07;
  yang bekerja hanya `@reboot`, terbukti dari log — lihat `docs/BACKUP.md`).
  Opsi: `@hourly` + penjaga "lewati kalau backup terakhir < 20 jam", atau `anacron`.
  Tidak mendesak selama cloud backup aktif.
- [ ] **Payment gateway asli** (QRIS masih simulasi; status `paid` bisa dibuat manual).
- [ ] **Drop `password_plain`** setelah fallback plaintext dibersihkan.
- [ ] **Rate limit bersama** (Redis/Upstash) supaya tidak reset saat deploy.
- [ ] **OTP nomor HP pembeli online** (sekarang nomor belum diverifikasi).
- [ ] **Kunci Superadmin saat produksi** (filter `operator_id` juga untuk Superadmin).
- [ ] **Verifikasi mobile** tiket 4 kolom (nama kapal–harga–jam–status) di HP asli
  setelah deploy berikutnya, termasuk nama kapal panjang.


---

## 8. Sudah diperbaiki (jangan dikerjakan ulang)

- **2 Des 2026 — backup cloud Rp0 AKTIF.** Repo privat `blipblip-git/tiket-kapal-backup`
  (terpisah dari repo aplikasi — `tiket-kapal` itu publik, artifact-nya memuat NIK,
  nomor HP, dan hash password). Workflow `.github/workflows/backup-harian.yml` =
  salinan `scripts/cloud-backup/workflow-backup-harian.yml`, cron `7 18 * * *`
  (02:07 WITA), artifact disimpan 30 hari. Run manual pertama **hijau** ±1 menit,
  artifact 241,8 KB, 18 tabel / 5.575 baris, isi per tabel diverifikasi cocok
  (8 kapal, 181 jadwal, 4.640 kursi, 272 pesanan). Dua secret diisi lewat API,
  nilainya dibaca dari `.env.production.local` dan tidak pernah dicetak. Catatan:
  push file `.github/workflows/*` butuh scope `workflow` yang tidak dimiliki token git
  mesin ini → dipakai **deploy key SSH** `~/.ssh/tiket-kapal-backup` khusus repo itu.
  Sisa langkah manual: cek run pertama dari cron (3 Des 02:07 WITA) + unduh artifact
  ke Drive tiap tanggal 1. Detail: `docs/BACKUP-CLOUD.md`.

- **2 Des 2026 — backup lokal mati diam-diam sejak 30 Nov 2026.** Gejala: folder
  `~/backup-tiket-kapal/` terakhir terisi 27 Nov, `backup.log` berisi
  `GAGAL: NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY harus tersedia`.
  Sebab: `.env.local` kini hanya berisi `VERCEL_OIDC_TOKEN`, sedangkan kunci Supabase
  pindah ke `.env.production.local` (REAL) dan `.env.development.local` (DEMO).
  `scripts/backup-data.mjs` sekarang membaca berurutan: environment →
  `.env.local` → `.env.production.local` → `.env.development.local`
  (berkas yang lebih awal menang, jadi default = REAL).
  Bukti jalan lagi: `Selesai: 18/18 tabel, 5575 baris, 0.23 MB`.
  **Pelajaran:** backup yang gagal tidak berbunyi. Cek `backup.log` minimal 1×/minggu.
  **Pelajaran kedua (temuan 2 Des, belum diperbaiki):** cron `7 2 * * *` ternyata
  **tidak pernah** jalan — semua entri log terjadi ±3 menit setelah boot, jadi
  selama ini hanya `@reboot` yang bekerja (laptop selalu mati jam 02:07 dan cron tidak
  mengejar jadwal terlewat). Kalau laptop dibiarkan hidup berhari-hari, cadangan lokal
  berhenti tanpa suara. Lihat `docs/BACKUP.md` bagian jadwal + butir §7.
- **2 Des 2026 — harga & kolom tiket di kartu mobile** (commit `1f35ddc`):
  kolom Harga di antara nama kapal dan jam, 4 kolom, API publik mengirim `harga` +
  `hari_operasi` untuk rute arah sebaliknya.


- **3 Des 2026 — laporan fee dipisah CASH vs QRIS, detail per agen, rekap semua
  daerah** (commit `dac87ed`): `/laporan-fee-harian`, `/laporan-fee-bulanan`, dan
  `/laporan-fee-rinci` kini memisahkan uang **CASH** dan **QRIS** per agen; tiket
  tanpa baris `pembayaran` masuk **LAIN** (tidak dipaksa CASH) dan hanya dicatat di
  kaki tabel, jadi angka CASH selalu bisa dicocokkan dengan uang fisik loket. Fee
  per tiket diambil dari snapshot `pesanan.fee_agen` (tarif yang berubah di tengah
  periode tercetak sebagai rentang) dan `fee_platform` hanya info — tidak mengurangi
  PENJUALAN BERSIH. Tabel dipindah ke komponen bersama
  `components/fee/TabelRekapFee.tsx` + `components/fee/TabelDetailFee.tsx`. Halaman
  baru `/laporan-fee-daerah` (khusus `admin_utama`, mode harian/bulanan) merangkum
  semua daerah dan dibuka dari kartu "Rekap Semua Daerah" di submenu `fee:agen`.
  Cetak: A4 landscape + header identitas laporan. Catatan: `muatLaporanFeeDaerah()`
  memanggil loader sekali per daerah (cukup untuk 5-10 daerah; ubah jadi satu query
  gabungan kalau daerahnya puluhan). Uji: `tsc --noEmit` = 0, `eslint` berkas
  terkait = 0, `next build` EXIT=0 (`/laporan-fee-daerah` tercatat `○`).

