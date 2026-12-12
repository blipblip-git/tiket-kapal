# RENCANA — KARTU "TIKET BELUM JATUH TEMPO" (PENDAPATAN DIAKUI vs KAS DITERIMA)

**Status:** BELUM DIKERJAKAN — rencana disetujui arah, menunggu perintah "gas".
**Tanggal rencana:** 5 Desember 2026
**Asal usul:** keluhan pemilik — laporan harian bisa menulis Rp 10 juta padahal uang
yang benar-benar diterima hari itu tidak sampai Rp 10 juta (dan bisa juga sebaliknya).
Pemilik meminta kolom/kartu khusus yang menampilkan penjualan tiket yang **sudah
dibayar tetapi keberangkatannya besok/lusa dst.** dalam rentang 1 bulan, lengkap
dengan **tanggal beli** dan **tanggal keberangkatan**.

---

## 1. Akar masalah (terbukti dari kode, bukan dugaan)

**Semua laporan yang ada menghitung berdasarkan TANGGAL KEBERANGKATAN
(`jadwal.tanggal`), tidak ada satu pun yang menghitung TANGGAL PEMBAYARAN
(`pesanan.waktu_bayar`).**

| Berkas | Baris | Penyaring |
|---|---|---|
| `lib/analisaPenjualan.ts` | 198 | `.eq('jadwal.tanggal', tanggal)` |
| `app/laporan/page.tsx` | 169 | `.eq('jadwal.tanggal', tanggal)` |
| `app/laporan-keuangan/page.tsx` | 70 | `.eq('jadwal.tanggal', tanggal)` |
| `app/laporan-gabungan/page.tsx` | 206 | `.eq('jadwal.tanggal', tanggal)` |
| `app/laporan-kasir/page.tsx` | 100 | `.eq('tanggal', tanggal)` (tabel `jadwal`) |
| `app/rekap-bagi-hasil/page.tsx` | 119, 185, 252 | `p.jadwal.tanggal` |
| `app/laporan-penjualan-keberangkatan/page.tsx` | 87, 102 | jadwal + urut `created_at` (bukan filter) |
| `lib/laporanFee.ts` | 839, 849 | `created_at` hanya untuk urut/display |

Hasil `grep -rn 'waktu_bayar' app/laporan*` → **kosong**. Artinya kas (uang masuk)
per tanggal **tidak pernah dilaporkan**, termasuk `total_cash` / `total_qris` di
`/laporan` yang juga dihitung per jam keberangkatan.

Konsekuensi nyata:
- Tiket dibayar hari ini untuk besok lusa → uangnya **tidak muncul** di laporan hari ini,
  baru muncul di laporan tanggal keberangkatan.
- Laporan hari ini bisa memuat uang yang **diterima beberapa hari lalu**.
- Dua arah selisih ini yang rawan jadi keributan antara pemegang uang dan laporan.

## 2. Bukti angka (data DEMO, tanggal 01 Des 2026)

| Ukuran | Nilai |
|---|---|
| A. Nilai tiket yang **berangkat** tgl 1 (angka laporan sekarang) | Rp 0 |
| B. Uang yang **masuk** tgl 1 (`waktu_bayar` → WITA) | Rp 150.000 |
| C. Berangkat tgl 1 tapi dibayar sebelum tgl 1 (carry-in) | Rp 0 |
| D. Terjual tgl 1 untuk keberangkatan **setelah** tgl 1 (carry-out) | Rp 150.000 |
| Biaya layanan di DEMO | Rp 0 (kolom `biaya_layanan` ada, saklar `biaya_layanan_aktif` bisa menyala di REAL) |

Laporan menulis Rp 0 padahal kas masuk Rp 150.000 → inilah "selisih" yang dimaksud.

## 3. Rancangan yang disepakati arah

Tiga angka **selalu tampil bersamaan**:

1. **PENDAPATAN DIAKUI** — tiket yang berangkat tanggal itu (`jadwal.tanggal`), angka lama.
2. **KAS DITERIMA** — uang yang benar-benar masuk tanggal itu (`pesanan.waktu_bayar`
   dikonversi ke `Asia/Makassar`), **termasuk** untuk keberangkatan ke depan.
3. **SALDO BELUM JATUH TEMPO** — tiket `paid` dengan `jadwal.tanggal` > hari ini,
   dikelompokkan per tanggal berangkat, D+1 … D+30 + baris "> D+30" agar total utuh.

Rincian (kolom kartu):

`Tanggal Beli (waktu_bayar) | Jam Bayar | Tanggal Berangkat | Jam Berangkat | Kapal |
Rute | Kanal/Petugas | Jml Tiket (Dewasa/Anak) | Nilai Tiket | Biaya Layanan | Total Diterima`

Baris identitas (WAJIB dicetak di bawah kartu — ini yang mematikan perdebatan):

