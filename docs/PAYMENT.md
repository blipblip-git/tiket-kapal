# Pembayaran Online, Biaya Layanan, dan Pencairan Dana

Dokumen ini menjelaskan rencana pembayaran online (gateway), pembagian uang ke
pemilik kapal, dan persiapan teknis yang sudah ada di repo. **Belum ada gateway
yang aktif**: `PAYMENT_PROVIDER=manual` (transfer/QRIS statis + verifikasi admin).

## 1. Prinsip uang

1. **Harga tiket** = hak pemilik kapal + fee platform (3.000 offline / 5.000 online).
2. **Biaya layanan** (biaya gateway: QRIS 0,7%, VA 3.500–4.000, retail 4.000–5.000,
   e-wallet 1,5–3,5%) **dibebankan ke pembeli**, bukan dipotong dari hak pemilik
   maupun fee platform.
3. Biaya layanan **tidak boleh dilabeli "biaya QRIS"**. Bank Indonesia melarang
   merchant membebankan MDR QRIS sebagai surcharge ke pembeli. Sebut sebagai
   **"biaya layanan"** yang berlaku untuk semua metode (bukan hanya QRIS).
4. Dana pemilik kapal dan fee platform **dibekukan saat transaksi** (snapshot),
   tidak dihitung ulang ketika tarif berubah.

Contoh angka (sesuai kasus nyata):

```
Harga jual (dasar)                150.000
  ├─ pemilik kapal                140.000
  └─ platform                      10.000  (fee online 5.000 + margin lain)
+ biaya layanan QRIS 0,7%           1.058  -> dibayar pembeli
= total ditagih                   151.058
MDR dipotong gateway                1.058
Sisa untuk pemilik + platform      150.000  (utuh)
```

Kalau biaya layanan **tidak** dibebankan ke pembeli, MDR memakan 1.058 dari
bagian platform: 10.000 menjadi 8.942.

## 2. Rumus biaya layanan (gross-up)

Gateway menghitung MDR dari **total tagihan**, bukan dari harga dasar. Maka
menambah `r × dasar` selalu kurang. Yang benar:

```
persen : biaya = ceil( dasar × r / (1 - r) )
flat   : biaya = tarif flat apa adanya
```

Contoh dengan dasar 150.000 (angka di `lib/payment/tarif.ts`):

| Metode | Tarif | Biaya layanan | Total ditagih | MDR | Bersih |
|---|---|---|---|---|---|
| QRIS (H+2) | 0,7% | 1.058 | 151.058 | 1.058 | 150.000 |
| QRIS ≤100rb (H+2) | 0,5% | 754 | 150.754 | 754 | 150.000 |
| VA (H+2) | flat 4.000 | 4.000 | 154.000 | 4.000 | 150.000 |
| VA (H+0) | flat 5.000 | 5.000 | 155.000 | 5.000 | 150.000 |
| Alfamart/Indomaret | flat 5.000 | 5.000 | 155.000 | 5.000 | 150.000 |
| E-wallet | 1,5% | 2.285 | 152.285 | 2.285 | 150.000 |
| Transfer manual | 0 | 0 | 150.000 | 0 | 150.000 |

Semua dihitung dengan `rincianTagihan(dasar, tarif)` sehingga halaman checkout,
API, dan laporan memakai angka yang sama.

> Catatan implementasi: satu baris `metode_bayar` = satu tarif (belum bertingkat).
> Baris `qris` memakai 0,7% untuk semua nominal — konservatif (lebih mahal
> Rp100.000 ke bawah) supaya tidak pernah menagih kurang. Kalau ingin 0,5% di
> bawah Rp100.000, tambahkan baris tarif kedua lalu pilih berdasarkan nominal
> di checkout (pekerjaan fase 1).

## 3. Tarif gateway (iPaymu, publikasi situs — cek ulang saat kontrak)

| Kanal | Tarif | Settlement |
|---|---|---|
| QRIS (≤ Rp100.000) | 0,5% | H+2 |
| QRIS (> Rp100.000) | 0,7% | H+2 |
| QRIS instan | 0,7% + 1,8% | H+0 |
| Virtual Account | Rp3.500 – Rp5.000 (tergantung bank) | H+0 / H+2 |
| Alfamart / Indomaret | Rp4.000 (H+3) atau Rp4.000 + 1,8% (H+0) | H+0 / H+3 |
| E-wallet | 3,5% | H+3 |
| Kartu kredit | 2,5% + Rp2.000 | H+3 |
| **Penarikan dana (payout)** | **Rp3.000** (BI Fast), Rp7.500 bank non-BI Fast | H+0 |

Catatan penting dari tabel di atas:

- **Setiap transfer payout berbiaya Rp3.000.** Kalau pemilik kapal ditransfer per
  tiket, fee platform 5.000 bisa habis. Payout wajib **digabung** (harian/mingguan
  per pemilik).
- QRIS instan 2,5% jauh lebih mahal; jangan diaktifkan tanpa alasan kuat.
- Tarif e-wallet di situs (3,5%) berbeda dari asumsi 1,5% — konfirmasi ke iPaymu
  sebelum menetapkan biaya layanan e-wallet.

## 4. Dua model pencairan

| | **Disbursement** (kumpulkan → transfer) | **Split payment** (gateway pecah otomatis) |
|---|---|---|
| Uang pemilik | Masuk rekening platform dulu | Langsung ke rekening pemilik |
| Float / risiko | Ada; uang pihak lain sempat di rekening kita | Tidak ada |
| Legal | Rutin memindahkan uang pihak lain berpotensi dianggap penyelenggara transfer dana (izin BI) | Posisi marketplace; gateway yang jadi PJP |
| Biaya | Rp3.000 per transfer (harus digabung) | Tidak ada biaya per transfer |
| Syarat | Rekening pemilik saja | Pemilik jadi sub-merchant/beneficiary (KTP/NIB, verifikasi) |
| Refund | Tarik balik dari pemilik (sulit) | Reverse split |

