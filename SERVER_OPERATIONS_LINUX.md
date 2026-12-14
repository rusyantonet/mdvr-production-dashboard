# MineSafeDrive — Panduan Cek Service & Operasional Harian (Linux / PM2)

> **Target Server:** `meitrack-dashboard` (Ubuntu 26.04.1 LTS di Proxmox VE — `203.80.15.7:4000`)  
> **Process Manager:** PM2 (`minesafedrive`, mode `fork` 1 instance) + `systemd` (`pm2-presales`)  
> **Direktori Aplikasi:** `/var/www/minesafedrive`  
> **Dokumen Terkait:** [DEPLOYMENT_PHASE_DEV.md](./DEPLOYMENT_PHASE_DEV.md) · [DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md) · [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md)

---

## 1. Cek Status Proses Aplikasi di PM2

```bash
pm2 status
```

Parameter yang wajib dipantau:
- **`status`**: harus **`online`**
- **`↺` (restarts)**: idealnya `0` atau rendah (jika terus bertambah, segera periksa error log di Bagian 3)
- **`mem`**: normal di kisaran `30–300 MB` (PM2 dikonfigurasi auto-restart jika melewati `900 MB`)

Untuk melihat informasi lengkap (PID, path script, uptime, batas memori, lokasi file log):
```bash
pm2 show minesafedrive
```

---

## 2. Cek Service Auto-Start `systemd` (Saat VM Reboot)

```bash
sudo systemctl status pm2-presales
```

Pastikan tampil:
- **`Loaded: loaded (...; enabled)`** → auto-start saat VM menyala kembali sudah aktif
- **`Active: active (running)`** → daemon PM2 sedang berjalan normal

*(Tekan `q` untuk keluar dari tampilan status `systemctl`.)*

---

## 3. Cek Log Aplikasi & Log Error

- **50 baris log terakhir** (output & error, langsung kembali ke prompt):
  ```bash
  pm2 logs minesafedrive --lines 50 --nostream
  ```
- **Khusus error log** (30 baris terakhir):
  ```bash
  pm2 logs minesafedrive --err --lines 30 --nostream
  ```
- **Pantau log secara realtime** *(tekan `Ctrl + C` untuk keluar — aplikasi tetap berjalan di background)*:
  ```bash
  pm2 logs minesafedrive
  ```
- **Catatan normal:** Peringatan `ExperimentalWarning: SQLite is an experimental feature` pada stderr Node.js v22 bersifat normal dan tidak memengaruhi stabilitas aplikasi.

---

## 4. Cek Port Listening & Firewall (UFW)

- Pastikan aplikasi sedang mendengarkan pada port `4000`:
  ```bash
  ss -tulpn | grep 4000
  ```
- Pastikan aturan firewall mengizinkan akses SSH (`22`) dan aplikasi (`4000/tcp`):
  ```bash
  sudo ufw status
  ```

---

## 5. Tes Respons Web & API Lokal dari Dalam VM

- **Tes halaman utama dashboard (SPA)** — normalnya mengembalikan **`HTTP/1.1 200 OK`**:
  ```bash
  curl -I http://127.0.0.1:4000
  ```
- **Tes endpoint API BFF** — normalnya mengembalikan **`HTTP/1.1 401 Unauthorized`** (karena auth guard aktif dan request tanpa cookie sesi):
  ```bash
  curl -i http://127.0.0.1:4000/api/health
  ```
- **Tes diagnostik penuh (RAM, sesi aktif, SSE client, antrean FFmpeg, cache tile, Login Shield):**
  Buka **`http://203.80.15.7:4000/api/health`** langsung di browser setelah login ke dashboard.

---

## 6. Cek RAM, Swap, CPU & Sisa Disk

> **Penting:** VM dev saat ini memiliki **1.6 GiB RAM (+ 2 GiB Swap)** dan **~23 GB disk kosong**, sehingga pemantauan resource berkala sangat dianjurkan.

- **Pemakaian RAM & Swap:**
  ```bash
  free -h
  ```
- **Sisa ruang disk utama (`/`):**
  ```bash
  df -h /
  ```
- **Ukuran direktori database, GeoTIFF, dan cache media:**
  ```bash
  du -sh /var/www/minesafedrive/data /var/www/minesafedrive/cache
  ```
- **Monitor interaktif CPU & RAM PM2** *(tekan `Ctrl + C` untuk keluar)*:
  ```bash
  pm2 monit
  ```

---

## 7. Kontrol Service & Maintenance Rutin

| Kebutuhan | Perintah |
|---|---|
| **Restart** (juga memuat perubahan `.env`) | `pm2 restart minesafedrive --update-env` |
| **Hentikan** sementara | `pm2 stop minesafedrive` |
| **Jalankan** kembali | `pm2 start minesafedrive` |
| **Simpan daftar proses PM2** (untuk boot) | `pm2 save` |
| **Bersihkan file log PM2** jika mulai besar | `pm2 flush` |

### Prosedur Update Rilis Terbaru dari GitHub (`origin/main`)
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

## 8. Troubleshooting Cepat

| Gejala | Langkah Pengecekan | Solusi Cepat |
|---|---|---|
| Browser gagal membuka `http://203.80.15.7:4000` | Jalankan `pm2 status`, `ss -tulpn \| grep 4000`, dan `sudo ufw status` | Jika `stopped/errored`, cek `pm2 logs --err` lalu `pm2 restart minesafedrive`. Jika lokal OK tapi dari luar timeout, cek firewall UFW/router untuk port `4000`. |
| Kolom `↺` (restarts) PM2 terus naik | Jalankan `pm2 logs minesafedrive --err --lines 50 --nostream` & `free -h` | Jika terkena limit memori, pastikan di `.env` terpasang `FFMPEG_MAX_CONCURRENT=1` dan `QUERY_CACHE_MAX_TOTAL_ALARMS=30000`, lalu restart dengan `--update-env`. |
| Login mengembalikan `502` / lambat | Tes koneksi upstream: `curl -Ik --max-time 5 https://msd.snctechnologies.com:37495` | Cek baris log `Auth upstream error` atau `MS06 login transient error` di `pm2 logs minesafedrive`. |
| Disk `/` mendekati penuh (`> 85%`) | Cek `du -sh /var/www/minesafedrive/cache/* /home/presales/.pm2/logs` | Jalankan `pm2 flush` untuk mengosongkan log PM2, dan pastikan `MEDIA_CACHE_CLEANUP_ENABLED=true` pada fase dev. |
| Video alarm `.avmsg` tidak bisa diputar | Cek `ffmpeg -version` & log error PM2 | Pastikan paket `ffmpeg` terpasang (`sudo apt install -y ffmpeg`) dan ruang disk masih mencukupi. |