```
Kas hari ini − Pendapatan diakui hari ini
  = (terjual hari ini untuk keberangkatan depan) − (berangkat hari ini yang dibayar sebelum hari ini)

Saldo belum jatuh tempo hari ini
  = Saldo kemarin + terjual-untuk-depan hari ini − yang jatuh tempo (berangkat) hari ini
```

Kalau identitas ini tidak balance → ada data cacat (mis. `status='paid'` tetapi
`waktu_bayar` NULL). Jadi sekaligus jadi alarm mutu data.

## 4. Keputusan yang harus disepakati sebelum koding

- **Basis uang**: laporan lama memakai `jadwal.harga` (harga tiket saja). Kartu KAS
  sebaiknya memakai `pesanan.total_bayar` dan memecah kolom harga tiket | biaya layanan,
  supaya kalau `biaya_layanan_aktif` menyala di REAL tidak dianggap "selisih".
- **Zona waktu**: `waktu_bayar` tersimpan UTC → wajib dikonversi `Asia/Makassar`,
  kalau tidak penjualan 00:00–08:00 WITA masuk tanggal kemarin (selisih palsu).
- **Balita**: ikut aturan laporan lain — nilai 0, tidak dihitung tiket.
- **Status**: hanya `paid`. `pending`/`expired`/`cancel` tidak masuk.
- **Pembatalan setelah bayar**: saldo harus turun dan muncul baris "pembatalan"
  supaya jejaknya terlihat (perlu dicek apakah refund sudah ada di aplikasi).
- **Hak akses**: `admin_utama` + `superadmin` (operator pemilik menyusul bila perlu).
- **JANGAN mengubah rekap fee & bagi hasil** — tetap basis keberangkatan (fee dihitung
  saat berangkat). Cukup diberi catatan "pendapatan sudah diterima di muka tanggal X".
- **Disclaimer cetak**: "Pendapatan dihitung menurut tanggal keberangkatan, bukan
  tanggal pembayaran. Uang yang sudah diterima untuk keberangkatan berikutnya disajikan
  pada kartu Saldo Belum Jatuh Tempo."


## 5. Lokasi di UI

- `/laporan` — kartu ringkas 3 angka di atas tabel per jam + tombol
  "Rincian tiket belum jatuh tempo".
- `/laporan-penjualan-admin` — halaman ini murni menu/hub (`type Kartu` → link),
  cukup ditambah satu kartu menu menuju halaman rincian.
- Halaman baru: `/laporan-belum-jatuh-tempo` (mengikuti pola laporan lain,
  memakai `JudulCetak` supaya bisa dicetak).
- Rekap fee & bagi hasil: **tidak disentuh**.

## 6. DAFTAR TODO

Centang + tulis commit kalau selesai. Urutan = urutan pengerjaan.

### P0 — Tahap 1: tutup risiko "kok 10jt?" (tanpa tabel baru, tanpa migrasi)

- [x] **A1 Helper data** — buat `lib/laporanKas.ts`:
  - `muatKasPerTanggal({ profile, tanggal })`: `pesanan` `status='paid'` dengan
    `waktu_bayar` pada rentang `tanggal 00:00–23:59 WITA`, join `jadwal`
    (`tanggal, jam_berangkat, rute_asal, rute_tujuan, harga, kapal_id, operator_id`),
    saring `cocokOperator` + `ambilOperatorKapal` seperti laporan lain.
  - `muatSaldoBelumJatuhTempo({ profile, hariIni, hari: 30 })`: agregasi per
    `jadwal.tanggal` (D+1…D+30 + bucket "> D+30").
  - Pakai `ambilSemua()` (`lib/ambilSemua.ts`) — wajib, sesuai P0-1 di
    `docs/RENCANA-SKALABILITAS.md` (tanpa `.range()` hanya dapat 1.000 baris).
  - Konstanta WITA terpusat, jangan pakai `new Date()` mentah di komponen.
- [x] **A2 Kartu di `/laporan`** — tampilkan DIAKUI (angka lama), KAS DITERIMA,
  SALDO BELUM JATUH TEMPO + baris identitas selisih + 1 baris disclaimer.
  Tanpa mengubah tabel per jam yang sudah ada.
- [x] **A3 Uji** — `npx tsc --noEmit` EXIT=0, `npx next build` EXIT=0,
  cek manual satu tanggal yang punya penjualan ke depan.
  Catatan 12 Des 2026: build EXIT=0 (route `/laporan-belum-jatuh-tempo` = `○`);
  cek angka di project Supabase uji (hari ini 12 Des 2026) → kas 0, diakui
  Rp 3.750.000, carryOut 0, carryLampau 0, carryIn Rp 3.750.000 → identitas
  `0 − 3.750.000 = 0 + 0 − 3.750.000` balance, `paid` tanpa `waktu_bayar` = 0.
