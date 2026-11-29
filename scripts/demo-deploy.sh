#!/usr/bin/env bash
# Deploy ulang DEMO ke project Vercel "lintasair-demo" (tim: tiket-kapal).
#
# Pakai: bash scripts/demo-deploy.sh
#
# Butuh token Vercel di ~/.vercel-token
#   (vercel.com/account/tokens -> Create Token -> simpan:
#    printf '%s' 'vercel_xxx' > ~/.vercel-token && chmod 600 ~/.vercel-token)
#
# Skrip ini men-deploy ISI FOLDER LOKAL (bukan commit GitHub), jadi perubahan
# yang belum di-commit tetap ikut ter-deploy. Build berjalan di Vercel, bukan
# di laptop -- file .env* lokal tidak ikut ter-upload (masuk .gitignore);
# env produksi dibaca dari dashboard Vercel.
set -euo pipefail

TOKEN_FILE="${VERCEL_TOKEN_FILE:-$HOME/.vercel-token}"
if [ ! -f "$TOKEN_FILE" ]; then
  echo "Token Vercel tidak ditemukan di $TOKEN_FILE"
  exit 1
fi
export VERCEL_TOKEN="$(cat "$TOKEN_FILE")"

cd "$(dirname "$0")/.."

if [ ! -f .vercel/project.json ]; then
  echo "Menghubungkan folder ini ke project lintasair-demo..."
  npx --yes vercel@latest link --yes --project lintasair-demo --scope tiket-kapal
fi

echo "Deploy demo (build di Vercel)..."
npx --yes vercel@latest deploy --prod --yes
