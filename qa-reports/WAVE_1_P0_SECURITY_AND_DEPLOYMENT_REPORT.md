# Laporan Eksekusi QA — Gelombang 1 (P0 Security, IDOR, CSRF, HTTP Hardening & Deployment Blockers)

> **Proyek:** MineSafeDrive (`mdvr-production-dashboard`)  
> **Sumber Audit:** `MineSafeDrive_Production_Audit_Tracker.xlsx`  
> **Tanggal Eksekusi:** 16 Desember 2026  
> **Cakupan Gelombang 1:** **15 dari 15 temuan P0** (3 Kritis · 5 Tinggi · 7 Sedang) — **100% SELESAI & TERVERIFIKASI**  
> **Status Verifikasi Otomatis:**
> - **Backend Automated Test Suite (`npm test`):** **73 / 73 PASS** (0 fail, 0 skipped) termasuk suite regresi baru `tests/securityHardeningP0.test.js`
> - **Frontend TypeCheck & Production Build (`tsc --noEmit && vite build`):** **PASS (0 errors)**

---

## 1. Ringkasan Eksekutif

Gelombang 1 menutup **seluruh 15 blocker P0** sebelum Go-Live Production yang ditemukan pada audit QA, mencakup celah **CORS + Credentials Reflection**, **IDOR otorisasi alarm lintas akun**, **Unhandled Promise Rejection pada parsing URL/Host**, **penghapusan penuh fitur `[DEV ONLY]` Auto-Cleanup Cache Media** (diganti dengan **Production Async LRU Media Cache Pruner**), **hardening TLS & dukungan Custom CA Pinning**, **pembersihan secret dari `.env.example`**, **enkripsi kredensial transien di RAM & penolakan CRLF**, **validasi ekstensi & path boundary media/static**, **Trusted Reverse Proxy enforcement**, **Global HTTP Security Headers (CSP/HSTS/XFO/no-store)**, **eliminasi kebocoran informasi internal**, **mitigasi CSV Formula Injection + rate limit endpoint berat**, **proteksi CSRF penuh (`X-CSRF-Token` + `Origin`/`Sec-Fetch-Site` + `Content-Type`)**, serta **HTTP server timeout hardening & endpoint `/healthz`**.

Seluruh invarian domain bisnis MineSafeDrive (4 kategori safety ketat dengan prioritas `BSD` sebelum `DMS`, Fatigue Escalation `#657`/`#673`, white-label 100%, batas query historis, dan Service Worker PWA) **tetap terjaga 100% tanpa regresi**.

---

## 2. Matriks Status 15 Temuan P0

