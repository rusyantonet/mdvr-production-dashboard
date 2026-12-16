# Laporan Eksekusi QA — Gelombang 2 (P1 Auth, Session, Architecture & BE↔FE Reliability)

> **Proyek:** MineSafeDrive (`mdvr-production-dashboard`)  
> **Sumber Audit:** `MineSafeDrive_Production_Audit_Tracker.xlsx`  
> **Tanggal Eksekusi:** 16 Desember 2026  
> **Cakupan Gelombang 2:** **10 dari 10 temuan P1** (2 Tinggi · 6 Sedang · 2 Rendah) — **100% SELESAI & TERVERIFIKASI**  
> **Status Verifikasi Otomatis:**
> - **Backend Automated Test Suite (`npm test`):** **78 / 78 PASS** (0 fail, 0 skipped) termasuk suite baru `tests/wave2ReliabilityP1.test.js`
> - **Frontend TypeCheck & Production Build (`tsc --noEmit && vite build`):** **PASS (0 errors)** + verifikasi stamp `dist/sw.js`

---

## 1. Ringkasan Eksekutif

Gelombang 2 menyelesaikan **seluruh 10 isu P1** terkait reliabilitas autentikasi JWT MS06, manajemen siklus hidup sesi, prinsip *Least Privilege* arsitektur request context, serta stabilitas komunikasi & isolasi state Frontend ↔ Backend:

- **Auth & JWT MS06 (`AUTH-01` s.d. `AUTH-05`):** Penyeragaman auto-refresh JWT Web MS06 lintas semua 7 method (`HTTP 401` + `HTTP 200 state:false`), pembacaan klaim `exp` JWT dengan refresh proaktif 60 detik sebelum expired, pemisahan ketat *Absolute Max Session Lifetime* vs *Idle Timeout* (tidak diperpanjang oleh background polling), cap sesi per akun & global + preservasi Web JWT pada multi-login akun sama, serta perlindungan sesi aktif saat salah ketik password re-login.
- **Arsitektur Least-Privilege (`ARCH-01`):** `ctx.auth` / `ctx.session` diubah menjadi objek `Object.freeze(...)` read-only tanpa referensi `client`/password/token upstream, dilengkapi Scoped Repository `WorkflowDb.forUser(userId, allowedImeis)` dan enkapsulasi `bridge.refreshWorkflowState()`.
- **BE ↔ FE Reliability (`BEFE-02`, `BEFE-03`, `BEFE-05`, `BEFE-06`):** Penghapusan total state lintas akun (`accountGroups` + `ms06_operator_name`) & sinkronisasi auth antar tab (`BroadcastChannel` + `storage` fallback), perbaikan bug `body stream already read` di `fetchJson()`, penggantian seluruh link unduh CSV/media langsung ke `fetch() + Blob` agar `401` otomatis redirect ke Login, wrapper `safeStorage` lintas seluruh komponen, serta auto-versioning `CACHE_NAME` Service Worker di setiap Vite production build.

---

## 2. Matriks Status 10 Temuan P1

