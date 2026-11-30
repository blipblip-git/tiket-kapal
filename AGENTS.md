<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Aturan Auto-Push (WAJIB, jangan nunggu diminta)

Setiap kali selesai revisi kode, langsung jalankan berurutan di `~/projects/tiket-kapal`:

1. `npx next build` — wajib `EXIT=0`. Kalau gagal, perbaiki dulu, **jangan push**.
2. `git add -A && git commit -m "<pesan revisi yang jelas>"`
3. `git push origin main` — ini men-deploy **REAL** (`www.lintasair.com`, project
   Vercel `tiket-kapal`) lewat integrasi Git.
4. `bash scripts/demo-deploy.sh` — ini men-deploy **DEMO** (`demo.lintasair.com`,
   project Vercel `lintasair-demo`). **Push GitHub TIDAK selalu men-deploy demo**;
   kalau langkah ini dilewat, demo tetap memakai build lama (pernah terjadi:
   perbaikan beranda sudah live di REAL tapi demo masih ikon lama).
   Token ada di `~/.vercel-token` (chmod 600), jangan pernah di-commit.
5. Verifikasi kedua domain benar-benar sudah memuat kode baru, contoh:
   `curl -sL https://www.lintasair.com/ | grep -c '<penanda di HTML>'`
   `curl -sL https://demo.lintasair.com/ | grep -c '<penanda di HTML>'`
   (halaman beranda di-prerender, jadi penanda di HTML = bukti build terpasang).

Setelah push: pastikan `git status` bersih dan `git log origin/main -1` = commit lokal.
Detail lengkap ada di `PROJECT-NOTES.md` bagian 11 ("Alur Wajib Setiap Setelah Revisi").
