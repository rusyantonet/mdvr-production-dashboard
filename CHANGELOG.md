# Changelog — MineSafeDrive

Seluruh perubahan penting pada proyek **MineSafeDrive** (*Fleet Safety & Fatigue Monitoring*) dicatat dalam berkas ini mengikuti format [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/).

---

## [2.19.0] — 2026-12-26 (Konfigurasi Shift Operasional Per Akun & Multimedia Report DVR Files)
### Added & Improved
- **Multimedia Report / DVR Files — Video & Images (`server/ms06Client.js`, `server/productionBridge.js`, `server/routes/reportRoutes.js`, `server/reportsEngine.js`, `web/src/components/reports/MultimediaReportCard.tsx`, `ReportsView.tsx`, `ReportsFilterToolbar.tsx`, `tests/multimediaReport.test.js`):**
  - Menambahkan sub-tab ke-5 **`Multimedia`** di halaman **Reports & Analytics** untuk menampilkan seluruh rekaman DVR (**Video** `streamType=0` & **Images** `streamType=4`) dari `POST /Movie/GetMovieList` (`isFtp=true`) dengan batas ketat **maks. 1 hari (24 jam) per unit**, *on-demand fetch* (tombol **Tampilkan Multimedia**), in-flight deduplication, cache RAM terbatas, serta auto-retry transien `ETIMEDOUT`.
  - Memotong path internal Windows server (`D:\MS06\Upload\...`) di BFF, mem-parse ukuran string `file_size` (`MB`/`KB`/`GB`), menormalisasi label event (`E647` → `Face Recognition`, `face_error` → `Face Check (Unmatched)`, alarm safety & normal), serta memutar/menampilkan media secara aman via `/api/media/download` (termasuk auto-transcode video H.265 → H.264 MP4 + Range seeking).
  - Dilengkapi 4 kartu KPI, filter instan client-side (Tipe `Video`/`Image`, Channel `CH1..CH4`, Event `Safety Alarm`/`Face`/`Normal`, pencarian), toggle **Galeri Grid ↔ Tabel Daftar** berpaginasi, **Media Lightbox / Video Player Modal** (navigasi keyboard `←/→/Esc` + tombol **Unduh**), serta **Export CSV** metadata white-label (`/api/reports/multimedia/export.csv`).
- **Penyimpanan & API Konfigurasi Shift Per Akun (`server/workflowDb.js`, `server/routes/reportRoutes.js`, `server/reportsEngine.js`, `tests/shiftSettings.test.js`):**
  - Menambahkan tabel SQLite `account_shift_settings` (terisolasi per `user_id` via `WorkflowDb.forUser`) untuk menyimpan `timezone_offset_hours`, `shift_day_start_hour`, dan `shift_night_start_hour` masing-masing akun dengan fallback otomatis ke default `.env` (`UTC+8`, `06:00–18:00`).
  - Menambahkan endpoint `GET /api/settings/shift`, `PUT /api/settings/shift` (CSRF-protected + validasi jam tidak boleh sama & rentang integer), dan `DELETE /api/settings/shift` (reset ke default).
  - Mengintegrasikan pembacaan shift per akun langsung di `GET /api/reports/summary`, menyempurnakan `getShiftForHour()` agar mendukung jadwal *wrap-around* (`dayStart > nightStart`), dan memformat `timezoneLabel` menjadi `WIB · UTC+7` / `WITA · UTC+8` / `WIT · UTC+9`.
- **UI Pengaturan Shift di Menu Akun & Sinkronisasi Shortcut DatePicker (`web/src/components/ShiftSettingsModal.tsx`, `HeaderAccountMenu.tsx`, `SelectDropdown.tsx`, `DateTimeRangePicker.tsx`, `ReportsView.tsx`, `App.tsx`):**
  - Menambahkan baris **Konfigurasi Shift** bergaya ringkas (dengan badge pill jadwal aktif mis. `06–18 WITA`) di dalam popover menu akun **`[👤 userId ▾]`** tepat di atas **Outbound Webhook**.
  - Membangun modal `ShiftSettingsModal` lengkap dengan pemilih cepat **WIB / WITA / WIT**, dropdown jam mulai Shift Siang & Shift Malam (`00:00`–`23:00`), pratinjau visual pembagian 24 jam, tombol **Reset Default**, serta refresh otomatis laporan Reports & Analytics saat disimpan; menaikkan `z-index` portal `SelectDropdown` dari `z-[55]` → `z-[120]` agar daftar dropdown selalu tampil di depan modal portal (`z-[70]`).
  - Menyinkronkan tombol shortcut **Shift Siang** dan **Shift Malam** pada `DateTimeRangePicker` (Custom Date Range) agar otomatis mengikuti jam shift tersimpan milik akun aktif.
- **Pre-Production QA Hardening (`QA-01..QA-05` — `server/routes/mediaRoutes.js`, `deploy/.env.production.example`, `deploy/nginx-minesafedrive.conf`, `.gitignore`, `tests/multimediaReport.test.js`):**
  - Menambahkan semaphore batas concurrency unduhan media upstream (maks. `4` paralel) di `/api/media/download` agar burst thumbnail Galeri Multimedia di HTTP/2 tidak memicu `ETIMEDOUT` pada MS06 `:37495`.
  - Menyelaraskan template produksi `deploy/.env.production.example` (`MS06_HISTORY_TRACK_CONCURRENCY=2`, `WEBHOOK_ALLOW_PRIVATE_URLS=false` untuk n8n HTTPS publik), menghapus header keamanan duplikat/bentrok (`X-Frame-Options: SAMEORIGIN`) di `deploy/nginx-minesafedrive.conf`, serta mengecualikan aset dokumentasi/demo non-produksi (`documentation/`, `video/`, `*.pdf`) di `.gitignore`.
- **Automated Tests:** Seluruh **100 / 100** skenario uji (`21` berkas uji) lulus serta frontend `tsc --noEmit && vite build` 0 error.

---

## [2.18.0] — 2026-12-25 (Kesiapan Skala 100+ Unit — Anti Alert Fatigue, Lightweight `fleet_update`, & Background Non-Blocking Full Reconcile)
### Added & Improved
- **Resiliensi Sync Awal Pasca-Login & Auto-Retry Transien (`server/ms06Client.js`, `server/productionBridge.js`, `web/src/App.tsx`, `tests/ms06Client.test.js`):**
  - Menambahkan auto-retry hingga 2× (`350ms → 700ms`) pada error transport transien (`ETIMEDOUT`, `ECONNRESET`, `MS06_TIMEOUT`) di `_authedGetJson()` serta endpoint read-only Web MS06 (`getAllWebLastLocations`, `getSimpleUserTree`) agar login tidak menghasilkan dashboard kosong `0/0` akibat drop koneksi sesaat.
  - Menyertakan `shouldBlockingFullFetch` pada flag `fleet_update.alarmsChanged` agar pemulihan initial sync langsung memuat penuh alarm di frontend, serta menambahkan banner non-blocking *"Sinkronisasi awal data armada sedang tertunda"* + tombol **Sync Sekarang** bila `lastSyncAt` masih kosong.
- **Resiliensi Tracking History Anti-`ETIMEDOUT` (`server/ms06Client.js`, `server/config.js`, `.env.example`, `tests/historyTracking.test.js`):**
  - Menurunkan default `MS06_HISTORY_TRACK_CONCURRENCY` dari `4` → `2` agar burst TLS paralel ke MS06 `:37495` tidak memicu drop koneksi/timeout, menambahkan auto-retry hingga 2× dengan backoff (400 ms → 900 ms) pada error transport transien (`ETIMEDOUT`, `ECONNRESET`, `429`/`5xx`) per halaman `getHistoryTrack()`, serta memetakan timeout permanen ke HTTP `504` berpesan jelas (bukan `500` mentah).
- **Upgrade Basemap Satelit Google Hybrid HD & Zoom Maksimal (`server/httpUtils.js`, `FleetMap.tsx`, `HistoryPlaybackMap.tsx`):**
  - Meng-upgrade layer **Satelit** ke **Google Hybrid HD** (`mt{s}.google.com/vt/lyrs=y&scale=2`, tile 512×512 @2x hingga `maxNativeZoom: 20` & `maxZoom: 22`) dengan auto-fallback otomatis ke **Esri World Imagery** (`satellite_esri`), menambahkan `https://*.google.com` & `https://*.googleapis.com` pada CSP `img-src`, serta mengaktifkan `maxNativeZoom` + `maxZoom: 22` & `detectRetina: true` pada OSM/Dark agar peta tajam di layar HiDPI dan dapat di-zoom mulus sampai level 22 tanpa tile menghilang.
- **Ikon Marker Mobil Tampak Atas Seragam pada Peta (`web/src/utils/vehicleMarkerIcon.ts`, `FleetMap.tsx`, `HistoryPlaybackMap.tsx`):**
  - Mengganti ikon panah marker kendaraan menjadi siluet SVG mobil tampak atas (dengan spion, lampu depan, kaca depan/samping/belakang) berotasi 360° mengikuti `heading` GPS serta pewarnaan status (*Online/Offline* pada Live Fleet Location, *Normal/Stop/Overspeed* pada Tracking History Playback).
- **Adaptive `FatigueEscalationBanner` & Penyederhanaan Label Live Operations (`web/src/components/live/FatigueEscalationBanner.tsx`, `LiveAlarmFeedPanel.tsx`, `LiveMapCard.tsx`, `FleetStatusPanel.tsx`):**
  - Mencegah banner High Risk Fatigue mengambil alih seluruh layar saat banyak unit eskalasi bersamaan (mis. 10+ unit): default dibatasi 1 baris (Top-3 unit paling kritis), tombol `Lihat Semua (N)` menampilkan seluruh unit di container scroll internal `max-h-80` dengan kartu lebih ringkas, serta tombol `Perkecil` menyusutkan banner ke 1 strip merah tipis dengan pintasan klik langsung ke unit.
  - Menyederhanakan label pada Live Operations (`Alarm Feed`, `Ack Semua`, `Live Fleet Location`, `Status Unit`).
- **Header Compact & Account Preferences Popover (`web/src/components/HeaderAccountMenu.tsx`, `web/src/App.tsx`):**
  - Meringkas 7 kontrol di kanan header menjadi 3 elemen operasional lega (**Sync**, **Mute cepat** dengan titik warna indikator filter aktif, dan menu akun **`[👤 userId ▾]`**).
  - Klik tombol akun membuka popover ringkas berisi nama akun, toggle suara & pemilih 3-mode filter popup (`Critical` / `Crit+High` / `Semua`), toggle Tema (`Gelap`/`Terang`), pintasan Outbound Webhook (dengan badge `Aktif`/`Off`), dan tombol `Keluar`.
- **Anti *Alert Fatigue* Control Room (`web/src/App.tsx`, `web/src/components/AlarmToastStack.tsx`, `web/src/utils/sound.ts`):**
  - Menambahkan pemilih filter severity popup & suara persisten (`ms06_alert_scope`) tepat di samping tombol Speaker pada Header: **`Critical & High`** *(default)*, **`Hanya Critical`**, dan **`Semua Alarm`** (seluruh alarm tetap masuk Live Feed, KPI, & Reports).
  - Menerapkan **Priority Queue 3 slot** (`critical > high > medium > low`, lalu terbaru) pada `AlarmToastStack` sehingga alarm **`CRITICAL` tidak pernah tergeser** oleh burst alarm `medium`/`low`, ditambah indikator pill `+N alarm lainnya di feed` yang mengarah ke Live Operations.
  - Menambahkan **Audio Cooldown 4 detik** (`ALARM_SOUND_COOLDOWN_MS=4000`) dengan *severity priority override* agar suara alarm tidak terpotong-potong saat terjadi burst bersamaan, sementara alarm ber-severity lebih tinggi tetap dapat langsung menyela.