**Rekomendasi:** disbursement manual dengan **batch per closing kapal**, bukan per
tiket dan bukan "batch harian pukul 00:00". Baik disbursement maupun split payment
sama-sama menunggu closing: uang baru boleh keluar setelah jadwal kapal ditutup,
karena sebelum keberangkatan masih mungkin ada refund/pindah jadwal. Split payment
per transaksi karena itu **tidak dipakai** — gateway hanya boleh menagih, pencairan
tetap per closing.

## 4A. Aturan identitas: kapal untuk transaksi, PT untuk transfer

Keputusan operasional (dari pemilik): setiap tiket yang dibayar transfer **tidak
dicairkan per tiket**. Dana menunggu closing sesuai jadwal masing-masing kapal.

| Lapisan | Gunanya | Kunci di database |
|---|---|---|
| **Kapal** | wadah transaksi & closing; nama kapal jadi identitas yang dibaca admin | `tagihan.kapal_id` + snapshot `kode_kapal`, `nama_kapal` |
| **PT / penyewa** | penerima transfer; nama harus sama dengan nama rekening | `tagihan.operator_id` (`profiles.role = admin_utama`) + snapshot `nama_pt` |

Jadi identifikasi pesanan memakai **nama kapal** (karena closing ikut jadwal kapal),
tetapi uangnya ditransfer ke **PT yang terdaftar**. Satu PT boleh punya beberapa
kapal: wadahnya tetap terpisah per kapal, transfernya digabung satu kali.

Pengaman supaya tidak tertukar/tercampur (`supabase/wadah-kapal.sql`):

1. `tagihan.kapal_id` wajib satu operator dengan `tagihan.operator_id` — trigger
   `trg_cek_tagihan_kapal` **menolak** tagihan yang menempel ke kapal PT lain.
2. `kode_kapal`, `nama_kapal`, `nama_pt` di-*snapshot* saat transaksi, jadi laporan
   lama tidak berubah kalau nama kapal/PT diganti.
3. `closing_kapal` unik per `(kapal_id, tanggal)` — satu wadah per kapal per closing,
   tidak bisa dobel.
4. `transfer_pemilik_item.closing_kapal_id` unik — satu wadah hanya bisa masuk satu
   batch transfer, jadi tidak mungkin dibayar dua kali.

Kode bayar membawa identitas kapal: `SDW-261127-K7Q2` (kode kapal + tanggal WITA +
4 karakter acak). Instruksi transfer manual juga menyebut nama kapal & PT dan
mewajibkan kode itu diisi di berita transfer, sehingga rekonsiliasi bisa dilakukan
hanya dari mutasi bank.

Contoh: PT Sadewa punya kapal *Sadewa Jaya* (SAD) dan *Sadewa 02* (SAD2).

```
Closing 27 Nov:
  SAD  -> wadah 140.000 (pemilik) + 10.000 (platform)
  SAD2 -> wadah 185.000 (pemilik) + 15.000 (platform)
Transfer ke PT Sadewa: 1 batch = 325.000 (2 kapal, 1x biaya transfer)
```

Alur pencairan:

1. Jadwal kapal ditutup (semua tiket sudah `paid`), admin memanggil
   `tutupWadahKapal()` → baris `closing_kapal` berisi angka final wadah itu.
2. Setelah semua kapal satu PT ditutup untuk periode tersebut, admin memanggil
   `siapkanTransferPemilik()` → **satu** baris `transfer_pemilik` + item per kapal.
3. Admin transfer sesuai nominal, unggah bukti (`tandaiTransferPemilik()`),
   status wadah berubah `ditransfer` → `selesai`. Gagal transfer = `dibatalkan`,
   wadah bisa masuk batch berikutnya.

## 5. Pengingat biaya layanan di checkout

Sebelum pembeli memilih metode, halaman `/pembayaran` wajib memperlihatkan
**biaya layanan tiap kanal** (bukan hanya metode yang dipilih), karena selisihnya
besar: QRIS ±0,7% gross-up, VA Rp4.000, retail Rp5.000, e-wallet ±1,5%.

Contoh tampilan (dasar 150.000):

| Kanal | Biaya layanan | Total dibayar |
|---|---|---|
| QRIS (H+2) | 1.058 | 151.058 |
| Virtual Account (H+2) | 4.000 | 154.000 |
| E-Wallet (H+3) | 2.285 | 152.285 |
| Alfamart / Indomaret (H+3) | 5.000 | 155.000 |
| Transfer manual | 0 | 150.000 |

> Kalau tabel `metode_bayar` **belum ada** di database (mis. project REAL sebelum
> 30 Nov 2026 — migrasi belum dijalankan), `/api/publik/metode` memakai **seluruh
> kanal bawaan yang aktif** (`tarifBawaanAktif()` di `lib/payment/tarif.ts`):
> QRIS, Virtual Account, Alfamart/Indomaret, E-Wallet, transfer manual — nama,
> tarif, dan urutannya sama dengan seed `supabase/tagihan-online.sql`, jadi layar
> checkout REAL tampil identik dengan DEMO. Kalau tabelnya **ada** tetapi semua
> baris `aktif = false`, yang ditampilkan hanya transfer manual: itu keputusan
> pemilik, bukan migrasi yang tertinggal.

Aturan implementasi:

1. Angka dihitung **server** lewat `GET /api/publik/metode?pesanan=<ids>` →
   `ringkasMetode()`. Browser tidak menghitung sendiri karena tarif `metode_bayar`
   bisa diubah Superadmin kapan saja.
