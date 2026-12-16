# Laporan Implementasi Fitur `Driver Name` pada Setiap Alarm (Opsi 2 — Tiered MS06 Enrichment)

- **Tanggal:** 17 Desember 2026
- **Versi Rilis:** `v2.17.0`
- **Referensi Skema MS06:** `ms06_swagger.json` (OpenAPI 3.0.1 — 864 endpoints, 1.032 schemas)
- **Status Verifikasi:** **86 / 86 Automated Tests PASS** (19 suites) · **Frontend `tsc --noEmit && vite build` PASS (0 errors)**

---

## 1. Latar Belakang & Temuan Skema MS06

- OpenAPI **`GET /openapi/api/HistoryAlarm`** (`Tracker_Alarm_Info → Tracker_Location_Info`) yang selama ini menjadi sumber alarm utama **tidak menyediakan field `driverName`**.
- Di sisi Web API MS06 (`ms06_swagger.json`), informasi pengemudi tersedia secara resmi pada 4 jalur:
  1. **`GET /Alarm/GetAlarmListByImeis`** — endpoint **Notification Center** MS06 yang membawa data alarm lengkap termasuk `driverName` per kejadian.
  2. **`GET /Statistics/GetAlarms`** — mengembalikan `List<PLocation>` yang membawa `driverName`, `driverCode`, `icCard`, `driverPhone` per event historis.
  3. **`POST /Location/GetAllLastLocations`** — mengembalikan `lastLoc` (`PLocation`) tiap 15 detik; sebelumnya field `lastLoc.driverName`, `lastLoc.driverCode`, `lastLoc.icCard`, dan `lastLoc.driverPhone` belum dimasukkan ke daftar proyeksi `fields`.
  4. **`POST /Location/GetHistories`** — mengembalikan `PTrackingPoints` yang juga membawa `driverName` dan `driverCode` pada setiap titik & pin alarm Tracking History.

---

## 2. Perbandingan Before vs After

| Aspek | Before (Sebelumnya) | After (Sesudah Implementasi) |
|---|---|---|
| **OpenAPI / Web API Enrichment** | Tidak menarik `driverName` sama sekali; `GetAllLastLocations` tidak memproyeksikan field driver. | Strategi bertingkat (**Tier 1:** `/Alarm/GetAlarmListByImeis` dengan koma literal `alarmIds` + batch `X-Imeis` per 30 unit; **Tier 2:** fallback otomatis `/Statistics/GetAlarms` bila primer kosong/gagal; **Tier 3:** proyeksi `lastLoc.driverName/driverCode/icCard/driverPhone` di `GetAllLastLocations` tiap 15s + `parseHistoryTrackPayload`). |
| **Akurasi Lintas Shift (Siang vs Malam)** | Tidak ada identitas driver per alarm. | Pencocokan 3-tingkat (`ms06Id` exact → `imei + eventCode + occurredMs ±60s` → `trackerName + eventCode + occurredMs ±60s`) menjaga nama driver historis per kejadian (tidak tertimpa driver shift berikutnya), dengan fallback driver aktif unit bila catatan per-alarm belum tersedia. |
| **Performa Polling Live** | — | Blocking hanya pada initial sync & manual `forceFull` Sync; siklus selanjutnya non-blocking background single-flight tiap 60 detik (zero penambahan latency pada polling 15 detik) + pruning memori `driverByAlarmKey` di `_pruneMemoryMaps()`. |
| **Live Operations & Toast** | Kartu feed & popup toast hanya menampilkan nama unit & kecepatan. | Badge `User` + **`driverName`** tampil di setiap kartu alarm feed, **Alarm Detail Drawer** (lengkap dengan `driverCode` bila ada), **Popup Toast** realtime, serta dapat dicari lewat kotak search Live Operations & `/api/alarms`. |
| **Fleet View & Tooltip Peta** | Tidak menampilkan pengemudi aktif unit. | `driverName` tampil di card & tabel **Fleet View** (ikut terindeks pencarian), serta di **Tooltip Peta** (baik popup kendaraan maupun pin fokus alarm). |
| **Reports, CSV & Outbound Webhook** | Tabel Reports & CSV tanpa kolom Driver; Webhook WhatsApp/n8n tanpa informasi pengemudi. | Kolom **`Driver`** pada tabel laporan detail, kolom **`Nama Driver`** pada **Export CSV** (tetap terlindungi `SEC-11` anti-formula injection), serta field `alarm.driverName` + baris `• *Driver:*` di pesan **Webhook (WhatsApp/n8n)**. |

---

## 3. Daftar Berkas yang Diubah / Ditambahkan

