# MineSafeDrive — Panduan Deployment Production (Ubuntu LTS + PM2 + Nginx + HTTPS)

> **Target Arsitektur:** VPS Linux (**Ubuntu 22.04 / 24.04 LTS**) + **Node.js ≥ 22.5 (LTS)** + **PM2 (Single Instance)** + **Nginx Reverse Proxy** + **Let's Encrypt HTTPS (Certbot)**  
> **Artefak Pendukung (`deploy/`):**
> - [`deploy/ecosystem.config.cjs`](./deploy/ecosystem.config.cjs) — Konfigurasi PM2 single-instance (`fork`, auto-restart, memory guard)
> - [`deploy/nginx-minesafedrive.conf`](./deploy/nginx-minesafedrive.conf) — Konfigurasi Nginx (SSE anti-buffering, 32 MB chunked GeoTIFF upload, HTTP Range video, no-cache PWA/sounds)
> - [`deploy/.env.production.example`](./deploy/.env.production.example) — Template `.env` production siap pakai
> - [`deploy/backup-minesafedrive.sh`](./deploy/backup-minesafedrive.sh) — Script backup harian SQLite WAL (`.backup`) + custom sounds
> - [`deploy/deploy-update.sh`](./deploy/deploy-update.sh) — Script update rilis aman (pull, build, test, restart PM2, health check)

---

## Prasyarat Sebelum Mulai

1. **VPS / VM Ubuntu 22.04 / 24.04 LTS x64** (minimal 4 vCPU / 8 GB RAM / 150 GB NVMe untuk pilot; direkomendasikan **8 vCPU / 16 GB RAM / 500 GB NVMe** untuk 50–250 unit & multi-layer GeoTIFF).
2. **Domain / Subdomain** (contoh: `monitor.domainanda.com`) dengan DNS **A Record** sudah mengarah ke IP publik server/router.
3. Akses SSH non-root dengan `sudo`.

---

## Panduan Khusus Proxmox VE (VM vs LXC)

Jika server Ubuntu Anda berjalan di **Proxmox VE**, terapkan pengaturan berikut agar performa **FFmpeg**, **GeoTIFF Tile Engine**, dan keamanan **SQLite WAL** optimal:

| Pengaturan Proxmox | Rekomendasi | Alasan Teknis untuk MineSafeDrive |
|---|---|---|
| **Tipe Guest** | **KVM VM** *(direkomendasikan)* atau LXC Unprivileged (`nesting=1`) | KVM VM memberi isolasi kernel penuh & *fsfreeze* aman saat snapshot; LXC tetap ringan dan kompatibel penuh selama `nesting=1` aktif. |
| **CPU Type (VM)** | **`host`** *(jangan `kvm64`)* | Meneruskan instruksi AVX/AVX2/AES-NI ke VM sehingga transcoding video **FFmpeg** (`.avmsg → .mp4`) dan TLS jauh lebih cepat. |
| **Storage Controller** | **VirtIO SCSI single** + centang **Discard** & **IO thread** | Latensi rendah untuk baca/tulis **SQLite WAL** dan disk cache PNG tile GeoTIFF (`cache/map-tiles/v2/`). |
| **Disk / Mount Data** | Disarankan pisah disk/volume kedua (≥ 250–500 GB) untuk `/var/www/minesafedrive/data` & `cache` | Pertumbuhan media MDVR & GeoTIFF tidak akan membuat partisi OS root (`/`) penuh. |
| **QEMU Guest Agent** | Aktifkan di *VM Options* + install `qemu-guest-agent` di Ubuntu | Proxmox bisa melakukan *filesystem freeze* sebelum `vzdump` / Proxmox Backup Server agar file `workflow.db` (WAL) tidak korup. |
| **Jaringan / Reverse Proxy** | Port-forward `80` & `443` ke IP VM **atau** gunakan proxy terdepan (Nginx Proxy Manager / Cloudflare Tunnel) | Jika memakai reverse proxy terpisah di Proxmox (2 lapis proxy), pastikan proxy terdepan juga meneruskan `X-Forwarded-For`, `X-Forwarded-Proto`, mematikan buffering untuk `/api/stream`, dan mengizinkan body `32m` untuk `/api/custom-maps/upload`. |
| **Sinkronisasi Waktu** | Pastikan `systemd-timesyncd` / `chrony` aktif di host Proxmox & VM (`Asia/Makassar`) | Akurasi timestamp sangat penting untuk *Rolling 24 Jam*, *Fatigue Escalation 30 menit*, dan *Completed-Day Trip Cache*. |