- [x] **A4 Catat** — entri riwayat di `PROJECT-NOTES.md` + centang di dokumen ini
  (entri `V-KAS1`, pelajaran/butir 79 soal dua basis tanggal, pohon folder `app/`).

### P1 — Tahap 2: halaman rincian yang bisa dicetak

- [x] **B1** Halaman `/laporan-belum-jatuh-tempo`: tabel per tanggal berangkat,
      kolom sesuai bagian 3, subtotal per tanggal + grand total, tombol cetak
      (A4 landscape, `JudulCetak` + `SatuanRupiah`, bucket `> D+30`).
- [x] **B2** Kartu menu di `/laporan-penjualan-admin` (`?menu=kas`, hanya
      `admin_utama`/`superadmin`).
- [x] **B3** Uji + catat (sama seperti A3/A4) — `tsc` & `next build` EXIT=0.

### P2 — Tahap 3: pengerasan

- [x] **C1** Index: `create index if not exists idx_pesanan_status_bayar
      on public.pesanan (status, waktu_bayar);`
      **DEMO: sudah dijalankan** 12 Des 2026 (terverifikasi di `pg_indexes`).
      **REAL: belum** — skripnya disiapkan di
      `supabase/pesanan-status-bayar-index.sql` (isi `supabase/index-tambahan.sql`
      dicek: index ini belum ada di sana), tinggal dijalankan di SQL Editor
      project REAL. Agent tidak punya `SUPABASE_ACCESS_TOKEN`, jadi Management API
      (cara `supabase/nik-aman.sql`) tidak bisa dipakai dari sini.
- [x] **C2** Skrip uji `scripts/uji-laporan-kas.mjs` (npm: `uji:laporan-kas`):
      membaca semua pesanan `paid` lewat REST (paging `Range`), lalu memeriksa
      (1) identitas `kas − diakui = carryOut + carryLampau − carryIn` untuk tiap
      tanggal dalam jendela (`--hari=30`), (2) `paid` tanpa `waktu_bayar`/`jadwal`
      harus 0, (3) bucket D+1…D+30 + `>D+30` = total tiket depan. Keluar 1 bila
      ada yang tidak cocok. Hasil 12 Des 2026 — DEMO: `2026-12-11 kas
      Rp 7.500.000 / diakui Rp 3.750.000 / carryOut Rp 3.750.000` OK,
      `2026-12-12 kas Rp 0 / diakui Rp 3.750.000 / carryIn Rp 3.750.000` OK,
      semua cocok. REAL: masih 0 pesanan paid, jadi identitas 0 = 0 — belum
      bisa dijadikan bukti angka.
- [ ] **C3** Verifikasi visual di REAL + DEMO, termasuk mobile — baru sebagian:
      route `/laporan-belum-jatuh-tempo` dijawab 200 di REAL & DEMO dan route-nya
      ikut ter-build, tapi halaman ini dirender client-side sesudah `getProfile()`
      sehingga HTML server hanya berisi "Memuat…". Cek angka, cetak, dan layar HP
      masih **butuh sesi login pemilik**.

## 7. Berkas yang akan disentuh

Baru:
- `lib/laporanKas.ts` ✅
- `app/laporan-belum-jatuh-tempo/page.tsx` ✅
- `scripts/uji-laporan-kas.mjs` ✅ (P2, npm: `uji:laporan-kas`)
- `supabase/pesanan-status-bayar-index.sql` ✅ (skrip index untuk REAL)

Diubah:
- `app/laporan/page.tsx` (kartu ringkas) ✅
- `app/laporan-penjualan-admin/page.tsx` (kartu menu) ✅
- `package.json` (skrip `uji:laporan-kas`) ✅
- `PROJECT-NOTES.md` (riwayat + struktur folder) ✅

**Tidak disentuh:** alur jual (`/form`, `/loket-jual`, `/agen/loket-jual`),
`/api/*` pembayaran, `rekap-bagi-hasil*`, `lib/laporanFee.ts`.

## 8. Risiko & catatan

- Semua perubahan bersifat **baca saja** — tidak ada perubahan data penjualan.
- Risiko terbesar bukan teknis, tapi **salah tafsir**: kalau kartu KAS dibuat
  "berdampingan" tanpa baris identitas selisih, orang bisa mengira ada dua
  pendapatan. Karena itu disclaimer + identitas A/B/C wajib ikut tercetak.
- Jangan mengubah laporan fee/bagi hasil jadi basis kas: fee dihitung saat
  keberangkatan, mengubahnya akan membuat dua sumber kebenaran baru.
- Angka contoh di bagian 2 berasal dari DEMO (tanggal 01 Des 2026). Setelah
  implementasi, ulangi pengukuran pada data REAL supaya bukti yang dilaporkan
  ke pemilik adalah angka produksi.
