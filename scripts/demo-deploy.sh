#!/usr/bin/env bash
# Deploy ulang DEMO ke project Vercel "lintasair-demo" (tim: tiket-kapal).
#
# Pakai: bash scripts/demo-deploy.sh
#
# Token: baca dari file, urutan pencarian:
#   1. $VERCEL_TOKEN_FILE (kalau di-set)
#   2. ~/.vercel-token-demo   <- DISARANKAN (token khusus project demo)
#   3. ~/.vercel-token        <- token lama (hanya punya akses project tiket-kapal,
#                                jadi TIDAK bisa dipakai men-deploy demo)
#
# Kenapa token khusus demo (Project Access Token di dashboard Vercel, scope satu
# project)? Token akun penuh bisa men-deploy/menghapus project REAL, sedangkan
# skrip ini jalan tiap kali demo di-update. Dengan token demo, kesalahan
# terburuk hanya mengenai demo.
#
# Skrip ini TIDAK memakai `vercel link` dan tidak membaca .vercel/project.json:
#   * `vercel link`/`--scope` memanggil /v2/user, dan token project-scoped tidak
#     punya akses itu -> "Error: User not found." (pernah terjadi 2 Des 2026).
#   * .vercel/repo.json di folder ini menunjuk project REAL (tiket-kapal). Kalau
#     suatu saat .vercel/project.json dibuat untuk REAL, skrip lama akan
#     men-deploy folder ini ke PRODUKSI sambil mengira itu demo. Sekarang target
#     dikunci lewat ID demo di bawah, jadi salah-project tidak mungkin.
#
# Skrip ini men-deploy ISI FOLDER LOKAL (bukan commit GitHub), jadi perubahan
# yang belum di-commit tetap ikut ter-deploy. Build berjalan di Vercel, bukan
# di laptop -- file .env* lokal tidak ikut ter-upload (masuk .gitignore);
# env produksi dibaca dari dashboard Vercel.
set -euo pipefail

# ID tetap project DEMO + tim (bukan rahasia; sama dengan docs/DEMO.md).
PROJECT_DEMO="prj_HssG104nNDH2dyAWV3psFBE5KJvL"
ORG_DEMO="team_LALPkKqFvfplThtGWFIcbY6H"

if [ -n "${VERCEL_TOKEN_FILE:-}" ]; then
  TOKEN_FILE="$VERCEL_TOKEN_FILE"
elif [ -f "$HOME/.vercel-token-demo" ]; then
  TOKEN_FILE="$HOME/.vercel-token-demo"
else
  TOKEN_FILE="$HOME/.vercel-token"
fi

if [ ! -f "$TOKEN_FILE" ]; then
  echo "Token Vercel tidak ditemukan di $TOKEN_FILE"
  echo "Buat Project Access Token untuk project lintasair-demo, lalu:"
  echo "  printf '%s' '<token>' > ~/.vercel-token-demo && chmod 600 ~/.vercel-token-demo"
  exit 1
fi

export VERCEL_TOKEN="$(cat "$TOKEN_FILE")"
export VERCEL_ORG_ID="$ORG_DEMO"
export VERCEL_PROJECT_ID="$PROJECT_DEMO"

# Pemeriksaan awal (read-only): token harus punya akses ke project DEMO.
# Tanpa ini CLI hanya mencetak "Error: Project not found", yang mudah disalah-
# pahami sebagai project-nya hilang padahal token-nya yang salah cakupan.
KODE="$(curl -s -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $VERCEL_TOKEN" \
  "https://api.vercel.com/v9/projects/$PROJECT_DEMO?teamId=$ORG_DEMO" || echo 000)"
if [ "$KODE" != "200" ]; then
  echo "Token di $TOKEN_FILE tidak punya akses ke project demo (HTTP $KODE)."
  echo "Buat Project Access Token untuk project lintasair-demo:"
  echo "  Vercel -> foto profil -> Settings -> Tokens -> Name, pilih tim tiket-kapal,"
  echo "  pilih project lintasair-demo -> Create -> salin (hanya tampil sekali)."
  echo "  printf '%s' '<token>' > ~/.vercel-token-demo && chmod 600 ~/.vercel-token-demo"
  exit 1
fi

cd "$(dirname "$0")/.."

echo "Deploy demo ke $PROJECT_DEMO (token: $TOKEN_FILE, build di Vercel)..."
npx --yes vercel@latest deploy --prod --yes
