# MineSafeDrive — Architecture & Design Decision Records (ADR)

Dokumen ini mencatat alasan (*reasoning*), konteks operasional, *trade-off*, serta alternatif yang dipertimbangkan di balik keputusan-keputusan penting arsitektur, aturan bisnis, dan UI/UX pada platform **MineSafeDrive**.

> **Tujuan Dokumen:**
> - Menjadi sumber kebenaran (*single source of truth*) mengapa sistem dirancang seperti saat ini.
> - Mencegah regresi atau perubahan tidak sengaja terhadap keputusan yang sudah dipikirkan matang.
> - Mempercepat *onboarding* engineer baru, audit produksi, maupun diskusi dengan tim operasional/manajemen.

---

## Indeks Keputusan

| ID | Judul Keputusan | Kategori | Status |
|---|---|---|---|
| [ADR-001](#adr-001-live-operation-menggunakan-rolling-24-jam-bukan-reset-0000) | Live Operation Menggunakan *Rolling 24 Jam*, Bukan Reset `00:00` | Operasional & Domain | Accepted |
| [ADR-002](#adr-002-arsitektur-bff-native-nodejs--built-in-nodesqlite) | Arsitektur BFF Native Node.js + Built-in `node:sqlite` | Backend Architecture | Accepted |
| [ADR-003](#adr-003-shared-reference-counted-productionbridge-per-akun) | Shared Reference-Counted `ProductionBridge` per Akun | Scalability & Security | Accepted |
| [ADR-004](#adr-004-anti-ddos--anti-brute-force-berlapis-khusus-login) | Anti-DDoS & Anti-Brute-Force Berlapis Khusus Login | Security | Accepted |
| [ADR-005](#adr-005-4-kategori-keselamatan-bsd-di-atas-dms--fatigue-escalation-ketat) | 4 Kategori Keselamatan, Precedence BSD > DMS & Fatigue Escalation Ketat | Domain Safety Rules | Accepted |
| [ADR-006](#adr-006-auto-chunking-historis--7-hari--4-guardrail-maks-31-hari) | Auto-Chunking Historis > 7 Hari & 4 Guardrail (Maks. 31 Hari) | Reliability & Performance | Accepted |
| [ADR-007](#adr-007-hierarki-akun-pemilik-multi-owner--parameter-upstream-saccouont) | Hierarki Akun Pemilik Multi-Owner & Fail-Safe Upstream | Integration & Data Model | Accepted |
| [ADR-008](#adr-008-antrean-ffmpeg-terbatas-max-2-single-flight--lru-tile-pruner) | Antrean FFmpeg Terbatas (Max 2), Single-Flight & LRU Tile Pruner | Resource Protection | Accepted |
| [ADR-009](#adr-009-white-label-100-minesafedrive-tanpa-ekspos-identitas-upstream) | White-Label 100% MineSafeDrive Tanpa Ekspos Identitas Upstream | Branding & Security | Accepted |
| [ADR-010](#adr-010-isolasi-blocking-load-vs-silent-sse--dual-layer-notifikasi-mobile) | Isolasi *Blocking Load* vs *Silent SSE* & Dual-Layer Notifikasi Mobile | Realtime UX & Mobile | Accepted |
| [ADR-011](#adr-011-layout-hybrid-fluid-with-guardrail-pdf-scorecard--custom-selectdropdown) | Layout Hybrid *Fluid-with-Guardrail*, PDF Scorecard & Custom `SelectDropdown` | Frontend UI/UX | Accepted |
| [ADR-012](#adr-012-penyederhanaan-preset-periode-reports-hari-ini-24-jam-custom) | Penyederhanaan Preset Periode Reports (`Hari Ini`, `24 Jam`, `Custom`) | Frontend UI/UX | Accepted |
| [ADR-013](#adr-013-trip-report-resmi-via-reportbasetrip--sub-tab-terpisah) | Trip Report Resmi via `/Report/Base/Trip` & Sub-Tab Terpisah | Analytics & UX | Accepted |

---

## ADR-001: Live Operation Menggunakan *Rolling 24 Jam*, Bukan Reset `00:00`

- **Status:** Accepted *(ditegaskan kembali 2026-12-13)*
- **Modul Terkait:** `server/productionBridge.js` (`syncNow`), `web/src/components/LiveOperationsView.tsx`, `web/src/components/live/LiveKpiStrip.tsx`

### Konteks
Live Operation menampilkan KPI operasional, peta armada, dan *Live Alarm Feed* untuk ruang kontrol (*control room*) yang beroperasi **24/7** dengan pembagian Shift Siang (`06:00–18:00` WITA) dan Shift Malam (`18:00–06:00` WITA). Muncul pertanyaan apakah jendela data Live Operation sebaiknya dimulai dari pukul `00:00` hari ini atau menggunakan *rolling 24 jam* (`now - 24 jam`).

### Keputusan
Live Operation **tetap menggunakan jendela *Rolling 24 Jam* (`now - 24 jam`)** secara permanen.

### Alasan (*Reasoning*)
1. **Shift Malam Menyeberang Tengah Malam (`18:00–06:00`):** Jika layar di-reset keras pada `00:00`, alarm kritis yang masuk pukul `23:50–23:59` akan mendadak hilang dari *Live Feed* pada `00:01` padahal dispatcher shift malam sedang menanganinya (belum ACK / belum validasi True-False).
2. **Keamanan Deteksi *Fatigue Escalation* Lintas Tengah Malam:** Eskalasi fatigue membutuhkan `>= 2` event `#657`/`#673` dalam jendela **30 menit**. Bila pengemudi mengantuk pada `23:50` lalu mengantuk lagi pada `00:05`, pemotongan tepat di `00:00` akan membuang kejadian pertama sehingga peringatan *High Risk Fatigue* gagal terpicu.
3. **Kontinuitas *Situational Awareness* Dini Hari:** Pada pukul `00:05–02:00`, dispatcher tetap melihat tren & pola pelanggaran unit selama shift sebelumnya tanpa tampilan mendadak kosong `0`.
4. **Konsisten Lintas Zona Waktu Server:** `now - 24h` selalu tepat 24 jam penuh tanpa risiko pergeseran tanggal jika host server berjalan di UTC.

### Trade-off & Mitigasi
- **Trade-off:** Pada pagi hari (mis. `07:30` WITA), KPI Live Operation masih memuat kejadian hari sebelumnya (`07:30–23:59`), sehingga angkanya dapat berbeda dengan preset **Hari Ini** di menu Reports.
- **Mitigasi:** Untuk evaluasi harian yang bersih mulai `00:00` WITA, operator dan manajemen menggunakan tab **Reports & Analytics** dengan preset **Hari Ini**.

### Alternatif yang Dipertimbangkan
- *Reset keras di `00:00` WITA* — Ditolak karena berisiko menghilangkan alarm aktif shift malam & memutus deteksi Fatigue Escalation lintas tengah malam.
- *Toggle Hybrid (`Hari Ini` / `24 Jam`) di Live Operation* — Tidak dipilih saat ini untuk menjaga kesederhanaan tampilan *control room* dan satu sumber kebenaran KPI Live Operation.

---

## ADR-002: Arsitektur BFF Native Node.js + Built-in `node:sqlite`

- **Status:** Accepted
- **Modul Terkait:** `server/index.js`, `server/workflowDb.js`, `server/routes/*`

### Konteks
Platform membutuhkan proxy aman ke server upstream (OpenAPI + Web JWT), streaming SSE realtime, chunked upload GeoTIFF ratusan MB, byte-range video `.mp4`, dan penyimpanan status validasi lokal yang tahan *restart*.

### Keputusan
Menggunakan **native Node.js HTTP server** (tanpa Express/Fastify) dengan **modular router (`server/routes/*`)** dan database **built-in `node:sqlite` (`DatabaseSync`, WAL mode)**.

### Alasan (*Reasoning*)
1. **Zero-Dependency Security Surface & Kontrol Penuh Streaming:** Kontrol langsung atas `flushHeaders()`, padding SSE 2 KB, HTTP `206 Partial Content` untuk video, dan streaming upload 8 MB/chunk tanpa limit body bawaan framework.
2. **Instalasi Sederhana Tanpa Kompilasi Native C++:** `node:sqlite` sudah built-in di Node.js >= 22.5 sehingga tidak memerlukan `node-gyp` / Visual Studio Build Tools di Windows/Linux.
3. **Maintainable & Debuggable:** Komposisi modular (`config.js`, `logger.js`, `httpUtils.js`, `routes/*`) menjaga setiap file ringkas dan mudah diuji dengan `node:test`.

### Trade-off
- Memerlukan Node.js runtime **>= 22.5** (diuji di v26.13.0).
- SQLite cocok untuk deployment *single-instance*; bila suatu saat butuh *multi-node horizontal scaling*, layer `workflowDb.js` perlu dimigrasi ke PostgreSQL.

---

## ADR-003: Shared Reference-Counted `ProductionBridge` per Akun

- **Status:** Accepted
- **Modul Terkait:** `server/sessionManager.js`, `server/productionBridge.js`

### Konteks
Dalam operasi *control room*, 1 akun yang sama sering dipakai serentak oleh beberapa dispatcher di monitor berbeda (desktop + tablet + HP). Jika setiap login membuat *polling loop* 15 detik sendiri ke server upstream, beban jaringan dan RAM akan berlipat ganda.

### Keputusan
`SessionManager` membagikan **1 instance `ProductionBridge` ber-`refCount`** per akun unik (`userId` case-insensitive), dengan aturan keamanan wajib bahwa **setiap login baru tetap harus memverifikasi password langsung ke server upstream terlebih dahulu**.

### Alasan (*Reasoning*)
1. **Efisiensi Upstream & RAM:** 5 browser login dengan akun sama tetap hanya menjalankan 1 loop polling 15 detik dan 1 cache alarm di memori.
2. **Keamanan Tidak Dikompromikan:** Verifikasi kredensial tidak pernah di-bypass hanya karena bridge untuk `userId` tersebut sudah berjalan.
3. **Lifecycle Bersih:** Polling otomatis berhenti saat sesi terakhir milik akun tersebut logout atau kedaluwarsa (`refCount === 0`).

---

## ADR-004: Anti-DDoS & Anti-Brute-Force Berlapis Khusus Login

- **Status:** Accepted
- **Modul Terkait:** `server/loginRateLimiter.js`, `server/routes/authRoutes.js`

### Konteks
Karena endpoint `POST /api/auth/login` meneruskan verifikasi ke server upstream produksi, serangan *brute-force* atau *DDoS* pada halaman login dapat sekaligus membebani server upstream dan mengunci akun resmi.

### Keputusan
Menerapkan 5 lapis proteksi di sisi BFF sebelum menyentuh upstream: Real-IP extraction (`cf-connecting-ip`/`x-forwarded-for`), body limit `4 KB` + timeout `8s` (anti-Slowloris), concurrency cap (`3`/IP, `20` global), sliding-window burst limit (`10`/menit/IP, `60`/menit global), dan progressive lockout berbasis **pasangan `(IP + Account)`**.

### Alasan (*Reasoning*)
- **Kunci `(IP + Account)` Mencegah DoS Akun Resmi:** Jika penyerang mencoba menebak password akun operator dari IP luar hingga terkena *lockout*, operator asli di kantor/site (IP berbeda) tetap bisa login normal tanpa terblokir.

---

## ADR-005: 4 Kategori Keselamatan, Precedence BSD > DMS & Fatigue Escalation Ketat

- **Status:** Accepted
- **Modul Terkait:** `server/ms06Client.js`, `server/reportsEngine.js`, `tests/ms06Client.test.js`, `tests/reportsEngine.test.js`

### Konteks
Unit MDVR menghasilkan lebih dari 100 kode event (termasuk status teknis seperti video loss, ACC on/off, idle). Menampilkan semua event teknis akan menenggelamkan alarm keselamatan kritis (*alert fatigue*).

### Keputusan
1. **Hanya 4 kategori keselamatan** yang diizinkan masuk dashboard: `DMS`, `ADAS`, `BSD`, dan `OVERSPEED`.
2. **BSD (`669–672`) wajib dievaluasi sebelum DMS (`655–673`)** karena rentang kode numerik BSD berada di dalam rentang DMS.
3. **Fatigue Escalation** hanya menghitung kode **`657` (Fatigue Level 1)** dan **`673` (Fatigue Level 2)** dengan `validation !== 'false_alarm'`, terpicu bila **`>= 2` kejadian dalam `30` menit**.
4. **Konsistensi Terminologi:** Analitik kategori DMS selalu menggunakan istilah **DMS**, tidak dicampuradukkan dengan "Fatigue/Kantuk" karena DMS juga mencakup telepon, merokok, distraksi, dan sabuk pengaman.
5. **Konsistensi KPI ↔ Feed:** Kartu *Critical Alarm* dan *Overspeed* menggunakan logika identik (total 24 jam + breakdown `open · ditangani`, klik memfilter kategori/severity terkait).
6. **Kalibrasi Severity Berbasis Prioritas Risiko Lapangan *(diperbarui 2026-12-13)*:**
   - **Critical (4):** Difokuskan khusus pada risiko kantuk berat (`#657` Fatigue L1, `#673` Fatigue L2) dan sabotase/penghalangan kamera DMS (`#661` Camera Covered, `#662` IR Block).
   - **High (9):** `#19` Overspeed, `#648` FCW, `#650` PCW *(diturunkan dari Critical)*, `#653` HMW, `#655` Phone Call, `#663` Seatbelt, `#670` BSD Belakang *(diturunkan dari Critical)*, `#671` BSD Kiri, `#672` BSD Kanan.
   - **Medium (5):** `#651` LDW Kiri & `#652` LDW Kanan *(diturunkan dari High)*, `#658` Yawning, `#659` Distraksi, `#660` Off-Position.
   - **Low (3 + fallback):** `#647` Face ID, `#656` Merokok *(diturunkan dari Medium)*, `#669` BSD Depan *(diturunkan dari Medium)*.

### Alasan (*Reasoning*)
- Menjaga fokus dispatcher pada risiko kecelakaan nyata, mencegah salah klasifikasi event BSD menjadi DMS, memastikan suara & badge **Critical** benar-benar memprioritaskan ancaman fatigue dan kamera tertutup (mengurangi *critical alert fatigue* dari false positive PCW/BSD/LDW di jalan tambang), serta menjamin angka KPI selalu cocok 100% dengan daftar alarm ketika diklik.

---

## ADR-006: Auto-Chunking Historis > 7 Hari & 4 Guardrail (Maks. 31 Hari)

- **Status:** Accepted
- **Modul Terkait:** `server/ms06Client.js`, `server/productionBridge.js`, `web/src/components/DateTimeRangePicker.tsx`, `tests/historyRangeGuardrails.test.js`

### Konteks
Endpoint historis upstream menolak atau gagal mengembalikan data utuh ketika rentang query melebihi ~7 hari dalam 1 permintaan. Di sisi lain, tim membutuhkan laporan bulanan hingga 31 hari.

### Keputusan
Memecah otomatis query historis per jendela **≤ 6 hari** (`splitDateRange`) yang dilindungi oleh **4 guardrail**:
1. Concurrency terbatas (`2` chunk paralel), timeout historis `45 detik`, dan deduplikasi lintas potongan (berbasis `tracker_location` + `meitrackeventid`).
2. **In-Flight Deduplication** (`inFlightRangeQueries`) agar panggilan paralel `/api/reports/summary` dan `/api/alarms` hanya menembak upstream 1×.
3. **Bounded RAM `queryCache`** (TTL 120s, maks. 10 entri, maks. 100.000 objek alarm lintas cache).
4. **Hard Cap `31` Hari** di backend (`HTTP 400`) maupun frontend (`DateTimeRangePicker`).

### Alasan (*Reasoning*)
- Memberikan kemampuan laporan bulanan penuh tanpa membuat upstream timeout, tanpa menggandakan traffic, dan tanpa risiko *Out-of-Memory* (OOM) pada server Node.js.

---

## ADR-007: Hierarki Akun Pemilik Multi-Owner & Fail-Safe Upstream

- **Status:** Accepted
- **Modul Terkait:** `server/ms06Client.js` (`parseAccountHierarchy`, `getSimpleUserTree`), `server/productionBridge.js`, `tests/accountHierarchy.test.js`

### Konteks
Pada akun tingkat induk/dealer, perangkat tersebar ke beberapa sub-akun pemilik, bahkan satu unit fisik (mis. `BU089`) dapat terdaftar di lebih dari satu akun secara bersamaan (*many-to-many*) atau terduplikasi di array `trackers` milik satu akun.

### Keputusan
1. Mengambil pohon akun melalui `GET /User/GetSimpleUser?sAccouont=<sssid>` (**mempertahankan ejaan parameter literal upstream `sAccouont` dengan dua huruf `o`**).
2. Menyimpan kepemilikan sebagai array `ownerAccounts: string[]` + `primaryOwner: string` dengan deduplikasi IMEI per akun dan pemisahan unit langsung di bawah root (`<root> (Langsung)`).
3. **Fail-Safe & Auto-Hide UI:** Jika pemanggilan tree gagal atau akun yang login adalah sub-akun daun tanpa sub-akun ber-device, dashboard tetap berjalan normal dan dropdown filter pemilik otomatis disembunyikan.
4. Menyertakan `attachOwnerMeta()` di seluruh jalur data alarm (`syncNow`, `fetchAlarmsForRange`, dan `findAlarmByKey`) agar metadata pemilik tetap konsisten setelah validasi/update status.

---

## ADR-008: Antrean FFmpeg Terbatas (Max 2), Single-Flight & LRU Tile Pruner

- **Status:** Accepted
- **Modul Terkait:** `server/mediaTranscoder.js`, `server/customMapEngine.js`, `tests/mediaTranscoder.test.js`, `tests/customMapEngine.test.js`

### Konteks
Transcoding video `.avmsg` → `.mp4` (CPU-intensive) dan caching tile peta GeoTIFF (disk-intensive) dapat melumpuhkan server produksi dalam jangka panjang bila tidak dibatasi.

### Keputusan
- **FFmpeg Queue (`mediaTranscoder.js`):** Maksimal `2` proses paralel, *single-flight deduplication* (permintaan paralel untuk file sama menunggu 1 proses FFmpeg), dan `60s` timeout *kill guard*.
- **LRU Tile Cache Pruner (`customMapEngine.js`):** Pemangkasan otomatis file PNG tile terlama bila melebihi batas jumlah file (`MAP_TILE_CACHE_MAX_FILES=20000`) atau batas usia (`MAP_TILE_CACHE_MAX_AGE_DAYS=30`).

---

## ADR-009: White-Label 100% MineSafeDrive Tanpa Ekspos Identitas Upstream

- **Status:** Accepted
- **Modul Terkait:** Seluruh `web/src/**`, `web/public/manifest.webmanifest`, `server/reportsEngine.js`, `server/routes/*`

### Konteks
Platform ditujukan sebagai produk operasional **MineSafeDrive** untuk pengguna internal & klien tambang, bukan panel administrasi vendor perangkat.

### Keputusan
Seluruh antarmuka user — termasuk halaman login (tanpa menampilkan URL server upstream), judul halaman, badge, pesan error API, hingga nama file & header kolom CSV — **100% bersih** dari teks merek/server upstream. Identitas koneksi upstream hanya hidup di konfigurasi `.env` dan kode backend internal.

### Alasan (*Reasoning*)
- Menjaga konsistensi identitas brand **MineSafeDrive** sekaligus mengurangi *information disclosure* (tidak mengekspos endpoint/port upstream secara terbuka di layar login publik).

---

## ADR-010: Isolasi *Blocking Load* vs *Silent SSE* & Dual-Layer Notifikasi Mobile

- **Status:** Accepted
- **Modul Terkait:** `web/src/App.tsx`, `web/src/components/ReportsView.tsx`, `web/src/components/AppLoader.tsx`, `web/src/utils/sound.ts`

### Konteks
1. Saat user berada di halaman Reports lalu popup alarm realtime masuk via SSE, refresh latar belakang sebelumnya memicu *full-screen loading overlay* yang mengganggu atau membatalkan klik tombol user.
2. Di browser mobile (Android Chrome / iOS Safari), koneksi SSE kerap di-suspend OS saat layar terkunci atau tab berada di latar belakang, sehingga popup alarm tidak muncul.

### Keputusan
1. **Isolasi Counter Loading:** Memisahkan `activeBlockingCount` (aksi eksplisit user: ganti preset/filter/Refresh/Terapkan) dari `activeSilentCount` (refresh latar belakang dari SSE) ditambah `requestSeqRef` anti-race-condition.
2. **Dual-Layer Alarm Delivery:** Menggabungkan SSE (`/api/stream`) dengan **polling fallback 15 detik + sinkronisasi instan saat `visibilitychange`/`focus`**, *dedup Set*, mobile audio unlock pada interaksi pertama, serta OS Notification bar (`ServiceWorkerRegistration.showNotification`).

---

## ADR-011: Layout Hybrid *Fluid-with-Guardrail*, PDF Scorecard & Custom `SelectDropdown`

- **Status:** Accepted
- **Modul Terkait:** `web/src/App.tsx`, `web/src/index.css`, `web/src/components/SelectDropdown.tsx`, `web/src/components/ReportsView.tsx`

### Konteks
1. Pada monitor *ultrawide* atau saat *zoom out* di control room, container `max-w-7xl` menyisakan ruang kosong berlebihan di kiri/kanan.
2. Output Print/PDF laporan sebelumnya terpotong `max-h` pada Safety Scorecard dan terlalu panjang karena ikut mencetak tabel alarm mentah.
3. Elemen `<select>` native browser tampak kaku, tidak kontras di mode gelap, dan tidak mendukung pencarian untuk daftar unit/akun yang panjang.

### Keputusan
1. **Hybrid Fluid-with-Guardrail:** Header dan konten utama menggunakan `w-full max-w-[2400px]` dengan tinggi panel adaptif viewport (`xl:h-[calc(100vh-225px)]`), sementara `LoginPage.tsx` tetap dibatasi `max-w-6xl` agar proporsional.
2. **Print/PDF Fokus Manajemen:** Menyembunyikan *Tabel Laporan Alarm Detail* (`no-print`), memindahkan *Safety Scorecard Armada* tepat setelah *Average Speed Armada & Deteksi Overspeed* (default mode *Tren Harian*), dan mencetak seluruh baris Scorecard tanpa terpotong dengan header tabel berulang tiap halaman.
3. **Custom Modern `SelectDropdown.tsx`:** Mengganti seluruh 16 `<select>` native dengan komponen popover berbasis `ReactDOM.createPortal` (`z-[55]`), auto-flip vertikal, *built-in search* otomatis (≥ 8 opsi, tanpa auto-focus pada layar sentuh), *active highlight* + quick-clear, dot indikator warna, dan navigasi keyboard penuh tanpa menambah dependency pihak ketiga.

---

## ADR-012: Penyederhanaan Preset Periode Reports (`Hari Ini`, `24 Jam`, `Custom`)

- **Status:** Accepted *(2026-12-13)*
- **Modul Terkait:** `web/src/components/reports/ReportsFilterToolbar.tsx`, `web/src/components/reports/reportUtils.ts`

### Konteks
Toolbar periode Reports sebelumnya memiliki 7 tombol preset (`Hari Ini`, `24 Jam`, `3 Hari`, `7 Hari`, `14 Hari`, `30 Hari`, `Custom`). Dalam praktik lapangan, operator lebih sering memilih tanggal spesifik (mis. awal–akhir minggu atau awal–akhir bulan/shift) melalui kalender **Custom**.

### Keputusan
Menghapus preset `3 Hari`, `7 Hari`, `14 Hari`, dan `30 Hari` dari toolbar Reports, menyisakan **`Hari Ini`**, **`24 Jam`**, dan **`Custom`** (tetap mendukung rentang fleksibel hingga 31 hari melalui mekanisme auto-chunking pada [ADR-006](#adr-006-auto-chunking-historis--7-hari--4-guardrail-maks-31-hari)).

### Alasan (*Reasoning*)
- Mengurangi kepadatan visual toolbar di desktop maupun mobile.
- Menghindari klik tidak sengaja ke rentang 14/30 hari yang memicu query multi-chunk panjang saat operator sebenarnya hanya ingin memilih rentang tanggal tertentu via kalender Custom.

---

## ADR-013: Trip Report Resmi via `/Report/Base/Trip` & Sub-Tab Terpisah

- **Status:** Accepted *(2026-12-13)*
- **Modul Terkait:** `server/ms06Client.js`, `server/productionBridge.js`, `server/reportsEngine.js`, `server/routes/reportRoutes.js`, `web/src/components/ReportsView.tsx`, `web/src/components/reports/TripReportCard.tsx`

### Konteks
Tim operasional membutuhkan laporan **Trip Report** (*Trip Count*, *Total Mileage km*, *Driving Duration*, *Average Speed*, *Max Speed*). Data alarm (`HistoryAlarm`) tidak dapat dipakai karena kendaraan yang berkendara tanpa pelanggaran tidak muncul pada histori alarm.

### Keputusan
1. Mengambil data langsung dari endpoint resmi **`GET /Report/Base/Trip`** (headers `X-Imeis` + `x-account`), bukan mengestimasi dari alarm, dengan auto-chunking ≤ 6 hari (maks. 31 hari), in-flight deduplication (`inFlightTripQueries`), dan bounded cache (`tripQueryCache`).
2. Menempatkan **Trip Report** sebagai **Sub-Tab terpisah** (`Safety & Alarm Report` | `Trip Report`) di halaman **Reports & Analytics**.

### Alasan (*Reasoning*)
- **Akurasi 100% Identik Server Produksi:** Untuk rentang tunggal (≤ 6 hari), angka agregasi `Trip.Sum` & `Trip.SumDetail` upstream dipertahankan persis; untuk multi-chunk (> 6 hari), durasi & mileage dijumlahkan dan kecepatan rata-rata dihitung berbobot durasi.
- **Efisiensi Upstream & Print/PDF Bersih:** Pemisahan Sub-Tab memastikan `/api/reports/trips` hanya dipanggil ketika user benar-benar membuka tab *Trip Report*, dan **Print / PDF** mencetak laporan yang sedang aktif secara ringkas tanpa tumpang tindih dengan Safety Scorecard.

---

## ADR-014: GeoFence Report Resmi via `/Report/Geofence/InOutArea` Terpisah dari Alarm Keselamatan

- **Status:** Accepted *(2026-12-13)*
- **Modul Terkait:** `server/config.js`, `server/ms06Client.js`, `server/productionBridge.js`, `server/reportsEngine.js`, `server/routes/reportRoutes.js`, `web/src/components/ReportsView.tsx`, `web/src/components/reports/ReportsFilterToolbar.tsx`, `web/src/components/reports/GeofenceReportCard.tsx`

### Konteks
Tim operasional membutuhkan laporan aktivitas keluar/masuk area GeoFence (waktu masuk, waktu keluar, durasi tinggal / *dwell time*, area yang dimasuki, dan lokasi GPS). Di sisi lain, **Domain Invariant #1** melarang memasukkan event non-safety ke dalam *Live Alarm Feed* maupun *Safety & Alarm Report* agar KPI keselamatan (`DMS`, `ADAS`, `BSD`, `OVERSPEED`) tidak tercemar oleh ratusan event operasional pintu gerbang/loading area setiap hari.

### Keputusan
1. Mengambil data langsung dari endpoint resmi **`GET /Report/Geofence/InOutArea`** (dengan parameter query wajib `account=<userId>` + headers `Authorization: Bearer`, `x-account`, `X-Imeis`), menggunakan **IMEI batching** (`30`), auto-chunking ≤ 6 hari (maks. 31 hari), **adaptive split-on-timeout** hingga jendela 12 jam, in-flight deduplication (`inFlightGeofenceQueries`), dan bounded `geofenceQueryCache`.
2. Menempatkan **GeoFence Report** sebagai **Sub-Tab ke-3** (`Safety & Alarm Report` | `Trip Report` | `GeoFence Report`) di halaman **Reports & Analytics**, dengan filter **Area GeoFence** dievaluasi instan dari cache BFF sembari mempertahankan daftar penuh `areaOptions`.

### Alasan (*Reasoning*)
- **Menjaga Kemurnian Domain Keselamatan:** Alarm keselamatan (`DMS/ADAS/BSD/OVERSPEED`) tetap 100% terpisah dari aktivitas keluar/masuk area operasional.
- **Akurasi Data Upstream + Toleransi Quirk:** Endpoint resmi sudah menyediakan pasangan `in_time`, `out_time`, `stop_times` (`HH:MM:SS`), `area_name`, `area_type`, serta `start_address`/`stop_address`. Parser BFF sekaligus menangani quirk `message: "falied"`, konversi `in_out_area_sum` bertipe string, dan penghitungan `activeDeviceCount` dari unit unik yang benar-benar mencatat aktivitas (`entryExitCount > 0`).
- **Performa & Responsivitas:** Karena cache BFF menyimpan hasil penuh per `(from, to, owner, imei)`, perpindahan filter **Area GeoFence** pada dropdown maupun klik bar di grafik berlangsung instan tanpa memanggil ulang server upstream.

### Trade-off / Alternatif
- **Alternatif ditolak:** Mengaktifkan kode alarm GeoFence ke dalam `HistoryAlarm` safety feed (ditolak karena melanggar Domain Invariant 4 kategori keselamatan dan tidak menyediakan durasi tinggal `stop_times` maupun pasangan masuk–keluar yang utuh).
- **Trade-off diterima:** Untuk rentang multi-chunk (> 6 hari) atau skala armada besar, hasil `InOutArea.Detail` tetap dibatasi `MS06_GEOFENCE_DETAIL_LIMIT=500` per potongan agar ukuran payload dan RAM BFF selalu terkendali.

---

## ADR-015: Dedicated Non-KeepAlive IPv4 Agent, Hard Deadline Timer & Auto-Retry Cerdas untuk Autentikasi Upstream

- **Status:** Accepted *(2026-12-14)*
- **Modul Terkait:** `server/ms06Client.js`, `server/sessionManager.js`, `server/config.js`, `server/index.js`, `tests/ms06Client.test.js`

### Konteks
Di lingkungan produksi/development pada Node.js modern (v22–v26), proses login user kerap mengalami error intermiten HTTP `502` (`"Gagal terhubung ke server autentikasi. Silakan coba beberapa saat lagi."`) dengan log backend:
`MS06_TIMEOUT: /openapi/api/Login (durationMs: ~20280)`.
Pada percobaan ulang manual beberapa detik kemudian, login langsung berhasil cepat (`< 2 detik`).

Analisis akar masalah menemukan kombinasi 3 faktor:
1. Sejak Node.js 19+, `https.globalAgent` mengaktifkan `keepAlive: true` secara default. Saat koneksi TCP idle ke upstream (`203.80.15.30:37495`) di-drop diam-diam (*silent drop*) oleh NAT/ISP atau firewall server upstream tanpa paket `FIN`/`RST`, Node me-reuse *half-open socket* yang sudah mati dan menggantung penuh hingga timeout `20 detik`.
2. `ensureToken()` (`/openapi/api/Login`) dan `ensureWebAuth()` (`/Login/UserLoginWithCaptcha`) sebelumnya hanya melakukan **1 percobaan tanpa retry**, serta bergantung hanya pada socket inactivity `timeout` tanpa *hard overall deadline* (yang juga mencakup DNS/TLS handshake) dan tanpa memaksa IPv4 (`family: 4`).

### Keputusan
1. **Dedicated Non-KeepAlive Agent + IPv4 Pinning:** Setiap instance `Ms06Client` membuat `http.Agent({ keepAlive: false })` & `https.Agent({ keepAlive: false, rejectUnauthorized: strictSsl })` tersendiri, mengirim header default `Connection: close`, dan memaksa `family: 4` pada `transport.request()`.
2. **Hard Overall Deadline Timer:** `_request()` memasang timer deadline menyeluruh (mencakup DNS + TLS handshake + transfer body) dengan guard `settled` agar tidak ada request yang hang melampaui batas atau memicu double-callback.
3. **Auto-Retry Cerdas Terbatas (`_runLoginWithRetry` + `isTransientTransportError`):**
   - Diterapkan pada `ensureToken()` (`/openapi/api/Login`) dan `ensureWebAuth()` (`/Login/UserLoginWithCaptcha`).
   - Default hingga `MS06_LOGIN_MAX_RETRIES=3` percobaan dengan timeout adaptif `10s → 10s → 15s` (`MS06_LOGIN_TIMEOUT_MS=10000`) dan backoff ringan `400ms → 800ms`.
   - Retry **hanya** dijalankan untuk error transport/timeout/5xx sementara (`MS06_TIMEOUT`, `ECONNRESET`, `ETIMEDOUT`, `EPIPE`, `EAI_AGAIN`, `ENOTFOUND`, `MS06_NON_JSON`).
   - Error kredensial salah (`MS06_LOGIN_FAILED` / `MS06_WEB_LOGIN_FAILED`) dan error sertifikat TLS permanen (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, dll.) **wajib gagal instan di percobaan ke-1 tanpa retry**.
   - Setiap retry dan pemulihan dicatat melalui structured logger (`MS06 login transient error, retrying` & `MS06 login succeeded after retry`).

### Alasan (*Reasoning*)
- Menghilangkan kelas kegagalan *half-open keep-alive socket* di akar transport tanpa menunggu timeout 20 detik sia-sia pada socket mati.
- Tetap aman terhadap brute-force & beban upstream: salah password tidak pernah memicu 3× tembak ke upstream dan tidak memperlambat respons `401` bagi operator.
- Mudah diamati (*debuggable*) karena setiap kejadian retry mencatat `endpoint`, `attempt`, `elapsedMs`, dan `reason` di log server.

### Trade-off / Alternatif
- **Alternatif ditolak:** Sekadar menaikkan timeout login dari `20s` menjadi `45s` (ditolak karena pada *half-open socket*, menunggu 45 detik tetap berakhir timeout dan memperburuk UX login).
- **Trade-off diterima:** Mematikan `keepAlive` menambah overhead 1× TCP/TLS handshake (~100–250 ms) per request ke MS06, namun jauh lebih stabil untuk pola polling 15 detik & login dibanding risiko hang 20 detik akibat *silent drop* NAT/firewall.

---

## ADR-016: Native Live Video Streaming MDVR (Zero-Transcode WebCodecs Proxy, Single-Flight Sharing & Auto-Fallback MJPEG)

- **Status:** Accepted *(2026-12-15)*
- **Modul Terkait:** `server/liveStreamManager.js`, `server/routes/liveStreamRoutes.js`, `server/index.js`, `server/config.js`, `web/src/components/LiveVideoModal.tsx`, `web/src/components/streaming/*`, `tests/liveStreamManager.test.js`

### Konteks
Operator membutuhkan fitur **Live Streaming Kamera MDVR** dari dashboard MineSafeDrive tanpa membebani server (termasuk VM 1.6 GB RAM) dan tanpa memboroskan kuota SIM GSM pada unit MDVR. Manual MS03 (2023) hanya menyarankan embed `<iframe>` (`video.aspx`), namun server produksi MS06 mengirimkan header `X-Frame-Options: SAMEORIGIN`, melanggar prinsip 100% white-label, dan tidak memungkinkan kontrol kuota SIM / *stream sharing*.

Inspeksi wire-protocol langsung pada DVR Media Server MS06 (`wss://<host>:34011/2/<imei>/<ch>/0/1/0/1/0/2/0`) menunjukkan:
1. Membuka koneksi WebSocket langsung memicu perintah *Start Stream* ke MDVR, dan menutupnya langsung menghentikan stream.
2. Perpindahan kualitas **HD/SD** dilakukan in-band melalui pesan JSON `{"type":"SWITCH_BITRATE","data":{"bitrate":0|1}}` (`0=HD`, `1=SD`), sedangkan **Audio ON/OFF** melalui `{"type":"SWITCH_AUDIO","data":{"audio":1|0}}`.
3. Media server mengirim JSON `VIDEO_MIME` (`hvc1.1.68480.L0`) & `AUDIO_MIME` (`mp4a.40.2` AAC-LC) diikuti paket biner ber-header **10 byte** (`0x01` VPS/SPS/PPS, `0x02` Annex-B video frame 25 FPS, `0x03` 2-byte `AudioSpecificConfig`, `0x04` raw AAC-LC audio frame).

### Keputusan
1. **BFF Zero-Transcode WebSocket Proxy + Single-Flight Stream Sharing (`LiveStreamManager`):**
   - Endpoint `/api/live-stream/ws` dan `/api/live-stream/mjpeg` memvalidasi sesi `ms06_sid`, kepemilikan IMEI (`403` lintas akun), serta **wajib `online === true && accOn === true`** (menolak `409 Conflict` bila unit offline atau status `ACC OFF`/`unknown`), lalu membuka **1 koneksi WebSocket upstream per `(imei, channel, streamType)`** yang dibagikan ke seluruh penonton simultan (kuota SIM tetap **1×**).
   - Mengirim `SWITCH_BITRATE=0` saat `streamType=0` (HD), serta mengelola audio upstream secara dinamis berbasis reference-count (`SWITCH_AUDIO=1` saat ada ≥ 1 penonton ber-audio, otomatis `SWITCH_AUDIO=0` saat semua penonton mute) dengan hanya mengirim paket `0x03`/`0x04` ke penonton yang mengaktifkan suara.
   - Menyimpan *cache* `VIDEO_MIME`, `AUDIO_MIME`, paket konfigurasi `0x01`/`0x03`, dan GOP aktif terakhir (dibatasi `60` frame / `2 MB`) agar penonton ke-2 dst. langsung melihat gambar & suara instan.
   - Menutup upstream otomatis (`LIVE_STREAM_GRACE_CLOSE_MS=2000`) segera setelah penonton terakhir keluar, dilengkapi stall watchdog (`20s`), batas per akun `LIVE_STREAM_MAX_PER_ACCOUNT=16` (mendukung hingga `4×4` = 16 kamera serentak & multi-channel dari unit yang sama), dan batas global `LIVE_STREAM_MAX_CONCURRENT=32`.
2. **Engine Player Reusable (`useLiveStreamPlayer.ts` + `LiveStreamViewport.tsx`) & Menu `Streaming` Multi-Device (`StreamingView.tsx`):**
   - Seluruh logic decoding **WebCodecs (`VideoDecoder` + `AudioDecoder` + Web Audio API)** dan **auto-fallback MJPEG** diekstrak ke hook reusable `useLiveStreamPlayer.ts` yang dipakai bersama oleh `LiveVideoModal.tsx` dan menu **`Streaming`** (`1×1`, `2×2`, `3×3`, `4×4` hingga 16 kamera).
   - **Stabilitas 16-Grid di Browser:** *Lazy `AudioContext`* (hanya dibuat saat tile di-unmute; mode grid memakai **Exclusive Audio** maks. 1 sumber suara aktif agar 16 tile tidak membebani slot audio browser), *hardware-to-software WebCodecs fallback* (`prefer-hardware` → `no-preference`) bila slot dekoder GPU habis pada grid padat, serta *aggressive delta-frame drop* (`decodeQueueSize > 3` di mode `3×3`/`4×4`).
   - **Mode Auto-Fallback (`compat`):** Jika browser tidak memiliki `VideoDecoder` (mis. akses HTTP non-HTTPS `http://203.80.15.7:4000` karena WebCodecs wajib *SecureContext*) atau tidak mendukung dekoder HEVC, UI otomatis beralih ke `/api/live-stream/mjpeg` (`10 FPS`, dibatasi `LIVE_STREAM_MAX_COMPAT_FFMPEG=2`) sambil menampilkan banner edukasi di halaman Streaming.
3. **Kontrol Anti-Bocor Kuota GSM & Guard ACC ON:**
   - On-demand only (**khusus unit online & `ACC ON`**; tombol `Live` otomatis dinonaktifkan saat `ACC OFF`, dan stream aktif di `LiveVideoModal` otomatis dihentikan seketika jika `accOn` berubah menjadi `false` di tengah sesi), default **Sub-Stream (`SD`)** dengan opsi toggle **HD**, serta auto-pause saat tab tidak aktif `> 30 detik` (tanpa countdown timer paksa agar tidak mengganggu pemantauan operator).

### Trade-off / Alternatif
- **Alternatif ditolak:** Embed `<iframe>` `video.aspx` (diblokir `SAMEORIGIN`, tidak white-label, tidak ada stream sharing / watchdog kuota) dan transcoding `libx264` penuh per penonton (memicu OOM pada VM 1.6 GB).
- **Trade-off diterima:** Mode fallback MJPEG (saat akses non-HTTPS atau browser tanpa HEVC) dibatasi 10 FPS dan maks. 1 proses FFmpeg paralel untuk melindungi RAM/CPU server hingga akses beralih ke HTTPS penuh.

---

## ADR-017: Generic Outbound Webhook Notifier untuk Integrasi Eksternal (`n8n / Make → WAHA / WhatsApp`)

- **Status:** Accepted *(2026-12-15)*
- **Modul Terkait:** `server/webhookNotifier.js`, `server/routes/webhookRoutes.js`, `server/workflowDb.js`, `web/src/components/WebhookSettingsModal.tsx`, `tests/webhookNotifier.test.js`

### Konteks
Operator membutuhkan notifikasi alarm keselamatan kritis (**Critical**, **Overspeed**, dan **Fatigue Escalation**) terkirim otomatis ke grup WhatsApp melalui **WAHA** yang dikelola terpisah oleh tim otomasi menggunakan **n8n**. Menanamkan kredensial/client WAHA secara ketat di dalam MineSafeDrive akan menciptakan ketergantungan kuat ke satu vendor WhatsApp gateway dan menyulitkan perubahan alur orkestrasi oleh tim eksternal.

### Keputusan
1. Membangun **Generic Outbound Webhook Engine** (`server/webhookNotifier.js`) dengan antrean *non-blocking* FIFO berbatas (`WEBHOOK_MAX_QUEUE=100`), pacing `500ms`, timeout `10s`, auto-retry `2×`, deduplikasi persisten per `alarmKey`, cooldown per `(akun + IMEI + eventCode)`, penandatanganan opsional **HMAC-SHA256** (`X-MineSafeDrive-Signature`), dukungan *Custom HTTP Headers*, dan proteksi SSRF cloud metadata (`169.254.169.254`).
2. Melampirkan `message.text` siap kirim (100% white-label) serta **inline Base64 snapshot** (`media.snapshotBase64`, menunggu cache foto MDVR siap maks. `8s` lalu otomatis fallback ke teks bila foto belum terunggah) agar workflow n8n → WAHA dapat langsung memanggil `/api/sendImage` atau `/api/sendText` tanpa login ulang ke MineSafeDrive.

### Alasan (*Reasoning*)
- Pemisahan tanggung jawab (*loose coupling*): tim n8n/WAHA bebas mengatur routing grup, jam operasional, atau berpindah gateway tanpa ubah kode MineSafeDrive.
- Pengiriman *non-blocking* + bounded queue menjamin gangguan jaringan di pihak webhook tidak pernah memperlambat polling 15 detik maupun SSE dashboard.

---

## ADR-018: Tracking History (GPS Route Playback Maks. 24 Jam) dengan Adaptive Parallel Pagination, Smart Simplification & Explicit Load

- **Status:** Accepted *(2026-12-15)*
- **Modul Terkait:** `server/ms06Client.js`, `server/productionBridge.js`, `server/routes/reportRoutes.js`, `server/reportsEngine.js`, `web/src/components/reports/TrackingHistoryCard.tsx`, `web/src/components/reports/HistoryPlaybackMap.tsx`, `tests/historyTracking.test.js`

### Konteks
Operator memerlukan fitur pemutaran ulang rute GPS (**Tracking History**) di dalam **Report & Analytics** dengan batas maksimal **24 jam**. Pengujian pada armada produksi menunjukkan:
1. `POST /Location/GetHistories` mengompresi segmen parkir panjang menjadi 1 item `isStop: true` (`parkingDurtion`, `meidaInfo`), sehingga `value.length` jauh lebih kecil daripada `pageSize`.
2. Unit aktif dengan interval pelaporan 1 Hz menghasilkan **`63.000+` rekaman** dalam 24 jam — pagination sekuensial `20 × 1.000` memotong rute di ~30% awal, sedangkan mengirim 60.000 objek mentah ke Leaflet membuat browser tersendat.
3. Auto-fetch seketika saat klik unit memicu beban query besar sebelum operator sempat mengatur periode waktu.

### Keputusan
1. **Adaptive Parallel Pagination (`getHistoryTrack`):** Halaman 1 membaca `totalCount` dan ukuran step aktual (`endIndex - beginIndex + 1`), lalu halaman sisanya ditarik paralel terbatas (`4` worker hingga `MS06_HISTORY_TRACK_MAX_PAGES=120`, default `pageSize=5000`) sehingga 24 jam penuh (`63.000–120.000` rekaman) tertarik utuh dalam beberapa detik.
2. **Backend Smart Track Simplification (`simplifyHistoryTrackPoints`):** Seluruh KPI (jarak, durasi, kecepatan), **100% titik berhenti (`stops`)**, dan **100% pin alarm safety (`alarmPins`, ketat 4 kategori `DMS`/`ADAS`/`BSD`/`OVERSPEED`)** dihitung dari 100% data valid asli. Array titik visual diringkas ke maks. `3.000` titik (`HISTORY_TRACK_MAX_RENDER_POINTS=3000`) sambil mempertahankan 100% titik awal/akhir, semua Stop, semua Alarm Safety, transisi ACC, belokan tajam (`≥ 18°`), dan perpindahan zona kecepatan, dengan remapping presisi `pointIndex`.
3. **Explicit Load UX:** Pemilihan unit maupun perubahan periode di sub-tab `Tracking History` **tidak** memicu fetch otomatis — rute hanya ditarik saat operator menekan tombol **`Tampilkan Tracking`**.

### Trade-off / Alternatif
- **Alternatif ditolak:** Mengirim seluruh 60.000 titik mentah ke browser (boros memori & lag saat scrubbing) atau memotong di 20.000 record (kehilangan ~16 jam terakhir rute).
- **Trade-off diterima:** Titik lurus 1-detik antar belokan diringkas di peta & CSV playback, sementara seluruh angka KPI, daftar berhenti, dan seluruh pin alarm safety tetap 100% presisi dari data penuh.

---

## Panduan Menambah ADR Baru
Setiap kali terjadi keputusan penting baru (perubahan aturan bisnis, arsitektur, keamanan, atau pola UX), tambahkan entri baru di bagian bawah dengan format nomor urut **`ADR-019`, `ADR-020`, ...** yang mencakup:
1. **Status & Modul Terkait**
2. **Konteks** (masalah nyata yang dihadapi)
3. **Keputusan** (apa yang dipilih)
4. **Alasan (*Reasoning*)** (mengapa dipilih)
5. **Trade-off / Alternatif** (risiko yang diterima & opsi lain yang ditolak)