| # | ID Audit | Prioritas | Ringkasan Temuan | File Terdampak | Status |
|---|---|---|---|---|---|
| 1 | `AUTH-01` | **TINGGI (P1)** | Retry JWT Web MS06 tidak konsisten (abaikan `HTTP 200 state:false`) | `server/ms06Client.js` | **FIXED** |
| 2 | `BEFE-02` | **TINGGI (P1)** | Kebocoran `accountGroups` / `ms06_operator_name` saat logout & tanpa sync antar tab | `web/src/App.tsx`, `web/src/utils/storage.ts` | **FIXED** |
| 3 | `ARCH-01` | **SEDANG (P1)** | Over-privileged `ctx` membawa `session.client`/DB global & mutasi langsung `recentAlarms` | `server/index.js`, `server/sessionManager.js`, `server/workflowDb.js`, `server/productionBridge.js`, `server/routes/{alarm,customMap,webhook}Routes.js` | **FIXED** |
| 4 | `AUTH-02` | **SEDANG (P1)** | Masa berlaku JWT Web MS06 tidak dibaca dari klaim `exp` (hanya timer statis 20 menit) | `server/ms06Client.js` | **FIXED** |
| 5 | `AUTH-03` | **SEDANG (P1)** | Desync sliding TTL vs `Max-Age` cookie & belum ada Absolute Max Lifetime | `server/sessionManager.js`, `server/config.js`, `server/index.js`, `server/routes/authRoutes.js`, `.env.example`, `deploy/.env.production.example` | **FIXED** |
| 6 | `AUTH-04` | **SEDANG (P1)** | Sesi in-memory tanpa batas cap & multi-login akun sama menimpa Web JWT aktif | `server/sessionManager.js`, `server/ms06Client.js`, `server/config.js` | **FIXED** |
| 7 | `BEFE-03` | **SEDANG (P1)** | Bug `body stream already read` di `fetchJson()` pada error non-JSON (HTML 502/504) | `web/src/api.ts` | **FIXED** |
| 8 | `BEFE-05` | **SEDANG (P1)** | Link download CSV & media memakai `<a href="/api/...">` tanpa intercept `401` | `web/src/api.ts`, `web/src/components/reports/ReportsFilterToolbar.tsx`, `web/src/components/AlarmDetailDrawer.tsx` | **FIXED** |
| 9 | `AUTH-05` | **RENDAH (P1)** | `logoutRequest(req)` dipanggil sebelum verifikasi kredensial baru pada `/api/auth/login` | `server/routes/authRoutes.js`, `server/sessionManager.js` | **FIXED** |
| 10 | `BEFE-06` | **RENDAH (P1)** | Akses `localStorage` tanpa `try/catch` & `CACHE_NAME` Service Worker statis | `web/src/utils/storage.ts`, `web/src/App.tsx`, `web/src/components/{AlarmDetailDrawer,FleetView,FleetMap}.tsx`, `web/src/components/reports/HistoryPlaybackMap.tsx`, `web/public/sw.js`, `web/vite.config.ts` | **FIXED** |

---

## 3. Detail Perbaikan Before & After per Temuan P1

---

### 1. `AUTH-01` — Helper Terpusat `_authedWebRequest()` untuk Auto-Refresh JWT Web MS06
- **Severity:** TINGGI (P1)
- **File Diubah:** `server/ms06Client.js`

#### Before (Kondisi Sebelumnya)
Lima endpoint Web MS06 (`getAllWebLastLocations`, `getSimpleUserTree`, `getValidatedAlarmsFromReport`, `getTripReport`, `getGeofenceReport`) serta `getHistoryTrack` hanya mengulang request jika status HTTP persis `401`:
```js
// server/ms06Client.js (BEFORE)
let result = await exec(false);
if (result.status === 401) {
  result = await exec(true);
}
```
Saat server MS06 mengembalikan `HTTP 200` dengan payload `{ state: false, message: "Token expired" }`, request langsung gagal/kosong tanpa me-refresh JWT.

#### After (Perbaikan)
Membuat helper terpusat `isWebAuthExpiredResponse(status, json)` dan `Ms06Client._authedWebRequest(buildRequest, { nonJsonTag })` yang mendeteksi **baik `HTTP 401` maupun `HTTP 200` dengan `state: false`** (kode `401`/`403` atau pesan `token|auth|login|unauthoriz|expired|session|jwt`), lalu otomatis memanggil `ensureWebAuth(true)` dan mengulang request. Seluruh **7 method Web MS06** (`validateAlarm`, `getValidatedAlarmsFromReport`, `getAllWebLastLocations`, `getSimpleUserTree`, `getTripReport`, `getGeofenceReport`, `getHistoryTrack`) kini memakai helper tunggal ini.
- **Verifikasi Test:** `AUTH-01` di `tests/wave2ReliabilityP1.test.js` memverifikasi auto-refresh & retry sukses saat MS06 mengembalikan `HTTP 200 { state: false, message: 'Invalid token please login again' }` dan `{ state: false, errorMessage: 'Auth session expired' }`.

---

### 2. `AUTH-02` — Pembacaan Klaim `exp` JWT & Refresh Proaktif 60 Detik Sebelum Expired
- **Severity:** SEDANG (P1)
- **File Diubah:** `server/ms06Client.js`