- **Efisiensi Bandwidth Browser pada `fleet_update` (`web/src/App.tsx`, `server/productionBridge.js`):**
  - Event SSE `fleet_update` rutin (update GPS/ACC/kecepatan tiap 15 detik dengan `alarmsChanged: false`) kini hanya memuat ulang `/api/fleet` + `/api/health` (~10 KB, hemat > 80% bandwidth browser), sementara alarm baru masuk secara incremental via SSE `event: alarm`, perubahan massal (driver/validasi/reconcile) lewat `alarm_updated { bulk: true }`, dan fallback penuh tetap berjalan tiap 60 detik / `visibilitychange` / `online`.
- **Background Non-Blocking Full Reconcile 24 Jam (`server/productionBridge.js`, `tests/wave3PerformanceP2.test.js`):**
  - Memindahkan full reconcile 24 jam berkala (`LIVE_FULL_RECONCILE_INTERVAL_MS`) ke `_scheduleBackgroundFullReconcile()` single-flight non-blocking agar siklus polling 15 detik tidak pernah tersendat di skala 100+ unit (initial login & Sync manual tetap blocking).
- **Automated Tests:** Seluruh **89 / 89** skenario uji (`19` berkas uji) lulus serta frontend `tsc --noEmit && vite build` 0 error.

---

## [2.17.2] — 2026-12-25 (Fix OpenStreetMap `403 Access Blocked` & Live Video Streaming MDVR 300 1080p HD / Edge WebCodecs)
### Changed
- **Penyesuaian Severity Alarm ADAS (`server/ms06/eventCatalog.js`, `tests/ms06Client.test.js`):** Memindahkan `#648` (`FORWARD_COLLISION`), `#650` (`PEDESTRIAN_COLLISION`), dan `#653` (`TOO_CLOSE_VEHICLE_AHEAD`) dari severity `high` menjadi `medium` (kini `high` = 6 event: `#19`, `#655`, `#663`, `#670`, `#671`, `#672`; `medium` = 8 event).

### Fixed
- **OpenStreetMap Tile `403 Access Blocked` (`server/httpUtils.js`, `web/index.html`, `web/src/components/FleetMap.tsx`, `web/src/components/reports/HistoryPlaybackMap.tsx`, `tests/securityHardeningP0.test.js`):**
  - Mengubah header `Referrer-Policy` khusus respons HTML SPA (`isHtml: true`) menjadi `strict-origin-when-cross-origin` (tetap `no-referrer` untuk endpoint API/JSON) serta menambahkan `<meta name="referrer" content="strict-origin-when-cross-origin" />` dan opsi `referrerPolicy: 'strict-origin-when-cross-origin'` pada layer tile OSM di `FleetMap` dan `HistoryPlaybackMap` agar server `tile.openstreetmap.org` menerima origin `Referer` sesuai kebijakan tile usage.
- **Live Video Streaming Terpotong pada MDVR 300 HD `1920×1080` & Zoom SD pada Microsoft Edge WebCodecs (`web/src/components/streaming/spsParser.ts`, `useLiveStreamPlayer.ts`, `LiveStreamViewport.tsx`, `StreamTileCard.tsx`, `web/src/components/LiveVideoModal.tsx`, `server/liveStreamManager.js`, `tests/liveStreamManager.test.js`):**
  - Menambahkan parser SPS Annex-B ringan (`spsParser.ts`) untuk **HEVC (NAL 33)** dan **H.264 (NAL 7)** guna mengekstrak resolusi aktual (`352×240`, `1280×720`, `1920×1080`) dan meneruskan `codedWidth`, `codedHeight`, `displayAspectWidth`, `displayAspectHeight` secara eksplisit ke `VideoDecoder.configure()` — menghilangkan bug default `1280×720` Microsoft Edge / Windows D3D11 yang sebelumnya memotong MDVR 300 1080p HD ke pojok kiri-atas `1280×720`.
  - Memfilter string codec invalid `.L0` dari MS06 (`hvc1.1.68080.L0`), memprioritaskan profil HEVC Level 4.1 (`hev1.1.6.L123.B0`, `hvc1.1.6.L123.B0`) sebelum `L93`, mempertahankan `ctx.drawImage(frame, 0, 0, w, h)` 5-argumen agar tidak salah skala antara `visibleRect` dan `displayWidth`, serta menambahkan *safety net* auto-reconfigure bila `codedWidth > displayWidth`.
  - Memperbaiki sizing viewport `<canvas>` (`absolute inset-0 w-full h-full object-contain` + `key={streamResetKey}`), menambahkan `shrink-0` pada Header/Toolbar/Footer `LiveVideoModal.tsx` agar footer resolusi/FPS/bitrate selalu terlihat, serta menampilkan resolusi stream pada footer `StreamTileCard.tsx`.
  - Di `server/liveStreamManager.js`, segera menutup sesi sibling SD/HD yang idle di *grace timer* saat beralih kualitas, mengosongkan cache GOP ketika paket config SPS/PPS/VPS berubah, dan hanya mengirim `SWITCH_BITRATE=0` saat memilih HD (aman terhadap *quirk* MDVR 300 yang selalu melaporkan `bitrate: 1` pada `VIDEO_MIME`).
- **Popup Notifikasi Alarm Tidak Menutupi `AlarmDetailDrawer` & Fix Auto-Dismiss Timer (`web/src/components/AlarmToastStack.tsx`, `web/src/App.tsx`):**
  - Saat `AlarmDetailDrawer` sedang terbuka di sisi kanan layar desktop, `AlarmToastStack` otomatis bergeser ke sudut kiri bawah (`md:bottom-5 md:left-5`) sehingga tidak pernah menimpa detail alarm maupun tombol validasi `True/False Alarm` (banner mobile `top-18 inset-x-3 z-[60]` tetap terjaga), ditambah tombol cepat **Tutup Semua** saat ≥ 2 notifikasi tampil bersamaan.
  - Memperbaiki bug React 19 automatic batching pada `AlarmToastStack` yang sebelumnya mengumpulkan `expired` di dalam callback `setRemainingMap(prev => ...)` sehingga `onDismiss()` tidak pernah terpanggil saat countdown habis (0 detik) dan popup macet di `60s`. Kini countdown & `expired` dihitung secara sinkron memakai `remainingMapRef` & `toastsRef` di luar state updater.
- **Automated Tests:** Seluruh **88 / 88** skenario uji (`19` berkas uji) lulus serta frontend `tsc --noEmit && vite build` 0 error.

---

## [2.17.1] — 2026-12-17 (TLS CA Pinning pada LiveStreamManager, Layout Horizontal Drawer & Template n8n → WAHA)
### Added & Changed
- Meneruskan `MS06_CA_CERT_PATH` ke `LiveStreamManager` dan menggabungkannya dengan `tls.rootCertificates` Node.js agar `MS06_STRICT_SSL=true` bekerja penuh pada kedua port (`37495` & `34011`).
- Merapikan layout **Driver Name** dan **Pemilik** di `AlarmDetailDrawer.tsx` menjadi satu baris horizontal ringkas.
- Menambahkan template workflow siap impor `deploy/n8n-minesafedrive-waha-workflow.json` dan memperbarui konfigurasi domain Nginx.

---

## [2.17.0] — 2026-12-17 (Tiered `Driver Name` Enrichment pada Setiap Alarm, Fleet, Map, Toast, Webhook, & Export CSV)
### Added
- **MS06 Tiered Driver Enrichment (`server/ms06Client.js`, `server/productionBridge.js`):**
  - Menambahkan `getAlarmDriverRecords()` yang menarik `driverName`, `driverCode`, & `driverPhone` per alarm secara bertingkat: primer **`GET /Alarm/GetAlarmListByImeis`** (Notification Center MS06, koma literal pada `alarmIds` + `X-Imeis` batch 30 + pagination) dan fallback otomatis **`GET /Statistics/GetAlarms`** (`PLocation[]`) bila primer kosong/gagal.
  - Memperluas proyeksi `POST /Location/GetAllLastLocations` dengan `lastLoc.driverName`, `lastLoc.driverCode`, `lastLoc.icCard`, `lastLoc.driverPhone` (zero request tambahan tiap 15 detik) serta mengekstrak `driverName` pada titik & pin alarm `parseHistoryTrackPayload()` (`/Location/GetHistories`).
  - Menyinkronkan `driverName` per-alarm secara blocking saat initial/forceFull dan non-blocking background single-flight tiap 60 detik di `ProductionBridge`, dengan pencocokan 3-tingkat (`ms06Id` → `imei+eventCode+timestamp ±60s` → `trackerName+eventCode+timestamp ±60s`) agar akurat lintas Shift Siang/Malam, dan fallback ke `device.driverName` aktif bila catatan per-alarm belum tersedia.
  - Memperkaya juga `fetchAlarmsForRange()` (Reports hingga 31 hari) secara paralel.
- **UI, Search, Webhook & Export CSV (`server/reportsEngine.js`, `server/routes/alarmRoutes.js`, `server/webhookNotifier.js`, `web/src/`):**
  - Menampilkan `driverName` pada kartu feed **Live Operations**, **Alarm Detail Drawer**, **Popup Toast** realtime, **Fleet View** (card & tabel), **Tooltip Peta** (unit & pin alarm fokus), tabel **Reports Alarm Detail**, kolom **`Nama Driver`** pada **Export CSV**, serta field `alarm.driverName` + baris `*Driver:*` pada payload **Outbound Webhook (WhatsApp/n8n)**.
  - Mendukung pencarian nama driver di search bar Live Operations, Fleet View, dan `/api/alarms`.
- **Unit & Integration Tests (`tests/driverEnrichment.test.js`) & Laporan Implementasi (`qa-reports/DRIVER_NAME_ENRICHMENT_REPORT.md`):** Total **86 / 86 PASS** across 19 suites; menambahkan `ms06_swagger.json` ke `.gitignore`.

---

## [2.16.1] — 2026-12-17 (Fix Unit Terhapus di MS06/`ftpadmin`-Only, Manual Sync Force-Full & PWA Offline Resilience)
### Fixed
- **Penyembunyian Penuh Unit Terhapus di MS06 yang Pindah ke `ftpadmin`-Only (`server/ms06Client.js`, `server/productionBridge.js`, `server/routes/alarmRoutes.js`):**
  - `parseAccountHierarchy()` kini mengembalikan `excludedImeis` untuk unit yang berada di sub-akun teknis `MS06_IGNORED_OWNER_ACCOUNTS` (`ftpadmin`) **tetapi tidak terdaftar di sub-akun operasional lain**.
  - `ProductionBridge.syncNow()` menyaring `excludedImeis` sebelum membentuk `trackerMap` sehingga unit terhapus benar-benar tidak tampil di Fleet View, Peta, Live Operations, Streaming, Reports, Trips, GeoFence, Tracking History, maupun Media Proxy, serta otomatis membersihkan alarm 24 jam lama & cache report ketika keanggotaan unit berubah.
  - Tombol **Sync** manual (`POST /api/sync`) kini memanggil `bridge.syncNow({ forceFull: true })` agar penambahan/penghapusan unit di MS06 langsung tercermin tanpa menunggu siklus 5 menit.
  - Diuji dengan skenario unit & integrasi baru di `tests/accountHierarchy.test.js` (**83 / 83 PASS** across 18 suites).
