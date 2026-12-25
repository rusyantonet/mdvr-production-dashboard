'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function readNum(key, fallback, min = -Infinity, max = Infinity) {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function readCsvList(key, defaultCsv = '') {
  const raw = process.env[key] !== undefined ? String(process.env[key]) : defaultCsv;
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function readOriginList(key, defaultCsv = '') {
  const raw = process.env[key] !== undefined ? String(process.env[key]) : defaultCsv;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s && s !== '*');
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

const config = {
  ROOT_DIR,
  PORT: readNum('PORT', 4000, 1, 65535),
  HOST: process.env.HOST || '0.0.0.0',

  // HTTP Security: Strict CORS Origin Whitelist & Trusted Reverse Proxies
  ALLOWED_ORIGINS: readOriginList('ALLOWED_ORIGINS', ''),
  TRUSTED_PROXIES: readCsvList('TRUSTED_PROXIES', '127.0.0.1,::1'),

  // Upstream Meitrack MS06
  MS06_BASE_URL: process.env.MS06_BASE_URL || 'https://msd.snctechnologies.com:37495',
  MS06_DVR_WS_URL: String(process.env.MS06_DVR_WS_URL || '').trim(),
  // Default aman true; set MS06_STRICT_SSL=false secara eksplisit hanya bila sertifikat self-signed belum dipasangi CA
  MS06_STRICT_SSL: process.env.MS06_STRICT_SSL !== 'false',
  // Opsional: path file PEM CA certificate internal untuk pinning TLS MS06 saat MS06_STRICT_SSL=true
  MS06_CA_CERT_PATH: process.env.MS06_CA_CERT_PATH ? path.resolve(process.env.MS06_CA_CERT_PATH) : '',
  // Sub-akun teknis/service (mis. ftpadmin) yang disembunyikan dari daftar/badge Akun Pemilik
  MS06_IGNORED_OWNER_ACCOUNTS: readCsvList('MS06_IGNORED_OWNER_ACCOUNTS', 'ftpadmin'),
  MS06_LOGIN_TIMEOUT_MS: readNum('MS06_LOGIN_TIMEOUT_MS', 10000, 3000, 60000),
  MS06_LOGIN_MAX_RETRIES: readNum('MS06_LOGIN_MAX_RETRIES', 3, 1, 5),

  // Polling, Session & Operational Analytics Rules
  POLL_INTERVAL_MS: readNum('POLL_INTERVAL_MS', 15000, 5000, 300000),
  ONLINE_THRESHOLD_MS: readNum('ONLINE_THRESHOLD_MS', 300000, 15000, 3600000),
  // AUTH-03 & AUTH-04: Pisahkan Absolute Max Session Lifetime vs Idle Timeout & cap sesi in-memory
  SESSION_TTL_MS: readNum('SESSION_TTL_MS', 12 * 60 * 60 * 1000, 60000),
  SESSION_IDLE_TTL_MS: readNum('SESSION_IDLE_TTL_MS', 4 * 60 * 60 * 1000, 60000),
  SESSION_MAX_PER_ACCOUNT: readNum('SESSION_MAX_PER_ACCOUNT', 10, 1, 100),
  SESSION_MAX_TOTAL: readNum('SESSION_MAX_TOTAL', 500, 10, 10000),
  TIMEZONE_OFFSET_HOURS: readNum('TIMEZONE_OFFSET_HOURS', 8, -12, 14),
  SHIFT_DAY_START_HOUR: readNum('SHIFT_DAY_START_HOUR', 6, 0, 23),
  SHIFT_NIGHT_START_HOUR: readNum('SHIFT_NIGHT_START_HOUR', 18, 0, 23),
  FATIGUE_ESCALATION_WINDOW_MIN: readNum('FATIGUE_ESCALATION_WINDOW_MIN', 30, 5, 1440),
  FATIGUE_ESCALATION_THRESHOLD: readNum('FATIGUE_ESCALATION_THRESHOLD', 2, 1, 100),

  // Historical Report Range & Query Cache Guardrails (> 7 Hari Auto-Chunking)
  REPORT_MAX_RANGE_DAYS: readNum('REPORT_MAX_RANGE_DAYS', 31, 1, 365),
  MS06_HISTORY_CHUNK_DAYS: readNum('MS06_HISTORY_CHUNK_DAYS', 6, 1, 7),
  MS06_HISTORY_CONCURRENCY: readNum('MS06_HISTORY_CONCURRENCY', 2, 1, 4),
  MS06_HISTORY_TIMEOUT_MS: readNum('MS06_HISTORY_TIMEOUT_MS', 45000, 10000, 120000),
  // API-01 / API-02 / API-03: Optimasi polling Live & batching validasi MS06
  MS06_HISTORY_ALARM_TYPES_FILTER: process.env.MS06_HISTORY_ALARM_TYPES_FILTER !== 'false',
  LIVE_INCREMENTAL_WINDOW_MIN: readNum('LIVE_INCREMENTAL_WINDOW_MIN', 15, 5, 120),
  LIVE_FULL_RECONCILE_INTERVAL_MS: readNum('LIVE_FULL_RECONCILE_INTERVAL_MS', 30 * 60 * 1000, 60000, 6 * 3600 * 1000),
  OPENAPI_LAST_LOC_INTERVAL_MS: readNum('OPENAPI_LAST_LOC_INTERVAL_MS', 120000, 15000, 600000),
  MS06_VALIDATION_IMEI_BATCH_SIZE: readNum('MS06_VALIDATION_IMEI_BATCH_SIZE', 30, 5, 100),
  MS06_TRIP_CHUNK_DAYS: readNum('MS06_TRIP_CHUNK_DAYS', 2, 1, 6),
  MS06_TRIP_CONCURRENCY: readNum('MS06_TRIP_CONCURRENCY', 2, 1, 4),
  MS06_TRIP_TIMEOUT_MS: readNum('MS06_TRIP_TIMEOUT_MS', 60000, 15000, 180000),
  MS06_TRIP_DETAIL_LIMIT: readNum('MS06_TRIP_DETAIL_LIMIT', 1, 1, 100),
  MS06_TRIP_IMEI_BATCH_SIZE: readNum('MS06_TRIP_IMEI_BATCH_SIZE', 30, 5, 100),
  TRIP_DAILY_CACHE_RETENTION_DAYS: readNum('TRIP_DAILY_CACHE_RETENTION_DAYS', 45, 7, 180),
  MS06_GEOFENCE_CHUNK_DAYS: readNum('MS06_GEOFENCE_CHUNK_DAYS', 6, 1, 7),
  MS06_GEOFENCE_CONCURRENCY: readNum('MS06_GEOFENCE_CONCURRENCY', 2, 1, 4),
  MS06_GEOFENCE_TIMEOUT_MS: readNum('MS06_GEOFENCE_TIMEOUT_MS', 45000, 15000, 180000),
  MS06_GEOFENCE_DETAIL_LIMIT: readNum('MS06_GEOFENCE_DETAIL_LIMIT', 500, 20, 5000),
  MS06_GEOFENCE_IMEI_BATCH_SIZE: readNum('MS06_GEOFENCE_IMEI_BATCH_SIZE', 30, 5, 100),
  HISTORY_TRACK_MAX_RANGE_HOURS: readNum('HISTORY_TRACK_MAX_RANGE_HOURS', 24, 1, 168),
  MS06_HISTORY_TRACK_PAGE_SIZE: readNum('MS06_HISTORY_TRACK_PAGE_SIZE', 5000, 100, 10000),
  MS06_HISTORY_TRACK_MAX_PAGES: readNum('MS06_HISTORY_TRACK_MAX_PAGES', 120, 1, 200),
  MS06_HISTORY_TRACK_CONCURRENCY: readNum('MS06_HISTORY_TRACK_CONCURRENCY', 2, 1, 6),
  MS06_HISTORY_TRACK_TIMEOUT_MS: readNum('MS06_HISTORY_TRACK_TIMEOUT_MS', 45000, 10000, 120000),
  HISTORY_TRACK_MAX_RENDER_POINTS: readNum('HISTORY_TRACK_MAX_RENDER_POINTS', 3000, 500, 15000),
  HISTORY_TRACK_CACHE_MAX_ENTRIES: readNum('HISTORY_TRACK_CACHE_MAX_ENTRIES', 10, 1, 50),
  QUERY_CACHE_TTL_MS: readNum('QUERY_CACHE_TTL_MS', 120000, 10000, 600000),
  QUERY_CACHE_MAX_ENTRIES: readNum('QUERY_CACHE_MAX_ENTRIES', 10, 1, 50),
  QUERY_CACHE_MAX_TOTAL_ALARMS: readNum('QUERY_CACHE_MAX_TOTAL_ALARMS', 100000, 5000, 500000),

  // Storage & Static Paths
  DB_PATH: path.resolve(process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'workflow.db')),
  WORKFLOW_RETENTION_DAYS: readNum('WORKFLOW_RETENTION_DAYS', 180, 7, 3650),
  MEDIA_CACHE_DIR: path.resolve(process.env.MEDIA_CACHE_DIR || path.join(ROOT_DIR, 'cache', 'media')),
  CUSTOM_MAPS_DIR: path.resolve(process.env.CUSTOM_MAPS_DIR || path.join(ROOT_DIR, 'data', 'custom-maps')),
  CUSTOM_MAP_TILES_DIR: path.resolve(
    process.env.CUSTOM_MAP_TILES_DIR || path.join(ROOT_DIR, 'cache', 'map-tiles')
  ),
  CUSTOM_MAP_MAX_FILE_BYTES: readNum('CUSTOM_MAP_MAX_FILE_MB', 2048, 10, 10240) * 1024 * 1024,
  CUSTOM_MAP_CHUNK_BYTES: 8 * 1024 * 1024, // 8 MB per chunk (aman melewati Cloudflare Tunnel 100MB limit)
  CUSTOM_MAP_MAX_PENDING_PER_USER: readNum('CUSTOM_MAP_MAX_PENDING_PER_USER', 3, 1, 20),
  CUSTOM_MAP_PENDING_TTL_MS: readNum('CUSTOM_MAP_PENDING_TTL_MS', 30 * 60 * 1000, 60000, 2 * 60 * 60 * 1000),
  CUSTOM_MAP_TILE_CACHE_MAX_MB: readNum('CUSTOM_MAP_TILE_CACHE_MAX_MB', 1024, 64, 51200),
  CUSTOM_MAP_TILE_CACHE_MAX_FILES: readNum('CUSTOM_MAP_TILE_CACHE_MAX_FILES', 25000, 1000, 500000),
  CUSTOM_MAP_MAX_CONCURRENT_RENDERS: readNum('CUSTOM_MAP_MAX_CONCURRENT_RENDERS', 4, 1, 16),
  CARTO_API_KEY: String(process.env.CARTO_API_KEY || '').trim(),
  WEB_DIST_DIR: path.resolve(process.env.WEB_DIST_DIR || path.join(ROOT_DIR, 'web', 'dist')),
  CUSTOM_SOUNDS_DIR: path.resolve(
    process.env.CUSTOM_SOUNDS_DIR || path.join(ROOT_DIR, 'web', 'public', 'sounds')
  ),

  // FFmpeg Transcoding Guards
  FFMPEG_MAX_CONCURRENT: readNum('FFMPEG_MAX_CONCURRENT', 2, 1, 8),
  FFMPEG_TIMEOUT_MS: readNum('FFMPEG_TIMEOUT_MS', 60000, 10000, 300000),

  // Live Video Streaming Guards (Zero-Transcode WS Proxy + Single-Flight Sharing + Compat MJPEG)
  LIVE_STREAM_MAX_CONCURRENT: readNum('LIVE_STREAM_MAX_CONCURRENT', 32, 1, 64),
  LIVE_STREAM_MAX_PER_ACCOUNT: readNum('LIVE_STREAM_MAX_PER_ACCOUNT', 16, 1, 32),
  LIVE_STREAM_MAX_VIEWERS_PER_STREAM: readNum('LIVE_STREAM_MAX_VIEWERS_PER_STREAM', 10, 1, 50),
  LIVE_STREAM_MAX_COMPAT_FFMPEG: readNum('LIVE_STREAM_MAX_COMPAT_FFMPEG', 2, 1, 8),
  LIVE_STREAM_GRACE_CLOSE_MS: readNum('LIVE_STREAM_GRACE_CLOSE_MS', 2000, 0, 15000),
  LIVE_STREAM_STALL_TIMEOUT_MS: readNum('LIVE_STREAM_STALL_TIMEOUT_MS', 20000, 5000, 60000),

  // Generic Outbound Webhook Notifier (MineSafeDrive -> n8n / Make / Custom Webhook -> WAHA/WhatsApp)
  WEBHOOK_ENABLED: process.env.WEBHOOK_ENABLED !== 'false',
  WEBHOOK_TIMEOUT_MS: readNum('WEBHOOK_TIMEOUT_MS', 10000, 2000, 30000),
  WEBHOOK_MAX_RETRIES: readNum('WEBHOOK_MAX_RETRIES', 2, 0, 5),
  WEBHOOK_MAX_QUEUE: readNum('WEBHOOK_MAX_QUEUE', 100, 10, 1000),
  WEBHOOK_SEND_DELAY_MS: readNum('WEBHOOK_SEND_DELAY_MS', 500, 0, 10000),
  WEBHOOK_SNAPSHOT_WAIT_MS: readNum('WEBHOOK_SNAPSHOT_WAIT_MS', 8000, 0, 20000),
  WEBHOOK_MAX_SNAPSHOT_BYTES: readNum('WEBHOOK_MAX_SNAPSHOT_BYTES', 2 * 1024 * 1024, 65536, 10 * 1024 * 1024),
  WEBHOOK_ALLOW_PRIVATE_URLS: process.env.WEBHOOK_ALLOW_PRIVATE_URLS !== 'false',

  // Anti-DDoS & Brute-Force Login Shield
  LOGIN_TRUST_PROXY: process.env.LOGIN_TRUST_PROXY !== 'false',
  LOGIN_IP_WINDOW_MS: readNum('LOGIN_IP_WINDOW_MS', 60 * 1000, 5000),
  LOGIN_IP_MAX_REQUESTS: readNum('LOGIN_IP_MAX_REQUESTS', 10, 1),
  LOGIN_GLOBAL_WINDOW_MS: readNum('LOGIN_GLOBAL_WINDOW_MS', 60 * 1000, 5000),
  LOGIN_GLOBAL_MAX_REQUESTS: readNum('LOGIN_GLOBAL_MAX_REQUESTS', 60, 5),
  LOGIN_MAX_CONCURRENT_PER_IP: readNum('LOGIN_MAX_CONCURRENT_PER_IP', 3, 1),
  LOGIN_MAX_CONCURRENT_GLOBAL: readNum('LOGIN_MAX_CONCURRENT_GLOBAL', 20, 2),
  LOGIN_FAILURE_WINDOW_MS: readNum('LOGIN_FAILURE_WINDOW_MS', 15 * 60 * 1000, 30000),
  LOGIN_MAX_ACCOUNT_FAILURES: readNum('LOGIN_MAX_ACCOUNT_FAILURES', 5, 2),
  LOGIN_MAX_IP_FAILURES: readNum('LOGIN_MAX_IP_FAILURES', 12, 5),

  // Structured Logging
  LOG_LEVEL: String(process.env.LOG_LEVEL || 'info').trim().toLowerCase(),
  LOG_FORMAT: String(process.env.LOG_FORMAT || 'pretty').trim().toLowerCase(),
  LOG_DIR: process.env.LOG_DIR ? path.resolve(process.env.LOG_DIR) : '',

  // Production Async LRU Media Cache Pruner (menggantikan [DEV ONLY] cleanup)
  MEDIA_CACHE_MAX_MB: readNum('MEDIA_CACHE_MAX_MB', 1024, 64, 51200),
  MEDIA_CACHE_MAX_FILES: readNum('MEDIA_CACHE_MAX_FILES', 10000, 100, 500000),
  MEDIA_CACHE_PRUNE_INTERVAL_MS: readNum('MEDIA_CACHE_PRUNE_INTERVAL_MS', 30 * 60 * 1000, 60000),

  // Per-Session Rate Limiter untuk endpoint berat (sync, bulk-validate, upload/init, transcode)
  SESSION_HEAVY_ACTION_WINDOW_MS: readNum('SESSION_HEAVY_ACTION_WINDOW_MS', 60 * 1000, 5000, 600000),
  SESSION_HEAVY_ACTION_MAX: readNum('SESSION_HEAVY_ACTION_MAX', 20, 2, 200),
};

function ensureRuntimeDirs() {
  fs.mkdirSync(config.MEDIA_CACHE_DIR, { recursive: true });
  fs.mkdirSync(config.CUSTOM_MAPS_DIR, { recursive: true });
  fs.mkdirSync(config.CUSTOM_MAP_TILES_DIR, { recursive: true });
  fs.mkdirSync(config.CUSTOM_SOUNDS_DIR, { recursive: true });
  if (config.LOG_DIR) {
    fs.mkdirSync(config.LOG_DIR, { recursive: true });
  }
}

module.exports = {
  config,
  loadDotEnv,
  ensureRuntimeDirs,
};