| # | ID Audit | Prioritas | Ringkasan Celah | File Terdampak | Status |
|---|---|---|---|---|---|
| 1 | `SEC-01` | **KRITIS (P0)** | Wildcard/Reflected CORS `Origin` + `Allow-Credentials: true` | `server/httpUtils.js`, `server/config.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example` | **FIXED** |
| 2 | `SEC-02` | **KRITIS (P0)** | IDOR bypass pada `PATCH /api/alarms/item/:key` & `POST .../validate` saat `imei` kosong | `server/routes/alarmRoutes.js`, `server/workflowDb.js` | **FIXED** |
| 3 | `BEFE-01` | **KRITIS (P0)** | `new URL(req.url, ...)` di luar `try/catch` memicu Unhandled Promise Rejection | `server/index.js` | **FIXED** |
| 4 | `DEPLOY-01` | **TINGGI (P0)** | Kode `[DEV ONLY]` `devMediaCacheCleanup.js` (sync FS) masih terpasang | `server/devMediaCacheCleanup.js` *(dihapus)*, `server/mediaCachePruner.js` *(baru)*, `server/index.js`, `server/config.js`, `.env.example`, `deploy/.env.production.example` | **FIXED** |
| 5 | `SEC-03` | **TINGGI (P0)** | `MS06_STRICT_SSL` default `false` & tidak ada dukungan Custom CA Pinning | `server/config.js`, `server/ms06Client.js`, `server/sessionManager.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example` | **FIXED** |
| 6 | `SEC-04` | **TINGGI (P0)** | API key CARTO asli ter-commit di `.env.example` | `.env.example` | **FIXED** |
| 7 | `SEC-05` | **TINGGI (P0)** | Password MS06 tersimpan plaintext di RAM & tanpa validasi CRLF/control chars | `server/ms06Client.js`, `server/sessionManager.js`, `server/routes/authRoutes.js` | **FIXED** |
| 8 | `SEC-06` | **TINGGI (P0)** | Media download tanpa whitelist ekstensi & bug `slice(0, -0)` menulis `.web.mp4` ke root | `server/routes/mediaRoutes.js` | **FIXED** |
| 9 | `SEC-07` | **SEDANG (P0)** | Proxy header (`X-Forwarded-For` / `CF-Connecting-IP`) dipercaya tanpa validasi proxy | `server/loginRateLimiter.js`, `server/config.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example` | **FIXED** |
| 10 | `SEC-08` | **SEDANG (P0)** | Header keamanan HTTP (CSP, HSTS, XFO, nosniff, Referrer-Policy) & `Cache-Control: no-store` belum global | `server/httpUtils.js`, `server/index.js`, `server/staticServer.js`, `server/routes/reportRoutes.js`, `server/routes/customMapRoutes.js`, `server/routes/streamRoutes.js` | **FIXED** |
| 11 | `SEC-09` | **SEDANG (P0)** | Kebocoran `serverUrl` di `401 /api/auth/me`, `localIps` & statistik lintas akun di `/api/health`, serta raw `err.message` di `500` | `server/routes/authRoutes.js`, `server/routes/alarmRoutes.js`, `server/index.js` | **FIXED** |
| 12 | `SEC-10` | **SEDANG (P0)** | Cek batas direktori `startsWith(dir)` tanpa `path.sep` rentan sibling-prefix bypass | `server/staticServer.js` | **FIXED** |
| 13 | `SEC-11` | **SEDANG (P0)** | CSV Formula Injection, `pendingUploads` tanpa cap per user / cleanup berkala, & endpoint berat tanpa rate limit | `server/reportsEngine.js`, `server/httpUtils.js`, `server/routes/customMapRoutes.js`, `server/routes/alarmRoutes.js`, `server/routes/mediaRoutes.js`, `server/config.js` | **FIXED** |
| 14 | `SEC-12` | **SEDANG (P0)** | Belum ada proteksi CSRF eksplisit (`X-CSRF-Token`, `Origin`/`Sec-Fetch-Site`, `Content-Type`) | `server/sessionManager.js`, `server/httpUtils.js`, `server/routes/authRoutes.js`, `server/index.js`, `web/src/types.ts`, `web/src/api.ts` | **FIXED** |
| 15 | `BEFE-04` | **SEDANG (P0)** | Timeout server HTTP default longgar, tidak ada `/healthz` unauthenticated, & `decodeURIComponent` raw memicu `500 URIError` | `server/index.js`, `server/httpUtils.js`, `server/routes/alarmRoutes.js`, `server/routes/customMapRoutes.js`, `server/staticServer.js` | **FIXED** |

---

## 3. Detail Perbaikan Before & After per Temuan P0

---

### 1. `SEC-01` — Strict CORS Origin Whitelist (Anti Arbitrary Origin Reflection)
- **Severity:** KRITIS (P0)
- **File Diubah:** `server/httpUtils.js`, `server/config.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Rentan)
`corsHeaders()` memantulkan **sembarang** header `Origin` dari situs penyerang sekaligus menyertakan `Access-Control-Allow-Credentials: true`, atau mengembalikan `Access-Control-Allow-Origin: *`:
```js
// server/httpUtils.js (BEFORE)
const base = origin
  ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      Vary: 'Origin',
    }
  : { 'Access-Control-Allow-Origin': '*' };
```
Akibatnya, situs eksternal mana pun yang dikunjungi operator saat masih login bisa membaca seluruh data API terautentikasi menggunakan cookie `ms06_sid`.

#### After (Perbaikan)
Menambahkan konfigurasi `ALLOWED_ORIGINS` (CSV, otomatis membuang wildcard `*`) dan fungsi `isAllowedOrigin(req, origin, allowedOrigins)` yang **hanya** mengizinkan:
1. Origin yang terdaftar eksplisit di `ALLOWED_ORIGINS`, **atau**
2. Permintaan *same-origin* (`new URL(origin).host === req.headers.host`).

Origin asing **tidak lagi** mendapatkan header `Access-Control-Allow-Origin` maupun `Access-Control-Allow-Credentials`:
```js
// server/httpUtils.js (AFTER)
if (origin && isAllowedOrigin(req, origin, allowedOrigins)) {
  headers['Access-Control-Allow-Origin'] = origin;
  headers['Access-Control-Allow-Credentials'] = 'true';
}
```
- **Verifikasi Test:** `SEC-01 & SEC-08 & SEC-09 & BEFE-04` di `tests/securityHardeningP0.test.js` memastikan `OPTIONS` dengan `Origin: https://evil.attacker.com` menghasilkan `access-control-allow-origin === undefined`, sedangkan origin whitelisted diterima.

---

### 2. `SEC-02` — Penutupan Celah IDOR pada Update & Validasi Alarm
- **Severity:** KRITIS (P0)
- **File Diubah:** `server/routes/alarmRoutes.js`, `server/workflowDb.js`

