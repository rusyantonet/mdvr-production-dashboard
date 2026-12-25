# MineSafeDrive — Product Requirements Document (PRD)

> **Nama Produk:** **MineSafeDrive** — Fleet Safety & Fatigue Monitoring Command Center  
> **Versi Spesifikasi:** 2.13 (Baseline Produksi Lengkap)  
> **Tanggal Pembaruan:** 2026-12-15  
> **Status:** Implemented & Verified Baseline  
> **Dokumen Pendamping:** [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md) · [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md) · [CHANGELOG.md](./CHANGELOG.md)

---

## 1. Ringkasan Eksekutif & Visi Produk

### 1.1 Latar Belakang & Tujuan
**MineSafeDrive** adalah platform web *control room* keselamatan armada pertambangan (*Fleet Safety & Fatigue Monitoring*) yang beroperasi **24/7** di Desktop, Mobile, dan sebagai aplikasi **PWA (installable)**. Platform ini berperan sebagai antarmuka operasional modern (*Backend-for-Frontend + SPA*) di atas sistem telematika MDVR produksi (Meitrack MS06) untuk:
1. Memantau pelanggaran keselamatan kritis (**DMS, ADAS, BSD, Overspeed**) secara realtime dengan bukti foto/video MDVR.
2. Mendeteksi risiko **Fatigue Berulang (*High Risk Fatigue Escalation*)** secara otomatis agar intervensi keselamatan dapat dilakukan sebelum kecelakaan terjadi.
3. Menyediakan alur kerja **Validasi Alarm 2 Arah (True Alarm / False Alarm)** yang cepat bagi dispatcher dan tersinkronisasi penuh ke server upstream.
4. Menyajikan **analitik keselamatan mendalam** (Jam Rawan DMS, Shift Siang vs Malam, Tren Harian, Kecepatan/Overspeed, Safety Scorecard Armada) serta **Export CSV & Print/PDF** siap manajemen.
5. Menampilkan posisi armada pada **Live Fleet Map** dengan dukungan **Multi-Layer Custom GeoTIFF / COG** (peta ortofoto drone tambang berukuran ratusan MB per user).
6. Mendukung struktur organisasi **Multi-Account** dan **Pengelompokan/Filter Akun Pemilik** secara otomatis.

### 1.2 Prinsip Engineering & Produk (Wajib Dipenuhi)
- **Stable, Maintainable, Debuggable:** Modular di backend & frontend, batas penggunaan RAM/CPU/disk ketat (*bounded guardrails*), structured logging dengan redaksi rahasia, korelasi `X-Request-Id` end-to-end, dan *crash isolation* (`ErrorBoundary` + process guards).
- **100% White-Label Brand `MineSafeDrive`:** Seluruh antarmuka pengguna — termasuk login, judul halaman, toast, drawer, pesan error, nama file & kolom CSV, serta manifest PWA — **dilarang keras** menampilkan nama merek/server upstream (`MS06` / `Meitrack` / URL server upstream).
- **Single Source of Truth KPI ↔ Feed ↔ Reports:** Angka pada setiap kartu KPI wajib selalu 100% cocok dengan jumlah baris data saat kartu tersebut diklik.

---

## 2. Target Pengguna (Persona)

| Persona | Peran Utama | Kebutuhan Kritis |
|---|---|---|
| **Dispatcher Control Room (24/7)** | Memantau alarm realtime lintas Shift Siang (`06:00–18:00`) & Shift Malam (`18:00–06:00` WITA), meninjau foto/video, melakukan ACK & Validasi True/False. | Popup alarm berbunyi di desktop & mobile, *Review Mode* cepat (`T`/`F`/Auto-Next), tidak ada alarm hilang saat pergantian hari `00:00`, loading tidak mengganggu saat alarm masuk. |
| **HSE / Safety Supervisor** | Mengevaluasi pola jam rawan DMS, performa shift, unit berisiko tinggi (*Safety Scorecard*), insiden overspeed, dan menyusun laporan periodik (hingga 31 hari). | Filter multi-dimensi (termasuk per akun pemilik), grafik terbaca tajam di dark/light mode, Export CSV & Print/PDF ringkas berisi semua grafik + seluruh baris Scorecard. |
| **Manajemen / Pemilik Akun Induk (Dealer/HO)** | Memantau armada dari beberapa sub-akun/site/kontraktor sekaligus dari satu login induk. | Filter & pengelompokan unit, alarm, dan laporan berdasarkan **Akun Pemilik** tanpa mencampur data akun yang tidak relevan. |
| **Admin Site / GIS Engineer** | Mengunggah peta ortofoto drone terbaru (GeoTIFF/COG 100 MB–2 GB) untuk area tambang milik akunnya. | Upload tahan putus/limit proxy (*chunked 8 MB*), multi-layer, pengaturan opacity & urutan layer, transparansi tepi peta akurat, terisolasi per akun. |

---

## 3. Aturan Bisnis Wajib (*Domain Invariants*)

Seluruh implementasi wajib menegakkan aturan berikut tanpa pengecualian:

1. **Cakupan Alarm Hanya 4 Kategori Keselamatan:**
   - Hanya `DMS`, `ADAS`, `BSD`, dan `OVERSPEED` yang masuk ke live feed, KPI, laporan, dan CSV.
   - Event non-safety/teknis perangkat (ACC On/Off, Heartbeat, Low Battery, Video Loss, dll.) **wajib disaring keluar**.
2. **Urutan Evaluasi Kategori (`BSD` Sebelum `DMS`):**
   - Kode `BSD` (`669–672`) **wajib** diperiksa sebelum rentang `DMS` (`655–673`) agar blind-spot tidak salah diklasifikasi sebagai DMS.
3. **Aturan Ketat *High Risk Fatigue Escalation*:**
   - Hanya menghitung kode **`657` (Fatigue Level 1)** dan **`673` (Fatigue Level 2)**.
   - Mengecualikan alarm berstatus `validation === 'false_alarm'`.
   - Memicu eskalasi jika terjadi **`>= 2` kejadian dalam jendela `30 menit`** (dapat dikonfigurasi via env).