2. `dasar` = `jadwal.harga` × jumlah penumpang dewasa (balita tidak dihitung),
   diambil dari database — bukan dari query string — supaya tidak bisa diakali.
3. Badge **TERMURAH** diberikan ke total terkecil **kecuali** transfer manual
   (biayanya 0 tetapi harus diverifikasi admin, jadi tidak otomatis terbit).
4. Setelah metode diklik, muncul popup konfirmasi berisi `harga tiket + biaya
   layanan = total dibayar`, baru pembeli boleh lanjut. Tujuannya menghindari
   komplain "kenapa ditagih lebih dari harga tiket".
5. Biaya layanan **tidak pernah** memotong hak pemilik/platform; ia hanya
   menutup MDR gateway (lihat §2).
6. **Informasi, bukan pemaksaan.** Daftar ini hanya memberi tahu besaran biaya;
   keputusan kanal 100% milik pembeli dan tidak mengunci apa pun — ia masih bisa
   memilih metode lain atau membatalkan. Di mode simulasi (tanpa gateway) tidak
   ada rupiah biaya layanan yang benar-benar ditarik: `pembayaran.jumlah` tetap
   sebesar `jadwal.harga`. Kode kanal yang diklik hanya dicatat sebagai jejak di
   `pembayaran.referensi` (`kanal:<kode>`) untuk analitik, bukan penentu harga.
   Biaya baru ikut ditagihkan saat provider aktif, lewat `catatPembayaran()`
   (§7) yang membuat tagihan sebesar `dasar + biaya layanan`.

## 6. Struktur kode (adapter)

| File | Isi |
|---|---|
| `lib/payment/types.ts` | Kontrak `PaymentProvider` (buat tagihan, cek status) dan `PayoutProvider` (kirim dana, cek status) |
| `lib/payment/tarif.ts` | Rumus biaya layanan (gross-up), tarif bawaan, `ringkasMetode()`/`kodeTermurah()` untuk daftar biaya per kanal |
| `lib/payment/index.ts` | Registry: `ambilPaymentProvider()`, `ambilPayoutProvider()` dari env |
| `lib/payment/providers/manual.ts` | Provider pembayaran manual (instruksi transfer/QRIS statis) |
| `lib/payment/providers/manual-payout.ts` | Payout manual (admin transfer, catat bukti) |
| `lib/payment/layanan.ts` | "paymentService": tulis `tagihan`, `tagihan_split`, update `pesanan.tagihan_id` |
| `lib/payment/wadah.ts` | Wadah kapal: kode bayar berawalan kode kapal, rekap `v_wadah_kapal`, tutup wadah, siapkan transfer per PT |
| `app/api/publik/metode/route.ts` | Daftar metode aktif + biaya layanan per kanal untuk popup checkout (dihitung server) |

Menambah gateway = buat satu file baru di `providers/` lalu daftarkan di
`index.ts`. Alur penjualan, closing kapal, dan laporan tidak disentuh.

Env terkait (lihat `.env.example`): `PAYMENT_PROVIDER`, `PAYOUT_PROVIDER`,
`PAYMENT_MODE`, `MANUAL_BANK_INFO`, `MANUAL_QRIS_URL`, `IPAYMU_VA`,
`IPAYMU_API_KEY`, `PAYMENT_WEBHOOK_SECRET`.

## 7. Skema database (`supabase/tagihan-online.sql` + `supabase/wadah-kapal.sql`)

- `metode_bayar` — daftar kanal + tarif biaya layanan (boleh dibaca publik untuk
  checkout). Sudah diisi QRIS/VA/retail/e-wallet/transfer manual.
- `tagihan` — satu tagihan: `dasar`, `biaya_layanan`, `total_tagih`,
  `mdr_estimasi`, `mdr_aktual`, `status`, `pg_provider`, `pg_ref`, `pg_payload`.
  Ditambah wadah: `kapal_id`, `jadwal_id`, snapshot `kode_kapal`/`nama_kapal`/`nama_pt`,
  dan `closing_kapal_id`.
- `tagihan_split` — pembagian per tagihan: `penerima_tipe` (pemilik/platform/
  agen), `nominal`, `status` (menunggu → ditahan → dikirim → selesai), `metode_kirim`
  (split_gateway | disbursement | transfer_manual), `bukti_url`.
- `rekening_penerima` — rekening pemilik: bank/e-wallet, `status` (draft →
  dokumen_lengkap → verifikasi → aktif), `pg_beneficiary_id`, `dokumen` (jsonb).
- `pesanan` — tambahan `tagihan_id`, `total_bayar`, `biaya_layanan`.
- `kapal.kode` — kode pendek unik per PT (awalan kode bayar), diisi otomatis dari
  nama kapal untuk data lama.
- `closing_kapal` — angka final satu kapal pada satu tanggal: `bagian_pemilik`,
  `bagian_platform`, `bagian_agen`, `total_mdr`, plus `status`
  (terbuka → dihitung → ditransfer → selesai/dibatalkan) dan `bukti_url`.
- `transfer_pemilik` + `transfer_pemilik_item` — satu batch transfer per PT untuk
  periode tertentu; item menyimpan rincian per kapal. Nomor rekening & nama
  rekening di-*snapshot* di header.
- View `v_wadah_kapal` (per kapal per tanggal) dan `v_wadah_pemilik` (per PT per
  tanggal) untuk halaman rekap.

> Tabel lama `pembayaran` (tunai/QRIS loket: `pesanan_id`, `metode`, `jumlah`,
> `referensi`) tetap dipakai dan **tidak diubah**. Tabel baru sengaja dinamai
> `tagihan` supaya laporan kasir yang sudah jalan tidak rusak.