- **Resiliensi Koneksi Offline & Service Worker PWA (`server/httpUtils.js`, `server/staticServer.js`, `web/public/sw.js`, `web/src/main.tsx`, `web/src/api.ts`, `web/src/App.tsx`):**
  - Memperbaiki header CSP `/sw.js` menggunakan `WORKER_CONTENT_SECURITY_POLICY` (`connect-src 'self'`) agar `fetch()` di dalam Service Worker tidak diblokir `default-src 'none'`.
  - Memperbaiki halaman fallback offline `sw.js` (HTTP `503`, `Cache-Control: no-store`, 1× retry 500 ms, tombol navigasi murni `<a href="/">Coba Lagi</a>`, auto-reload saat `online`, dan registrasi SW khusus build production).
  - Memisahkan respons `401 Unauthorized` resmi BFF vs gangguan jaringan / HTTP `502`–`504` di `api.ts` & `App.tsx` sehingga putus internet tidak melempar operator ke `LoginPage`.

---

## [2.16.0] — 2026-12-16 (QA Gelombang 3 — P2 Upstream API Optimization, Backend/SQLite Performance, Frontend Render Tuning & Modularization)
### Performance & Architecture
- **Incremental Live Polling & Filter `AlarmTypes` (`API-01`, `server/ms06Client.js`, `server/productionBridge.js`):** Pasca initial sync 24 jam, polling 15 detik menarik window incremental 15 menit terakhir (`LIVE_INCREMENTAL_WINDOW_MIN=15`) + filter `AlarmTypes` berkoma literal untuk 4 kategori safety (`MS06_HISTORY_ALARM_TYPES_FILTER=true`), di-merge ke rolling buffer 24 jam dengan rekonsiliasi penuh tiap 30 menit.
- **Decoupled Parallel `LastLocation` & Batched Non-Blocking Validation Sync (`API-02`, `API-03`, `server/ms06Client.js`, `server/productionBridge.js`):** Memparalelkan batch `/openapi/api/LastLocation` via `runWithConcurrency`, menurunkan cadencenya ke 2 menit (`OPENAPI_LAST_LOC_INTERVAL_MS=120000`) saat Web `GetAllLastLocations` tersedia, menambahkan IMEI batching 30 + pagination pada `/Report/Alarm/Total`, serta memindahkan sync validasi 2 arah Live ke background non-blocking single-flight.
- **Kompresi HTTP Gzip > 4 KB (`API-04`, `server/httpUtils.js`):** `sendJson()` otomatis mengompres respons JSON > 4 KB dengan `zlib.gzip` async + `Vary: Origin, Accept-Encoding` bila klien mendukung `Accept-Encoding: gzip` (tanpa mengurangi `limit: 5000`).
- **SQLite Retention Auto-Prune & WAL Checkpoint (`DB-01`, `server/workflowDb.js`, `server/index.js`):** Menambahkan `pruneAlarmWorkflow(WORKFLOW_RETENTION_DAYS=180)`, `checkpointWal()` (`PRAGMA wal_checkpoint(TRUNCATE)`), dan jadwal maintenance harian non-blocking.
- **Async GeoTIFF PNG/I/O, Render Semaphore & Media Negative-Cache (`PERF-BE-01`, `server/customMapEngine.js`, `server/productionBridge.js`):** Mengubah `zlib.deflateSync` → async `zlib.deflate`, file I/O & `pruneTileCacheAsync()` ke `fs.promises`, membatasi render paralel (`CUSTOM_MAP_MAX_CONCURRENT_RENDERS=4`), serta menambah negative-cache 15 detik pada `attachMediaReadyMeta()`.
- **Streaming Atomic Media Download + Single-Flight Lock (`PERF-BE-02`, `server/ms06Client.js`, `server/routes/mediaRoutes.js`):** Menambahkan `downloadMediaToFile()` streaming langsung ke file `.tmp` + atomic `rename` + single-flight Map `inFlightDownloads` per `imei:file`.
- **1-Pass `O(n)` Alarm Summary & SSE Backpressure Guard (`PERF-BE-04`, `server/routes/alarmRoutes.js`, `server/routes/streamRoutes.js`):** Menggabungkan 10× `.filter()` menjadi 1 pass loop dan melindungi SSE dari `res.writableEnded`/`destroyed`, backpressure > 2 MB, serta `.unref()` pada heartbeat interval.
- **Frontend Render, Network & Map Optimization (`PERF-FE-01..04`, `ARCH-02`):**
  - Coalescing debounce + in-flight deduplication pada `refreshData()`, fallback timer 60 detik saat SSE aktif, dan update lokal tanpa full refetch pada `alarm_updated` tunggal (`web/src/App.tsx`).
  - Isolasi timer countdown 1 detik ke komponen mandiri `web/src/components/AlarmToastStack.tsx` + `useMemo` seluruh data chart di `web/src/components/ReportsView.tsx`.
  - Update inkremental marker kendaraan di `web/src/components/FleetMap.tsx` (popup tidak tertutup & `flyTo` tidak menarik kamera ulang tiap 15 detik).
  - `loading="lazy" decoding="async"` di `SnapshotThumbnail.tsx`, code-splitting tab via `React.lazy()` + `<Suspense>` di `App.tsx`, `AbortController` di `ReportsView.tsx` + `api.ts`, dan `useDeferredValue(search)` di `LiveOperationsView.tsx`.
  - Ekstraksi modul `server/ms06/eventCatalog.js` (`ARCH-02`) dengan re-export 100% kompatibel di `server/ms06Client.js`.
- **Suite Regresi QA Wave 3 P2 (`tests/wave3PerformanceP2.test.js`) & Laporan Before-After (`qa-reports/WAVE_3_P2_PERFORMANCE_AND_ARCHITECTURE_REPORT.md`):** Total **82/82 PASS** across 18 suites + frontend `tsc --noEmit && vite build` 0 errors.

---

## [2.15.0] — 2026-12-16 (QA Gelombang 2 — P1 Auth/JWT, Session Lifecycle, Least-Privilege `ctx` & BE↔FE Reliability)
### Added
- **Centralized Web MS06 Auth Helper & Proactive JWT `exp` Refresh (`AUTH-01`, `AUTH-02`, `server/ms06Client.js`):** Menambahkan `parseJwtExpMs()` (refresh proaktif 60 detik sebelum klaim `exp`), `isWebAuthExpiredResponse()` (deteksi `HTTP 401` sekaligus `HTTP 200 state:false`), serta `_authedWebRequest()` yang kini dipakai seragam oleh seluruh 7 method Web MS06.
- **Session Lifecycle Hardening & Multi-Login Preservation (`AUTH-03`, `AUTH-04`, `server/sessionManager.js`, `server/config.js`, `server/index.js`):** Memisahkan Absolute Max Session Lifetime (`SESSION_TTL_MS=12h`) vs Idle Timeout (`SESSION_IDLE_TTL_MS=4h`, tidak diperpanjang oleh background polling `/api/health`, `/api/auth/me`, `/api/stream`), membatasi sesi per akun (`SESSION_MAX_PER_ACCOUNT=10`) & global (`SESSION_MAX_TOTAL=500`) dengan eviksi tertua, serta mempertahankan Web JWT aktif saat reuse shared bridge.
- **Least-Privilege `ctx.auth` & Scoped Repository (`ARCH-01`, `server/index.js`, `server/sessionManager.js`, `server/workflowDb.js`, `server/productionBridge.js`, `server/routes/{alarm,customMap,webhook}Routes.js`):** Mengganti `ctx.session` mentah dengan objek `Object.freeze({ userId, userKey, sessionId, loginAt, serverUrl })`, menambahkan `WorkflowDb.forUser(userId, allowedImeis)` dan `ProductionBridge.refreshWorkflowState()`.
- **Multi-Tab Auth Sync, `safeStorage`, & Automated SW Cache Versioning (`BEFE-02`, `BEFE-06`, `web/src/utils/storage.ts`, `web/src/App.tsx`, `web/public/sw.js`, `web/vite.config.ts`):** Wrapper `safeStorage` lintas seluruh komponen frontend, `BroadcastChannel` + `storage` fallback untuk sinkronisasi login/logout antar tab, serta Vite plugin `stampServiceWorkerVersion()` yang men-stamp `CACHE_VERSION` unik di `dist/sw.js` pada tiap production build.
- **Suite Regresi QA Wave 2 P1 (`tests/wave2ReliabilityP1.test.js`) & Laporan Before-After (`qa-reports/WAVE_2_P1_RELIABILITY_AND_CONCURRENCY_REPORT.md`):** Total **78/78 PASS** across 17 suites + frontend `tsc --noEmit && vite build` 0 errors.

### Fixed
- **Order Penghapusan Sesi Lama pada Login (`AUTH-05`, `server/routes/authRoutes.js`):** Sesi aktif lama hanya dihancurkan *setelah* `sessionManager.login()` berhasil memverifikasi kredensial baru.
- **Cross-Account State Leakage (`BEFE-02`, `web/src/App.tsx`):** `resetSessionData()` kini mengosongkan `accountGroups`, `liveVideoTarget`, `webhookActive`, dan menghapus `ms06_operator_name`; `refreshData()` memverifikasi kesesuaian `hRes.user?.userId === user.userId`.
- **Bug `body stream already read` (`BEFE-03`, `web/src/api.ts`):** `fetchJson()` kini membaca error body sekali via `res.text()` lalu `JSON.parse()`, sehingga error HTML 502/504 dari reverse proxy terbaca dengan bersih.
- **401-Safe Authenticated File Downloads (`BEFE-05`, `web/src/api.ts`, `ReportsFilterToolbar.tsx`, `AlarmDetailDrawer.tsx`):** Mengganti seluruh tautan `<a href="/api/...">` untuk Export CSV & Unduh Media dengan `api.downloadFile()` (`fetch()` + `Blob`) sehingga sesi kedaluwarsa (`401`) otomatis kembali ke Login.

---

