#!/usr/bin/env bash
# ==============================================================================
# MineSafeDrive — Production Release Update Script (Ubuntu + PM2)
# Jalankan di VPS sebagai user deploy (non-root):
#   bash /var/www/minesafedrive/deploy/deploy-update.sh
# ==============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/minesafedrive}"
PM2_APP_NAME="${PM2_APP_NAME:-minesafedrive}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:4000/api/health}"

cd "${APP_DIR}"

echo "==> [1/6] Memeriksa versi Node.js (>= 22.5)..."
node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<5)){console.error('Node >= 22.5 wajib (ditemukan '+process.versions.node+')');process.exit(1);} console.log('Node OK:', process.versions.node);"

echo "==> [2/6] Menarik pembaruan kode dari origin/main..."
git pull --ff-only origin main

echo "==> [3/6] Memasang dependency backend & frontend..."
npm ci --omit=dev
npm --prefix web ci

echo "==> [4/6] Build frontend production SPA (tsc + vite)..."
npm --prefix web run build

echo "==> [5/6] Menjalankan automated test suite (npm test)..."
npm test

echo "==> [6/6] Me-restart proses PM2 (${PM2_APP_NAME})..."
if pm2 describe "${PM2_APP_NAME}" >/dev/null 2>&1; then
  pm2 restart "${PM2_APP_NAME}" --update-env
else
  pm2 start deploy/ecosystem.config.cjs
fi
pm2 save

echo "==> Verifikasi endpoint health lokal (${HEALTH_URL})..."
sleep 2
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${HEALTH_URL}" || true)"
# Catatan: /api/health membutuhkan sesi login sehingga mengembalikan 401 saat belum login (tanda server hidup!)
if [[ "${HTTP_CODE}" == "401" || "${HTTP_CODE}" == "200" ]]; then
  echo "[OK] Server MineSafeDrive merespons normal (HTTP ${HTTP_CODE})."
else
  echo "[WARN] Respons tidak terduga (HTTP ${HTTP_CODE}). Cek: pm2 logs ${PM2_APP_NAME} --lines 50"
  exit 1
fi