#### Before (Kondisi Rentan)
Pada `POST /api/alarms/item/:alarmKey/validate` dan `PATCH /api/alarms/item/:alarmKey`, pengecekan kepemilikan hanya jalan bila `targetImei` *truthy*:
```js
// server/routes/alarmRoutes.js (BEFORE)
const targetImei = existing?.imei || String(body.imei || '');
if (targetImei && !bridge.trackerMap.has(targetImei)) {
  sendJson(res, 403, { error: 'FORBIDDEN', ... });
  return true;
}
```
Jika penyerang mengirim `alarmKey` milik akun lain (tidak ada di `bridge.recentAlarms` miliknya) dengan mengosongkan `body.imei`, maka `targetImei === ''`, pengecekan `if (targetImei && ...)` dilewati, dan baris `alarm_workflow` milik akun lain di SQLite bisa ditimpa (*IDOR*).

#### After (Perbaikan)
1. **Route Layer (`alarmRoutes.js`):** Fungsi `resolveAndAuthorizeAlarmImei()` mewajibkan:
   - `targetImei` tidak boleh kosong (diambil dari `existing.imei`, `body.imei`, atau segmen prefix sebelum `:` pada `alarmKey` → jika tetap kosong, kembalikan `400 Bad Request`),
   - `alarmKey` **wajib** diawali `${targetImei}:` (mencegah penyerang menyisipkan IMEI miliknya di body untuk `alarmKey` milik orang lain),
   - `bridge.trackerMap.has(targetImei)` **wajib** bernilai `true` (jika tidak → `403 Forbidden`).
2. **Repository Layer (`workflowDb.js`):** Menambahkan `_assertAlarmOwnership(alarmKey, imei, existing, allowedImeis)` di `updateWorkflow()` dan `updateValidation()` sebagai *defense-in-depth* sehingga lapisan DB sendiri menolak mutasi lintas akun (`statusCode: 403`).
- **Verifikasi Test:** `SEC-02 & SEC-12 & BEFE-04` di `tests/securityHardeningP0.test.js` memverifikasi 3 vektor serangan (IMEI kosong + foreign key, IMEI sendiri di body + foreign key, serta pemanggilan langsung `WorkflowDb.updateWorkflow`).

---

### 3. `BEFE-01` — Proteksi Parsing URL & Header `Host` dari Unhandled Promise Rejection
- **Severity:** KRITIS (P0)
- **File Diubah:** `server/index.js`

#### Before (Kondisi Rentan)
`new URL(req.url, ...)` dipanggil **di luar** blok `try/catch` utama di dalam `async (req, res) => { ... }`:
```js
// server/index.js (BEFORE)
const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
...
try {
```
Header `Host` cacat (misalnya mengandung spasi atau karakter terlarang) langsung melempar `TypeError [ERR_INVALID_URL]` sebagai Unhandled Promise Rejection dan membuat request menggantung tanpa respons.

#### After (Perbaikan)
Parsing `req.headers.host` dan `new URL(req.url, ...)` dipindahkan ke dalam blok `try/catch` utama dengan validasi karakter `Host` terlarang (`/[\s/\\@#?]/`). Input tidak valid langsung dibalas `400 Bad Request` JSON terstruktur:
```js
// server/index.js (AFTER)
try {
  let urlObj;
  try {
    const rawHost = String(req.headers.host || 'localhost').trim();
    if (!rawHost || /[\s/\\@#?]/.test(rawHost)) {
      throw new TypeError('Invalid Host header');
    }
    urlObj = new URL(req.url, `http://${rawHost}`);
  } catch {
    sendJson(res, 400, { error: 'BAD_REQUEST', message: 'URL atau header Host permintaan tidak valid.' }, {}, req);
    return;
  }
```
- **Verifikasi Test:** `BEFE-01 & SEC-09` mengirim `Host: bad host with spaces` dan memverifikasi respons `400 BAD_REQUEST` JSON yang bersih.

---

### 4. `DEPLOY-01` — Penghapusan `[DEV ONLY]` Auto-Cleanup & Implementasi Production Async LRU Media Cache Pruner
- **Severity:** TINGGI (P0)
- **File Dihapus:** `server/devMediaCacheCleanup.js`
- **File Baru:** `server/mediaCachePruner.js`
- **File Diubah:** `server/index.js`, `server/config.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Rentan)
- `server/devMediaCacheCleanup.js` masih aktif di `server/index.js` dengan penanda `// [DEV ONLY]`, menjalankan pemindaian & penghapusan disk secara **sinkron** (`fs.readdirSync`, `fs.statSync`, `fs.unlinkSync`) yang memblokir Event Loop Node.js saat cache media membesar serta menghapus bukti safety > 1 hari secara agresif.
- Variabel `MEDIA_CACHE_CLEANUP_*` masih tercantum di `server/config.js`, `.env.example`, dan `deploy/.env.production.example`.