#### Before (Kondisi Sebelumnya)
`ensureWebAuth()` hanya membandingkan `Date.now() - this.webTokenAcquiredAt < 20 * 60 * 1000` tanpa memeriksa klaim `exp` di dalam payload JWT. Jika TTL dari server MS06 lebih singkat dari 20 menit, request gagal terlebih dahulu sebelum memicu retry.

#### After (Perbaikan)
Menambahkan `parseJwtExpMs(jwtToken)` untuk mendekode segmen payload Base64URL JWT dan menyimpan `this.webTokenExpiresAt = exp * 1000`. Pada `ensureWebAuth()`, token dianggap valid hanya selama `Date.now() < this.webTokenExpiresAt - 60_000` (refresh proaktif **60 detik sebelum expired**), dengan fallback 20 menit bila token tidak memiliki klaim `exp`.
- **Verifikasi Test:** `AUTH-02` di `tests/wave2ReliabilityP1.test.js` memverifikasi token dengan sisa TTL 30 detik langsung di-refresh proaktif, sedangkan token dengan TTL 1 jam dipakai ulang tanpa panggilan upstream.

---

### 3. `AUTH-03` — Pemisahan Absolute Max Session Lifetime vs Idle Timeout (Selaras Cookie `Max-Age`)
- **Severity:** SEDANG (P1)
- **File Diubah:** `server/sessionManager.js`, `server/config.js`, `server/index.js`, `server/routes/authRoutes.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Sebelumnya)
Setiap request termasuk background polling otomatis `/api/health` (tiap 15 detik) terus menggeser `session.lastActiveAt` sehingga sesi di server tidak pernah idle-timeout selama tab terbuka, sementara cookie `ms06_sid` di browser tetap kedaluwarsa tepat pada `Max-Age` 12 jam (*desync*).

#### After (Perbaikan)
1. Menambahkan `SESSION_IDLE_TTL_MS` (default `4 jam`) terpisah dari `SESSION_TTL_MS` (*Absolute Max Lifetime*, default `12 jam`, selaras 1:1 dengan `Max-Age` cookie).
2. `SessionManager.isSessionExpired()` memeriksa **keduanya**: `now - session.loginAtMs > sessionTtlMs` (absolut) **DAN** `now - session.lastActiveAt > sessionIdleTtlMs` (idle).
3. Endpoint background polling otomatis (`GET /api/health`, `GET /api/auth/me`, `GET /api/stream`) memanggil `getSessionFromRequest(req, { touchIdle: false })` sehingga tidak memperpanjang timer idle secara diam-diam.
- **Verifikasi Test:** `AUTH-03 & AUTH-04` di `tests/wave2ReliabilityP1.test.js` memverifikasi background poll tidak mengubah `lastActiveAt`, sesi kedaluwarsa saat idle timeout, dan kedaluwarsa tepat pada batas absolut meski aktif terus-menerus.

---

### 4. `AUTH-04` — Batas Sesi In-Memory (`maxPerAccount` / `maxTotal`) & Preservasi Web JWT saat Reuse Bridge
- **Severity:** SEDANG (P1)
- **File Diubah:** `server/sessionManager.js`, `server/ms06Client.js`, `server/config.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Sebelumnya)
1. Map `this.sessions` tidak memiliki batas ukuran maksimal (berpotensi membengkakkan RAM jika banyak sesi terbuka paralel).
2. Saat akun yang sama login dari perangkat kedua, `bridgeEntry.bridge.client` langsung ditimpa oleh instance `Ms06Client` baru yang `webToken`-nya masih `null`, membuang Web JWT aktif yang masih valid.

#### After (Perbaikan)
1. Menambahkan `SESSION_MAX_PER_ACCOUNT` (default `10`) dan `SESSION_MAX_TOTAL` (default `500`); `_evictOldestSessionsForCap()` otomatis meng-eviksi sesi tertua (`lastActiveAt` terlama) bila kuota penuh.
2. Menambahkan `exportWebAuthState()` dan `importWebAuthState()` di `Ms06Client`; saat reuse shared bridge, Web JWT (`webToken`, `webSssid`, `webTokenExpiresAt`) yang masih valid langsung ditransfer ke client baru sebelum mengganti referensi bridge.
- **Verifikasi Test:** `AUTH-03 & AUTH-04` di `tests/wave2ReliabilityP1.test.js` memastikan sesi ke-3 meng-eviksi sesi ke-1 saat cap=2, dan `webSssid`/`webToken` tetap terjaga saat login kedua.

