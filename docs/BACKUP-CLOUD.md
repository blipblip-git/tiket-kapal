# BACKUP CLOUD — PILIHAN Rp0 (DIPUTUSKAN 2 DES 2026)

Backup lokal (`~/backup-tiket-kapal`, lihat `docs/BACKUP.md`) **tidak menolong**
kalau laptop rusak/hilang/kena ransomware. Dokumen ini menetapkan cara menaruh
salinan backup **di cloud, biaya Rp0, tanpa kartu kredit, tanpa laptop menyala**.

## 1. Keputusan

> **GitHub Actions harian di repo GitHub PRIVAT terpisah (`tiket-kapal-backup`),
> hasil backup disimpan sebagai artifact 30 hari. Biaya Rp0.**

Repo aplikasi **publik**, jadi backup **tidak boleh** disimpan di sana: siapa pun
bisa mengunduh artifact repo publik, dan isi backup memuat NIK, nomor HP, serta
hash password. Karena itu dipakai repo **privat terpisah**.

### Kenapa bukan yang lain

| Opsi | Biaya | Kenapa dipilih / tidak |
|---|---|---|
| **GitHub Actions + artifact (repo privat)** | **Rp0** | Tanpa kartu, tanpa daftar akun baru, jalan di server GitHub (laptop boleh mati), riwayat 30 hari, restore gampang (unduh zip). **DIPILIH.** |
| Cloudflare R2 | Rp0 s.d. 10 GB, egress gratis | Paling murah saat backup membesar, tapi **wajib menempel kartu** dan perlu setup `rclone`/S3. Jadi **jalur naik kelas** nanti. |
| Backblaze B2 | Rp0 s.d. 10 GB | Sama seperti R2: perlu akun + kredensial; egress gratis 3× data/bulan. |
| Google Drive 15 GB | Rp0 | Praktis untuk salinan bulanan manual (1×/bulan, unduh dari artifact lalu unggah ke Drive). Tidak diotomatiskan karena butuh OAuth. |
| Supabase Pro | $25/bln | Backup harian di dalam Supabase (7 hari) — paling tenang, tapi tidak melindungi dari salah hapus yang ikut tereplikasi. Tetap butuh dump sendiri. Masuk backlog P2-2. |
| Vercel Blob / Storage | gratis terbatas | Bukan untuk file arsip; kuota cepat habis dan bukan tujuan backup. |

### Kuota yang dipakai (gratis)

| Sumber daya | Kuota Free | Pemakaian rencana |
|---|---|---|
| Menit Actions (repo privat) | 2.000/bulan | ±2–3 menit/hari ≈ **90 menit/bulan** |
| Penyimpanan artifact | 500 MB | 30 hari × ±250 KB ≈ **8 MB** (sangat aman) |
| Ukuran backup REAL | — | **0,23 MB** gzip: 18 tabel, 5.575 baris (diukur 2 Des 2026) |

Retensi artifact diatur **30 hari** (bukan 90) supaya tetap di bawah 500 MB.
Salinan jangka panjang: **1×/bulan** unduh artifact terakhir → simpan di Google
Drive/flashdisk. Itu sudah 3 lapis: laptop, GitHub, Drive.

## 2. Cara pasang (sekali saja, ±5 menit)

1. **Buat repo baru**: github.com → New repository → nama `tiket-kapal-backup` →
   pilih **Private** → jangan centang README (biar kosong) → Create.
2. Di repo itu: **Settings → Secrets and variables → Actions → New repository secret**,
   tambahkan **dua** secret (nilainya dari `.env.local` Anda, jangan pernah ke chat):

   | Nama secret | Nilai |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://xxxx.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key (Settings → API → Secret keys) |

3. Di repo privat: **Add file → Create new file**, nama file
   `.github/workflows/backup-harian.yml`, lalu **tempel seluruh isi**
   `scripts/cloud-backup/workflow-backup-harian.yml` dari repo aplikasi → Commit.
4. Tab **Actions** → pilih **Backup harian Supabase** → **Run workflow** (main).
5. Tunggu ±2 menit. Harus muncul **centang hijau**, dan di halaman run ada
   artifact bernama `backup-1` (ukurannya ±250 KB).
6. Klik artifact → **Download** → buka zip → harus ada folder `db-YYYYMMDD-…`
   berisi `manifest.json` + 18 file `.ndjson.gz`.

> **Sudah diuji di mesin lokal (2 Des 2026):**
> `bash scripts/backup-db.sh` (jalur cron yang sama) →
> `Selesai: 18/18 tabel, 5575 baris, 0.23 MB` (project REAL), tiap tabel "terverifikasi",
> `manifest.json` tanpa `"galat"`. Artinya yang perlu dibuktikan di cloud hanya
> jalur unggah artifact-nya, bukan skripnya.