#### After (Perbaikan)
1. Menghapus file `server/devMediaCacheCleanup.js`, seluruh import/inisialisasi/`stop()` bertanda `// [DEV ONLY]` di `server/index.js`, dan seluruh variabel `MEDIA_CACHE_CLEANUP_*` di `server/config.js`, `.env.example`, serta `deploy/.env.production.example`.
2. Membuat **`server/mediaCachePruner.js`** berbasis `fs.promises` (*100% non-blocking async I/O*) dengan kebijakan **LRU (eviksi file `mtime` tertua menuju watermark 90%)** saat kapasitas melewati batas kuota produksi (`MEDIA_CACHE_MAX_MB=1024` / `2048` di production, `MEDIA_CACHE_MAX_FILES=10000` / `20000`, `MEDIA_CACHE_PRUNE_INTERVAL_MS=1800000`), lengkap dengan *single-flight guard* dan timer `.unref()`.
- **Verifikasi Test:** `DEPLOY-01 & SEC-04` memastikan `server/devMediaCacheCleanup.js` tidak lagi ada, `.env.example` bersih dari `MEDIA_CACHE_CLEANUP_*`, dan `pruneMediaCacheLru()` meng-eviksi file tertua terlebih dahulu sambil mempertahankan file terbaru.

---

### 5. `SEC-03` — Hardening TLS Upstream MS06 (`MS06_STRICT_SSL` Default `true` + Custom CA Pinning)
- **Severity:** TINGGI (P0)
- **File Diubah:** `server/config.js`, `server/ms06Client.js`, `server/sessionManager.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Rentan)
- `MS06_STRICT_SSL` di `server/config.js` memakai `process.env.MS06_STRICT_SSL === 'true'` (default `false` — rentan MITM bila tidak diset).
- Tidak tersedia dukungan pinning sertifikat CA internal (`MS06_CA_CERT_PATH`) sehingga server MS06 dengan CA privat terpaksa mematikan validasi TLS sepenuhnya.

#### After (Perbaikan)
- Default `MS06_STRICT_SSL` diubah menjadi **aman secara default (`true`)** melalui `process.env.MS06_STRICT_SSL !== 'false'` (nilai `MS06_STRICT_SSL=false` yang diset eksplisit pada `.env` eksisting tetap dihormati agar tidak memutus layanan saat transisi).
- Menambahkan `MS06_CA_CERT_PATH` di `config.js` dan opsi `caCertPath` / `caCert` di `Ms06Client` + `SessionManager` yang memuat PEM CA ke `https.Agent({ ca, rejectUnauthorized: this.strictSsl })`.
- **Verifikasi Test:** `SEC-03 & SEC-05` memverifikasi default `client.strictSsl === true` dan pemuatan sertifikat PEM `caCertPath` ke `httpsAgent.options.ca`.

---

### 6. `SEC-04` — Penghapusan API Key CARTO Asli dari `.env.example`
- **Severity:** TINGGI (P0)
- **File Diubah:** `.env.example`

#### Before (Kondisi Rentan)
Baris 66 `.env.example` berisi API key CARTO live yang ter-commit ke repositori Git (`CARTO_API_KEY=<exposed_key>`).

#### After (Perbaikan)
Mengosongkan nilai menjadi placeholder `CARTO_API_KEY=` disertai komentar pengingat agar key hanya diisi di `.env` lokal/server dan tidak pernah di-commit.
- **Verifikasi Test:** `DEPLOY-01 & SEC-04` menguji dengan regex `/CARTO_API_KEY=\s*$/m` pada `.env.example`.
- **Action Item Operasional User:** Wajib melakukan **rotasi/revoke** key CARTO lama di dashboard CARTO dan memasang pembatasan *HTTP Referer* ke `https://dashboard.msd.snctechnologies.com/*`.

---

### 7. `SEC-05` — Higiene Kredensial di RAM (Enkripsi Ephemeral AES-256-GCM) & Penolakan CRLF
- **Severity:** TINGGI (P0)
- **File Diubah:** `server/ms06Client.js`, `server/sessionManager.js`, `server/routes/authRoutes.js`

#### Before (Kondisi Rentan)
- `Ms06Client` menyimpan password akun MS06 dalam bentuk **plaintext string** pada `this.password` sepanjang masa sesi (rentan bocor lewat heap snapshot, inspeksi objek, atau `JSON.stringify`).
- `ensureWebAuth()` menyisipkan `this.userId` dan `this.password` langsung ke body `multipart/form-data` tanpa menolak karakter kontrol `\r`, `\n`, `\0` (berisiko multipart boundary/header injection).
- Saat sesi berakhir (`destroySession()`), token & kredensial pada `Ms06Client` tidak dibersihkan.