## [2.14.0] — 2026-12-16 (QA Gelombang 1 — P0 Security, IDOR, CSRF, HTTP Hardening & Deployment Blockers)
### Security
- **Strict CORS Origin Whitelist (`SEC-01`, `server/httpUtils.js`, `server/config.js`, `server/index.js`):** Menghapus refleksi arbitrary `Origin` + `Access-Control-Allow-Credentials: true` dan wildcard `*`; kini hanya mengizinkan `ALLOWED_ORIGINS` eksplisit atau *same-origin* (`Host`).
- **Penutupan IDOR Update & Validasi Alarm (`SEC-02`, `server/routes/alarmRoutes.js`, `server/workflowDb.js`):** Mewajibkan `targetImei` non-kosong, verifikasi prefix `alarmKey.startsWith(targetImei + ':')`, dan `bridge.trackerMap.has(targetImei)` baik di layer route maupun repository `WorkflowDb._assertAlarmOwnership()` (`400`/`403`).
- **Hardening TLS Upstream & Custom CA Pinning (`SEC-03`, `server/config.js`, `server/ms06Client.js`, `server/sessionManager.js`):** Mengubah default `MS06_STRICT_SSL` menjadi `true` (`!== 'false'`) dan menambahkan dukungan `MS06_CA_CERT_PATH` untuk pinning sertifikat PEM CA internal pada `https.Agent`.
- **Pembersihan Secret `.env.example` (`SEC-04`):** Mengosongkan nilai `CARTO_API_KEY` di `.env.example` menjadi placeholder kosong.
- **Higiene Kredensial RAM & Anti-CRLF (`SEC-05`, `server/ms06Client.js`, `server/sessionManager.js`, `server/routes/authRoutes.js`):** Menolak karakter kontrol `[\r\n\0]` pada input login (`400`), mengenkripsi kredensial transien di RAM dengan ephemeral AES-256-GCM key (menghapus plaintext `this.password`), serta me-wipe buffer & token via `clearCredentials()` saat `destroySession()`.
- **Media Extension Whitelist & Fix Path `.web.mp4` (`SEC-06`, `server/routes/mediaRoutes.js`):** Membatasi ekstensi media resmi (`.jpg`, `.jpeg`, `.png`, `.mp4`, `.avmsg`, `.avi`, `.h264`), memperbaiki bug `slice(0, -0)` saat ekstensi kosong dengan `path.basename(file, ext)`, dan memverifikasi boundary `path.resolve`.
- **Trusted Reverse Proxies (`SEC-07`, `server/loginRateLimiter.js`, `server/config.js`):** Menambahkan `TRUSTED_PROXIES` (default `127.0.0.1,::1`, mendukung CIDR IPv4) sehingga header `CF-Connecting-IP`/`X-Real-IP`/`X-Forwarded-For` hanya dipercaya bila berasal dari proxy resmi.
- **Global HTTP Security Headers & `Cache-Control: no-store` (`SEC-08`, `server/httpUtils.js`, `server/staticServer.js`, `server/routes/reportRoutes.js`, `server/routes/customMapRoutes.js`, `server/routes/streamRoutes.js`):** Menambahkan `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Content-Security-Policy` (SPA & API), `Strict-Transport-Security` (HTTPS), serta default `Cache-Control: no-store` pada JSON & seluruh ekspor CSV.
- **Anti Information Disclosure (`SEC-09`, `server/routes/authRoutes.js`, `server/routes/alarmRoutes.js`, `server/index.js`):** Menghapus `serverUrl` dari respons `401 /api/auth/me`, menghapus `localIps` & metrik lintas akun dari `/api/health`, serta menyembunyikan raw `err.message` pada HTTP `>= 500`.
- **Static Directory Boundary Fix (`SEC-10`, `server/staticServer.js`):** Mengganti pengecekan prefix `startsWith(dir)` menjadi `path.resolve` + `path.sep` (`isPathInsideRoot`) untuk mencegah sibling-prefix traversal.
- **CSV Formula Injection, Upload Cap, & Session Rate Limiter (`SEC-11`, `server/reportsEngine.js`, `server/httpUtils.js`, `server/routes/customMapRoutes.js`, `server/routes/alarmRoutes.js`, `server/routes/mediaRoutes.js`):** Menetralkan payload formula CSV (`=`, `+`, `-`, `@`, `\t`, `\r`) tanpa merusak koordinat negatif valid, membatasi `pendingUploads` maks. 3/akun + cleanup berkala 5 menit, dan menambahkan `SessionActionRateLimiter` pada `/api/sync`, `/api/alarms/bulk-validate`, `/api/custom-maps/upload/init`, dan FFmpeg transcode.
- **Proteksi CSRF End-to-End (`SEC-12`, `server/sessionManager.js`, `server/httpUtils.js`, `server/routes/authRoutes.js`, `server/index.js`, `web/src/api.ts`, `web/src/types.ts`):** Menerbitkan `csrfToken` 32-byte per sesi dan menegakkan validasi `Origin`/`Sec-Fetch-Site`, `Content-Type`, serta `X-CSRF-Token` (`crypto.timingSafeEqual`) pada semua mutasi `POST`/`PUT`/`PATCH`/`DELETE` di backend & frontend.

### Added
- **Production Async LRU Media Cache Pruner (`DEPLOY-01`, `server/mediaCachePruner.js`):** Pengganti non-blocking (`fs.promises`) untuk menghapus file cache media tertua menuju watermark 90% saat melebihi `MEDIA_CACHE_MAX_MB` / `MEDIA_CACHE_MAX_FILES`.
- **Endpoint Liveness Probe `GET/HEAD /healthz` & HTTP Timeout Hardening (`BEFE-04`, `server/index.js`, `server/httpUtils.js`):** Mengatur `headersTimeout=15s`, `keepAliveTimeout=65s`, `requestTimeout=120s`, `closeIdleConnections()` saat shutdown, serta `safeDecodeURIComponent()` (`400 Bad Request` pada `URIError`).
- **Suite Regresi QA P0 (`tests/securityHardeningP0.test.js`) & Laporan Before-After (`qa-reports/WAVE_1_P0_SECURITY_AND_DEPLOYMENT_REPORT.md`):** Total **73/73 PASS** across 16 suites + frontend `tsc --noEmit && vite build` 0 errors.

### Fixed
- **URL & `Host` Header Parsing Guard (`BEFE-01`, `server/index.js`):** Memindahkan `new URL(req.url, ...)` ke dalam `try/catch` utama sehingga header `Host`/URL cacat langsung mengembalikan `400 Bad Request` JSON tanpa Unhandled Promise Rejection.

### Removed
- **Fitur `[DEV ONLY]` Auto-Cleanup Cache Media (`DEPLOY-01`):** Menghapus `server/devMediaCacheCleanup.js`, seluruh pemanggilan `// [DEV ONLY]` di `server/index.js`, dan variabel `MEDIA_CACHE_CLEANUP_*` dari `server/config.js`, `.env.example`, serta `deploy/.env.production.example`.

---

## [2.13.1] — 2026-12-15
### Added
- **KPI `Parking Time` & Persentase `Utilisasi %` pada Menu `Trip Report` (`server/productionBridge.js`, `server/reportsEngine.js`, `web/src/components/reports/TripReportCard.tsx`, `web/src/types.ts`):**
  - Menghitung estimasi waktu parkir / non-driving (`Parking Time = Durasi Periode − Driving Duration`, clamped `>= 0`) beserta rasio `utilizationPct` (`Driving / Periode`) per unit dan agregat total armada secara konsisten di `ProductionBridge.fetchTripReportForRange()`, **termasuk otomatis menyertakan unit 0-trip yang sedang `Online` ATAU sempat terlihat (`lastSeenAt`) di dalam periode laporan** (tahan *blank spot* sinyal dengan badge `Online · Parkir` / `Parkir · Blank Spot`, tanpa mendistorsi bubble chart kecepatan & tetap menyaring unit `Offline` di luar periode).
  - Menambahkan kartu KPI ke-6 **`Parking Time`** pada strip ringkasan Trip Report (6 kartu sejajar dengan tooltip definisi), kolom **`Parking Time`** yang dapat diurutkan (*sortable*) beserta sub-label `% aktif` & baris `Total Armada` pada tabel per unit, serta kolom **`Parking Time`** & **`Utilization (%)`** pada Export CSV Trip Report (+ unit test baru di `tests/tripReport.test.js`, **64/64 PASS**).
- **Kamus Data & Rumus Perhitungan (`DATA_DICTIONARY_AND_FORMULAS.md`):** Dokumentasi referensi tunggal yang memetakan sumber data mentah (*OpenAPI*, *Web API*, *DVR WS*, *SQLite*) dan rumus perhitungan persis untuk seluruh KPI, grafik, tabel, status, badge, dan kolom CSV lintas seluruh menu MineSafeDrive.

### Fixed
- **Stabilitas Timer Retry Webhook pada Node.js v22 (`server/webhookNotifier.js`, `tests/webhookNotifier.test.js`):** Menghapus `t.unref()` pada `sleep()` retry delivery (diganti tracking `activeTimers` yang dibersihkan otomatis saat `stop()`) agar event loop Node.js v22 tidak mengakhiri promise retry lebih awal saat `npm test`, serta menambahkan opsi `retryBaseDelayMs`.

---

## [2.13.0] — 2026-12-15
### Added
- **Sub-Menu `Tracking History` (GPS Route Playback Maks. 24 Jam) di `Report & Analytics`:**
  - **Backend (`server/ms06Client.js`, `server/productionBridge.js`, `server/routes/reportRoutes.js`, `server/reportsEngine.js`, `server/config.js`):**
    - Integrasi resmi `POST /Location/GetHistories` (`multipart/form-data`, waktu lokal `UTC+8`, auto-retry `401`, deteksi adaptif ukuran step halaman 1 + **parallel pagination** 4 worker hingga `MS06_HISTORY_TRACK_MAX_PAGES=120` agar unit 1 Hz / `63.000+` rekaman dalam 24 jam tertarik utuh tanpa terpotong, serta normalisasi typo field `parkingDurtion` & `meidaInfo`).
    - Pemetaan internal `trackerSssidByImei` dari `/Location/GetAllLastLocations` + validasi kepemilikan IMEI (`403 Forbidden`), batas rentang ketat **`HISTORY_TRACK_MAX_RANGE_HOURS=24`** (`400 Bad Request` bila `> 24 jam`), in-flight deduplication, & bounded LRU cache (`HISTORY_TRACK_CACHE_MAX_ENTRIES=10`).
    - Parser `parseHistoryTrackPayload()` + `simplifyHistoryTrackPoints()` menyaring titik GPS invalid, mendekode status **ACC ON/OFF** (`parseAccStatus`), menghitung 100% KPI asli (jarak odometer/Haversine, durasi, kecepatan), mengekstrak 100% **Titik Berhenti (`stops`)** & **Pin Alarm Safety (`alarmPins`)** ketat 4 kategori (`DMS`, `ADAS`, `BSD` sebelum `DMS`, `OVERSPEED` `#19`) lengkap dengan URL media `/api/media/download`, lalu meringkas otomatis titik lurus padat ke maks. `HISTORY_TRACK_MAX_RENDER_POINTS=3000` (dengan remapping akurat `pointIndex`) agar playback di browser tetap 60 FPS.
    - Endpoint baru `GET /api/reports/history-track` dan `GET /api/reports/history-track/export.csv` (`minesafedrive-tracking-history-*.csv`, 100% white-label).
  - **Frontend (`web/src/components/reports/TrackingHistoryCard.tsx`, `HistoryPlaybackMap.tsx`, `ReportsFilterToolbar.tsx`, `ReportsView.tsx`, `DateTimeRangePicker.tsx`, `App.tsx`):**
    - Menambahkan sub-tab ke-4 **`Tracking History`** di dalam **Report & Analytics** dengan alur **explicit load** (memilih unit & periode tidak langsung auto-fetch; rute baru dimuat saat klik tombol **`Tampilkan Tracking`**), dukungan `maxRangeHours={24}` pada `DateTimeRangePicker` Custom (tanpa memicu loading screen sebelum klik **Terapkan**), serta 5 kartu KPI rute (Jarak Tempuh, Durasi Berkendara, Durasi Berhenti, Kecepatan Maks/Rata-rata, Alarm Safety).
    - Peta Leaflet **Route Playback** interaktif mendukung **Multi-Layer Custom GeoTIFF**, basemap switcher (Peta/Satelit/Dark), pewarnaan polyline **Zona Kecepatan** (`≤35` / `35–50` / `>50 km/h`) vs Solid, marker Start/End/Stop/Alarm, kontrol playback (`1×`–`16×`, scrubber, step, reset, *Ikuti Unit*), strip telemetri live (**Waktu WITA**, **Kecepatan**, **ACC ON/OFF**, **Arah**, **Jarak**, **Satelit**, **Koordinat**), grafik **Profil Kecepatan** sinkron klik-untuk-lompat, serta daftar interaktif **Titik Berhenti** & **Alarm Safety** (terhubung langsung ke `AlarmDetailDrawer`).
  - **Unit Tests (`tests/historyTracking.test.js`):** 6 test baru mencakup multipart builder, parser GPS invalid/stop/ACC/filter ketat 4 kategori alarm, pagination `endIndex + 1` + retry `401`, parallel pagination 65.000 rekaman + smart simplification remapping, guard 24 jam & kepemilikan IMEI, CSV white-label, serta verifikasi fixture nyata (total **63/63 PASS** across 15 suites).