Jadwal otomatis: **setiap hari 02:07 WITA** (`cron: '7 18 * * *'`).
Kalau 2–3 hari tidak ada run baru padahal tidak ada perubahan, buka tab Actions →
kalau ada tulisan kuning "scheduled workflows disabled", klik **Enable workflow**
(GitHub mematikan cron repo yang 60 hari tanpa commit).

## 3. Kalau mau otomatis juga membersihkan kursi lama

Tambahkan langkah berikut **setelah** langkah backup di workflow (butuh keputusan
Anda dulu; default-nya tidak dijalankan):

```yaml
      - name: Housekeeping kursi lama (dry-run dulu!)
        working-directory: app
        env:
          NEXT_PUBLIC_SUPABASE_URL: ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
        run: node scripts/bersih-kursi.mjs --hari 180 --jalankan
```

## 4. Cara restore dari backup cloud

```bash
# 1) unduh artifact dari GitHub (atau lewat gh CLI)
gh run download -R blipblip-git/tiket-kapal-backup -n backup-1 -D ~/restore
cd ~/restore/backups/db-*            # masuk folder backup

# 2) lihat isi tabel sebelum memutuskan apa pun
cat manifest.json
gunzip -c kapal.ndjson.gz | head -2

# 3) jadikan JSON array untuk ditempel ke Table Editor / diunggah manual
gunzip -c kapal.ndjson.gz | jq -s . > /tmp/kapal.json
```

Urutan restore yang aman (ada foreign key): `profiles` → `kapal` →
`template_jadwal` → `jadwal` → `kursi` → `kursi_pakai` → `pesanan` → `pembayaran`
→ sisanya. Detail lengkap: `docs/BACKUP.md` bagian "Cara memulihkan".

**Uji restore wajib 1× sebelum benar-benar dibutuhkan.** Yang diuji cukup satu
tabel kecil (mis. `kapal`): buka `kapal.ndjson.gz`, cocokkan jumlah baris dengan
`select count(*) from kapal`. Kalau cocok, backup bisa dipercaya.

## 5. Aturan keamanan (jangan dilanggar)

1. Repo `tiket-kapal-backup` **wajib privat**. Kalau pernah dibuat publik,
   hapus repo dan buat ulang (riwayat artifact lama tidak bisa dihapus dari publik).
2. Jangan pernah menaruh service role key di file workflow, di README, atau di commit.
   Hanya di **Settings → Secrets**.
3. Jangan menambahkan collaborator ke repo backup tanpa alasan; siapa pun yang bisa
   membaca repo bisa mengunduh seluruh isi database.
4. Artifact 30 hari itu **jaring pengaman**, bukan arsip permanen. Arsip permanen =
   Google Drive/flashdisk (1×/bulan) + Supabase Pro kalau nanti berlangganan.
5. Kalau service role key dirotasi (pernah terjadi saat audit keamanan), **perbarui
   secret** di repo backup pada hari yang sama; kalau tidak, backup berhenti dengan
   error 401 dan hanya terlihat di tab Actions.

## 6. Kapan naik kelas (bukan sekarang)

| Pemicu | Naik ke |
|---|---|
| Backup gzip > 30 MB (DB > ±150 MB) | Cloudflare R2 (10 GB gratis, egress gratis) — workflow sama, ganti langkah unggah jadi `rclone copy` |
| Butuh riwayat > 30 hari tanpa unduh manual | R2 + lifecycle rule (simpan harian 30 hari, bulanan 12 bulan) |
| Butuh pemulihan titik waktu (menit) | Supabase Pro + add-on PITR (mulai ±$100/bln) — hanya kalau omzet sudah besar |
| Data tiket mulai dipakai audit pajak | Supabase Pro (backup 7 hari) + arsip Drive bulanan |

## 7. Checklist (centang setelah benar-benar jalan)

- [ ] Repo `tiket-kapal-backup` sudah dibuat dan **Private**.
- [ ] Dua secret sudah diisi (URL + service role key).
- [ ] Workflow `backup-harian.yml` sudah di-commit di repo backup.
- [ ] Run manual pertama **hijau** dan artifact bisa diunduh.
- [ ] `manifest.json` tidak memuat `"galat"`.
- [ ] Sudah dicoba restore 1 tabel dan jumlah barisnya cocok.
- [ ] Pengingat kalender: tanggal 1 tiap bulan → unduh artifact terakhir ke Google Drive.
- [ ] Kalau service role key dirotasi → secret di repo backup ikut diperbarui.


Jangan pasang `--jalankan` sebelum dry-run (`node scripts/bersih-kursi.mjs --hari 180`)
menunjukkan jumlah baris yang wajar.