#### After (Perbaikan)
1. Input `userId` dan `password` yang mengandung `[\r\n\0]` langsung ditolak dengan `400 Bad Request` di `authRoutes.js`, `sessionManager.js`, dan konstruktor `Ms06Client`.
2. `Ms06Client` tidak lagi memiliki properti plaintext `this.password`; kredensial transien dienkripsi di RAM menggunakan kunci ephemeral per-proses **AES-256-GCM** (`EPHEMERAL_CRED_KEY = crypto.randomBytes(32)`) dan didekripsi sesaat hanya saat refresh token (`_getTransientPassword()`).
3. Menambahkan `client.clearCredentials()` yang me-zero-fill buffer terenkripsi (`fill(0)`) serta menghapus `token`, `webToken`, dan `webSssid` saat `SessionManager.destroySession()` mengakhiri sesi/bridge terakhir.
- **Verifikasi Test:** `SEC-03 & SEC-05` memverifikasi penolakan CRLF (`400`), `client.password === undefined`, ketiadaan plaintext di `JSON.stringify(client)`, serta penghapusan penuh saat `clearCredentials()`.

---

### 8. `SEC-06` — Whitelist Ekstensi Media & Perbaikan Bug Path `.web.mp4`
- **Severity:** TINGGI (P0)
- **File Diubah:** `server/routes/mediaRoutes.js`

#### Before (Kondisi Rentan)
```js
// server/routes/mediaRoutes.js (BEFORE)
const ext = path.extname(file).toLowerCase();
...
const webMp4Path = cachedRawPath.slice(0, -ext.length) + '.web.mp4';
```
1. Tidak ada whitelist ekstensi file media.
2. Saat `file` tidak memiliki ekstensi (`ext === ''`), `-ext.length` bernilai `-0` sehingga `cachedRawPath.slice(0, 0)` mengembalikan string kosong `""`, dan `webMp4Path` menjadi `".web.mp4"` di working directory root!

#### After (Perbaikan)
- Menetapkan whitelist ketat `ALLOWED_MEDIA_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.mp4', '.avmsg', '.avi', '.h264'])`; ekstensi kosong atau di luar whitelist langsung ditolak (`400 INVALID_MEDIA_EXTENSION`).
- Menolak input `rawFileParam` yang mengandung separator path (`file !== rawFileParam`, `.` atau `..`).
- Menghitung `webMp4Path` dengan aman menggunakan `path.resolve(deviceCacheDir, `${path.basename(file, ext)}.web.mp4`)` dan memverifikasi `isWithinDirectory()` untuk `deviceCacheDir`, `cachedRawPath`, serta `webMp4Path`.
- **Verifikasi Test:** `SEC-06` menguji file tanpa ekstensi (`file=noextension`), ekstensi terlarang (`shell.sh`), dan path traversal (`../../secret.jpg`) — seluruhnya ditolak `400`.

---

### 9. `SEC-07` — Validasi `TRUSTED_PROXIES` pada Ekstraksi Real-IP Login Shield
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/loginRateLimiter.js`, `server/config.js`, `server/index.js`, `.env.example`, `deploy/.env.production.example`

#### Before (Kondisi Rentan)
Saat `LOGIN_TRUST_PROXY=true`, `getClientIp()` langsung mempercayai header `cf-connecting-ip`, `x-real-ip`, dan `x-forwarded-for` dari **semua** alamat pengirim. Penyerang yang terhubung langsung ke Node.js bisa memalsukan header tersebut untuk mem-bypass rate limit login dan mengunci IP operator lain.

#### After (Perbaikan)
- Menambahkan konfigurasi `TRUSTED_PROXIES` (default `127.0.0.1,::1`, mendukung IP exact & CIDR IPv4 seperti `10.0.0.0/8`) dan helper `isTrustedProxyIp()`.
- `getClientIp()` hanya membaca header forwarded bila `trustProxy === true` **DAN** `req.socket.remoteAddress` cocok dengan `TRUSTED_PROXIES`. Jika tidak, fungsi selalu mengembalikan IP socket asli (`remoteIp`).
- **Verifikasi Test:** `SEC-07` dan `tests/loginRateLimiter.test.js` memverifikasi bahwa header spoofing dari `203.0.113.88` diabaikan, sementara request dari reverse proxy `127.0.0.1` atau CIDR `10.0.0.0/8` dibaca dengan akurat.

---

### 10. `SEC-08` — Global HTTP Security Headers (CSP, HSTS, XFO, nosniff) & `Cache-Control: no-store`
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/httpUtils.js`, `server/index.js`, `server/staticServer.js`, `server/routes/reportRoutes.js`, `server/routes/customMapRoutes.js`, `server/routes/streamRoutes.js`