RLS: tarif publik boleh dibaca; `tagihan`/`tagihan_split` hanya admin
penyewa + penerima dana + superadmin; `rekening_penerima` hanya pemiliknya.
Semua penulisan lewat server (service role).

Urutan migrasi (wajib berurutan): `supabase/fee-kanal.sql` →
`supabase/tagihan-online.sql` → `supabase/wadah-kapal.sql`. Berkas terakhir
menambah kolom wadah + trigger validasi, jadi butuh tabel `tagihan` dan `kapal`
yang sudah ada. Semuanya idempoten (aman dijalankan ulang).

## 8. Alur transaksi (setelah gateway aktif)

1. Pembeli memilih jadwal + kursi + metode bayar → server menghitung
   `rincianTagihan()` (dasar, biaya layanan, total).
2. `catatPembayaran()` membuat baris `tagihan` + `tagihan_split`, memanggil
   `provider.buatTagihan()`, lalu mengembalikan instruksi/QR/VA ke pembeli.
3. Tiket tetap `pending`. Kursi terkunci sesuai `expired_at`.
4. Gateway mengirim webhook → `tandaiLunas()` mengubah tagihan jadi `paid` dan
   split jadi `ditahan`. Baru setelah itu tiket dicetak/di-boarding.
5. **Pencairan per closing, bukan per tiket.** Setelah jadwal kapal ditutup:
   `tutupWadahKapal()` mengunci angka wadah → setelah semua kapal PT itu ditutup,
   `siapkanTransferPemilik()` membuat satu batch → admin transfer + unggah bukti
   (`tandaiTransferPemilik()`). Split gateway (kalau nanti dipakai) hanya
   mengubah *cara* memindahkan dana, **bukan** waktu pencairan.
6. Refund: buat baris `refund`, balikkan split (reverse split / tarik dari saldo
   pemilik), tiket dibatalkan. Kalau wadah sudah ditutup, koreksi dilakukan di
   batch transfer berikutnya (wadah lama tidak diedit).

## 9. Alur onboarding pemilik kapal

**Tahap A — sekarang (tanpa gateway, disbursement manual):**
1. Kesepakatan tertulis: harga dasar per rute, fee platform (3.000 offline /
   5.000 online), siapa menanggung biaya gateway (pembeli), jadwal pencairan.
2. Kumpulkan data: nama sesuai rekening, bank + nomor, NPWP (opsional), kontak.
3. Admin Utama mengisi `rekening_penerima` (status `draft` → `dokumen_lengkap`),
   Superadmin memverifikasi (`aktif`).
4. Penjualan online masuk ke rekening platform; bagi hasil dicatat sebagai utang
   (bukan pendapatan) dan ditransfer batch, bukti diunggah ke `bukti_url`.

**Tahap B — setelah gateway/split disetujui:**
1. Pemilik mendaftar sebagai sub-merchant/beneficiary: KTP pemilik/penganggung
   jawab, NIB/akta (kalau badan usaha), buku rekening (nama harus sama), email +
   HP aktif.
2. Verifikasi gateway 1–7 hari → isi `pg_beneficiary_id`.
3. Uji 1 transaksi kecil (mis. Rp10.000) → pastikan dana masuk ke rekening pemilik.
4. Baru split rule diaktifkan untuk operasional harian.

## 10. Roadmap

| Fase | Isi | Butuh gateway? |
|---|---|---|
| 0 (sekarang) | Skema DB, adapter, rumus biaya layanan, dokumen ini | Tidak |
| 1 | Checkout online memakai `catatPembayaran()` (+ `kapalId`/`jadwalId`) + halaman verifikasi admin + **wadah closing & transfer per PT** | Tidak |
| 2 | Adapter iPaymu (QRIS/VA/retail/e-wallet) + webhook + rekonsiliasi | Ya |
| 3 | Split payment otomatis (iPaymu split / Midtrans Iris untuk payout) | Ya + verifikasi beneficiary |

## 11. Pertanyaan wajib ke gateway (saat mendaftar)

1. Apakah **split payment** tersedia untuk akun ini? Penerima harus punya akun
   iPaymu sendiri, atau cukup rekening bank? Berapa maksimal penerima?
2. Biaya split: apakah ada fee tambahan di atas MDR channel?
3. Apakah MDR dipotong dari penerima tertentu (bisa diatur) atau proporsional?
4. Untuk disbursement: biaya per transfer, minimal nominal, jam operasional, dan
   apakah bisa batch (banyak penerima sekali kirim)?
5. Kontrak: apakah platform kami dianggap aggregator/marketplace? Dokumen apa yang
   harus disiapkan untuk pemilik kapal?
6. Refund & chargeback: siapa yang menanggung MDR, berapa lama dana kembali?
7. Apakah tarif di situs sudah termasuk PPN?

## 12. Dampak ke laporan

- `rekap-bagi-hasil` / `-kapal` harus membaca `tagihan_split` (nominal nyata)
  ketika sudah ada, dan tetap memakai snapshot `fee_platform` untuk data lama.
- Rekap berbasis wadah membaca `v_wadah_kapal` (per kapal) dan `v_wadah_pemilik`
  (per PT). Angka transfer diambil dari `closing_kapal`/`transfer_pemilik`, bukan
  dihitung ulang dari split, supaya yang ditransfer = yang dihitung saat closing.
- `backup-data` menambah tabel `tagihan`, `tagihan_split`, `closing_kapal`,
  `transfer_pemilik`, `transfer_pemilik_item`, `rekening_penerima`, `metode_bayar`.
