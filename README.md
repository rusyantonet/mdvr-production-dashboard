# MineSafeDrive — Fleet Safety & Fatigue Monitoring Dashboard

Platform web monitoring keselamatan armada (*Control Room 24/7*, *Reports & Analytics*, *Fleet Inventory*, & *Multi-Layer Custom GeoTIFF Map*) berbasis **Node.js BFF + SQLite WAL + React 19 SPA + PWA** yang terhubung secara realtime ke server produksi **Meitrack MS06**.

## Arsitektur Ringkas

```text
Browser / PWA (React 19 + TypeScript + Tailwind v4 + Recharts + Leaflet + WebCodecs)
   │  REST API + SSE (/api/stream) + Live Video/Audio WS (/api/live-stream/ws) + XYZ Tiles
   ▼
Node.js BFF Server (server/index.js — port 4000, Node.js >= 22.5)
   ├── Multi-Account SessionManager (Shared Ref-Counted Bridge + Anti-DDoS Login Shield)
   ├── Background Poller 15s (Fleet + ACC + Account Hierarchy + Rolling 24h Alarms + 2-Way Sync)
   ├── SQLite WAL DB (data/workflow.db — Alarm Workflow, Custom Maps, Trip Cache & Webhook Logs)
   ├── Outbound Webhook Notifier (Non-blocking Queue + HMAC-SHA256 + Inline Snapshot -> n8n/WAHA)
   ├── Custom GeoTIFF/COG Engine (Dynamic XYZ PNG Tiles + LRU Cache Pruner)
   ├── Zero-Transcode Live Stream Manager (Single-Flight WS Sharing + ACC ON Guard + MJPEG Fallback)
   └── Media Proxy & Bounded FFmpeg Transcoder (.avmsg -> .mp4, max 2 concurrent)
   │  HTTPS (Server-side, white-label penuh, tanpa mengekspos kredensial/URL upstream)
   ▼
Meitrack MS06 Production Server (OpenAPI + Web API)
```

## Cara Menjalankan

1. Salin `.env.example` menjadi `.env` dan sesuaikan konfigurasi:
   ```env
   MS06_BASE_URL=https://msd.snctechnologies.com:37495
   MS06_STRICT_SSL=false
   PORT=4000
   ```
2. Install dependency & build frontend:
   ```bash
   npm install
   npm run install:web
   npm run build:web
   ```
3. Jalankan server (menyajikan API + Web Dashboard sekaligus di port `4000`):
   ```bash
   npm start
   ```
4. Buka **`http://localhost:4000`** lalu login menggunakan akun masing-masing.

### Perintah Pengembangan & Testing
- Build ulang frontend: `npm run build:web`
- Dev server frontend (hot reload + proxy `/api` ke `:4000`): `npm run dev:web`
- Jalankan seluruh unit & integration test (21 suite / 100 skenario): `npm test`

## Dokumentasi Proyek
- [DEPLOYMENT_PHASE_DEV.md](./DEPLOYMENT_PHASE_DEV.md) — Laporan & panduan deployment server staging/dev aktual di **Proxmox VE** (`https://dashboard.msd.snctechnologies.com`, Ubuntu 26.04 LTS, 8 GB RAM, Nginx + Let's Encrypt HTTPS, PM2 `2G`)
- [SERVER_OPERATIONS_LINUX.md](./SERVER_OPERATIONS_LINUX.md) — Runbook pengecekan service (`PM2`, `systemd`, `UFW`, log, health check, RAM/disk) & troubleshooting harian di server Linux
- [DEPLOYMENT_PRODUCTION.md](./DEPLOYMENT_PRODUCTION.md) — Panduan deployment production langkah-demi-langkah (**Ubuntu LTS + Proxmox VE + PM2 + Nginx + Let's Encrypt HTTPS**) + template di [`deploy/`](./deploy/)
- [PRD.md](./PRD.md) — *Product Requirements Document* (spesifikasi produk, *domain invariants*, `FR-01..FR-14`, `NFR-01..NFR-06`, & *Acceptance Criteria* baseline v2.13)
- [design-system/minesafedrive/MASTER.md](./design-system/minesafedrive/MASTER.md) — *Design System Master* (token warna semantik, tipografi, kontras WCAG 2.2 AA, & checklist pra-rilis berbasis skill `.agents/skills/ui-ux-pro-max/`)
- [DATA_DICTIONARY_AND_FORMULAS.md](./DATA_DICTIONARY_AND_FORMULAS.md) — Kamus Data, *Data Lineage*, & Rumus Perhitungan lengkap untuk setiap KPI, grafik, tabel, status, dan CSV di seluruh platform
- [DEVELOPER_DOCUMENTATION.md](./DEVELOPER_DOCUMENTATION.md) — Dokumentasi handover teknis lengkap (arsitektur, ERD, referensi API, `.env`, checklist deployment, & sizing server)
- [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md) — *Architecture Decision Records* (ADR-001 s.d. ADR-018: *reasoning* & *trade-off* keputusan teknis/operasional)
- [CHANGELOG.md](./CHANGELOG.md) — Riwayat perubahan setiap rilis (*Keep a Changelog*)