#### Before (Kondisi Rentan)
Respons JSON API, HTML SPA, aset statis, SSE, media, dan 4 endpoint ekspor CSV belum memiliki header `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, maupun `Strict-Transport-Security`, serta respons API/CSV belum otomatis menetapkan `Cache-Control: no-store`.

#### After (Perbaikan)
- Menambahkan `securityHeaders(req, { isHtml })` di `server/httpUtils.js`:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
  - `Content-Security-Policy`: profil SPA kompatibel penuh (Leaflet, OSM, Esri, CARTO, Google Fonts, WebCodecs `blob:`/`ws:`/`wss:`, `frame-ancestors 'none'`, `object-src 'none'`) untuk HTML dan `default-src 'none'; frame-ancestors 'none'` untuk JSON/API.
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` otomatis aktif pada koneksi HTTPS / `X-Forwarded-Proto: https`.
- Menetapkan `Cache-Control: no-store` sebagai default di `sendJson()` dan pada keempat endpoint CSV (`reportRoutes.js`).
- **Verifikasi Test:** `SEC-01 & SEC-08 & SEC-09 & BEFE-04` + `SEC-11` memverifikasi seluruh security headers, HSTS pada HTTPS, dan `Cache-Control: no-store` pada JSON & CSV.

---

### 11. `SEC-09` — Eliminasi Kebocoran Informasi Internal (`/api/auth/me`, `/api/health`, dan Error `500`)
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/routes/authRoutes.js`, `server/routes/alarmRoutes.js`, `server/index.js`

#### Before (Kondisi Rentan)
1. `GET /api/auth/me` saat belum login (`401`) membocorkan `serverUrl: sessionManager.baseUrl` (alamat server upstream MS06).
2. `GET /api/health` mengekspos `localIps` (daftar antarmuka jaringan internal server) serta statistik global lintas akun (`sessions`, `loginShield`, `liveStreams`, `webhook`).
3. Global `catch` di `server/index.js` mengirim raw `err.message` ke klien pada status HTTP `>= 500`.

#### After (Perbaikan)
1. `401 /api/auth/me` hanya mengembalikan `{ authenticated: false }` tanpa `serverUrl`.
2. `/api/health` menghapus `localIps`, `source`, serta seluruh statistik global lintas akun; hanya mengembalikan status & diagnostik aman untuk sesi aktif (dan menyamarkan raw `bridge.lastError`).
3. Global `catch` untuk `code >= 500` selalu membalas pesan generik `{ error: 'INTERNAL_SERVER_ERROR', message: 'Terjadi kesalahan internal pada server. Silakan coba beberapa saat lagi.', requestId }` sementara detail stack penuh tetap dicatat di log server.
- **Verifikasi Test:** `BEFE-01 & SEC-09`, `SEC-01 & SEC-08 & SEC-09 & BEFE-04`, serta `tests/httpIntegration.test.js`.

---

### 12. `SEC-10` — Perbaikan Boundary Check Path Direktori di `staticServer.js`
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/staticServer.js`

#### Before (Kondisi Rentan)
`tryServeCustomSound` dan `tryServeSpa` memakai `candidate.startsWith(dir)` dan `filePath.startsWith(webDistDir)` tanpa pemisah `path.sep`. Direktori saudara dengan prefix sama (mis. `/var/www/web/dist-secret`) bisa lolos perbandingan prefix.

#### After (Perbaikan)
Menambahkan fungsi `isPathInsideRoot(targetPath, rootDir)`:
```js
function isPathInsideRoot(targetPath, rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}
```
Sekaligus menolak null-byte (`\0`) dan menangkap `URIError` dari `decodeURIComponent(reqPath)` menjadi `400 Bad Request`.
- **Verifikasi Test:** `SEC-10` mensimulasikan traversal ke direktori sibling `dist-secret/leak.txt` dan memastikan konten rahasia tidak pernah terbaca.

---