- Biaya layanan **bukan** pendapatan platform: catat sebagai pass-through
  (masuk dan keluar dengan nominal sama), supaya laba tidak terlihat menggelembung.

## 13. Midtrans (gateway sungguhan) — persiapan

Keputusan yang dipakai (23 Des 2026):

| Hal | Keputusan |
|---|---|
| Saklar mode | `PAYMENT_MODE` (`sandbox` \| `production`) — satu-satunya sumber. `MIDTRANS_IS_PRODUCTION` **tidak** dipakai. |
| Saklar provider | `PAYMENT_PROVIDER=midtrans` (bawaan `manual`) |
| Gerbang publik | `ENABLE_PUBLIC_CHECKOUT` (env, bawaan mati) |
| Gerbang uji coba | `ENABLE_SANDBOX_CHECKOUT=true` → checkout publik dibuka **hanya selama** `PAYMENT_MODE=sandbox` (uang tidak ditarik, tagihan `is_test`). Di `production` saklar ini tidak berlaku. |
| Tester internal | header `x-checkout-preview` = `CHECKOUT_PREVIEW_KEY` |
| Etalase | saklar DB `pengaturan_platform.online_aktif` tetap jadi tirai toko |
| DEMO | `DEMO_MODE=true` → gateway **selalu mati** (`lib/payment/gerbang.ts`) |
| API | Midtrans **Core API** `POST /v2/charge` (bukan Snap) |
| Tabel | pakai `pesanan` + `tagihan` yang sudah ada; tambahan hanya `webhook_event` |

Berkas persiapan langkah 1:

| Berkas | Isi |
|---|---|
| `lib/payment/kanal.ts` | Daftar kanal Midtrans + status `active`/`coming_soon` + pemetaan `payment_type`/`bank` + bentuk jawaban (`va_numbers[]`, `permata_va_number`, `bill_key`+`biller_code`, `qr_string`, `actions[]`) |
| `lib/payment/gerbang.ts` | Semua saklar "boleh menagih uang nyata atau belum" (khusus server, `timingSafeEqual`) |
| `supabase/midtrans-online.sql` | Kolom Midtrans di `tagihan`, tabel `webhook_event`, seed 11 kanal `metode_bayar` (`aktif = false`) |

Status kanal (dashboard Midtrans, environment Production):

- **active:** Danamon, CIMB Niaga, BNI, BRI, Mandiri Bill (`echannel`), PermataBank, GoPay
- **coming_soon:** QRIS (GoPay Dynamic), BSI, OVO, DANA — tampil tapi tidak bisa dipilih
- **tidak dipakai:** retail (Alfamart/Indomaret) dan ShopeePay

Menyalakan kanal yang menunggu aktivasi = ubah `status` di `lib/payment/kanal.ts`
**dan** `aktif = true` di baris `metode_bayar` yang sama. Tarif di seed masih
perkiraan publikasi Midtrans — cocokkan dengan kontrak sebelum dibebankan.

**QRIS dibuka khusus mode SANDBOX (28 Des 2026):** di Production QRIS masih
`coming_soon` (menunggu aktivasi GoPay Dynamic QRIS), tetapi di Midtrans
**Sandbox** kanal QRIS sudah menyala secara bawaan. Karena itu
`lib/payment/kanal.ts` punya `KANAL_UJI_SANDBOX = ['qris']` dengan dua fungsi
murni: `statusKanalEfektif(kanal, sandbox)` dan `catatanKanal(kanal, sandbox)`
(ditambah `kanalBolehDipakai(kode, sandbox)`). Dipakai di tiga tempat:
`app/api/publik/metode/route.ts` (status kanal di layar `/pembayaran` →
tombol QRIS hidup saat `sandbox`, tetap "Segera hadir" saat production),
`app/api/publik/tagihan/route.ts` (penjaga kanal sebelum `catatPembayaran`), dan
`lib/payment/providers/midtrans.ts` (`buatTagihan`). Di production daftar ini
**diabaikan** — QRIS tetap terkunci sampai `status` barisnya diubah manual.

Uji cepat QRIS sandbox dari laptop (butuh Server Key SANDBOX, jangan pernah
ditempel ke chat/commit):

```bash
MIDTRANS_SERVER_KEY=SB-Mid-server-xxx node scripts/cek-kunci-midtrans.mjs \
  --mode sandbox --charge --kanal qris
```

Balasan `201` berisi `qr_string` + `actions[generate-qr-code]` → bayar di
https://simulator.sandbox.midtrans.com/qris/index (unggah gambar QR dari
`qr_string`, pilih **Success**). Notifikasi Midtrans lalu dikirim ke
`https://www.lintasair.com/api/webhook/midtrans` (order_id `CEK-…` tidak ada di
tabel `tagihan` → dijawab `{ diterima: true, alasan: 'tagihan tidak ditemukan' }`,
tidak ada data yang berubah). Uji ujung-ke-ujung lewat web: pesan tiket di REAL
(`PAYMENT_MODE=sandbox` + `ENABLE_SANDBOX_CHECKOUT=true`) → `/pembayaran` → pilih
**QRIS** → scan/bayar di simulator yang sama → halaman pindah ke `/etiket`.

Urutan langkah berikutnya: provider `lib/payment/providers/midtrans.ts` →
`/api/publik/tagihan` + `/api/webhook/midtrans` + `/api/publik/status` →
kunci `/api/publik/bayar` (mode simulasi) → halaman `/pembayaran`.

### 13.1 Langkah 2 — provider, webhook, status (sudah ada di kode, 23 Des 2026)

