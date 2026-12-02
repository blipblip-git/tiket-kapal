<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Aturan Auto-Push (WAJIB, jangan nunggu diminta)

Setiap kali selesai revisi kode, langsung jalankan berurutan di `~/projects/tiket-kapal`:

1. `npm run typecheck` (`npx tsc --noEmit`) — wajib `EXIT=0`.
   **Wajib dijalankan sebelum build.** `next.config.ts` memakai
   `typescript.ignoreBuildErrors`, jadi nama/komponen yang lupa di-import TIDAK
   menggagalkan `next build`; halaman baru meledak di browser dengan
   "This page couldn't load" (kejadian 30 Nov 2026: `<SpinWarna>` dipakai di
   `app/pembayaran/page.tsx` tanpa import, REAL & DEMO ikut rusak).
2. `npx next build` — wajib `EXIT=0`. Kalau gagal, perbaiki dulu, **jangan push**.
3. `git add -A && git commit -m "<pesan revisi yang jelas>"`
4. `git push origin main` — ini men-deploy **REAL** (`www.lintasair.com`, project
   Vercel `tiket-kapal`) lewat integrasi Git.
5. `bash scripts/demo-deploy.sh` — ini men-deploy **DEMO** (`demo.lintasair.com`,
   project Vercel `lintasair-demo`). **Push GitHub TIDAK selalu men-deploy demo**;
   kalau langkah ini dilewat, demo tetap memakai build lama (pernah terjadi:
   perbaikan beranda sudah live di REAL tapi demo masih ikon lama).
   Token ada di `~/.vercel-token-demo` (Project Access Token khusus project
   `lintasair-demo`, chmod 600), jangan pernah di-commit. Token lama
   `~/.vercel-token` hanya ber-scope project REAL, jadi tidak bisa dipakai
   men-deploy demo (skrip akan berhenti dengan "Project not found").
6. Verifikasi kedua domain benar-benar sudah memuat kode baru, contoh:
   `curl -sL https://www.lintasair.com/ | grep -c '<penanda di HTML>'`
   `curl -sL https://demo.lintasair.com/ | grep -c '<penanda di HTML>'`
   (halaman beranda di-prerender, jadi penanda di HTML = bukti build terpasang).
   Untuk perbaikan di halaman **client** (mis. `/pembayaran`, `/form`), HTML-nya
   hanya berisi kerangka + fallback suspense, jadi grep HTML **tidak membuktikan
   apa pun**. Yang dibuktikan adalah bundle: ambil URL `/_next/static/immutable/
   chunks/*.js` dari HTML halaman, lalu pastikan string khas halaman (mis.
   `Pilih Metode Pembayaran`) dan string khas komponen yang dipakai (mis.
   `border-t-red-500` milik `SpinWarna`) ada di **file chunk yang sama**.
   Uji render nyata: `google-chrome --headless=new --dump-dom '<url>'` lalu cari
   teks yang seharusnya muncul; di mesin ini tambahkan
   `--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessChecks`
   karena Supabase ter-resolve ke alamat lokal (`fd00::/8`), kalau tidak Chrome
   memblokir fetch dan halaman menampilkan `Failed to fetch` (bukan bug aplikasi).

Setelah push: pastikan `git status` bersih dan `git log origin/main -1` = commit lokal.
Detail lengkap ada di `PROJECT-NOTES.md` bagian 11 ("Alur Wajib Setiap Setelah Revisi").