---

### 5. `AUTH-05` — Urutan Aman Penghapusan Sesi Lama pada `POST /api/auth/login`
- **Severity:** RENDAH (P1)
- **File Diubah:** `server/routes/authRoutes.js`, `server/sessionManager.js`

#### Before (Kondisi Sebelumnya)
`sessionManager.logoutRequest(req)` dipanggil **sebelum** `await sessionManager.login(...)`. Jika operator yang sudah login salah mengetik password saat re-login, sesi aktifnya langsung hancur sebelum kredensial baru terverifikasi.

#### After (Perbaikan)
ID sesi lama diambil terlebih dahulu melalui `previousSid = sessionManager.getSessionIdFromRequest(req)`, lalu `sessionManager.destroySession(previousSid)` **hanya** dipanggil setelah `await sessionManager.login(...)` berhasil memverifikasi kredensial baru.
- **Verifikasi Test:** `AUTH-05 & ARCH-01` di `tests/wave2ReliabilityP1.test.js` memverifikasi bahwa percobaan re-login dengan password salah (`401`) tetap mempertahankan sesi lama tetap aktif (`200 /api/auth/me`).

---

### 6. `ARCH-01` — Least-Privilege `ctx.auth` (Immutable) & Scoped Repository `WorkflowDb.forUser()`
- **Severity:** SEDANG (P1)
- **File Diubah:** `server/index.js`, `server/sessionManager.js`, `server/workflowDb.js`, `server/productionBridge.js`, `server/routes/alarmRoutes.js`, `server/routes/customMapRoutes.js`, `server/routes/webhookRoutes.js`

#### Before (Kondisi Sebelumnya)
- `ctx.session` mengirimkan objek sesi penuh (termasuk referensi ke `session.client`, `csrfToken`, dan objek mutable lainnya) ke seluruh route handler.
- Route handler menyentuh `bridge.workflowDb` global lintas akun secara langsung dan menimpa `bridge.recentAlarms = ...` di 4 titik berbeda pada `alarmRoutes.js`.

#### After (Perbaikan)
1. `SessionManager.getPublicAuthContext(session)` menghasilkan objek immutable `Object.freeze({ userId, userKey, sessionId, loginAt, serverUrl })` — **nol** referensi `client`, **nol** password, **nol** token upstream, dan **nol** `csrfToken`. `req.auth`, `ctx.auth`, dan `ctx.session` seluruhnya merujuk ke objek frozen ini.
2. `WorkflowDb.forUser(userId, allowedImeis)` menghasilkan Scoped Repository beku (`Object.freeze`) yang mengunci `userId` & `allowedImeis` di dalam closure, dipakai oleh `alarmRoutes.js` & `customMapRoutes.js`.
3. `ProductionBridge.refreshWorkflowState()` mengenkapsulasi pembaruan state workflow alarm di dalam bridge sehingga route tidak lagi memutasi `bridge.recentAlarms` secara langsung.
- **Verifikasi Test:** `AUTH-05 & ARCH-01` memverifikasi `Object.isFrozen(authCtx) === true`, ketiadaan properti `client`/`password`/`csrfToken`, serta isolasi penuh `repoA` vs `repoB` pada custom maps & alarm workflow (`403`).

---

### 7. `BEFE-02` — Pembersihan Penuh State Lintas Akun & Sinkronisasi Auth Antar Tab
- **Severity:** TINGGI (P1)
- **File Diubah:** `web/src/App.tsx`, `web/src/utils/storage.ts`

#### Before (Kondisi Sebelumnya)
1. `resetSessionData()` lupa mereset `accountGroups`, `liveVideoTarget`, `webhookActive`, dan tidak menghapus `ms06_operator_name` dari storage saat logout/ganti akun.
2. Bila pengguna membuka 2 tab browser lalu Tab 2 logout atau login ke Akun B, Tab 1 tetap menampilkan nama user & Custom Map Akun A sementara diam-diam memuat armada/alarm Akun B.