---

## [2.12.0] — 2026-12-15
### Added
- **Generic Outbound Webhook Notifier (`MineSafeDrive → n8n / Make / Webhook Custom → WAHA / WhatsApp`):**
  - **`server/webhookNotifier.js`:** Engine pengiriman HTTP POST JSON *non-blocking* (antrean FIFO berbatas `WEBHOOK_MAX_QUEUE=100`, timeout `10s`, auto-retry 2× pada `5xx`/network error, jeda pacing `500ms`), default pemicu **Critical**, **Overspeed (`#19`)**, dan **Fatigue Escalation (`#657`/`#673`)**, deduplikasi persisten per `alarmKey`, cooldown anti-spam per `(akun + IMEI + eventCode)` (default 5 menit), penandatanganan opsional **HMAC-SHA256** (`X-MineSafeDrive-Signature`, `X-MineSafeDrive-Event`, `X-MineSafeDrive-Delivery`, `X-MineSafeDrive-Timestamp`), dukungan *Custom HTTP Headers* (mis. n8n Header Auth), validasi URL SSRF (selalu blokir cloud metadata `169.254.169.254`), serta **inline snapshot Base64** otomatis (menunggu maks. 8 detik cache foto MDVR siap lalu melampirkan `media.snapshotBase64` & `message.text` 100% white-label siap kirim ke WAHA `/api/sendImage` / `/api/sendText`).
  - **`server/workflowDb.js`:** Menambahkan tabel SQLite `webhook_settings` (terisolasi per akun login) dan `webhook_logs` (deduplikasi + audit log hingga 200 pengiriman terbaru per akun).
  - **`server/routes/webhookRoutes.js` & `server/index.js`:** Endpoint `GET/PUT /api/webhook/settings` (secret di-mask sebagai `hasSecret`), `POST /api/webhook/test`, `GET/DELETE /api/webhook/logs`, hook otomatis pada `ProductionBridge` per akun, serta metrik diagnostik `diagnostics.webhook` di `/api/health`.
  - **`web/src/components/WebhookSettingsModal.tsx` & `App.tsx`:** Tombol ikon **Webhook** pada header dashboard + modal 2-tab (**Konfigurasi** & **Log Pengiriman**) bertema *Real-Time Monitoring* lengkap dengan toggle pemicu, Cooldown, HMAC Secret, Custom Headers, pratinjau payload JSON n8n→WAHA, dan tombol **Kirim Tes Webhook**.
  - **Unit Tests (`tests/webhookNotifier.test.js`):** 4 test baru untuk validasi URL SSRF, evaluasi filter Critical/Overspeed/Escalation, pengiriman bertanda tangan HMAC + snapshot base64 + deduplikasi + cooldown, dan retry `502` pada `sendTestWebhook` (total **57/57 PASS** across 14 suites).

### Fixed
- **Dukungan HTTP `HEAD` pada Static SPA (`server/index.js`, `server/staticServer.js`):** Permintaan `HEAD /` (seperti `curl -I https://dashboard.msd.snctechnologies.com` atau uptime monitor eksternal) kini langsung mengembalikan `200 OK` tanpa body, tidak lagi jatuh ke auth guard API (`401`).

---

## [2.11.2] — 2026-12-15
### Added
- **Integrasi Skill Desain `ui-ux-pro-max` & Design System Master (`MASTER.md`):**
  - Memasang skill lokal **`.agents/skills/ui-ux-pro-max/`** (`SKILL.md`, dataset CSV offline, `references/`, `scripts/`) yang terdeteksi otomatis oleh Antigravity di workspace.
  - Menambahkan **[design-system/minesafedrive/MASTER.md](./design-system/minesafedrive/MASTER.md)** sebagai *Single Source of Truth* desain MineSafeDrive (profil *Incident Management + IoT Real-Time Monitoring + Data-Dense Analytics*, token warna semantik Dark/Light, tipografi tabular, skala spasi, dan checklist WCAG 2.2 AA).
- **Pengecualian Sub-Akun Teknis/Service dari Hierarki Pemilik (`MS06_IGNORED_OWNER_ACCOUNTS`):**
  - Menambahkan konfigurasi `MS06_IGNORED_OWNER_ACCOUNTS` di `server/config.js`, `.env.example`, dan `deploy/.env.production.example` (default: **`ftpadmin`**) serta parameter `options.ignoredAccounts` pada `parseAccountHierarchy()` di `server/ms06Client.js` dan `server/productionBridge.js`.
  - Sub-akun teknis seperti `ftpadmin` otomatis disembunyikan dari filter Akun Pemilik, section Grup Akun Fleet, badge pemilik, dan CSV tanpa menyembunyikan perangkatnya — memastikan `primaryOwner` tetap mencerminkan pemilik asli atau `<root> (Langsung)` (+ unit test baru di `tests/accountHierarchy.test.js`, total **53/53 PASS** across 13 suites).
  - Menambahkan catatan troubleshooting pemisahan akun FTP MS06 pada `SERVER_OPERATIONS_LINUX.md`.

### Changed
- **Retheme Penuh *Real-Time Monitoring* Berbasis Token Semantik (`ui-ux-pro-max`) & Aksesibilitas WCAG 2.2 AA Lintas Seluruh 30+ Komponen Frontend:**
  - **Single-Source-of-Truth Token (`web/src/index.css` + `web/index.html` + `reportUtils.ts`):** Memperluas `--msd-*` (Dark OLED Command Center `#060b14`/`#0c1322`/`#121c31` & Light Crisp Daylight Slate `#eef2f7`/`#ffffff`/`#f5f8fc`) dan mendaftarkannya via Tailwind CSS v4 `@theme inline` (`bg-canvas`, `bg-surface`, `bg-surface-elevated`, `bg-surface-subtle`, `bg-surface-glass`, `bg-scrim`, `border-line`, `border-line-strong`, `text-ink`, `text-ink-secondary`, `text-ink-muted`, status semantik `accent`/`live`/`warning`/`high`/`critical`, `shadow-card/elevated/modal`, `rounded-control/card/modal`, halo `.msd-dot-live`/`.msd-dot-critical`, global `focus-visible` ring, `touch-action: manipulation`, `@media (prefers-reduced-motion: reduce)`, `.msd-skip-link`, `.msd-grid-bg`, `.msd-safe-bottom`), serta menyelaraskan `buildChartTheme(darkMode)` 1:1 dengan token tersebut.
  - **Migrasi Komponen Satu Per Satu (Zero Regresi Bisnis):** Mengganti kelas hard-coded `bg-white`/`bg-slate-*`/`border-slate-*`/`text-slate-*` ke token semantik pada Shell & Navigasi (`App.tsx`), `LoginPage.tsx`, seluruh **Live Operations** (`LiveKpiStrip`, `LiveMapCard`, `FatigueEscalationBanner`, `FleetStatusPanel`, `LiveAlarmFeedPanel`, `BulkValidateModal`), **Streaming Wall** (`StreamingView`, `StreamUnitSidebar`, `StreamTileCard`), **Fleet View** (`FleetView`), seluruh **Reports & Analytics** (`ReportsFilterToolbar`, `ReportsKpiSection`, `SeverityAndEventCharts`, `DmsShiftAnalyticsCard`, `DailyAlarmTrendCard`, `SpeedAnalyticsCard`, `SafetyScorecardTable`, `AlarmDetailTableCard`, `TripReportCard`, `GeofenceReportCard`), serta seluruh **Shared Overlays & Controls** (`SelectDropdown`, `AlarmDetailDrawer`, `LiveVideoModal`, `CustomMapManagerModal`, `DateTimeRangePicker`, `ErrorBoundary`, `PwaInstallButton`).
  - **Aksesibilitas & Interaksi:** Menambahkan skip-link keyboard, `role="dialog" aria-modal="true"` pada seluruh modal/drawer, `aria-current="page"`, `aria-pressed` pada filter/toggle, `role="tablist"`/`aria-selected` pada 3 sub-tab laporan, `role="status"`/`role="alert"`, `aria-hidden="true"` pada ikon dekoratif, serta `font-mono tabular-nums` pada seluruh metrik telemetri.

---

## [2.11.1] — 2026-12-15 (`ea8f40b`)
### Added
- **Menu Baru `Streaming` — Multi-Device & Multi-Channel Live Video Wall (Hingga 16 Grid `4×4`):**
  - Menambahkan tab navigasi **`Streaming`** di header desktop dan bottom bar mobile (`App.tsx`) dengan `<ErrorBoundary>` per tab maupun per tile kamera, serta auto-cleanup seluruh koneksi WebSocket/MJPEG saat berpindah tab.
  - **Modularisasi Engine Reusable (`web/src/components/streaming/`):** Mengekstrak `useLiveStreamPlayer.ts` & `LiveStreamViewport.tsx` (dipakai bersama oleh `LiveVideoModal.tsx` dan `StreamTileCard.tsx`) dengan **Lazy `AudioContext`** (maks. 1 audio aktif saat 16 grid), **WebCodecs hardware-to-software fallback** (`prefer-hardware` → `no-preference`), dan *dense-mode delta-frame drop* (`decodeQueueSize > 3` di `3×3`/`4×4`).
  - **`StreamingView.tsx`, `StreamUnitSidebar.tsx`, & `StreamTileCard.tsx`:** Layout `1×1`, `2×2`, `3×3`, `4×4` (maks. **16 kamera serentak per akun**), dukungan **multi-channel dari unit yang sama** (klik pill `CH1..CHn` atau tombol `+N CH`), filter **Akun Pemilik** & pencarian unit, guard ketat **Online & `ACC ON`** per tile, **Exclusive Audio** (default mute, unmute 1 tile otomatis mute tile lain), tombol **Isi Otomatis**, **Jeda/Lanjut Semua**, **Hentikan Semua**, **Focus 1×1**, **Fullscreen**, **Snapshot PNG**, auto-pause terpusat saat tab disembunyikan `> 30 detik`, serta bar kuota server & total bandwidth (`∑ kbps`).
  - **Backend Capacity & Diagnostics (`server/config.js`, `server/liveStreamManager.js`, `server/routes/liveStreamRoutes.js`):** Menaikkan default kuota `LIVE_STREAM_MAX_PER_ACCOUNT=16`, `LIVE_STREAM_MAX_CONCURRENT=32`, `LIVE_STREAM_MAX_COMPAT_FFMPEG=2`; menambahkan kode error terstruktur (`ACC_OFF`, `OFFLINE`, `ACCOUNT_LIMIT_REACHED`, `GLOBAL_LIMIT_REACHED`, `COMPAT_LIMIT_REACHED`); serta memperkaya `GET /api/live-stream/status` (+ unit test baru di `tests/liveStreamManager.test.js`, total **52/52 PASS** across 13 suites).

