---
description: Guardrail proyek MineSafeDrive (MDVR Production Fleet Dashboard & Safety Reporting) — auto-update dokumentasi developer, aturan bisnis MS06, komitmen deployment, serta standar UI/UX & reliabilitas mobile.
---

# MineSafeDrive — Project Rules & Guardrails

## 1. Dokumentasi Wajib Selalu Terupdate
- **Setiap kali ada perubahan kode, fitur, bugfix, dependency, API, atau variabel `.env`**, WAJIB langsung memperbarui `DEVELOPER_DOCUMENTATION.md` pada iterasi yang sama (serta `.env.example` bila ada variabel lingkungan baru).

## 2. Pengingat Wajib Tahap Deployment (`[DEV ONLY]`)
- Setiap kali user membahas atau bersiap melakukan **deployment production**, WAJIB mengingatkan user untuk menghapus fitur **`[DEV ONLY]` Auto-Cleanup Cache Media**:
  1. Hapus `server/devMediaCacheCleanup.js`.
  2. Hapus import, inisialisasi, dan `mediaCleanup.stop()` (bertanda `// [DEV ONLY]`) di `server/index.js`.
  3. Hapus variabel `MEDIA_CACHE_CLEANUP_*` dari `.env` dan `.env.example`.

## 3. Invarian Domain Bisnis & Terminologi MS06
- **Scope Alarm Ketat:** Hanya izinkan kategori `DMS`, `ADAS`, `BSD` (kode `669–672`, wajib dievaluasi **sebelum** rentang DMS `655–673` di `getAlarmCategory`), dan `OVERSPEED` (kode `19`). Jangan biarkan device event non-safety masuk ke platform.
- **High-Risk Fatigue Escalation:** Hanya hitung event kode `657` & `673`, kecualikan `false_alarm`, eskalasi aktif bila terjadi `>= 2` kejadian dalam `30` menit.
- **Terminologi Analitik:** Pada bagian Analitik Jam Rawan & Shift Siang/Malam, gunakan istilah **DMS** saja — jangan mencampur istilah "Fatigue/Kantuk" bersamaan dengan "DMS".
- **Pemetaan Jaringan Resmi MS06:** Selalu gunakan definisi resmi `0 = No network`, `1 = Mobile network` (prioritaskan string detail MS06 seperti `Mobile network(FDD LTE)`), `2 = WIFI`, `3 = Ethernet`, dengan label UI/CSV **`Jaringan / Signal`**.
- **Konsistensi KPI ↔ Feed ↔ Reports:** Angka kartu KPI (`Kritis Open`, `Overspeed`, `Belum Validasi`, dll.) wajib 100% cocok dengan daftar yang tampil saat diklik (reset sub-filter bentrok saat klik KPI, pertahankan `limit: 5000` di `/api/alarms`, dan pastikan seluruh filter `ReportsView` ikut diteruskan ke `/api/reports/summary`).
- **Format Query Upstream MS06:** Koma `,` pada parameter `/openapi/api/Download?f=<imei>,<file>` dan `alarmIds` di `/Report/Alarm/Total` wajib literal (jangan di-encode ke `%2C`), dan `/Report/Alarm/Total` wajib menyertakan header `X-Imeis`.

## 4. Standar UI/UX, Loading & Reliabilitas Mobile
- **Brand:** Gunakan identitas **MineSafeDrive** (aset di `web/public/icons/` dengan wordmark dual-mode `label-light.png` & `label-dark.png`, suara custom hot-swappable di `web/public/sounds/`).
- **Full-Screen Loading Overlay (`FullScreenLoader`):**
  - Wajib di-render via `ReactDOM.createPortal(..., document.body)` (`zIndex: 9999`, tanpa kotak pembatas, `minDurationMs: 260`) menggunakan `BrandPendulumLoader` (`740×740` 1:1 HiDPI agar ayunan 360° tidak terpotong).
  - Pisahkan secara ketat blocking load (aksi eksplisit user) vs silent refresh SSE (`activeBlockingCount` + `requestSeqRef`) agar kedatangan popup alarm tidak pernah memicu loading screen ataupun mengganggu klik tombol user.
- **Custom Date Range (`ReportsView`):** Mengklik tombol `Custom` hanya membuka `DateTimeRangePicker` tanpa memicu loading screen sampai user menekan **Terapkan**.
- **Popup & Audio Mobile:** Pertahankan fallback popup di `refreshData()` (`knownAlarmKeysRef`), auto-reconnect SSE saat `visibilitychange`/`online`, banner popup atas pada mobile (`top-18 inset-x-3 z-[60]`), mobile audio unlock, serta SSE `flushHeaders()` + padding 2 KB + heartbeat 10 detik di server.
- **Service Worker PWA (`web/public/sw.js`):** Jangan pernah meng-intercept atau meng-cache `/api/*` maupun `/sounds/*`.

## 5. Keamanan & Lingkungan Kerja
- Jangan pernah mencetak atau meng-commit password MS06, token OpenAPI/JWT, atau isi `.env`.
- Setelah perubahan frontend (`web/src/`), selalu jalankan `npm --prefix web run build` (`tsc --noEmit && vite build`) untuk memastikan kompilasi bersih.