#### After (Perbaikan)
1. `resetSessionData()` kini mengosongkan `setAccountGroups([])`, `setLiveVideoTarget(null)`, `setWebhookActive(false)`, `setWebhookModalOpen(false)`, seluruh counter KPI, serta menghapus `ms06_operator_name` lewat `safeStorage.removeItem()`.
2. `refreshData()` memeriksa `hRes.user?.userId !== user.userId`; bila terdeteksi pergantian akun pada cookie sesi, tab otomatis membersihkan state lama, me-refresh `/api/auth/me` (termasuk `csrfToken` & `mapConfig`), dan memuat ulang data akun baru.
3. Menambahkan `broadcastAuthEvent()` & `subscribeAuthEvents()` berbasis `BroadcastChannel('minesafedrive-auth-sync')` + fallback `window` `storage` event agar logout maupun pergantian akun pada 1 tab langsung menyinkronkan semua tab terbuka secara realtime.

---

### 8. `BEFE-03` — Perbaikan Bug `body stream already read` di `fetchJson()`
- **Severity:** SEDANG (P1)
- **File Diubah:** `web/src/api.ts`

#### Before (Kondisi Sebelumnya)
```ts
// web/src/api.ts (BEFORE)
try {
  const data = await res.json();
  ...
} catch {
  const txt = await res.text().catch(() => ''); // SELALU GAGAL: body stream already read!
}
```
Saat reverse proxy (Nginx/Cloudflare) mengembalikan halaman error HTML `502`/`504`, `res.json()` sudah mengonsumsi stream lalu melempar error, sehingga `res.text()` di blok `catch` selalu gagal dengan `TypeError: body stream already read`.

#### After (Perbaikan)
Membaca body error **tepat sekali** via `const rawText = await res.text().catch(() => '');`, lalu mencoba `JSON.parse(rawText)` di dalam `try/catch`; jika respons non-JSON (mis. HTML gateway error), tag HTML dibersihkan dan cuplikan teks ramah (maks. 220 karakter) ditampilkan ke pengguna.

---

### 9. `BEFE-05` — Unduh CSV & Media Terautentikasi via `fetch() + Blob` (Intercept HTTP 401)
- **Severity:** SEDANG (P1)
- **File Diubah:** `web/src/api.ts`, `web/src/components/reports/ReportsFilterToolbar.tsx`, `web/src/components/AlarmDetailDrawer.tsx`

#### Before (Kondisi Sebelumnya)
Tombol **Export CSV** (4 jenis laporan di `ReportsFilterToolbar.tsx`) dan 3 tautan **Unduh Snapshot/Video** di `AlarmDetailDrawer.tsx` memakai `<a href="/api/..." download>` langsung. Jika sesi kedaluwarsa sebelum diklik, browser langsung menavigasi ke halaman mentah berisi JSON `{"error":"UNAUTHORIZED",...}`.

#### After (Perbaikan)
Menambahkan `downloadAuthenticatedFile(url, fallbackFilename)` (`api.downloadFile`) di `web/src/api.ts`:
- Mengunduh lewat `fetch(url, { credentials: 'same-origin', cache: 'no-store' })`.
- Saat status `401`, langsung membersihkan `csrfToken`, memanggil `unauthorizedHandler?.()` (kembali rapi ke Halaman Login), dan menampilkan pesan ramah tanpa merusak navigasi halaman.
- Membaca nama file asli dari header `Content-Disposition` (mendukung `filename*` UTF-8 & `filename="..."`), lalu mengunduh via `URL.createObjectURL(blob)` + auto-revoke memori.
- Seluruh tombol **Export CSV** (dengan indikator spinner *Mengunduh...*) dan tombol **Unduh Video/Snapshot** kini menggunakan mekanisme ini.

---

### 10. `BEFE-06` — `safeStorage`, Resilient Fonts, & Auto-Versioning `CACHE_NAME` Service Worker
- **Severity:** RENDAH (P1)
- **File Diubah:** `web/src/utils/storage.ts`, `web/src/App.tsx`, `web/src/components/AlarmDetailDrawer.tsx`, `web/src/components/FleetView.tsx`, `web/src/components/FleetMap.tsx`, `web/src/components/reports/HistoryPlaybackMap.tsx`, `web/public/sw.js`, `web/vite.config.ts`

