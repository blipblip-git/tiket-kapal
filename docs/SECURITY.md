# Keamanan (panduan singkat)

Dokumen ini hanya berisi hal yang **bisa dijalankan**: apa yang otomatis, apa yang
perlu dipasang sekali, dan apa yang wajib dijalankan manual di Supabase.

Prinsipnya: keamanan yang menentukan ada di **database (RLS + hak eksekusi fungsi)**
dan di **server** (harga & validasi tidak pernah dari browser). Alat di bawah hanya
lapis pelengkap supaya kesalahan kecil tidak lolos.

---

## 1. Sudah otomatis (tanpa dipasang)

| Alat | Yang dijaga | Dimana |
|---|---|---|
| **Dependabot** | Dependency (npm + GitHub Actions) yang punya CVE / versi baru | `.github/dependabot.yml` → PR otomatis tiap Senin 07:00 WIB |
| **Supabase Security Advisor** | RLS mati, fungsi `SECURITY DEFINER` terbuka untuk `anon`, `search_path` mutable | Dashboard → Advisors |
| **GitHub Secret Scanning** | Kunci yang ter-commit di repo publik/privat | GitHub → Settings → Code security |

Dependabot: kalau PR-nya hijau di `npm run build`, langsung Merge. Patch + minor
digabung jadi satu PR; major (Next/React) sengaja tidak diotomatiskan.

## 2. Pasang sekali per komputer: gitleaks (penahan rahasia)

Fungsinya menolak commit yang membawa kunci/token asli. Berjalan lokal, **tidak
ada hubungannya dengan loading website**.

```bash
# Linux (x64)
curl -sSL https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
  | tar -xz -C ~/.local/bin gitleaks

# macOS
brew install gitleaks

# Windows
winget install gitleaks
```

Aktifkan hook di repo ini:

```bash
git config core.hooksPath .githooks
```

Cek manual kapan saja:

```bash
npm run secret:scan          # seluruh repo + seluruh history commit
npm run secret:scan:staged   # hanya yang sedang di-stage
```

Hook bersifat **fail-open**: kalau gitleaks belum terpasang di komputer lain,
commit tetap jalan (hanya muncul peringatan). Jadi tidak ada yang terblokir.

Kalau gitleaks menolak commit padahal nilainya bukan rahasia (misal teks contoh),
tambahkan pengecualian di `.gitleaks.toml`.

Kunci yang **sudah** ter-commit sebelumnya dianggap bocor: rotasi di dashboard
Supabase (Project Settings → API) atau di dashboard gateway pembayaran.

## 3. Wajib dijalankan manual di Supabase (project REAL)

Dua berkas ini menutup celah yang tidak bisa diperbaiki dari kode aplikasi.
Jalankan di **SQL Editor** project produksi (bukan demo), lalu cek Security Advisor
harus berkurang.

1. `supabase/security-rpc-petugas.sql`
   Mencabut hak `anon`/`authenticated` atas `public.buat_akun_petugas(...)` —
   fungsi `SECURITY DEFINER` lama yang bisa membuat akun `admin_utama` tanpa login.
   Fungsi ini sudah tidak dipakai kode aplikasi.
2. `supabase/security-search-path.sql`
   Mengunci `search_path` fungsi sisa (`normalisasi_nomor_hp`,
   `normalisasi_nomor_hp_profil`, `buat_akun_petugas`, `release_expired_holds`).

Selain itu, di Dashboard:

- **Auth → Settings → Password security → Password length minimum: 8.** Syarat
  password sengaja dibuat sederhana (cukup ≥8 karakter); cek kebocoran
  pihak ketiga (HIBP) tidak dipakai lagi atas permintaan pemilik.
- **Advisors** dibuka sebelum rilis dan sesudah migrasi SQL.

## 4. Sebelum rilis (2 menit)

```bash
npm run secret:scan      # harus "no leaks found"
npm audit --omit=dev     # lihat sisa CVE
npm run build            # pastikan tetap hijau
```

Lalu buka Supabase → Advisors untuk project yang akan dipakai.

## 5. Yang sengaja BELUM dikerjakan (tercatat)

