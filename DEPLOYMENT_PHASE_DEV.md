# MineSafeDrive — Laporan & Panduan Fase Deployment Server Development (Proxmox VE)

> **Fase:** Development / Staging Deployment (Tahap 1 — Live Server Validation)  
> **Tanggal Deployment:** 2026-12-14  
> **Baseline Kode:** `v2.10.1` (`ed12b4e`)  
> **Host / Endpoint:** `http://203.80.15.7:4000` (`meitrack-dashboard`, Ubuntu 26.04.1 LTS di Proxmox VE)  
> **Dokumen Terkait:** [DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md) · [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md) · [deploy/](./deploy/)

---

## 1. Ringkasan Keputusan Fase Deployment

Pada tahap ini, tim memutuskan menunda cutover ke **versi Production penuh** dan men-deploy **versi Development** terlebih dahulu pada VM Proxmox yang tersedia dengan pertimbangan teknis berikut:
1. **Spesifikasi VM Saat Ini Terbatas untuk Skala Production Penuh:** RAM fisik `1.6 GiB` (+ `2.0 GiB` swap) dan sisa disk `23 GB` (dari volume LVM `30 GB`) belum memadai untuk penyimpanan arsip media jangka panjang tanpa pembersihan maupun beban FFmpeg + GeoTIFF paralel tinggi.
2. **Keunggulan Fitur `[DEV ONLY]` pada Disk 23 GB:** Mempertahankan `server/devMediaCacheCleanup.js` (`MEDIA_CACHE_CLEANUP_ENABLED=true`, retensi `1 hari`) menjaga agar cache foto/video MDVR dibersihkan otomatis tiap jam sehingga partisi root `/` tidak pernah penuh selama masa pengujian/staging.
3. **Kelebihan Topologi Jaringan:** VM berada pada subnet publik `/27` yang **sama** dengan server upstream (`203.80.15.7/27` ↔ `203.80.15.30:37495`), menghasilkan latensi `< 1 ms` ke upstream tanpa hambatan firewall keluar.

---

## 2. Profil & Hasil Audit Server (Proxmox VE)

| Komponen | Kondisi Terverifikasi (2026-12-14) | Catatan |
|---|---|---|
| **Hypervisor / Guest** | Proxmox VE — **KVM Full Virtualization** | `systemd-detect-virt` → `kvm` |
| **Hostname & User** | `meitrack-dashboard` (user `presales`) | Direktori app: `/var/www/minesafedrive` |
| **Sistem Operasi** | Ubuntu `26.04.1 LTS` (Kernel `7.0.0-48-generic`) | Timezone diubah dari `UTC` → **`Asia/Makassar` (WITA / UTC+8)**, NTP aktif |
| **CPU** | `4 vCPU` (`QEMU Virtual CPU version 2.5+`, flag `aes`) | Saat upgrade ke production, disarankan ganti CPU Type ke `host` |
| **Memori (RAM / Swap)** | **`1.6 GiB` RAM** + `2.0 GiB` Swap | Memerlukan tuning low-RAM pada `.env` & PM2 (`--max-memory-restart 900M`) |
| **Storage** | `32 GB` disk (`sda3` LVM `30G`, sisa **`23 GB`**) | ISO installer masih terpasang di `sr0` (`2.7G`) |
| **Jaringan (`ens18`)** | IP Publik langsung **`203.80.15.7/27`** | Satu subnet dengan upstream `:37495` (`HTTP/2 404 Microsoft-IIS/10.0` < 1 detik) |
| **Runtime Terpasang** | **Node.js `v22.22.1`**, `npm`, `PM2`, `ffmpeg`, `sqlite3`, `git`, `curl` | Mendukung built-in `node:sqlite` (`DatabaseSync`) tanpa Docker |
| **Firewall (UFW)** | Aktif (`OpenSSH` + `4000/tcp`) | Port lain tertutup dari internet |
| **QEMU Guest Agent** | `inactive` | Aktifkan saat upgrade ke tahap production |

> **Keputusan Tanpa Docker:** Karena MineSafeDrive adalah proses tunggal Node.js + built-in `node:sqlite` + `ffmpeg` yang sudah terisolasi di dalam KVM VM Proxmox, deployment dijalankan langsung via **Node.js + PM2** tanpa Docker demi menghemat ~150–300 MB RAM dan ~2–4 GB disk.

---

## 3. Konfigurasi Runtime yang Diterapkan

### 3.1 Tuning `.env` Hemat RAM & Disk (`/var/www/minesafedrive/.env`)
Karena loader `.env` pada `server/config.js` (`loadDotEnv`) memprioritaskan kemunculan key **pertama**, nilai berikut diubah langsung di tempat menggunakan `sed -i`:

```env
HOST=0.0.0.0
PORT=4000
LOGIN_TRUST_PROXY=false
FFMPEG_MAX_CONCURRENT=1
QUERY_CACHE_MAX_ENTRIES=5
QUERY_CACHE_MAX_TOTAL_ALARMS=30000
CUSTOM_MAP_TILE_CACHE_MAX_MB=512
CUSTOM_MAP_TILE_CACHE_MAX_FILES=10000
MEDIA_CACHE_CLEANUP_ENABLED=true
MEDIA_CACHE_MAX_AGE_DAYS=1
```