Khusus **KVM VM Proxmox**, tambahkan paket guest agent pada Langkah 1:
```bash
sudo apt install -y qemu-guest-agent
sudo systemctl enable --now qemu-guest-agent
```

> **Tip Backup Proxmox (`vzdump` / PBS):** Jadwalkan cron `backup-minesafedrive.sh` (`sqlite3 .backup`) misal **15–30 menit sebelum** jadwal backup snapshot Proxmox agar selalu tersedia salinan database yang 100% konsisten.

---

## Langkah 1 — Siapkan Server, Firewall & Runtime Dependencies

Masuk ke VPS lalu pasang paket dasar, **Node.js 22 LTS** (wajib `>= 22.5` untuk `node:sqlite`), **FFmpeg** (untuk video `.avmsg → .mp4`), **SQLite3** (untuk backup WAL), **Nginx**, **Certbot**, dan **PM2**:

```bash
# 1. Update sistem & paket dasar
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git build-essential ffmpeg sqlite3 nginx certbot python3-certbot-nginx ufw

# 2. Set zona waktu server ke WITA (UTC+8)
sudo timedatectl set-timezone Asia/Makassar

# 3. Install Node.js 22 LTS (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Pastikan versi >= 22.5 dan ffmpeg tersedia
node -v
ffmpeg -version | head -n 1

# 4. Install PM2 global
sudo npm install -g pm2

# 5. Aktifkan Firewall UFW (hanya SSH, HTTP, HTTPS — port 4000 TIDAK dibuka ke publik!)
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw --force enable
sudo ufw status
```

---

## Langkah 2 — Clone Repository & Siapkan Direktori Kerja

```bash
sudo mkdir -p /var/www/minesafedrive /var/log/minesafedrive /var/backups/minesafedrive
sudo chown -R "$USER":"$USER" /var/www/minesafedrive /var/log/minesafedrive /var/backups/minesafedrive

git clone https://github.com/rusyantonet/mdvr-production-dashboard.git /var/www/minesafedrive
cd /var/www/minesafedrive
```

---

## Langkah 3 — WAJIB: Bersihkan Fitur `[DEV ONLY]` Auto-Cleanup Cache Media

> [!CAUTION]
> **WAJIB DILAKUKAN SEBELUM GO-LIVE PRODUCTION!**  
> Fitur `server/devMediaCacheCleanup.js` menghapus cache foto/video MDVR yang lebih tua dari 1 hari (khusus development agar disk laptop tidak penuh). Di server production, hapus permanen fitur ini agar bukti keselamatan tidak hilang otomatis:

1. Hapus file `server/devMediaCacheCleanup.js`:
   ```bash
   rm -f /var/www/minesafedrive/server/devMediaCacheCleanup.js
   ```
2. Buka `server/index.js` dan hapus 3 bagian bertanda `// [DEV ONLY]`:
   - `const { startDevMediaCacheCleanup } = require('./devMediaCacheCleanup');`
   - `const mediaCleanup = startDevMediaCacheCleanup({ ... });`
   - `mediaCleanup.stop();` di dalam handler `shutdown()`
3. Pastikan `MEDIA_CACHE_CLEANUP_ENABLED=false` (atau hapus baris `MEDIA_CACHE_CLEANUP_*`) pada `.env` production.