| Berkas | Isi |
|---|---|
| `lib/payment/providers/midtrans.ts` | Core API `POST /v2/charge` + `GET /v2/{order_id}/status` (Basic auth server key, `fetch` biasa — tanpa paket `midtrans-client`). Membaca 5 bentuk jawaban (`va_numbers[]`, `permata_va_number`, `bill_key`+`biller_code`, `qr_string`, `actions[]`) ke kolom `tagihan`. Juga `statusMidtrans()` (`capture` lunas hanya kalau `fraud_status=accept`), `tandaTanganSah()` (sha512 + `timingSafeEqual`), `idEventMidtrans()` (sha256) |
| `lib/payment/notifikasi.ts` | `terapkanStatusTagihan()` — satu pintu paid/expired/gagal/refund untuk webhook & cek-status |
| `lib/payment/layanan.ts` | `catatPembayaran()` ikut menyimpan kolom kanal (VA/bill/QR/deeplink); `tandaiLunasTagihan()` / `batalkanTagihan()` memanggil RPC atomik |
| `app/api/webhook/midtrans/route.ts` | Notifikasi Midtrans: idempotency `webhook_event` → cek signature → cocokkan nominal → RPC → balas 200 |
| `app/api/publik/status/route.ts` | `GET ?pesanan=<uuid>&kode=<kode_tiket>[&cek=1]` — polling dari DB; `cek=1` menanyakan `cekStatus` ke gateway |
| `scripts/uji-signature-midtrans.mjs` | Kirim notifikasi Midtrans tiruan bertanda tangan server key (uji webhook dari laptop) |
| `supabase/midtrans-langkah2.sql` | RPC `tandai_lunas_tagihan()` + `batalkan_tagihan()` (`for update`, idempoten, anti-downgrade `paid`) — sudah jalan di REAL |

**Webhook URL (wajib persis):** `https://www.lintasair.com/api/webhook/midtrans`.
Pakai `www`: apex `lintasair.com` dialihkan Vercel (308) ke www dan redirect di
tengah POST berisiko membuang body notifikasi. `/api` memang dikecualikan dari
redirect `tiket-kapal.vercel.app` (`next.config.ts`), tapi untuk dashboard
Midtrans pakai domain `www` saja.

Env REAL (Vercel → Settings → Environment Variables): `PAYMENT_PROVIDER=midtrans`,
`PAYMENT_MODE=sandbox`, `MIDTRANS_SERVER_KEY=SB-Mid-server-...` (isi langsung di
Vercel, jangan ditempel di chat), `CHECKOUT_PREVIEW_KEY=<acak 32+ karakter>`,
`ENABLE_PUBLIC_CHECKOUT=false`, `ENABLE_SANDBOX_CHECKOUT=true` (supaya alur
VA/QRIS sandbox bisa diuji ujung-ke-ujung tanpa kunci; matikan saat
`PAYMENT_MODE=production`). `MIDTRANS_CLIENT_KEY` belum perlu (tanpa Snap.js).

Uji webhook dari laptop (server lokal memakai `.env.production.local` yang
menunjuk REAL):

```bash
MIDTRANS_SERVER_KEY=SB-Mid-server-xxx node scripts/uji-signature-midtrans.mjs \
  --kode <kode_bayar> --total <total_tagih> --status settlement
```

Yang harus terlihat: `webhook_event` bertambah (`hasil = ok: tandai_lunas (paid)`),
`tagihan.status = paid`, `pesanan.status = paid`, `pembayaran` bertambah 1 baris per
tiket dewasa dengan `metode = online_<kanal>`. Kirim ulang perintah yang sama →
jawaban `{ duplikat: true }` dan tidak ada baris baru.

### 13.2 Langkah 3 — tagihan nyata + halaman pembayaran (23 Des 2026)

| Berkas | Isi |
|---|---|
| `app/api/publik/tagihan/route.ts` | `POST { ids, kode:{id:kode_tiket}, metode }` → tagihan Midtrans nyata. Urutan penjaga: asal → service key → rate limit `publik-tagihan` (30/10 menit) → `gatewaySiap()` (503 `{mode:'simulasi'}`) → `bolehBuatTagihan(x-checkout-preview)` (403 `{perluPratinjau:true}`) → UUID ketat 1–20 → kanal `active` saja → `kodeTiketCocok()` → tolak `paid`/`refund`/non-`pending` → wajib tepat 1 `jadwal_id` → sisa kunci < 3 menit ditolak → **idempoten** (tagihan pending sama kanal → 200 tagihan itu, beda kanal → 409 + tagihan lama) → `dasar = (harga + biaya admin penyewa) × dewasa`, `penerima` = pemilik + platform → `catatPembayaran({ providerKode: 'midtrans', ... })` → balas `{ success, tagihan }` bentuk `lib/payment/infoPublik.ts` |
| `lib/payment/infoPublik.ts` | Bentuk tunggal `tagihan` yang boleh dibaca pembeli (dipakai `/publik/tagihan` **dan** `/publik/status`), `kode_tiket` tidak pernah ikut |
| `app/api/publik/bayar/route.ts` | Jalur simulasi "Saya Sudah Bayar" **dikunci**: `gatewaySiap()` atau pesanan sudah punya `tagihan_id` → 409 `{ mode:'gateway' }`. DB lama tanpa kolom `tagihan_id` dibaca ulang tanpa kolom itu |
| `app/api/publik/metode/route.ts` | Tambah `mode` (`gateway`/`simulasi`), `perluPratinjau`, `kanal[]` (semua kanal Midtrans × tarif `metode_bayar` + rincian, tanpa rahasia) dan `termurah` versi gateway. Endpoint TETAP di-cache 60 detik |
| `app/pembayaran/page.tsx` | Mode gateway: banner uji coba (`Mode uji coba (Sandbox)` saat `sandbox`) / kotak kunci uji coba terbuka (kalau `perluPratinjau`) → daftar `kanal` aktif + "Segera hadir" (mati) → konfirmasi → `POST /api/publik/tagihan` → layar tagihan (VA / `bill_key`+`biller_code` / QR dari `qr_url` atau `qr_string` via paket `qrcode` / deeplink GoPay / `instruksi`), hitung mundur dari `expired_at`, polling `/api/publik/status` 5 detik (tiap 3 putaran `cek=1`), lunas → `/etiket`. Daftar kanal **selalu** ditampilkan (tidak lagi disembunyikan saat kunci kosong); kalau kunci kosong, tombol bayar berhenti di pesan "Pembayaran online masih uji coba. Isi kunci uji coba…". Mode simulasi tidak berubah |