### 13. `SEC-11` — Mitigasi CSV Formula Injection, Cap Pending Upload GeoTIFF, & Rate Limit Endpoint Berat
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/reportsEngine.js`, `server/httpUtils.js`, `server/config.js`, `server/routes/customMapRoutes.js`, `server/routes/alarmRoutes.js`, `server/routes/mediaRoutes.js`

#### Before (Kondisi Rentan)
1. `csvEscape()` hanya meng-escape koma, tanda kutip, dan newline; sel teks diawali `=`, `+`, `-`, `@`, `\t`, `\r` (mis. catatan operator `=CMD|...`) bisa dieksekusi sebagai formula di Excel/LibreOffice.
2. `pendingUploads` di `customMapRoutes.js` tidak memiliki batas jumlah upload paralel per akun dan hanya dibersihkan saat ada request `upload/init` baru (TTL 2 jam).
3. Endpoint berat (`POST /api/sync`, `POST /api/alarms/bulk-validate`, `POST /api/custom-maps/upload/init`, dan FFmpeg transcode `playable=1`) belum memiliki pembatasan kecepatan per sesi.

#### After (Perbaikan)
1. `csvEscape()` menetralkan string berisiko formula (`=`, `+`, `@`, `\t`, `\r`, serta `-` non-numerik) dengan prefix `'` sambil tetap menjaga angka dan koordinat GPS negatif valid (seperti `-8.987266` dan `-8.957815,116.858955`) tetap utuh.
2. `customMapRoutes.js` menerapkan batas `CUSTOM_MAP_MAX_PENDING_PER_USER=3` (`429 TOO_MANY_PENDING_UPLOADS`), memperketat TTL menjadi `30 menit`, dan menjalankan pembersihan berkala setiap 5 menit (`.unref()`).
3. Menambahkan `SessionActionRateLimiter` di `httpUtils.js` dan mengaktifkannya pada `/api/sync` (6/menit), `/api/alarms/bulk-validate` (6/menit), `/api/custom-maps/upload/init` (10/menit), dan trigger transcode cache-miss di `/api/media/download?playable=1` (15/menit) dengan respons `429` + header `Retry-After`.
- **Verifikasi Test:** `SEC-11` memverifikasi 8 kasus `csvEscape`, header CSV `no-store`, dan pembatasan upload ke-4 (`429`).

---

### 14. `SEC-12` — Proteksi CSRF End-to-End (Backend + Frontend)
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/sessionManager.js`, `server/httpUtils.js`, `server/routes/authRoutes.js`, `server/index.js`, `web/src/types.ts`, `web/src/api.ts`

#### Before (Kondisi Rentan)
Autentikasi hanya bergantung pada cookie `ms06_sid` (`SameSite=Lax`) tanpa token CSRF per sesi, tanpa verifikasi `Origin`/`Sec-Fetch-Site` pada mutasi, dan tanpa validasi `Content-Type` (rentan terhadap simple cross-site POST form `text/plain` atau subdomain compromise).

#### After (Perbaikan)
1. **Backend:**
   - `SessionManager.login()` membangkitkan `csrfToken` acak 32-byte (`hex`) unik per sesi dan mengembalikannya pada `GET /api/auth/me` & `POST /api/auth/login`.
   - `verifyCsrfRequest()` di `server/httpUtils.js` dan enforcement terpusat di `server/index.js` memvalidasi 3 lapis pada semua request mutasi (`POST`, `PUT`, `PATCH`, `DELETE`):
     1. `Origin` / `Sec-Fetch-Site` / `Referer` wajib same-origin atau masuk `ALLOWED_ORIGINS`,
     2. `Content-Type` wajib `application/json` (atau `application/octet-stream` khusus `/api/custom-maps/upload/chunk`), menolak form CSRF (`415`),
     3. Header `X-CSRF-Token` wajib cocok dengan `session.csrfToken` via `crypto.timingSafeEqual` (`403 CSRF_TOKEN_INVALID`).
2. **Frontend (`web/src/api.ts` & `web/src/types.ts`):**
   - Menyimpan `csrfToken` di memori dari `getAuthMe()` & `login()`, membersihkannya saat `logout()` atau respons `401`, dan otomatis melampirkan header `X-CSRF-Token` pada seluruh mutasi (`fetchJson` dan cancel upload `DELETE`).
- **Verifikasi Test:** `SEC-02 & SEC-12 & BEFE-04` memverifikasi penolakan token hilang (`403`), `Content-Type: text/plain` (`415`), cross-site `Origin` (`403`), serta keberhasilan mutasi dengan token valid (`200`).

---

### 15. `BEFE-04` — HTTP Server Timeout Hardening, Endpoint `/healthz`, & Safe `decodeURIComponent`
- **Severity:** SEDANG (P0)
- **File Diubah:** `server/index.js`, `server/httpUtils.js`, `server/routes/alarmRoutes.js`, `server/routes/customMapRoutes.js`, `server/staticServer.js`

#### Before (Kondisi Rentan)
- Instance `http.createServer` tidak mengatur `headersTimeout`, `keepAliveTimeout`, `requestTimeout`, maupun `closeIdleConnections()` saat graceful shutdown (rentan Slowloris & koneksi keep-alive menggantung saat restart PM2/Nginx).
- Belum ada endpoint liveness probe ringan tanpa autentikasi (`/healthz`) untuk Nginx/PM2/Docker healthcheck.
- Beberapa route memanggil `decodeURIComponent()` mentah sehingga URL `%E0%A4%A` melempar `URIError` (`500 Internal Server Error`).

#### After (Perbaikan)
- Mengatur timeout eksplisit di `startServer()`:
  - `server.headersTimeout = 15000` (15 detik)
  - `server.keepAliveTimeout = 65000` (65 detik — selaras dengan default Nginx upstream 60 detik)
  - `server.requestTimeout = 120000` (120 detik)
  - Memanggil `server.closeIdleConnections?.()` pada `shutdown()`.
- Menambahkan endpoint liveness unauthenticated `GET` & `HEAD /healthz` → `200 OK { ok: true, status: 'alive' }` dengan security headers & `Cache-Control: no-store`.
- Mengganti seluruh `decodeURIComponent` parameter route dengan `safeDecodeURIComponent()` yang mengembalikan `400 Bad Request` JSON saat menerima percent-encoding cacat.
- **Verifikasi Test:** `SEC-01 & SEC-08 & SEC-09 & BEFE-04` (GET/HEAD `/healthz`) dan `SEC-02 & SEC-12 & BEFE-04` (`/api/alarms/item/%E0%A4%A` → `400`).

---

## 4. Hasil Verifikasi & Uji Regresi

| Jenis Verifikasi | Perintah | Hasil |
|---|---|---|
| **Backend Unit, Integration & Security Suite** | `npm test` | **73 / 73 PASS** (0 fail, 0 skipped, durasi ~3.1 detik) |
| **New P0 Security Regression Suite** | `tests/securityHardeningP0.test.js` | **9 / 9 skenario PASS** mencakup seluruh 15 temuan P0 |
| **Frontend TypeScript Check** | `tsc --noEmit` | **0 errors** |
| **Frontend Production Bundle** | `vite build` | **Built cleanly** (`web/dist` terupdate) |

---

## 5. Action Item Operasional Wajib untuk Server Production / Staging

Sebelum atau saat men-deploy hasil Gelombang 1 ke server (`dashboard.msd.snctechnologies.com`), lakukan langkah berikut pada file `.env` server dan dashboard pihak ketiga:

1. **Rotasi API Key CARTO (`SEC-04`):** Revoke API key CARTO yang sempat tercatat di history `.env.example`, buat key baru di dashboard CARTO, aktifkan pembatasan *HTTP Referer* ke `https://dashboard.msd.snctechnologies.com/*`, lalu masukkan key baru hanya ke `.env` server.
2. **Hapus Variabel `[DEV ONLY]` dari `.env` Server (`DEPLOY-01`):** Hapus baris `MEDIA_CACHE_CLEANUP_ENABLED`, `MEDIA_CACHE_MAX_AGE_DAYS`, dan `MEDIA_CACHE_CLEANUP_INTERVAL_MS` dari `/var/www/minesafedrive/.env`, lalu tambahkan kuota pruner produksi:
   ```env
   MEDIA_CACHE_MAX_MB=2048
   MEDIA_CACHE_MAX_FILES=20000
   MEDIA_CACHE_PRUNE_INTERVAL_MS=1800000
   ```