**Penjelasan parameter kunci:**
- `LOGIN_TRUST_PROXY=false`: Akses langsung ke `:4000` tanpa Nginx di depan — mencegah pemalsuan header `X-Forwarded-For` terhadap Anti-DDoS Login Shield.
- `FFMPEG_MAX_CONCURRENT=1`: Membatasi transcoding video `.avmsg → .mp4` ke 1 proses sekaligus agar tidak memicu OOM di RAM 1.6 GB.
- `QUERY_CACHE_MAX_ENTRIES=5` & `QUERY_CACHE_MAX_TOTAL_ALARMS=30000`: Menjaga heap Node.js tetap ringan saat query laporan historis.
- `CUSTOM_MAP_TILE_CACHE_MAX_MB=512` & `CUSTOM_MAP_TILE_CACHE_MAX_FILES=10000`: Membatasi kuota disk cache tile GeoTIFF agar aman di sisa disk 23 GB.
- `MEDIA_CACHE_CLEANUP_ENABLED=true` & `MEDIA_CACHE_MAX_AGE_DAYS=1`: Menjaga cache foto/video otomatis terpangkas setiap jam (khusus fase development/staging).

### 3.2 Proses PM2 & Auto-Start (`systemd`)
- Build frontend SPA dijalankan dengan batas heap aman untuk 1.6 GB RAM:
  ```bash
  NODE_OPTIONS="--max-old-space-size=1024" npm --prefix web run build
  ```
- Aplikasi dijalankan dalam mode `fork` (1 instance tunggal) dengan batas memori restart otomatis `900M`:
  ```bash
  pm2 start server/index.js --name minesafedrive --max-memory-restart 900M
  pm2 save
  pm2 startup systemd
  ```
- **Hasil Verifikasi Startup Log (`pm2 logs minesafedrive`):**
  - Status: **`online`** (RAM awal `~19.8 MB`, `0` restart)
  - `Media Guard : FFmpeg max 1 paralel (timeout 60s), Tile Cache max 512 MB`
  - `Media Cleanup : [DEV ONLY] Auto-hapus cache > 1 hari`
  - `Login Shield : Anti-DDoS aktif (10/menit per IP, 60/menit global, lock 5x gagal)`
  - Endpoint aktif: **`http://203.80.15.7:4000`**

> **Catatan Keterbatasan Akses HTTP Polos (Fase Dev):** Seluruh fitur inti (Login, Live Operations, Map, GeoTIFF, Validasi 2 Arah, Reports Safety/Trip/GeoFence, Audio Alarm) bekerja penuh di `http://203.80.15.7:4000`. Hanya fitur browser yang mensyaratkan HTTPS (**Install App PWA** & **OS Notification bar** saat layar HP mati) yang akan aktif setelah migrasi ke Domain + Nginx HTTPS pada fase berikutnya.

---

## 4. Prosedur Operasional & Update Rilis Harian

### Perintah Pemantauan di VM
```bash
pm2 status                                     # Cek status & pemakaian RAM/CPU
pm2 logs minesafedrive --lines 50              # Pantau log realtime
pm2 monit                                      # Dashboard monitor CPU/RAM interaktif
df -h /                                        # Cek sisa disk partisi root
free -h                                        # Cek pemakaian RAM & swap
```

### Prosedur Update Kode dari GitHub (`origin/main`)
```bash
cd /var/www/minesafedrive
git pull origin main
npm install
npm --prefix web install
NODE_OPTIONS="--max-old-space-size=1024" npm --prefix web run build
pm2 restart minesafedrive --update-env
pm2 logs minesafedrive --lines 20 --nostream
```

---

## 5. Roadmap & Checklist Upgrade ke Fase Production

Ketika infrastruktur Proxmox & domain sudah siap naik ke **Production**, jalankan langkah berikut secara berurutan (detail perintah lengkap tersedia di **[DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md)** dan template di **[deploy/](./deploy/)**):

1. **Upgrade Resource VM di Proxmox VE:**
   - Naikkan **RAM** dari `1.6 GiB` → minimal **`4–8 GiB`**.
   - Perbesar **Disk LVM** atau tambah disk data khusus minimal **`150–500 GB`** + lepas ISO di `sr0`.
   - Ubah **CPU Type** dari `QEMU Virtual CPU` → **`host`**.
   - Aktifkan **QEMU Guest Agent** (`qemu-guest-agent`) untuk konsistensi snapshot SQLite WAL.
2. **Hapus Permanen Fitur `[DEV ONLY]` Auto-Cleanup Cache Media:**
   - Hapus `server/devMediaCacheCleanup.js`, hapus blok `// [DEV ONLY]` di `server/index.js`, dan hapus `MEDIA_CACHE_CLEANUP_*` dari `.env` / `.env.example` / `server/config.js`.
3. **Pasang Domain + Nginx Reverse Proxy + Let's Encrypt HTTPS:**
   - Ubah `.env` ke `HOST=127.0.0.1`, `LOGIN_TRUST_PROXY=true`, `LOG_FORMAT=json`, `FFMPEG_MAX_CONCURRENT=2`.
   - Terapkan `deploy/nginx-minesafedrive.conf` + `certbot --nginx` + tutup port `4000` di UFW (sisakan `22`, `80`, `443`).
4. **Aktifkan PM2 Ecosystem & Backup Harian SQLite WAL:**
   - Migrasi start PM2 ke `deploy/ecosystem.config.cjs` dan jadwalkan cron harian `deploy/backup-minesafedrive.sh`.
