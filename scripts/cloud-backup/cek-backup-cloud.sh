#!/usr/bin/env bash
# Cek (dan kalau perlu unduh) backup cloud dari repo privat tiket-kapal-backup.
#
#   bash scripts/cloud-backup/cek-backup-cloud.sh           # ringkasan status
#   bash scripts/cloud-backup/cek-backup-cloud.sh --unduh   # + unduh artifact terbaru
#
# Dipakai untuk pemeriksaan bulanan (tanggal 1): pastikan run terakhir hijau dan
# ukuran backup masih wajar. Tidak butuh `gh` CLI — cukup curl + python3.
#
# Variabel opsional:
#   BACKUP_REPO       default blipblip-git/tiket-kapal-backup
#   GITHUB_TOKEN      kalau kosong, dibaca dari ~/.config/git/credentials
#   GIT_CREDENTIALS   lokasi file kredensial git (default ~/.config/git/credentials)
set -euo pipefail

REPO="${BACKUP_REPO:-blipblip-git/tiket-kapal-backup}"
KREDENSIAL="${GIT_CREDENTIALS:-$HOME/.config/git/credentials}"
UNDUH=0
[[ "${1:-}" == "--unduh" ]] && UNDUH=1

TOKEN="${GITHUB_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(sed -n 's#https://[^:]*:\([^@]*\)@github.com#\1#p' "$KREDENSIAL" 2>/dev/null | head -1 || true)"
fi
if [[ -z "$TOKEN" ]]; then
  echo "GAGAL: token GitHub tidak ditemukan di $KREDENSIAL" >&2
  echo "       set GITHUB_TOKEN=... lalu ulangi." >&2
  exit 2
fi

api() {
  curl -sS -H "Authorization: token $TOKEN" \
    -H 'Accept: application/vnd.github+json' \
    -H 'User-Agent: tiket-kapal-cek-backup' \
    "https://api.github.com/repos/$REPO/$1"
}

echo "Repo backup : $REPO"
echo

echo "Run terakhir:"
api 'actions/runs?per_page=5' | python3 -c '
import json, sys, datetime
d = json.load(sys.stdin)
runs = d.get("workflow_runs", [])
if not runs:
    print("  (belum ada run sama sekali — buka tab Actions lalu Run workflow)")
    raise SystemExit
now = datetime.datetime.now(datetime.timezone.utc)
for r in runs:
    t = datetime.datetime.strptime(r["created_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
    umur = (now - t).total_seconds() / 3600
    saat = r["created_at"].replace("T", " ").replace("Z", "")
    status = r["status"] + "/" + str(r["conclusion"])
    jenis = r["event"]
    print(f"  {saat} UTC  {jenis:<17} {status:<18} ({umur:.1f} jam lalu)")
'
echo

echo "Artifact tersimpan:"
api 'actions/artifacts?per_page=10' | python3 -c '
import json, sys
d = json.load(sys.stdin)
arts = d.get("artifacts", [])
if not arts:
    print("  (kosong — artifact kedaluwarsa 30 hari; kalau baru saja lewat, jalankan Run workflow)")
    raise SystemExit
total = 0
for a in arts:
    ukuran = a["size_in_bytes"]
    total += ukuran
    nama = a["name"]
    kedaluwarsa = a["expires_at"][:10]
    print(f"  {nama:<12} {ukuran/1024:8.1f} KB  kedaluwarsa {kedaluwarsa}")
print(f"  total {len(arts)} artifact = {total/1024/1024:.2f} MB (kuota Free 500 MB)")
'
echo

# Peringatan: run terakhir terlalu tua atau gagal.
api 'actions/runs?per_page=1' | python3 -c '
import json, sys, datetime
d = json.load(sys.stdin)
runs = d.get("workflow_runs", [])
if not runs:
    raise SystemExit
r = runs[0]
t = datetime.datetime.strptime(r["created_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
umur = (datetime.datetime.now(datetime.timezone.utc) - t).total_seconds() / 3600
conclusion = str(r["conclusion"])
if conclusion != "success":
    print("!! run terakhir TIDAK hijau (" + conclusion + ") — buka tab Actions.")
elif umur > 30:
    print(f"!! run sukses terakhir {umur:.0f} jam lalu — cron mungkin mati (repo 60 hari tanpa commit?).")
    print("   Buka tab Actions; kalau ada tombol \"Enable workflow\", klik itu.")
else:
    print("OK: backup cloud jalan normal.")
'

if [[ "$UNDUH" == "1" ]]; then
  echo
  echo "Mengunduh artifact terbaru …"
  ID="$(api 'actions/artifacts?per_page=1' | python3 -c 'import json,sys; a=json.load(sys.stdin).get("artifacts",[]); print(a[0]["id"] if a else "")')"
  if [[ -z "$ID" ]]; then
    echo "GAGAL: tidak ada artifact untuk diunduh." >&2
    exit 1
  fi
  TUJUAN="${BACKUP_ZIP:-$HOME/backup-cloud.zip}"
  curl -sSL -H "Authorization: token $TOKEN" -o "$TUJUAN" \
    "https://api.github.com/repos/$REPO/actions/artifacts/$ID/zip"
  echo "Tersimpan: $TUJUAN ($(du -h "$TUJUAN" | cut -f1))"
  echo "Buka:  unzip -q $TUJUAN -d ~/restore && ls ~/restore/db-*"
  echo "Salin ke Google Drive/flashdisk tanggal 1 tiap bulan (arsip jangka panjang)."
fi
