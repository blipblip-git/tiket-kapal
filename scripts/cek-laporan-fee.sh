#!/usr/bin/env bash
# Cek angka laporan fee agen langsung dari database (read-only, tidak menulis).
#
# Angka yang dicetak adalah ACUAN untuk dibandingkan dengan layar
# /laporan-fee-harian (tanggal sama) atau /laporan-fee-bulanan. Kalau beda
# besar, jangan dicari di tampilan dulu -- cek dulu apakah laporan memakai
# filter yang sama (lihat catatan `!inner` di lib/laporanFee.ts).
#
# Pakai:
#   bash scripts/cek-laporan-fee.sh                        # REAL, hari ini
#   bash scripts/cek-laporan-fee.sh 2026-12-01 2026-11-24  # beberapa tanggal
#   bash scripts/cek-laporan-fee.sh --demo                 # database DEMO
#   bash scripts/cek-laporan-fee.sh --demo 2026-12-01
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=".env.production.local"
TANGGAL=()
while [ $# -gt 0 ]; do
  case "$1" in
    --demo) ENV_FILE=".env.development.local"; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) TANGGAL+=("$1"); shift ;;
  esac
done
[ ${#TANGGAL[@]} -eq 0 ] && TANGGAL=("$(date +%F)")

set -a
# shellcheck disable=SC1090
. "./$ENV_FILE"
set +a
: "${NEXT_PUBLIC_SUPABASE_URL:?NEXT_PUBLIC_SUPABASE_URL tidak ada di $ENV_FILE}"
: "${SUPABASE_SERVICE_ROLE_KEY:?SUPABASE_SERVICE_ROLE_KEY tidak ada di $ENV_FILE}"

KOLOM='id,is_balita,fee_agen,petugas_jual,jadwal!inner(tanggal,harga),pembayaran:pembayaran(metode)'
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
echo "Database: $NEXT_PUBLIC_SUPABASE_URL ($ENV_FILE)"

for TGL in "${TANGGAL[@]}"; do
  KODE="$(curl -s -m 30 -o "$TMP" -w '%{http_code}' \
    "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/pesanan?select=$KOLOM&status=eq.paid&kanal=eq.agen&jadwal.tanggal=eq.$TGL&limit=5000" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
    -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY")"
  if [ "$KODE" != "200" ]; then
    echo "$TGL: HTTP $KODE -- $(head -c 200 "$TMP")"
    continue
  fi
  TGL="$TGL" python3 - "$TMP" <<'PY'
import collections, json, os, sys

tgl = os.environ['TGL']
data = json.load(open(sys.argv[1]))
CASH = {'cash_loket', 'cash', 'tunai', 'lunas'}
QRIS = {'simulasi_online', 'online', 'transfer', 'qris'}
kelompok = collections.defaultdict(lambda: [0, 0, 0])  # tiket, penjualan, fee
agen = collections.Counter()
fee_per_tiket = set()
balita = 0

for r in data:
    if r.get('is_balita'):
        balita += 1
        continue
    p = r.get('pembayaran')
    if isinstance(p, list):
        metode = (p[0].get('metode') if p else '') or ''
    else:
        metode = (p or {}).get('metode') or ''
    metode = str(metode).strip().lower()
    k = 'CASH' if metode in CASH else 'QRIS' if metode in QRIS else 'LAIN'
    harga = int((r.get('jadwal') or {}).get('harga') or 0)
    fee = int(r.get('fee_agen') or 0)
    kelompok[k][0] += 1
    kelompok[k][1] += harga
    kelompok[k][2] += fee
    agen[r.get('petugas_jual')] += 1
    if fee:
        fee_per_tiket.add(fee)

tiket = sum(v[0] for v in kelompok.values())
jual = sum(v[1] for v in kelompok.values())
fee = sum(v[2] for v in kelompok.values())
print(f"{tgl}  tiket={tiket}  balita={balita}  penjualan={jual:,d}  fee={fee:,d}  bersih={jual - fee:,d}")
print(f"   agen penjual={len(agen)}  fee/tiket={sorted(fee_per_tiket) or '-'}")
for k in ('CASH', 'QRIS', 'LAIN'):
    t, p, f = kelompok[k]
    print(f"   {k:4s} tiket={t:3d}  penjualan={p:12,d}  fee={f:10,d}")
if kelompok['LAIN'][0]:
    print("   * LAIN = pesanan tanpa baris pembayaran / metode tak dikenal (tidak dipaksa CASH)")
PY
done