| Hal | Risiko | Rencana |
|---|---|---|
| `xlsx@0.18.5` (prototype pollution + ReDoS) | Rendah — hanya dipakai **menulis** file di `/backup-data`, tidak mem-parsing file unggahan orang | Ganti ke `xlsx@0.20.3` (dari cdn.sheetjs.com) sekaligus `await import('xlsx')` agar halaman lebih ringan |
| `publik_tiket_hp(p_hp, p_nik4)` bisa dipanggil `anon` | Sedang — nomor HP bisa ditebak, tetapi tiket baru terbuka kalau 4 digit terakhir NIK **juga** cocok (10.000 kemungkinan per HP) | Pindah ke `/api/publik/tiket-hp` + rate limit + **wajib kode tiket** untuk membuka e-tiket lengkap |
| `profiles.password_plain` (warisan) | Sedang — password teks biasa | Login sudah otomatis migrasi ke hash; hapus kolom setelah semua akun pernah login |
| Rate limit di `lib/rateLimit.ts` disimpan di memori proses | Rendah — reset saat cold start / pindah instance | Cukup untuk anti-spam; kalau nanti ramai, pasang rate limit di Vercel Firewall / Cloudflare |
| **2FA (TOTP) sudah tersedia, opsional per akun** | — | Aktifkan di halaman `/keamanan` (QR + rahasia manual + 8 kode cadangan sekali pakai). Rahasia disimpan terenkripsi AES-256-GCM di tabel `mfa_pengguna` (`supabase/mfa-totp.sql`); login meminta kode 6 digit setelah password benar. Belum diwajibkan untuk semua akun |
| Token rahasia (token perangkat "1 akun = 1 gadget" + token API kolektor) kini di cookie `HttpOnly` + `Secure` + `SameSite=Lax` (`lintasair_sesi`, `lintasair_kolektor`) | Sisa: `petugas_session` (identitas saja, tanpa token) dan sesi Supabase Auth masih di `localStorage` karena klien Supabase membutuhkannya untuk RLS | Token lama di localStorage diadopsi otomatis ke cookie; CSP tetap tanpa `unsafe-eval`. Memindahkan sesi Supabase Auth perlu proxy server-side (belum perlu) |
| Sebagian endpoint admin mengembalikan pesan error database apa adanya | Rendah — hanya untuk pengguna yang sudah login; `/api/auth/login` (tanpa login) sudah dibersihkan | Bungkus pesan asli dengan `console.error` di server, kirim pesan umum ke browser saat menyentuh berkasnya |
| **Login sudah meninggalkan jejak audit** (`audit_log`, aksi `login_berhasil` / `login_gagal` + IP; tanpa password) | — | Belum ada notifikasi otomatis (email/WA) ke pemilik; pantau lewat tabel `audit_log` atau halaman `/audit` superadmin |

## 6. 2FA & cookie HttpOnly (revisi terbaru)

- **SQL baru**: `supabase/mfa-totp.sql` — jalankan sekali di SQL Editor (REAL & DEMO).
  Tabel `mfa_pengguna` (RLS aktif tanpa policy; hanya service role yang bisa akses).
- **Halaman `/keamanan`** (tautan juga di `/ganti-password`): aktivasi 2FA TOTP
  (6 digit / 30 detik, QR + rahasia manual), 8 kode cadangan sekali pakai,
  matikan 2FA, buat kode cadangan baru. Rahasia disimpan terenkripsi AES-256-GCM.
- **Login** (`/api/auth/login`): setelah password benar, akun ber-2FA diminta kode
  6 digit / kode cadangan (`kode: 'mfa_diperlukan'`). Kode salah dihitung sebagai
  percobaan gagal + audit `login_gagal` (`alasan: mfa_salah`). `cekSaja`
  (ganti-password) sengaja tidak melewati 2FA karena tidak membuat sesi.
- **API `/api/mfa`**: wajib Bearer access token Supabase Auth; percobaan kode
  dibatasi 10 per 10 menit per akun; `mfa_diaktifkan` / `mfa_dimatikan` masuk
  `audit_log`.
- **Cookie HttpOnly** (`lib/sesiCookie.ts`): `lintasair_sesi` (token perangkat
  "1 akun = 1 gadget") dan `lintasair_kolektor` (token API laporan) tidak lagi
  ditulis ke `localStorage`; sesi lama diadopsi otomatis ke cookie. Sisa di
  `localStorage`: identitas `petugas_session` + sesi Supabase Auth (wajib untuk RLS).