---

## Langkah 4 — Konfigurasi `.env` Production

Salin template production dan sesuaikan nilainya:

```bash
cd /var/www/minesafedrive
cp deploy/.env.production.example .env
nano .env
chmod 600 .env
```

Periksa variabel penting berikut di `.env`:
- `HOST=127.0.0.1` dan `PORT=4000` (wajib loopback agar semua trafik melalui Nginx HTTPS).
- `MS06_BASE_URL=https://msd.snctechnologies.com:37495`
- `MS06_STRICT_SSL=false` *(ubah ke `true` jika sertifikat SSL server upstream sudah CA publik valid)*.
- `LOGIN_TRUST_PROXY=true` *(wajib `true` agar Anti-DDoS Login Shield membaca Real-IP client dari Nginx, bukan `127.0.0.1`)*.
- `LOG_FORMAT=json` dan `LOG_DIR=/var/log/minesafedrive`.
- `CARTO_API_KEY=` *(isi jika memakai basemap Dark CARTO; biarkan kosong untuk fallback gratis Esri World Dark Gray Canvas)*.

---

## Langkah 5 — Install Dependency, Build Frontend SPA & Jalankan Automated Test

```bash
cd /var/www/minesafedrive

# Install dependency backend & frontend
npm ci --omit=dev
npm --prefix web ci

# Build production SPA ke web/dist
npm --prefix web run build

# Jalankan seluruh automated test suite (pastikan 100% PASS)
npm test
```

---

## Langkah 6 — Jalankan Aplikasi dengan PM2 (Single Instance)

> [!IMPORTANT]
> **Jangan pernah menggunakan PM2 cluster mode (`instances: 'max'`)** selama sesi masih in-memory dan database memakai SQLite lokal. Selalu gunakan `deploy/ecosystem.config.cjs` (`instances: 1`, `exec_mode: 'fork'`).

```bash
cd /var/www/minesafedrive

# Pastikan path `cwd` di deploy/ecosystem.config.cjs sesuai (/var/www/minesafedrive)
pm2 start deploy/ecosystem.config.cjs

# Aktifkan auto-start PM2 saat VPS reboot (ikuti perintah sudo yang dicetak PM2)
pm2 startup systemd
pm2 save

# Cek status & log
pm2 status
pm2 logs minesafedrive --lines 40
```

Pastikan server lokal merespons (HTTP `401` pada `/api/health` tanpa cookie menandakan server aktif & auth guard berjalan):
```bash
curl -i http://127.0.0.1:4000/api/health
```

---

## Langkah 7 — Pasang Nginx Reverse Proxy & Terbitkan Sertifikat SSL (HTTPS)

```bash
# 1. Salin template Nginx & ganti domain placeholder
sudo cp /var/www/minesafedrive/deploy/nginx-minesafedrive.conf /etc/nginx/sites-available/minesafedrive
sudo sed -i 's/monitor.domainanda.com/DOMAIN_ANDA_DI_SINI/g' /etc/nginx/sites-available/minesafedrive

# 2. Aktifkan site & nonaktifkan default site jika tidak dipakai
sudo ln -sf /etc/nginx/sites-available/minesafedrive /etc/nginx/sites-enabled/minesafedrive
sudo rm -f /etc/nginx/sites-enabled/default

# 3. Uji sintaks Nginx & reload
sudo nginx -t
sudo systemctl reload nginx

# 4. Terbitkan sertifikat SSL Let's Encrypt otomatis + redirect HTTP -> HTTPS
sudo certbot --nginx -d DOMAIN_ANDA_DI_SINI

# 5. Verifikasi auto-renewal SSL
sudo certbot renew --dry-run
```

