#!/usr/bin/env bash
# scripts/demo-online.sh
#
# Membuka DEMO ke internet tanpa localhost: satu perintah, satu link publik.
#
#   bash scripts/demo-online.sh            # port 3000
#   PORT=3123 bash scripts/demo-online.sh  # port lain
#
# Skrip ini HANYA memakai .env.development.local (project Supabase DEMO).
# Kalau file itu menunjuk ke project REAL, skrip berhenti sebelum apa pun
# dijalankan.
#
# Sifat link: SEMENTARA (Cloudflare Quick Tunnel). Link berubah setiap skrip
# dijalankan dan mati saat laptop/server dimatikan. Untuk demo permanen
# (demo.lintasair.com), deploy sebagai project Vercel terpisah sesuai
# docs/DEMO.md bagian C.
set -euo pipefail

cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
ENV_FILE=".env.development.local"
CF_BIN="${CLOUDFLARED_BIN:-$HOME/.local/bin/cloudflared}"
LOG_DEV="/tmp/tiket-demo-dev.log"
LOG_TUNNEL="/tmp/tiket-demo-tunnel.log"
REF_REAL="bhbxupwrkyuymzozgvvv"

if [ ! -f "$ENV_FILE" ]; then
  echo "GAGAL: $ENV_FILE tidak ada. File ini wajib berisi kredensial project DEMO." >&2
  exit 1
fi

if ! grep -q '^DEMO_MODE=true' "$ENV_FILE"; then
  echo "GAGAL: DEMO_MODE=true tidak ada di $ENV_FILE." >&2
  echo "Tanpa itu, halaman Superadmin ikut terbuka di link publik." >&2
  exit 1
fi

if grep -q "$REF_REAL" "$ENV_FILE"; then
  echo "GAGAL: $ENV_FILE menunjuk ke project Supabase REAL ($REF_REAL)." >&2
  echo "Demo wajib memakai project demo (wymrqolithdsreganqpr)." >&2
  exit 1
fi

if ! command -v "$CF_BIN" >/dev/null 2>&1; then
  echo "GAGAL: cloudflared tidak ditemukan di $CF_BIN." >&2
  echo "Pasang tanpa sudo:" >&2
  echo "  mkdir -p ~/.local/bin && curl -sSL -o ~/.local/bin/cloudflared \\" >&2
  echo "    https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64" >&2
  echo "  chmod +x ~/.local/bin/cloudflared" >&2
  exit 1
fi

DEV_PID=""
TUNNEL_PID=""
SUDAH_BERSIH=0

bersihkan() {
  if [ "$SUDAH_BERSIH" = "1" ]; then return; fi
  SUDAH_BERSIH=1
  echo ""
  echo "Menghentikan demo..."
  if [ -n "$TUNNEL_PID" ]; then kill "$TUNNEL_PID" 2>/dev/null || true; fi
  if [ -n "$DEV_PID" ]; then kill "$DEV_PID" 2>/dev/null || true; fi
}
trap bersihkan EXIT INT TERM

# Server lokal: pakai yang sudah jalan kalau port-nya sudah melayani.
if curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/"; then
  echo "Server sudah jalan di port $PORT, dipakai apa adanya."
else
  echo "Menjalankan next dev di port $PORT (mode DEMO)..."
  ./node_modules/.bin/next dev -p "$PORT" > "$LOG_DEV" 2>&1 &
  DEV_PID=$!
  for _ in $(seq 1 60); do
    if curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/"; then break; fi
    sleep 2
  done
  if ! curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/"; then
    echo "GAGAL: server tidak siap. Lihat $LOG_DEV" >&2
    tail -20 "$LOG_DEV" >&2
    exit 1
  fi
fi

echo "Membuka tunnel Cloudflare..."
"$CF_BIN" tunnel --url "http://localhost:$PORT" --no-autoupdate > "$LOG_TUNNEL" 2>&1 &
TUNNEL_PID=$!

URL=""
for _ in $(seq 1 30); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG_TUNNEL" | head -1 || true)
  if [ -n "$URL" ]; then break; fi
  sleep 2
done

if [ -z "$URL" ]; then
  echo "GAGAL: link publik tidak didapat. Lihat $LOG_TUNNEL" >&2
  tail -20 "$LOG_TUNNEL" >&2
  exit 1
fi

echo ""
echo "=============================================="
echo " DEMO ONLINE : $URL"
echo " Login admin : $URL/login"
echo " Superadmin  : tertutup (404) - aturan demo"
echo "=============================================="
echo "Biarkan terminal ini terbuka. Ctrl+C untuk berhenti."
echo ""

wait "$TUNNEL_PID"