Catatan operasional:

- Satu tagihan = satu jadwal (satu kapal) supaya wadah `closing_kapal` tidak
  mencampur kapal; pesanan lintas jadwal ditolak 400.
- Tagihan tidak pernah hidup lebih lama dari kunci kursi pembeli
  (`expiredMenit` = sisa `waktu_expired`, dijepit 5–60 menit).
- Selama tagihan `pending`, tombol "Batalkan Pesanan" disembunyikan (uang bisa
  sudah ditransfer padahal tiketnya dihapus).
- `gatewaySiap()` selalu false di DEMO → semua uji gateway wajib di REAL.
- **Uji coba tanpa kunci:** `PAYMENT_MODE=sandbox` + `ENABLE_SANDBOX_CHECKOUT=true`
  → `checkoutPublikTerbuka()` true → `perluPratinjau` false → pembeli/pemilik
  bisa menjalankan alur VA sandbox → `/etiket` tanpa `CHECKOUT_PREVIEW_KEY`.
  Karena `pengaturan_platform.online_aktif` bisa `true`, siapa pun yang membuka
  web ikut bisa membuat tiket uji (bertanda `is_test`); itulah sebabnya saklar
  ini **mati sendiri** begitu `PAYMENT_MODE=production`.

Urutan langkah berikutnya: buka `ENABLE_PUBLIC_CHECKOUT=true` setelah uji
Sandbox ujung-ke-ujung lolos (pesan → tagihan → bayar → webhook → e-tiket),
lalu `PAYMENT_MODE=production` (dan matikan `ENABLE_SANDBOX_CHECKOUT`).

### 13.3 Langkah 4 — pesan penolakan Midtrans yang jelas (24 Des 2026)

Gejala: `/pembayaran` hanya menampilkan `Gagal membuat tagihan: Midtrans menolak
permintaan (403): HTTP 403` — tidak ada petunjuk sebabnya.

Sebab pesannya kosong: Midtrans memakai **dua** bentuk balasan galat.

| Lapisan | Bentuk body | Contoh |
|---|---|---|
| Core API | `{ status_code, status_message, error_messages[] }` | `"Payment channel is not activated"` |
| Gateway (istio-envoy) | `{ error: "..." }` | 401 `{"error":"Unauthorized"}`, 403 `{"error":"Forbidden"}` |

Kode lama hanya membaca `status_message`/`error_messages`, jadi balasan gateway
jatuh ke `HTTP 403`.

| Berkas | Isi |
|---|---|
| `lib/payment/diagnostik.ts` | `bentukKunciMidtrans()` / `labelKunciMidtrans()` (awalan + panjang saja, tanpa isi rahasia), `periksaKunciMidtrans()` (tolak lebih awal: kunci client, ada spasi, ada kutip, sandbox↔production tertukar, awalan tak dikenal), `petunjukPenolakan(http)` (saran per 401/402/403/400/406) |
| `lib/payment/providers/midtrans.ts` | `panggil()` memeriksa bentuk kunci **sebelum** request; balasan gagal membaca `status_message` → `error_messages` → `error` → potongan body mentah; `console.error` mencatat `{ jalur, http, status_code, status_message, error, mentah }` (tanpa kunci) untuk Vercel Logs; pesan ke pembeli menyebut jalur, alasan, saran, dan bentuk kunci |
| `scripts/cek-kunci-midtrans.mjs` | Uji kunci dari laptop: `GET /v2/CEK-xxxx/status` (kunci sah = 200/404, salah = 401, ditolak = 403) + `--charge` untuk `POST /v2/charge` Rp 10.000 guna membuktikan izin tulis & kanal aktif |

Cara membaca hasil:

| HTTP | Arti | Perbaikan |
|---|---|---|
| 200/404 di `/status` | kunci sah | lanjut ke `--charge` |
| 401 `Unauthorized` | kunci salah/kedaluwarsa | salin ulang `MIDTRANS_SERVER_KEY` di Vercel |
| 403 `Forbidden` | ditolak gateway | Dashboard → Settings → **Access Keys** → izin Core API/Write; Settings → **Payment Channels** → Active |
| 402 | kanal belum aktif | Dashboard → Payment Channels |
| 400/406 | parameter ditolak | periksa nominal / `order_id` / objek kanal |

```bash
MIDTRANS_SERVER_KEY=SB-Mid-server-xxx node scripts/cek-kunci-midtrans.mjs --charge --kanal permata_va
```

### 13.4 Langkah 5 — charge 201 tetapi nomor VA kosong (24 Des 2026)

Gejala: tagihan kanal **Danamon** berhasil dibuat (layar menampilkan
`Mode uji (Sandbox)` + kode bayar), tetapi `Nomor VA: -` — pembeli tidak punya
nomor untuk dibayar.