### Changed
- **Upgrade Infrastruktur Server Staging/Dev (`meitrack-dashboard` / `203.80.15.7`):** RAM VM ditingkatkan dari `1.6 GiB` → **`8 GiB`**, PM2 `--max-memory-restart 2G`, integrasi domain **`https://dashboard.msd.snctechnologies.com`** via **Nginx Reverse Proxy + Let's Encrypt HTTPS** (`HOST=127.0.0.1`, `LOGIN_TRUST_PROXY=true`, port `4000` ditutup di UFW), mengaktifkan penuh WebCodecs Zero-Transcode (16 grid + suara AAC-LC), PWA Install, & OS Notification; seluruh dokumen deployment (`DEPLOYMENT_PHASE_DEV.md`, `SERVER_OPERATIONS_LINUX.md`, `DEVELOPER_DOCUMENTATION.md`, `README.md`) diselaraskan.
- **Penempatan Tombol Install App PWA (`App.tsx`):** Menghapus `PwaInstallButton` dari header dashboard utama sehingga tombol **Install App** hanya ditampilkan di halaman login (`LoginPage.tsx`) agar header operasional lebih ringkas.
- **Penyederhanaan Kontrol Live Player (`LiveVideoModal.tsx`):** Menghapus countdown timer 5 menit (`+5m`) dan menyederhanakan label kualitas `SD · Hemat Kuota` menjadi **`SD`**.

### Fixed
- **Audio Tidak Keluar Saat Unmute di Multi-Video Streaming (`useLiveStreamPlayer.ts` & `StreamTileCard.tsx`):** Memperbaiki `GainNode` yang sebelumnya terkunci di volume `0` saat tile awal-muted di-unmute, menyinkronkan ulang `SET_AUDIO: true` pada `ws.onopen` bila user unmute saat masih `CONNECTING`, menambahkan fallback `AudioSpecificConfig` AAC-LC 8 kHz mono (`0x15 0x88`), serta menangani resume `AudioContext` bila tersuspend kebijakan autoplay browser.
- **Stabilitas Channel/Kualitas Live Streaming Saat Polling 15s (`useLiveStreamPlayer.ts` & `LiveVideoModal.tsx`):** Menstabilkan dependensi `useMemo`/`useEffect` berbasis field primitif (`device?.imei`, `device?.channels`, `device?.channelCount`) agar pembaruan objek `device` dari polling/SSE `fleet_update` setiap 15 detik tidak mereset pilihan channel (`CH2/CH3` → `CH1`), kualitas (`HD` → `SD`), maupun status audio.

---

## [2.11.0] — 2026-12-15 (`2ee2d74`)
### Added
- **Native Live Video & Audio Streaming MDVR Efisien (Zero-Transcode WebCodecs + Single-Flight Sharing + Auto-Fallback MJPEG):**
  - **`server/liveStreamManager.js` & `server/routes/liveStreamRoutes.js`:** BFF WebSocket proxy (`/api/live-stream/ws`) ke DVR Media Server (`wss://<host>:34011/2/<imei>/<ch>/0/1/0/1/0/2/0`) dengan validasi sesi `ms06_sid`, kepemilikan IMEI (`403`), serta **guard ketat `online && accOn === true`** (`409 Conflict` bila unit offline atau `ACC OFF`/`unknown` di WS upgrade & fallback MJPEG), perintah in-band **`SWITCH_BITRATE` (`0=HD`/`1=SD`)** dan **`SWITCH_AUDIO` (`1=ON`/`0=OFF`)** berbasis *reference-count* penonton audio, **Single-Flight Stream Sharing** (1 stream MDVR dibagikan ke banyak penonton — kuota SIM tetap 1×), *GOP + Video/Audio Config cache replay* untuk late-joiner, auto-stop segera setelah penonton terakhir keluar, stall watchdog 20s, kuota per akun `LIVE_STREAM_MAX_PER_ACCOUNT=3` (*anti noisy-neighbor*) & batas global `LIVE_STREAM_MAX_CONCURRENT=6`, serta fallback `/api/live-stream/mjpeg` (`10 FPS`, maks. `LIVE_STREAM_MAX_COMPAT_FFMPEG=1`) yang berbagi koneksi upstream yang sama.
  - **`web/src/components/LiveVideoModal.tsx`:** Player live native MineSafeDrive menggunakan **WebCodecs (`VideoDecoder` + `AudioDecoder` + Web Audio API)** untuk dekoding **H.265/HEVC (`hvc1`) / H.264 (`avc1`)** serta audio **AAC-LC (`mp4a.40.2`, parsing `AudioSpecificConfig` 2 byte)** tanpa FFmpeg di server, dengan **auto-fallback otomatis ke MJPEG** pada browser non-HTTPS atau tanpa dekoder HEVC; dilengkapi default **SD (Sub-Stream)** + toggle **HD** terkonfirmasi, tombol **Suara ON / Mute**, pemilihan channel, auto-pause tab background `> 30 detik`, **auto-stop otomatis bila `ACC` berubah menjadi `OFF` di tengah streaming**, live FPS/bitrate/codec/audio/viewers badge, snapshot PNG, dan fullscreen.
  - Tombol **Live** on-demand (hanya aktif untuk unit **online & `ACC ON`**; otomatis nonaktif dengan tooltip saat `ACC OFF`) terintegrasi di **Fleet Status Panel** (*Live Operations*), **Alarm Detail Drawer**, dan **Fleet Devices** (Grid & Tabel).
  - Metrik `diagnostics.liveStreams` pada `GET /api/health`, graceful shutdown `liveStreamManager.stopAll()`, Vite dev proxy `ws: true`, konfigurasi WebSocket upgrade di `deploy/nginx-minesafedrive.conf`, serta 5 unit test baru di `tests/liveStreamManager.test.js` (termasuk verifikasi penolakan `409 Conflict` saat `ACC OFF`).
- **Indikator Status ACC (Ignition ON/OFF) di Fleet View & Live Fleet Map:**
  - Parser resmi `parseAccStatus()` di `server/ms06Client.js` yang mendekode **Bit 9 (`0x0200`)** dari 16-bit hex `lastLoc.trackerState` (`"0000"` = `ACC OFF`, `"0200"` = `ACC ON`) dan mengekspos `accOn` & `trackerState` pada setiap perangkat armada (+ unit test di `tests/ms06Client.test.js`, total **51/51** automated tests lulus across 13 suites).
  - Menampilkan badge **`ACC ON` / `ACC OFF`** pada **Fleet Devices** (kartu Grid & kolom khusus `ACC` pada Tabel, baik mode Grup Akun maupun flat) serta pada **Popup/Tooltip Live Fleet Map** yang otomatis terbuka saat unit dipilih.
- Menambahkan **ADR-016** di `ARCHITECTURE_DECISIONS.md` serta menyelaraskan `DEVELOPER_DOCUMENTATION.md`, `PRD.md`, `.env.example`, dan `README.md` ke baseline **v2.11**.

---

