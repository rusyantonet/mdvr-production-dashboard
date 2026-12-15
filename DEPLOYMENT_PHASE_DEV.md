# MineSafeDrive — Laporan & Panduan Fase Deployment Server Staging/Dev (Proxmox VE)

> **Fase:** Staging / Pre-Production Deployment (Live HTTPS Validation)  
> **Tanggal Deployment Awal:** 2026-12-14 · **Pembaruan Terakhir:** 2026-12-15  
> **Baseline Kode:** `v2.11.1` (`ea8f40b`)  
> **Host / Endpoint Aktif:** **`https://dashboard.msd.snctechnologies.com`** (`meitrack-dashboard` / `203.80.15.7`, Ubuntu 26.04.1 LTS di Proxmox VE)  
> **Dokumen Terkait:** [SERVER_OPERATIONS_LINUX.md](./SERVER_OPERATIONS_LINUX.md) · [DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md) · [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md) · [deploy/](./deploy/)

---

## 1. Ringkasan Status & Evolusi Infrastruktur

Server `meitrack-dashboard` di Proxmox VE telah berevolusi melalui 2 tahap:
1. **Tahap 1 (2026-12-14 — Validasi Awal HTTP):** VM berjalan dengan `1.6 GiB` RAM + `23 GB` sisa disk, diakses langsung di `http://203.80.15.7:4000` dengan tuning hemat-RAM (`PM2 --max-memory-restart 900M`).
2. **Tahap 2 (2026-12-15 — Upgrade 8 GB RAM + Domain HTTPS Penuh):**
   - **Upgrade Memori:** RAM VM dinaikkan dari `1.6 GiB` → **`8 GiB` RAM** (+ `2.0 GiB` swap), membuka kapasitas penuh untuk cache laporan 31 hari (`100.000` alarm), FFmpeg paralel (`2`), dan **Live Video Wall hingga 16 Grid (`4×4`)**.
   - **Domain & SSL HTTPS:** Aplikasi resmi terhubung ke **`https://dashboard.msd.snctechnologies.com`** melalui **Nginx Reverse Proxy** + **Let's Encrypt SSL (Certbot auto-renew)**, dengan port `4000` dibatasi ke `127.0.0.1` (*loopback only*) dan ditutup dari publik di UFW.
   - **Aktivasi Penuh Fitur SecureContext (HTTPS):** **WebCodecs Zero-Transcode Live Video & Audio AAC-LC** (0% CPU FFmpeg server), **PWA Install App**, dan **OS Browser Notification** kini berjalan penuh di semua browser modern.
   - **Retensi `[DEV ONLY]` Sementara:** Karena partisi root `/` saat ini masih `30 GB` (`~23 GB` bebas), fitur `server/devMediaCacheCleanup.js` (`MEDIA_CACHE_CLEANUP_ENABLED=true`, retensi `1 hari`) masih dipertahankan sampai kapasitas disk diperbesar pada cutover Production penuh.

---

## 2. Profil & Hasil Audit Server (Proxmox VE — 2026-12-15)

| Komponen | Kondisi Terverifikasi | Catatan |
|---|---|---|
| **Hypervisor / Guest** | Proxmox VE — **KVM Full Virtualization** | `systemd-detect-virt` → `kvm` |
| **Hostname & User** | `meitrack-dashboard` (user `presales`) | Direktori app: `/var/www/minesafedrive` |
| **Sistem Operasi** | Ubuntu `26.04.1 LTS` (Kernel `7.0.0-48-generic`) | Timezone: **`Asia/Makassar` (WITA / UTC+8)**, NTP aktif |
| **CPU** | `4 vCPU` (`QEMU Virtual CPU version 2.5+`, flag `aes`) | Saat cutover production penuh, disarankan ganti CPU Type ke `host` |
| **Memori (RAM / Swap)** | **`8 GiB` RAM** + `2.0 GiB` Swap *(upgraded 2026-12-15)* | Batas auto-restart PM2: **`2G`** |
| **Storage** | `32 GB` disk (`sda3` LVM `30G`, sisa **`~23 GB`**) | Perbesar ke `150–500 GB` sebelum cutover production penuh |
| **Jaringan & Domain** | IP **`203.80.15.7/27`** · Domain **`https://dashboard.msd.snctechnologies.com`** | Satu subnet `/27` dengan upstream `:37495` (`< 1 ms` latensi) |
| **Reverse Proxy & SSL** | **Nginx + Certbot Let's Encrypt** (`443` HTTPS + redirect `80 → 443`) | Menggunakan template [`deploy/nginx-minesafedrive.conf`](./deploy/nginx-minesafedrive.conf) (SSE + WebSocket `/api/live-stream/ws` + chunked upload 32 MB) |
| **Runtime Terpasang** | **Node.js `v22.22.1`**, `npm`, `PM2`, `ffmpeg`, `sqlite3`, `nginx`, `certbot`, `git`, `curl` | Tanpa Docker (overhead minimal di dalam KVM VM) |
| **Firewall (UFW)** | Aktif: **`OpenSSH` (`22`)** & **`Nginx Full` (`80`, `443`)** | Port `4000/tcp` ditutup dari publik; Node.js hanya bind `127.0.0.1:4000` |
| **QEMU Guest Agent** | `inactive` | Aktifkan sebelum cutover production untuk konsistensi snapshot SQLite |

---

## 3. Konfigurasi Runtime yang Diterapkan

### 3.1 Profil `.env` (8 GB RAM + Nginx HTTPS + 16-Grid Streaming)
Lokasi: `/var/www/minesafedrive/.env`