Sebab: VA **Danamon** (juga BSI/SeaBank/Saqu) tidak dilayani Core API lama
`POST /v2/charge`. Docs Midtrans: *"Danamon Virtual Account (only via BI-SNAP
version of Core API)"* → endpoint `/v1.0/transfer-va/create-va` + header
`X-SIGNATURE` (butuh private key & `partnerServiceId` dari onboarding BI-SNAP).
Charge lewat `/v2/charge` tetap dijawab `201` (transaksi tercatat `pending`)
tetapi **tanpa** `va_numbers`, jadi kolom `va_nomor` kosong.

| Berkas | Isi |
|---|---|
| `lib/payment/kanal.ts` | `danamon_va` → `coming_soon` (catatan: BI-SNAP); catatan `bsi_va` diperbaiki. Kanal `active` = CIMB, BNI, BRI, Mandiri Bill, Permata, GoPay |
| `lib/payment/providers/midtrans.ts` | `nomorVa()` membaca `va_numbers[0].va_number` → `va_number` → `permata_va_number` → `virtual_account_number`; `nomorKanalAda()` memastikan nomor benar-benar ada; kalau kosong → `galatNomorKosong()` (log `midtrans: charge tanpa nomor kanal` + pesan jelas ke pembeli) dan tagihan TIDAK disimpan |
| `scripts/cek-kunci-midtrans.mjs` | `--kanal cimb_va\|danamon_va`; arti baru: 201 tanpa nomor = kanal belum didukung `/v2/charge` |

Cek jawaban mentah Midtrans untuk tagihan yang sudah ada (REAL, SQL Editor):

```sql
select kode_bayar, va_bank, va_nomor, pg_payload
from tagihan
where kode_bayar = 'SBM-261224-XXDD';
```

### 13.5 Langkah 6 — pembeli menutup halaman pembayaran lalu mau kembali (24 Des 2026)

Halaman `Nomor VA` tertutup (mis. PWA dibuka ulang → mendarat di beranda) sementara kursi masih dikunci 15 menit. Jalur kembali:

1. Beranda → tombol **Cek Tiket / Tiket & Transaksi** → `/cek-tiket`.
2. Isi **Nomor HP** + **4 digit terakhir NIK** pemesan → kartu tiket berstatus `BELUM BAYAR` tampil dengan "Batas bayar HH:MM".
3. **Lanjutkan Pembayaran** → `/pembayaran?pesanan=<id,…>`. Tagihan pending di kanal yang sama **idempoten** → nomor VA yang sama muncul lagi otomatis (kanal berbeda → 409 + tagihan lama tetap ditampilkan).

Penyebab dulu tidak bisa kembali: batas keras **10 menit** (bukan 15) di `app/api/publik/cek-tiket/route.ts` (`MENIT_BAYAR`), `app/cek-tiket/page.tsx` (`selisihMenit <= 10`), dan RPC `publik_tiket_hp` (`interval '10 minutes'`). Sekarang ketiganya memakai `pesanan.waktu_expired` (15 menit dari `/api/publik/pesan`), dengan cadangan `waktu_pesan + 15 menit`.

**Urutan hasil** (24 Des 2026): kartu **BELUM BAYAR paling atas**, lalu pesanan **terbaru**; di dalam satu pemesanan: dewasa → balita → anak. Dulu urutannya `waktu_pesan` naik tanpa melihat status, jadi tiket pending yang baru dibuat muncul paling bawah di antara tiket LUNAS lama. Tidak ada batas "10/20 tiket": API membaca maks 80 baris kandidat milik nomor HP itu, RPC limit 50; yang menyaring hanya status (`paid` semua, `pending` hanya selama 15 menit).

```sql
-- supaya jalur cadangan RPC ikut 15 menit (jalankan di SQL Editor REAL & DEMO)
-- file lengkap: supabase/cek-tiket-15menit.sql
```

### 13.6 Kunci kursi: pelepasan otomatis setelah 15 menit (24 Des 2026)

Pesanan online mengunci kursi di `kursi_pakai` walaupun belum dibayar; kuncinya wajib lepas begitu `pesanan.waktu_expired` (15 menit) lewat.

| Titik | Perilaku sekarang |
|---|---|
| `GET /api/publik/kursi?jadwal=<uuid>` (`app/api/publik/kursi/route.ts`) | service role: `lepasKunciKedaluwarsa()` **dulu**, baru `nomorKursiTerpakai()`; balasan `{ aktif, terpakai[], dilepas }`. Dipakai halaman `/kursi`. |
| `app/api/publik/pesan/route.ts` | `lepasKunciKedaluwarsa(admin)` dipanggil **sebelum** pemeriksaan ketersediaan (dulu sesudah → pembeli ditolak "Kursi N sudah terisi" sehingga pembersihan tak pernah jalan = deadlock). |
| `lib/segmen.ts:lepasKunciKedaluwarsa()` | `MENIT_BAYAR_ONLINE = 15`; `status='pending' AND kanal='online' AND waktu_expired < now()` (cadangan: `waktu_expired IS NULL AND waktu_pesan < now() - 15m`); maks 5 putaran × 300 baris. |
| `app/kursi/page.tsx` | `bersihkanPesananExpired()` dihapus — dulu jalan di browser sebagai anon dan selalu ditolak RLS (`kursi_pakai` untuk anon hanya `select`), jadi kursi "terisi" bertahan sampai cron `bersih_harian` 01:30 WITA. |
| `supabase/bersih-harian.sql` | tetap ada sebagai jaring terakhir (lepas kunci kedaluwarsa + tandai `batal` setelah 1 hari). |

Catatan: pesanan `pending` yang masa bayarnya lewat **tidak** dihapus/ditandai `batal` saat kunci dilepas — statusnya dibiarkan agar pembayaran terlambat / webhook Midtrans tetap tercatat; cron harian yang menutupnya setelah 1 hari.