## [2.10.2] — 2026-12-14 (`46c7718`)
### Added
- **Dokumentasi & Artefak Fase Deployment (Proxmox VE — Dev & Production Blueprint):**
  - Menambahkan **[DEPLOYMENT_PHASE_DEV.md](./DEPLOYMENT_PHASE_DEV.md)** sebagai dokumentasi resmi fase deployment server development aktual di Proxmox VE (`meitrack-dashboard`, Ubuntu 26.04.1 LTS, 4 vCPU, 1.6 GB RAM + 2 GB Swap, 23 GB disk, Node.js `v22.22.1`, PM2 `fork` mode `--max-memory-restart 900M`, UFW, serta tuning `.env` low-RAM & retensi `[DEV ONLY]` 1 hari).
  - Menambahkan **[DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md)** (panduan lengkap Ubuntu LTS + Proxmox VE + PM2 + Nginx + Let's Encrypt HTTPS) beserta paket konfigurasi siap pakai di `deploy/`: `ecosystem.config.cjs`, `nginx-minesafedrive.conf`, `.env.production.example`, `backup-minesafedrive.sh`, dan `deploy-update.sh`.
  - Menyelaraskan `DEVELOPER_DOCUMENTATION.md` dan `README.md`.

---

## [2.10.1] — 2026-12-14 (`ed12b4e`)
### Fixed
- **Mengatasi Error Intermiten `MS06_TIMEOUT: /openapi/api/Login` (`502`) Saat Login (`server/ms06Client.js`, `server/sessionManager.js`, `server/config.js`):**
  - Menggunakan dedicated `http.Agent` / `https.Agent` dengan **`keepAlive: false`**, header `Connection: close`, dan **`family: 4` (IPv4)** agar tidak pernah me-reuse *half-open keep-alive socket* dari `globalAgent` Node.js yang telah di-drop NAT/firewall.
  - Menambahkan *hard overall deadline timer* pada `_request()` (mencakup DNS + TLS handshake + transfer body) serta **Auto-Retry Cerdas** pada `ensureToken()` dan `ensureWebAuth()` hingga `MS06_LOGIN_MAX_RETRIES=3` (`10s → 10s → 15s`, backoff `400ms → 800ms`) khusus untuk error jaringan/timeout sementara (`isTransientTransportError()`), dengan gagal instan tanpa retry untuk salah kredensial (`MS06_LOGIN_FAILED`) maupun error sertifikat TLS.
  - Menambahkan log terstruktur (`MS06 login transient error, retrying`, `MS06 login succeeded after retry`, serta `userId` & `code` pada `Auth upstream error`), variabel `.env` (`MS06_LOGIN_TIMEOUT_MS`, `MS06_LOGIN_MAX_RETRIES`), serta 4 skenario unit test baru di `tests/ms06Client.test.js` (total **45/45** automated tests lulus).
  - Mendokumentasikan arsitektur & *reasoning* mekanisme ini pada **ADR-015** (`ARCHITECTURE_DECISIONS.md`) serta menyelaraskan `DEVELOPER_DOCUMENTATION.md`, `PRD.md`, `.env.example`, dan `README.md`.

---

## [2.10.0] — 2026-12-13 (`d4b65cd`)
### Added
- **GeoFence In/Out Area Report (`GET /Report/Geofence/InOutArea` → `/api/reports/geofence` & `/api/reports/geofence/export.csv`):**
  - Parser & merger resmi `parseGeofenceReportPayload()`, `mergeGeofenceReportChunks()`, dan `Ms06Client.getGeofenceReport()` di `server/ms06Client.js` (wajib query `account=<userId>`, IMEI batching `30`, auto-chunking ≤ 6 hari hingga 31 hari, *adaptive split-on-timeout* hingga 12 jam, toleran quirk `message: "falied"` dan `in_out_area_sum` bertipe string).
  - `ProductionBridge.fetchGeofenceReportForRange()` di `server/productionBridge.js` dengan hard cap 31 hari, in-flight deduplication (`inFlightGeofenceQueries`), bounded `geofenceQueryCache`, filter `owner`/`imei`, serta filter `areaName` instan dari cache tanpa memanggil ulang upstream (tetap mempertahankan `areaOptions` lengkap).
  - `buildGeofenceReportCsv()` di `server/reportsEngine.js` (UTF-8 BOM, 100% white-label `minesafedrive-geofence-report-*.csv`, lengkap dengan link Google Maps lokasi masuk/keluar).
  - **Sub-Tab ke-3 di `Reports & Analytics` (`Safety & Alarm Report` | `Trip Report` | `GeoFence Report`):** komponen baru `GeofenceReportCard.tsx` menampilkan **4 Kartu KPI** (*Total Masuk / Keluar*, *Unit Aktif GeoFence*, *Area Terpantau*, *Total Durasi di Area*), grafik horizontal **Aktivitas per Area GeoFence** (klik-untuk-filter area), tabel *sortable* **Ringkasan Unit × Area**, tabel kronologis **Riwayat Masuk / Keluar** (terpaginasi 50/halaman + link Google Maps), dropdown filter **Semua Area GeoFence** di `ReportsFilterToolbar.tsx`, Export GeoFence CSV, dan dukungan Print/PDF penuh (`#sec-geofence-summary` & `#sec-geofence-events`).
  - Konfigurasi `.env` baru (`MS06_GEOFENCE_CHUNK_DAYS`, `MS06_GEOFENCE_CONCURRENCY`, `MS06_GEOFENCE_TIMEOUT_MS`, `MS06_GEOFENCE_DETAIL_LIMIT`, `MS06_GEOFENCE_IMEI_BATCH_SIZE`) dan 4 skenario uji baru di `tests/geofenceReport.test.js` (total **41/41** automated tests lulus across 12 suites).
- Menambahkan **ADR-014** di `ARCHITECTURE_DECISIONS.md` serta menyelaraskan `DEVELOPER_DOCUMENTATION.md`, `PRD.md`, dan `README.md` ke baseline **v2.10**.

---

## [2.9.1] — 2026-12-13 (`2c16745`)
### Added
- **Scatter Plot / Bubble Chart Keselamatan Kecepatan Armada (`TripReportCard.tsx`) Siap Skala 100+ Unit:**
  - Mengganti bar chart Trip Report menjadi **Scatter / Bubble Chart** (*Sumbu X: Durasi Mengemudi jam*, *Sumbu Y: Total Jarak km*, *Ukuran bubble: Jumlah Trip*, *Warna: Akun Pemilik / Jenis Armada*).
  - **Garis Diagonal Batas Kecepatan Tambang (`35 km/h` & `50 km/h`)** otomatis mengikuti skala domain grafik, dengan klasifikasi keselamatan: **Safe Driving (`≤ 35 km/h`)**, **Normal (`35–50 km/h`)**, dan **High Speed (`≥ 50 km/h`)**.
  - **Kontrol Skala 100+ Unit:** 3 Pill Zona Kecepatan interaktif (*Safe Driving ≤35*, *Normal 35–50*, *High Speed ≥50*), mode tampilan grafik (`Semua` / `High Speed ≥50` / `Top 25`), pengurutan render bubble terbesar di belakang + ukuran/opacity adaptif (*anti-overlap*), label otomatis saat `≤ 25` unit, serta toggle **Fokus Armada Normal** untuk mencegah distorsi skala akibat 1 outlier jarak ekstrem.
- **Backend Skala 100+ Unit & Percepatan Query Trip Report:**
  - **Completed-Day SQLite Cache (`trip_daily_cache` di `server/workflowDb.js` + `decomposeRangeByCompletedDays()` di `server/productionBridge.js`):** menyimpan ringkasan trip harian untuk hari yang sudah selesai (`>= 15` menit lewat `23:59:59` lokal, termasuk *negative cache* unit 0-trip + auto-prune 45 hari) sehingga query ulang rentang 7–31 hari berjalan instan.
  - **IMEI Batching (`MS06_TRIP_IMEI_BATCH_SIZE=30`)** dan **Adaptive Split-on-Timeout** di `server/ms06Client.js` (chunk ringan 2 hari, timeout 60s, `limit=1` tanpa overhead `Trip.Detail`).
  - Penambahan 3 skenario uji baru di `tests/tripReport.test.js` (total **37/37** automated tests lulus).

### Changed
- Menghilangkan pemrosesan & sub-tabel `Trip.Detail` pada Trip Report agar fokus pada 5 metrik utama dengan payload & waktu respon MS06 jauh lebih ringan, serta menambahkan log durasi terstruktur (`Trip report fetched`).

---

## [2.9.0] — 2026-12-13 (`fdc2f39`)
### Added
- **Trip Report Armada (`GET /Report/Base/Trip` → `/api/reports/trips` & `/api/reports/trips/export.csv`):**
  - Parser resmi `parseHmsToSeconds()`, `formatSecondsToHms()`, `parseTripReportPayload()`, `mergeTripReportChunks()`, serta `Ms06Client.getTripReport()` di `server/ms06Client.js` (auto-chunking ≤ 6 hari hingga 31 hari, concurrency 2, timeout 45s, toleran terhadap quirk `message: "falied"` dan pencocokan unit via `monitor_object`).
  - `ProductionBridge.fetchTripReportForRange()` di `server/productionBridge.js` dengan validasi maks. 31 hari, in-flight deduplication (`inFlightTripQueries`), bounded `tripQueryCache`, filter `owner`/`imei`, dan pengayaan `imei`/`ownerAccounts`/`primaryOwner`.
  - `buildTripReportCsv()` di `server/reportsEngine.js` (white-label `minesafedrive-trip-report-*.csv`, UTF-8 BOM).
  - **Sub-Tab di `Reports & Analytics` (`Safety & Alarm Report` | `Trip Report`):** komponen baru `TripReportCard.tsx` menampilkan **5 Kartu KPI** (*Trip Count*, *Total Mileage km*, *Driving Duration*, *Average Speed*, *Max Speed*), grafik perbandingan *Mileage & Trip Count per Unit*, tabel per unit *sortable* dengan **expandable rincian perjalanan** (`Trip.Detail` + link Google Maps), Export Trip CSV, dan dukungan Print/PDF penuh (`#sec-trip-table`).
  - Unit test baru `tests/tripReport.test.js` (total **34/34** automated tests lulus across 11 suites).
- **Dukungan `CARTO_API_KEY` untuk Basemap Dark (`FleetMap.tsx`):**
  - Konfigurasi `CARTO_API_KEY` di `.env` (diteruskan melalui `/api/auth/me` & `/api/auth/login` khusus sesi terautentikasi) menggunakan CARTO Raster Dark (`rastertiles/dark_all/{z}/{x}/{y}.png?key=...`).
  - **Auto-Fallback Gratis Tanpa API Key:** Jika `CARTO_API_KEY` kosong, layer Dark otomatis menggunakan **Esri World Dark Gray Canvas** (`World_Dark_Gray_Base` + `World_Dark_Gray_Reference`) sehingga tidak pernah menampilkan watermark `API KEY REQUIRED`.
- Menambahkan **ADR-013** di `ARCHITECTURE_DECISIONS.md` serta roadmap *Digital Twin 2.5D/3D* & *Monitoring Kuota SIM/GSM* di `DEVELOPER_DOCUMENTATION.md` dan `PRD.md`.

### Changed
- Memperbarui `DEVELOPER_DOCUMENTATION.md`, `PRD.md`, dan `README.md` ke baseline **v2.9**.

---

## [2.8.1] — 2026-12-13 (`2f9b703`)
### Changed
- **Kalibrasi Pemetaan Severity Alarm (`server/ms06Client.js`):**
  - `#650` (`PEDESTRIAN_COLLISION` / ADAS PCW): `critical` → **`high`**
  - `#670` (`BSD_BEHIND` / BSD Belakang): `critical` → **`high`**
  - `#651` (`LANE_DEPARTURE_LEFT` / ADAS LDW Kiri): `high` → **`medium`**
  - `#652` (`LANE_DEPARTURE_RIGHT` / ADAS LDW Kanan): `high` → **`medium`**
  - `#656` (`SMOKING` / DMS Merokok): `medium` → **`low`**
  - `#669` (`BSD_FRONT` / BSD Depan): `medium` → **`low`**
- Menyelaraskan seluruh dokumen proyek (`PRD.md`, `ARCHITECTURE_DECISIONS.md`, `DEVELOPER_DOCUMENTATION.md`, `README.md`, `CHANGELOG.md`) ke baseline **v2.8**.

### Added
- Menambahkan unit test `getAlarmSeverity maps all active safety alarms accurately` di `tests/ms06Client.test.js` (total **30/30** automated tests lulus).

---

## [2.8.0] — 2026-12-13 (`310cc8b`)
### Added
- **Custom Modern Dropdown (`SelectDropdown.tsx`):** Mengganti seluruh **16 `<select>` native** di platform (`FleetStatusPanel`, `LiveAlarmFeedPanel`, `ReportsFilterToolbar`, `FleetView`, dan pemilih jam/menit `DateTimeRangePicker`) dengan komponen popover modern berbasis `ReactDOM.createPortal` (`z-[55]`), auto-flip vertikal & clamp horizontal, animasi `.animate-dropdown-in`, *active-state highlight* + tombol quick-clear (`×`), indikator dot warna & pill badge, indentasi hierarki akun pemilik, pencarian otomatis (≥ 8 opsi, ramah perangkat sentuh), serta navigasi keyboard penuh (`↑`/`↓`/`Home`/`End`/`Enter`/`Esc`).
- **Info Pemilik Akun di `AlarmDetailDrawer.tsx`:** Menampilkan baris `Pemilik:` beserta badge akun pemilik (mendukung unit *multi-owner*) langsung di header drawer agar selalu terlihat selama inspeksi & *Review Mode*.
- **Dokumen Keputusan Arsitektur (`ARCHITECTURE_DECISIONS.md`):** Catatan resmi ADR-001 s.d. ADR-012 (termasuk reasoning *Rolling 24 Jam* di Live Operation, keamanan, guardrails, dan keputusan UI/UX).
- **Product Requirements Document (`PRD.md`):** Spesifikasi lengkap produk, aturan bisnis wajib (*domain invariants*), kebutuhan fungsional `FR-01..FR-12`, non-fungsional `NFR-01..NFR-06`, dan *Acceptance Criteria* baseline.

### Changed
- **Penyederhanaan Preset Periode Reports:** Menghapus preset `3 Hari`, `7 Hari`, `14 Hari`, dan `30 Hari` dari `ReportsFilterToolbar.tsx` & `reportUtils.ts`, menyisakan **`Hari Ini`**, **`24 Jam`**, dan **`Custom`** (tetap mendukung rentang hingga 31 hari via auto-chunking).
- Memperbarui `DEVELOPER_DOCUMENTATION.md` dengan referensi `SelectDropdown.tsx`, `ARCHITECTURE_DECISIONS.md`, `PRD.md`, dan pembaruan Reports.

### Fixed
- **Kontras Label Grafik Reports di Mode Gelap:** Menambahkan explicit `fill` pada `<Bar>` ber-`<Cell>` (*Distribusi Jenis Alarm* & *Average Speed Armada Per Unit*), `fill="#ef4444" fillOpacity={0.32}` pada *Kejadian Overspeed*, serta `tooltipLabelStyle`, `tooltipItemStyle`, `legendStyle`, dan `cursorFill` pada `ChartTheme` agar tidak ada label hitam/samar di Dark Mode.
- **Metadata Pemilik pada `ProductionBridge.findAlarmByKey()`:** Membungkus hasil `findAlarmByKey()` dengan `attachOwnerMeta()` agar badge pemilik akun pada `AlarmDetailDrawer` tetap utuh setelah aksi validasi (True/False) atau update status pada alarm historis dari cache.

---

## [2.7.0] — 2026-12-13 (`8893428`)
### Added
- **Pengelompokan & Filter Device Berdasarkan Akun Pemilik (`GET /User/GetSimpleUser?sAccouont=<sssid>`):**
  - Parser hierarki akun & device `parseAccountHierarchy()` serta klien `getSimpleUserTree()` di `server/ms06Client.js` (dengan deduplikasi IMEI otomatis, dukungan *multi-owner / many-to-many* via `ownerAccounts[]` & `primaryOwner`, pemfilteran akun kosong, dan isolasi unit langsung di root).
  - Data `accountGroups` realtime (dengan jumlah unit & status `onlineCount`) pada `GET /api/fleet`, serta dukungan filter `owner` pada `/api/alarms`, `/api/reports/summary`, `/api/reports/export.csv` (termasuk kolom **`Akun Pemilik`** di CSV), `/api/alarms/bulk-acknowledge`, dan `/api/alarms/bulk-validate`.
  - **Live Operations:** Selector **Akun Pemilik** pada `FleetStatusPanel` yang menyaring serentak daftar unit, *Live Map*, *Alarm Feed*, dan cakupan *Bulk ACK / Validasi*, plus badge akun pemilik per unit.
  - **Reports & Analytics:** Dropdown **Semua Akun Pemilik** di `ReportsFilterToolbar` (otomatis menyaring dropdown unit, seluruh KPI, Chart, *Safety Scorecard*, Export CSV, & Print/PDF) serta badge pemilik di `SafetyScorecardTable`.
  - **Fleet Devices:** Filter **Akun Pemilik**, toggle **Grup Akun** (tampilan terkelompok per pemilik pada mode Grid maupun Tabel + tombol *Fokus Akun*), dan kolom/badge **Akun Pemilik**.
  - Unit test baru `tests/accountHierarchy.test.js` (total **29/29** automated tests lulus).
- Menambahkan berkas `CHANGELOG.md` di root proyek.

### Changed
- Memperbarui `DEVELOPER_DOCUMENTATION.md` ke **v2.7**.

---

## [2.6.1] — 2026-12-13 (`c2f8991`)
### Changed
- **Hybrid Fluid-with-Guardrail Responsive Layout:**
  - Container header & `<main>` di `App.tsx` diubah dari `max-w-[1600px]` menjadi `w-full max-w-[2400px]` agar tampilan melebar penuh saat browser di-zoom out atau pada monitor 2K/4K tanpa melar ekstrem di ultrawide (halaman `LoginPage` tetap proporsional `max-w-6xl`).
  - Tinggi kolom kiri & kanan di *Live Operations* menggunakan tinggi dinamis `xl:h-[calc(100vh-225px)] xl:min-h-[760px]` dengan tinggi peta responsif `h-80 xl:h-[38vh] xl:min-h-[320px] xl:max-h-[540px]`.
- **Optimasi Export PDF / Print (`Reports & Analytics`):**
  - Menyembunyikan **Tabel Laporan Alarm Detail** (`#sec-table`) saat Print / Export PDF (`no-print`), sambil tetap menampilkannya normal di layar browser.
  - Membuka penuh seluruh baris unit pada **Safety Scorecard Armada** (`#sec-scorecard`) saat cetak (`print:max-h-none`, `print:overflow-visible`, `thead` berulang per halaman dengan `table-header-group`, dan `break-inside: avoid` per baris).
- **Urutan & Default Reports:**
  - Memindahkan **Safety Scorecard Armada** tepat setelah **Average Speed Armada & Deteksi Overspeed** (termasuk urutan Quick-Jump bar).
  - Menjadikan mode **Tren Harian** (`'daily'`) sebagai tampilan default pada grafik *Average Speed Armada & Deteksi Overspeed*.

---

## [2.6.0] — 2026-12-13 (`faa5e3b`)
### Added
- **Dukungan Penuh Rentang Historis > 7 Hari (`14 Hari`, `30 Hari`, & `Custom` maks. `31 Hari`) + 4 Guardrail Stabilitas:**
  - Auto-chunking per potongan **≤ 6 hari** (`splitDateRange`) dengan concurrency terbatas (`MS06_HISTORY_CONCURRENCY=2`), timeout historis `45 detik` (`MS06_HISTORY_TIMEOUT_MS=45000`), dan deduplikasi lintas jendela pada `getHistoryAlarms()` & `getValidatedAlarmsFromReport()`.
  - *In-flight deduplication* (`inFlightRangeQueries`) di `ProductionBridge.fetchAlarmsForRange()` untuk menghilangkan panggilan upstream ganda dari `Promise.all([getReportSummary, getAlarms])`.
  - Pembatasan RAM `queryCache` (TTL `2 menit`, maks. `10` entri, maks. total `100.000` alarm dengan eviksi FIFO otomatis).
  - Hard cap maksimal **31 hari** di backend (`HTTP 400`) maupun kalender `DateTimeRangePicker.tsx` (peringatan inline & disable tombol *Terapkan*).
  - Unit test baru `tests/historyRangeGuardrails.test.js` dan konfigurasi baru di `.env.example`.

### Changed
- **Penyelarasan Card Critical Alarm dengan Card Overspeed (Live Operations):**
  - Angka utama card **Critical Alarm** kini menampilkan total 24 jam (`summary.critical`) dengan sub-label `{open} open · {ditangani} ditangani`, dan klik card langsung memfilter seluruh alarm `severity === 'critical'` agar angka KPI selalu 100% konsisten dengan Alarm Feed.

---

## [2.5.0] — 2026-12-13 (`6022b6e`)
### Changed
- **Penyelesaian Fase 3 (Maintainability) — Modularisasi Frontend Besar (Zero UI/Behavior Regression):**
  - Memecah `LiveOperationsView.tsx` (`1.299` → `~395` baris) menjadi 6 sub-komponen di `web/src/components/live/` (`FatigueEscalationBanner`, `LiveKpiStrip`, `LiveAlarmFeedPanel`, `LiveMapCard`, `FleetStatusPanel`, `BulkValidateModal`).
  - Memecah `ReportsView.tsx` (`1.638` → `~376` baris) menjadi 8 sub-komponen & 1 modul helper di `web/src/components/reports/` (`reportUtils`, `ReportsFilterToolbar`, `ReportsKpiSection`, `DmsShiftAnalyticsCard`, `SeverityAndEventCharts`, `SafetyScorecardTable`, `DailyAlarmTrendCard`, `SpeedAnalyticsCard`, `AlarmDetailTableCard`).

---

## [2.4.0] — 2026-12-13 (`80f25a9`)
### Added
- **Fase 1–3 Production Hardening (Stable, Maintainable & Debuggable):**
  - **Stability:** Shared reference-counted `ProductionBridge` per akun (`userId`) dengan security invariant verifikasi password di setiap login; `MediaTranscoder` bounded-concurrency FFmpeg queue (`maxConcurrent=2`) + single-flight deduplication + timeout kill guard; LRU Tile Cache Quota Pruner pada `CustomMapEngine` (`1024 MB` / `25.000` file); global `uncaughtException` / `unhandledRejection` crash guards & graceful shutdown idempoten; serta React `ErrorBoundary` di root & per-tab.
  - **Debuggability:** Structured Logger (`server/logger.js` mode `pretty`/`json` + rotasi file harian opsional via `LOG_DIR` + redaksi otomatis `password`/`token`/`cookie`/`sid`), end-to-end `X-Request-Id` correlation (`server/httpUtils.js` + `web/src/api.ts`), dan blok `diagnostics` pada `GET /api/health`.
  - **Maintainability & Testing:** Memecah monolit `server/index.js` (`2.788` → `~280` baris) ke `config.js`, `logger.js`, `httpUtils.js`, `mediaTranscoder.js`, `reportsEngine.js`, `productionBridge.js`, `staticServer.js`, dan `server/routes/*` (6 file route), serta membangun Automated Test Suite (`npm test` berbasis built-in `node:test`, 8 suite / 23 skenario awal).

---

## [2.3.0] — 2026-12-13 (`da6d024`, `7465ac6`)
### Changed
- **100% White-Label Antarmuka User `MineSafeDrive`:**
  - Membersihkan seluruh teks upstream `MS06` / `Meitrack` dari UI user, manifest PWA, pesan error API, serta nama file & kolom CSV (`minesafedrive-alarm-report-*.csv`, kolom `Synced At`).
  - Menghilangkan tampilan URL server upstream dari `LoginPage.tsx` dan tooltip header.

### Security
- Menambahkan **Anti-DDoS & Anti-Brute-Force Login Shield** (`server/loginRateLimiter.js`) pada `POST /api/auth/login`: Real-IP extraction (`cf-connecting-ip`, `x-forwarded-for`), batas payload `4 KB` & Slowloris timeout `8 detik`, concurrency cap per-IP & global, sliding-window rate limit + circuit breaker global, progressive lockout per `(IP + akun)` & anti password-spraying, serta memory-safe auto-pruning.

---

## [2.2.0] — 2026-12-12 (`7755686`)
### Added
- **Rebranding Penuh `MineSafeDrive`:** Aset logo, favicon, dual-mode wordmark Light/Dark, dan tata letak split-screen proporsional `LoginPage.tsx`.
- **Progressive Web App (PWA):** `manifest.webmanifest`, Service Worker `sw.js` (bypass `/api/*` & `/sounds/*`, dukungan `notificationclick`), dan `PwaInstallButton.tsx` (Desktop, Android, & panduan iOS).
- **Sistem Loading 2-Tier:** `BrandPendulumLoader.tsx` (simulasi fisika 3-DOF Mechanical Triple Pendulum canvas `740×740` 1:1 berlogo MineSafeDrive via `FullScreenLoader` Portal tanpa kotak pembatas) + `react-loading-indicators` untuk loader inline.
- **Custom Audio Notifikasi Popup:** Hot-swappable audio per severity (`critical`, `high`, `medium`, `low`) melalui `/sounds/manifest.json` & `/sounds/:filename` + fallback Web Audio synth.
- **Mobile Realtime Notification Hardening:** Fallback polling `knownAlarmKeysRef`, auto-reconnect SSE saat `visibilitychange`/`online`, banner mobile atas `z-[60]`, haptic vibration, mobile audio unlock, notifikasi sistem OS, serta SSE `flushHeaders()` + padding 2 KB + heartbeat 10 detik.

---

## [2.1.0] — 2026-12-12 (`da32a03`)
### Added
- **UI/UX Redesign Menyeluruh:** Tipografi `Plus Jakarta Sans` & `JetBrains Mono` (`tabular-nums`), 6 KPI card sejajar di Live Operations (termasuk card **Overspeed**), `DateTimeRangePicker` kalender + jam/menit interaktif, `SignalBars`, toast aksi `sonner`, dan Review Mode (`T`/`F`/Auto-Next) pada `AlarmDetailDrawer`.
- **Analitik Lanjutan:** *Tren Agregat Alarm Harian*, *Average Speed Armada & Deteksi Overspeed*, *Analitik Jam Rawan DMS & Shift Siang vs Malam (UTC+8)*, dan *High Risk Fatigue Escalation* (`#657`/`#673` ≥ 2 dalam 30 menit, mengecualikan `false_alarm`).
- **Pemetaan Jaringan Resmi & Status Online Akurat:** Integrasi `POST /Location/GetAllLastLocations` untuk status online/offline dan pemetaan resmi `Jaringan / Signal` (`0: No network`, `1: Mobile network`, `2: WIFI`, `3: Ethernet`).

### Fixed
- Invarian konsistensi angka KPI ↔ Alarm Feed ↔ Reports, isolasi blocking load vs silent SSE refresh di `ReportsView.tsx`, serta penghindaran React Fragment di dalam Recharts `<LineChart>`.

---

## [2.0.0] — 2026-12-12 (`8a00b2a`)
### Added
- **Rilis Awal Platform:** Node.js BFF + SQLite (`node:sqlite` WAL) + React 19 / TypeScript / Vite 6 / Tailwind CSS v4 SPA.
- Autentikasi multi-account, sinkronisasi alarm 4 kategori (`DMS`, `ADAS`, `BSD`, `OVERSPEED`), validasi alarm 2 arah (`True`/`False` + bulk validate), proxy media foto/video MDVR (dengan delayed upload prefetch & FFmpeg transcode), Live Fleet Map (Leaflet), Multi-Layer Custom GeoTIFF / COG (8 MB chunked upload + dynamic XYZ PNG tile engine `v2`), Export CSV, dan `[DEV ONLY]` Auto-Cleanup Cache Media (1 hari selama tahap development).
