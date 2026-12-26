# MineSafeDrive — Kamus Data, Sumber Data & Rumus Perhitungan

> **Versi Dokumen:** 2.13.1  
> **Tanggal Pembaruan:** 2026-12-15  
> **Tujuan:** Menjadi referensi tunggal (*Single Source of Truth*) bagi tim Operasional, HSE, Manajemen, dan Engineer mengenai **asal setiap angka/status yang tampil di platform MineSafeDrive**, field mentah sumbernya, serta **rumus perhitungan** yang dijalankan di backend maupun frontend.

---

## Daftar Isi
1. [Peta Sumber Data (*Data Lineage*) & Konvensi Waktu](#1-peta-sumber-data-data-lineage--konvensi-waktu)
2. [Aturan Global & Pemetaan Standar Domain](#2-aturan-global--pemetaan-standar-domain)
3. [Menu 1 — Live Operations](#3-menu-1--live-operations)
4. [Menu 2 — Streaming (Multi-Device Live Video Wall)](#4-menu-2--streaming-multi-device-live-video-wall)
5. [Menu 3 — Report & Analytics](#5-menu-3--report--analytics)
   - [5.1 Safety & Alarm Report](#51-safety--alarm-report)
   - [5.2 Trip Report](#52-trip-report)
   - [5.3 GeoFence Report](#53-geofence-report)
   - [5.4 Tracking History (Route Playback Maks. 24 Jam)](#54-tracking-history-route-playback-maks-24-jam)
6. [Menu 4 — Fleet Devices](#6-menu-4--fleet-devices)
7. [Fitur Pendukung — Outbound Webhook & Diagnostik Sistem](#7-fitur-pendukung--outbound-webhook--diagnostik-sistem)

---

## 1. Peta Sumber Data (*Data Lineage*) & Konvensi Waktu

Seluruh tampilan pada **MineSafeDrive** berasal dari 4 sumber utama yang digabungkan oleh server BFF (`server/`):

| Kode Sumber | Asal Data | Endpoint / Tabel Utama | Frekuensi Sinkronisasi | Zona Waktu Mentah |
|---|---|---|---|---|
| **S1 — MS06 OpenAPI** | Server produksi Meitrack MS06 | `/openapi/api/Tracker`, `/LastLocation`, `/HistoryAlarm`, `/Download` | Polling tiap `15 detik` (daftar tracker tiap `5 menit`) | **UTC** (dikonversi ke ISO-8601 UTC lalu ditampilkan lokal WITA) |
| **S2 — MS06 Web API** | Server produksi Meitrack MS06 (JWT + `x-account`) | `/Location/GetAllLastLocations`, `/Location/GetHistories`, `/User/GetSimpleUser`, `/Report/Alarm/Total`, `/Report/Base/Trip`, `/Report/Geofence/InOutArea`, `/Alarm/AddAndUpdateAlarmHandlerModle` | Realtime `15 detik` (lokasi), `60 detik` (validasi), `5 menit` (hierarki akun), & *on-demand* (reports/playback) | **UTC+8 (WITA)** |
| **S3 — MS06 DVR WS** | DVR Media Server (`wss://<host>:34011`) | `/2/<imei>/<ch>/0/1/0/1/0/2/0` | *On-demand* saat operator membuka live stream | Realtime stream |
| **S4 — SQLite Lokal** | Database BFF (`data/workflow.db`, WAL mode) | `alarm_workflow`, `custom_maps`, `trip_daily_cache`, `account_webhooks`, `webhook_delivery_logs`, `account_shift_settings` | Persisten lokal (disinkronkan 2 arah dengan S2 untuk validasi) | ISO-8601 UTC |

### Konvensi Zona Waktu & Shift Operasional
- **Sumber Konfigurasi:** Setiap akun login dapat mengatur zona waktu & jam pergantian 2-shift secara independen melalui menu akun **`[👤 userId ▾]` → Konfigurasi Shift** (`GET/PUT/DELETE /api/settings/shift`, tersimpan di tabel SQLite `account_shift_settings`). Bila belum dikustomisasi, sistem otomatis menggunakan default `.env` server.
- **Zona Waktu Operasional:** Default **WITA (`UTC+8`)** (`TIMEZONE_OFFSET_HOURS=8`), dapat diubah per akun ke `WIB (UTC+7)`, `WITA (UTC+8)`, atau `WIT (UTC+9)`.
- **Shift Siang:** Default `06:00` – `17:59` (`SHIFT_DAY_START_HOUR=6` s.d. `< SHIFT_NIGHT_START_HOUR=18`, mendukung wrap-around bila `dayStart > nightStart`).
- **Shift Malam:** Default `18:00` – `05:59` (jam di luar rentang Shift Siang).
- **Jendela Dini Hari DMS:** `00:00` – `05:59` waktu lokal operasional akun (`localHour >= 0 && localHour <= 5`).

---

## 2. Aturan Global & Pemetaan Standar Domain

Semua nilai di bawah berlaku seragam di seluruh halaman (**Live Operations**, **Reports & Analytics**, **Tracking History**, **Fleet Devices**, **Webhook**, dan **Export CSV**).

### 2.1 Kategori Alarm Safety (Filter Ketat 4 Kategori)
- **Modul acuan:** `getAlarmCategory(code)` & `isAllowedAlarmCategory()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js).
- **Aturan:** Hanya 4 kategori keselamatan yang diizinkan masuk ke platform. Event perangkat non-safety (Heartbeat, Reboot, Ignition On/Off, Video Loss, Low Battery, SOS, dll.) disaring keluar secara otomatis.

| Kategori | Kode Event (`eventCode`) | Catatan Urutan Evaluasi |
|---|---|---|
| **BSD** *(Blind Spot Detection)* | `669`, `670`, `671`, `672` | **Wajib dievaluasi sebelum rentang DMS (`655–673`)** agar tidak salah masuk DMS |
| **DMS** *(Driver Monitoring System)* | `647`, `655–663`, `673` | Mencakup Fatigue L1 (`657`), Fatigue L2 (`673`), Yawning (`658`), Distraksi (`659`), IR Block (`662`), Camera Covered (`661`), Seatbelt (`663`), Phone (`655`), Smoking (`656`), dll. |
| **ADAS** *(Advanced Driver Assistance)* | `648`, `650`, `651`, `652`, `653` | FCW (`648`), PCW (`650`), LDW Left/Right (`651`/`652`), HMW (`653`) |
| **OVERSPEED** | `19` | `SPEEDING` (Batas Kecepatan Terlampaui) |

### 2.2 Pemetaan Severity Alarm (21 Event Aktif)
- **Modul acuan:** `getAlarmSeverity(code)` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js).

| Severity | Kode Event |
|---|---|
| **`critical`** (4) | `657` (Fatigue L1), `673` (Fatigue L2), `661` (Camera Covered), `662` (IR Block) |
| **`high`** (6) | `19` (Speeding), `655` (Phone Call), `663` (Seatbelt), `670` (BSD Behind), `671` (BSD Left), `672` (BSD Right) |
| **`medium`** (8) | `648` (FCW / Forward Collision), `650` (PCW / Pedestrian Collision), `651` (LDW Left), `652` (LDW Right), `653` (HMW / Too Close Vehicle Ahead), `658` (Yawning), `659` (Distracted Driving), `660` (Driver Off Position) |
| **`low`** (3 + fallback) | `647` (Face ID), `656` (Smoking), `669` (BSD Front), serta kode fallback lain dalam kategori aktif |

### 2.3 Status Online, Status ACC, Jaringan & Kekuatan Sinyal
- **Modul acuan:** `normalizeDevice()`, `parseAccStatus()`, `parseObdStream()`, `normalizeNetworkType()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js) & [web/src/components/SignalBars.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/SignalBars.tsx).

| Data di UI | Sumber Field Mentah | Rumus / Aturan Pemetaan |
|---|---|---|
| **Status Online / Offline** | Prioritas **S2** `lastLoc.online` (boolean); fallback **S1** `r_datetime` / `l_datetime` | Jika `lastLoc.online` ada → dipakai langsung. Jika tidak ada → `Online` bila `(now − lastSeenAt) <= ONLINE_THRESHOLD_MS` (`300.000 ms` / 5 menit). |
| **Status ACC (`ACC ON` / `ACC OFF`)** | **S2** `lastLoc.trackerState` (string hex 16-bit, mis. `"0000"`, `"0200"`) | Operasi bitwise Bit 9 (`0x0200`): `(parseInt(trackerState, 16) & 0x0200) !== 0` → `true` = **`ACC ON`**, `false` = **`ACC OFF`**, kosong/invalid = `-`. |
| **Jaringan / Signal** | Prioritas **S2** `lastLoc.currentNetwork`; fallback **S1** `obd_stream` (base64 tag `0XA04B`) | Kode resmi MS06: `0` = `No network`, `1` = `Mobile network` (jika ada detail mis. `1,FDD LTE` → `Mobile network(FDD LTE)`), `2` = `WIFI`, `3` = `Ethernet`. |
| **Indikator 4-Bar Signal (`SignalBars`)** | **S2** `lastLoc.gsmsignal` / **S1** `gsm_signal` (CSQ `0..31`) | `null` atau `<= 0` → **0 bar** (abu); `< 8` → **1 bar** (merah); `< 15` → **2 bar** (kuning); `< 22` → **3 bar** (hijau); `>= 22` → **4 bar** (hijau). |
| **Kamera Terhubung (`CH1..CHn`)** | **S1** `obd_stream` (base64 tag `0XA049`, mis. `111000`) | Setiap karakter `'1'` pada posisi indeks `i` berarti channel `i + 1` terhubung (contoh `111000` → `[1, 2, 3]`). |
| **Akun Pemilik (`ownerAccounts`, `primaryOwner`)** | **S2** `GET /User/GetSimpleUser?sAccouont=<sssid>` | Traversal pohon akun secara rekursif; sub-akun teknis di `MS06_IGNORED_OWNER_ACCOUNTS` (default `ftpadmin`) diabaikan dari filter/badge/CSV, **dan unit yang ada di `ftpadmin` tetapi tidak terdaftar di sub-akun operasional lain** (mekanisme hapus unit MS06) disembunyikan sepenuhnya (`excludedImeis`) dari seluruh platform. Unit langsung di bawah akun login (di luar `ftpadmin`) tanpa sub-akun anak dikelompokkan ke `<root> (Langsung)`. |
| **Nama Driver (`driverName`, `driverCode`)** | **Web API MS06 (Bertingkat):** Primer `GET /Alarm/GetAlarmListByImeis` (Notification Center) → Fallback 1 `GET /Statistics/GetAlarms` (`PLocation[]`) → Fallback 2 `POST /Location/GetAllLastLocations` (`lastLoc.driverName`) & `POST /Location/GetHistories` (`PTrackingPoints.driverName`) | Pencocokan per-alarm 3-tingkat (`ms06Id` exact → `imei + eventCode + occurredMs ±60s` → `trackerName + eventCode + occurredMs ±60s`) agar akurat saat 1 unit berganti pengemudi antar shift; fallback ke driver aktif unit bila catatan per-alarm kosong. Placeholder seperti `-`/`null` dinormalisasi ke `null`. |

---

## 3. Menu 1 — Live Operations

**Periode Live Feed:** *Rolling 24 Jam* (`now − 24 jam` s.d. `now`, **tidak** di-reset pada pukul `00:00` agar Shift Malam & deteksi Fatigue lintas tengah malam tetap utuh).

### 3.1 Strip 6 Kartu KPI (`LiveKpiStrip.tsx`)
Semua KPI dihitung dari data ter-filter akun pemilik aktif (bila filter Akun Pemilik dipilih) pada jendela *Rolling 24 Jam*.

| Kartu KPI | Sumber Data | Rumus / Definisi |
|---|---|---|
| **Armada Online** | `GET /api/fleet` (`devices[]`) | Angka utama: `count(d.online === true)` / `devices.length`.<br>Sub-label **bergerak**: `count(d.online && d.speedKmh > 0)`.<br>Sub-label **parkir**: `count(d.online && d.speedKmh === 0)`. |
| **Alarm Open (24j)** | `GET /api/alarms` (`limit=5000`, rolling 24j) | Angka utama: `count(a.status === 'open')`.<br>Sub-label: `Total alarms.length alarm (24j)`. |
| **Critical Alarm** | `alarms[]` (rolling 24j) | Angka utama: `count(a.severity === 'critical')`.<br>Sub-label: `criticalOpen = count(severity === 'critical' && status === 'open')`, `ditangani = criticalCount − criticalOpen`. |
| **Overspeed** | `alarms[]` (rolling 24j) | Angka utama: `count(a.category === 'OVERSPEED')` (`eventCode === 19`).<br>Sub-label: `overspeedOpen` + puncak kecepatan `max(a.speedKmh)` di antara alarm overspeed. |
| **True / False & Akurasi AI** | `alarms[]` digabung **S4** `alarm_workflow` + read-back **S2** `/Report/Alarm/Total` | `trueCount = count(validation === 'true_alarm')`, `falseCount = count(validation === 'false_alarm')`.<br>**Akurasi AI (%)** = `trueCount + falseCount > 0 ? round((trueCount / (trueCount + falseCount)) × 100, 1) : null` (`-`). |
| **Belum Divalidasi** | `alarms[]` | `count(!a.validation)` (belum ditandai True Alarm maupun False Alarm). |

### 3.2 Banner *High-Risk Fatigue Escalation* (`FatigueEscalationBanner.tsx`)
- **Modul acuan:** `computeFatigueEscalations()` di [server/reportsEngine.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/reportsEngine.js#L302-L377).
- **Sumber:** Alarm 24 jam aktif (`recentAlarms`) + daftar perangkat (`devices`).
- **Rumus Ketat:**
  1. Hanya menghitung alarm dengan kode **`657` (`FATIGUE_LEVEL1`)** atau **`673` (`FATIGUE_LEVEL2`)**.
  2. **Mengecualikan** alarm yang sudah divalidasi sebagai **`false_alarm`**.
  3. Hanya menghitung kejadian dalam jendela **`now − 30 menit`** (`FATIGUE_ESCALATION_WINDOW_MIN=30`).
  4. Dikelompokkan per `imei`: eskalasi **aktif (`critical`)** jika `countInWindow >= 2` (`FATIGUE_ESCALATION_THRESHOLD=2`).

### 3.3 Validasi Alarm 2 Arah & Status Workflow (`AlarmDetailDrawer.tsx`)
- **Identitas Unik (`alarmKey`):** `<imei>:<ms06Id || occurredAt>:<eventCode>`.
- **Status Lokal (`status`):** `open` (default) → `acknowledged` (ACK) → `resolved`. Disimpan di **S4** `alarm_workflow`.
- **Validasi 2 Arah (`validation`):**
  - Klik **True Alarm (`T`)** → `POST /Alarm/AddAndUpdateAlarmHandlerModle` (`is_misinformation: false`) + simpan `validation = 'true_alarm'` di SQLite.
  - Klik **False Alarm (`F`)** → `POST /Alarm/AddAndUpdateAlarmHandlerModle` (`is_misinformation: true`) + simpan `validation = 'false_alarm'` di SQLite.
  - Read-back sinkronisasi dari MS06 berjalan tiap `60 detik` via `GET /Report/Alarm/Total` (parsing string `Confirmed (True/False)(remark)` oleh `parseMs06HandleState()`).

---

## 4. Menu 2 — Streaming (Multi-Device Live Video Wall)

**Sumber Data:** **S3** (`wss://<host>:34011/2/<imei>/<ch>/0/1/0/1/0/2/0`) melalui BFF `WS /api/live-stream/ws` & fallback `GET /api/live-stream/mjpeg`, serta status kuota dari `GET /api/live-stream/status`.

| Nilai / Indikator di UI | Sumber Data | Rumus / Aturan |
|---|---|---|
| **Kelayakan Live (`Bisa Live` vs Terkunci)** | `device.online` & `device.accOn` | **Wajib `online === true && accOn === true`**. Jika offline atau `ACC OFF`, server menolak `HTTP 409 Conflict` (`OFFLINE` / `ACC_OFF`), dan stream aktif otomatis berhenti bila `ACC` berubah `OFF`. |
| **Kualitas (`SD` vs `HD`)** | Perintah WS in-band | Default `SD` (`bitrate: 1` / sub-stream); toggle `HD` mengirim `{"type":"SWITCH_BITRATE","data":{"bitrate":0}}`. |
| **Suara (`ON` / `Mute`)** | Perintah WS in-band | Default mute; unmute mengirim `{"type":"SWITCH_AUDIO","data":{"audio":1}}`. Pada mode multi-grid berlaku **Exclusive Audio** (maks. 1 tile bersuara agar browser tidak kelebihan `AudioContext`). |
| **FPS & Bitrate Tile (`kbps`)** | Dihitung realtime di `useLiveStreamPlayer.ts` | `FPS` = jumlah frame video terdekode dalam 1 detik terakhir.<br>`kbps` = `(bytesReceivedInWindow × 8) / (elapsedSec × 1000)`. |
| **Total Bandwidth (`∑ kbps`)** | Agregasi seluruh tile aktif di `StreamingView.tsx` | `Σ bitrateKbps` seluruh slot yang berstatus `live`. |
| **Kuota Server (`Akun` & `Global`)** | `GET /api/live-stream/status` (`LiveStreamManager`) | `accountActiveStreams / maxStreamsPerAccount` (default `16`), `globalActiveStreams / maxConcurrentStreams` (default `32`), serta `activeCompatTranscoders / maxCompatTranscoders` (default `2` untuk fallback MJPEG). |

---

## 5. Menu 3 — Report & Analytics

Seluruh sub-tab **Safety**, **Trip**, dan **GeoFence** mendukung rentang hingga **`31 hari`** (`REPORT_MAX_RANGE_DAYS=31`), sedangkan **Tracking History** dibatasi ketat maksimal **`24 jam`** (`HISTORY_TRACK_MAX_RANGE_HOURS=24`).

---

### 5.1 Safety & Alarm Report

**Sumber Data:** `GET /api/reports/summary` & `GET /api/alarms` (dari **S1** `/openapi/api/HistoryAlarm` auto-chunk ≤ 6 hari + merge **S4** `alarm_workflow` + sinkronisasi **S2** `/Report/Alarm/Total`).  
**Modul acuan:** `buildReportSummary()` di [server/reportsEngine.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/reportsEngine.js#L387-L855).

#### A. 4 KPI Operasional & 4 KPI Validasi
| Kartu KPI | Rumus / Aturan |
|---|---|
| **Total Alarm** | `alarms.length` setelah seluruh filter aktif (`from`, `to`, `owner`, `imei`, `category`, `severity`, `eventCode`, `validation`, `status`). |
| **Critical Alarm** | `count(a.severity === 'critical')`. |
| **Handled Rate (%)** | `totalAlarms > 0 ? round(((acknowledgedAlarms + resolvedAlarms) / totalAlarms) × 100, 1) : null` (ditampilkan `-` saat 0 alarm). |
| **Max Speed (km/h)** | `max(a.speedKmh)` pada seluruh alarm terfilter. |
| **True Alarm / False Alarm / Belum Divalidasi** | Dihitung dari kumpulan alarm **sebelum filter `validation` diterapkan** (di `server/routes/reportRoutes.js`), agar saat user klik kartu validasi angkanya tidak berubah menipu jadi `100%` / `0%`. |
| **Akurasi AI (%)** | `validatedTotal = baseTrue + baseFalse`; jika `validatedTotal > 0` → `round((baseTrue / validatedTotal) × 100, 1)`, selain itu `null` (`-`). |

#### B. Analitik Jam Rawan DMS & Perbandingan Shift (Siang vs Malam)
- **Definisi DMS di Analitik:** `a.category === 'DMS'` (seluruh kode DMS, konsisten memakai istilah **DMS**).
- **Jam Lokal (`0..23`):** `getLocalHour(a.occurredAt, tzOffset)` menggunakan `timezoneOffsetHours` milik akun aktif (`account_shift_settings`, default `8` / WITA).
- **Klasifikasi Shift (`getShiftForHour`):** Menggunakan `shiftDayStartHour` & `shiftNightStartHour` milik akun aktif (default `06:00` & `18:00`, mendukung wrap-around bila `dayStart > nightStart`).
- **Shift Siang vs Malam:**
  - `day.percentage = totalAlarms > 0 ? round((day.total / totalAlarms) × 100, 1) : 0`
  - `night.percentage = totalAlarms > 0 ? round((night.total / totalAlarms) × 100, 1) : 0`
- **Jendela Dini Hari (`00:00–05:59`):**
  - `drowsyWindow.fatigueSharePct = totalDmsAll > 0 ? round((drowsyWindowDms / totalDmsAll) × 100, 1) : 0`
- **Intensitas Heatmap 24 Jam (`hourlyProfile[].intensity`):**
  - `intensity = maxHourlyTotal > 0 ? round(h.total / maxHourlyTotal, 2) : 0` (rentang `0.00..1.00`; warna sel: `>= 0.75` merah, `>= 0.50` oranye, `>= 0.25` kuning, `> 0` biru muda, `0` netral).
- **Jam Puncak:** `peakHour` = jam dengan `h.total` terbesar; `peakFatigueHour` = jam dengan `h.fatigueCount` (jumlah DMS) terbesar.

#### C. Tren Severity, Distribusi Event, Tren Harian & Analitik Kecepatan
| Komponen / Metrik | Rumus / Aturan |
|---|---|
| **Granularitas Tren Severity** | Jika rentang `to − from <= 48 jam` → bucket per **jam** (`hour`); jika `> 48 jam` → bucket per **hari** (`day`). |
| **Persentase Jenis Alarm (`byEvent[].percentage`)** | `totalAlarms > 0 ? round((event.count / totalAlarms) × 100, 1) : 0`. |
| **Tren Harian (`dailyTrend[]`)** | Semua tanggal lokal dalam `[from..to]` di-*pre-seed* bernilai `0` agar grafik garis kontinu tanpa celah. `dailyAvg = round(Σ d.total / jumlahHari, 1)`, `dailyPeak = hari dengan d.total tertinggi`. |
| **Average Speed Armada & Per Unit (`speedAnalytics`)** | Prioritaskan kecepatan saat kendaraan bergerak (`speedKmh > 0`): `movingSpeedSum / movingSpeedCount` (1 desimal). Jika semua alarm terjadi saat `0 km/h`, fallback ke rata-rata seluruh sampel kecepatan (`speedSum / speedCount`). |
| **Overspeed Peak (`maxOverspeedKmh` / `overspeedPeakKmh`)** | `max(a.speedKmh)` khusus pada alarm berkategori `OVERSPEED` (`eventCode === 19`). |

#### D. Safety Scorecard Armada (`SafetyScorecardTable.tsx`)
Setiap unit dikelompokkan berdasarkan `imei` dan diberi badge **Risiko** dengan aturan deterministik:
- **`TINGGI`** *(Merah)*: `criticalAlarms >= 5` **ATAU** `totalAlarms >= 50`
- **`WASPADA`** *(Kuning)*: `criticalAlarms > 0` **ATAU** `totalAlarms >= 10`
- **`AMAN`** *(Hijau)*: selain kondisi di atas (`criticalAlarms === 0 && totalAlarms < 10`)
- **Alarm Terbanyak (`topEvent`):** Jenis event dengan frekuensi tertinggi pada unit tersebut.

---

### 5.2 Trip Report

**Sumber Data:** `GET /api/reports/trips` & `GET /api/reports/trips/export.csv` — menggabungkan **S2** `GET /Report/Base/Trip` (`Trip.Sum` & `Trip.SumDetail`), **S4** `trip_daily_cache` (hari kalender penuh yang sudah selesai ≥ 15 menit), dan status perangkat aktif dari `ProductionBridge.devices`.  
**Modul acuan:** `parseTripReportPayload()`, `mergeTripReportChunks()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js), `fetchTripReportForRange()` di [server/productionBridge.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/productionBridge.js), dan [web/src/components/reports/TripReportCard.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/reports/TripReportCard.tsx).

#### A. 6 Kartu KPI & Kolom Tabel Per Unit
| Metrik | Sumber Field Mentah | Rumus / Aturan |
|---|---|---|
| **Durasi Periode (`periodDurationSec`)** | Parameter query `from` & `to` | `max(0, round((toMs − fromMs) / 1000))`. |
| **Trip Count** | **S2** `trip_num` | Jumlah trip perjalanan. Multi-chunk: `Σ trip_num`. Sub-label: `deviceCount` (unit berkendara) & `parkedOnlyCount` (unit aktif 0-trip). |
| **Total Mileage (km)** | **S2** `trip_mileage_sum` | Akumulasi jarak tempuh (2 desimal). Multi-chunk: `Σ trip_mileage_sum`. |
| **Driving Duration** | **S2** `trip_time` (`HH:MM:SS`) | Dikonversi ke detik (`drivingDurationSec`), dijumlahkan lintas chunk, lalu diformat ulang `HH:MM:SS`. |
| **Parking Time** *(Per Unit)* | Turunan dari `periodDurationSec` & `drivingDurationSec` | `parkingDurationSec = max(0, periodDurationSec − drivingDurationSec)`. Format `HH:MM:SS`. |
| **Parking Time** *(Total Armada / KPI)* | Penjumlahan seluruh baris `byDevice` | `Σ d.parkingDurationSec` untuk seluruh unit di tabel (unit berkendara + unit aktif 0-trip). |
| **Utilisasi (%)** *(Per Unit)* | Turunan | `periodDurationSec > 0 ? min(100, round((drivingDurationSec / periodDurationSec) × 100, 1)) : 0`. |
| **Utilisasi Armada (%)** *(KPI)* | Turunan terhadap seluruh unit aktif (`N = byDevice.length`) | `N × periodDurationSec > 0 ? min(100, round((fleetDrivingSec / (N × periodDurationSec)) × 100, 1)) : 0`. |
| **Average Speed (km/h)** | **S2** `ave_speed` | Rentang tunggal: nilai resmi MS06. Multi-chunk: **duration-weighted average** `Σ(ave_speed_i × drivingDurationSec_i) / Σ drivingDurationSec_i` (fallback *trip-weighted* bila durasi 0). |
| **Max Speed (km/h)** | **S2** `max_speed` | `max(max_speed)` lintas chunk & unit (1 desimal). |

#### B. Aturan Penyertaan Unit 0-Trip (Tahan *Blank Spot* Sinyal)
Karena `/Report/Base/Trip` hanya mengembalikan unit dengan `tripCount >= 1`, BFF melengkapi `byDevice[]` dengan aturan:
1. Semua unit dengan `tripCount >= 1` **selalu masuk** (meskipun saat query statusnya sedang `Offline`/blank spot).
2. Unit dalam cakupan filter dengan `0` trip ikut dimasukkan dengan `Parking Time = 100% Durasi Periode` (`Utilisasi = 0%`) **jika**:
   - `dev.online === true` → diberi badge **`Online · Parkir`**, **ATAU**
   - `dev.lastSeenAt` berada di dalam rentang `[from, to]` → diberi badge **`Parkir · Blank Spot`**.
3. Unit yang `online === false` **dan** `lastSeenAt` di luar rentang `[from, to]` (mati/workshop berhari-hari) **tidak disertakan**.

#### C. Bubble / Scatter Chart Kecepatan Efektif (`TripReportCard.tsx`)
- Hanya memplot unit yang berkendara (`tripCount > 0 || drivingDurationSec > 0`) agar unit parkir 0-trip tidak menumpuk di `(0, 0)`.
- **Sumbu X:** `drivingHours = round(drivingDurationSec / 3600, 2)` (jam).
- **Sumbu Y:** `totalMileageKm` (km).
- **Ukuran Bubble (Z):** `tripCount`.
- **Kecepatan Efektif (`effectiveSpeedKmh`):** `drivingDurationSec > 0 ? round(totalMileageKm / (drivingDurationSec / 3600), 1) : avgSpeedKmh`.
- **3 Zona Keselamatan (garis referensi diagonal `y = speed × x`):**
  - **Safe Driving:** `effectiveSpeedKmh <= 35 km/h` (hijau)
  - **Normal:** `35 < effectiveSpeedKmh < 50 km/h` (biru)
  - **High Speed:** `effectiveSpeedKmh >= 50 km/h` (merah)
- **Deteksi Outlier Ekstrem (mode *Fokus Armada Normal*):** Aktif jika `jumlahUnit >= 4` dan `maxMileage > refPercentile × 2.5` (`P90` untuk ≥10 unit, `P75` untuk 4–9 unit); titik ekstrem dijepit di batas atas sumbu Y agar distribusi armada normal tetap terbaca jelas.

---

### 5.3 GeoFence Report

**Sumber Data:** `GET /api/reports/geofence` & `GET /api/reports/geofence/export.csv` — dari **S2** `GET /Report/Geofence/InOutArea` (`InOutArea.Sum`, `InOutArea.SumDetail`, `InOutArea.Detail`, parameter wajib `account=<userId>` + `X-Imeis` batched 30).  
**Modul acuan:** `parseGeofenceReportPayload()`, `mergeGeofenceReportChunks()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js) & `fetchGeofenceReportForRange()` di [server/productionBridge.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/productionBridge.js).

| Metrik / Tabel | Sumber Field Mentah | Rumus / Aturan |
|---|---|---|
| **Total Masuk / Keluar** | **S2** `InOutArea.Sum.in_out_area_sum` (string → di-cast angka) / `Σ entryExitCount` | Jumlah seluruh kejadian masuk/keluar area GeoFence. |
| **Unit Aktif GeoFence** | `byDeviceArea[]` | Jumlah unit unik (`imei || trackerName`) yang memiliki `entryExitCount > 0`. |
| **Area Terpantau** | `byArea[]` | Jumlah nama area GeoFence unik yang memiliki aktivitas pada periode tersebut. |
| **Total Durasi di Area** | **S2** `stop_time` (`HH:MM:SS`) | Konversi ke detik (`stopDurationSec`), dijumlahkan `Σ stopDurationSec`, lalu diformat `HH:MM:SS`. |
| **Riwayat Masuk / Keluar (`events[]`)** | **S2** `InOutArea.Detail` (`in_time`, `out_time`, `stop_time`, `start_address`, `stop_address`) | Deduplikasi lintas chunk memakai kunci `(monitorObject | areaName | inTime | outTime)`. Filter dropdown `areaName` dijalankan instan dari cache BFF tanpa memanggil ulang MS06. |

---

### 5.4 Tracking History (Route Playback Maks. 24 Jam)

**Sumber Data:** `GET /api/reports/history-track` & `GET /api/reports/history-track/export.csv` — dari **S2** `POST /Location/GetHistories` (`multipart/form-data`, waktu lokal WITA, *adaptive parallel pagination* 4 worker hingga 120 halaman).  
**Modul acuan:** `parseHistoryTrackPayload()`, `simplifyHistoryTrackPoints()`, `haversineDistanceKm()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js) & [web/src/components/reports/TrackingHistoryCard.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/reports/TrackingHistoryCard.tsx).

#### A. Penyaringan & 5 Kartu KPI Rute
Semua KPI, Stop, dan Alarm Safety dihitung dari **100% titik GPS valid asli** (setelah membuang titik `gpsAvailable === false` atau koordinat `(0, 0)` dan deduplikasi by `id`).

| Metrik | Sumber Field Mentah | Rumus / Aturan |
|---|---|---|
| **Jarak Tempuh (`totalDistanceKm`) & Jarak Akumulasi (`cumDistanceKm`)** | Prioritas **S2** `journey` (odometer kumulatif dalam meter); fallback koordinat `(latitude, longitude)` | Jika `firstJourney` & `lastJourney` valid, monoton (`last >= first`), dan selisih `<= 3.000 km`:<br>`(mileageM − firstValidMileageM) / 1000` (2 desimal).<br>Fallback: penjumlahan **Haversine** antar titik berurutan (`R = 6371 km`), sambil mengabaikan lonjakan GPS teleport (`segKm > 2 && segSpeed > 200 km/h`). |
| **Durasi Berhenti (`stoppedDuration`) & Titik Berhenti (`stops[]`)** | **S2** item dengan `isStop === true \|\| isParking === true`, field `parkingDurtion` *(typo resmi MS06)*, `parkingStartTime`, `parkingEndTime` | Per stop: `parseHmsToSeconds(parkingDurtion)` (fallback `stopEndMs − stopStartMs`).<br>Total berhenti: `Σ stop.durationSec` → `HH:MM:SS`. |
| **Durasi Berkendara (`drivingDuration`)** | Turunan rentang titik pertama s.d. terakhir | `totalSpanSec = max(0, lastSpanMs − firstSpanMs)` (memperhitungkan `stopStartMs` di awal & `stopEndMs` di akhir).<br>`drivingDurationSec = max(0, totalSpanSec − stoppedDurationSec)`. |
| **Kecepatan Maks & Rata-Rata Jalan** | **S2** `speed` (km/h) | `maxSpeedKmh = max(p.speedKmh)`.<br>`avgMovingSpeedKmh = Σ(p.speedKmh untuk p.speedKmh > 0) / jumlahTitikBergerak` (1 desimal). |
| **Alarm Safety di Rute (`alarmPins[]`)** | **S2** `eventId`, `extendAlarmInfo`, `meidaInfo` *(typo resmi MS06)* | **Filter ketat 4 kategori safety saja** (`DMS`, `ADAS`, `BSD`, `OVERSPEED`), menyaring keluar event teknis (`29`, `35`, dll.). Snapshot & video dipetakan ke `/api/media/download?imei=...&file=...`. |

#### B. Visualisasi Peta, Telemetri Live & *Smart Simplification*
- **Smart Simplification (`HISTORY_TRACK_MAX_RENDER_POINTS=3000`):** Jika titik valid > 3.000, backend meringkas titik lurus ke maks. 3.000 sambil **wajib menyimpan 100%** titik Awal, Akhir, semua Stop, semua Alarm Safety, perubahan ACC, belokan `>= 18°`, perubahan zona kecepatan, dan lonjakan kecepatan `>= 10 km/h`, lalu me-remap `stops[].pointIndex` & `alarmPins[].pointIndex`.
- **Warna Polyline Zona Kecepatan:** `<= 35 km/h` = Hijau (`#10b981`), `35–50 km/h` = Biru (`#0ea5e9`), `> 50 km/h` = Merah (`#f43f5e`).

---

### 5.5 Multimedia Report (DVR Files — Video & Images, Maks. 1 Hari / 24 Jam per Unit)

**Sumber Data:** `GET /api/reports/multimedia` & `GET /api/reports/multimedia/export.csv` — dari **S2** `POST /Movie/GetMovieList` (`multipart/form-data`, `isFtp=true`, `pageSize=-1`, paralel untuk `streamType=0` Video & `streamType=4` Image), dengan preview/playback/unduh melalui `/api/media/download` (**S1** `/openapi/api/Download?f=<imei>,<file>` + auto-transcode H.265 → H.264 MP4).  
**Modul acuan:** `parseDvrFilesPayload()`, `parseFileSizeToBytes()`, `extractDvrFileName()`, `normalizeDvrEvent()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js), `fetchDvrFiles()` di [server/productionBridge.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/productionBridge.js), & [web/src/components/reports/MultimediaReportCard.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/reports/MultimediaReportCard.tsx).

| Metrik / Field | Sumber Field Mentah | Rumus / Aturan |
|---|---|---|
| **Cakupan & Batas Rentang** | 1 unit (`imei`) + rentang `[from..to]` | Menampilkan **seluruh file DVR** (Video `.mp4` + Images `.jpg`: Safety Alarm, Face Recognition, Face Check, & Normal Recording; tidak masuk ke Alarm Feed / KPI Safety). Batas ketat **maks. 1 hari (24 jam) per unit**. |
| **Nama File Aman (`fileName`)** | **S2** `file_path` | Memotong seluruh path Windows server (`D:\MS06\Upload\...`) menjadi basename file saja sebelum dikirim ke frontend & diteruskan ke `/api/media/download`. |
| **Ukuran File (`fileSizeBytes` & `totalSizeLabel`)** | **S2** `file_size` (`"4.180MB"`, `"0.055MB"`) / fallback `file_len` | Mem-parse string ukuran (`B`/`KB`/`MB`/`GB` basis 1024) karena MS06 sering mengirim `file_len: 0`, lalu dijumlahkan per Video, Image, Channel, dan Total. |
| **Normalisasi Event (`eventLabel` & `category`)** | **S2** `alarm_id`, `alarm_type`, `file_path` | Mengekstrak kode numerik dari `alarm_id`, `E<kode>` (mis. `"E647"` → `Face Recognition`), atau pola nama file; mengelompokkan ke `DMS`, `ADAS`, `BSD`, `OVERSPEED`, `FACE`, `NORMAL`, atau `OTHER`. |
- **Arah Kompas 8 Mata Angin (`headingToCompass`):** `dirs = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL']`, indeks `round(((deg % 360) + 360) % 360 / 45) % 8`.
- **Grafik Profil Kecepatan:** Di-downsample merata hingga maks. `280` sampel agar ringan di Recharts; klik titik langsung melompat ke `pointIndex` asli di peta.

---

## 6. Menu 4 — Fleet Devices

**Sumber Data:** `GET /api/fleet` (gabungan **S1** `Tracker` + `LastLocation`, **S2** `GetAllLastLocations` + `GetSimpleUser`, dan hitungan alarm 24 jam dari `ProductionBridge.recentAlarms`).  
**Modul acuan:** `normalizeDevice()` di [server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js) & [web/src/components/FleetView.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/FleetView.tsx).

| Filter / Nilai di UI | Sumber Field Mentah | Rumus / Aturan |
|---|---|---|
| **Filter `Online` / `Offline`** | `device.online` | `d.online === true` / `d.online === false`. |
| **Filter `Driving`** | `device.online`, `device.speedKmh` | `d.online && d.speedKmh > 0`. |
| **Filter `Parking`** | `device.online`, `device.speedKmh` | `d.online && d.speedKmh === 0`. |
| **Status Masa Berlaku (`Expiring Soon` / `Expired`)** | **S1** `tracker_expired_time` / **S2** `tracker.expTime` | `daysLeft = ceil((expiredMs − now) / 86.400.000)`.<br>`<= 0` → **`Expired`**; `1..30` → **`Expiring Soon`**; `> 30` → **`OK`**. |
| **Odometer (`km`)** | **S2** `lastLoc.journey` / **S1** `journey` (meter) | `mileageM / 1000` (ditampilkan dalam km). |
| **Total Runtime (Engine Hourmeter)** | **S2** `lastLoc.runtime` / **S1** `run_time` (detik) | Diformat menjadi hari/jam/menit (`formatDuration(runTimeSec)`). |
| **Alarm 24j / Open 24j per Unit** | `ProductionBridge.recentAlarms` | `alarms24h = count(a.imei === d.imei)`, `openAlarms24h = count(a.imei === d.imei && a.status === 'open')` pada jendela Rolling 24 Jam. |

---

## 7. Fitur Pendukung — Outbound Webhook & Diagnostik Sistem

### 7.1 Generic Outbound Webhook (`server/webhookNotifier.js`)
| Aturan / Metrik | Rumus / Mekanisme |
|---|---|
| **Evaluasi Pemicu (`evaluateTriggerReasons`)** | Terkirim bila salah satu aktif & cocok: (1) `notifyCritical && alarm.severity === 'critical'`, (2) `notifyOverspeed && alarm.category === 'OVERSPEED'`, (3) `notifyFatigueEscalation && escalationInfo?.active === true`. |
| **Deduplikasi & Cooldown** | 1 `alarmKey` hanya dikirim 1× per akun (`webhook_logs`). Cooldown (default `300s`) menahan pengiriman ulang untuk kombinasi `(userId, imei, eventCode)` yang sama hingga cooldown berakhir. |
| **Tanda Tangan Payload (`X-MineSafeDrive-Signature`)** | `sha256=` + `HMAC-SHA256(secret, "${timestampSec}.${rawJsonBody}")`. |
| **Inline Snapshot Base64** | Menunggu file snapshot siap di `cache/media/<imei>/<file>` hingga `WEBHOOK_SNAPSHOT_WAIT_MS` (`8s`), batas ukuran `2 MB`; bila belum siap otomatis kirim teks saja. |

### 7.2 Diagnostik Kesehatan Server (`GET /api/health`)
- **RAM Process:** `process.memoryUsage()` (`rss`, `heapUsed`, `heapTotal` dalam MB).
- **Sesi & Bridge:** `activeSessions`, `uniqueAccounts`, `sseClients`.
- **FFmpeg Queue:** `active`, `queued`, `maxConcurrent`, `inFlightKeys`.
- **Live Streams:** `activeStreams`, `maxConcurrentStreams`, `maxStreamsPerAccount`, `activeCompatTranscoders`.
- **Custom Map Tile Cache:** `files`, `sizeMb`, `maxMb`, `maxFiles`.
- **Login Shield:** `trackedIps`, `lockedKeys`, `activeInFlight`.
- **Webhook Queue:** `queueSize`, `sent`, `failed`, `skippedCooldown`, `droppedQueueFull`.