4. **Jendela Waktu Live Operation = *Rolling 24 Jam* (`now - 24h`):**
   - Live Operation **tidak** di-reset pada `00:00` demi menjaga kontinuitas Shift Malam (`18:00–06:00`) dan akurasi *Fatigue Escalation* lintas tengah malam (`23:50 → 00:05`). Lihat [ADR-001](./ARCHITECTURE_DECISIONS.md#adr-001-live-operation-menggunakan-rolling-24-jam-bukan-reset-0000).
5. **Zona Waktu & Definisi Shift Operasional:**
   - Default **WITA (`UTC+8`)**: **Shift Siang** `06:00–18:00`, **Shift Malam** `18:00–06:00`.
6. **Konsistensi Terminologi DMS:**
   - Bagian analitik kategori DMS (Jam Rawan DMS, Shift, Heatmap, Stacked Bar) selalu menggunakan istilah **DMS**, tidak mencampur istilah "Fatigue/Kantuk" dengan "DMS".
7. **Pemetaan Status Online & Jenis Jaringan Resmi:**
   - Status Online/Offline mengambil langsung field `lastLoc.online` dari Web API upstream (fallback threshold 5 menit hanya jika Web API gagal).
   - Kode jaringan resmi: `0` → `No network`, `1` → `Mobile network` (prioritaskan detail seperti `Mobile network(FDD LTE)` bila ada), `2` → `WIFI`, `3` → `Ethernet`. Label tampilan seragam: **`Jaringan / Signal`**.
8. **Konsistensi Kartu KPI *Critical Alarm* & *Overspeed*:**
   - Angka utama = total kejadian 24 jam (`critical` / `overspeed`), sub-label = breakdown `open · ditangani` (dan puncak kecepatan untuk Overspeed), klik kartu = memfilter seluruh alarm `severity === 'critical'` atau `category === 'OVERSPEED'` sambil mereset sub-filter bentrok.
9. **Isolasi Data Multi-Account Ketat:**
   - Setiap sesi login terisolasi penuh untuk daftar unit, alarm, media MDVR (`403` jika IMEI bukan milik sesi aktif), dan custom GeoTIFF (`user_id = session.userId`).
10. **Pemetaan Resmi Severity Alarm (`getAlarmSeverity()` — 21 Alarm Aktif):**
   - **`critical` (4):** `#657` (`FATIGUE_LEVEL1`), `#661` (`CAMERA_COVERED`), `#662` (`IR_BLOCK`), `#673` (`FATIGUE_LEVEL2`).
   - **`high` (6):** `#19` (`SPEEDING`), `#655` (`PHONE_CALL`), `#663` (`SEATBELT_NOT_BUCKLED`), `#670` (`BSD_BEHIND`), `#671` (`BSD_LEFT`), `#672` (`BSD_RIGHT`).
   - **`medium` (8):** `#648` (`FORWARD_COLLISION`), `#650` (`PEDESTRIAN_COLLISION`), `#651` (`LANE_DEPARTURE_LEFT`), `#652` (`LANE_DEPARTURE_RIGHT`), `#653` (`TOO_CLOSE_VEHICLE_AHEAD`), `#658` (`YAWNING`), `#659` (`DISTRACTED_DRIVING`), `#660` (`DRIVER_OFF_POSITION`).
   - **`low` (3 + fallback):** `#647` (`FACE_ID_ALARM`), `#656` (`SMOKING`), `#669` (`BSD_FRONT`), serta kode fallback lain di rentang kategori aktif.

---

## 4. Kebutuhan Fungsional Detail (*Functional Requirements*)

### FR-01: Autentikasi Multi-Account, Session Sharing & Anti-DDoS Login Shield
- **Login Screen (`LoginPage.tsx`):**
  - Layout split-screen 2 kartu terpisah yang proporsional (`lg:items-stretch`, container `max-w-6xl`), menampilkan logo resmi **MineSafeDrive** (adaptif Light/Dark), tagline produk, tombol **Install App (PWA)**, dan form login (`userId`, `password`) **tanpa menampilkan URL server upstream**.
- **Sesi, Shared Bridge & Resiliensi Koneksi Upstream:**
  - Autentikasi memverifikasi kredensial langsung ke OpenAPI (`/openapi/api/Login`) + Web API (`/Login/UserLoginWithCaptcha`) upstream, lalu menerbitkan cookie sesi `ms06_sid` (`HttpOnly; SameSite=Lax`, otomatis `Secure` di HTTPS / `x-forwarded-proto: https`, TTL default 12 jam).
  - Multi-browser dengan akun sama berbagi **1 instance `ProductionBridge` ber-`refCount`**, namun setiap login baru **wajib tetap memverifikasi password ke upstream terlebih dahulu**.
  - Koneksi upstream login wajib memakai **dedicated non-keepAlive IPv4 agent** (`keepAlive: false`, `Connection: close`, `family: 4`), *hard overall deadline timer*, serta **Auto-Retry Cerdas** (default `3×`: `10s → 10s → 15s`, backoff `400ms → 800ms`) khusus untuk error transport/timeout/5xx sementara — dan **gagal instan tanpa retry** bila salah password (`MS06_LOGIN_FAILED`) atau sertifikat TLS tidak valid (lihat [ADR-015](./ARCHITECTURE_DECISIONS.md#adr-015-dedicated-non-keepalive-ipv4-agent-hard-deadline-timer--auto-retry-cerdas-untuk-autentikasi-upstream)).
- **Anti-DDoS & Anti-Brute-Force Login Shield (`POST /api/auth/login`):**
  - Ekstraksi Real-IP dari header proxy (`cf-connecting-ip`, `x-real-ip`, `x-forwarded-for`, fallback socket).
  - Batas ukuran payload `4 KB` (`413`) + timeout baca `8 detik` (`408`).
  - Concurrency cap: maks. `3`/IP (`429`) dan `20` global (`503`).
  - Sliding-window rate limit: maks. `10`/menit/IP & `60`/menit global (`429` + header `Retry-After`, `X-RateLimit-Remaining`).
  - Progressive lockout (`2m → 5m → 15m`) setelah `5×` gagal per pasangan **`(IP + username)`** dalam 15 menit (agar IP penyerang tidak bisa mengunci operator sah) atau `12×` gagal lintas akun per IP (anti password-spraying). Langsung reset saat login berhasil.
  - Auto-pruning memori tiap 60 detik dengan batas maks. `10.000` entri.

### FR-02: Live Operations Command Center
- **Banner High Risk Fatigue Escalation:** Muncul otomatis di atas KPI bila ada unit memenuhi aturan FR-06, lengkap dengan jumlah insiden, daftar unit, dan klik langsung untuk memfilter unit tersebut.
- **6 Kartu KPI Sejajar (`lg:grid-cols-6`):**
  1. **Unit Online** (termasuk rasio terhadap total unit)
  2. **Unit Offline**
  3. **Alarm Open** (klik filter `status = open`)
  4. **Critical Alarm** (total 24 jam + `{open} open · {ditangani} ditangani`; klik filter `severity = critical`)
  5. **Overspeed** (total 24 jam + `{open} open · maks {km/h}`; klik filter `category = OVERSPEED`)
  6. **Belum Validasi** (klik filter `validation = unvalidated`)
- **Split-View Sejajar Viewport (`xl:h-[calc(100vh-225px)] xl:min-h-[760px]`):**
  - **Kolom Kiri (7/12) — Live Alarm Feed (24 Jam Terakhir):**
    - Tab status (`Semua`, `Open`, `Ack`, `Resolved`), dropdown filter modern (**Validasi** dengan jumlah, **Kategori**, **Severity**), kotak pencarian cepat (unit/IMEI/pemilik/jenis alarm/catatan), serta tombol **Reset Filter** saat ada filter aktif.
    - Aksi massal ter-scope sesuai filter unit/pemilik aktif: **Ack Semua Open** dan **Validasi Massal** (membuka modal konfirmasi True/False + remark).
    - Kartu alarm menampilkan thumbnail snapshot (anti-broken-icon), severity, status, validasi, kode & nama event, waktu relatif/absolut, kecepatan, tombol fokus peta, aksi cepat ACK/Resolve, dan klik membuka Drawer.
    - Paginasi klien **Muat +100 Lagi / Tampilkan Semua** untuk menjaga kelancaran render saat alarm tinggi.
  - **Kolom Kanan (5/12):**
    - **Live Fleet Map Card** (tinggi proporsional `h-80 xl:h-[38vh] xl:min-h-[320px] xl:max-h-[540px]`): peta interaktif + tombol kelola **Custom Map** + quick-toggle multi-layer GeoTIFF.
    - **Fleet Status Panel:** filter dropdown **Akun Pemilik** (otomatis tampil bila akun memiliki sub-akun ber-device), tab `Semua / Online / Offline`, kotak pencarian unit, daftar unit scrollable dengan badge pemilik akun, status online, `SignalBars`, `Jaringan / Signal`, jumlah alarm 24 jam, badge `FATIGUE RISK`, dan klik untuk menyaring peta & feed ke unit terpilih.

### FR-03: Alarm Detail Drawer, Validasi 2 Arah & Review Mode
- **Header Sticky Drawer:** Menampilkan badge Severity, Status, Validasi, kode & kategori, nama event, nama unit + IMEI + ID, serta baris **Pemilik Akun** (menampilkan seluruh akun pemilik untuk unit *multi-owner*).
- **Review Mode Bar:** Tombol `Prev` / `Next` + indikator posisi `i / N`, tombol lompat ke **Belum Validasi**, dan toggle persisten **Auto-Next** (otomatis lanjut ke alarm belum divalidasi berikutnya 420ms setelah klik True/False).
- **Keyboard Shortcuts:** `T` = True Alarm, `F` = False Alarm (nonaktif saat fokus di input/textarea), `Alt + ←/→` = Prev/Next alarm, `Esc` = tutup lightbox foto atau tutup drawer.
- **Bukti Media & Telemetri:** Foto snapshot dengan zoom lightbox, pemutar video `.mp4` (hasil transcode `.avmsg`) + tombol unduh, status sinkronisasi upstream, grid telemetri (Waktu Kejadian, Diterima, Kecepatan, Jaringan / Signal + SignalBars), koordinat GPS + link Google Maps, serta panel **Tindak Lanjut Lokal** (nama operator tersimpan di `localStorage`, catatan, tombol ACK/Resolve/Re-open).
- **Sticky Validation Footer:** Selalu menempel di bawah layar berisi tombol **True Alarm (`T`)** dan **False Alarm (`F`)** dengan **sinkronisasi 2 arah** ke server upstream (`write` saat klik, `read-back` setiap 60 detik saat sync agar validasi dari platform lama juga tersinkron ke SQLite).

### FR-04: Notifikasi Realtime Desktop & Mobile + Custom Audio Alerts
- **Desktop Popup Toast (60 detik):** Tampil di pojok kanan bawah (`md:bottom-5 md:right-5 md:w-96`), countdown 60 detik otomatis **PAUSE saat hover**, tombol buka detail langsung & tutup.
- **Mobile Resilient Delivery:**
  - Tampil sebagai banner atas (`top-18 inset-x-3 z-[60]`) bebas tabrakan dengan bottom nav.
  - Dilengkapi **haptic vibration** (`navigator.vibrate`) dan **OS Notification** (`ServiceWorkerRegistration.showNotification` + klik notifikasi memfokuskan tab MineSafeDrive).
  - **Dual-Layer Anti-Suspend:** Selain SSE (`/api/stream` dengan `flushHeaders()`, 2 KB anti-buffering padding, dan heartbeat 10s), polling fallback 15 detik + refresh instan pada `visibilitychange`/`online` mendeteksi alarm `open` baru (`<= 5 menit`) yang belum ada di `knownAlarmKeysRef` dan tetap memicu popup + audio secara deduplikatif.
- **Custom Audio Alerts (`web/public/sounds/`):**
  - Mendukung file `.mp3`/`.wav`/`.ogg`/`.m4a` per severity (`critical.*`, `high.*`, `medium.*`, `low.*`, fallback `alarm.*`/`default.*`, fallback Web Audio synth).
  - Penggantian file audio di disk **langsung berlaku tanpa rebuild** melalui `GET /sounds/manifest.json` (`Cache-Control: no-store`, cache-busted `?v=<mtimeMs>`).
  - Auto-unlock audio di mobile pada interaksi pertama (`pointerdown`/`touchstart`/`keydown`).

### FR-05: Penanganan Media MDVR Tertunda (*Delayed Upload*) & Video Transcoding
- Validasi *magic bytes* JPEG/PNG sebelum menyimpan cache lokal; file belum siap dikembalikan `404` + `Cache-Control: no-store`.
- Background prefetch (`prefetchRecentSnapshots`) memantau alarm < 5 menit dan memancarkan SSE `alarm_updated` (`media.readyAt`) segera setelah foto tersedia.
- `SnapshotThumbnail.tsx` otomatis me-retry senyap dan me-refresh gambar tanpa menampilkan ikon gambar rusak.
- Video `.avmsg` ditranscode on-demand ke `.mp4` (H.264/AAC) melalui `MediaTranscoder` (`maxConcurrent = 2`, *single-flight deduplication*, `60s` timeout kill guard) dan di-stream menggunakan HTTP `206 Partial Content`.

### FR-06: High Risk Fatigue Escalation
- Engine pure (`computeFatigueEscalations`) mengevaluasi alarm 24 jam terakhir berdasarkan aturan Bagian 3 poin 3.
- Hasilnya diekspos pada `GET /api/fleet` (`escalations[]`) dan ditampilkan sebagai banner merah mencolok di Live Operations serta badge `FATIGUE RISK` pada unit terkait.

### FR-07: Reports & Analytics (Historis hingga 31 Hari)
- **Pemilihan Periode Ringkas:** Preset **`Hari Ini`**, **`24 Jam`**, dan **`Custom`** (maks. 31 hari) menggunakan `DateTimeRangePicker` (kalender 2-klik + `SelectDropdown` Jam/Menit + shortcut waktu/shift: *00:00–23:59*, *Shift Siang*, *Shift Malam*, *Sampai Sekarang*). Klik **Custom** hanya membuka kalender tanpa memicu loading screen; query baru dijalankan saat klik **Terapkan**.
- **Auto-Chunking Historis > 7 Hari + 4 Guardrail Stabilitas:**
  1. Pemecahan otomatis ≤ 6 hari per jendela (`concurrency = 2`, timeout `45s`, deduplikasi lintas chunk).
  2. In-flight deduplication (`inFlightRangeQueries`) mencegah 2× tembak upstream untuk panggilan paralel summary & list.
  3. Bounded RAM `queryCache` (TTL 120s, maks. 10 entri, maks. 100.000 alarm dengan eviksi FIFO).
  4. Hard cap `31` hari di backend (`HTTP 400`) & frontend (tombol Terapkan nonaktif + pesan peringatan).
- **Filter Multi-Dimensi Tersinkron Penuh:** **Akun Pemilik** (otomatis bila tersedia), **Unit/IMEI** (searchable), **Kategori**, **Severity**, **Jenis Alarm** (searchable), **Validasi**, dan **Status** — semua diteruskan ke `/api/reports/summary`, `/api/alarms`, `/api/reports/export.csv`, dan Print/PDF.
- **Isolasi Blocking Load vs Silent SSE:** Refresh latar belakang akibat SSE popup alarm tidak pernah memicu full-screen loader atau menggagalkan interaksi user (`activeBlockingCount` vs `activeSilentCount` + `requestSeqRef`).
- **Urutan & Konten Bagian Laporan (dilengkapi Quick-Jump Bar):**
  1. **KPI Operasional (4 kartu) & KPI Validasi + AI Accuracy (4 kartu interaktif)** (`handledRatePct: null` saat 0 alarm).
  2. **Analitik Jam Rawan DMS & Perbandingan Shift (Siang vs Malam WITA):** 3 insight card, 24-hour intensity heatmap, dan 24-hour stacked bar chart.
  3. **Tren Alarm (Severity), Distribusi Jenis Alarm, & Perbandingan Validasi True vs False per Jenis Alarm.**
  4. **Tren Agregat Alarm Harian:** Recharts `LineChart` (mode *Total & Validasi* / *Per Kategori*).
  5. **Average Speed Armada & Deteksi Overspeed:** Recharts `ComposedChart` dengan **default tampilan *Tren Harian*** (serta toggle *Per Unit*), highlight unit/hari overspeed.
  6. **Safety Scorecard Armada:** Tabel risiko per unit (badge pemilik akun, skor/tingkat risiko, klik baris memfilter unit).
  7. **Tabel Laporan Alarm Detail (Terpaginasi):** Link Google Maps & klik baris membuka Alarm Detail Drawer.
- **Kontras Dark/Light Mode Grafik:** Semua grafik Recharts menggunakan explicit `fill` pada `<Bar>` ber-`<Cell>`, `fillOpacity`, `tooltipLabelStyle`, `tooltipItemStyle`, `legendStyle`, dan `cursorFill` sehingga tidak ada teks hitam/samar di mode gelap.
- **Export CSV & Print/PDF:**
  - Export CSV (`/api/reports/export.csv`): menyertakan kolom `Akun Pemilik` dan `Jaringan / Signal`, bebas teks upstream, nama file `minesafedrive-alarm-report-*.csv`.
  - Print / PDF (`window.print()` + `@media print`): **menyembunyikan Tabel Laporan Alarm Detail (`no-print`)**, mencetak seluruh grafik di atas, dan membuka penuh **seluruh baris Safety Scorecard Armada** tanpa clipping (`max-h-none`, header tabel berulang tiap halaman, `break-inside: avoid` per baris).
- **Sub-Tab Trip Report Armada (`TripReportCard.tsx`):**
  - Halaman **Reports & Analytics** menyediakan 4 Sub-Tab: **`Safety & Alarm Report`**, **`Trip Report`**, **`GeoFence Report`**, dan **`Tracking History`** (lazy fetch per tab aktif agar tidak memboroskan request upstream; Print/PDF hanya mencetak tab aktif).
  - Mengambil data perjalanan resmi (`Trip.Sum` & `Trip.SumDetail`, `limit=1` tanpa overhead `Trip.Detail`) dari `GET /Report/Base/Trip` melalui `/api/reports/trips` (dilindungi **IMEI batching** `30` unit/request, **Completed-Day SQLite Cache** `trip_daily_cache`, chunk ringan 2 hari + *adaptive split-on-timeout* hingga 31 hari, in-flight deduplication, & bounded `tripQueryCache`), menghitung **Parking Time** (`Durasi Periode − Driving Duration`) & **Utilisasi %** termasuk penyertaan unit 0-trip yang sedang `Online` atau sempat terlihat (`lastSeenAt`) di dalam periode (tahan *blank spot* sinyal), menampilkan **6 KPI** (*Trip Count*, *Total Mileage km*, *Driving Duration*, *Parking Time + Utilisasi %*, *Average Speed*, *Max Speed*), **Scatter Plot / Bubble Chart Skala 100+ Unit** (*Jarak Tempuh km vs Durasi Mengemudi jam* khusus unit berkendara, ukuran bubble = jumlah trip, warna = akun pemilik/armada, garis diagonal batas keselamatan `35 km/h` & `50 km/h`, 3 pill zona kecepatan interaktif: *Safe Driving ≤35 km/h*, *Normal 35–50 km/h*, *High Speed ≥50 km/h*, mode `Semua / High Speed ≥50 / Top 25`, & toggle *Fokus Armada Normal*), tabel per unit *sortable* (termasuk kolom *Parking Time* & badge `Online · Parkir` / `Parkir · Blank Spot`), serta **Export Trip CSV** (`/api/reports/trips/export.csv`).
- **Sub-Tab GeoFence Report (`GeofenceReportCard.tsx`):**
  - Mengambil data resmi masuk/keluar GeoFence (`InOutArea.Sum`, `InOutArea.SumDetail`, & `InOutArea.Detail`) dari `GET /Report/Geofence/InOutArea` (dengan parameter query `account=<userId>` + header `X-Imeis` & `x-account`) melalui `/api/reports/geofence` (dilindungi **IMEI batching** `30` unit/request, auto-chunking ≤ 6 hari hingga 31 hari, *adaptive split-on-timeout*, in-flight deduplication, & bounded `geofenceQueryCache` dengan filter `areaName` instan dari cache).
  - Menampilkan **4 KPI** (*Total Masuk / Keluar*, *Unit Aktif GeoFence*, *Area Terpantau*, *Total Durasi di Area*), **Grafik Aktivitas per Area GeoFence** (interaktif klik-untuk-filter area), **Tabel Ringkasan Unit × Area** *sortable*, **Tabel Riwayat Masuk / Keluar Kronologis** (waktu masuk/keluar, durasi di area `HH:MM:SS`, koordinat + link Google Maps, paginasi 50/halaman), dropdown filter **Semua Area GeoFence**, **Export GeoFence CSV** (`/api/reports/geofence/export.csv`, white-label `minesafedrive-geofence-report-*.csv`), serta Print/PDF penuh (`#sec-geofence-summary` & `#sec-geofence-events`).

### FR-08: Fleet Devices Inventory
- Ringkasan status armada (Semua, Online, Offline, Driving, Parking, Expiring Soon/Expired).
- Filter **Akun Pemilik**, toggle **Grup Akun** (mengelompokkan tampilan per pemilik pada mode **Grid** maupun **Tabel**), pencarian cepat (unit, IMEI, pemilik, firmware, jaringan), kolom/badge **Akun Pemilik**, status **ACC (ON / OFF)** dari `lastLoc.trackerState` (`0x0200`), indikator `SignalBars` + `Jaringan / Signal`, tombol **Live Kamera** on-demand (**hanya aktif untuk unit online & `ACC ON`**; otomatis nonaktif saat `ACC OFF` dan auto-stop bila `ACC` mati di tengah streaming), serta status masa berlaku perangkat.

### FR-09: Live Fleet Map & Multi-Layer Custom GeoTIFF (COG)
- **Peta Interaktif (`FleetMap.tsx`):** Leaflet + basemap switcher persisten (**Peta OSM**, **Satelit Esri + Label**, **Dark CARTO Raster via `CARTO_API_KEY` di `.env` dengan auto-fallback Esri World Dark Gray Canvas**) dengan auto-fallback CDN, tombol **Fit Semua Unit**, **Fullscreen (`Esc`)**, legend, marker status unit & popup, serta fix CSS `mix-blend-mode: normal !important` untuk Chromium/Windows.
- **Manajemen Custom GeoTIFF per User (`CustomMapManagerModal.tsx` & `customMapEngine.js`):**
  - Upload **Chunked 8 MB** (drag-and-drop, support hingga 2 GB, lolos batas body Cloudflare/Nginx), validasi CRS/bounds/overviews sebelum simpan.
  - **Dynamic XYZ Tile Server (`GET /api/custom-maps/:id/tiles/:z/:x/:y.png`):** konversi otomatis CRS (`geotiff-geokeys-to-proj4` + `proj4`), `readRGB()` untuk COG kompresi JPEG/YCbCr, pasangan **1-bit Transparency Mask IFD** agar tepi luar polygon 100% transparan, resampling Bilinear + control grid 17×17, disk cache atomik (`cache/map-tiles/v2/`).
  - Multi-layer aktif serentak, kontrol **Opacity (10%–100%)**, urutan tumpukan (`▲/▼`), **Zoom ke Layer**, modal konfirmasi hapus custom (tanpa `window.confirm`), status persisten di SQLite & auto-load saat user login ulang.

### FR-10: Pengelompokan & Filter Akun Pemilik
- Backend mengambil hierarki akun setiap 5 menit via `GET /User/GetSimpleUser?sAccouont=<sssid>` (*fail-safe* bila gagal).
- Parser rekursif (`parseAccountHierarchy`) melakukan deduplikasi IMEI per akun, mendukung **many-to-many ownership** (`ownerAccounts[]` + `primaryOwner`), mengabaikan akun dengan `0` unit maupun **sub-akun teknis/service** yang dikonfigurasi di `MS06_IGNORED_OWNER_ACCOUNTS` (default: `ftpadmin`) tanpa menyembunyikan perangkatnya, dan mengisolasi unit langsung di bawah root (`<root> (Langsung)`).
- Terintegrasi lintas **Live Operations**, **Reports & Analytics** (+ CSV), **Fleet Devices** (+ mode *Grup Akun*), dan **Alarm Detail Drawer**. Otomatis bersembunyi untuk sub-akun daun tanpa cabang device.

### FR-11: Identitas Visual, Loading 2-Tier, Layout Hybrid & Custom Dropdown
- **Tipografi & Tema:** `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), default Dark Mode dengan toggle Light/Dark Mode persisten.
- **Layout Hybrid *Fluid-with-Guardrail*:** Header & konten utama `w-full max-w-[2400px]` (responsif di monitor 2K/4K dan saat *zoom out* tanpa melar berlebihan di ultrawide); mobile dilengkapi bottom navigation bar.
- **Sistem Loading 2-Tier:**
  1. **Full-Screen Loader (`FullScreenLoader`):** Portal ke `document.body` (`z-[9999]`, tanpa kotak pembatas, durasi min. `260ms`) menampilkan **`BrandPendulumLoader.tsx`** (HTML5 Canvas 3-DOF *Triple Mechanical Pendulum* `740×740` 1:1 HiDPI berlogo MineSafeDrive + interaksi *Click to kick*).
  2. **Inline Loaders (`AppLoader` / `InlineButtonLoader`):** Menggunakan `react-loading-indicators` (`ThreeDot`, `OrbitProgress`) pada tombol, thumbnail, dan tile loading pill.
- **Custom Modern Dropdown (`SelectDropdown.tsx`):** Mengganti seluruh **16 `<select>` native** (Live Ops, Reports, Fleet, dan pemilih jam/menit kalender) dengan portal popover modern (`z-[55]`, `data-select-dropdown-portal="true"`), auto-flip vertikal & clamp horizontal, animasi halus, *active-state highlight* + quick-clear (`×`), dot warna & pill badge, indentasi hierarki akun, *built-in search* otomatis (≥ 8 opsi, tanpa memicu keyboard mobile), dan navigasi keyboard penuh.

### FR-12: Progressive Web App (PWA)
- `manifest.webmanifest` (`display: standalone`, ikon standard & maskable `192`/`512`, `apple-touch-icon`), tombol **Install App** (`PwaInstallButton.tsx`) khusus di halaman login (termasuk panduan *Add to Home Screen* iOS Safari) agar header dashboard tetap ringkas.
- Service Worker (`web/public/sw.js`) dengan strategi Network-First untuk HTML, Cache-First untuk aset statis hashed, handler `notificationclick`, serta **bypass ketat** untuk `/api/*` dan `/sounds/*` (dan header `no-cache, no-store` untuk `.webmanifest` & `sw.js`).

### FR-13: Generic Outbound Webhook Notifier (`n8n / Make / Webhook Custom → WAHA / WhatsApp`)
- **Engine Non-Blocking (`server/webhookNotifier.js`):** Antrean FIFO berbatas (`WEBHOOK_MAX_QUEUE=100`), timeout `10s`, auto-retry `2×`, jeda pacing `500ms`, pemicu terkonfigurasi per akun (**Critical**, **Overspeed `#19`**, **Fatigue Escalation `#657`/`#673`**), deduplikasi persisten per `alarmKey`, cooldown anti-spam per `(akun + IMEI + eventCode)`, HMAC-SHA256 signing (`X-MineSafeDrive-Signature`), Custom HTTP Headers, proteksi SSRF cloud metadata (`169.254.169.254`), serta **inline Base64 snapshot** (tunggu maks. `8s` dengan fallback teks otomatis) 100% white-label.
- **Konfigurasi & Audit (`WebhookSettingsModal.tsx` & `workflowDb.js`):** Terisolasi per akun di tabel SQLite `webhook_settings` & `webhook_logs` (200 riwayat terbaru), tombol ikon Webhook di header, pratinjau payload JSON, dan tombol **Kirim Tes Webhook**.

### FR-14: Sub-Menu `Tracking History` (GPS Route Playback Maks. 24 Jam) di `Report & Analytics`
- **Alur *Explicit Load*:** Sub-tab ke-4 **`Tracking History`** di dalam **Report & Analytics** tidak melakukan auto-fetch saat operator memilih unit atau mengubah periode; rute baru ditarik saat operator menekan tombol **`Tampilkan Tracking`** (dengan batas rentang ketat **`HISTORY_TRACK_MAX_RANGE_HOURS=24`** pada backend & `DateTimeRangePicker`).
- **Tarik Penuh 24 Jam & Optimasi Render:** Menggunakan `POST /Location/GetHistories` dengan deteksi adaptif ukuran halaman + **parallel pagination** (`4` worker hingga `120` halaman) sehingga unit berfrekuensi 1 Hz (`63.000+` rekaman/24 jam) tampil utuh; `simplifyHistoryTrackPoints()` mempertahankan 100% KPI asli, 100% titik berhenti (`stops`), 100% pin alarm safety (ketat 4 kategori: `DMS`, `ADAS`, `BSD`, `OVERSPEED`), transisi ACC, dan belokan tajam sambil meringkas titik lurus ke maks. `3.000` titik agar playback mulus 60 FPS.
- **Peta Playback & Analitik Rute (`HistoryPlaybackMap.tsx` & `TrackingHistoryCard.tsx`):** Peta Leaflet mendukung **Multi-Layer Custom GeoTIFF**, basemap switcher, garis warna **Zona Kecepatan** vs Solid, marker Start/End/Stop/Alarm, kontrol playback `1×–16×` + scrubber + *Ikuti Unit*, strip telemetri live (Kecepatan, **ACC ON/OFF**, Arah, Jarak, Satelit, Koordinat), grafik **Profil Kecepatan** klik-untuk-lompat, daftar interaktif **Titik Berhenti** & **Alarm Safety** (terhubung ke `AlarmDetailDrawer`), serta **Export CSV** white-label (`minesafedrive-tracking-history-*.csv`).

---

## 5. Kebutuhan Arsitektur & Kontrak Teknis

### 5.1 Tech Stack Baseline
- **Backend:** Node.js **>= 22.5** (built-in `http`, `https`, `fs`, `zlib`, `crypto`, `node:sqlite`), `geotiff`, `geotiff-geokeys-to-proj4`, `proj4`, dan `ffmpeg` CLI opsional untuk transcoding video.
- **Frontend:** React 19, TypeScript 5.8, Vite 6 (`manualChunks`: `charts`, `map`), Tailwind CSS v4, Recharts 2, Leaflet 1.9, `lucide-react`, `sonner`, `react-loading-indicators`.
- **Database:** SQLite 3 (WAL mode) dengan 2 tabel lokal terindeks:
  - `alarm_workflow` (`alarm_key` PK = `<imei>:<ms06Id>:<eventCode>`, `imei`, `status`, `acknowledged_by`, `acknowledged_at`, `notes`, `validation`, `ms06_synced_at`, `updated_at`)
  - `custom_maps` (`id` PK, `user_id`, `name`, `original_filename`, `file_path`, `file_size`, `width`, `height`, `crs`, `bounds_json`, `center_json`, `min_zoom`, `max_zoom`, `overview_count`, `is_tiled`, `enabled`, `opacity`, `z_order`, `created_at`, `updated_at`)

### 5.2 Endpoint BFF Wajib (`/api/*` & `/sounds/*`)
- **Auth:** `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/logout`
- **Operasional:** `GET /api/health` (+ blok `diagnostics`), `POST /api/sync`, `GET /api/fleet`, `GET /api/alarms`, `PATCH /api/alarms/item/:alarmKey`, `POST /api/alarms/item/:alarmKey/validate`, `POST /api/alarms/bulk-acknowledge`, `POST /api/alarms/bulk-validate`, `GET /api/stream` (SSE)
- **Reports & Tracking History:** `GET /api/reports/summary`, `GET /api/reports/export.csv`, `GET /api/reports/trips`, `GET /api/reports/trips/export.csv`, `GET /api/reports/geofence`, `GET /api/reports/geofence/export.csv`, `GET /api/reports/history-track`, `GET /api/reports/history-track/export.csv`
- **Outbound Webhook:** `GET/PUT /api/webhook/settings`, `POST /api/webhook/test`, `GET/DELETE /api/webhook/logs`
- **Media, Sounds & Live Video:** `GET /api/media/download`, `WS /api/live-stream/ws`, `GET /api/live-stream/mjpeg`, `GET /api/live-stream/status`, `GET /sounds/manifest.json`, `GET /sounds/:filename`
- **Custom Maps:** `GET /api/custom-maps`, `POST /api/custom-maps/upload/{init,chunk,complete}`, `DELETE /api/custom-maps/upload/:uploadId`, `PATCH /api/custom-maps/:id`, `DELETE /api/custom-maps/:id`, `GET /api/custom-maps/:id/tiles/:z/:x/:y.png`

### 5.3 Quirks Integrasi Upstream MS06 yang Wajib Dipertahankan
1. `GET /openapi/api/Download?f=<imei>,<file>` dan `alarmIds` pada `/Report/Alarm/Total`: tanda koma **`,` wajib literal** (tidak boleh di-encode menjadi `%2C`).
2. `GET /Report/Alarm/Total`: **wajib menyertakan header `X-Imeis`**.
3. `GET /User/GetSimpleUser?sAccouont=<sssid>`: **wajib memakai ejaan literal `sAccouont` (dua `o`)** + header `Authorization: Bearer` & `x-account`.
4. Timestamp OpenAPI dalam **UTC**, sedangkan Web API `/Location/GetAllLastLocations` dalam **UTC+8**.
5. Raw alarm `/openapi/api/HistoryAlarm` menyimpan lokasi pada `rawAlarm.tracker_location` dan event code pada `rawAlarm.meitrackeventid ?? loc.alarm_id`.
6. `GET /Report/Base/Trip`: wajib header `X-Imeis`, validasi via `HTTP 200` + `Array.isArray(value)` (abaikan quirk `message: "falied"`), dan pencocokan unit menggunakan `monitor_object` (karena `imei` di `Trip.Detail` terenkripsi base64).
7. `GET /Report/Geofence/InOutArea`: wajib parameter query `account=<userId>` (plain) + header `Authorization: Bearer`, `x-account`, dan `X-Imeis`; validasi via `HTTP 200` + `Array.isArray(value)` (abaikan quirk `message: "falied"`); `InOutArea.Sum.rows[0].in_out_area_sum` bertipe string sehingga harus di-cast numerik, sedangkan `activeDeviceCount` dihitung dari unit unik beraktivitas (`entryExitCount > 0`).
8. **Transport Keep-Alive & Half-Open Socket Node.js:** Koneksi ke server upstream MS06 rawan mengalami *silent drop* pada socket keep-alive idle (`MS06_TIMEOUT` 20s saat login). `Ms06Client` wajib memakai dedicated agent `keepAlive: false` + `Connection: close` + `family: 4` + *hard overall deadline timer* + auto-retry cerdas khusus error jaringan sementara pada OpenAPI & Web API login.
9. **`POST /Location/GetHistories` (Tracking History):** Menggunakan `multipart/form-data` dengan `fromTime`/`toTime` lokal UTC+8 berspasi; segmen parkir panjang dikompresi menjadi 1 item `isStop: true` (dengan typo field upstream `parkingDurtion` & `meidaInfo`) sehingga pagination **wajib** memakai `pagination.endIndex + 1 < totalCount` (bukan `value.length === pageSize`) dan validasi via `HTTP 200` + `Array.isArray(value)` (abaikan quirk `message: "falied"`).

---

## 6. Kebutuhan Non-Fungsional (*Non-Functional Requirements*)

| Kode | Kategori | Spesifikasi Target |
|---|---|---|
| **NFR-01** | **Keamanan** | Cookie `HttpOnly; SameSite=Lax` (+ `Secure` di HTTPS), validasi password wajib pada setiap login, isolasi lintas akun `403`, proteksi path traversal media/sounds, Anti-DDoS Login Shield 5-lapis, redaksi otomatis field sensitif pada log (`password`, `token`, `cookie`, `sid`, `secret`). |
| **NFR-02** | **Proteksi Resource (24/7)** | Shared `ProductionBridge` per akun, FFmpeg maks. `2` paralel + `60s` timeout, `queryCache` maks. `10` entri / `100.000` alarm / TTL `120s`, LRU tile cache pruner (`1024 MB` / `25.000` file), auto-pruning map in-memory polling & rate limiter. |
| **NFR-03** | **Observability & Debuggability** | `X-Request-Id` (`req_<hex12>`) pada setiap response header & JSON error (`>= 400`) yang dicatat `api.ts` pada error `>= 500`; structured logger (`pretty` / `json` NDJSON + rotasi harian opsional); `/api/health` mengekspose metrik RAM, sesi, SSE, FFmpeg queue, tile cache, dan Login Shield. |
| **NFR-04** | **Error Resilience** | Backend menangani `unhandledRejection` tanpa crash dan `uncaughtException` dengan graceful shutdown idempoten; koneksi autentikasi upstream tahan *half-open socket* & timeout sementara via non-keepAlive IPv4 agent + auto-retry cerdas; Frontend membungkus root & setiap tab utama dengan `ErrorBoundary.tsx` (anti *blank white screen*). |
| **NFR-05** | **Performa & Responsivitas** | Tile GeoTIFF cached `< 5 ms` (cold render ~`35–45 ms`), polling interval `15s`, paginasi feed `+100`, bundle frontend code-split (`index`, `charts`, `map`), responsif penuh di Desktop (termasuk 2K/4K & zoom out), Tablet, dan Mobile. |
| **NFR-06** | **Kesiapan Deployment** | Seluruh parameter runtime dapat diatur via `.env` tanpa ubah kode; fitur `[DEV ONLY]` `devMediaCacheCleanup.js` **wajib dihapus** saat deployment production (lihat checklist di [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md#10-checklist-wajib-sebelum-deployment-production)). |

---

## 7. Kriteria Penerimaan (*Acceptance Criteria*) & Verifikasi

Sebuah build dinyatakan **memenuhi baseline PRD ini** apabila seluruh kriteria berikut lulus:

1. **Automated Test Suite (`npm test`):** Minimal **15 test suite / 64 skenario** lulus 100% mencakup:
   - Klasifikasi 4 kategori keselamatan, BSD > DMS precedence, pemetaan severity 21 alarm aktif, & resiliensi auto-retry login upstream (`ms06Client.test.js`)
   - Fatigue Escalation `#657`/`#673`, analitik shift/daily/speed, & white-label CSV (`reportsEngine.test.js`)
   - Anti-DDoS Login Shield (`loginRateLimiter.test.js`)
   - Shared `SessionManager` & password security invariant (`sessionManager.test.js`)
   - Bounded FFmpeg queue & single-flight (`mediaTranscoder.test.js`)
   - Live Video & Audio Streaming proxy, 10-byte binary header, `SWITCH_BITRATE`/`SWITCH_AUDIO`, single-flight sharing, GOP replay, guardrail 429, guard `ACC ON` `409 Conflict`, multi-channel 16-stream/akun & `/api/live-stream/status` (`liveStreamManager.test.js`)
   - LRU Tile Cache Pruner (`customMapEngine.test.js`)
   - Structured Logger redaction & `X-Request-Id` (`logger.test.js`)
   - Auto-chunking ≤ 6 hari, cap 31 hari, in-flight dedup, & bounded `queryCache` (`historyRangeGuardrails.test.js`)
   - Hierarki akun pemilik multi-owner & CSV kolom `Akun Pemilik` (`accountHierarchy.test.js`)
   - Trip Report parser, `HH:MM:SS`, multi-chunk aggregation, SQLite cache, in-flight dedup & white-label Trip CSV (`tripReport.test.js`)
   - GeoFence In/Out Area parser, multi-chunk merge, `account` param, `areaName` filter & white-label GeoFence CSV (`geofenceReport.test.js`)
   - Tracking History multipart builder, parser GPS invalid/stop/ACC/strict 4-category alarm pins, parallel pagination 65.000 rekaman + smart simplification remapping, guard 24 jam & white-label CSV (`historyTracking.test.js`)
   - Generic Outbound Webhook SSRF guard, trigger evaluation, HMAC signing + inline snapshot + dedup/cooldown & retry `502` (`webhookNotifier.test.js`)
   - HTTP integration `X-Request-Id` & `/api/health` diagnostics (`httpIntegration.test.js`)
2. **Type Safety & Production Build:** `npm --prefix web run build` (`tsc --noEmit && vite build`) lulus dengan **0 error**.
3. **White-Label Audit:** Nol kemunculan teks `MS06` / `Meitrack` atau URL server upstream di seluruh tampilan UI pengguna & output CSV.
4. **UI Consistency Audit:**
   - Nol elemen `<select>` native tersisa di `web/src` (seluruh 16 kontrol memakai `SelectDropdown`).
   - Seluruh label Tooltip, Legend, dan Axis grafik Reports terbaca jelas di Dark Mode maupun Light Mode.
   - Print/PDF Reports menyembunyikan tabel alarm detail dan mencetak penuh seluruh baris Safety Scorecard tanpa terpotong.
   - Alarm Detail Drawer menampilkan badge pemilik akun (termasuk multi-owner) dan mempertahankannya setelah klik validasi True/False/ACK.

---

## 8. Out of Scope Saat Ini (Roadmap Fase Berikutnya)

Fitur berikut **sengaja belum termasuk** pada baseline v2.13 dan dicadangkan untuk fase pengembangan lanjutan:
1. Migrasi ke multi-node High Availability (PostgreSQL + Redis session + S3/MinIO object storage).
2. Integrasi notifikasi langsung multi-channel native tambahan (Telegram Bot / SMTP Email) di luar Generic Outbound Webhook (`n8n / Make / WAHA`).
3. *Two-Way Voice Intercom* (`intercomPort: 34005`) & *Remote SD-Card Video Playback* sebagai ekstensi fitur Live Video & Audio Streaming (menu **Streaming** multi-device hingga **16 grid / 4×4** & multi-channel per unit sudah aktif di v2.11).
4. Audit Trail persisten (`audit_logs`) & pemisahan peran RBAC (*Admin Site* vs *Dispatcher*).
5. Web Push VAPID (notifikasi saat browser tertutup penuh) & pembungkusan native store (Tauri / Capacitor).
6. Pipeline CI/CD otomatis (GitHub Actions).
7. **Digital Twin (2.5D / 3D) untuk Live GPS Tracking *(On Hold)*:** Mode toggle opsional `2D Map ↔ 3D Digital Twin` bertahap — mulai dari 2.5D Tactical Twin (MapLibre GL JS, interpolasi gerak halus, rotasi `headingDeg`, *road-snapping* GeoJSON, zona kecepatan) hingga 3D Mine Terrain (CesiumJS + DEM/DSM/3D Tiles drone, model kendaraan 3D `.glb`, & *3D Incident Replay*).
8. **Monitoring Kuota Data SIM / GSM per MDVR *(Eksplorasi)*:** Integrasi API platform SIM M2M/IoT (`IMEI ↔ ICCID`), atau pemanfaatan *Data Flow* MS06 / tracking paket lokal bila API operator belum tersedia.
