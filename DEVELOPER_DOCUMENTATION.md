# MineSafeDrive — Fleet Safety & Fatigue Monitoring (Developer Handover Documentation)

> **Versi Dokumen:** 2.18.0 (Kesiapan Skala 100+ Unit: Anti Alert Fatigue Popup/Suara, Priority Queue, Audio Cooldown 4s, Lightweight `fleet_update`, & Background Non-Blocking Full Reconcile 24 Jam + Fix OSM `Referrer-Policy` & MDVR 300 1080p HD / Edge WebCodecs SPS Parser)  
> **Brand / Aplikasi:** **MineSafeDrive** *(terhubung ke Meitrack MS06 Production)*  
> **Direktori Proyek:** `mdvr-production-dashboard`  
> **Repository Git:** `https://github.com/rusyantonet/mdvr-production-dashboard` (branch `main`, format hash `SHA-1`)  
> **Target Pembaca:** Backend Engineer, Frontend Engineer, DevOps / GIS Engineer yang melanjutkan pengembangan & deployment aplikasi.

---

## Daftar Isi
1. [Ringkasan Proyek](#1-ringkasan-proyek)
2. [Spesifikasi Lingkungan Development & Tech Stack](#2-spesifikasi-lingkungan-development--tech-stack)
3. [Struktur Direktori & Pemetaan Modul](#3-struktur-direktori--pemetaan-modul)
4. [Daftar Fitur & Aturan Bisnis](#4-daftar-fitur--aturan-bisnis)
5. [Arsitektur Sistem & Flowchart](#5-arsitektur-sistem--flowchart)
6. [Desain & Relasi Database](#6-desain--relasi-database)
7. [Referensi API Internal (BFF) & Integrasi MS06](#7-referensi-api-internal-bff--integrasi-ms06)
8. [Konfigurasi Environment Variables (.env)](#8-konfigurasi-environment-variables-env)
9. [Panduan Menjalankan di Lokal & Testing](#9-panduan-menjalankan-di-lokal--testing)
10. [Checklist Wajib Sebelum Deployment Production](#10-checklist-wajib-sebelum-deployment-production)
11. [Rekomendasi Spesifikasi Server untuk Deployment](#11-rekomendasi-spesifikasi-server-untuk-deployment)
12. [Catatan Pengembangan Lanjutan (Roadmap)](#12-catatan-pengembangan-lanjutan-roadmap)

---

## 1. Ringkasan Proyek

**MineSafeDrive** (MDVR Production Fleet Dashboard & Safety Reporting) adalah platform web monitoring keselamatan armada (*fatigue & active safety monitoring*) yang terhubung secara realtime ke server **Meitrack MS06 Production** (`https://msd.snctechnologies.com:37495`).

Aplikasi dibangun dengan pola **BFF (Backend-for-Frontend)** menggunakan **Node.js** + **SQLite (built-in `node:sqlite`)** di sisi server, serta **React + TypeScript + Vite + Tailwind CSS v4** di sisi frontend. Server Node.js sekaligus melayani API, realtime event stream (SSE), proxy media MDVR (foto & video transcoding), dynamic XYZ tile server untuk peta drone **GeoTIFF/COG**, dan static production SPA (`web/dist`).

**Tujuan utama platform:**
- Menyediakan tampilan *control room* modern (Desktop, Mobile, & installable **PWA**) untuk memantau alarm keselamatan (**DMS, ADAS, BSD, Overspeed**) secara realtime.
- Mendukung **multi-account** langsung menggunakan kredensial akun MS06 (data unit, alarm, media, dan custom map terisolasi penuh per akun).
- Memungkinkan dispatcher melakukan **Validasi Alarm 2 Arah (True Alarm / False Alarm)** langsung dari platform baru (dengan shortcut keyboard `T`/`F` & Auto-Next) dan otomatis tersinkronisasi ke server MS06 Production.
- Menampilkan **analitik keselamatan mendalam** dengan kalender custom tanggal + jam (Jam Rawan DMS, Shift Siang vs Malam, Escalation Fatigue Berulang, Safety Scorecard, Tren Harian, dan Kecepatan/Overspeed).
- Menampilkan posisi armada pada **Live Fleet Map** dengan dukungan **Multi-Layer Custom GeoTIFF / COG** (ortofoto drone tambang berukuran ratusan MB) yang otomatis terload sesuai akun aktif.
- Menyediakan pengalaman visual & notifikasi siap produksi: **Custom Mechanical Pendulum Full-Screen Loader** berlogo **MineSafeDrive**, **`react-loading-indicators`** di semua komponen inline, **Custom Audio Alerts** (`.mp3`/`.wav`/`.ogg`/`.m4a`) yang dapat diganti tanpa rebuild, serta popup notifikasi mobile + OS notification bar yang tahan suspend SSE.

---

## 2. Spesifikasi Lingkungan Development & Tech Stack

### 2.1 Lingkungan Development yang Digunakan
| Komponen | Spesifikasi Development |
|---|---|
| **Sistem Operasi** | Windows 11 x64 (`win32`, build `10.0.26300`) |
| **CPU (Dev Machine)** | Intel Core i7-13700H (20 logical cores) |
| **RAM (Dev Machine)** | 16 GB (~13.7 GB usable) |
| **Node.js Runtime** | **v26.13.0** *(wajib Node.js >= 22.5 karena memakai built-in `node:sqlite` `DatabaseSync`)* |
| **Package Manager** | npm `11.20.0` |
| **Video Transcoder** | FFmpeg `9.1` (opsional, untuk konversi `.avmsg` → `.mp4` playable di browser) |
| **Public Tunnel (Dev)** | Cloudflare Tunnel (`cloudflared` via `--protocol http2 --edge-ip-version 4`) |

### 2.2 Tech Stack Backend (`server/`)
| Layer | Teknologi / Paket | Versi | Fungsi |
|---|---|---|---|
| **HTTP Server & BFF** | Native Node.js `http`, `https`, `fs`, `zlib`, `crypto` | Built-in | Zero-framework overhead, full control atas streaming upload, SSE, dan byte-range video |
| **Database** | Built-in `node:sqlite` (`DatabaseSync`, WAL mode) | Built-in | Menyimpan workflow alarm, status validasi MS06, dan metadata custom GeoTIFF map |
| **GIS / GeoTIFF Engine** | `geotiff` | `^3.0.5` | Membaca internal tiles, overviews, `readRGB()` (YCbCr→RGB), dan 1-bit mask IFD |
| **CRS / Proyeksi Peta** | `geotiff-geokeys-to-proj4` + `proj4` | `^2026.12.12` / `^2.23.0` | Konversi otomatis CRS (WGS84, Web Mercator, UTM Zona 46–54 N/S, dll) |
| **WebSocket Live Proxy** | `ws` | `^8.18.0` | Server/client WebSocket BFF untuk zero-transcode Live Video Streaming MDVR + single-flight sharing |
| **Video Conversion** | `ffmpeg` CLI (`child_process.spawn`) | `9.1` | Transcoding/remux video `.avmsg` MDVR menjadi `.mp4` (H.264/AAC) & fallback live MJPEG untuk browser non-WebCodecs/non-HEVC |

### 2.3 Tech Stack Frontend (`web/`)
| Layer | Teknologi / Paket | Versi | Fungsi |
|---|---|---|---|
| **UI Library** | `react`, `react-dom` | `^19.1.0` | SPA component architecture |
| **Language** | `typescript` | `^5.8.3` | Strict static typing |
| **Build Tool** | `vite` + `@vitejs/plugin-react` | `^6.3.5` / `^4.5.0` | Fast HMR & code-split production bundle (`index`, `charts`, `map`) |
| **Styling** | `tailwindcss` + `@tailwindcss/vite` | `^4.1.8` | Utility-first styling + Dark/Light mode (`@custom-variant dark`) |
| **Charts / Analytics** | `recharts` | `^2.15.3` | LineChart, BarChart, ComposedChart untuk tren alarm, shift, & kecepatan |
| **Interactive Map** | `leaflet` + `@types/leaflet` | `^1.9.4` / `^1.9.18` | Peta armada realtime + multi-layer XYZ Custom GeoTIFF overlays |
| **Icons** | `lucide-react` | `^0.511.0` | Ikon UI konsisten & ringan |
| **Toast Notifications** | `sonner` | `^2.0.8` | Notifikasi feedback aksi non-blocking (sync, validasi, upload map) |
| **Loading Indicators** | `react-loading-indicators` + HTML5 Canvas | `^1.0.1` | Indikator inline (`ThreeDot`, `OrbitProgress`) + 3-DOF Brand Pendulum Canvas untuk full-screen overlay |
| **Typography & PWA** | Google Fonts + Web App Manifest + Service Worker | Native | `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), installable Desktop & Mobile PWA |

---

## 3. Struktur Direktori & Pemetaan Modul

```text
mdvr-production-dashboard/
├── .env                          # Konfigurasi runtime lokal (JANGAN di-commit ke Git!)
├── .env.example                  # Template variabel lingkungan
├── package.json                  # Script utama & dependency backend (geotiff, proj4)
├── AGENTS.md                     # Workspace rules & guardrail permanen proyek MineSafeDrive
├── ARCHITECTURE_DECISIONS.md     # Architecture Decision Records (ADR) — catatan reasoning & trade-off keputusan desain/teknis
├── CHANGELOG.md                  # Catatan riwayat perubahan tiap versi (Keep a Changelog)
├── DATA_DICTIONARY_AND_FORMULAS.md # Kamus data lengkap: sumber data mentah & rumus perhitungan setiap KPI/grafik/tabel/CSV
├── qa-reports/
│   ├── WAVE_1_P0_SECURITY_AND_DEPLOYMENT_REPORT.md # Laporan QA Gelombang 1 (Before & After seluruh 15 temuan P0)
│   ├── WAVE_2_P1_RELIABILITY_AND_CONCURRENCY_REPORT.md # Laporan QA Gelombang 2 (Before & After seluruh 10 temuan P1)
│   └── WAVE_3_P2_PERFORMANCE_AND_ARCHITECTURE_REPORT.md # Laporan QA Gelombang 3 (Before & After seluruh 13 temuan P2)
├── DEVELOPER_DOCUMENTATION.md    # Dokumentasi handover ini (wajib diupdate setiap ada perubahan)
├── .agents/skills/ui-ux-pro-max/ # Skill lokal UI/UX Pro Max (SKILL.md, 194 palet/rules, React & Tailwind v4 stack guides)
├── design-system/minesafedrive/
│   └── MASTER.md                 # Single Source of Truth Design System MineSafeDrive (tokens, tipografi, kontras WCAG AA, checklist)
├── DEPLOYMENT_PHASE_DEV.md       # Laporan & panduan fase deployment staging/dev aktual di Proxmox VE (https://dashboard.msd.snctechnologies.com · 8 GB RAM + Nginx HTTPS)
├── DEPLOYMENT_PRODUCTION.md      # Panduan step-by-step deployment production (Ubuntu LTS + PM2 + Nginx + HTTPS + Proxmox VE)
├── SERVER_OPERATIONS_LINUX.md    # Runbook cek service, monitoring PM2/systemd/UFW/disk, update rilis & troubleshooting di Linux
├── PRD.md                        # Product Requirements Document — spesifikasi lengkap produk & acceptance criteria baseline v2.10
├── deploy/                       # Artefak konfigurasi & otomasi deployment production (Ubuntu LTS + PM2 + Nginx)
│   ├── ecosystem.config.cjs      # Konfigurasi PM2 single-instance (fork, max_memory_restart 2G, graceful shutdown)
│   ├── nginx-minesafedrive.conf  # Template Nginx reverse proxy (SSE no-buffer, 32MB GeoTIFF chunk upload, video range, PWA no-cache)
│   ├── .env.production.example   # Template .env production (bind 127.0.0.1, LOG_FORMAT=json, LOGIN_TRUST_PROXY=true)
│   ├── backup-minesafedrive.sh   # Script backup harian SQLite WAL (.backup) + custom sounds (retensi 30 hari)
│   ├── deploy-update.sh          # Script update rilis otomatis (git pull, build SPA, npm test, pm2 restart, health check)
│   └── n8n-minesafedrive-waha-workflow.json # Template workflow n8n siap import (MineSafeDrive Webhook -> Config/Routing per Owner -> WAHA sendImage/sendText)
├── data/
│   ├── workflow.db               # Database SQLite utama (+ .db-wal & .db-shm)
│   └── custom-maps/
│       ├── _tmp/                 # Folder sementara chunked upload (.part)
│       └── <userId>/             # File GeoTIFF (.tif) terisolasi per akun
├── cache/
│   ├── media/<imei>/             # Cache foto & video MDVR yang diunduh dari MS06
│   └── map-tiles/v2/<userId>/    # Cache PNG tile 256x256 hasil render GeoTIFF
├── server/
│   ├── index.js                  # Composition root (~280 baris): HTTP server, X-Request-Id, logging, process guards & graceful shutdown
│   ├── config.js                 # Loader .env terpusat, validasi range numerik, & inisialisasi direktori runtime
│   ├── logger.js                 # Structured logger (pretty / JSON) dengan redaksi otomatis field sensitif & rotasi file harian opsional
│   ├── httpUtils.js              # Utilitas CORS, sendJson (+ X-Request-Id), readJsonBody, validasi magic-bytes, HTTP Range & chunk streaming
│   ├── mediaTranscoder.js        # Bounded-concurrency FFmpeg queue (max 2) + single-flight dedup + timeout kill guard
│   ├── reportsEngine.js          # Pure analytics engine (Fatigue Escalation #657/#673, Shift Siang/Malam, Daily Trend, Speed, CSV export)
│   ├── productionBridge.js       # Engine polling 15s ke MS06, 2-way validation sync, delayed media prefetch & SSE event emitter
│   ├── staticServer.js           # Static production SPA (web/dist) & dynamic custom audio handler (/sounds/*)
│   ├── ms06/
│   │   └── eventCatalog.js       # Katalog event MS06, kategori safety (BSD sebelum DMS), severity, fatigue codes, ACC 0x0200, & pemetaan jaringan
│   ├── ms06Client.js             # Klien MS06 OpenAPI + Web API (JWT exp + _authedWebRequest), parallel batching, streaming download, & normalisasi
│   ├── sessionManager.js         # Manajemen sesi multi-account (cookie ms06_sid, shared ref-counted ProductionBridge per userId)
│   ├── loginRateLimiter.js       # Multi-layer Anti-DDoS & Anti-Brute-Force Shield khusus POST /api/auth/login
│   ├── liveStreamManager.js      # Zero-transcode WebSocket Live Streaming proxy, single-flight stream sharing, GOP replay, auto-stop & compat MJPEG fallback
│   ├── workflowDb.js             # Wrapper SQLite untuk tabel alarm_workflow, custom_maps, trip_daily_cache, account_webhooks, webhook_delivery_logs, & account_shift_settings
│   ├── customMapEngine.js        # Parser GeoTIFF, reproyeksi UTM/WGS84, YCbCr->RGB, 1-bit mask, PNG encoder & LRU Tile Cache Pruner
│   ├── mediaCachePruner.js       # Production Async LRU Media Cache Pruner (fs.promises, max MB/file watermark 90%, menggantikan [DEV ONLY] cleanup)
│   └── routes/
│       ├── authRoutes.js         # /api/auth/me, /api/auth/login (with LoginRateLimiter), /api/auth/logout
│       ├── alarmRoutes.js        # /api/health (+ diagnostics), /api/sync, /api/fleet, /api/alarms*, bulk ACK & bulk/single validate
│       ├── reportRoutes.js       # /api/reports/summary, /export.csv, /trips*, /geofence*, /history-track*, /multimedia* (DVR Files Video & Image + CSV), & /api/settings/shift (GET/PUT/DELETE per akun)
│       ├── mediaRoutes.js        # /api/media/download (proxy cache + MediaTranscoder + Range streaming + semaphore maks. 4 unduhan upstream paralel)
│       ├── customMapRoutes.js    # /api/custom-maps* (CRUD, 8 MB chunked upload, XYZ PNG tiles)
│       ├── streamRoutes.js       # /api/stream (SSE realtime + flushHeaders + 2 KB padding + 10s heartbeat)
│       └── liveStreamRoutes.js   # /api/live-stream/ws (WS upgrade + auth/403/ACC ON 409), /api/live-stream/mjpeg (compat fallback), /api/live-stream/status
├── tests/
│   ├── liveStreamManager.test.js # Unit test URL builder, 10-byte header parser, SWITCH_BITRATE/SWITCH_AUDIO, single-flight sharing, GOP replay, guardrail 429 & ACC ON 409
│   ├── ms06Client.test.js        # Unit test kategori BSD/DMS/ADAS/OVERSPEED, severity, fatigue codes, handleState, normalizeDevice & login auto-retry
│   ├── reportsEngine.test.js     # Unit test fatigue escalation, shift/daily/speed analytics, & white-label CSV export
│   ├── loginRateLimiter.test.js  # Unit test Real-IP, burst 429, concurrency cap, & progressive lockout (IP + account)
│   ├── sessionManager.test.js    # Unit test shared ref-counted bridge per akun & security invariant verifikasi password
│   ├── shiftSettings.test.js     # Unit & HTTP integration test konfigurasi shift per akun (SQLite isolasi multi-akun, wrap-around, /api/settings/shift & /api/reports/summary)
│   ├── mediaTranscoder.test.js   # Unit test maxConcurrent ceiling & single-flight deduplication
│   ├── multimediaReport.test.js  # Unit & HTTP integration test Multimedia Report (DVR Files Video & Image, strip path Windows, max 1 hari/24 jam, & CSV)
│   ├── customMapEngine.test.js   # Unit test LRU Tile Cache Pruner
│   ├── logger.test.js            # Unit test redaksi field sensitif, X-Request-Id, & format JSON/level filter
│   ├── historyRangeGuardrails.test.js # Unit test auto-chunking <= 6 hari, max 31 hari, in-flight dedup, & cap RAM queryCache
│   ├── accountHierarchy.test.js  # Unit test parser hierarki User/GetSimpleUser, dedup IMEI, multi-owner, & CSV Akun Pemilik
│   ├── tripReport.test.js        # Unit test parser Report/Base/Trip, HH:MM:SS, multi-chunk aggregation, cache/dedup, & Trip CSV
│   ├── geofenceReport.test.js    # Unit test parser Report/Geofence/InOutArea, multi-chunk merge, account param, areaName filter & GeoFence CSV
│   ├── historyTracking.test.js   # Unit test Tracking History Route Playback (pagination paralel, simplifikasi, guard 24 jam)
│   ├── webhookNotifier.test.js   # Unit test Generic Outbound Webhook (SSRF, HMAC-SHA256, inline snapshot, cooldown, retry)
│   ├── securityHardeningP0.test.js # Suite regresi QA Wave 1 P0 (SEC-01..SEC-12, BEFE-01, BEFE-04, DEPLOY-01)
│   ├── wave2ReliabilityP1.test.js # Suite regresi QA Wave 2 P1 (AUTH-01..05, ARCH-01, BEFE-06)
│   ├── wave3PerformanceP2.test.js # Suite regresi QA Wave 3 P2 (API-01..04, DB-01, PERF-BE-01/02/04, ARCH-02)
│   └── httpIntegration.test.js   # Integration test HTTP handler (X-Request-Id, /healthz & scoped /api/health diagnostics)
└── web/
    ├── index.html                # HTML shell (default class="dark", PWA meta tags, Plus Jakarta Sans & JetBrains Mono)
    ├── vite.config.ts            # Vite proxy (/api -> :4000) & manualChunks (charts, map)
    ├── public/
    │   ├── manifest.webmanifest  # PWA Web App Manifest MineSafeDrive (standalone, icons, theme)
    │   ├── sw.js                 # Service Worker PWA (auto-stamped __MSD_SW_VERSION__, per-asset install cache, 1x retry 500ms, 503 no-store offline fallback, bypass /api/* & /sounds/*)
    │   ├── icons/                # Aset brand MineSafeDrive (logo.png, label-light.png, label-dark.png, favicon-64.png, icon.svg, icon-192/512/maskable, apple-touch-icon)
    │   └── sounds/               # Custom audio notifikasi per severity (critical.mp3, high.mp3, medium.mp3, low.mp3) + README.txt
    ├── dist/                     # Hasil build production SPA (dilayani oleh server/staticServer.js)
    └── src/
        ├── main.tsx              # Entry point React 19 + root ErrorBoundary + registrasi Service Worker PWA (production-only, auto-unregister di DEV)
        ├── index.css             # Tailwind v4 + semantic tokens (--msd-*), global focus-visible, prefers-reduced-motion, touch-action, safe-area & Leaflet/Print CSS
        ├── types.ts              # Definisi interface TypeScript (Alarm, FleetDevice, ReportSummary, CustomMap)
        ├── api.ts                # HTTP client (+ X-Request-Id capture & console error correlation) + chunked upload GeoTIFF (8 MB/chunk)
        ├── App.tsx               # Auth gate, per-tab ErrorBoundary, SSE + polling fallback mobile, toasts 60s, OS notification, mobile bottom nav
        ├── utils/
        │   ├── format.ts            # Mapping label 122 event, kategori, jaringan resmi MS06, badge warna, formatter waktu
        │   ├── sound.ts             # Pemutar audio custom (/sounds/manifest.json) per severity + cooldown 4s + mobile audio unlock + fallback Web Audio synth
        │   └── vehicleMarkerIcon.ts # Shared SVG marker mobil tampak atas (top-down car berotasi 360° mengikuti heading) untuk FleetMap & HistoryPlaybackMap
        └── components/
            ├── ErrorBoundary.tsx         # React Error Boundary (root & per-tab fallback UI MineSafeDrive anti white-screen)
            ├── HeaderAccountMenu.tsx     # Popover menu akun & preferensi compact pada Header (nama akun, filter popup & suara 3-mode, tema gelap/terang, Konfigurasi Shift, Outbound Webhook, & Keluar)
            ├── ShiftSettingsModal.tsx    # Modal konfigurasi Zona Waktu (WIB/WITA/WIT) & Jam Shift Siang/Malam per akun + pratinjau visual 24 jam & tombol Reset Default (portal SelectDropdown dinaikkan ke z-[120])
            ├── AppLoader.tsx             # Reusable loader (AppLoader, InlineButtonLoader, FullScreenLoader via Portal tanpa kotak pembatas)
            ├── BrandPendulumLoader.tsx   # Animasi HTML5 Canvas 3-DOF Triple Pendulum berlogo MineSafeDrive (740x740 1:1 HiDPI)
            ├── LoginPage.tsx             # Split-screen terpisah & proporsional (lg:items-stretch) dengan logo MineSafeDrive (tanpa mengekspos URL server upstream) + tombol Install PWA
            ├── LiveOperationsView.tsx    # Orkestrator tab Live Operations (state filter, map modal, bulk actions)
            ├── live/                     # Sub-komponen modular Live Operations
            │   ├── FatigueEscalationBanner.tsx  # Banner eskalasi High Risk Fatigue (#657/#673 >= 2 dalam 30m) adaptif: default Top-3 (1 baris), tombol Lihat Semua (scroll internal max-h-80), & tombol Perkecil ke strip 1 baris
            │   ├── LiveKpiStrip.tsx             # 6 KPI cards sejajar (Armada Online, Open, Critical, Overspeed, True/False, Belum Validasi)
            │   ├── LiveAlarmFeedPanel.tsx       # Panel feed alarm 24 jam, filter lengkap, tombol bulk ACK/validate, & +100 Load More
            │   ├── LiveMapCard.tsx              # Kartu Live Fleet Location (FleetMap + tombol Custom Map + quick-toggle multi-layer GeoTIFF)
            │   ├── FleetStatusPanel.tsx         # Kartu Status Unit (tab Semua/Online/Offline, pencarian, SignalBars)
            │   └── BulkValidateModal.tsx        # Modal validasi massal True/False Alarm (cakupan filter/semua + remark)
            ├── AlarmDetailDrawer.tsx     # Drawer detail alarm (baris horizontal ringkas Driver + Pemilik dengan separator, tombol Live Kamera, foto/video, sticky validation footer T/F, Review Mode + Auto-Next)
            ├── LiveVideoModal.tsx        # Modal wrapper tipis Live Video/Audio (memakai engine reusable streaming/useLiveStreamPlayer, header/toolbar/footer shrink-0 agar resolusi & status selalu tampil)
            ├── streaming/                # Sub-komponen modular Multi-Device Live Video Wall (tab Streaming hingga 16 grid / 4x4)
            │   ├── spsParser.ts           # Parser Annex-B SPS ringan (HEVC NAL 33 & H.264 NAL 7) untuk mengekstrak codedWidth/codedHeight aktual sebelum VideoDecoder.configure() (mencegah bug crop default 1280x720 pada Microsoft Edge/D3D11 untuk MDVR 300 1080p maupun SD 352x240)
            │   ├── useLiveStreamPlayer.ts # Reusable hook WebCodecs H.265/H.264 + AAC-LC (prioritas HEVC Level 4.1/L123 1080p + sanitasi .L0 + SPS codedWidth/codedHeight + 5-arg drawImage + auto-heal clamp), hardware->software fallback, auto-reconfigure VideoDecoder saat perubahan SPS/resolusi (anti-crop SD<->HD), lazy AudioContext (gain=1 & ws.onopen audio resync), ACC ON auto-stop, MJPEG fallback
            │   ├── LiveStreamViewport.tsx # Komponen viewport video (<canvas key={streamResetKey}> absolute inset-0 w-full h-full object-contain anti-stale-crop & anti-overflow 1920x1080 / <img> + overlay status compact/penuh)
            │   ├── StreamTileCard.tsx     # Kartu 1 slot kamera (CH switcher, SD/HD, exclusive audio, pause, snapshot, focus 1x1, fullscreen)
            │   ├── StreamUnitSidebar.tsx  # Panel pemilih unit & multi-channel per unit (filter Akun Pemilik, cari, status ACC ON/OFF)
            │   └── StreamingView.tsx      # Orkestrator tab Streaming (layout 1x1/2x2/3x3/4x4 hingga 16 kamera, Isi Otomatis, Stop Semua, server quota bar)
            ├── FleetMap.tsx              # Leaflet map, basemap switcher (`strict-origin-when-cross-origin` agar tile OSM tidak kena 403 Access Blocked) + fallback, fullscreen, legend, multi-layer GeoTIFF
            ├── CustomMapManagerModal.tsx # Drag-and-drop upload GeoTIFF, toggle multi-layer, opacity, urutan, zoom, custom confirm hapus
            ├── DateTimeRangePicker.tsx   # Kalender interaktif custom tanggal + jam/menit (SelectDropdown) + preset shift untuk Reports
            ├── SelectDropdown.tsx        # Komponen dropdown popover modern (Portal, auto-flip, searchable, dot/badge warna, keyboard nav)
            ├── PwaInstallButton.tsx      # Tombol Install App (Chrome/Edge/Android) & panduan Add to Home Screen iOS Safari
            ├── SignalBars.tsx            # Visualisasi 4-bar kekuatan sinyal GSM/WiFi/Ethernet
            ├── SnapshotThumbnail.tsx     # Komponen thumbnail anti-broken-icon + auto-retry upload tertunda
            ├── ReportsView.tsx           # Orkestrator tab Reports & Analytics (isolated blocking vs silent SSE load)
            ├── reports/                  # Sub-komponen & helper modular Reports & Analytics
            │   ├── reportUtils.ts               # RangePreset, computeRange, ChartTheme, formatter tanggal/bucket, & heatmapCellClass
            │   ├── ReportsFilterToolbar.tsx     # Preset periode, filter dimensi, DateTimeRangePicker custom, aksi CSV/Print, & Quick-Jump
            │   ├── ReportsKpiSection.tsx        # 4 KPI operasional + 4 KPI validasi interaktif & Akurasi AI
            │   ├── DmsShiftAnalyticsCard.tsx    # Analitik Jam Rawan DMS, Shift Siang vs Malam, 24h Heatmap, & Stacked BarChart
            │   ├── SeverityAndEventCharts.tsx   # Tren Severity, Distribusi Jenis Alarm, & Perbandingan Validasi True vs False
            │   ├── SafetyScorecardTable.tsx     # Tabel interaktif Safety Scorecard Armada (badge risiko & klik filter unit)
            │   ├── DailyAlarmTrendCard.tsx      # LineChart Agregat Tren Alarm Harian (Total & Validasi / Per Kategori)
            │   ├── SpeedAnalyticsCard.tsx       # Average Speed Armada & Deteksi Overspeed (Per Unit / Tren Harian)
            │   ├── TripReportCard.tsx           # Sub-tab Trip Report (6 KPI termasuk Parking Time & Utilisasi %, Scatter/Bubble Chart Jarak vs Durasi + garis batas 35/50 km/h, tabel sortable + kolom Parking Time, Export CSV)
            │   ├── GeofenceReportCard.tsx       # Sub-tab GeoFence Report (4 KPI, BarChart aktivitas per area, tabel Unit x Area sortable, riwayat Masuk/Keluar + Google Maps, Export CSV)
            │   ├── HistoryPlaybackMap.tsx       # Peta Leaflet Route Playback (multi-layer Custom GeoTIFF, polyline zona kecepatan/solid, marker Start/End/Stop/Alarm, kendaraan terotasi)
            │   ├── TrackingHistoryCard.tsx      # Sub-tab Tracking History (explicit load via tombol "Tampilkan Tracking", maks. 24 jam: 5 KPI rute, kontrol playback 1x-16x + scrubber, telemetri ACC ON/OFF, grafik profil kecepatan sinkron, daftar Stop & Alarm Safety)
            │   ├── MultimediaReportCard.tsx     # Sub-tab Multimedia (DVR Files Video & Image, explicit load via tombol "Tampilkan Multimedia", maks. 1 hari / 24 jam per unit: 4 KPI, filter Tipe/Channel/Kategori/pencarian, Galeri Grid ↔ Tabel Daftar, Lightbox + Video Player auto-transcode, & Export CSV)
            │   └── AlarmDetailTableCard.tsx     # Tabel detail alarm terpaginasi + link Google Maps + tombol Unduh CSV
            └── FleetView.tsx             # Tabel status detail seluruh armada dengan SignalBars & Jaringan / Signal resmi MS06
```

---

## 4. Daftar Fitur & Aturan Bisnis

### 4.1 Autentikasi Multi-Account & Isolasi Data
- Login melalui `POST /api/auth/login` memverifikasi kredensial langsung ke **MS06 OpenAPI** (`/openapi/api/Login`) sekaligus menyiapkan sesi **MS06 Web API** (`/Login/UserLoginWithCaptcha`, JWT + `x-account`).
- **Resiliensi Koneksi Login Upstream (`server/ms06Client.js`):**
  - Menggunakan dedicated `http.Agent` / `https.Agent` dengan **`keepAlive: false`**, header `Connection: close`, **`family: 4` (IPv4)**, serta *hard overall deadline timer* untuk mencegah *half-open keep-alive socket* yang memicu `MS06_TIMEOUT` (20s) pada Node.js modern.
  - Dilengkapi **Auto-Retry Cerdas** pada `ensureToken()` & `ensureWebAuth()` hingga `MS06_LOGIN_MAX_RETRIES=3` percobaan (`10s → 10s → 15s`, backoff `400ms → 800ms`) khusus untuk error transport/timeout/5xx (`MS06_TIMEOUT`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN`, `MS06_NON_JSON`), dan **gagal instan tanpa retry** bila kredensial salah (`MS06_LOGIN_FAILED`) atau sertifikat SSL ditolak. Setiap retry dicatat lewat structured log (`MS06 login transient error, retrying` / `MS06 login succeeded after retry`).
- Cookie sesi `ms06_sid` diset `HttpOnly; SameSite=Lax` (dan otomatis menambahkan flag `Secure` ketika berjalan melalui HTTPS / reverse proxy `x-forwarded-proto: https`) dengan masa aktif default 12 jam (`SESSION_TTL_MS`).
- **Shared Reference-Counted `ProductionBridge` per Akun:** `SessionManager` mengelola satu instance `ProductionBridge` per akun unik (`userId` case-insensitive) dengan `refCount`. Jika 1 akun dipakai serentak di 5 browser/perangkat, setiap login **tetap wajib memverifikasi password langsung ke MS06 terlebih dahulu**, lalu berbagi 1 polling loop (mencegah duplikasi traffic & beban RAM ke MS06). Polling baru dihentikan saat sesi terakhir milik akun tersebut logout/expired.
- **Proteksi Lintas Akun (`401` & `403`):**
  - Endpoint `/api/media/download` memverifikasi bahwa `imei` termasuk dalam daftar perangkat milik sesi aktif.
  - Endpoint `/api/custom-maps/*` selalu memfilter query berdasarkan `user_id = session.userId`.
- **Proteksi Anti-DDoS & Anti-Brute-Force Login (`server/loginRateLimiter.js`):**
  - Khusus melindungi `POST /api/auth/login` sebelum permintaan diteruskan ke server upstream MS06:
    1. **Real-IP Extraction:** Membaca `cf-connecting-ip` (Cloudflare Tunnel), `x-real-ip`, `x-forwarded-for`, dengan fallback `socket.remoteAddress` (dapat diatur via `LOGIN_TRUST_PROXY`).
    2. **Strict Payload & Slowloris Guard:** Membatasi body login maksimal `4 KB` (`413 Payload Too Large`) dengan timeout baca `8 detik` (`408 Request Timeout`).
    3. **Concurrency Cap:** Maksimal `3` request login paralel per IP (`429`) dan `20` request login paralel secara global (`503`) untuk mencegah kelelahan koneksi ke MS06.
    4. **Sliding-Window Burst Rate Limit + Global Circuit Breaker:** Maksimal `10` request/menit per IP dan `60` request/menit global lintas IP (anti-botnet DDoS), mengembalikan `429 Too Many Requests` + header `Retry-After` & `X-RateLimit-Remaining`.
    5. **Progressive Lockout (Anti-Brute-Force & Password Spraying):** Setelah `5×` gagal login pada pasangan `(IP + username)` dalam 15 menit (atau `12×` gagal lintas akun dari 1 IP), akses login dikunci bertahap (`2 menit` → `5 menit` → `15 menit`). Lockout bersifat per `(IP + username)` agar penyerang dari IP lain tidak bisa mengunci akun operator sah, dan langsung di-reset saat login berhasil.
    6. **Memory-Safe Auto-Pruning:** Pembersihan berkala setiap 60 detik + batas maksimal `10.000` entri Map untuk mencegah serangan OOM (kehabisan RAM).

### 4.2 Sinkronisasi Armada, Status Online/Offline & Pemetaan Jaringan Resmi MS06
- Polling berjalan setiap `15 detik` (`POLL_INTERVAL_MS`) per sesi aktif; daftar tracker (`GET /openapi/api/Tracker`) otomatis di-refresh setiap 10 menit (`lastTrackersSyncAt`) sehingga unit baru langsung terbaca tanpa logout.
- Status **Online / Offline** mengambil langsung field `lastLoc.online` dari MS06 Web API (`POST /Location/GetAllLastLocations`) sehingga **100% identik** dengan platform MS06 Production (fallback ke `ONLINE_THRESHOLD_MS` hanya jika endpoint Web API sedang tidak mengembalikan data).
- **Pemetaan Status ACC (Ignition ON/OFF) Resmi MS06 (`parseAccStatus` di `server/ms06Client.js`):** Membaca field 16-bit hex bitmask `lastLoc.trackerState` (fallback `tracker_state`) pada **Bit 9 (`0x0200`, Input 2 / ACC)** — contoh `"0000"` → `ACC OFF` (`false`), `"0200"` / `"0600"` → `ACC ON` (`true`). Ditampilkan pada **Fleet Devices** (badge kartu Grid & kolom `ACC` Tabel) serta pada **Popup/Tooltip Live Fleet Map** (otomatis terbuka saat unit dipilih).
- **Pemetaan Jenis Jaringan Resmi MS06** (`normalizeNetworkType` di `server/ms06Client.js` & `formatNetworkType` di `web/src/utils/format.ts`):
  - `0` → **`No network`**
  - `1` → **`Mobile network`** (prioritaskan string detail dari MS06 seperti `Mobile network(FDD LTE)` / `Mobile network(TDD LTE)` bila tersedia)
  - `2` → **`WIFI`**
  - `3` → **`Ethernet`**
  - Ditampilkan di seluruh UI dan CSV export dengan label **`Jaringan / Signal`** lengkap dengan indikator 4-bar (`SignalBars.tsx`).
- **Deduplikasi SSE & Proteksi Memori:** `ProductionBridge` memakai signature `_buildAlarmSig()` untuk mencegah broadcast SSE ganda, serta *pruning* otomatis map in-memory (`seenAlarmKeys`, `mediaReadyAt`, `snapshotPrefetchAttempted`) agar penggunaan RAM stabil dalam operasi 24/7.
- **Pengelompokan & Filter Device Berdasarkan Akun Pemilik (`GET /User/GetSimpleUser?sAccouont=<sssid>`):**
  - Saat refresh daftar tracker tiap 5 menit, `ProductionBridge` mengambil pohon hierarki akun & unit (`getSimpleUserTree()` → `parseAccountHierarchy()` di `server/ms06Client.js`), melakukan **deduplikasi IMEI**, mendukung **multi-owner (*many-to-many*)** melalui `ownerAccounts: string[]` & `primaryOwner`, mengabaikan akun kosong (`0` unit), serta mengisolasi unit yang hanya berada langsung di root (`<root> (Langsung)`).
  - **Live Operations:** Dropdown filter **Akun Pemilik** pada `FleetStatusPanel` menyaring daftar unit, *Live Map*, *Alarm Feed*, dan cakupan *Bulk ACK / Validasi* secara serentak.
  - **Reports & Analytics:** Dropdown **Semua Akun Pemilik** pada `ReportsFilterToolbar` menyaring daftar unit, seluruh KPI, Chart, *Safety Scorecard* (dilengkapi badge akun pemilik), Export CSV (kolom `Akun Pemilik`), dan Print/PDF.
  - **Fleet Devices:** Filter dropdown **Akun Pemilik**, toggle **Grup Akun** (tampilan terkelompok per pemilik pada mode Grid maupun Tabel), serta kolom/badge **Akun Pemilik**. Bila user login dengan sub-akun tanpa cabang device, filter akun otomatis disembunyikan agar UI tetap ringkas.

### 4.3 Scope Kategori Alarm & Invarian Konsistensi KPI
- Hanya **4 kategori keselamatan** yang masuk dan diproses oleh platform (`ALLOWED_ALARM_CATEGORIES` di `server/ms06Client.js`):
  1. **`DMS`** (Driver Monitoring System — kantuk, menguap, merokok, telepon, distraksi, kamera tertutup, dll.)
  2. **`ADAS`** (Advanced Driver Assistance — FCW, LDW, HMW, PCW, dll.)
  3. **`BSD`** (Blind Spot Detection — kode `669–672`, dievaluasi **sebelum** rentang DMS `655–673` di `getAlarmCategory()`)
  4. **`OVERSPEED`** (Pelanggaran batas kecepatan — kode `19`)
- Event non-safety / device event (ACC On/Off, Heartbeat, Low Battery, dll.) otomatis disaring di `syncNow()` dan `fetchAlarmsForRange()`.
- **Pemetaan Severity Alarm (`getAlarmSeverity()` di `server/ms06/eventCatalog.js`):**
  - **`critical`:** `#657` (Fatigue L1), `#661` (Kamera Tertutup), `#662` (IR Terhalang), `#673` (Fatigue L2).
  - **`high`:** `#19` (Overspeed), `#655` (Telepon), `#663` (Sabuk Pengaman), `#670` (BSD Belakang), `#671` (BSD Kiri), `#672` (BSD Kanan).
  - **`medium`:** `#648` (FCW / Forward Collision), `#650` (PCW / Pedestrian Collision), `#651` (LDW Kiri), `#652` (LDW Kanan), `#653` (HMW / Too Close Vehicle Ahead), `#658` (Menguap), `#659` (Distraksi), `#660` (Pengemudi Tidak di Posisi).
  - **`low`:** `#647` (Face ID), `#656` (Merokok), `#669` (BSD Depan), serta kode fallback lainnya.
- Penamaan event sudah dinormalisasi penuh termasuk koreksi `HARSH_BRAKING`, `FATIGUE_DRIVING`, `SPEED_RECOVERY`, dan `TOO_CLOSE_VEHICLE_AHEAD`.
- **6 Kartu KPI Live Operations (`LiveOperationsView.tsx`) & Invarian Konsistensi:**
  - Terdiri dari **6 kartu** (`lg:grid-cols-6`): **Unit Online**, **Unit Offline**, **Alarm Open**, **Critical Alarm**, **Overspeed**, dan **Belum Validasi**.
  - Layout dashboard menggunakan **Hybrid Fluid-with-Guardrail** (`w-full max-w-[2400px]` pada header & `<main>` di `App.tsx`) agar responsif memenuhi layar saat di-zoom out atau pada monitor 2K/4K tanpa melar ekstrem di ultrawide; batas bawah kolom kiri (Alarm Feed) dan kolom kanan (Live Map + Daftar Unit) selalu disejajarkan penuh secara dinamis mengikuti tinggi viewport (`xl:h-[calc(100vh-225px)] xl:min-h-[760px]`) dengan tinggi peta proporsional (`h-80 xl:h-[38vh] xl:min-h-[320px] xl:max-h-[540px]`), sementara `LoginPage.tsx` tetap dibatasi proporsional (`max-w-6xl`).
  - `/api/alarms` dipanggil dengan `limit: 5000` dan mengembalikan ringkasan konsisten (`open`, `critical`, `criticalOpen`, `overspeed`, `overspeedOpen`, `unvalidatedAlarms`).
  - Kartu **Critical Alarm** & **Overspeed** menggunakan logic seragam: angka utama menampilkan **total 24 jam** (`critical` / `overspeed`), sub-label menampilkan jumlah `open` + progres penanganan/kecepatan puncak, dan klik kartu langsung memfilter seluruh alarm kategori/severity tersebut (reset sub-filter bentrok) sehingga angka di kartu KPI **selalu 100% cocok** dengan daftar alarm yang tampil.
  - Tombol **Ack Semua** & **Validasi Semua** menghitung `scopedOpenCount` / `scopedUnvalidatedCount` sesuai unit yang sedang dipilih; daftar **Alarm Feed** memakai paginasi **Muat +100 Lagi** agar tetap responsif saat volume alarm tinggi.

### 4.4 Workflow Dispatcher & Validasi Alarm 2 Arah (Sync MS06)
- **Status Lokal (`alarm_workflow.status`):**
  - `open`: Alarm baru masuk, belum ditangani.
  - `acknowledged`: Sudah diketahui dispatcher (`ACK` satuan atau `Ack Semua`).
  - `resolved`: Sudah selesai ditangani (otomatis menjadi `resolved` saat alarm divalidasi True/False).
- **Validasi 2 Arah (`true_alarm` / `false_alarm`):**
  - **Write ke MS06:** Klik **True Alarm** (`is_misinformation: false`) atau **False Alarm** (`is_misinformation: true`) di platform baru akan mengirim `POST /Alarm/AddAndUpdateAlarmHandlerModle?sAccount=<sssid>` ke MS06 Production, lalu menyimpan status + `ms06_synced_at` ke SQLite.
  - **Read-back dari MS06:** Saat sync, `getValidatedAlarmsFromReport()` memanggil `GET /Report/Alarm/Total` (dengan header `X-Imeis`, pencocokan status validasi *case-insensitive*) untuk menarik alarm yang divalidasi dari platform MS06 lama (`Confirmed (Valid)(...)` / `Confirmed (False Alarm)(...)`) dan menyinkronkannya ke SQLite via `syncFromMs06Handlers()`.
  - **Validasi Massal (Bulk Validate):** `POST /api/alarms/bulk-validate` menggunakan concurrency pool 8 worker untuk memvalidasi banyak alarm sekaligus ke MS06.
- **Sticky Validation Footer, Review Mode & Keyboard Shortcuts:** Di `AlarmDetailDrawer.tsx`, footer validasi selalu menempel di bawah layar saat meninjau foto/video; mendukung shortcut **`T`** (True Alarm), **`F`** (False Alarm), **`Alt + ←/→`** (pindah alarm), toggle **Auto-Next**, dan **`Esc`** untuk menutup, sambil mempertahankan nama operator yang sedang aktif.
- **Alarm Popup Toast 60 Detik (Desktop & Mobile Resilient, Anti *Alert Fatigue* Skala 100+ Unit):**
  - **Filter Severity Popup & Suara (`HeaderAccountMenu.tsx`, persisten di `ms06_alert_scope`):** Operator dapat memilih 3 mode langsung pada popover menu akun **`[👤 userId ▾]`** (serta melihat titik indikator warna aktif pada tombol Mute cepat di Header): **`Critical & High`** *(default, ideal untuk armada padat)*, **`Hanya Critical`** *(fokus Fatigue L1/L2 & Kamera Tertutup/IR)*, atau **`Semua Alarm`**. Seluruh alarm tetap masuk ke Alarm Feed, KPI, & Reports tanpa kehilangan data.
  - **Priority Queue (maks. 3 kartu) + Overflow Indicator:** Slot popup diurutkan berdasarkan `critical > high > medium > low` lalu waktu terbaru agar alarm **`CRITICAL` tidak pernah tergeser** oleh banjir alarm `medium`/`low`, dilengkapi pill `+N alarm lainnya di feed` dan tombol **Tutup Semua**.
  - **Audio Cooldown (`4 detik`) + Severity Override (`web/src/utils/sound.ts`):** Mencegah bunyi terpotong saat burst alarm bersamaan, sementara alarm ber-severity lebih tinggi (mis. `critical`) selalu boleh menyela suara severity lebih rendah.
  - Pada **Desktop**, popup tampil di sudut kanan bawah (`md:bottom-5 md:right-5 md:w-96`) dengan countdown 60 detik (dihitung secara sinkron via `remainingMapRef` & `toastsRef` agar auto-dismiss tepat di `0s` tahan React 19 automatic batching) yang **otomatis jeda (`PAUSE`)** saat kursor diarahkan ke atas toast, serta **otomatis bergeser ke sudut kiri bawah (`md:bottom-5 md:left-5`)** saat `AlarmDetailDrawer` terbuka (`drawerOpen={Boolean(inspectedAlarm)}`) agar tidak pernah menutupi detail alarm maupun tombol validasi `True/False Alarm`.
  - Pada **Mobile**, popup tampil sebagai **banner penuh di bagian atas (`top-18 inset-x-3 z-[60]`)** tepat di bawah header (bebas tabrakan dengan bottom nav/address bar), disertai haptic vibration (`navigator.vibrate`) dan dukungan notifikasi sistem OS (`ServiceWorkerRegistration.showNotification` bila izin diberikan).
  - **Fallback Polling & Auto-Reconnect SSE:** Karena browser mobile/4G sering men-suspend koneksi `EventSource`, `refreshData()` (setiap 15 detik + instan saat event `visibilitychange` & `online`) mendeteksi alarm `open` baru (`<= 5 menit`) yang belum tercatat di `knownAlarmKeysRef` dan tetap memicu popup + suara secara deduplikatif, sekaligus me-reconnect SSE. Di sisi server (`server/index.js`), `/api/stream` mengirim `flushHeaders()`, padding awal 2 KB anti-buffering proxy/Cloudflare, dan heartbeat 10 detik.

### 4.5 Penanganan Media MDVR Tertunda (Delayed Upload)
- Perangkat MDVR mengirim paket TCP alarm lebih dulu daripada upload foto/video via FTP (delay 5–60 detik).
- Solusi yang diterapkan:
  - `GET /api/media/download` memvalidasi *magic bytes* JPEG/PNG sebelum menyimpan cache dan mengembalikan `404` dengan `Cache-Control: no-store` bila file belum selesai terupload.
  - Background worker `prefetchRecentSnapshots()` memantau alarm terbaru dan memancarkan SSE `alarm_updated` berisi `media.readyAt` segera setelah foto tersedia.
  - `SnapshotThumbnail.tsx` otomatis me-retry secara senyap untuk alarm < 5 menit dan langsung me-refresh gambar ketika `readyAt` berubah (nol ikon gambar rusak).
  - Video `.avmsg` di-transcode on-demand via `MediaTranscoder` (`server/mediaTranscoder.js`) dengan **bounded concurrency queue** (`FFMPEG_MAX_CONCURRENT=2`), **single-flight deduplication** (beberapa operator memutar video sama hanya menjalankan 1 proses FFmpeg), dan **timeout kill guard** (`FFMPEG_TIMEOUT_MS=60000`), lalu disajikan dengan HTTP `206 Partial Content` (Range streaming).

### 4.6 High Risk Fatigue Escalation
- **Aturan Bisnis (Strict):**
  - Hanya menghitung kode event **Fatigue Level 1 (`657`)** dan **Fatigue Level 2 (`673`)**.
  - Mengecualikan alarm berstatus `validation === 'false_alarm'`.
  - Memicu banner eskalasi & badge **`FATIGUE RISK`** pada unit apabila terjadi **`>= 2` kejadian dalam `30` menit** (`FATIGUE_ESCALATION_THRESHOLD`, `FATIGUE_ESCALATION_WINDOW_MIN`).

### 4.7 Analitik & Reporting (`ReportsView.tsx`)
- **Pemilih Rentang Tanggal & Jam Interaktif (`DateTimeRangePicker.tsx`):** Preset *Hari Ini*, *24 Jam*, dan **Custom** (hingga 31 hari) dengan kalender 2-klik + pemilih jam/menit + shortcut shift (*Seharian*, *Shift Siang*, *Shift Malam*, *Sampai Sekarang*).
  - Mengklik tombol **Custom** hanya membuka kalender tanpa memunculkan loading screen; data baru dimuat setelah operator menekan **Terapkan**.
  - Validasi backend & frontend menolak rentang terbalik (`from > to` → HTTP `400`) serta membatasi **maksimal rentang laporan `31` hari** (`REPORT_MAX_RANGE_DAYS=31`, berlaku di `DateTimeRangePicker.tsx` dan `ProductionBridge.fetchAlarmsForRange()`).
  - **Auto-Chunking Historis > 7 Hari & 4 Guardrail Stabilitas:** Untuk mendukung penuh rentang **Custom > 7 hari hingga 31 Hari** tanpa terblokir batas query harian upstream:
    1. `getHistoryAlarms()` & `getValidatedAlarmsFromReport()` di `server/ms06Client.js` memecah rentang otomatis per potongan **≤ 6 hari** (`MS06_HISTORY_CHUNK_DAYS=6`) dengan concurrency terbatas (`MS06_HISTORY_CONCURRENCY=2`), timeout historis `45 detik` (`MS06_HISTORY_TIMEOUT_MS=45000`), dan deduplikasi lintas jendela.
    2. **In-Flight Deduplication** (`inFlightRangeQueries` di `server/productionBridge.js`) memastikan panggilan paralel `/api/reports/summary` dan `/api/alarms` untuk rentang yang sama hanya menembak upstream **1×** (menghemat 50% traffic upstream).
    3. **Bounded RAM `queryCache`:** TTL `120 detik` (`QUERY_CACHE_TTL_MS`), batas maks. `10` entri (`QUERY_CACHE_MAX_ENTRIES`), dan batas total `100.000` objek alarm lintas cache (`QUERY_CACHE_MAX_TOTAL_ALARMS`) dengan eviksi otomatis entri tertua agar memori server tetap terkendali.
    4. **Hard Cap `31` Hari** di backend (`HTTP 400`) maupun `DateTimeRangePicker.tsx` (tombol **Terapkan** dinonaktifkan + pesan peringatan inline).
- **Filter Multi-Dimensi Tersinkron Penuh:** Filter Unit (`imei`), Kategori, Jenis Event (`eventCode`), Severity, Status Validasi, dan Status Lokal (`status`) seluruhnya ikut diteruskan ke `/api/reports/summary`, `/api/alarms`, dan `/api/reports/export.csv`.
- **Isolasi Blocking Load vs Silent SSE Refresh:** `ReportsView.tsx` memisahkan `activeBlockingCount` (aksi eksplisit user seperti preset, filter, **Terapkan**, **Refresh**) dan `activeSilentCount` (refresh latar belakang dari SSE popup alarm) plus `requestSeqRef` anti-race-condition, sehingga popup alarm tidak pernah memicu loading screen ataupun mengganggu/menggagalkan aksi klik user.
- **KPI Validasi & AI Accuracy:** Total Alarm, Open/Handled Rate (`handledRatePct: null` saat 0 alarm agar tidak menyesatkan), True vs False Alarm, Akurasi AI (`True / (True + False)`).
- **Analitik Jam Rawan DMS & Shift Siang vs Malam (Konfigurasi Per Akun):** Default menggunakan zona waktu operasional WITA (`UTC+8`, `TIMEZONE_OFFSET_HOURS=8`), Shift Siang `06:00–18:00`, Shift Malam `18:00–06:00`. Setiap akun login dapat mengkustomisasi **Zona Waktu (`WIB`/`WITA`/`WIT`)** dan **Jam Mulai Shift Siang / Shift Malam** secara mandiri melalui menu akun **`[👤 userId ▾]` → Konfigurasi Shift** (`ShiftSettingsModal.tsx` → `PUT/DELETE /api/settings/shift`, tersimpan terisolasi di tabel SQLite `account_shift_settings`). Perubahan langsung memperbarui grafik **Analitik Jam Rawan DMS & Perbandingan Shift** serta shortcut tombol *Shift Siang* / *Shift Malam* di `DateTimeRangePicker.tsx` *(catatan terminologi: bagian ini menggunakan istilah **DMS**, tidak mencampur istilah "Fatigue/Kantuk" dengan "DMS")*.
- **Tren Agregat Alarm Harian** (Recharts `LineChart` — catatan teknis Recharts v2: `<Line>` harus menjadi direct child dari `<LineChart>`, jangan dibungkus React Fragment `<>...</>`).
- **Average Speed Armada & Deteksi Overspeed** (Recharts `ComposedChart` mode *Tren Harian* sebagai tampilan default & *Per Unit* dengan highlight unit/hari yang mengalami overspeed; periode historis tanpa data kecepatan mengembalikan `maxSpeedKmh: 0`). Seluruh grafik Recharts (`ChartTheme` di `reportUtils.ts`) menggunakan explicit `fill` pada `<Bar>` ber-`<Cell>`, `fillOpacity`, `labelStyle`, `legendStyle`, dan `cursorFill` dark-mode-aware agar label Tooltip & Legend selalu terbaca jelas di mode gelap maupun terang.
- **Safety Scorecard Armada** per unit (ditempatkan tepat setelah *Average Speed Armada & Deteksi Overspeed*, sehingga di tampilan web maupun hasil Export PDF seluruh grafik berada di atas dan daftar lengkap unit Safety Scorecard berada di bagian akhir laporan).
- **Export CSV & Print / Export PDF:**
  - Export CSV (`/api/reports/export.csv`) menyertakan seluruh baris alarm terfilter.
  - Mode **Print / PDF** (`window.print()` + `@media print` di `web/src/index.css`) menyembunyikan **Tabel Laporan Alarm Detail** (`#sec-table` dengan `no-print`) dan membuka penuh seluruh baris unit pada **Safety Scorecard Armada** (`#sec-scorecard` tanpa clipping `max-h-80`, `thead` berulang per halaman dengan `table-header-group`, serta `break-inside: avoid` per baris).
- **Sub-Tab Trip Report Armada (`TripReportCard.tsx` — `GET /api/reports/trips`):**
  - Halaman **Reports & Analytics** memiliki 3 Sub-Tab: **`Safety & Alarm Report`** | **`Trip Report`** | **`GeoFence Report`** sehingga masing-masing laporan tetap fokus, hemat request upstream (hanya memanggil endpoint tab aktif), dan **Print / PDF** mencetak laporan yang sedang aktif saja.
  - Mengambil data resmi dari `GET /Report/Base/Trip` (headers `Authorization: Bearer`, `x-account`, `X-Imeis`) dengan **IMEI Batching** (`MS06_TRIP_IMEI_BATCH_SIZE=30`, siap skala 100+ unit), **Completed-Day SQLite Cache** (`trip_daily_cache` di `workflow.db`, retensi 45 hari + *negative caching* unit 0-trip agar hari lampau dimuat instan < 10 ms), chunk ringan 2 hari (`MS06_TRIP_CHUNK_DAYS=2`), `limit=1` (`MS06_TRIP_DETAIL_LIMIT=1`), timeout `60 detik` (`MS06_TRIP_TIMEOUT_MS=60000`), **adaptive split-on-timeout**, in-flight deduplication (`inFlightTripQueries`), dan bounded `tripQueryCache`.
  - Menampilkan **5 Kartu KPI** (*Trip Count*, *Total Mileage km*, *Driving Duration*, *Average Speed*, *Max Speed*), **Scatter Plot / Bubble Chart Skala 100+ Unit** (*Perbandingan Jarak Tempuh km vs Durasi Mengemudi jam*, ukuran bubble = jumlah trip, warna = akun pemilik/armada, garis diagonal batas keselamatan tambang `35 km/h` & `50 km/h`, **3 Pill Zona Kecepatan Keselamatan interaktif**: *Safe Driving ≤35 km/h*, *Normal 35–50 km/h*, *High Speed ≥50 km/h*, mode `Semua / High Speed ≥50 / Top 25`, anti-overlap bubble adaptif, & toggle *Fokus Armada Normal* anti-distorsi outlier), tabel per unit yang *sortable*, serta **Export Trip CSV** (`/api/reports/trips/export.csv`).
- **Sub-Tab GeoFence Report (`GeofenceReportCard.tsx` — `GET /api/reports/geofence`):**
  - Mengambil data resmi dari `GET /Report/Geofence/InOutArea` (parameter query `account=<userId>` + headers `Authorization: Bearer`, `x-account`, `X-Imeis`) dengan **IMEI Batching** (`MS06_GEOFENCE_IMEI_BATCH_SIZE=30`), auto-chunking ≤ 6 hari hingga 31 hari (`MS06_GEOFENCE_CHUNK_DAYS=6`), **adaptive split-on-timeout** hingga jendela 12 jam, in-flight deduplication (`inFlightGeofenceQueries`), dan bounded `geofenceQueryCache` (filter `areaName` instan dari cache tanpa memanggil ulang upstream, sembari tetap mempertahankan daftar lengkap `areaOptions` pada dropdown filter).
  - Menampilkan **4 Kartu KPI** (*Total Masuk / Keluar*, *Unit Aktif GeoFence*, *Area Terpantau*, *Total Durasi di Area*), **Grafik Aktivitas per Area GeoFence** (horizontal BarChart interaktif klik untuk memfilter area), **Tabel Ringkasan Unit × Area** *sortable* (unit, akun pemilik, nama & tipe area, jumlah masuk/keluar, total durasi), **Tabel Riwayat Masuk / Keluar Kronologis** (waktu masuk, waktu keluar, durasi di area `HH:MM:SS`, lokasi koordinat + link Google Maps, paginasi 50/halaman), filter dropdown **Semua Area GeoFence**, **Export GeoFence CSV** (`/api/reports/geofence/export.csv` → `minesafedrive-geofence-report-*.csv`), dan dukungan **Print / PDF** penuh (`#sec-geofence-summary` & `#sec-geofence-events`).

### 4.8 Live Fleet Map & Multi-Layer Custom GeoTIFF (COG)
- **Basemap Switcher** persisten di `localStorage` (seluruh basemap kini mendukung `maxZoom: 22` dengan `maxNativeZoom` yang sesuai + ketajaman HiDPI): **Peta (OSM)** (`maxNativeZoom: 19`, `detectRetina: true`, `Referrer-Policy: strict-origin-when-cross-origin`), **Satelit (Google Hybrid HD `mt{s}.google.com` `scale=2` 512×512 @2x hingga `maxNativeZoom: 20` / `maxZoom: 22`, auto-fallback ke Esri World Imagery + Label)**, **Dark (CARTO Raster Dark `detectRetina: true` via `CARTO_API_KEY` di `.env`, dengan auto-fallback ke Esri World Dark Gray Canvas bila key kosong)**, plus tombol **Fit Semua Unit** dan **Fullscreen (`Esc` untuk keluar)**. Header CSP `img-src` di `server/httpUtils.js` mengizinkan host `https://*.google.com` & `https://*.googleapis.com`.
- **Perbaikan CSS Leaflet 1.9.4 + Chromium:** `mix-blend-mode: normal !important` di `web/src/index.css` untuk mengatasi bug washout `plus-lighter` di Chrome/Edge Windows.
- **Multi-Layer Custom GeoTIFF per User:**
  - Upload **Chunked 8 MB** (`/api/custom-maps/upload/init` → `chunk` → `complete`) agar file ~200 MB+ (hingga 2 GB) lolos tanpa error `413` di Cloudflare Tunnel / reverse proxy.
  - **Dynamic XYZ Tile Server (`server/customMapEngine.js`)**:
    - Mendeteksi otomatis CRS & overview pyramids COG.
    - Menggunakan `readRGB()` untuk konversi warna **YCbCr (JPEG-compressed COG) → True RGB**.
    - Memasangkan setiap level overview RGB dengan **1-bit Transparency Mask IFD** (`NewSubfileType & 4` / `PhotometricInterpretation = 4`) sehingga area luar polygon drone 100% transparan.
    - Resampling **Bilinear** + 17×17 projected control grid per tile (cepat ~35–45 ms cold render, ~1 ms dari disk cache `cache/map-tiles/v2/`).
    - **LRU Tile Cache Quota Pruner:** Memantau ukuran & jumlah file pada `cache/map-tiles/v2/` setiap 30 menit (`CUSTOM_MAP_TILE_CACHE_MAX_MB=1024`, `CUSTOM_MAP_TILE_CACHE_MAX_FILES=25000`) dan memangkas tile terlama ke 90% kuota agar disk server tidak penuh pada operasi jangka panjang.
  - User dapat mengaktifkan beberapa layer sekaligus, mengatur **Opacity (10%–100%)**, urutan tumpukan (**▲/▼**), **Zoom ke Layer**, upload via **Drag & Drop**, serta modal konfirmasi hapus custom (tanpa `window.confirm` browser). Semua status tersimpan di SQLite dan otomatis terload saat user tersebut login kembali.

### 4.9 Branding & White-Label MineSafeDrive, Sistem Loading 2-Tier, UI/UX Modern & Custom Audio Alerts
- **Identitas Brand & White-Label `MineSafeDrive`:**
  - Seluruh aset logo & wordmark berasal dari `minesafedrive_logo.svg` & `minesafedrive_label.svg` yang diekstrak & dioptimasi ke `web/public/icons/` (`logo.png`, `label-light.png` untuk Light Mode, `label-dark.png` untuk Dark Mode agar kontras tajam, `favicon-64.png`, `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`).
  - **White-Labeling Antarmuka User (100% Bersih dari Label Upstream):** Seluruh teks yang tampil ke user — termasuk title `MineSafeDrive`, `manifest.webmanifest`, badge header `PLATFORM`, tooltip akun, `LoginPage.tsx` (`Masuk ke Akun MineSafeDrive` / `MSD Auth`, tanpa URL server), `AlarmDetailDrawer.tsx`, `SnapshotThumbnail.tsx`, `LiveOperationsView.tsx`, `ReportsView.tsx`, `FleetView.tsx`, pesan error autentikasi/validasi/media dari backend, hingga nama file & kolom CSV (`minesafedrive-alarm-report-*.csv`, kolom `Synced At`) — 100% bersih dari teks `MS06` / `Meitrack`.
  - **Sistem Tema Semantik *Real-Time Monitoring* (`web/src/index.css` + `@theme inline` + `design-system/minesafedrive/MASTER.md`):**
    - Memperluas single-source-of-truth token `--msd-*` (Dark OLED Command Center `#060b14`/`#0c1322`/`#121c31` + Light Crisp Daylight Slate `#eef2f7`/`#ffffff`/`#f5f8fc`) yang didaftarkan langsung ke Tailwind CSS v4 `@theme inline` (`bg-canvas`, `bg-surface`, `bg-surface-elevated`, `bg-surface-subtle`, `bg-surface-glass`, `bg-scrim`, `border-line`, `border-line-strong`, `text-ink`, `text-ink-secondary`, `text-ink-muted`, status semantik `accent`/`live`/`warning`/`high`/`critical`, `shadow-card/elevated/modal`, `rounded-control/card/modal`, serta halo telemetri `.msd-dot-live`/`.msd-dot-critical`).
    - Seluruh 30+ komponen frontend (App shell, Login, Live Operations, Streaming Wall, Reports & Analytics, Fleet View, serta seluruh modal/drawer/popover) telah dimigrasikan dari kelas palet slate hard-coded ke utilitas token semantik terpadu, dengan `buildChartTheme(darkMode)` di `reportUtils.ts` diselaraskan 1:1 terhadap hex token Dark/Light.
  - Tipografi `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), split-screen terpisah & proporsional (`lg:items-stretch`) pada `LoginPage.tsx`, navigasi bottom-bar responsif mobile/tablet, serta toast aksi `sonner`.
  - **Custom Modern Dropdown (`SelectDropdown.tsx`):** Seluruh 16 kontrol dropdown di platform (`FleetStatusPanel`, `LiveAlarmFeedPanel`, `ReportsFilterToolbar`, `FleetView`, dan pemilih jam/menit `DateTimeRangePicker`) menggunakan komponen popover modern terpadu tanpa dependency eksternal — dirender via `ReactDOM.createPortal` (`z-[55]`, `data-select-dropdown-portal="true"` agar aman di dalam modal/popover kalender), auto-flip vertikal & clamp horizontal terhadap viewport, animasi `.animate-dropdown-in`, *active-state highlight* + tombol quick-clear (`×`), indikator dot warna (Severity/Kategori/Validasi/Status/Online) & pill badge, indentasi hierarki akun pemilik, *built-in search* otomatis untuk daftar panjang (≥ 8 opsi, tanpa memicu virtual keyboard mendadak di layar sentuh), serta navigasi keyboard penuh (`↑`/`↓`/`Home`/`End`/`Enter`/`Esc`).
- **Arsitektur Loading 2-Tier (`AppLoader.tsx` & `BrandPendulumLoader.tsx`):**
  1. **Full-Screen Loading Overlay (`FullScreenLoader`):** Di-render langsung ke `document.body` via **`ReactDOM.createPortal`** (`position: fixed; inset: 0; z-index: 9999`, tanpa kotak pembatas, mengunci scroll body, durasi tampil minimum `260ms` agar bebas flicker/swallowed frames). Menampilkan **`BrandPendulumLoader.tsx`** — simulasi fisika HTML5 Canvas 3-DOF *Triple Mechanical Pendulum* (adaptasi `iconPlay.ts`) dengan pivot **medallion pearl-white berisi logo asli MineSafeDrive (`/icons/logo.png`)**, palet warna **MineSafeDrive** (Ocean Blue `#0b5a96`, Deep Navy `#0f172a`, Safety Coral Red `#ff5353`, Sky Cyan `#38bdf8`), interaksi *"Click to kick"*, skala HiDPI `devicePixelRatio`, dan canvas persegi **`740×740` (1:1)** agar ayunan 360° tidak pernah terpotong di sisi mana pun.
  2. **Inline & Non-Blocking Loaders (`AppLoader` / `InlineButtonLoader`):** Menggunakan **`react-loading-indicators`** (`ThreeDot`, `OrbitProgress`) pada tombol aksi, thumbnail/preview foto (`SnapshotThumbnail.tsx`), dan pill loading tile peta (`FleetMap.tsx`).
- **Custom Suara Notifikasi Popup (`web/public/sounds/` + `web/src/utils/sound.ts`):**
  - Sudah dilengkapi file audio custom bawaan per severity (`critical.mp3`, `high.mp3`, `medium.mp3`, `low.mp3`) dan mendukung penambahan/penggantian `.mp3`/`.wav`/`.ogg`/`.m4a` **langsung tanpa `npm run build`**.
  - Server menyediakan manifest dinamis `GET /sounds/manifest.json` (cache-busted `?v=<mtimeMs>`) dan melayani `/sounds/<file>` langsung dari disk.
  - Prioritas otomatis per severity: `critical.*`, `high.*`, `medium.*`, `low.*` → fallback `alarm.*` / `default.*` → fallback file audio pertama yang ditemukan → fallback Web Audio API synth.
  - Dilengkapi **mobile audio unlock** otomatis pada sentuhan pertama user (`pointerdown`/`touchstart`/`keydown`) agar suara alarm berjalan lancar di Android Chrome & iOS Safari, serta preview suara + permintaan izin OS Notification saat tombol speaker diaktifkan.

### 4.10 Progressive Web App (PWA — Desktop & Mobile Installable)
- Aplikasi **MineSafeDrive** dapat di-install layaknya aplikasi native di **Windows/macOS (Chrome/Edge)**, **Android (Chrome)**, dan **iOS (Safari → Add to Home Screen)** melalui tombol **Install App** (`PwaInstallButton.tsx`) yang ditempatkan secara bersih **hanya pada halaman login** (`LoginPage.tsx`).
- **Konfigurasi PWA:**
  - `web/public/manifest.webmanifest` (`name: "MineSafeDrive — Fleet Safety Command Center"`, `display: standalone`, ikon standard & maskable `192px` / `512px`, `apple-touch-icon.png`).
  - `web/public/sw.js` (`minesafedrive-shell-<buildStamp>`, otomatis di-stamp unik setiap Vite production build) menerapkan pre-cache per-aset (`Promise.allSettled`) untuk manifest & ikon, **Network-First dengan 1× auto-retry 500 ms (`cache: 'no-store'`)** untuk HTML navigasi yang langsung menampilkan layar fallback offline **"Koneksi Terputus"** (status **`503 Service Unavailable`** + **`Cache-Control: no-store`** + tombol navigasi murni `<a href="/">Coba Lagi</a>` + auto-reload saat event `online`) ketika server mati/tidak terjangkau, **Cache-First** untuk aset hashed `/assets/*` & `/icons/*`, handler `notificationclick`, serta **secara ketat tidak pernah meng-intercept `/api/*` maupun `/sounds/*`** agar SSE realtime, autentikasi, media MDVR, tile GeoTIFF, dan custom audio selalu fresh.
  - `web/src/main.tsx` hanya mendaftarkan Service Worker pada build production (`!import.meta.env.DEV`) dan otomatis meng-*unregister* SW lama + membersihkan cache `minesafedrive-shell-*` ketika berjalan di mode development lokal (`vite dev`) agar restart dev server tidak pernah memunculkan layar offline SW.
  - `web/src/api.ts` & `web/src/App.tsx` memisahkan secara ketat respons **`401 Unauthorized` resmi BFF MineSafeDrive** (`error === 'UNAUTHORIZED'` / `authenticated === false`) vs **gangguan jaringan / HTTP `502`–`504` / captive portal Wi-Fi**: saat jaringan putus pada initial check `getAuthMe()`, aplikasi menampilkan layar **"Koneksi Terputus"** + tombol **Coba Lagi** + auto-retry event `online` (tidak melempar ke `LoginPage`); saat jaringan putus di tengah sesi dashboard aktif, tampilan data terakhir tetap dipertahankan dengan banner peringatan offline non-blocking + tombol **Coba Lagi**.
  - `server/staticServer.js` & `server/httpUtils.js` melayani `.webmanifest` & `sw.js` dengan header `Cache-Control: no-cache, no-store, must-revalidate`, dan khusus `sw.js` / skrip `.js` menggunakan `WORKER_CONTENT_SECURITY_POLICY` (`default-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'`) — **bukan** `API_CONTENT_SECURITY_POLICY` (`default-src 'none'`) agar `fetch()` same-origin di dalam Service Worker tidak diblokir CSP browser.

### 4.11 Stabilitas Produksi, Observability & Error Resilience
- **Structured Logging (`server/logger.js`):**
  - Mendukung mode `LOG_FORMAT=pretty` (default, ringkas untuk terminal/PM2) dan `LOG_FORMAT=json` (NDJSON siap kirim ke Loki/ELK/Datadog), ditambah opsi rotasi file harian (`LOG_DIR=./logs` → `app-YYYY-MM-DD.log`).
  - **Automatic Sensitive Field Redaction:** Key sensitif (`password`, `token`, `userToken`, `authorization`, `cookie`, `sid`, `ms06_sid`, `secret`, `apiKey`) otomatis disensor menjadi `"[REDACTED]"` secara rekursif sebelum ditulis ke stdout/file.
- **End-to-End `X-Request-Id` Correlation (`server/index.js`, `server/httpUtils.js`, `web/src/api.ts`):**
  - Setiap HTTP request mendapatkan ID unik `req_<hex12>` yang dikirim di response header `X-Request-Id`, otomatis disisipkan pada JSON error (`status >= 400`) sebagai `requestId`, dan dicatat oleh `web/src/api.ts` pada console error `>= 500` agar debugging insiden di lapangan langsung tertaut ke log backend.
- **Enriched Diagnostics (`GET /api/health`):**
  - Menyertakan blok `diagnostics`: penggunaan memori Node.js (`rss`, `heapUsed`, `heapTotal` MB), statistik sesi (`activeSessions`, `uniqueAccounts`, `totalSseClients`), antrean `mediaTranscoder`, cache `customMaps`, dan status `loginShield`.
- **Process Crash Guards & React `ErrorBoundary`:**
  - Backend menangani `unhandledRejection` (log terstruktur tanpa mematikan server) dan `uncaughtException` (log fatal + graceful shutdown idempoten menutup DB & HTTP server).
  - Frontend membungkus root (`main.tsx`) dan masing-masing tab (`Live Operation`, `Reports & Analytics`, `Fleet Devices` di `App.tsx`) dengan `ErrorBoundary.tsx` sehingga crash render pada 1 tab tidak pernah menyebabkan *blank white screen* dan dapat dipulihkan dengan 1 klik.

---

## 5. Arsitektur Sistem & Flowchart

### 5.1 Arsitektur Sistem End-to-End
```mermaid
flowchart TD
    MDVR["Unit MDVR600 / Armada\n(TCP Alarm + FTP Foto/Video)"] --> MS06["Meitrack MS06 Production Server\n(OpenAPI + Web API JWT)"]

    subgraph BFF["Node.js BFF Server (Port 4000)"]
        SM["SessionManager\n(Cookie ms06_sid, Multi-Account)"]
        PB["ProductionBridge per Akun\n(Polling 15s + Fatigue Escalation + SSE)"]
        MC["Ms06Client\n(OpenAPI + Web JWT + 2-Way Sync)"]
        CME["CustomMapEngine\n(GeoTIFF COG -> XYZ PNG Tile + Cache v2)"]
        FF["FFmpeg Worker\n(.avmsg -> .mp4 Transcode)"]
        DB[("SQLite WAL\ndata/workflow.db")]
        FS[("Local Storage\ndata/custom-maps/\ncache/media/\ncache/map-tiles/")]
    end

    MS06 <-->|"HTTPS Polling, Validasi 2 Arah,\nDownload Media"| MC
    SM --> PB
    PB --> MC
    PB <--> DB
    PB --> FF
    FF <--> FS
    CME <--> FS
    CME <--> DB

    subgraph CLIENT["Browser Client (React 19 + Vite SPA)"]
        UI["Dashboard UI\n(Live Ops, Reports, Fleet)"]
        MAP["FleetMap (Leaflet)\n(OSM/Satelit + Multi-Layer GeoTIFF)"]
    end

    BFF <-->|"REST JSON + SSE /api/stream\n+ Chunked Upload + XYZ Tiles"| CLIENT
```

### 5.2 Alur Autentikasi & Isolasi Multi-Account
```mermaid
sequenceDiagram
    actor User as Operator / Browser
    participant BFF as Node.js BFF (index.js)
    participant SM as SessionManager
    participant MS06 as Meitrack MS06 Server
    participant DB as SQLite (workflow.db)

    User->>BFF: POST /api/auth/login (userId, password)
    BFF->>SM: login(userId, password)
    SM->>MS06: POST /openapi/api/Login
    MS06-->>SM: OpenAPI Token
    SM->>MS06: POST /Login/UserLoginWithCaptcha (Web JWT)
    MS06-->>SM: userToken (JWT) + sssid (x-account)
    SM->>SM: Buat ProductionBridge khusus sesi ini & start polling 15s
    SM-->>BFF: Session (sid)
    BFF-->>User: 200 OK + Set-Cookie: ms06_sid (HttpOnly, SameSite=Lax)

    User->>BFF: GET /api/custom-maps (Cookie: ms06_sid)
    BFF->>DB: SELECT * FROM custom_maps WHERE user_id = session.userId
    DB-->>BFF: Daftar layer GeoTIFF milik akun aktif
    BFF-->>User: 200 OK (otomatis render layer aktif di FleetMap)
```

### 5.3 Alur Realtime Alarm, Delayed Media & Validasi 2 Arah
```mermaid
sequenceDiagram
    participant MS06 as MS06 Production
    participant PB as ProductionBridge
    participant DB as SQLite (alarm_workflow)
    participant UI as Browser (SSE + UI)

    loop Setiap 15 Detik
        PB->>MS06: POST /Location/GetAllLastLocations (Status Online Akurat)
        PB->>MS06: GET /openapi/api/HistoryAlarm (24 Jam)
        PB->>PB: Filter kategori (DMS, ADAS, BSD, OVERSPEED)
        PB->>MS06: GET /Report/Alarm/Total (Read-back validasi dari MS06)
        PB->>DB: syncFromMs06Handlers() & mergeAlarms()
        PB->>PB: Hitung Fatigue Escalation (#657/#673 >= 2 dalam 30m)
        PB-->>UI: SSE event: alarm / fleet_update
    end

    opt Foto MDVR Baru Terupload Tertunda
        PB->>MS06: Background prefetch snapshot (cek magic-bytes JPEG/PNG)
        PB-->>UI: SSE event: alarm_updated (media.readyAt)
        UI->>UI: SnapshotThumbnail reload otomatis tanpa refresh halaman
    end

    Note over UI,MS06: Dispatcher klik Validasi True / False Alarm
    UI->>BFF: POST /api/alarms/item/:alarmKey/validate
    BFF->>MS06: POST /Alarm/AddAndUpdateAlarmHandlerModle (JWT + x-account)
    MS06-->>BFF: 200 OK (state: true)
    BFF->>DB: updateValidation (status=resolved, validation, ms06_synced_at)
    BFF-->>UI: 200 OK + SSE alarm_updated
```

### 5.4 Alur Chunked Upload & Dynamic XYZ Tile GeoTIFF
```mermaid
flowchart LR
    A["Browser Pilih File\n(.geotiff ~200MB)"] --> B["POST /upload/init\n(Validasi ekstensi & size)"]
    B --> C["Loop Potong File 8 MB\nPOST /upload/chunk?offset=..."]
    C -->|"Stream ke _tmp/*.part"| D["POST /upload/complete"]
    D --> E["CustomMapEngine.inspectGeoTiff()\nBaca CRS, Bounds WGS84, Overviews"]
    E -->|"Valid"| F["Pindah ke data/custom-maps/<userId>/\nSimpan metadata ke SQLite"]
    E -->|"Invalid / Non-GeoTIFF"| G["Hapus .part & Return HTTP 400"]

    F --> H["Leaflet Request Tile\nGET /api/custom-maps/:id/tiles/z/x/y.png?v=2"]
    H --> I{"Ada di Disk Cache\ncache/map-tiles/v2/?"}
    I -->|"Ya (~1ms)"| J["Stream PNG ke Browser"]
    I -->|"Tidak (~35ms)"| K["Proyeksi Grid 17x17\nEPSG:3857 -> Source CRS"]
    K --> L{"Irisan dengan\nBounds GeoTIFF?"}
    L -->|"Tidak"| M["Return 1x1 Transparent PNG"]
    L -->|"Ya"| N["Pilih Overview <= 0.9x reqRes\nreadRGB() + 1-bit Mask IFD"]
    N --> O["Bilinear Resample 256x256 RGBA\nEncode PNG + Simpan Cache Atomik"]
    O --> J
```

### 5.5 Matriks Lengkap Polling Data, On-Demand Fetch & Jadwal Berkala

Untuk menjaga beban server upstream MS06 tetap rendah sekaligus memastikan tampilan *Control Room* tetap realtime, MineSafeDrive membagi penarikan data menjadi **4 lapisan**: (1) Polling Backend BFF → MS06, (2) Query *On-Demand* untuk data historis/live video, (3) Stream & Fallback Refresh Browser → BFF, serta (4) Jadwal Maintenance Internal Server.

#### A. Polling Backend BFF → Upstream MS06 (`server/productionBridge.js`)
*Berjalan **1× per akun unik** yang sedang login (shared reference-counted `ProductionBridge` di `SessionManager`: 1 akun dibuka di 5 browser tetap hanya menjalankan 1 loop polling). Polling otomatis berhenti saat sesi terakhir akun tersebut logout/expired.*

| No | Data yang Ditarik | Endpoint Upstream MS06 | Interval Default | Mode Eksekusi | Variabel `.env` / Lokasi Kode |
|---|---|---|---|---|---|
| **1** | **Status Online/Offline, Lokasi GPS, Kecepatan, ACC (`0x0200`), Jaringan/Sinyal, & Live Driver** | `POST /Location/GetAllLastLocations` *(Web API)* | **15 detik** | Blocking dalam siklus `syncNow()` | `POLL_INTERVAL_MS=15000` (`min: 5s, max: 5m`) · `server/productionBridge.js` |
| **2** | **Alarm Safety Baru (Incremental)** *(DMS, ADAS, BSD, Overspeed — jendela mundur 15 menit terakhir)* | `GET /openapi/api/HistoryAlarm` *(OpenAPI + filter `AlarmTypes` koma literal)* | **15 detik** | Blocking dalam siklus `syncNow()` | `POLL_INTERVAL_MS=15000` + `LIVE_INCREMENTAL_WINDOW_MIN=15` (`5–120m`) |
| **3** | **Prefetch Snapshot Foto Alarm Baru (< 5 menit)** *(mendeteksi upload FTP MDVR tertunda)* | `GET /openapi/api/Download?f=<imei>,<file>` | **15 detik** *(hanya bila ada alarm < 5m yang fotonya belum siap)* | Non-blocking background (`prefetchRecentSnapshots()`) | Dipicu di akhir `syncNow()` · `server/productionBridge.js` |
| **4** | **Sinkronisasi Validasi 2 Arah (True/False dari MS06)** | `GET /Report/Alarm/Total` *(Web API, batch 30 IMEI + pagination)* | **60 detik** *(blocking saat login awal / Sync manual)* | Non-blocking background single-flight (`_scheduleBackgroundValidationSync`) | Hardcoded `60000 ms` · batch via `MS06_VALIDATION_IMEI_BATCH_SIZE=30` |
| **5** | **Enrichment Driver Name Per-Alarm** *(akurat lintas Shift Siang/Malam)* | `GET /Alarm/GetAlarmListByImeis` → fallback `GET /Statistics/GetAlarms` | **60 detik** *(blocking saat login awal / Sync manual)* | Non-blocking background single-flight (`_scheduleBackgroundDriverSync`) | Hardcoded `60000 ms` · `server/productionBridge.js` |
| **6** | **Pelengkap Data OpenAPI `LastLocation`** *(OBD stream / jumlah channel kamera)* | `GET /openapi/api/LastLocation` *(OpenAPI, paralel)* | **2 menit** *(atau instan bila Web API kosong)* | Paralel dalam `syncNow()` | `OPENAPI_LAST_LOC_INTERVAL_MS=120000` (`15s–10m`) |
| **7** | **Daftar Unit (Tracker) & Hierarki Akun Pemilik** *(deteksi unit baru/terhapus/`ftpadmin`-only)* | `GET /openapi/api/Tracker` + `GET /User/GetSimpleUser` | **5 menit** *(atau instan saat klik Sync manual)* | Blocking saat jadwal jatuh tempo / `forceFull` | Hardcoded `300000 ms` · `MS06_IGNORED_OWNER_ACCOUNTS=ftpadmin` |
| **8** | **Full Reconcile Alarm 24 Jam Penuh** *(menangkap alarm susulan blank spot > 15m atau revisi 24 jam)* | `GET /openapi/api/HistoryAlarm` *(window 24 jam penuh)* | **30 menit** *(atau instan saat login awal / Sync manual)* | Non-blocking background single-flight (`_scheduleBackgroundFullReconcile`; blocking hanya saat initial/Sync manual) | `LIVE_FULL_RECONCILE_INTERVAL_MS=1800000` (`1m–6j`) |

#### B. Data On-Demand (Tidak Di-Polling) & Perilaku Perubahan Data Lama (`> 24 Jam`) di MS06
Data di bawah **tidak pernah ditarik berkala di background** — hanya dipanggil saat operator membuka menu/rentang tanggal terkait:

| Modul / Endpoint | Cache yang Dipakai | Dampak Jika Data Lama (`> 24 Jam`) Diubah di MS06 |
|---|---|---|
| **Reports — Safety & Alarm Report** (`fetchAlarmsForRange`) | Cache RAM `queryCache` TTL **2 menit** (`QUERY_CACHE_TTL_MS=120000`) | **Otomatis ter-update (on-demand)** maksimal setelah 2 menit (menarik ulang `getHistoryAlarms`, validasi, dan `driverName` untuk rentang tanggal yang dibuka). |
| **Reports — GeoFence Report** (`fetchGeofenceReportForRange`) | Cache RAM `geofenceQueryCache` TTL **2 menit** | **Otomatis ter-update (on-demand)** maksimal setelah 2 menit. |
| **Reports — Tracking History** (`fetchHistoryTrack`) | Cache RAM `historyTrackCache` TTL **2 menit** | **Otomatis ter-update (on-demand)** setiap klik **Tampilkan Tracking** (maks. delay 2 menit). |
| **Reports — Trip Report** (`fetchTripReportForRange`) | Cache RAM 2 menit + **Completed-Day SQLite Cache (`trip_daily_cache`, retensi 45 hari)** | **Pengecualian:** hari berjalan & hari lampau yang *belum pernah dibuka* menarik live dari MS06, namun hari lampau yang sudah selesai `> 15 menit` lewat `23:59:59` lokal dan **sudah tersimpan di `trip_daily_cache`** tidak menarik ulang dari MS06 kecuali baris tanggal terkait dihapus dari SQLite. |
| **Live Video & Audio Streaming** (`WS /api/live-stream/ws`) | Shared upstream WS selama ada viewer (+ `LIVE_STREAM_GRACE_CLOSE_MS=2s`) | Murni *on-demand*; stream langsung ditutup ketika tidak ada viewer atau `ACC OFF`. |
| **Media Foto / Video Alarm** (`/api/media/download`) | Cache disk lokal `cache/media/` (dikelola LRU pruner) | File yang sudah terunduh dilayani dari disk lokal hingga ter-evict oleh LRU pruner. |

#### C. Polling & Stream Frontend (Browser) → Backend BFF (`web/src/`)
*Seluruh mekanisme di browser hanya menghubungi BFF MineSafeDrive dan **tidak** memicu request langsung ke MS06.*

| Mekanisme | Endpoint BFF | Interval / Pemicu | Lokasi Kode |
|---|---|---|---|
| **Realtime Push SSE** *(event `alarm`, `alarm_updated`, `fleet_update`)* | `GET /api/stream` | **Realtime (event-driven)** + heartbeat server **10 detik** *(rutin `fleet_update` hanya refresh `/api/fleet` + `/api/health` untuk hemat >80% bandwidth; alarm penuh hanya di-refetch bila `alarmsChanged: true` atau `alarm_updated { bulk: true }`)* | `web/src/App.tsx`, `server/routes/streamRoutes.js` |
| **Fallback Refresh Dashboard** *(`/api/health`, `/api/fleet`, `/api/alarms`)* | REST BFF | **60 detik** saat SSE terhubung · **15 detik** saat SSE terputus | `web/src/App.tsx` |
| **Wake-up Sync Mobile/Tab** | REST BFF + reconnect SSE | Event `visibilitychange` (tab/layar aktif) & `online` | `web/src/App.tsx` |
| **Keepalive Live Video WS** *(saat kamera sedang ditonton)* | `WS /api/live-stream/ws` (`PING`) | **15 detik** | `web/src/components/streaming/useLiveStreamPlayer.ts` |

#### D. Jadwal Maintenance Internal Server (Lokal — Tanpa Request ke MS06)
| Tugas Internal | Interval | Variabel `.env` / Lokasi |
|---|---|---|
| **Session Cleanup** *(eviksi sesi expired/idle & hentikan bridge 0-ref)* | Berkala (`SessionManager.startCleanup()`) | `SESSION_TTL_MS=12j`, `SESSION_IDLE_TTL_MS=4j` · `server/sessionManager.js` |
| **Login Shield Map Pruning** *(anti-OOM rate limiter)* | **60 detik** | `server/loginRateLimiter.js` |
| **Pending Upload Cleanup** *(file chunk GeoTIFF menggantung)* | **5 menit** (TTL **30 menit**) | `CUSTOM_MAP_PENDING_TTL_MS=1800000` · `server/routes/customMapRoutes.js` |
| **LRU Media Cache Pruner** *(pangkas `cache/media/` ke 90% kuota)* | **30 menit** | `MEDIA_CACHE_PRUNE_INTERVAL_MS=1800000`, `MEDIA_CACHE_MAX_MB=1024`, `MEDIA_CACHE_MAX_FILES=10000` |
| **LRU GeoTIFF Tile Cache Pruner** *(pangkas `cache/map-tiles/`)* | **30 menit** | `CUSTOM_MAP_TILE_CACHE_MAX_MB=1024`, `CUSTOM_MAP_TILE_CACHE_MAX_FILES=25000` |
| **SQLite Retention & WAL Checkpoint** *(prune `alarm_workflow` > 180h, `trip_daily_cache` > 45h, `PRAGMA wal_checkpoint(TRUNCATE)`)* | **Harian** | `WORKFLOW_RETENTION_DAYS=180`, `TRIP_DAILY_CACHE_RETENTION_DAYS=45` · `server/workflowDb.js` |

#### E. Panduan Tuning Interval Polling di `.env`
- **Ingin alarm susulan blank spot masuk lebih cepat (armada ≤ 50 unit):** naikkan window incremental ke 30 menit dan perkecil full reconcile ke 10 menit:
  ```env
  LIVE_INCREMENTAL_WINDOW_MIN=30
  LIVE_FULL_RECONCILE_INTERVAL_MS=600000
  ```
- **Ingin mengurangi beban query MS06 pada armada besar (100+ unit):** pertahankan `LIVE_INCREMENTAL_WINDOW_MIN=15` dan perpanjang `LIVE_FULL_RECONCILE_INTERVAL_MS=3600000` (60 menit) serta `POLL_INTERVAL_MS=20000` atau `30000`.
- Setiap perubahan `.env` diaktifkan dengan restart server lokal (`node server/index.js`) atau di Linux: `pm2 restart minesafedrive --update-env`.

---

## 6. Desain & Relasi Database

Aplikasi menggunakan **SQLite 3** (`data/workflow.db`) dalam mode **WAL (`PRAGMA journal_mode = WAL`)** untuk performa baca/tulis konkuren yang tinggi tanpa perlu server database terpisah selama skala *single-node*.

### 6.1 Entity Relationship Diagram (ERD)
```mermaid
erDiagram
    MS06_ACCOUNT_VIRTUAL {
        string user_id PK "ID akun login MS06 (lowercase)"
        string sssid "Encoded account ID untuk Web API"
    }

    MS06_TRACKER_VIRTUAL {
        string imei PK "IMEI perangkat MDVR"
        string user_id FK "Pemilik akun di MS06"
        string tracker_name "Nama unit armada"
    }

    ALARM_WORKFLOW {
        string alarm_key PK "Format: <imei>:<ms06Id>:<eventCode>"
        string imei FK "IMEI unit armada"
        string status "open | acknowledged | resolved"
        string acknowledged_by "Nama operator / userId"
        string acknowledged_at "ISO-8601 timestamp"
        string notes "Catatan dispatcher / handler_remark MS06"
        string validation "NULL | true_alarm | false_alarm"
        string ms06_synced_at "ISO-8601 waktu sync terakhir ke/dari MS06"
        string updated_at "ISO-8601 waktu update terakhir"
    }

    CUSTOM_MAPS {
        string id PK "Format: cm_<timestamp>_<randomHex>"
        string user_id FK "ID akun MS06 pemilik layer (isolasi per user)"
        string name "Nama tampilan layer"
        string original_filename "Nama file asli saat diupload"
        string file_path "Path absolut file GeoTIFF di disk server"
        integer file_size "Ukuran file dalam bytes"
        integer width "Lebar raster asli (px)"
        integer height "Tinggi raster asli (px)"
        string crs "Label CRS (mis. EPSG:32751)"
        string bounds_json "JSON {south, west, north, east} WGS84"
        string center_json "JSON {lat, lng} WGS84"
        integer min_zoom "Zoom minimum (default 4)"
        integer max_zoom "Zoom maksimum (14..22 otomatis dari GSD)"
        integer overview_count "Jumlah level overview COG"
        integer is_tiled "1 jika internal tiled COG, 0 jika strip"
        integer enabled "1 = aktif (auto-load saat login), 0 = nonaktif"
        real opacity "Transparansi 0.05..1.0 (default 1.0)"
        integer z_order "Urutan tumpukan layer (ASC, besar = paling atas)"
        string created_at "ISO-8601 timestamp"
        string updated_at "ISO-8601 timestamp"
    }

    MS06_ACCOUNT_VIRTUAL ||--o{ MS06_TRACKER_VIRTUAL : "memiliki armada (upstream MS06)"
    MS06_TRACKER_VIRTUAL ||--o{ ALARM_WORKFLOW : "memiliki histori workflow/validasi"
    MS06_ACCOUNT_VIRTUAL ||--o{ CUSTOM_MAPS : "memiliki multi-layer GeoTIFF"
```

### 6.2 Index Database (`server/workflowDb.js`)
| Tabel | Nama Index | Kolom | Tujuan |
|---|---|---|---|
| `alarm_workflow` | `idx_wf_imei` | `(imei)` | Mempercepat filter workflow berdasarkan unit |
| `alarm_workflow` | `idx_wf_status` | `(status)` | Mempercepat agregasi status `open`/`acknowledged`/`resolved` |
| `custom_maps` | `idx_custom_maps_user` | `(user_id, z_order)` | Mempercepat auto-load & pengurutan multi-layer milik akun aktif |

> **Catatan Relasi:** Data master perangkat (`MS06_TRACKER_VIRTUAL`) dan raw alarm historis bersumber langsung dari server **MS06 Production** (di-cache in-memory per sesi di `ProductionBridge`). SQLite hanya menyimpan *state tambahan* milik platform kita (`alarm_workflow` dan `custom_maps`). `alarm_key` dibentuk deterministik (`<imei>:<ms06Id>:<eventCode>`) agar selalu sinkron dengan record MS06.

---

## 7. Referensi API Internal (BFF) & Integrasi MS06

### 7.1 API Internal Platform (`/api/*`)
Semua endpoint selain `/api/auth/*` wajib menyertakan cookie sesi `ms06_sid` (jika tidak valid mengembalikan `401 Unauthorized`).

| Method | Endpoint | Deskripsi |
|---|---|---|
| `GET` | `/api/auth/me` | Cek status sesi login aktif & profil akun |
| `POST` | `/api/auth/login` | Login akun MS06 (`{ userId, password }`), dilindungi Anti-DDoS & Brute-Force Shield (`429`/`503` + `Retry-After`, batas payload `4 KB`), set cookie `ms06_sid` |
| `POST` | `/api/auth/logout` | Hapus sesi, hentikan polling bridge akun tersebut, clear cookie |
| `GET` | `/api/health` | Status kesehatan BFF, waktu sync terakhir, statistik ringkas, serta blok `diagnostics` (RAM, sesi/akun unik, antrean FFmpeg, cache tile, Login Shield) |
| `POST` | `/api/sync` | Paksa sinkronisasi segera ke MS06 untuk sesi aktif |
| `GET` | `/api/fleet` | Daftar unit armada (termasuk `ownerAccounts` & `primaryOwner`), status online akurat MS06, daftar `accountGroups` hierarkis, dan daftar `escalations` fatigue aktif |
| `GET` | `/api/alarms` | Daftar alarm 24 jam/rentang tertentu dengan filter (`owner`, `imei`, `category`, `severity`, `status`, `validation`, `eventCode`, `search`, pagination; `summary` memuat `open`, `critical`, `criticalOpen`, `overspeed`, `overspeedOpen`, `unvalidatedAlarms`) |
| `PATCH` | `/api/alarms/item/:alarmKey` | Update status lokal (`open` / `acknowledged` / `resolved`) & catatan |
| `POST` | `/api/alarms/item/:alarmKey/validate` | Validasi 2 arah True/False Alarm ke MS06 + update lokal |
| `POST` | `/api/alarms/bulk-acknowledge` | Acknowledge massal alarm berstatus `open` |
| `POST` | `/api/alarms/bulk-validate` | Validasi massal True/False Alarm ke MS06 (8-worker pool) |
| `GET` | `/api/reports/summary` | Ringkasan analitik lengkap (otomatis memakai jadwal shift & zona waktu per akun dari `account_shift_settings` dengan fallback `.env`; mendukung filter `from`, `to`, `owner`, `imei`, `category`, `eventCode`, `severity`, `validation`, `status`; validasi `from > to` & maks. 31 hari → `400`) |
| `GET` | `/api/settings/shift` | Ambil konfigurasi Zona Waktu (`timezoneOffsetHours`) & jam mulai Shift Siang / Shift Malam milik akun aktif (fallback ke default `.env` dengan `isCustom: false`) |
| `PUT` | `/api/settings/shift` | Simpan konfigurasi Zona Waktu (`-12..14`) & jam mulai Shift Siang / Shift Malam (`0..23`, tidak boleh sama) secara terisolasi per akun di `account_shift_settings` (dilindungi CSRF) |
| `DELETE` | `/api/settings/shift` | Hapus override shift kustom akun aktif dan kembalikan ke default server (`.env`) |
| `GET` | `/api/reports/export.csv` | Unduh laporan alarm terfilter dalam format CSV (termasuk kolom `Akun Pemilik` & `Jaringan / Signal` resmi MS06) |
| `GET` | `/api/reports/trips` | Trip Report resmi armada (`summary` & `byDevice`, termasuk **Parking Time** = `Durasi Periode − Driving Duration`, **Utilisasi %**, & penyertaan unit 0-trip yang `Online` atau `lastSeenAt` dalam periode) dengan filter `from`, `to`, `owner`, `imei`, IMEI batching, SQLite Completed-Day cache, auto-chunking (maks. 31 hari), & cache terbatas |
| `GET` | `/api/reports/trips/export.csv` | Unduh Trip Report per unit (termasuk kolom `Parking Time` & `Utilization (%)`) dalam format CSV white-label (`minesafedrive-trip-report-*.csv`) |
| `GET` | `/api/reports/geofence` | GeoFence Report resmi armada (`summary`, `byArea`, `byDeviceArea`, `events[]`, & `areaOptions[]`) dengan filter `from`, `to`, `owner`, `imei`, `areaName`, IMEI batching, auto-chunking ≤ 6 hari (maks. 31 hari), & cache terbatas |
| `GET` | `/api/reports/geofence/export.csv` | Unduh riwayat masuk/keluar GeoFence terfilter dalam format CSV white-label (`minesafedrive-geofence-report-*.csv`) |
| `GET` | `/api/reports/history-track` | Tracking History (GPS Route Playback) per unit (`?imei=&from=&to=`, batas rentang ketat **maks. 24 jam**, kepemilikan IMEI `403`, pagination `endIndex + 1`, pin alarm safety ketat 4 kategori, & cache terbatas) |
| `GET` | `/api/reports/history-track/export.csv` | Unduh titik Tracking History unit dalam format CSV white-label (`minesafedrive-tracking-history-<unit>-<date>.csv`) |
| `GET` | `/api/reports/multimedia` | Multimedia Report (DVR Files Video & Image dari `POST /Movie/GetMovieList` header `X-Sssid` + `streamType=0` & `4`, auto-split lintas tengah malam per tanggal kalender) per unit (`?imei=&from=&to=`, batas rentang ketat **maks. 1 hari / 24 jam**, kepemilikan IMEI `403`, pemotongan path internal Windows, & cache terbatas) |
| `GET` | `/api/reports/multimedia/export.csv` | Unduh daftar metadata file DVR Multimedia terfilter dalam format CSV white-label (`minesafedrive-multimedia-<unit>-<date>.csv`) |
| `GET` | `/api/media/download` | Proxy & cache foto/video MDVR (`?imei=...&file=...&playable=1&download=1`), proteksi `403` lintas akun |
| `GET` | `/api/custom-maps` | Daftar seluruh layer GeoTIFF milik akun aktif |
| `POST` | `/api/custom-maps/upload/init` | Inisiasi chunked upload GeoTIFF (mengembalikan `uploadId` & `chunkSize`) |
| `POST` | `/api/custom-maps/upload/chunk` | Kirim potongan binary `8 MB` (`?uploadId=...&offset=...`) |
| `POST` | `/api/custom-maps/upload/complete` | Finalisasi upload, inspeksi GeoTIFF, simpan ke SQLite |
| `DELETE` | `/api/custom-maps/upload/:uploadId` | Batalkan upload & hapus file `.part` sementara |
| `PATCH` | `/api/custom-maps/:id` | Ubah `name`, `enabled`, `opacity`, atau `zOrder` layer |
| `DELETE` | `/api/custom-maps/:id` | Hapus layer GeoTIFF dari DB, disk, dan cache tile |
| `GET` | `/api/custom-maps/:id/tiles/:z/:x/:y.png` | Dynamic XYZ tile PNG (`256×256`) hasil render GeoTIFF milik user aktif |
| `GET` | `/api/stream` | Server-Sent Events (SSE) realtime (`connected`, `alarm`, `alarm_updated`, `fleet_update`) |
| `WS` | `/api/live-stream/ws` | Live Video & Audio Streaming zero-transcode WebSocket proxy (`?imei=&ch=&stream=sub\|main&audio=0\|1`), validasi sesi `ms06_sid`, kepemilikan IMEI (`403`), **wajib `online && accOn === true`** (`409 Conflict` bila offline atau `ACC OFF`), single-flight stream sharing & GOP replay |
| `GET` | `/api/live-stream/mjpeg` | Fallback Live Video MJPEG (`10 FPS`) otomatis untuk browser non-WebCodecs (HTTP non-HTTPS / Firefox tanpa HEVC), **wajib `online && accOn === true`** (`409 Conflict`), berbagi 1 stream upstream yang sama |
| `GET` | `/api/live-stream/status` | Daftar live stream aktif milik akun sesi berjalan + metrik kuota server (`accountActiveStreams`, `maxStreamsPerAccount`, `globalActiveStreams`, `maxConcurrentStreams`, `activeCompatTranscoders`, `maxCompatTranscoders`) |
| `GET` | `/api/webhook/settings` | Ambil konfigurasi Outbound Webhook per akun login (`hasSecret` dimask tanpa membocorkan secret mentah) & statistik antrean |
| `PUT` | `/api/webhook/settings` | Simpan konfigurasi Outbound Webhook (`enabled`, `url`, `secret`/`clearSecret`, filter `notifyCritical`/`notifyOverspeed`/`notifyFatigueEscalation`, `includeSnapshot`, `cooldownSec`, `customHeaders`) |
| `POST` | `/api/webhook/test` | Kirim payload uji (`webhook.test`) langsung ke URL tujuan & kembalikan hasil HTTP status, latency, dan delivery ID |
| `GET` | `/api/webhook/logs` | Ambil riwayat audit pengiriman webhook terbaru (hingga 200 log per akun: `sent` / `failed` / `skipped_cooldown`) |
| `DELETE` | `/api/webhook/logs` | Bersihkan riwayat log pengiriman webhook untuk akun sesi aktif |
| `GET` | `/sounds/manifest.json` | Daftar dinamis file audio custom di `web/public/sounds/` (tanpa auth, `Cache-Control: no-store`) |
| `GET` | `/sounds/:filename` | Stream file audio custom (`.mp3`/`.wav`/`.ogg`/`.m4a`, proteksi path traversal, `404` jika tidak ada) |

### 7.2 Integrasi Upstream Meitrack MS06 (`server/ms06Client.js`)
| Jenis | Method & Path MS06 | Catatan Teknis Penting |
|---|---|---|
| OpenAPI | `GET /openapi/api/Login` | Autentikasi OpenAPI (mengembalikan token OpenAPI) — menggunakan dedicated non-keepAlive IPv4 agent, hard deadline timer, & auto-retry cerdas (`MS06_LOGIN_MAX_RETRIES=3`, `10s → 10s → 15s`, tanpa retry bila `MS06_LOGIN_FAILED`) |
| OpenAPI | `GET /openapi/api/Tracker` | Daftar unit milik akun |
| OpenAPI | `GET /openapi/api/LastLocation` | Lokasi terakhir (fallback; timestamp dalam **UTC**) |
| OpenAPI | `GET /openapi/api/HistoryAlarm` | Histori alarm & metadata media (timestamp dalam **UTC**) |
| OpenAPI | `GET /openapi/api/Stream/SearchFTPFile` | Pencarian file media FTP MDVR |
| OpenAPI | `GET /openapi/api/Download?f=<imei>,<file>` | Download media — **koma `,` wajib literal (jangan di-URL-encode menjadi `%2C`)** |
| Web API | `POST /Login/UserLoginWithCaptcha` | Login Web API (`multipart/form-data`, `timezone=480`) → menghasilkan JWT `userToken` + `sssid` (dilindungi dedicated non-keepAlive IPv4 agent & auto-retry cerdas yang sama dengan OpenAPI login) |
| Web API | `POST /Location/GetAllLastLocations` | Header `Authorization: Bearer` + `x-account: <sssid>` → sumber akurat `lastLoc.online` (timestamp **UTC+8**) |
| Web API | `POST /Alarm/AddAndUpdateAlarmHandlerModle?sAccount=<sssid>` | Validasi alarm True (`is_misinformation: false`) / False (`is_misinformation: true`) |
| Web API | `GET /Report/Alarm/Total?...` | **Wajib header `X-Imeis`** dan koma literal pada `alarmIds` → read-back status validasi dari MS06 |
| Web API | `GET /User/GetSimpleUser?sAccouont=<sssid>` | Header `Authorization: Bearer` + `x-account: <sssid>` — **perhatikan ejaan resmi `sAccouont` (dua `o`)** → pohon hierarki akun, sub-akun, & kepemilikan device |
| Web API | `GET /Report/Base/Trip?startTime=...&endTime=...&offset=0&limit=1&total=true` | Header `Authorization: Bearer` + `x-account` + **`X-Imeis`** (batched 30) → sumber resmi `Trip.Sum` & `Trip.SumDetail` *(validasi via `HTTP 200` + `Array.isArray(value)`, abaikan quirk `message: "falied"`; matching unit via `monitor_object`)* |
| Web API | `GET /Report/Geofence/InOutArea?startTime=...&endTime=...&offset=0&limit=500&total=true&account=<userId>` | Header `Authorization: Bearer` + `x-account` + **`X-Imeis`** (batched 30) + **wajib parameter query `account=<userId>` (plain)** → sumber resmi `InOutArea.Sum` (`in_out_area_sum` berupa string!), `InOutArea.SumDetail`, & `InOutArea.Detail` *(validasi via `HTTP 200` + `Array.isArray(value)`, abaikan quirk `message: "falied"`)* |
| Web API | `POST /Location/GetHistories` | `multipart/form-data` (`sssidArray[]`, `sssid`, `fromTime`/`toTime` lokal UTC+8 dengan spasi, `pageSize=1000`, `fromIndex`, `alarmIds=0`, `platFormFuel=0`, `selectMode=1`, `speedCompare=>=0`) + header `Authorization: Bearer` & `x-account`. Pagination wajib memakai `pagination.endIndex + 1 < totalCount` (bukan `value.length === pageSize`, karena segmen parkir dikompresi menjadi 1 item `isStop: true` dengan typo field `parkingDurtion` & `meidaInfo`). Validasi via `HTTP 200` + `Array.isArray(value)` (abaikan quirk `message: "falied"`). |
| DVR WS | `WSS :34011/2/<imei>/<ch>/0/1/0/1/0/2/0` | Live Video & Audio MDVR langsung via WebSocket. Perpindahan kualitas **HD/SD** dikirim in-band via JSON `{"type":"SWITCH_BITRATE","data":{"bitrate":0\|1}}` (`0=HD`, `1=SD`), dan **Audio ON/OFF** via `{"type":"SWITCH_AUDIO","data":{"audio":1\|0}}`. Mengirim JSON `VIDEO_MIME` (`hvc1.*`/`avc1.*`) & `AUDIO_MIME` (`mp4a.40.2` AAC-LC) diikuti paket biner ber-**header 10 byte** (`0x01` video config, `0x02` Annex-B video frame, `0x03` `AudioSpecificConfig` 2 byte, `0x04` raw AAC access unit). Menutup WS otomatis menghentikan upload MDVR. |

---

## 8. Konfigurasi Environment Variables (`.env`)

Salin `.env.example` menjadi `.env` dan sesuaikan nilai berikut:

| Variabel | Default | Keterangan |
|---|---|---|
| `MS06_BASE_URL` | `https://msd.snctechnologies.com:37495` | URL server production Meitrack MS06 |
| `MS06_STRICT_SSL` | `true` | Default aman `true` (verifikasi TLS untuk API `:37495` & Live DVR WS `:34011`); gunakan `MS06_CA_CERT_PATH` untuk CA internal/intermediate chain, atau set `false` eksplisit hanya bila CA belum tersedia |
| `MS06_CA_CERT_PATH` | *(kosong)* | Opsional: path file PEM CA / intermediate chain untuk pinning TLS upstream MS06 — diteruskan ke `Ms06Client` (`:37495`) dan seluruh instansiasi `LiveStreamManager` (`:34011` di `startServer` & `createRequestHandler`), serta digabung otomatis dengan root CA bawaan Node.js (`tls.rootCertificates`) |
| `MS06_LOGIN_TIMEOUT_MS` | `10000` | Timeout per percobaan login upstream OpenAPI/Web API (percobaan terakhir otomatis ≥ `15000` ms) |
| `MS06_LOGIN_MAX_RETRIES` | `3` | Jumlah maksimal percobaan login upstream saat terjadi error jaringan/timeout sementara (`1..5`) |
| `MS06_IGNORED_OWNER_ACCOUNTS` | `ftpadmin` | Daftar sub-akun teknis/service (pisahkan koma, *case-insensitive*): disembunyikan dari filter/badge/CSV **Akun Pemilik**, dan **unit yang hanya ada di sub-akun ini tanpa terdaftar di sub-akun operasional lain** (mekanisme hapus unit MS06) disembunyikan sepenuhnya dari MineSafeDrive |
| `PORT` | `4000` | Port HTTP server BFF |
| `HOST` | `0.0.0.0` | Interface bind server (`127.0.0.1` di belakang Nginx production) |
| `ALLOWED_ORIGINS` | *(kosong)* | Daftar Origin lintas domain yang diizinkan CORS (pisahkan koma, tanpa `*`). Kosong = *same-origin only* |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | Daftar IP/CIDR reverse proxy tepercaya (Nginx/Cloudflare lokal) agar header `X-Forwarded-For`/`X-Real-IP` tidak dapat di-spoof langsung |
| `POLL_INTERVAL_MS` | `15000` | Interval polling MS06 per sesi aktif (ms) |
| `ONLINE_THRESHOLD_MS` | `300000` | Fallback threshold online (5 menit) jika Web API kosong |
| `SESSION_TTL_MS` | `43200000` | Masa aktif absolut sesi login (12 jam, selaras `Max-Age` cookie) |
| `SESSION_IDLE_TTL_MS` | `14400000` | Batas idle timeout sesi tanpa aktivitas interaktif (4 jam; background polling `/api/health`, `/api/auth/me`, `/api/stream` tidak memperpanjang idle timer) |
| `SESSION_MAX_PER_ACCOUNT` | `10` | Batas maksimal sesi paralel per akun (eviksi sesi tertua otomatis) |
| `SESSION_MAX_TOTAL` | `500` | Batas maksimal total sesi in-memory global (anti memory exhaustion) |
| `TIMEZONE_OFFSET_HOURS` | `8` | Offset zona waktu lokal (`8` = WITA / UTC+8) |
| `SHIFT_DAY_START_HOUR` | `6` | Jam mulai Shift Siang (06:00) |
| `SHIFT_NIGHT_START_HOUR` | `18` | Jam mulai Shift Malam (18:00) |
| `FATIGUE_ESCALATION_WINDOW_MIN` | `30` | Jendela waktu deteksi fatigue berulang (menit) |
| `FATIGUE_ESCALATION_THRESHOLD` | `2` | Jumlah minimal kejadian `#657`/`#673` untuk memicu eskalasi |
| `REPORT_MAX_RANGE_DAYS` | `31` | Batas maksimal rentang tanggal laporan historis (preset & Custom Range) |
| `MS06_HISTORY_CHUNK_DAYS` | `6` | Ukuran potongan jendela harian (≤ 6 hari) untuk auto-chunking query historis MS06 |
| `MS06_HISTORY_CONCURRENCY` | `2` | Maksimal jumlah potongan jendela historis yang dipanggil paralel ke MS06 |
| `MS06_HISTORY_TIMEOUT_MS` | `45000` | Timeout per potongan query historis (`HistoryAlarm` & `/Report/Alarm/Total`) dalam ms |
| `MS06_HISTORY_ALARM_TYPES_FILTER` | `true` | Kirim `AlarmTypes` berisi 4 kategori safety (koma literal) ke `/openapi/api/HistoryAlarm` agar event non-safety tidak ditarik |
| `LIVE_INCREMENTAL_WINDOW_MIN` | `15` | Jendela waktu (menit) incremental polling Live pasca initial sync 24 jam |
| `LIVE_FULL_RECONCILE_INTERVAL_MS` | `1800000` | Interval rekonsiliasi penuh 24 jam (default 30 menit) untuk menjaga akurasi KPI 100% |
| `OPENAPI_LAST_LOC_INTERVAL_MS` | `120000` | Interval sync `/openapi/api/LastLocation` (default 2 menit, paralel batch) |
| `MS06_VALIDATION_IMEI_BATCH_SIZE` | `30` | Ukuran batch header `X-Imeis` untuk `/Report/Alarm/Total` (validasi 2 arah) |
| `WORKFLOW_RETENTION_DAYS` | `180` | Retensi harian auto-prune tabel `alarm_workflow` di SQLite + `PRAGMA wal_checkpoint(TRUNCATE)` |
| `MS06_TRIP_CHUNK_DAYS` | `2` | Ukuran potongan jendela harian Trip Report (`/Report/Base/Trip`) agar query ringan & bebas timeout |
| `MS06_TRIP_CONCURRENCY` | `2` | Maksimal jumlah potongan Trip Report paralel ke MS06 |
| `MS06_TRIP_TIMEOUT_MS` | `60000` | Timeout per potongan Trip Report sebelum memicu *adaptive split-on-timeout* (ms) |
| `MS06_TRIP_DETAIL_LIMIT` | `1` | Batas minimal `Trip.Detail` (default `1` karena hanya `Trip.Sum` & `Trip.SumDetail` yang dipakai agar query cepat) |
| `MS06_TRIP_IMEI_BATCH_SIZE` | `30` | Jumlah maksimal IMEI per request header `X-Imeis` untuk Trip Report (siap skala 100+ unit) |
| `TRIP_DAILY_CACHE_RETENTION_DAYS` | `45` | Lama retensi cache harian `trip_daily_cache` di SQLite sebelum auto-prune (hari) |
| `MS06_GEOFENCE_CHUNK_DAYS` | `6` | Ukuran potongan jendela harian GeoFence Report (`/Report/Geofence/InOutArea`) |
| `MS06_GEOFENCE_CONCURRENCY` | `2` | Maksimal jumlah potongan GeoFence Report paralel ke MS06 |
| `MS06_GEOFENCE_TIMEOUT_MS` | `45000` | Timeout per potongan GeoFence Report sebelum memicu *adaptive split-on-timeout* (ms) |
| `MS06_GEOFENCE_DETAIL_LIMIT` | `500` | Batas maksimal baris detail masuk/keluar per request potongan GeoFence |
| `MS06_GEOFENCE_IMEI_BATCH_SIZE` | `30` | Jumlah maksimal IMEI per request header `X-Imeis` untuk GeoFence Report |
| `HISTORY_TRACK_MAX_RANGE_HOURS` | `24` | Batas maksimal rentang waktu **Tracking History** per query (jam; default `24` jam) |
| `MS06_HISTORY_TRACK_PAGE_SIZE` | `5000` | Ukuran halaman (`pageSize`) tiap panggilan `POST /Location/GetHistories` (otomatis menyesuaikan step aktual respons halaman 1) |
| `MS06_HISTORY_TRACK_MAX_PAGES` | `120` | Batas maksimal halaman pagination Tracking History per query (cukup untuk unit 1 Hz penuh 24 jam ≈ 86.400–120.000 rekaman) |
| `MS06_HISTORY_TRACK_CONCURRENCY` | `4` | Jumlah request halaman paralel terbatas setelah halaman 1 untuk mempercepat tarikan rute 24 jam padat |
| `MS06_HISTORY_TRACK_TIMEOUT_MS` | `45000` | Timeout per halaman `POST /Location/GetHistories` (ms) |
| `HISTORY_TRACK_MAX_RENDER_POINTS` | `3000` | Target titik rute hasil *smart simplification* untuk peta & playback 60 FPS (KPI, seluruh Stop, & seluruh Alarm Safety tetap 100% dari data asli) |
| `HISTORY_TRACK_CACHE_MAX_ENTRIES` | `10` | Jumlah maksimal entri rute Tracking History di cache in-memory per bridge |
| `QUERY_CACHE_TTL_MS` | `120000` | Lama simpan cache query historis laporan di BFF (2 menit) |
| `QUERY_CACHE_MAX_ENTRIES` | `10` | Jumlah maksimal entri rentang tanggal di `queryCache` per bridge |
| `QUERY_CACHE_MAX_TOTAL_ALARMS` | `100000` | Batas total objek alarm di `queryCache` (eviksi FIFO otomatis untuk proteksi RAM) |
| `DB_PATH` | `./data/workflow.db` | Lokasi file database SQLite |
| `MEDIA_CACHE_DIR` | `./cache/media` | Lokasi cache foto & video MDVR |
| `CUSTOM_MAPS_DIR` | `./data/custom-maps` | Lokasi penyimpanan file GeoTIFF per user |
| `CUSTOM_MAP_TILES_DIR` | `./cache/map-tiles` | Lokasi cache PNG tile GeoTIFF |
| `CUSTOM_MAP_MAX_FILE_MB` | `2048` | Batas maksimal ukuran per file GeoTIFF (MB) |
| `CUSTOM_MAP_TILE_CACHE_MAX_MB` | `1024` | Batas kuota disk LRU cache tile GeoTIFF (MB) sebelum auto-prune ke 90% |
| `CUSTOM_MAP_TILE_CACHE_MAX_FILES` | `25000` | Batas maksimal jumlah file PNG pada cache tile GeoTIFF |
| `CUSTOM_MAP_MAX_CONCURRENT_RENDERS` | `4` | Batas paralel render tile GeoTIFF async (`zlib.deflate` + `fs.promises`) agar SSE tidak terblokir |
| `CARTO_API_KEY` | *(kosong)* | Opsional: API key CARTO untuk basemap Dark (`rastertiles/dark_all`); otomatis fallback ke Esri World Dark Gray Canvas bila kosong |
| `FFMPEG_MAX_CONCURRENT` | `2` | Batas maksimal proses FFmpeg transcode berjalan serentak (antrean FIFO) |
| `FFMPEG_TIMEOUT_MS` | `60000` | Timeout maksimal 1 proses FFmpeg sebelum dihentikan paksa (`SIGKILL`) |
| `MS06_DVR_WS_URL` | *(otomatis `:34011`)* | Opsional: override alamat WebSocket DVR upstream (default otomatis `wss://<host MS06_BASE_URL>:34011`) |
| `LIVE_STREAM_MAX_CONCURRENT` | `32` | Batas maksimal live stream upstream aktif serentak lintas seluruh akun |
| `LIVE_STREAM_MAX_PER_ACCOUNT` | `16` | Batas maksimal live stream aktif per akun (mendukung hingga 16 grid `4×4` & anti *noisy-neighbor*) |
| `LIVE_STREAM_MAX_VIEWERS_PER_STREAM` | `10` | Batas maksimal penonton per 1 stream `(imei, ch, streamType)` yang berbagi koneksi upstream |
| `LIVE_STREAM_MAX_COMPAT_FFMPEG` | `2` | Batas maksimal proses FFmpeg fallback MJPEG (aman untuk CPU/RAM server saat akses non-HTTPS) |
| `LIVE_STREAM_GRACE_CLOSE_MS` | `2000` | Jeda singkat (ms) sebelum memutus upstream WS setelah penonton terakhir keluar |
| `LIVE_STREAM_STALL_TIMEOUT_MS` | `20000` | Batas idle (ms) tanpa frame dari MDVR sebelum stream ditutup otomatis |
| `WEBHOOK_ENABLED` | `true` | Master switch fitur Generic Outbound Webhook (`MineSafeDrive → n8n / Make / Custom → WAHA`) |
| `WEBHOOK_TIMEOUT_MS` | `10000` | Timeout per request HTTP POST webhook keluar (ms) |
| `WEBHOOK_MAX_RETRIES` | `2` | Jumlah auto-retry pada error jaringan / HTTP `5xx` / `408` / `429` |
| `WEBHOOK_MAX_QUEUE` | `100` | Batas maksimal antrean *non-blocking* pengiriman webhook |
| `WEBHOOK_SEND_DELAY_MS` | `500` | Jeda pacing (ms) antar pengiriman webhook untuk mencegah burst/ban di hilir |
| `WEBHOOK_SNAPSHOT_WAIT_MS` | `8000` | Waktu tunggu maksimal (ms) agar cache snapshot MDVR siap sebelum dikirim sebagai inline base64 (fallback teks otomatis bila belum siap) |
| `WEBHOOK_MAX_SNAPSHOT_BYTES` | `2097152` | Ukuran maksimal snapshot JPEG inline base64 (`2 MB`) |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | `true` | Izinkan URL webhook lokal/LAN (`127.0.0.1`, `192.168.x.x`) untuk n8n/WAHA self-hosted; endpoint cloud metadata (`169.254.169.254`) selalu diblokir |
| `LOG_LEVEL` | `info` | Level log minimum (`debug`, `info`, `warn`, `error`) |
| `LOG_FORMAT` | `pretty` | Format log (`pretty` untuk terminal/PM2, `json` untuk log aggregator) |
| `LOG_DIR` | *(kosong)* | Opsional: folder penyimpanan file log harian NDJSON (`app-YYYY-MM-DD.log`) |
| `CUSTOM_SOUNDS_DIR` | `./web/public/sounds` | Direktori file audio notifikasi popup custom (`.mp3`/`.wav`/`.ogg`/`.m4a`) |
| `LOGIN_TRUST_PROXY` | `true` | Gunakan header `cf-connecting-ip` / `x-real-ip` / `x-forwarded-for` untuk deteksi IP asli |
| `LOGIN_IP_WINDOW_MS` | `60000` | Jendela waktu rate limit login per IP (ms) |
| `LOGIN_IP_MAX_REQUESTS` | `10` | Maksimal percobaan login per IP dalam 1 jendela waktu |
| `LOGIN_GLOBAL_WINDOW_MS` | `60000` | Jendela waktu circuit breaker global login (ms) |
| `LOGIN_GLOBAL_MAX_REQUESTS` | `60` | Maksimal total percobaan login global per menit (anti-DDoS botnet) |
| `LOGIN_MAX_CONCURRENT_PER_IP` | `3` | Maksimal request login serentak per IP |
| `LOGIN_MAX_CONCURRENT_GLOBAL` | `20` | Maksimal request login serentak global ke MS06 |
| `LOGIN_FAILURE_WINDOW_MS` | `900000` | Jendela perhitungan gagal login (15 menit) |
| `LOGIN_MAX_ACCOUNT_FAILURES` | `5` | Jumlah gagal per `(IP + akun)` sebelum progressive lockout (`2m → 5m → 15m`) |
| `LOGIN_MAX_IP_FAILURES` | `12` | Jumlah gagal lintas akun dari 1 IP sebelum IP lockout (anti password-spraying) |
| `WEB_DIST_DIR` | `./web/dist` | Direktori static build frontend SPA |
| `MEDIA_CACHE_MAX_MB` | `1024` | Kuota maksimal disk (MB) untuk **Production Async LRU Media Cache Pruner** (`server/mediaCachePruner.js`) |
| `MEDIA_CACHE_MAX_FILES` | `10000` | Batas maksimal jumlah file pada cache media sebelum eviksi LRU ke watermark 90% |
| `MEDIA_CACHE_PRUNE_INTERVAL_MS` | `1800000` | Interval pemangkasan LRU cache media (default 30 menit, non-blocking `fs.promises`) |
| `CUSTOM_MAP_MAX_PENDING_PER_USER` | `3` | Batas maksimal sesi chunked upload GeoTIFF paralel per akun |
| `CUSTOM_MAP_PENDING_TTL_MS` | `1800000` | Batas umur sesi upload `.part` idle (default 30 menit, dibersihkan berkala) |
| `SESSION_HEAVY_ACTION_WINDOW_MS` | `60000` | Jendela waktu rate limiter per sesi untuk endpoint berat (`/api/sync`, `bulk-validate`, `upload/init`, transcode) |
| `SESSION_HEAVY_ACTION_MAX` | `20` | Batas default aksi berat per sesi dalam 1 jendela waktu |

---

## 9. Panduan Menjalankan di Lokal & Testing

### 9.1 Instalasi & Menjalankan (Mode Production Lokal)
```bash
# 1. Install dependency backend (root)
npm install

# 2. Install dependency frontend (web/)
npm run install:web

# 3. Build frontend SPA ke web/dist
npm run build:web

# 4. Jalankan server BFF + Dashboard pada http://localhost:4000
npm start
```

### 9.2 Mode Development Frontend (Hot Reload)
Jalankan 2 terminal terpisah:
- Terminal 1 (Backend `:4000`): `npm start`
- Terminal 2 (Vite Dev `:5174`, otomatis proxy `/api` ke `:4000`): `npm run dev:web`

### 9.3 Ekspos Sementara untuk Demo (Cloudflare Quick Tunnel)
```bash
cloudflared tunnel --protocol http2 --edge-ip-version 4 --url http://127.0.0.1:4000
```

### 9.4 Menjalankan Automated Test Suite (`node:test`)
```bash
# Jalankan seluruh unit & integration test backend (tanpa dependency eksternal)
npm test
```
Suite di folder `tests/` mencakup **21 berkas uji (100 skenario PASS)**: klasifikasi 4 kategori, BSD/DMS precedence, severity mapping, status ACC (`0x0200`), & login transport retry (`ms06Client.test.js`), Fatigue Escalation, analitik laporan & CSV formula neutralization (`reportsEngine.test.js`), Anti-DDoS Login Shield & `TRUSTED_PROXIES` (`loginRateLimiter.test.js`), shared ref-counted `SessionManager` & password security invariant (`sessionManager.test.js`), konfigurasi shift operasional per akun (`shiftSettings.test.js`), concurrency & single-flight `MediaTranscoder` (`mediaTranscoder.test.js`), Multimedia Report DVR Files Video & Image serta limiter concurrency unduhan media upstream (`multimediaReport.test.js`), zero-transcode Live Video/Audio proxy, `SWITCH_BITRATE`/`SWITCH_AUDIO`, single-flight sharing, GOP replay, guardrail 429, guard `ACC ON` `409 Conflict`, multi-channel 16-stream/akun, CA pinning port `34011`, immediate sibling eviction SD↔HD & `/api/live-stream/status` (`liveStreamManager.test.js`), LRU tile cache pruner (`customMapEngine.test.js`), redaksi `Logger` (`logger.test.js`), auto-chunking > 7 hari & guardrail 31 hari (`historyRangeGuardrails.test.js`), hierarki pemilik akun, deduplikasi, & pengecualian akun teknis `ftpadmin` (`accountHierarchy.test.js`), Trip Report parser/multi-chunk/Parking Time/SQLite cache/CSV (`tripReport.test.js`), GeoFence In/Out Area parser/multi-chunk/areaName filter/CSV (`geofenceReport.test.js`), Tracking History route playback paralel 24 jam (`historyTracking.test.js`), Generic Outbound Webhook HMAC/SSRF/retry (`webhookNotifier.test.js`), QA Wave 1 P0 Security Hardening & HTML `Referrer-Policy` (`securityHardeningP0.test.js`), QA Wave 2 P1 Auth/Session/Architecture/SW (`wave2ReliabilityP1.test.js`), QA Wave 3 P2 Performance/API/SQLite/Catalog (`wave3PerformanceP2.test.js`), serta HTTP `X-Request-Id`, `/healthz` & scoped `/api/health` diagnostics (`httpIntegration.test.js`).

---

## 10. Checklist Wajib Sebelum Deployment Production

> [!NOTE]
> **Status `[DEV ONLY]` Auto-Cleanup Cache Media (`DEPLOY-01` — SELESAI di v2.14.0):**  
> File `server/devMediaCacheCleanup.js`, blok `// [DEV ONLY]` di `server/index.js`, serta variabel `MEDIA_CACHE_CLEANUP_*` di `.env.example` & `deploy/.env.production.example` **telah dihapus secara permanen** dan digantikan oleh **Production Async LRU Media Cache Pruner** (`server/mediaCachePruner.js`, non-blocking `fs.promises`, kuota `MEDIA_CACHE_MAX_MB` / `MEDIA_CACHE_MAX_FILES`).  
> Pastikan juga Anda menghapus variabel sisa `MEDIA_CACHE_CLEANUP_*` dari file `.env` lokal/server yang sudah ada!

### Checklist Keamanan & Operasional Production Lainnya
> Untuk dokumentasi deployment staging/dev aktual saat ini di Proxmox VE (**`https://dashboard.msd.snctechnologies.com`**, 8 GB RAM + Nginx + Let's Encrypt HTTPS), lihat **[DEPLOYMENT_PHASE_DEV.md](./DEPLOYMENT_PHASE_DEV.md)** dan runbook harian **[SERVER_OPERATIONS_LINUX.md](./SERVER_OPERATIONS_LINUX.md)**. Untuk panduan cutover ke production penuh, lihat **[DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md)** dan template siap pakai di folder [`deploy/`](./deploy/).

- [ ] **HTTPS / Reverse Proxy & PWA:** Pasang Nginx / Caddy / Cloudflare Tunnel Named Route dengan sertifikat TLS valid di depan Node.js (`127.0.0.1:4000`). HTTPS sekaligus menjadi syarat agar fitur **Install App (PWA)** & Service Worker aktif di semua perangkat.
- [ ] **Header `X-Forwarded-Proto` untuk Cookie `Secure`:** `buildSessionCookie()` sudah otomatis menyertakan flag `Secure` jika `req.socket.encrypted` atau header `x-forwarded-proto: https` terdeteksi — pastikan reverse proxy (Nginx/Caddy) mengirim `proxy_set_header X-Forwarded-Proto $scheme;`.
- [ ] **Reverse Proxy Timeout, SSE & Sounds:** Pada Nginx, matikan buffering untuk `/api/stream` (`proxy_buffering off; proxy_read_timeout 3600s;`), set `client_max_body_size 32M;` (cukup untuk chunk 8 MB GeoTIFF), dan pastikan `/sounds/manifest.json` serta `/sw.js` tidak di-cache oleh proxy.
- [ ] **Process Manager:** Jalankan aplikasi menggunakan `PM2` atau `systemd` dengan auto-restart (`single instance` selama masih memakai SQLite lokal + in-memory `SessionManager`).
- [ ] **SSL Verification Upstream:** Set `MS06_STRICT_SSL=true` apabila server MS06 menggunakan sertifikat SSL valid.
- [ ] **Backup Rutin:** Jadwalkan backup harian untuk `data/workflow.db` (gunakan `sqlite3 .backup` agar konsisten di mode WAL), folder `data/custom-maps/`, serta `web/public/sounds/` bila memakai file audio custom.
- [ ] **Install FFmpeg di Server Production:** Pastikan binary `ffmpeg` tersedia di `PATH` server agar playback video `.avmsg` berjalan mulus.

---

## 11. Rekomendasi Spesifikasi Server untuk Deployment

Perhitungan di bawah memperhitungkan:
- Polling MS06 konkuren per akun aktif + SSE push realtime.
- Rendering on-demand tile PNG dari **Optimized GeoTIFF (~200 MB/layer, multi-layer)**.
- Transcoding video `.avmsg → .mp4` on-demand via FFmpeg.
- Pertumbuhan storage untuk foto/video bukti alarm & file GeoTIFF multi-user.

### 11.1 Sizing Server (3 Tier)

| Parameter | Tier 1: Small / Pilot<br>*(1–5 akun, ≤ 50 unit, ≤ 10 layer GeoTIFF)* | Tier 2: Medium Production *(Direkomendasikan)*<br>*(5–20 akun, 50–250 unit, 10–40 layer GeoTIFF)* | Tier 3: Large / Multi-Site Enterprise<br>*(20+ akun, 250–1000+ unit, > 40 layer GeoTIFF)* |
|---|---|---|---|
| **OS** | Ubuntu 22.04 / 24.04 LTS x64 | Ubuntu 24.04 LTS x64 | Ubuntu 24.04 LTS x64 |
| **vCPU** | 4 vCPU | **8 vCPU** | 16 vCPU |
| **RAM** | 8 GB | **16 GB** | 32 GB |
| **Storage (NVMe SSD)** | 150 GB NVMe | **500 GB – 1 TB NVMe** | 2 TB NVMe + Object Storage (S3/MinIO) |
| **Bandwidth / Network** | 100 Mbps simetris | **250–500 Mbps simetris** | 1 Gbps simetris |
| **Runtime** | Node.js 22/24/26 LTS + FFmpeg + PM2 | Node.js LTS + FFmpeg + Nginx + PM2 | Node.js + PostgreSQL + Redis + MinIO + Nginx |

### 11.2 Estimasi Kebutuhan Disk (Penting untuk Planning Storage)
1. **Custom GeoTIFF (`data/custom-maps/`):** ~200 MB/layer. Misal 10 user × 3 layer = **~6 GB**.
2. **Tile Cache (`cache/map-tiles/v2/`):** Hanya tile yang pernah dilihat user yang di-cache (~50–150 KB/tile). Rata-rata **500 MB – 2 GB per layer** tergantung seberapa sering di-zoom sampai level 20–22.
3. **Media Cache Foto & Video Alarm (`cache/media/`):** ±150 KB/foto dan ±2–5 MB/video 15 detik. Dengan 200 alarm/hari ≈ **0.5–1 GB/hari (~15–30 GB/bulan)** jika disimpan penuh tanpa penghapusan.
4. **Database SQLite (`data/workflow.db`):** Sangat ringkas (< 100 MB untuk ratusan ribu record workflow).

> **Tip Performa GeoTIFF:** Selalu pastikan file peta dari tim GIS/Drone diekspor sebagai **Cloud Optimized GeoTIFF (COG)** dengan kompresi JPEG (`YCbCr`) + internal tiling `256×256` + overview pyramids (`gdal_translate -of COG -co COMPRESS=JPEG -co OVERVIEWS=IGNORE_EXISTING`). Engine kita sudah dioptimalkan penuh untuk format tersebut (~35–45 ms per tile).

---

## 12. Catatan Pengembangan Lanjutan (Roadmap)

Beberapa peningkatan strategis yang direkomendasikan untuk fase pengembangan berikutnya:
1. **Migrasi Database & Session untuk Multi-Instance / High Availability:**
   - Saat ini `SessionManager` disimpan in-memory dan database menggunakan SQLite lokal (ideal untuk *single-server deployment*). Jika nanti butuh *load balancer* multi-node, pindahkan session ke **Redis** dan tabel `alarm_workflow` + `custom_maps` ke **PostgreSQL**, serta simpan file GeoTIFF/media di **S3 / MinIO**.
2. **Notifikasi Eksternal Fatigue Escalation:**
   - Hubungkan trigger `computeFatigueEscalations()` di `server/index.js` ke webhook **WhatsApp / Telegram / Email** agar pengawas lapangan langsung menerima peringatan saat unit mengalami fatigue berulang (`#657`/`#673` ≥ 2× dalam 30 menit).
3. **Pengembangan Lanjutan Live Video Streaming MDVR (Intercom 2-Arah & Playback Rekaman MDVR):**
   - Live Video & Audio Streaming zero-transcode WebCodecs (`wss://<host>:34011`) + auto-fallback MJPEG + guard `ACC ON` + menu **Streaming** multi-device hingga **16 grid (`4×4`)** & multi-channel per unit sudah aktif sejak **v2.11**. Tahap lanjutan opsional: *Two-Way Voice Intercom* (`intercomPort: 34005`) dan *Remote SD-Card Video Playback* bila diperlukan dispatcher.
4. **Audit Trail & Role-Based Access Control (RBAC):**
   - Menambahkan tabel `audit_logs` untuk mencatat histori aksi dispatcher (siapa mengubah status, memvalidasi, atau menghapus custom map) serta pemisahan hak akses *Admin Site* (boleh upload/hapus GeoTIFF) vs *Dispatcher* (hanya melihat & toggle layer).
5. **CI/CD Pipeline (GitHub Actions):**
   - Otomatiskan eksekusi `npm test` + `npm run build:web` pada GitHub Actions saat setiap pull request/push (seluruh **Fase 1–3** — Stability, Debuggability, dan Maintainability termasuk modularisasi BFF & frontend `live/` + `reports/` — telah selesai 100%).
6. **PWA Phase 2 (Web Push Notification Background) & Native Wrapper Opsional:**
   - Menambahkan VAPID Web Push API pada Service Worker (`sw.js`) agar notifikasi alarm kritis tetap masuk saat tab/browser tertutup, serta opsi pembungkusan native (Tauri untuk Desktop / Capacitor untuk Android-iOS) bila suatu saat diperlukan distribusi via Store.
7. **Digital Twin (2.5D / 3D) untuk Live GPS Tracking *(On Hold — Rencana Pengembangan Lanjutan)*:**
   - Menambahkan mode tampilan opsional (**Toggle `2D Map` ↔ `3D Digital Twin`**) agar peta 2D Leaflet tetap ringan untuk operasional harian sekaligus menyediakan visualisasi 3D untuk layar *Command Center*:
     - **Tahap 1 (2.5D Tactical Twin — MapLibre GL JS):** Peta WebGL dengan tilt/rotasi 3D, orientasi kendaraan sesuai `headingDeg`, animasi interpolasi gerak halus (mengatasi interval polling 15 detik), *road-snapping* ke jaringan jalan hauling (*GeoJSON* untuk mengatasi *GPS multipath* di pit dalam), zona geofence/kecepatan, serta tetap memanfaatkan multi-layer GeoTIFF COG yang sudah ada.
     - **Tahap 2 (3D Mine Terrain & 3D Fleet Twin — CesiumJS / Three.js):** Integrasi data elevasi tambang (**DEM/DSM** atau **3D Tiles / 3D Mesh** hasil pemetaan drone), model 3D unit armada (`.glb`) dengan indikator visual alarm realtime (DMS/ADAS/BSD/Overspeed/Fatigue Risk), dan fitur **3D Incident Replay**.
     - **Tahap 3 (Full Operational Digital Twin):** Stream telemetri berfrekuensi tinggi (1–3 detik via TCP/WebSocket) serta integrasi CAN-Bus/OBD bila perangkat mendukung.
8. **Monitoring Kuota Data SIM / GSM per MDVR *(Eksplorasi Lanjutan)*:**
   - Opsi utama: integrasi REST API platform **SIM M2M / IoT Corporate** (berdasarkan pemetaan `IMEI ↔ ICCID/MSISDN`) untuk menampilkan sisa kuota aktual, tanggal reset billing, dan peringatan kuota menipis (`< 15%`). Alternatif sekunder: memanfaatkan statistik *Data Flow/Traffic* MS06 (bila tersedia di server upstream) atau pencatatan paket/estimasi lokal di SQLite.