3. **Konfigurasi CORS & Trusted Proxy di `.env` Server (`SEC-01`, `SEC-07`):**
   ```env
   ALLOWED_ORIGINS=https://dashboard.msd.snctechnologies.com
   TRUSTED_PROXIES=127.0.0.1,::1
   ```
4. **Konfigurasi TLS Upstream MS06 (`SEC-03`):** Karena default `MS06_STRICT_SSL` kini `true`, pastikan di `.env` server Anda memasang `MS06_CA_CERT_PATH=/path/to/ms06-ca.pem` (direkomendasikan) atau tetap eksplisit menyetel `MS06_STRICT_SSL=false` sementara sampai sertifikat CA upstream MS06 tersedia.
5. **Healthcheck Monitoring (`BEFE-04`):** Uptime monitor / Nginx / systemd kini dapat mengarahkan liveness probe ke `GET https://dashboard.msd.snctechnologies.com/healthz` (`200 OK`).

---

## 6. Kesiapan Gelombang Berikutnya

Dengan seluruh **15 P0 Blocker** selesai di Gelombang 1, proyek siap berlanjut ke:
- **Gelombang 2 (P1 — Reliability, Concurrency & Resource Management):** 12 isu stabilitas tinggi (perbaikan `syncNow` single-flight & `emit` race, memory cap `recentAlarms` & `knownAlarmKeys`, async streaming media & SQLite index/retention, React `AbortController` & `ErrorBoundary` recovery, serta deduplikasi retry).
- **Gelombang 3 (P2 — Architecture, Maintainability & UX Polish):** 11 isu pemeliharaan jangka panjang & dokumentasi final.