```env
HOST=127.0.0.1
PORT=4000
LOGIN_TRUST_PROXY=true
FFMPEG_MAX_CONCURRENT=2
QUERY_CACHE_MAX_ENTRIES=10
QUERY_CACHE_MAX_TOTAL_ALARMS=100000
LIVE_STREAM_MAX_CONCURRENT=32
LIVE_STREAM_MAX_PER_ACCOUNT=16
LIVE_STREAM_MAX_COMPAT_FFMPEG=4
CUSTOM_MAP_TILE_CACHE_MAX_MB=512
CUSTOM_MAP_TILE_CACHE_MAX_FILES=10000
MEDIA_CACHE_CLEANUP_ENABLED=true
MEDIA_CACHE_MAX_AGE_DAYS=1
```

**Penjelasan parameter kunci:**
- `HOST=127.0.0.1` & `LOGIN_TRUST_PROXY=true`: BFF hanya mendengarkan koneksi lokal dari Nginx dan membaca IP asli pengguna dari `X-Real-IP` / `X-Forwarded-For` untuk Anti-DDoS Login Shield.
- `FFMPEG_MAX_CONCURRENT=2`, `QUERY_CACHE_MAX_ENTRIES=10`, `QUERY_CACHE_MAX_TOTAL_ALARMS=100000`: Memanfaatkan kapasitas 8 GB RAM secara optimal untuk laporan 31 hari & transcoding video alarm.
- `LIVE_STREAM_MAX_CONCURRENT=32`, `LIVE_STREAM_MAX_PER_ACCOUNT=16`, `LIVE_STREAM_MAX_COMPAT_FFMPEG=4`: Mendukung **Multi-Device Streaming hingga 16 Grid (`4×4`)** per akun (zero-transcode WebCodecs lewat HTTPS).
- `CUSTOM_MAP_TILE_CACHE_MAX_MB=512` & `MEDIA_CACHE_CLEANUP_ENABLED=true`: Pengaman sementara selama disk root masih `30 GB`.

### 3.2 Proses PM2 & Auto-Start (`systemd`)
- Aplikasi dijalankan dalam mode `fork` (1 instance tunggal) dengan batas memori restart otomatis **`2G`**:
  ```bash
  cd /var/www/minesafedrive
  pm2 start server/index.js --name minesafedrive --max-memory-restart 2G
  pm2 save
  ```
- Auto-start saat reboot dikelola oleh `systemd` unit `pm2-presales` (`enabled`).

### 3.3 Reverse Proxy Nginx & SSL Let's Encrypt
- Konfigurasi aktif di `/etc/nginx/sites-available/minesafedrive` (symlink di `/etc/nginx/sites-enabled/minesafedrive`), disalin dari [`deploy/nginx-minesafedrive.conf`](./deploy/nginx-minesafedrive.conf) dengan domain `dashboard.msd.snctechnologies.com`.
- Fitur proxy yang aktif:
  - `location = /api/stream`: `proxy_buffering off` + `proxy_read_timeout 3600s` (SSE realtime tanpa delay).
  - `location = /api/live-stream/ws`: `Upgrade` + `Connection "upgrade"` + `proxy_read_timeout 600s` (WSS WebCodecs Live Video & Audio).
  - `location ^~ /api/custom-maps/upload`: `client_max_body_size 32m` + `proxy_request_buffering off` (upload GeoTIFF chunked 8 MB).
  - `sw.js`, `manifest.webmanifest`, `/sounds/`: `Cache-Control: no-cache, no-store, must-revalidate`.

---

## 4. Prosedur Operasional & Update Rilis Harian

Lihat panduan pengecekan harian lengkap di **[SERVER_OPERATIONS_LINUX.md](./SERVER_OPERATIONS_LINUX.md)**.

### Prosedur Update Kode dari GitHub (`origin/main`)
```bash
cd /var/www/minesafedrive
git pull origin main
npm install
npm --prefix web install
npm --prefix web run build
pm2 restart minesafedrive --update-env
pm2 logs minesafedrive --lines 25 --nostream
```

---

## 5. Checklist Sisa Menuju Cutover Production Penuh

Status kesiapan dibandingkan cetak biru **[DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md)**:

- [x] **Upgrade RAM VM ke 8 GiB** & naikkan PM2 `--max-memory-restart 2G`.
- [x] **Domain & SSL HTTPS Penuh** (`https://dashboard.msd.snctechnologies.com`, Nginx + Let's Encrypt auto-renew).
- [x] **Hardening Akses BFF:** `HOST=127.0.0.1`, `LOGIN_TRUST_PROXY=true`, port `4000` ditutup di UFW.
- [ ] **Perbesar Disk LVM / Tambah Disk Data (`150–500 GB`):** Naikkan `CUSTOM_MAP_TILE_CACHE_MAX_MB=2048`, `CUSTOM_MAP_TILE_CACHE_MAX_FILES=50000`, dan lepas ISO installer di `sr0`.
- [ ] **Hapus Permanen Fitur `[DEV ONLY]` Auto-Cleanup Cache Media (WAJIB):**
  1. Hapus `server/devMediaCacheCleanup.js`.
  2. Hapus import, inisialisasi, dan `mediaCleanup.stop()` (bertanda `// [DEV ONLY]`) di `server/index.js`.
  3. Hapus variabel `MEDIA_CACHE_CLEANUP_*` dari `.env`, `.env.example`, dan `server/config.js`.
- [ ] **Optimasi Proxmox VM:** Ganti CPU Type dari `QEMU Virtual CPU` → `host`, serta aktifkan `qemu-guest-agent`.
- [ ] **Observabilitas & Backup Production:** Migrasi PM2 ke `deploy/ecosystem.config.cjs`, set `LOG_FORMAT=json` + `LOG_DIR=/var/log/minesafedrive`, dan jadwalkan cron harian `deploy/backup-minesafedrive.sh` (backup SQLite WAL).
