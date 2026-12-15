# MineSafeDrive — Panduan Cek Service & Operasional Harian (Linux / PM2 / Nginx)

> **Target Server:** `meitrack-dashboard` (Ubuntu 26.04.1 LTS di Proxmox VE · `8 GiB RAM` · IP `203.80.15.7`)  
> **Endpoint Publik:** **`https://dashboard.msd.snctechnologies.com`** (Nginx Reverse Proxy + Let's Encrypt HTTPS)  
> **Process Manager:** PM2 (`minesafedrive`, mode `fork` 1 instance, `--max-memory-restart 2G`) + `systemd` (`pm2-presales`, `nginx`)  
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
- **`mem`**: normal di kisaran `40–400 MB` (PM2 dikonfigurasi auto-restart jika melewati `2G`)

Untuk melihat informasi lengkap (PID, path script, uptime, batas memori, lokasi file log):
```bash
pm2 show minesafedrive
```

---

## 2. Cek Service `systemd` (PM2 Auto-Start & Nginx HTTPS)

```bash
sudo systemctl status pm2-presales --no-pager
sudo systemctl status nginx --no-pager
```

Pastikan keduanya menampilkan:
- **`Loaded: loaded (...; enabled)`** → auto-start saat VM reboot aktif
- **`Active: active (running)`** → berjalan normal

Untuk mengecek validitas konfigurasi Nginx & masa berlaku sertifikat SSL Let's Encrypt:
```bash
sudo nginx -t
sudo certbot certificates
```

---

## 3. Cek Log Aplikasi & Log Nginx

- **50 baris log terakhir aplikasi** (output & error):
  ```bash
  pm2 logs minesafedrive --lines 50 --nostream
  ```
- **Khusus error log aplikasi** (30 baris terakhir):
  ```bash
  pm2 logs minesafedrive --err --lines 30 --nostream
  ```
- **Pantau log aplikasi secara realtime** *(tekan `Ctrl + C` untuk keluar — aplikasi tetap hidup)*:
  ```bash
  pm2 logs minesafedrive
  ```
- **Error log Nginx** (bila terjadi `502 Bad Gateway` / kendala WebSocket / SSL):
  ```bash
  sudo tail -n 30 /var/log/nginx/error.log
  ```
- **Catatan normal:** Peringatan `ExperimentalWarning: SQLite is an experimental feature` pada stderr Node.js v22 bersifat normal dan tidak memengaruhi stabilitas aplikasi.

---

## 4. Cek Port Listening & Firewall (UFW)

- Pastikan Node.js mendengarkan di loopback `127.0.0.1:4000` dan Nginx di port `80` / `443`:
  ```bash
  ss -tulpn | grep -E ':4000|:80 |:443 '
  ```
- Pastikan aturan firewall UFW hanya membuka `OpenSSH` (`22`) dan `Nginx Full` (`80`, `443`), sedangkan port `4000` tertutup dari internet:
  ```bash
  sudo ufw status
  ```

---

## 5. Tes Respons Web, HTTPS & API

- **Tes endpoint publik HTTPS** — normalnya mengembalikan **`HTTP/2 200`**:
  ```bash
  curl -I https://dashboard.msd.snctechnologies.com
  ```
- **Tes backend lokal langsung** — `/api/health` tanpa cookie mengembalikan `HTTP/1.1 401 Unauthorized` (tanda auth guard aktif):
  ```bash
  curl -i http://127.0.0.1:4000/api/health
  ```
- **Tes diagnostik penuh** (RAM, sesi aktif, SSE client, Live Stream aktif, antrean FFmpeg, cache tile, Login Shield):  
  Buka **`https://dashboard.msd.snctechnologies.com/api/health`** langsung di browser setelah login ke dashboard.

---

## 6. Cek RAM, Swap, CPU & Sisa Disk

> **Catatan Resource:** VM memiliki **`8 GiB` RAM (+ `2 GiB` Swap)** dan partisi root `/` **`30 GB` (`~23 GB` bebas)** — pantau sisa disk secara berkala hingga disk diperbesar saat cutover production penuh.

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

## 7. Kontrol Service & Update Rilis Rutin

| Kebutuhan | Perintah |
|---|---|
| **Restart aplikasi** (memuat perubahan `.env`) | `pm2 restart minesafedrive --update-env` |
| **Reload Nginx** (setelah ubah vhost) | `sudo nginx -t && sudo systemctl reload nginx` |
| **Hentikan** aplikasi sementara | `pm2 stop minesafedrive` |
| **Jalankan** aplikasi kembali | `pm2 start minesafedrive` |
| **Simpan daftar proses PM2** (untuk boot) | `pm2 save` |
| **Bersihkan file log PM2** jika mulai besar | `pm2 flush` |

### Prosedur Update Rilis Terbaru dari GitHub (`origin/main`)
Service tidak perlu dihentikan terlebih dahulu — cukup jalankan dari `/var/www/minesafedrive`:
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

## 8. Troubleshooting Cepat

| Gejala | Langkah Pengecekan | Solusi Cepat |
|---|---|---|
| Browser menampilkan `502 Bad Gateway` di `https://dashboard.msd.snctechnologies.com` | Jalankan `pm2 status` dan `ss -tulpn \| grep 4000` | Node.js BFF mati/restart: cek `pm2 logs minesafedrive --err` lalu jalankan `pm2 restart minesafedrive`. |
| Domain tidak bisa diakses / timeout | Cek `sudo systemctl status nginx`, `sudo ufw status`, & `getent hosts dashboard.msd.snctechnologies.com` | Pastikan Nginx `active`, UFW mengizinkan `Nginx Full`, dan DNS mengarah ke `203.80.15.7`. |
| Live Video WebSocket (`/api/live-stream/ws`) gagal terhubung | Cek `sudo tail -n 30 /var/log/nginx/error.log` & `pm2 logs minesafedrive` | Pastikan blok `location = /api/live-stream/ws` dengan header `Upgrade` & `Connection "upgrade"` aktif di `/etc/nginx/sites-available/minesafedrive`. |
| Kolom `↺` (restarts) PM2 terus naik | Jalankan `pm2 logs minesafedrive --err --lines 50 --nostream` & `free -h` | Periksa error uncaught atau batas `--max-memory-restart 2G`. |
| Login mengembalikan `502` / lambat | Tes koneksi upstream: `curl -Ik --max-time 5 https://msd.snctechnologies.com:37495` | Cek baris log `Auth upstream error` atau `MS06 login transient error` di `pm2 logs minesafedrive`. |
| Disk `/` mendekati penuh (`> 85%`) | Cek `du -sh /var/www/minesafedrive/cache/* /home/presales/.pm2/logs` | Jalankan `pm2 flush` untuk mengosongkan log PM2, dan pastikan `MEDIA_CACHE_CLEANUP_ENABLED=true` selama masih di disk 30 GB. |
| Video alarm `.avmsg` tidak bisa diputar | Cek `ffmpeg -version` & log error PM2 | Pastikan paket `ffmpeg` terpasang (`sudo apt install -y ffmpeg`) dan ruang disk masih mencukupi. |
| Foto/video alarm tidak masuk setelah ganti password MS06 | Cek akun FTP server MS06 (`ftpadmin` / akun terikat FTP port `9876`) | Jangan mengganti password akun yang dipakai FTP MDVR tanpa sinkronisasi OTA ke seluruh MDVR. Pisahkan akun FTP teknis (`ftpadmin`, otomatis disembunyikan dari grup pemilik via `MS06_IGNORED_OWNER_ACCOUNTS=ftpadmin`) dengan akun login operasional MineSafeDrive. |
