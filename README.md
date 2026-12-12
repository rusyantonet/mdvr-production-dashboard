# MDVR Production Dashboard & Safety Reporting (Meitrack MS06 OpenAPI)

Project web dashboard & reporting standalone yang terhubung langsung ke server production **Meitrack MS06 OpenAPI** melalui Backend-for-Frontend (BFF) Proxy Node.js.

## Arsitektur

```text
Browser (React 19 + TS + Tailwind v4 + Recharts + Leaflet)
   │  REST API + SSE (/api/stream) + Cached Media Proxy
   ▼
Node.js BFF Server (server/index.js — port 4000)
   ├── Auto Login & Token Refresh (/openapi/api/Login)
   ├── Background Poller 15s (Tracker + LastLocation + HistoryAlarm -> SSE Push)
   ├── SQLite Workflow DB (data/workflow.db — ACK / Resolve / Catatan Operator)
   └── Media Proxy & Cache (cache/media — Foto JPG & Auto-Transcode Video via ffmpeg)
   │  HTTPS (Server-side, aman tanpa expose kredensial ke browser)
   ▼
Production Server Meitrack MS06 OpenAPI
```

## Cara Menjalankan

1. Pastikan `.env` sudah terisi alamat server MS06 (template di `.env.example`):
   ```env
   MS06_BASE_URL=https://msd.snctechnologies.com:37495
   MS06_STRICT_SSL=false
   PORT=4000
   ```
2. Jalankan server production (menyajikan API + Web Dashboard sekaligus di port `4000`):
   ```powershell
   cd C:\Users\rusya\develop\mdvr-production-dashboard
   npm start
   ```
3. Buka browser ke **`http://localhost:4000`** lalu **login menggunakan akun MS06 masing-masing** — setiap akun memiliki sesi `HttpOnly` cookie, data armada, alarm, media, dan laporan yang terisolasi sesuai hak akses akun di server production.

### Perintah Pengembangan
- Build ulang frontend: `npm run build:web`
- Dev server frontend (hot reload + proxy ke `:4000`): `npm run dev:web`