### Backend (`server/`)
1. **[server/ms06Client.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/ms06Client.js)**
   - Menambahkan helper `normalizeDriverName()`, `extractDriverMeta()`, `parseAlarmDriverRecord()`, `buildAlarmDriverIndex()`, dan `matchAlarmDriver()`.
   - Menambahkan metode `Ms06Client.getAlarmDriverRecords()` (primer `/Alarm/GetAlarmListByImeis` + fallback `/Statistics/GetAlarms`).
   - Menambahkan proyeksi `lastLoc.driverName`, `lastLoc.driverCode`, `lastLoc.icCard`, `lastLoc.driverPhone` di `getAllWebLastLocations()`.
   - Menyertakan field driver di `normalizeDevice()`, `normalizeAlarm()`, dan `parseHistoryTrackPayload()` (points & alarmPins).
2. **[server/productionBridge.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/productionBridge.js)**
   - Menambahkan cache `driverByAlarmKey` & `driverByImei`, metode `attachDriverMeta()`, `syncDriversFromMs06()`, dan `_scheduleBackgroundDriverSync()`.
   - Mengintegrasikan enrichment driver ke `syncNow()`, `fetchAlarmsForRange()` (Reports hingga 31 hari), `refreshWorkflowState()`, `findAlarmByKey()`, `_buildAlarmSig()` (agar SSE `alarm_updated` ikut memicu update ketika `driverName` baru masuk), dan `_pruneMemoryMaps()`.
3. **[server/reportsEngine.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/reportsEngine.js)** — Menambahkan kolom **`Nama Driver`** pada `buildAlarmsCsv()`.
4. **[server/routes/alarmRoutes.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/routes/alarmRoutes.js)** — Memasukkan `a.driverName` ke filter parameter `search` pada `GET /api/alarms`.
5. **[server/webhookNotifier.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/server/webhookNotifier.js)** — Menambahkan `alarm.driverName` pada payload JSON webhook dan baris `• *Driver:* <nama>` pada teks notifikasi WhatsApp/n8n.

### Frontend (`web/src/`)
1. **[web/src/types.ts](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/types.ts)** — Menambahkan `driverName`, `driverCode`, `driverPhone` pada `AlarmRecord`, `FleetDevice`, `HistoryTrackPoint`, dan `HistoryTrackAlarmPin`.
2. **[web/src/components/LiveOperationsView.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/LiveOperationsView.tsx)** — Menambahkan `a.driverName` pada filter pencarian feed.
3. **[web/src/components/live/LiveAlarmFeedPanel.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/live/LiveAlarmFeedPanel.tsx)** — Menampilkan badge driver (`User` icon + `alarm.driverName`) dan memperbarui placeholder pencarian.
4. **[web/src/components/AlarmDetailDrawer.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/AlarmDetailDrawer.tsx)** — Menampilkan badge **Driver** (`alarm.driverName || '-'` + kode IC/RFID bila ada) pada header detail alarm.
5. **[web/src/components/AlarmToastStack.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/AlarmToastStack.tsx)** — Menampilkan `driverName` di dalam popup toast alarm realtime.
6. **[web/src/components/FleetView.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/FleetView.tsx)** — Menampilkan `driverName` pada tampilan card & tabel Fleet serta pencarian unit.
7. **[web/src/components/FleetMap.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/FleetMap.tsx)** — Menampilkan baris `Driver:` pada tooltip marker kendaraan dan pin fokus alarm.
8. **[web/src/components/reports/AlarmDetailTableCard.tsx](file:///C:/Users/rusya/develop/mdvr-production-dashboard/web/src/components/reports/AlarmDetailTableCard.tsx)** — Menambahkan kolom **`Driver`** pada tabel laporan alarm detail.

### Pengujian & Dokumentasi
1. **[tests/driverEnrichment.test.js](file:///C:/Users/rusya/develop/mdvr-production-dashboard/tests/driverEnrichment.test.js)** — 3 suite skenario uji baru: normalisasi & 3-tier matcher, `Ms06Client.getAlarmDriverRecords()` (koma literal + fallback `/Statistics/GetAlarms`), serta integrasi `ProductionBridge` lintas shift + Tracking History + CSV + Webhook.
2. **[DEVELOPER_DOCUMENTATION.md](file:///C:/Users/rusya/develop/mdvr-production-dashboard/DEVELOPER_DOCUMENTATION.md)**, **[DATA_DICTIONARY_AND_FORMULAS.md](file:///C:/Users/rusya/develop/mdvr-production-dashboard/DATA_DICTIONARY_AND_FORMULAS.md)**, **[CHANGELOG.md](file:///C:/Users/rusya/develop/mdvr-production-dashboard/CHANGELOG.md)** — Diperbarui ke `v2.17.0`.

---

## 4. Hasil Verifikasi

| Verifikasi | Perintah | Hasil |
|---|---|---|
| **Full Automated Test Suite** | `npm test` | **86 / 86 PASS** (0 fail, 0 skipped, 19 test files) |
| **Driver Enrichment Suite** | `tests/driverEnrichment.test.js` | **3 / 3 PASS** |
| **Frontend TypeCheck & Vite Build** | `npm --prefix web run build` | **PASS (0 errors)** |