> **Kenapa konfigurasi Nginx khusus ini penting?**
> - `location = /api/stream` mematikan `proxy_buffering` agar notifikasi alarm SSE realtime langsung muncul tanpa tertahan buffer Nginx.
> - `location ^~ /api/custom-maps/upload` membuka `client_max_body_size 32m` & mematikan request buffering agar upload chunk 8 MB GeoTIFF (hingga 2 GB total) mulus.
> - `X-Forwarded-Proto $scheme` membuat MineSafeDrive otomatis menambahkan atribut **`Secure`** pada cookie sesi `ms06_sid`.
> - `/sw.js`, `/manifest.webmanifest`, dan `/sounds/*` dipaksa `no-cache` agar pembaruan PWA dan custom audio langsung efektif.

---

## Langkah 8 — Jadwalkan Backup Harian SQLite WAL & Log Rotate

```bash
chmod +x /var/www/minesafedrive/deploy/backup-minesafedrive.sh
chmod +x /var/www/minesafedrive/deploy/deploy-update.sh

# Uji jalankan backup sekali secara manual
/var/www/minesafedrive/deploy/backup-minesafedrive.sh

# Tambahkan cron harian pukul 02:00 WITA
(crontab -l 2>/dev/null; echo "0 2 * * * /var/www/minesafedrive/deploy/backup-minesafedrive.sh >> /var/log/minesafedrive/backup.log 2>&1") | crontab -
```

> **Catatan Backup GeoTIFF (`data/custom-maps/`):** Karena file GeoTIFF berukuran ratusan MB, jadwalkan sinkronisasi inkremental terpisah via `rsync` atau `rclone` ke storage eksternal/S3 daripada di-tar ulang setiap malam.

---

## Langkah 9 — Checklist Verifikasi Pasca-Deploy (Wajib Lulus)

Buka `https://DOMAIN_ANDA_DI_SINI` di browser desktop & mobile lalu cek seluruh poin berikut:

- [ ] **HTTPS & Cookie `Secure`:** Buka DevTools → Application → Cookies → pastikan `ms06_sid` memiliki flag `HttpOnly`, `SameSite=Lax`, dan **`Secure`**.
- [ ] **Login & Real-IP Shield:** Login berhasil normal; di log PM2 (`pm2 logs minesafedrive`) tercatat IP publik asli user pada event `User login succeeded` (bukan `127.0.0.1`).
- [ ] **Realtime SSE & Popup Alarm:** Di DevTools → Network → `/api/stream` berstatus `200 (EventStream)` dan menerima heartbeat rutin tanpa putus/delay.
- [ ] **Video Playback FFmpeg:** Buka salah satu alarm ber-video di *Alarm Detail Drawer* → video `.mp4` dapat diputar & di-seek (HTTP `206`).
- [ ] **Custom GeoTIFF Upload & Tiles:** Uji upload file `.tif` (COG) → progress chunk 8 MB selesai tanpa `413` dan layer tampil di *Live Fleet Map*.
- [ ] **Reports (Safety, Trip, GeoFence):** Ketiga sub-tab memuat data, Export CSV terunduh white-label `minesafedrive-*.csv`, dan Print/PDF rapi.
- [ ] **PWA Installable:** Tombol **Install App** tampil di Chrome/Edge/Android (syarat HTTPS terpenuhi).
- [ ] **Health Diagnostics:** Saat sudah login, buka `https://DOMAIN_ANDA_DI_SINI/api/health` → cek `diagnostics.memory`, `diagnostics.mediaTranscoder`, `diagnostics.customMaps`, dan `diagnostics.loginShield`.

---

## Langkah 10 — Prosedur Update Rilis Berikutnya

Setiap kali ada rilis baru di repository Git (`main`), cukup jalankan di VPS:

```bash
bash /var/www/minesafedrive/deploy/deploy-update.sh
```

Script otomatis menarik commit terbaru, memasang dependency, mem-build `web/dist`, menjalankan `npm test`, me-restart PM2 dengan `--update-env`, dan memverifikasi respons server lokal.
