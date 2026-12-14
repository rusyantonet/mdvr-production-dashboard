#!/usr/bin/env bash
# ==============================================================================
# MineSafeDrive — Daily SQLite WAL Backup & Custom Assets Snapshot
# Jadwalkan via cron (mis. setiap hari pukul 02:00 WITA):
#   0 2 * * * /var/www/minesafedrive/deploy/backup-minesafedrive.sh >> /var/log/minesafedrive/backup.log 2>&1
# ==============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/minesafedrive}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/minesafedrive}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
DB_FILE="${APP_DIR}/data/workflow.db"
SOUNDS_DIR="${APP_DIR}/web/public/sounds"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "${BACKUP_ROOT}/db" "${BACKUP_ROOT}/sounds"

echo "[$(date -Iseconds)] Starting MineSafeDrive backup..."

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "[ERROR] sqlite3 CLI belum terpasang. Jalankan: sudo apt install -y sqlite3" >&2
  exit 1
fi

if [[ ! -f "${DB_FILE}" ]]; then
  echo "[WARN] Database ${DB_FILE} tidak ditemukan, melewati backup DB."
else
  TMP_DB="${BACKUP_ROOT}/db/workflow-${STAMP}.db"
  # Gunakan perintah `.backup` bawaan sqlite3 agar konsisten saat mode WAL aktif
  sqlite3 "${DB_FILE}" ".timeout 10000" ".backup '${TMP_DB}'"
  gzip -9 "${TMP_DB}"
  chmod 600 "${TMP_DB}.gz"
  echo "[OK] SQLite WAL backup tersimpan: ${TMP_DB}.gz"
fi

# Backup opsional file suara notifikasi custom jika direktori tersedia
if [[ -d "${SOUNDS_DIR}" ]]; then
  SOUNDS_TAR="${BACKUP_ROOT}/sounds/sounds-${STAMP}.tar.gz"
  tar -czf "${SOUNDS_TAR}" -C "${APP_DIR}/web/public" sounds
  chmod 600 "${SOUNDS_TAR}"
  echo "[OK] Custom sounds archive tersimpan: ${SOUNDS_TAR}"
fi

# Hapus arsip backup lama sesuai retensi (default 30 hari)
find "${BACKUP_ROOT}/db" -type f -name "workflow-*.db.gz" -mtime +"${RETENTION_DAYS}" -delete
find "${BACKUP_ROOT}/sounds" -type f -name "sounds-*.tar.gz" -mtime +"${RETENTION_DAYS}" -delete

echo "[$(date -Iseconds)] Backup selesai (retensi ${RETENTION_DAYS} hari)."