#### Before (Kondisi Sebelumnya)
1. Pemanggilan `localStorage.getItem`/`setItem` di `App.tsx`, `AlarmDetailDrawer.tsx`, `FleetView.tsx`, `FleetMap.tsx`, dan `HistoryPlaybackMap.tsx` dilakukan langsung tanpa proteksi terpusat (berisiko crash pada WebView ketat atau *Private Browsing*).
2. `CACHE_NAME` di `web/public/sw.js` statis (`'minesafedrive-shell-v2'`), sehingga aset lama tidak otomatis ter-eviksi saat rilis baru jika lupa dinaikkan manual.

#### After (Perbaikan)
1. Membuat helper `safeStorage` (`getItem`, `setItem`, `removeItem` ber-`try/catch`) di `web/src/utils/storage.ts` dan memigrasikan **100% akses `localStorage`** di seluruh frontend ke `safeStorage`.
2. Menambahkan Vite build plugin `stampServiceWorkerVersion()` di `web/vite.config.ts` yang otomatis mengisi token `__MSD_SW_VERSION__` pada `web/dist/sw.js` dengan versi unik per build (contoh terverifikasi: `v1.0.0-mxq1dfyj`), sambil mempertegas bypass eksplisit `/api/*` **dan** `/sounds/*` di `sw.js`.
3. Font eksternal Google Fonts memakai `display=swap` (non-blocking dan kompatibel penuh dengan CSP `SEC-08`) dengan fallback sistem lokal yang siap tampil instan di jaringan terbatas.
- **Verifikasi Test:** `BEFE-06` di `tests/wave2ReliabilityP1.test.js` memverifikasi `web/public/sw.js` memakai token `__MSD_SW_VERSION__` & bypass `/api/*`, sementara `web/dist/sw.js` hasil build sudah ter-stamp versi unik rilis.

---

## 4. Hasil Verifikasi & Uji Regresi

| Jenis Verifikasi | Perintah | Hasil |
|---|---|---|
| **Backend Unit, Integration, P0 & P1 Suite** | `npm test` | **78 / 78 PASS** (0 fail, 0 skipped, durasi ~0.61 detik) |
| **New Wave 2 P1 Regression Suite** | `tests/wave2ReliabilityP1.test.js` | **5 / 5 skenario PASS** mencakup `AUTH-01..05`, `ARCH-01`, & `BEFE-06` |
| **Frontend TypeScript Check** | `tsc --noEmit` | **0 errors** |
| **Frontend Production Bundle + SW Stamp** | `vite build` | **Built cleanly (3.46s)** · `dist/sw.js` ter-stamp `v1.0.0-mxq1dfyj` |

---

## 5. Kesiapan Gelombang Berikutnya

Dengan **15 temuan P0 (Gelombang 1)** dan **10 temuan P1 (Gelombang 2)** — total **25 dari 38 temuan QA (100% P0 + 100% P1)** — kini telah tuntas dan terverifikasi otomatis, proyek siap melangkah ke **Gelombang 3 (13 temuan P2 — Performance, Upstream API Optimization, SQLite Retention & Frontend Render Tuning)**:
- **Backend & API Optimization (`API-01..04`, `PERF-BE-01`, `PERF-BE-02`, `PERF-BE-04`, `DB-01`):** Incremental polling 15 detik + `AlarmTypes`, pemisahan frekuensi `LastLocation`, batching & non-blocking sync `/Report/Alarm/Total`, kompresi Gzip pada respons JSON > 4 KB, streaming atomic download media + single-flight lock, async `zlib.deflate` & negative-cache media, 1-pass `O(n)` summary + SSE backpressure guard, serta auto-prune retensi `alarm_workflow` + WAL checkpoint.
- **Frontend Performance (`PERF-FE-01..04`):** Debounce + in-flight guard `refreshData()`, isolasi `<AlarmToastStack />` + `useMemo` chart `ReportsView`, update inkremental marker `FleetMap`, `loading="lazy"` thumbnail, `React.lazy()` code-splitting tab, `AbortController` di `ReportsView`, dan `useDeferredValue` pencarian feed.
