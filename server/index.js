'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const {
  Ms06Client,
  normalizeAlarm,
  normalizeDevice,
  isAllowedAlarmCategory,
  isFatigueAlarmCode,
  isSevereFatigueCode,
} = require('./ms06Client');
const { WorkflowDb } = require('./workflowDb');
const {
  SessionManager,
  isSecureRequest,
  buildSessionCookie,
  buildClearCookie,
} = require('./sessionManager');
const { CustomMapEngine, TRANSPARENT_TILE_PNG, sanitizePathSegment } = require('./customMapEngine');
const { LoginRateLimiter } = require('./loginRateLimiter');
// [DEV ONLY] Hapus import & pemanggilan ini saat tahap deployment
const { startDevMediaCacheCleanup } = require('./devMediaCacheCleanup');

const ROOT_DIR = path.resolve(__dirname, '..');

// Load .env lokal tanpa dependency eksternal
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

loadDotEnv(path.join(ROOT_DIR, '.env'));

const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '0.0.0.0';
const MS06_BASE_URL = process.env.MS06_BASE_URL || 'https://msd.snctechnologies.com:37495';
const MS06_STRICT_SSL = process.env.MS06_STRICT_SSL === 'true';
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 15000);
const ONLINE_THRESHOLD_MS = Number(process.env.ONLINE_THRESHOLD_MS || 300000);
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 12 * 60 * 60 * 1000);
const TIMEZONE_OFFSET_HOURS = Number(process.env.TIMEZONE_OFFSET_HOURS || 8);
const SHIFT_DAY_START_HOUR = Number(process.env.SHIFT_DAY_START_HOUR || 6);
const SHIFT_NIGHT_START_HOUR = Number(process.env.SHIFT_NIGHT_START_HOUR || 18);
const FATIGUE_ESCALATION_WINDOW_MIN = Number(process.env.FATIGUE_ESCALATION_WINDOW_MIN || 30);
const FATIGUE_ESCALATION_THRESHOLD = Number(process.env.FATIGUE_ESCALATION_THRESHOLD || 2);
const MEDIA_CACHE_DIR = path.resolve(process.env.MEDIA_CACHE_DIR || path.join(ROOT_DIR, 'cache', 'media'));
// [DEV ONLY] Auto-cleanup cache media selama tahap development (hapus saat deployment)
const MEDIA_CACHE_CLEANUP_ENABLED = process.env.MEDIA_CACHE_CLEANUP_ENABLED !== 'false';
const MEDIA_CACHE_MAX_AGE_DAYS = Number(process.env.MEDIA_CACHE_MAX_AGE_DAYS || 1);
const MEDIA_CACHE_CLEANUP_INTERVAL_MS = Number(process.env.MEDIA_CACHE_CLEANUP_INTERVAL_MS || 60 * 60 * 1000);
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'workflow.db'));
const CUSTOM_MAPS_DIR = path.resolve(process.env.CUSTOM_MAPS_DIR || path.join(ROOT_DIR, 'data', 'custom-maps'));
const CUSTOM_MAP_TILES_DIR = path.resolve(
  process.env.CUSTOM_MAP_TILES_DIR || path.join(ROOT_DIR, 'cache', 'map-tiles')
);
const CUSTOM_MAP_MAX_FILE_BYTES = Number(process.env.CUSTOM_MAP_MAX_FILE_MB || 2048) * 1024 * 1024;
const CUSTOM_MAP_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per chunk (aman melewati Cloudflare Tunnel 100MB limit)
const WEB_DIST_DIR = path.resolve(process.env.WEB_DIST_DIR || path.join(ROOT_DIR, 'web', 'dist'));
const CUSTOM_SOUNDS_DIR = path.resolve(
  process.env.CUSTOM_SOUNDS_DIR || path.join(ROOT_DIR, 'web', 'public', 'sounds')
);
const LOGIN_TRUST_PROXY = process.env.LOGIN_TRUST_PROXY !== 'false';
const LOGIN_IP_WINDOW_MS = Number(process.env.LOGIN_IP_WINDOW_MS || 60 * 1000);
const LOGIN_IP_MAX_REQUESTS = Number(process.env.LOGIN_IP_MAX_REQUESTS || 10);
const LOGIN_GLOBAL_WINDOW_MS = Number(process.env.LOGIN_GLOBAL_WINDOW_MS || 60 * 1000);
const LOGIN_GLOBAL_MAX_REQUESTS = Number(process.env.LOGIN_GLOBAL_MAX_REQUESTS || 60);
const LOGIN_MAX_CONCURRENT_PER_IP = Number(process.env.LOGIN_MAX_CONCURRENT_PER_IP || 3);
const LOGIN_MAX_CONCURRENT_GLOBAL = Number(process.env.LOGIN_MAX_CONCURRENT_GLOBAL || 20);
const LOGIN_FAILURE_WINDOW_MS = Number(process.env.LOGIN_FAILURE_WINDOW_MS || 15 * 60 * 1000);
const LOGIN_MAX_ACCOUNT_FAILURES = Number(process.env.LOGIN_MAX_ACCOUNT_FAILURES || 5);
const LOGIN_MAX_IP_FAILURES = Number(process.env.LOGIN_MAX_IP_FAILURES || 12);

fs.mkdirSync(MEDIA_CACHE_DIR, { recursive: true });
fs.mkdirSync(CUSTOM_MAPS_DIR, { recursive: true });
fs.mkdirSync(CUSTOM_MAP_TILES_DIR, { recursive: true });
fs.mkdirSync(CUSTOM_SOUNDS_DIR, { recursive: true });

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.m4a']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.woff2': 'font/woff2',
};

function getLocalIPv4s() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) {
        out.push({ interface: name, address: item.address });
      }
    }
  }
  return out;
}

function corsHeaders(reqOrExtra = {}, maybeExtra) {
  const isReq = reqOrExtra && typeof reqOrExtra === 'object' && 'headers' in reqOrExtra;
  const req = isReq ? reqOrExtra : null;
  const extra = isReq ? maybeExtra || {} : reqOrExtra || {};
  const origin = req?.headers?.origin;
  const base = origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        Vary: 'Origin',
      }
    : { 'Access-Control-Allow-Origin': '*' };
  return {
    ...base,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    ...extra,
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}, req = null) {
  res.writeHead(
    statusCode,
    corsHeaders(req, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders })
  );
  res.end(JSON.stringify(payload));
}

function isValidImageBuffer(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return false;
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8;
  }
  if (ext === '.png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  return true;
}

function isValidCachedImageFile(filePath, ext) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size < 32) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(32);
      const read = fs.readSync(fd, head, 0, 32, 0);
      return isValidImageBuffer(head.subarray(0, read), ext);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function readJsonBody(req, maxBytes = 64 * 1024, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    let timer = null;

    const fail = (message, statusCode) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const err = new Error(message);
      if (statusCode) err.statusCode = statusCode;
      reject(err);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        fail('REQUEST_TIMEOUT', 408);
        try {
          req.destroy();
        } catch (_) {}
      }, timeoutMs);
    }

    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > maxBytes) {
        fail('PAYLOAD_TOO_LARGE', 413);
        try {
          req.destroy();
        } catch (_) {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('INVALID_JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });
  });
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildAlarmsCsv(alarms) {
  const header = [
    'Alarm Key',
    'Occurred Time (UTC)',
    'Received Time (UTC)',
    'Unit Name',
    'IMEI',
    'Event Code',
    'Event Name',
    'Category',
    'Severity',
    'Status',
    'Validation',
    'MS06 Synced At',
    'Latitude',
    'Longitude',
    'Google Maps',
    'Speed (km/h)',
    'Signal',
    'Network',
    'Snapshot File',
    'Video File',
    'Acknowledged By',
    'Acknowledged At',
    'Notes',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const a of alarms) {
    const maps =
      a.latitude !== null && a.longitude !== null
        ? `https://www.google.com/maps?q=${a.latitude},${a.longitude}`
        : '';
    lines.push(
      [
        a.alarmKey,
        a.occurredAt,
        a.receivedAt,
        a.trackerName,
        a.imei,
        a.eventCode,
        a.eventName,
        a.category,
        a.severity,
        a.status,
        a.validation === 'true_alarm'
          ? 'TRUE_ALARM'
          : a.validation === 'false_alarm'
          ? 'FALSE_ALARM'
          : 'UNVALIDATED',
        a.ms06SyncedAt || '',
        a.latitude ?? '',
        a.longitude ?? '',
        maps,
        a.speedKmh ?? '',
        a.gsmSignal ?? '',
        a.networkType || '',
        a.media?.snapshotFile || '',
        a.media?.videoFile || '',
        a.acknowledgedBy || '',
        a.acknowledgedAt || '',
        a.notes || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function runProcess(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString().slice(-2000)));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${bin} exit ${code}: ${stderr.slice(-200)}`));
    });
  });
}

async function transcodeForBrowser(inputPath, outputPath) {
  if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) return true;
  // Cek jika sudah H.264 MP4
  if (inputPath.toLowerCase().endsWith('.mp4')) {
    try {
      const codec = (
        await runProcess('ffprobe', [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=codec_name',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          inputPath,
        ])
      ).toLowerCase();
      if (codec === 'h264') return false;
    } catch (_) {}
  }

  for (const extraArgs of [[], ['-f', 'h264']]) {
    try {
      await runProcess('ffmpeg', [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...extraArgs,
        '-i',
        inputPath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        outputPath,
      ]);
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) return true;
    } catch (_) {
      try {
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      } catch (_) {}
    }
  }
  return false;
}

function pipeFileSafe(filePath, res, streamOpts = undefined) {
  const rs = fs.createReadStream(filePath, streamOpts);
  rs.on('error', (err) => {
    console.error('[STREAM ERROR]', filePath, err.message);
    if (!res.headersSent) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'File tidak ditemukan atau sedang diperbarui' }));
    } else {
      res.destroy();
    }
  });
  res.on('close', () => {
    if (!rs.destroyed) rs.destroy();
  });
  rs.pipe(res);
}

function streamFileWithRange(req, res, filePath, contentType, downloadFilename = null) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return sendJson(res, 404, { error: 'File tidak ditemukan' }, { 'Cache-Control': 'no-store' }, req);
  }
  const totalSize = stat.size;
  const headers = corsHeaders(req, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400',
  });
  if (downloadFilename) {
    const safeName = String(downloadFilename).replace(/["\r\n]/g, '_');
    headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
  }

  const range = req.headers.range;
  if (range && !downloadFilename) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
      if (start >= totalSize || end < start) {
        res.writeHead(416, corsHeaders(req, { 'Content-Range': `bytes */${totalSize}` }));
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': end - start + 1,
      });
      pipeFileSafe(filePath, res, { start, end });
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': totalSize });
  pipeFileSafe(filePath, res);
}

function getLocalHour(isoStr, offsetHours = TIMEZONE_OFFSET_HOURS) {
  if (!isoStr) return null;
  const ms = new Date(isoStr).getTime();
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + offsetHours * 3600 * 1000);
  return local.getUTCHours();
}

function getLocalDateKey(dateInput, offsetHours = TIMEZONE_OFFSET_HOURS) {
  if (!dateInput) return null;
  const ms = dateInput instanceof Date ? dateInput.getTime() : new Date(dateInput).getTime();
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + offsetHours * 3600 * 1000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getShiftForHour(hour) {
  return hour >= SHIFT_DAY_START_HOUR && hour < SHIFT_NIGHT_START_HOUR ? 'day' : 'night';
}

function padHourLabel(h) {
  return `${String(h).padStart(2, '0')}:00`;
}

function computeFatigueEscalations(alarms, devices = [], nowMs = Date.now()) {
  const windowMs = FATIGUE_ESCALATION_WINDOW_MIN * 60 * 1000;
  const cutoff = nowMs - windowMs;
  const deviceByImei = new Map(devices.map((d) => [d.imei, d]));
  const grouped = new Map();

  for (const a of alarms) {
    if (a.validation === 'false_alarm') continue;
    if (!isFatigueAlarmCode(a.eventCode)) continue;
    const occurredMs = new Date(a.occurredAt).getTime();
    if (Number.isNaN(occurredMs) || occurredMs < cutoff) continue;

    let g = grouped.get(a.imei);
    if (!g) {
      const dev = deviceByImei.get(a.imei);
      g = {
        imei: a.imei,
        trackerName: a.trackerName || dev?.trackerName || `MDVR-${String(a.imei).slice(-4)}`,
        countInWindow: 0,
        severeCount: 0,
        trueCount: 0,
        latestMs: 0,
        latestAt: a.occurredAt,
        latestEventName: a.eventName,
        speedKmh: dev?.speedKmh ?? a.speedKmh ?? 0,
        events: new Map(),
      };
      grouped.set(a.imei, g);
    }
    g.countInWindow++;
    if (isSevereFatigueCode(a.eventCode)) g.severeCount++;
    if (a.validation === 'true_alarm') g.trueCount++;
    if (occurredMs >= g.latestMs) {
      g.latestMs = occurredMs;
      g.latestAt = a.occurredAt;
      g.latestEventName = a.eventName;
      if (typeof a.speedKmh === 'number') g.speedKmh = a.speedKmh;
    }
    g.events.set(a.eventName, (g.events.get(a.eventName) || 0) + 1);
  }

  const escalations = [];
  for (const g of grouped.values()) {
    // Escalation aktif jika 1 unit mengalami >= 2 kejadian Fatigue (#657 / #673) dalam 30 menit
    if (g.countInWindow < FATIGUE_ESCALATION_THRESHOLD) continue;

    const riskLevel = 'critical';
    const breakdown = Array.from(g.events.entries())
      .map(([eventName, count]) => ({ eventName, count }))
      .sort((a, b) => b.count - a.count);

    escalations.push({
      imei: g.imei,
      trackerName: g.trackerName,
      riskLevel,
      countInWindow: g.countInWindow,
      severeCount: g.severeCount,
      trueCount: g.trueCount,
      windowMin: FATIGUE_ESCALATION_WINDOW_MIN,
      threshold: FATIGUE_ESCALATION_THRESHOLD,
      latestAt: g.latestAt,
      latestEventName: g.latestEventName,
      speedKmh: g.speedKmh,
      breakdown,
      recommendation: 'SEGERA HUBUNGI DRIVER & INSTRUKSIKAN BERHENTI ISTIRAHAT',
    });
  }

  return escalations.sort((a, b) => {
    if (a.riskLevel !== b.riskLevel) return a.riskLevel === 'critical' ? -1 : 1;
    if (b.countInWindow !== a.countInWindow) return b.countInWindow - a.countInWindow;
    return (b.latestAt || '').localeCompare(a.latestAt || '');
  });
}

function matchesValidationFilter(alarm, validation) {
  if (!validation) return true;
  if (validation === 'true_alarm') return alarm.validation === 'true_alarm';
  if (validation === 'false_alarm') return alarm.validation === 'false_alarm';
  if (validation === 'unvalidated') return !alarm.validation;
  return true;
}

function buildReportSummary(alarms, devices, { from, to, imei }) {
  const totalAlarms = alarms.length;
  let openAlarms = 0;
  let acknowledgedAlarms = 0;
  let resolvedAlarms = 0;
  let trueAlarms = 0;
  let falseAlarms = 0;
  let unvalidatedAlarms = 0;
  let criticalAlarms = 0;
  let highAlarms = 0;
  let mediumAlarms = 0;
  let lowAlarms = 0;
  let maxSpeedKmh = 0;

  const eventMap = new Map();
  const deviceMap = new Map();
  const bucketMap = new Map();
  const dailyMap = new Map();

  const createDailyBucket = (dateKey) => ({
    date: dateKey,
    total: 0,
    dms: 0,
    adasBsd: 0,
    overspeed: 0,
    critical: 0,
    trueAlarms: 0,
    falseAlarms: 0,
    unitSet: new Set(),
    speedSum: 0,
    speedCount: 0,
    movingSpeedSum: 0,
    movingSpeedCount: 0,
    maxSpeedKmh: 0,
    overspeedPeakKmh: 0,
  });

  // Pre-seed semua hari kalender (waktu lokal) dalam rentang [from..to] agar garis tren kontinu tanpa bolong
  const seedStartMs = from ? new Date(from).getTime() : Date.now() - 24 * 3600 * 1000;
  const seedEndMs = to ? new Date(to).getTime() : Date.now();
  if (!Number.isNaN(seedStartMs) && !Number.isNaN(seedEndMs) && seedEndMs >= seedStartMs) {
    const startKey = getLocalDateKey(seedStartMs, TIMEZONE_OFFSET_HOURS);
    const endKey = getLocalDateKey(seedEndMs, TIMEZONE_OFFSET_HOURS);
    if (startKey && endKey) {
      let cur = new Date(`${startKey}T00:00:00Z`).getTime();
      const endDayMs = new Date(`${endKey}T00:00:00Z`).getTime();
      let guard = 0;
      while (cur <= endDayMs && guard < 366) {
        const dKey = new Date(cur).toISOString().slice(0, 10);
        dailyMap.set(dKey, createDailyBucket(dKey));
        cur += 24 * 3600 * 1000;
        guard++;
      }
    }
  }
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: padHourLabel(hour),
    shift: getShiftForHour(hour),
    total: 0,
    fatigueCount: 0,
    adasBsdCount: 0,
    overspeedCount: 0,
    trueAlarms: 0,
    falseAlarms: 0,
    criticalAlarms: 0,
  }));
  const shiftStats = {
    day: { total: 0, fatigueCount: 0, trueAlarms: 0, falseAlarms: 0, criticalAlarms: 0 },
    night: { total: 0, fatigueCount: 0, trueAlarms: 0, falseAlarms: 0, criticalAlarms: 0 },
  };
  let drowsyWindowTotal = 0;
  let drowsyWindowFatigue = 0;
  let fleetMovingSpeedSum = 0;
  let fleetMovingSpeedCount = 0;
  let fleetAllSpeedSum = 0;
  let fleetAllSpeedCount = 0;
  let totalOverspeedEvents = 0;

  for (const d of devices) {
    if (imei && d.imei !== imei) continue;
    deviceMap.set(d.imei, {
      imei: d.imei,
      trackerName: d.trackerName,
      trackerType: d.trackerType,
      online: d.online,
      totalAlarms: 0,
      openAlarms: 0,
      criticalAlarms: 0,
      trueAlarms: 0,
      falseAlarms: 0,
      unvalidatedAlarms: 0,
      maxSpeedKmh: 0,
      speedSum: 0,
      speedCount: 0,
      movingSpeedSum: 0,
      movingSpeedCount: 0,
      overspeedCount: 0,
      maxOverspeedKmh: 0,
      eventCounts: new Map(),
    });
  }

  const fromMs = from ? new Date(from).getTime() : 0;
  const toMs = to ? new Date(to).getTime() : Date.now();
  const useHourly = fromMs > 0 ? (toMs - fromMs) / 3600000 <= 48 : true;
  const substrLen = useHourly ? 13 : 10;

  for (const a of alarms) {
    if (a.status === 'open') openAlarms++;
    else if (a.status === 'acknowledged') acknowledgedAlarms++;
    else if (a.status === 'resolved') resolvedAlarms++;

    if (a.validation === 'true_alarm') trueAlarms++;
    else if (a.validation === 'false_alarm') falseAlarms++;
    else unvalidatedAlarms++;

    if (a.severity === 'critical') criticalAlarms++;
    else if (a.severity === 'high') highAlarms++;
    else if (a.severity === 'medium') mediumAlarms++;
    else lowAlarms++;

    const spd = typeof a.speedKmh === 'number' && Number.isFinite(a.speedKmh) ? a.speedKmh : null;
    const isOverspeed = a.eventCode === 19 || a.category === 'OVERSPEED';
    if (spd !== null) {
      if (spd > maxSpeedKmh) maxSpeedKmh = spd;
      fleetAllSpeedSum += spd;
      fleetAllSpeedCount++;
      if (spd > 0) {
        fleetMovingSpeedSum += spd;
        fleetMovingSpeedCount++;
      }
    }
    if (isOverspeed) totalOverspeedEvents++;

    // Shift & 24-Hour Jam Rawan Kantuk Profile (WITA / UTC+offset)
    const localHour = getLocalHour(a.occurredAt, TIMEZONE_OFFSET_HOURS);
    if (localHour !== null && hourly[localHour]) {
      const slot = hourly[localHour];
      const sh = shiftStats[slot.shift];
      const isFatigue = isFatigueAlarmCode(a.eventCode) || a.category === 'DMS';

      slot.total++;
      sh.total++;
      if (isFatigue) {
        slot.fatigueCount++;
        sh.fatigueCount++;
      } else if (a.category === 'ADAS' || a.category === 'BSD') {
        slot.adasBsdCount++;
      } else if (a.category === 'OVERSPEED') {
        slot.overspeedCount++;
      }
      if (a.validation === 'true_alarm') {
        slot.trueAlarms++;
        sh.trueAlarms++;
      } else if (a.validation === 'false_alarm') {
        slot.falseAlarms++;
        sh.falseAlarms++;
      }
      if (a.severity === 'critical') {
        slot.criticalAlarms++;
        sh.criticalAlarms++;
      }
      if (localHour >= 0 && localHour <= 5) {
        drowsyWindowTotal++;
        if (isFatigue) drowsyWindowFatigue++;
      }
    }

    // By Event
    let ev = eventMap.get(a.eventCode);
    if (!ev) {
      ev = {
        eventCode: a.eventCode,
        eventName: a.eventName,
        category: a.category,
        severity: a.severity,
        count: 0,
        trueAlarms: 0,
        falseAlarms: 0,
        unvalidatedAlarms: 0,
      };
      eventMap.set(a.eventCode, ev);
    }
    ev.count++;
    if (a.validation === 'true_alarm') ev.trueAlarms++;
    else if (a.validation === 'false_alarm') ev.falseAlarms++;
    else ev.unvalidatedAlarms++;

    // Daily aggregate bucket (per hari waktu lokal, semua unit)
    const dayKey = getLocalDateKey(a.occurredAt, TIMEZONE_OFFSET_HOURS);
    if (dayKey) {
      let dBucket = dailyMap.get(dayKey);
      if (!dBucket) {
        dBucket = createDailyBucket(dayKey);
        dailyMap.set(dayKey, dBucket);
      }
      dBucket.total++;
      if (a.category === 'DMS') dBucket.dms++;
      else if (a.category === 'ADAS' || a.category === 'BSD') dBucket.adasBsd++;
      else if (a.category === 'OVERSPEED') dBucket.overspeed++;
      if (a.severity === 'critical') dBucket.critical++;
      if (a.validation === 'true_alarm') dBucket.trueAlarms++;
      else if (a.validation === 'false_alarm') dBucket.falseAlarms++;
      if (a.imei) dBucket.unitSet.add(a.imei);
      if (spd !== null) {
        dBucket.speedSum += spd;
        dBucket.speedCount++;
        if (spd > 0) {
          dBucket.movingSpeedSum += spd;
          dBucket.movingSpeedCount++;
        }
        if (spd > dBucket.maxSpeedKmh) dBucket.maxSpeedKmh = spd;
        if (isOverspeed && spd > dBucket.overspeedPeakKmh) dBucket.overspeedPeakKmh = spd;
      }
    }

    // Timeline bucket
    const rawKey = (a.occurredAt || '').slice(0, substrLen);
    if (rawKey) {
      const bucketKey = useHourly ? `${rawKey}:00Z` : rawKey;
      let b = bucketMap.get(bucketKey);
      if (!b) {
        b = { bucket: bucketKey, total: 0, critical: 0, high: 0, medium: 0, low: 0 };
        bucketMap.set(bucketKey, b);
      }
      b.total++;
      if (b[a.severity] !== undefined) b[a.severity]++;
    }

    // By Device
    let dv = deviceMap.get(a.imei);
    if (!dv) {
      dv = {
        imei: a.imei,
        trackerName: a.trackerName,
        trackerType: a.trackerType || 'MD600',
        online: false,
        totalAlarms: 0,
        openAlarms: 0,
        criticalAlarms: 0,
        trueAlarms: 0,
        falseAlarms: 0,
        unvalidatedAlarms: 0,
        maxSpeedKmh: 0,
        speedSum: 0,
        speedCount: 0,
        movingSpeedSum: 0,
        movingSpeedCount: 0,
        overspeedCount: 0,
        maxOverspeedKmh: 0,
        eventCounts: new Map(),
      };
      deviceMap.set(a.imei, dv);
    }
    dv.totalAlarms++;
    if (a.status === 'open') dv.openAlarms++;
    if (a.severity === 'critical') dv.criticalAlarms++;
    if (a.validation === 'true_alarm') dv.trueAlarms++;
    else if (a.validation === 'false_alarm') dv.falseAlarms++;
    else dv.unvalidatedAlarms++;
    if (spd !== null) {
      if (spd > dv.maxSpeedKmh) dv.maxSpeedKmh = spd;
      dv.speedSum += spd;
      dv.speedCount++;
      if (spd > 0) {
        dv.movingSpeedSum += spd;
        dv.movingSpeedCount++;
      }
      if (isOverspeed && spd > dv.maxOverspeedKmh) dv.maxOverspeedKmh = spd;
    }
    if (isOverspeed) dv.overspeedCount++;
    dv.eventCounts.set(a.eventName, (dv.eventCounts.get(a.eventName) || 0) + 1);
  }

  const byEvent = Array.from(eventMap.values())
    .sort((a, b) => b.count - a.count)
    .map((e) => ({
      ...e,
      percentage: totalAlarms > 0 ? Number(((e.count / totalAlarms) * 100).toFixed(1)) : 0,
    }));

  const timeline = Array.from(bucketMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));

  const dailyTrend = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      total: d.total,
      dms: d.dms,
      adasBsd: d.adasBsd,
      overspeed: d.overspeed,
      critical: d.critical,
      trueAlarms: d.trueAlarms,
      falseAlarms: d.falseAlarms,
      activeUnits: d.unitSet.size,
      avgSpeedKmh:
        d.movingSpeedCount > 0
          ? Number((d.movingSpeedSum / d.movingSpeedCount).toFixed(1))
          : d.speedCount > 0
          ? Number((d.speedSum / d.speedCount).toFixed(1))
          : 0,
      maxSpeedKmh: d.maxSpeedKmh,
      overspeedPeakKmh: d.overspeed > 0 ? d.overspeedPeakKmh || d.maxSpeedKmh : null,
    }));

  const speedByUnit = Array.from(deviceMap.values())
    .filter((d) => d.speedCount > 0 || d.maxSpeedKmh > 0 || d.overspeedCount > 0)
    .map((d) => {
      const avgSpeedKmh =
        d.movingSpeedCount > 0
          ? Number((d.movingSpeedSum / d.movingSpeedCount).toFixed(1))
          : d.speedCount > 0
          ? Number((d.speedSum / d.speedCount).toFixed(1))
          : d.maxSpeedKmh;
      return {
        imei: d.imei,
        trackerName: d.trackerName,
        avgSpeedKmh,
        maxSpeedKmh: d.maxSpeedKmh,
        overspeedCount: d.overspeedCount,
        overspeedPeakKmh: d.overspeedCount > 0 ? d.maxOverspeedKmh || d.maxSpeedKmh : null,
        hasOverspeed: d.overspeedCount > 0,
        sampleCount: d.speedCount,
      };
    })
    .sort((a, b) => {
      if (a.hasOverspeed !== b.hasOverspeed) return a.hasOverspeed ? -1 : 1;
      return b.avgSpeedKmh - a.avgSpeedKmh;
    });

  const fleetAvgSpeedKmh =
    fleetMovingSpeedCount > 0
      ? Number((fleetMovingSpeedSum / fleetMovingSpeedCount).toFixed(1))
      : fleetAllSpeedCount > 0
      ? Number((fleetAllSpeedSum / fleetAllSpeedCount).toFixed(1))
      : 0;

  const overspeedUnitsCount = speedByUnit.filter((u) => u.hasOverspeed).length;

  const byDevice = Array.from(deviceMap.values())
    .map((d) => {
      let topEvent = '-';
      let topCount = 0;
      for (const [name, cnt] of d.eventCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topEvent = name;
        }
      }
      return {
        imei: d.imei,
        trackerName: d.trackerName,
        trackerType: d.trackerType,
        online: d.online,
        totalAlarms: d.totalAlarms,
        openAlarms: d.openAlarms,
        criticalAlarms: d.criticalAlarms,
        trueAlarms: d.trueAlarms,
        falseAlarms: d.falseAlarms,
        unvalidatedAlarms: d.unvalidatedAlarms,
        topEvent,
        maxSpeedKmh: d.maxSpeedKmh,
      };
    })
    .sort((a, b) => b.totalAlarms - a.totalAlarms);

  const handled = acknowledgedAlarms + resolvedAlarms;
  const validatedTotal = trueAlarms + falseAlarms;
  const aiAccuracyPct =
    validatedTotal > 0 ? Number(((trueAlarms / validatedTotal) * 100).toFixed(1)) : null;
  const activeDevices = devices.filter((d) => d.online && (!imei || d.imei === imei)).length;

  const maxHourlyTotal = hourly.reduce((mx, h) => Math.max(mx, h.total), 0);
  const hourlyProfile = hourly.map((h) => ({
    ...h,
    intensity: maxHourlyTotal > 0 ? Number((h.total / maxHourlyTotal).toFixed(2)) : 0,
  }));

  let peakHour = null;
  let peakFatigueHour = null;
  for (const h of hourlyProfile) {
    if (h.total > 0 && (!peakHour || h.total > peakHour.total)) peakHour = h;
    if (h.fatigueCount > 0 && (!peakFatigueHour || h.fatigueCount > peakFatigueHour.fatigueCount)) {
      peakFatigueHour = h;
    }
  }

  const dayPct = totalAlarms > 0 ? Number(((shiftStats.day.total / totalAlarms) * 100).toFixed(1)) : 0;
  const nightPct = totalAlarms > 0 ? Number(((shiftStats.night.total / totalAlarms) * 100).toFixed(1)) : 0;
  const totalFatigueAll = shiftStats.day.fatigueCount + shiftStats.night.fatigueCount;

  return {
    range: { from, to, imei, granularity: useHourly ? 'hour' : 'day' },
    kpis: {
      totalAlarms,
      openAlarms,
      acknowledgedAlarms,
      resolvedAlarms,
      trueAlarms,
      falseAlarms,
      unvalidatedAlarms,
      aiAccuracyPct,
      criticalAlarms,
      handledRatePct: totalAlarms > 0 ? Number(((handled / totalAlarms) * 100).toFixed(1)) : null,
      activeDevices,
      totalDevices: imei ? 1 : devices.length,
      maxSpeedKmh,
      topViolation: byEvent[0] || null,
    },
    bySeverity: [
      { severity: 'critical', count: criticalAlarms },
      { severity: 'high', count: highAlarms },
      { severity: 'medium', count: mediumAlarms },
      { severity: 'low', count: lowAlarms },
    ],
    byStatus: { open: openAlarms, acknowledged: acknowledgedAlarms, resolved: resolvedAlarms },
    byValidation: {
      trueAlarms,
      falseAlarms,
      unvalidatedAlarms,
      aiAccuracyPct,
    },
    shiftAnalytics: {
      timezoneOffsetHours: TIMEZONE_OFFSET_HOURS,
      timezoneLabel: `UTC+${TIMEZONE_OFFSET_HOURS}`,
      dayShiftLabel: `Shift Siang (${padHourLabel(SHIFT_DAY_START_HOUR)}–${padHourLabel(SHIFT_NIGHT_START_HOUR)})`,
      nightShiftLabel: `Shift Malam (${padHourLabel(SHIFT_NIGHT_START_HOUR)}–${padHourLabel(SHIFT_DAY_START_HOUR)})`,
      day: { ...shiftStats.day, percentage: dayPct },
      night: { ...shiftStats.night, percentage: nightPct },
      peakHour,
      peakFatigueHour,
      drowsyWindow: {
        label: '00:00–05:59',
        total: drowsyWindowTotal,
        fatigueCount: drowsyWindowFatigue,
        fatigueSharePct:
          totalFatigueAll > 0 ? Number(((drowsyWindowFatigue / totalFatigueAll) * 100).toFixed(1)) : 0,
      },
    },
    hourlyProfile,
    dailyTrend,
    speedAnalytics: {
      fleetAvgSpeedKmh,
      fleetMaxSpeedKmh: maxSpeedKmh,
      totalOverspeedEvents,
      overspeedUnitsCount,
      byUnit: speedByUnit,
      daily: dailyTrend.map((d) => ({
        date: d.date,
        avgSpeedKmh: d.avgSpeedKmh,
        maxSpeedKmh: d.maxSpeedKmh,
        overspeedCount: d.overspeed,
        overspeedPeakKmh: d.overspeedPeakKmh,
      })),
    },
    byEvent,
    timeline,
    byDevice,
  };
}

class ProductionBridge extends EventEmitter {
  constructor(client, workflowDb) {
    super();
    this.client = client;
    this.workflowDb = workflowDb;
    this.startedAt = new Date();
    this.trackerMap = new Map();
    this.devices = [];
    this.recentAlarms = [];
    this.seenAlarmKeys = new Set();
    this.alarmMediaSig = new Map(); // alarmKey -> "snap|vid|readyAt"
    this.mediaReadyAt = new Map(); // "imei:file" -> ms timestamp
    this.mediaPrefetchAttempts = new Map(); // "imei:file" -> attempts count
    this.lastTrackersSyncAt = 0;
    this.lastValidationSyncAt = 0;
    this.initialPollDone = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.queryCache = new Map(); // key -> { ts, data }
    this.pollTimer = null;
    this.polling = false;
  }

  _buildAlarmSig(a) {
    return `${a.media?.snapshotFile || ''}|${a.media?.videoFile || ''}|${a.media?.readyAt || ''}|${a.validation || ''}|${a.notes || ''}`;
  }

  _pruneMemoryMaps(activeAlarms) {
    // Pertahankan key yang masih aktif di 24 jam terakhir agar memori tetap stabil 24/7
    const activeAlarmKeys = new Set(activeAlarms.map((a) => a.alarmKey));
    if (this.seenAlarmKeys.size > activeAlarmKeys.size + 500) {
      for (const k of this.seenAlarmKeys) {
        if (!activeAlarmKeys.has(k)) this.seenAlarmKeys.delete(k);
      }
    }
    if (this.alarmMediaSig.size > activeAlarmKeys.size + 500) {
      for (const k of this.alarmMediaSig.keys()) {
        if (!activeAlarmKeys.has(k)) this.alarmMediaSig.delete(k);
      }
    }
    const mediaCutoff = Date.now() - 48 * 3600 * 1000;
    if (this.mediaReadyAt.size > 1000) {
      for (const [k, ts] of this.mediaReadyAt.entries()) {
        if (ts < mediaCutoff) this.mediaReadyAt.delete(k);
      }
    }
  }

  async syncNow() {
    if (this.polling) return;
    this.polling = true;
    try {
      // 1. Fetch daftar tracker (refresh tiap 5 menit atau saat pertama kali)
      if (this.trackerMap.size === 0 || !this.lastTrackersSyncAt || Date.now() - this.lastTrackersSyncAt > 5 * 60 * 1000) {
        const trackers = await this.client.getTrackers();
        this.trackerMap = new Map(trackers.map((t) => [String(t.sn_imei_id), t]));
        this.lastTrackersSyncAt = Date.now();
      }

      const imeis = Array.from(this.trackerMap.keys());
      if (imeis.length === 0) return;

      // 2. Fetch LastLocation dari OpenAPI + status realtime Online/Offline asli dari Web MS06 (/Location/GetAllLastLocations)
      const [lastLocs, webLocs] = await Promise.all([
        this.client.getLastLocations(imeis),
        this.client.getAllWebLastLocations({ onlyOnline: false }).catch((err) => {
          console.error('[MS06 WEB LASTLOC WARN]', err.message);
          return [];
        }),
      ]);
      const locMap = new Map(lastLocs.map((l) => [String(l.sn_imei_id), l]));
      const webLocMap = new Map(
        webLocs
          .filter((item) => item?.tracker?.imei)
          .map((item) => [String(item.tracker.imei), item])
      );

      // 3. Fetch alarm 24 jam terakhir untuk Live Feed
      const now = new Date();
      const begin = new Date(now.getTime() - 24 * 3600 * 1000);
      const rawAlarms = await this.client.getHistoryAlarms({
        imeis,
        beginDate: begin,
        endDate: now,
        limit: 0,
      });

      const normalizedAlarms = rawAlarms
        .map((r) => normalizeAlarm(r, this.trackerMap))
        .filter((a) => isAllowedAlarmCategory(a.category))
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

      // Sinkronisasi 2 arah status validasi (True/False + Remark) dari MS06 Web Report (tiap 60 detik / saat awal)
      if (!this.lastValidationSyncAt || Date.now() - this.lastValidationSyncAt >= 60 * 1000) {
        await this.syncValidationsFromMs06(normalizedAlarms, { imeis, beginDate: begin, endDate: now });
        this.lastValidationSyncAt = Date.now();
      }

      const mergedAlarms = this.workflowDb.mergeAlarms(normalizedAlarms).map((a) =>
        this.attachMediaReadyMeta(a)
      );

      // Deteksi alarm baru & alarm lama yang baru mendapatkan media/foto/validasi MS06
      const newAlarms = [];
      const mediaUpdatedAlarms = [];
      for (const a of mergedAlarms) {
        const sig = this._buildAlarmSig(a);
        if (!this.seenAlarmKeys.has(a.alarmKey)) {
          this.seenAlarmKeys.add(a.alarmKey);
          this.alarmMediaSig.set(a.alarmKey, sig);
          if (this.initialPollDone) {
            newAlarms.push(a);
          }
        } else if (this.initialPollDone) {
          const prevSig = this.alarmMediaSig.get(a.alarmKey);
          if (prevSig !== sig) {
            this.alarmMediaSig.set(a.alarmKey, sig);
            mediaUpdatedAlarms.push(a);
          }
        }
      }

      // Hitung open alarms per device
      const openCountByImei = new Map();
      const totalCountByImei = new Map();
      const latestAlarmByImei = new Map();
      for (const a of mergedAlarms) {
        totalCountByImei.set(a.imei, (totalCountByImei.get(a.imei) || 0) + 1);
        if (a.status === 'open') {
          openCountByImei.set(a.imei, (openCountByImei.get(a.imei) || 0) + 1);
        }
        if (!latestAlarmByImei.has(a.imei)) {
          latestAlarmByImei.set(a.imei, a);
        }
      }

      this.devices = Array.from(this.trackerMap.values())
        .map((t) => {
          const imei = String(t.sn_imei_id);
          const d = normalizeDevice(t, locMap.get(imei), ONLINE_THRESHOLD_MS, webLocMap.get(imei) || null);
          return {
            ...d,
            alarms24h: totalCountByImei.get(imei) || 0,
            openAlarms24h: openCountByImei.get(imei) || 0,
            latestAlarm: latestAlarmByImei.get(imei) || null,
          };
        })
        .sort((a, b) => {
          if (a.online !== b.online) return a.online ? -1 : 1;
          return (b.lastSeenAt || '').localeCompare(a.lastSeenAt || '');
        });

      this.recentAlarms = mergedAlarms;
      this._pruneMemoryMaps(mergedAlarms);
      this.lastSyncAt = Date.now();
      this.lastError = null;
      this.initialPollDone = true;

      for (const fresh of newAlarms.reverse()) {
        this.emit('alarm', fresh);
      }
      for (const upd of mediaUpdatedAlarms) {
        this.emit('alarm_updated', upd);
      }
      this.emit('fleet_update', {
        syncedAt: new Date(this.lastSyncAt).toISOString(),
        onlineCount: this.devices.filter((d) => d.online).length,
        totalDevices: this.devices.length,
        alarms24h: this.recentAlarms.length,
      });

      // Cek di background apakah foto alarm terbaru (< 5 menit) sudah selesai diupload ke MS06
      this.prefetchRecentSnapshots().catch(() => {});
    } catch (err) {
      this.lastError = err.message;
      console.error('[MS06 SYNC ERROR]', err.message);
    } finally {
      this.polling = false;
    }
  }

  async fetchAlarmsForRange({ from, to, imei }) {
    // Jika rentang kosong, pakai recentAlarms (24 jam terakhir) langsung dari cache
    if (!from && !to) {
      const list = imei
        ? this.recentAlarms.filter((a) => a.imei === imei)
        : this.recentAlarms;
      return this.workflowDb.mergeAlarms(list).map((a) => this.attachMediaReadyMeta(a));
    }

    const fromDate = from ? new Date(from) : new Date(Date.now() - 24 * 3600 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      const err = new Error('Format parameter tanggal from/to tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    if (fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Tanggal awal (from) tidak boleh lebih besar dari tanggal akhir (to).');
      err.statusCode = 400;
      throw err;
    }
    const targetImeis = imei ? [imei] : Array.from(this.trackerMap.keys());
    if (targetImeis.length === 0) return [];

    const cacheKey = `${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}|${imei || 'ALL'}`;
    const cached = this.queryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 30000) {
      return this.workflowDb.mergeAlarms(cached.data).map((a) => this.attachMediaReadyMeta(a));
    }

    const raw = await this.client.getHistoryAlarms({
      imeis: targetImeis,
      beginDate: fromDate,
      endDate: toDate,
      limit: 0,
    });

    const normalized = raw
      .map((r) => normalizeAlarm(r, this.trackerMap))
      .filter((a) => isAllowedAlarmCategory(a.category))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

    await this.syncValidationsFromMs06(normalized, {
      imeis: targetImeis,
      beginDate: fromDate,
      endDate: toDate,
    });

    this.queryCache.set(cacheKey, { ts: Date.now(), data: normalized });
    if (this.queryCache.size > 30) {
      const oldestKey = this.queryCache.keys().next().value;
      this.queryCache.delete(oldestKey);
    }

    return this.workflowDb.mergeAlarms(normalized).map((a) => this.attachMediaReadyMeta(a));
  }

  async syncValidationsFromMs06(alarms, { imeis, beginDate, endDate }) {
    if (!alarms || alarms.length === 0 || !imeis || imeis.length === 0) return 0;
    try {
      const validatedList = await this.client.getValidatedAlarmsFromReport({
        imeis,
        beginDate,
        endDate,
      });
      if (!validatedList || validatedList.length === 0) return 0;

      // Index alarm berdasarkan trackerName (case-insensitive) & IMEI + eventCode untuk pencocokan cepat
      const byUnitEvent = new Map();
      const addIndex = (unitKey, entry) => {
        if (!unitKey) return;
        let arr = byUnitEvent.get(unitKey);
        if (!arr) {
          arr = [];
          byUnitEvent.set(unitKey, arr);
        }
        arr.push(entry);
      };
      for (const a of alarms) {
        const entry = { alarm: a, occurredMs: new Date(a.occurredAt).getTime() };
        const normName = String(a.trackerName || '').trim().toLowerCase();
        const normImei = String(a.imei || '').trim().toLowerCase();
        if (normName) addIndex(`${normName}|${a.eventCode}`, entry);
        if (normImei && normImei !== normName) addIndex(`${normImei}|${a.eventCode}`, entry);
      }

      const toSync = [];
      for (const v of validatedList) {
        const normObj = String(v.monitorObject || '').trim().toLowerCase();
        const candidates = byUnitEvent.get(`${normObj}|${v.eventCode}`);
        if (!candidates) continue;
        let best = null;
        let bestDiff = 5001; // toleransi ±5 detik antara GPS time & report start_time
        for (const c of candidates) {
          const diff = Math.abs(c.occurredMs - v.occurredMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = c.alarm;
          }
        }
        if (best) {
          toSync.push({
            alarmKey: best.alarmKey,
            imei: best.imei,
            isTrueAlarm: v.isTrueAlarm,
            remark: v.remark,
            handlerUser: v.handlerUser,
            handlerTime: v.handlerTime,
          });
        }
      }

      if (toSync.length === 0) return 0;
      return this.workflowDb.syncFromMs06Handlers(toSync);
    } catch (err) {
      console.error('[MS06 2-WAY VALIDATION SYNC WARN]', err.message);
      return 0;
    }
  }

  attachMediaReadyMeta(alarm) {
    if (!alarm || !alarm.media || !alarm.media.snapshotFile) return alarm;
    const imei = String(alarm.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const file = path.basename(alarm.media.snapshotFile);
    const cacheKey = `${imei}:${file}`;
    let readyAt = this.mediaReadyAt.get(cacheKey) || null;
    if (!readyAt) {
      const ext = path.extname(file).toLowerCase();
      const cachedPath = path.join(MEDIA_CACHE_DIR, imei, file);
      if (isValidCachedImageFile(cachedPath, ext)) {
        try {
          readyAt = Math.floor(fs.statSync(cachedPath).mtimeMs);
          this.mediaReadyAt.set(cacheKey, readyAt);
        } catch (_) {}
      }
    }
    if (!readyAt) return alarm;
    return {
      ...alarm,
      media: {
        ...alarm.media,
        readyAt,
      },
    };
  }

  markMediaReady(imei, file) {
    const cleanImei = String(imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const cleanFile = path.basename(file || '');
    if (!cleanImei || !cleanFile) return;
    const cacheKey = `${cleanImei}:${cleanFile}`;
    const alreadyKnown = this.mediaReadyAt.has(cacheKey);
    const readyAt = this.mediaReadyAt.get(cacheKey) || Date.now();
    this.mediaReadyAt.set(cacheKey, readyAt);
    this.mediaPrefetchAttempts.delete(cacheKey);

    // Update recentAlarms & broadcast alarm_updated jika sebelumnya belum ready
    if (!alreadyKnown) {
      for (let i = 0; i < this.recentAlarms.length; i++) {
        const a = this.recentAlarms[i];
        if (a.imei === cleanImei && a.media?.snapshotFile === cleanFile) {
          const updated = {
            ...a,
            media: { ...a.media, readyAt },
          };
          this.recentAlarms[i] = updated;
          this.alarmMediaSig.set(updated.alarmKey, this._buildAlarmSig(updated));
          this.emit('alarm_updated', updated);
        }
      }
    }
  }

  async prefetchRecentSnapshots() {
    const cutoff = Date.now() - 5 * 60 * 1000;
    const candidates = [];
    const seenFiles = new Set();

    for (const a of this.recentAlarms) {
      if (candidates.length >= 6) break;
      const file = a.media?.snapshotFile;
      if (!file) continue;
      const occurredMs = new Date(a.occurredAt).getTime();
      if (Number.isNaN(occurredMs) || occurredMs < cutoff) continue;

      const cleanImei = String(a.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
      const cleanFile = path.basename(file);
      const cacheKey = `${cleanImei}:${cleanFile}`;
      if (seenFiles.has(cacheKey) || this.mediaReadyAt.has(cacheKey)) continue;
      const attempts = this.mediaPrefetchAttempts.get(cacheKey) || 0;
      if (attempts >= 12) continue;

      seenFiles.add(cacheKey);
      candidates.push({ imei: cleanImei, file: cleanFile, cacheKey });
    }

    for (const item of candidates) {
      const ext = path.extname(item.file).toLowerCase();
      if (!['.jpg', '.jpeg', '.png'].includes(ext)) continue;

      const deviceCacheDir = path.join(MEDIA_CACHE_DIR, item.imei);
      const cachedRawPath = path.join(deviceCacheDir, item.file);
      if (isValidCachedImageFile(cachedRawPath, ext)) {
        this.markMediaReady(item.imei, item.file);
        continue;
      }

      this.mediaPrefetchAttempts.set(
        item.cacheKey,
        (this.mediaPrefetchAttempts.get(item.cacheKey) || 0) + 1
      );
      try {
        const upstream = await this.client.downloadMedia(item.imei, item.file);
        if (upstream.status === 200 && isValidImageBuffer(upstream.body, ext)) {
          fs.mkdirSync(deviceCacheDir, { recursive: true });
          fs.writeFileSync(cachedRawPath, upstream.body);
          this.markMediaReady(item.imei, item.file);
        }
      } catch (_) {}
    }

    // Bersihkan map attempt yang terlalu besar
    if (this.mediaPrefetchAttempts.size > 200) {
      this.mediaPrefetchAttempts.clear();
    }
  }

  findAlarmByKey(alarmKey) {
    const found = this.recentAlarms.find((a) => a.alarmKey === alarmKey);
    if (found) return this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([found])[0]);
    for (const entry of this.queryCache.values()) {
      const match = entry.data.find((a) => a.alarmKey === alarmKey);
      if (match) return this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([match])[0]);
    }
    return null;
  }

  startPolling(runImmediately = true) {
    if (runImmediately) this.syncNow();
    this.pollTimer = setInterval(() => this.syncNow(), POLL_INTERVAL_MS);
  }

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }
}

function listCustomSoundFiles() {
  const dirs = [CUSTOM_SOUNDS_DIR, path.join(WEB_DIST_DIR, 'sounds')];
  const byLowerName = new Map();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) continue;
      const key = ent.name.toLowerCase();
      if (byLowerName.has(key)) continue;
      try {
        const st = fs.statSync(path.join(dir, ent.name));
        if (st.size <= 0) continue;
        byLowerName.set(key, {
          name: ent.name,
          baseName: path.basename(ent.name, ext).toLowerCase(),
          ext,
          mtimeMs: Math.round(st.mtimeMs),
          url: `/sounds/${encodeURIComponent(ent.name)}?v=${Math.round(st.mtimeMs)}`,
        });
      } catch (_) {}
    }
  }
  return Array.from(byLowerName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function tryServeCustomSound(reqPath, res) {
  if (reqPath === '/sounds/manifest.json') {
    const files = listCustomSoundFiles();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    });
    res.end(JSON.stringify({ files }));
    return true;
  }

  if (!reqPath.startsWith('/sounds/')) return false;

  let requestedName = '';
  try {
    requestedName = decodeURIComponent(reqPath.slice('/sounds/'.length));
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return true;
  }

  // Tolak path traversal (hanya izinkan file langsung di folder sounds)
  if (!requestedName || requestedName.includes('/') || requestedName.includes('\\') || requestedName.includes('..')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Sound not found');
    return true;
  }

  const ext = path.extname(requestedName).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Sound not found');
    return true;
  }

  const dirs = [CUSTOM_SOUNDS_DIR, path.join(WEB_DIST_DIR, 'sounds')];
  for (const dir of dirs) {
    const candidate = path.join(dir, requestedName);
    if (!candidate.startsWith(dir)) continue;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'audio/mpeg',
        'Cache-Control': 'no-cache',
      });
      pipeFileSafe(candidate, res);
      return true;
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Sound not found');
  return true;
}

function tryServeSpa(reqPath, res) {
  if (tryServeCustomSound(reqPath, res)) return true;
  if (!fs.existsSync(WEB_DIST_DIR)) return false;
  const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(WEB_DIST_DIR, safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel);
  if (!filePath.startsWith(WEB_DIST_DIR)) return false;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (reqPath.startsWith('/api/')) return false;
    filePath = path.join(WEB_DIST_DIR, 'index.html');
    if (!fs.existsSync(filePath)) return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath).toLowerCase();
  const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const isSwOrManifest = baseName === 'sw.js' || ext === '.webmanifest';
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isSwOrManifest
      ? 'no-cache, no-store, must-revalidate'
      : isAsset
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  });
  pipeFileSafe(filePath, res);
  return true;
}

function toPublicCustomMap(m) {
  if (!m) return null;
  const { filePath, ...rest } = m;
  return rest;
}

function streamChunkToFile(req, filePath, maxChunkBytes) {
  return new Promise((resolve, reject) => {
    let written = 0;
    let settled = false;
    const ws = fs.createWriteStream(filePath, { flags: 'a' });

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        ws.destroy();
      } catch {}
      reject(err);
    };

    ws.on('error', fail);
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('Upload dibatalkan oleh klien')));

    req.on('data', (chunk) => {
      written += chunk.length;
      if (written > maxChunkBytes) {
        req.pause();
        fail(new Error(`Ukuran chunk melebihi batas (${Math.round(maxChunkBytes / 1048576)} MB)`));
        return;
      }
      if (!ws.write(chunk)) {
        req.pause();
        ws.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      if (settled) return;
      ws.end(() => {
        if (!settled) {
          settled = true;
          resolve(written);
        }
      });
    });
  });
}

function createRequestHandler(sessionManager, deps = {}) {
  const customMapEngine =
    deps.customMapEngine || new CustomMapEngine({ tileCacheDir: CUSTOM_MAP_TILES_DIR });
  const customMapsDir = deps.customMapsDir || CUSTOM_MAPS_DIR;
  const loginRateLimiter =
    deps.loginRateLimiter ||
    new LoginRateLimiter({
      trustProxy: LOGIN_TRUST_PROXY,
      ipWindowMs: LOGIN_IP_WINDOW_MS,
      ipMaxRequests: LOGIN_IP_MAX_REQUESTS,
      globalWindowMs: LOGIN_GLOBAL_WINDOW_MS,
      globalMaxRequests: LOGIN_GLOBAL_MAX_REQUESTS,
      maxConcurrentPerIp: LOGIN_MAX_CONCURRENT_PER_IP,
      maxConcurrentGlobal: LOGIN_MAX_CONCURRENT_GLOBAL,
      failureWindowMs: LOGIN_FAILURE_WINDOW_MS,
      maxAccountFailures: LOGIN_MAX_ACCOUNT_FAILURES,
      maxIpFailures: LOGIN_MAX_IP_FAILURES,
    });
  const uploadTmpDir = path.join(customMapsDir, '_tmp');
  fs.mkdirSync(uploadTmpDir, { recursive: true });

  // Bersihkan file .part yatim (> 2 jam) akibat server restart saat upload berjalan
  try {
    const staleCutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(uploadTmpDir)) {
      if (!entry.endsWith('.part')) continue;
      const p = path.join(uploadTmpDir, entry);
      try {
        if (fs.statSync(p).mtimeMs < staleCutoff) fs.rmSync(p, { force: true });
      } catch {}
    }
  } catch {}

  // Active chunked uploads (di-cleanup otomatis jika > 2 jam)
  const pendingUploads = new Map();
  const cleanupUploads = () => {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [uid, up] of pendingUploads.entries()) {
      if (up.updatedAt < cutoff) {
        pendingUploads.delete(uid);
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
      }
    }
  };

  return async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

    try {
      // --- STATIC PRODUCTION SPA (selalu bisa diakses agar halaman Login tampil) ---
      if (req.method === 'GET' && !pathname.startsWith('/api/')) {
        if (tryServeSpa(pathname, res)) return;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>MDVR Production Dashboard BFF Ready</h2><p>Jalankan <code>npm run build:web</code> terlebih dahulu.</p>');
        return;
      }

      // --- AUTH: CHECK CURRENT SESSION ---
      if (req.method === 'GET' && pathname === '/api/auth/me') {
        const session = sessionManager.getSessionFromRequest(req);
        if (!session) {
          return sendJson(
            res,
            401,
            { authenticated: false, serverUrl: sessionManager.baseUrl },
            { 'Cache-Control': 'no-store' },
            req
          );
        }
        return sendJson(
          res,
          200,
          { authenticated: true, user: sessionManager.getPublicUser(session) },
          { 'Cache-Control': 'no-store' },
          req
        );
      }

      // --- AUTH: LOGIN KE SERVER PRODUCTION MS06 (dilindungi Anti-DDoS & Brute-Force Shield) ---
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const contentLen = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(contentLen) && contentLen > loginRateLimiter.maxBodyBytes) {
          return sendJson(
            res,
            413,
            { authenticated: false, error: 'Payload login terlalu besar.' },
            { 'Cache-Control': 'no-store' },
            req
          );
        }

        const gate = loginRateLimiter.acquirePreCheck(req);
        if (!gate.allowed) {
          console.warn(
            `[LOGIN SHIELD] Blocked ip=${gate.ip} reason=${gate.reason} retryAfter=${gate.retryAfterSec}s`
          );
          return sendJson(
            res,
            gate.statusCode,
            {
              authenticated: false,
              error: gate.message,
              retryAfterSec: gate.retryAfterSec,
            },
            {
              'Cache-Control': 'no-store',
              'Retry-After': String(gate.retryAfterSec),
              'X-RateLimit-Remaining': '0',
            },
            req
          );
        }

        let body = {};
        try {
          body = await readJsonBody(req, loginRateLimiter.maxBodyBytes, 8000);
          const accLock = loginRateLimiter.checkAccountLock(gate.ip, body.userId);
          if (!accLock.allowed) {
            console.warn(
              `[LOGIN SHIELD] Account locked ip=${gate.ip} retryAfter=${accLock.retryAfterSec}s`
            );
            return sendJson(
              res,
              accLock.statusCode,
              {
                authenticated: false,
                error: accLock.message,
                retryAfterSec: accLock.retryAfterSec,
              },
              {
                'Cache-Control': 'no-store',
                'Retry-After': String(accLock.retryAfterSec),
                'X-RateLimit-Remaining': '0',
              },
              req
            );
          }

          // Bersihkan sesi lama jika browser sebelumnya masih punya cookie aktif
          sessionManager.logoutRequest(req);
          const session = await sessionManager.login({
            userId: body.userId,
            password: body.password,
          });
          loginRateLimiter.recordSuccess(gate.ip, body.userId);
          const cookie = buildSessionCookie(session.sid, sessionManager.sessionTtlMs / 1000, {
            secure: isSecureRequest(req),
          });
          return sendJson(
            res,
            200,
            { authenticated: true, user: sessionManager.getPublicUser(session) },
            {
              'Set-Cookie': cookie,
              'Cache-Control': 'no-store',
              'X-RateLimit-Remaining': String(gate.remaining),
            },
            req
          );
        } catch (err) {
          const code = err.statusCode || 401;
          // Catat kegagalan autentikasi (kecuali payload malformed / timeout sudah ditangani di rate limit)
          if (code === 401 || code === 403 || code === 400) {
            const lockSec = loginRateLimiter.recordFailure(gate.ip, body.userId);
            if (lockSec > 0) {
              console.warn(
                `[LOGIN SHIELD] Lockout triggered ip=${gate.ip} duration=${lockSec}s`
              );
              return sendJson(
                res,
                429,
                {
                  authenticated: false,
                  error: `Terlalu banyak percobaan login gagal. Akses login dikunci sementara selama ${
                    lockSec >= 60 ? `${Math.ceil(lockSec / 60)} menit` : `${lockSec} detik`
                  }.`,
                  retryAfterSec: lockSec,
                },
                {
                  'Cache-Control': 'no-store',
                  'Retry-After': String(lockSec),
                  'X-RateLimit-Remaining': '0',
                },
                req
              );
            }
          }
          return sendJson(
            res,
            code,
            { authenticated: false, error: err.message || 'Login gagal' },
            {
              'Cache-Control': 'no-store',
              'X-RateLimit-Remaining': String(gate.remaining),
            },
            req
          );
        } finally {
          gate.release();
        }
      }

      // --- AUTH: LOGOUT ---
      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        sessionManager.logoutRequest(req);
        return sendJson(
          res,
          200,
          { authenticated: false },
          { 'Set-Cookie': buildClearCookie({ secure: isSecureRequest(req) }), 'Cache-Control': 'no-store' },
          req
        );
      }

      // --- AUTH GUARD UNTUK SEMUA ENDPOINT API LAINNYA ---
      const session = sessionManager.getSessionFromRequest(req);
      if (!session) {
        return sendJson(
          res,
          401,
          {
            error: 'UNAUTHORIZED',
            message: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.',
          },
          { 'Cache-Control': 'no-store' },
          req
        );
      }

      const { bridge, sseClients } = session;

      // --- HEALTH ---
      if (req.method === 'GET' && pathname === '/api/health') {
        const onlineCount = bridge.devices.filter((d) => d.online).length;
        const openAlarms = bridge.recentAlarms.filter((a) => a.status === 'open').length;
        return sendJson(res, 200, {
          status: bridge.lastError ? 'degraded' : 'ok',
          source: session.serverUrl,
          user: sessionManager.getPublicUser(session),
          uptimeSec: Math.floor(process.uptime()),
          lastSyncAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          lastError: bridge.lastError,
          pollIntervalMs: POLL_INTERVAL_MS,
          sseSubscribers: sseClients.size,
          stats: {
            totalDevices: bridge.devices.length,
            onlineDevices: onlineCount,
            alarms24h: bridge.recentAlarms.length,
            openAlarms24h: openAlarms,
          },
          localIps: getLocalIPv4s(),
        }, {}, req);
      }

      // --- FORCE SYNC ---
      if (req.method === 'POST' && pathname === '/api/sync') {
        await bridge.syncNow();
        return sendJson(res, 200, {
          status: 'synced',
          syncedAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          devices: bridge.devices.length,
          alarms24h: bridge.recentAlarms.length,
        }, {}, req);
      }

      // --- FLEET / DEVICES ---
      if (req.method === 'GET' && pathname === '/api/fleet') {
        const escalations = computeFatigueEscalations(bridge.recentAlarms, bridge.devices);
        return sendJson(res, 200, {
          count: bridge.devices.length,
          onlineCount: bridge.devices.filter((d) => d.online).length,
          syncedAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          escalations,
          data: bridge.devices,
        }, {}, req);
      }

      // --- ALARMS LIST (FILTERABLE + PAGINATED) ---
      if (req.method === 'GET' && pathname === '/api/alarms') {
        const imei = urlObj.searchParams.get('imei') || null;
        if (imei && !bridge.trackerMap.has(imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        }
        const from = urlObj.searchParams.get('from') || null;
        const to = urlObj.searchParams.get('to') || null;
        const eventCode = urlObj.searchParams.get('eventCode');
        const severity = urlObj.searchParams.get('severity') || null;
        const status = urlObj.searchParams.get('status') || null;
        const validation = urlObj.searchParams.get('validation') || null;
        const category = urlObj.searchParams.get('category') || null;
        const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
        const page = Math.max(1, Number(urlObj.searchParams.get('page') || 1));
        const limit = Math.max(1, Math.min(5000, Number(urlObj.searchParams.get('limit') || 50)));

        let list = await bridge.fetchAlarmsForRange({ from, to, imei });

        if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
          list = list.filter((a) => a.eventCode === Number(eventCode));
        }
        if (severity) list = list.filter((a) => a.severity === severity);
        if (status) list = list.filter((a) => a.status === status);
        if (validation) list = list.filter((a) => matchesValidationFilter(a, validation));
        if (category) list = list.filter((a) => a.category === category);
        if (search) {
          list = list.filter((a) => {
            const hay = `${a.trackerName} ${a.imei} ${a.eventName} ${a.category} ${a.media?.snapshotFile || ''} ${a.notes || ''}`.toLowerCase();
            return hay.includes(search);
          });
        }

        const total = list.length;
        const summary = {
          total,
          open: list.filter((a) => a.status === 'open').length,
          criticalOpen: list.filter((a) => a.severity === 'critical' && a.status === 'open').length,
          overspeed: list.filter((a) => a.category === 'OVERSPEED' || a.eventCode === 19).length,
          overspeedOpen: list.filter(
            (a) => (a.category === 'OVERSPEED' || a.eventCode === 19) && a.status === 'open'
          ).length,
          acknowledged: list.filter((a) => a.status === 'acknowledged').length,
          resolved: list.filter((a) => a.status === 'resolved').length,
          trueAlarms: list.filter((a) => a.validation === 'true_alarm').length,
          falseAlarms: list.filter((a) => a.validation === 'false_alarm').length,
          unvalidatedAlarms: list.filter((a) => !a.validation).length,
        };

        const offset = (page - 1) * limit;
        const paged = list.slice(offset, offset + limit);

        return sendJson(res, 200, {
          count: paged.length,
          data: paged,
          summary,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        }, {}, req);
      }

      // --- BULK ACK ---
      if (req.method === 'POST' && pathname === '/api/alarms/bulk-acknowledge') {
        const body = await readJsonBody(req);
        if (body.imei && !bridge.trackerMap.has(body.imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        }
        const target = body.imei
          ? bridge.recentAlarms.filter((a) => a.imei === body.imei)
          : bridge.recentAlarms;
        const resAck = bridge.workflowDb.bulkAcknowledge(target, {
          acknowledgedBy: body.acknowledgedBy || session.userId,
          notes: body.notes || '',
        });
        bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
          bridge.attachMediaReadyMeta(a)
        );
        bridge.emit('alarm_updated', { bulk: true, ...resAck });
        return sendJson(res, 200, { data: resAck }, {}, req);
      }

      // --- BULK VALIDATE (TRUE / FALSE ALARM -> SYNC KE MS06 PRODUCTION) ---
      if (req.method === 'POST' && pathname === '/api/alarms/bulk-validate') {
        if (typeof req.setTimeout === 'function') req.setTimeout(0);
        if (typeof res.setTimeout === 'function') res.setTimeout(0);

        const body = await readJsonBody(req, 512 * 1024);
        if (typeof body.isTrueAlarm !== 'boolean') {
          return sendJson(res, 400, { error: 'Parameter isTrueAlarm (boolean) wajib diisi.' }, {}, req);
        }
        if (body.imei && !bridge.trackerMap.has(body.imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        }

        const keySet =
          Array.isArray(body.alarmKeys) && body.alarmKeys.length > 0
            ? new Set(body.alarmKeys.map((k) => String(k)))
            : null;

        let candidates = bridge.recentAlarms.filter((a) => !a.validation);
        if (keySet) candidates = candidates.filter((a) => keySet.has(a.alarmKey));
        if (body.imei) candidates = candidates.filter((a) => a.imei === body.imei);
        if (body.category && body.category !== 'all') {
          candidates = candidates.filter((a) => a.category === body.category);
        }
        if (body.severity && body.severity !== 'all') {
          candidates = candidates.filter((a) => a.severity === body.severity);
        }
        if (body.status && body.status !== 'all') {
          candidates = candidates.filter((a) => a.status === body.status);
        }

        const targets = candidates.filter(
          (a) => a.ms06Id !== null && a.ms06Id !== undefined && String(a.ms06Id).trim() !== ''
        );
        const skippedCount = candidates.length - targets.length;

        if (targets.length === 0) {
          return sendJson(
            res,
            200,
            {
              data: {
                totalTargeted: 0,
                validatedCount: 0,
                failedCount: 0,
                skippedCount,
                errors: [],
              },
            },
            {},
            req
          );
        }

        const remark = String(body.remark ?? body.notes ?? '').trim();
        const operator = String(body.acknowledgedBy || session.userId || 'Dispatcher').trim();

        // Pastikan JWT web MS06 siap sebelum menjalankan worker paralel
        try {
          await bridge.client.ensureWebAuth();
        } catch (err) {
          return sendJson(
            res,
            502,
            { error: `Gagal autentikasi Web MS06 untuk validasi massal: ${err.message}` },
            {},
            req
          );
        }

        let validatedCount = 0;
        let failedCount = 0;
        const errors = [];
        let cursor = 0;
        const concurrency = Math.min(8, targets.length);

        const worker = async () => {
          while (cursor < targets.length) {
            const idx = cursor++;
            const alarm = targets[idx];
            try {
              await bridge.client.validateAlarm({
                alarmInfoAutoId: alarm.ms06Id,
                isTrueAlarm: body.isTrueAlarm,
                remark,
              });
              bridge.workflowDb.updateValidation(alarm.alarmKey, {
                imei: alarm.imei,
                isTrueAlarm: body.isTrueAlarm,
                remark,
                acknowledgedBy: operator,
                ms06SyncedAt: new Date().toISOString(),
              });
              validatedCount++;
            } catch (err) {
              failedCount++;
              if (errors.length < 5) {
                errors.push(`${alarm.trackerName} (#${alarm.ms06Id}): ${err.message}`);
              }
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
          bridge.attachMediaReadyMeta(a)
        );
        const result = {
          totalTargeted: targets.length,
          validatedCount,
          failedCount,
          skippedCount,
          errors,
        };
        bridge.emit('alarm_updated', { bulk: true, ...result });
        return sendJson(res, 200, { data: result }, {}, req);
      }

      // --- SINGLE ALARM GET / PATCH WORKFLOW / POST VALIDATE (SYNC TO MS06) ---
      if (pathname.startsWith('/api/alarms/item/')) {
        const subPath = pathname.slice('/api/alarms/item/'.length);

        // POST /api/alarms/item/:alarmKey/validate -> Validasi True/False langsung ke MS06 Production!
        if (req.method === 'POST' && subPath.endsWith('/validate')) {
          const alarmKey = decodeURIComponent(subPath.slice(0, -'/validate'.length));
          const body = await readJsonBody(req);
          const existing = bridge.findAlarmByKey(alarmKey);
          const targetImei = existing?.imei || String(body.imei || '');
          if (targetImei && !bridge.trackerMap.has(targetImei)) {
            return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Alarm bukan milik akun Anda.' }, {}, req);
          }

          const alarmInfoAutoId = existing?.ms06Id ?? body.ms06Id ?? null;
          if (alarmInfoAutoId === null || alarmInfoAutoId === undefined || String(alarmInfoAutoId).trim() === '') {
            return sendJson(
              res,
              400,
              { error: 'Alarm tidak memiliki ID MS06 (alarm_info_auto_id) untuk divalidasi.' },
              {},
              req
            );
          }

          if (typeof body.isTrueAlarm !== 'boolean') {
            return sendJson(res, 400, { error: 'Parameter isTrueAlarm (boolean) wajib diisi.' }, {}, req);
          }

          const remark = String(body.remark ?? body.notes ?? '').trim();
          const operator = String(body.acknowledgedBy || session.userId || 'Dispatcher').trim();

          try {
            const ms06Res = await bridge.client.validateAlarm({
              alarmInfoAutoId,
              isTrueAlarm: body.isTrueAlarm,
              remark,
            });
            const syncedAt = new Date().toISOString();
            const wf = bridge.workflowDb.updateValidation(alarmKey, {
              imei: targetImei,
              isTrueAlarm: body.isTrueAlarm,
              remark,
              acknowledgedBy: operator,
              ms06SyncedAt: syncedAt,
            });
            bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
              bridge.attachMediaReadyMeta(a)
            );
            const updated = existing ? { ...existing, ...wf, ms06Completed: true } : { ...wf, ms06Completed: true };
            bridge.emit('alarm_updated', updated);
            return sendJson(res, 200, { data: updated, ms06: ms06Res }, {}, req);
          } catch (err) {
            console.error('[MS06 VALIDATE ERROR]', err.message);
            return sendJson(
              res,
              502,
              { error: `Gagal mengirim validasi ke server MS06: ${err.message}` },
              {},
              req
            );
          }
        }

        const alarmKey = decodeURIComponent(subPath);
        if (req.method === 'GET') {
          const found = bridge.findAlarmByKey(alarmKey);
          if (!found) return sendJson(res, 404, { error: 'Alarm not found in current range' }, {}, req);
          return sendJson(res, 200, { data: found }, {}, req);
        }
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const existing = bridge.findAlarmByKey(alarmKey);
          const targetImei = existing?.imei || String(body.imei || '');
          if (targetImei && !bridge.trackerMap.has(targetImei)) {
            return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Alarm bukan milik akun Anda.' }, {}, req);
          }
          const wf = bridge.workflowDb.updateWorkflow(alarmKey, {
            imei: targetImei,
            status: body.status,
            acknowledgedBy: body.acknowledgedBy || session.userId,
            notes: body.notes,
          });
          bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
            bridge.attachMediaReadyMeta(a)
          );
          const updated = existing ? { ...existing, ...wf } : wf;
          bridge.emit('alarm_updated', updated);
          return sendJson(res, 200, { data: updated }, {}, req);
        }
      }

      // --- REPORTS SUMMARY ---
      if (req.method === 'GET' && pathname === '/api/reports/summary') {
        const from = urlObj.searchParams.get('from') || null;
        const to = urlObj.searchParams.get('to') || null;
        const imei = urlObj.searchParams.get('imei') || null;
        if (imei && !bridge.trackerMap.has(imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        }
        const eventCode = urlObj.searchParams.get('eventCode');
        const category = urlObj.searchParams.get('category') || null;
        const severity = urlObj.searchParams.get('severity') || null;
        const validation = urlObj.searchParams.get('validation') || null;
        const status = urlObj.searchParams.get('status') || null;
        let alarms = await bridge.fetchAlarmsForRange({ from, to, imei });
        if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
          alarms = alarms.filter((a) => a.eventCode === Number(eventCode));
        }
        if (category) alarms = alarms.filter((a) => a.category === category);
        if (severity) alarms = alarms.filter((a) => a.severity === severity);
        if (status) alarms = alarms.filter((a) => a.status === status);

        // Hitung distribusi validasi & Akurasi AI sebelum filter `validation` diterapkan,
        // agar saat user klik card True/False/Belum Divalidasi di Reports angka KPI validasi tidak berubah menipu jadi 100%/0%
        const baseTrue = alarms.filter((a) => a.validation === 'true_alarm').length;
        const baseFalse = alarms.filter((a) => a.validation === 'false_alarm').length;
        const baseUnval = alarms.filter((a) => !a.validation).length;
        const baseValidatedTotal = baseTrue + baseFalse;
        const baseAiAccuracyPct =
          baseValidatedTotal > 0 ? Number(((baseTrue / baseValidatedTotal) * 100).toFixed(1)) : null;

        if (validation) alarms = alarms.filter((a) => matchesValidationFilter(a, validation));
        const summary = buildReportSummary(alarms, bridge.devices, { from, to, imei });
        summary.kpis.trueAlarms = baseTrue;
        summary.kpis.falseAlarms = baseFalse;
        summary.kpis.unvalidatedAlarms = baseUnval;
        summary.kpis.aiAccuracyPct = baseAiAccuracyPct;
        summary.byValidation = {
          trueAlarms: baseTrue,
          falseAlarms: baseFalse,
          unvalidatedAlarms: baseUnval,
          aiAccuracyPct: baseAiAccuracyPct,
        };
        return sendJson(res, 200, { data: summary }, {}, req);
      }

      // --- REPORTS CSV EXPORT ---
      if (req.method === 'GET' && pathname === '/api/reports/export.csv') {
        const from = urlObj.searchParams.get('from') || null;
        const to = urlObj.searchParams.get('to') || null;
        const imei = urlObj.searchParams.get('imei') || null;
        if (imei && !bridge.trackerMap.has(imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        }
        const eventCode = urlObj.searchParams.get('eventCode');
        const category = urlObj.searchParams.get('category') || null;
        const severity = urlObj.searchParams.get('severity') || null;
        const validation = urlObj.searchParams.get('validation') || null;
        const status = urlObj.searchParams.get('status') || null;

        let list = await bridge.fetchAlarmsForRange({ from, to, imei });
        if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
          list = list.filter((a) => a.eventCode === Number(eventCode));
        }
        if (category) list = list.filter((a) => a.category === category);
        if (severity) list = list.filter((a) => a.severity === severity);
        if (validation) list = list.filter((a) => matchesValidationFilter(a, validation));
        if (status) list = list.filter((a) => a.status === status);

        const csv = buildAlarmsCsv(list);
        const tag = new Date().toISOString().slice(0, 10);
        const safeUser = session.userId.replace(/[^0-9A-Za-z_-]/g, '_');
        res.writeHead(
          200,
          corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="ms06-alarm-report-${safeUser}-${tag}.csv"`,
          })
        );
        res.end(csv);
        return;
      }

      // --- MEDIA PROXY & CACHE (FOTO .jpg + VIDEO .avmsg/.mp4 dari MS06) ---
      if (req.method === 'GET' && pathname === '/api/media/download') {
        const imei = (urlObj.searchParams.get('imei') || '').replace(/[^0-9A-Za-z_-]/g, '');
        const file = path.basename(urlObj.searchParams.get('file') || '');
        const wantPlayable = urlObj.searchParams.get('playable') === '1';
        const wantDownload = urlObj.searchParams.get('download') === '1';

        if (!imei || !file) {
          return sendJson(res, 400, { error: 'Missing imei or file query param' }, {}, req);
        }
        if (!bridge.trackerMap.has(imei)) {
          return sendJson(res, 403, { error: 'FORBIDDEN', message: 'Media bukan milik akun Anda.' }, {}, req);
        }

        const deviceCacheDir = path.join(MEDIA_CACHE_DIR, imei);
        fs.mkdirSync(deviceCacheDir, { recursive: true });
        const cachedRawPath = path.join(deviceCacheDir, file);
        const ext = path.extname(file).toLowerCase();
        const isImage = ['.jpg', '.jpeg', '.png'].includes(ext);

        // Jika file gambar di cache rusak/bukan gambar valid, hapus agar diunduh ulang
        if (isImage && fs.existsSync(cachedRawPath) && !isValidCachedImageFile(cachedRawPath, ext)) {
          try {
            fs.unlinkSync(cachedRawPath);
          } catch (_) {}
        }

        if (!fs.existsSync(cachedRawPath) || fs.statSync(cachedRawPath).size === 0) {
          const upstream = await bridge.client.downloadMedia(imei, file);
          if (
            upstream.status !== 200 ||
            upstream.body.length === 0 ||
            (isImage && !isValidImageBuffer(upstream.body, ext))
          ) {
            return sendJson(
              res,
              404,
              { error: `Media ${file} belum tersedia di server MS06` },
              { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
              req
            );
          }
          fs.writeFileSync(cachedRawPath, upstream.body);
          if (isImage) {
            bridge.markMediaReady(imei, file);
          }
        }

        if (isImage) {
          return streamFileWithRange(
            req,
            res,
            cachedRawPath,
            ext === '.png' ? 'image/png' : 'image/jpeg',
            wantDownload ? file : null
          );
        }

        if (wantPlayable && !wantDownload) {
          const webMp4Path = cachedRawPath.slice(0, -ext.length) + '.web.mp4';
          const transcoded = await transcodeForBrowser(cachedRawPath, webMp4Path);
          if (transcoded && fs.existsSync(webMp4Path)) {
            return streamFileWithRange(req, res, webMp4Path, 'video/mp4', null);
          }
          if (ext === '.mp4') {
            return streamFileWithRange(req, res, cachedRawPath, 'video/mp4', null);
          }
          return sendJson(res, 415, {
            error: 'UNPLAYABLE_PROPRIETARY_VIDEO',
            message: 'Format .avmsg proprietary MDVR tidak dapat diputar langsung; silakan unduh file.',
          }, {}, req);
        }

        return streamFileWithRange(
          req,
          res,
          cachedRawPath,
          ext === '.mp4' ? 'video/mp4' : 'application/octet-stream',
          wantDownload ? file : null
        );
      }

      // --- CUSTOM MAPS (GeoTIFF PER USER, MULTI-LAYER, CHUNKED UPLOAD & XYZ TILES) ---
      if (req.method === 'GET' && pathname === '/api/custom-maps') {
        const list = bridge.workflowDb.listCustomMaps(session.userId).map(toPublicCustomMap);
        return sendJson(res, 200, { count: list.length, data: list }, { 'Cache-Control': 'no-store' }, req);
      }

      if (req.method === 'POST' && pathname === '/api/custom-maps/upload/init') {
        cleanupUploads();
        const body = await readJsonBody(req);
        const filename = String(body.filename || '').trim();
        const fileSize = Number(body.fileSize || 0);
        const name = String(body.name || filename.replace(/\.(geo)?tiff?$/i, '') || 'Custom Map').trim().slice(0, 100);
        const opacity = typeof body.opacity === 'number' ? Math.max(0.05, Math.min(1, body.opacity)) : 1;
        const enabled = body.enabled !== false;

        if (!filename || !/\.(tif|tiff|geotiff|gtiff)$/i.test(filename)) {
          return sendJson(
            res,
            400,
            { error: 'Format file harus .tif, .tiff, atau .geotiff (GeoTIFF)' },
            {},
            req
          );
        }
        if (!Number.isFinite(fileSize) || fileSize <= 0) {
          return sendJson(res, 400, { error: 'Ukuran file tidak valid' }, {}, req);
        }
        if (fileSize > CUSTOM_MAP_MAX_FILE_BYTES) {
          return sendJson(
            res,
            413,
            { error: `Ukuran file melebihi batas maksimal (${Math.round(CUSTOM_MAP_MAX_FILE_BYTES / 1048576)} MB)` },
            {},
            req
          );
        }

        const uploadId = crypto.randomBytes(12).toString('hex');
        const tempPath = path.join(uploadTmpDir, `${uploadId}.part`);
        fs.mkdirSync(uploadTmpDir, { recursive: true });
        fs.writeFileSync(tempPath, Buffer.alloc(0));

        pendingUploads.set(uploadId, {
          uploadId,
          userId: String(session.userId).trim().toLowerCase(),
          filename: filename.slice(0, 200),
          name,
          opacity,
          enabled,
          totalBytes: fileSize,
          receivedBytes: 0,
          tempPath,
          updatedAt: Date.now(),
        });

        return sendJson(
          res,
          200,
          { uploadId, chunkSize: CUSTOM_MAP_CHUNK_BYTES, totalBytes: fileSize },
          { 'Cache-Control': 'no-store' },
          req
        );
      }

      if (req.method === 'POST' && pathname === '/api/custom-maps/upload/chunk') {
        const uploadId = String(urlObj.searchParams.get('uploadId') || '').trim();
        const offset = Number(urlObj.searchParams.get('offset') || 0);
        const up = pendingUploads.get(uploadId);
        const uid = String(session.userId).trim().toLowerCase();

        if (!up || up.userId !== uid) {
          return sendJson(res, 404, { error: 'Sesi upload tidak ditemukan atau telah berakhir' }, {}, req);
        }
        if (offset !== up.receivedBytes) {
          return sendJson(
            res,
            409,
            { error: `Offset chunk tidak sesuai (diharapkan ${up.receivedBytes}, diterima ${offset})` },
            {},
            req
          );
        }

        const maxChunk = Math.max(CUSTOM_MAP_CHUNK_BYTES * 2, 32 * 1024 * 1024);
        const written = await streamChunkToFile(req, up.tempPath, maxChunk);
        up.receivedBytes += written;
        up.updatedAt = Date.now();

        if (up.receivedBytes > CUSTOM_MAP_MAX_FILE_BYTES) {
          pendingUploads.delete(uploadId);
          try {
            fs.rmSync(up.tempPath, { force: true });
          } catch {}
          return sendJson(res, 413, { error: 'Ukuran file melebihi batas maksimal' }, {}, req);
        }

        return sendJson(
          res,
          200,
          { uploadId, receivedBytes: up.receivedBytes, totalBytes: up.totalBytes },
          { 'Cache-Control': 'no-store' },
          req
        );
      }

      if (req.method === 'POST' && pathname === '/api/custom-maps/upload/complete') {
        const body = await readJsonBody(req);
        const uploadId = String(body.uploadId || '').trim();
        const up = pendingUploads.get(uploadId);
        const uid = String(session.userId).trim().toLowerCase();

        if (!up || up.userId !== uid) {
          return sendJson(res, 404, { error: 'Sesi upload tidak ditemukan' }, {}, req);
        }
        pendingUploads.delete(uploadId);

        if (up.receivedBytes <= 0 || up.receivedBytes !== up.totalBytes) {
          try {
            fs.rmSync(up.tempPath, { force: true });
          } catch {}
          return sendJson(
            res,
            400,
            { error: `File upload tidak lengkap (${up.receivedBytes}/${up.totalBytes} bytes)` },
            {},
            req
          );
        }

        try {
          const meta = await customMapEngine.inspectGeoTiff(up.tempPath);
          const mapId = `cm_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          const userDir = path.join(customMapsDir, sanitizePathSegment(uid));
          fs.mkdirSync(userDir, { recursive: true });
          const finalPath = path.join(userDir, `${mapId}.tif`);
          fs.renameSync(up.tempPath, finalPath);

          const saved = bridge.workflowDb.createCustomMap({
            id: mapId,
            userId: uid,
            name: up.name,
            originalFilename: up.filename,
            filePath: finalPath,
            fileSize: meta.fileSize,
            width: meta.width,
            height: meta.height,
            crs: meta.crs,
            bounds: meta.bounds,
            center: meta.center,
            minZoom: meta.minZoom,
            maxZoom: meta.maxZoom,
            overviewCount: meta.overviewCount,
            isTiled: meta.isTiled,
            enabled: up.enabled,
            opacity: up.opacity,
          });

          return sendJson(res, 201, { data: toPublicCustomMap(saved) }, { 'Cache-Control': 'no-store' }, req);
        } catch (err) {
          try {
            fs.rmSync(up.tempPath, { force: true });
          } catch {}
          return sendJson(
            res,
            400,
            { error: err.message || 'Gagal membaca metadata GeoTIFF' },
            { 'Cache-Control': 'no-store' },
            req
          );
        }
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/custom-maps/upload/')) {
        const uploadId = decodeURIComponent(pathname.slice('/api/custom-maps/upload/'.length));
        const up = pendingUploads.get(uploadId);
        const uid = String(session.userId).trim().toLowerCase();
        if (up && up.userId === uid) {
          pendingUploads.delete(uploadId);
          try {
            fs.rmSync(up.tempPath, { force: true });
          } catch {}
        }
        return sendJson(res, 200, { cancelled: true }, {}, req);
      }

      const customTileMatch =
        req.method === 'GET'
          ? pathname.match(/^\/api\/custom-maps\/([^/]+)\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/)
          : null;
      if (customTileMatch) {
        const mapId = decodeURIComponent(customTileMatch[1]);
        const z = Number(customTileMatch[2]);
        const x = Number(customTileMatch[3]);
        const y = Number(customTileMatch[4]);

        const mapRecord = bridge.workflowDb.getCustomMap(mapId, session.userId);
        if (!mapRecord) {
          return sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
        }
        if (z < 0 || z > 24 || x < 0 || y < 0) {
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Cache-Control': 'private, max-age=86400',
          });
          res.end(TRANSPARENT_TILE_PNG);
          return;
        }

        try {
          const png = await customMapEngine.renderTile(mapRecord, z, x, y);
          if (!png) {
            res.writeHead(200, {
              'Content-Type': 'image/png',
              'Content-Length': TRANSPARENT_TILE_PNG.length,
              'Cache-Control': 'private, max-age=86400',
            });
            res.end(TRANSPARENT_TILE_PNG);
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': png.length,
            'Cache-Control': 'private, max-age=604800',
          });
          res.end(png);
          return;
        } catch (err) {
          console.error('[CUSTOM MAP TILE ERROR]', mapId, z, x, y, err.message);
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': TRANSPARENT_TILE_PNG.length,
            'Cache-Control': 'no-store',
          });
          res.end(TRANSPARENT_TILE_PNG);
          return;
        }
      }

      if (
        (req.method === 'PATCH' || req.method === 'DELETE') &&
        pathname.startsWith('/api/custom-maps/') &&
        !pathname.includes('/tiles/') &&
        !pathname.includes('/upload/')
      ) {
        const mapId = decodeURIComponent(pathname.slice('/api/custom-maps/'.length));
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = bridge.workflowDb.updateCustomMap(mapId, session.userId, {
            name: body.name,
            enabled: body.enabled,
            opacity: body.opacity,
            zOrder: body.zOrder,
          });
          if (!updated) {
            return sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
          }
          return sendJson(res, 200, { data: toPublicCustomMap(updated) }, {}, req);
        }

        if (req.method === 'DELETE') {
          const deleted = bridge.workflowDb.deleteCustomMap(mapId, session.userId);
          if (!deleted) {
            return sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
          }
          await customMapEngine.invalidateMap(deleted.userId, deleted.id);
          try {
            if (deleted.filePath && fs.existsSync(deleted.filePath)) {
              fs.rmSync(deleted.filePath, { force: true });
            }
          } catch {}
          return sendJson(res, 200, { deleted: true, id: deleted.id }, {}, req);
        }
      }

      // --- REALTIME SSE STREAM ---
      if (req.method === 'GET' && pathname === '/api/stream') {
        res.writeHead(
          200,
          corsHeaders(req, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          })
        );
        if (typeof res.flushHeaders === 'function') {
          res.flushHeaders();
        }
        // Padding awal 2 KB mencegah buffering proxy mobile / Cloudflare sebelum event pertama dikirim
        res.write(`:${' '.repeat(2048)}\n\n`);

        const writeSse = (eventName, data) => {
          res.write(`event: ${eventName}\n`);
          res.write(`data: ${JSON.stringify(data)}\n\n`);
        };

        writeSse('connected', {
          source: session.serverUrl,
          userId: session.userId,
          serverTime: new Date().toISOString(),
        });

        const onAlarm = (alarm) => writeSse('alarm', alarm);
        const onAlarmUpdated = (p) => writeSse('alarm_updated', p);
        const onFleetUpdate = (p) => writeSse('fleet_update', p);

        bridge.on('alarm', onAlarm);
        bridge.on('alarm_updated', onAlarmUpdated);
        bridge.on('fleet_update', onFleetUpdate);

        const hb = setInterval(() => res.write(`: hb ${Date.now()}\n\n`), 10000);
        const client = { res, cleanup: null };
        client.cleanup = () => {
          clearInterval(hb);
          bridge.off('alarm', onAlarm);
          bridge.off('alarm_updated', onAlarmUpdated);
          bridge.off('fleet_update', onFleetUpdate);
          sseClients.delete(client);
        };
        sseClients.add(client);
        req.on('close', client.cleanup);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' }, {}, req);
    } catch (err) {
      const code = Number(err.statusCode) >= 400 && Number(err.statusCode) < 600 ? Number(err.statusCode) : 500;
      if (code >= 500) console.error('[BFF ERROR]', err.message);
      sendJson(res, code, { error: err.message || 'Internal Server Error' }, {}, req);
    }
  };
}

function startServer() {
  const workflowDb = new WorkflowDb(DB_PATH);
  const customMapEngine = new CustomMapEngine({ tileCacheDir: CUSTOM_MAP_TILES_DIR });
  const loginRateLimiter = new LoginRateLimiter({
    trustProxy: LOGIN_TRUST_PROXY,
    ipWindowMs: LOGIN_IP_WINDOW_MS,
    ipMaxRequests: LOGIN_IP_MAX_REQUESTS,
    globalWindowMs: LOGIN_GLOBAL_WINDOW_MS,
    globalMaxRequests: LOGIN_GLOBAL_MAX_REQUESTS,
    maxConcurrentPerIp: LOGIN_MAX_CONCURRENT_PER_IP,
    maxConcurrentGlobal: LOGIN_MAX_CONCURRENT_GLOBAL,
    failureWindowMs: LOGIN_FAILURE_WINDOW_MS,
    maxAccountFailures: LOGIN_MAX_ACCOUNT_FAILURES,
    maxIpFailures: LOGIN_MAX_IP_FAILURES,
  });
  loginRateLimiter.startCleanup();
  const sessionManager = new SessionManager({
    baseUrl: MS06_BASE_URL,
    strictSsl: MS06_STRICT_SSL,
    sessionTtlMs: SESSION_TTL_MS,
    createBridge: (client) => new ProductionBridge(client, workflowDb),
  });
  sessionManager.startCleanup();
  // [DEV ONLY] Hapus baris ini saat tahap deployment
  const mediaCleanup = startDevMediaCacheCleanup({
    cacheDir: MEDIA_CACHE_DIR,
    enabled: MEDIA_CACHE_CLEANUP_ENABLED,
    maxAgeDays: MEDIA_CACHE_MAX_AGE_DAYS,
    intervalMs: MEDIA_CACHE_CLEANUP_INTERVAL_MS,
  });

  const server = http.createServer(
    createRequestHandler(sessionManager, {
      customMapEngine,
      customMapsDir: CUSTOM_MAPS_DIR,
      loginRateLimiter,
    })
  );
  server.listen(PORT, HOST, () => {
    const ips = getLocalIPv4s();
    console.log('========================================================================');
    console.log('MineSafeDrive — Fleet Safety & Fatigue Monitoring (MS06 Multi-Account)');
    console.log(`MS06 Upstream : ${MS06_BASE_URL}`);
    console.log(`Auth Mode     : Per-Account Login (MS06 OpenAPI /api/Login)`);
    console.log(
      `Login Shield  : Anti-DDoS aktif (${LOGIN_IP_MAX_REQUESTS}/menit per IP, ${LOGIN_GLOBAL_MAX_REQUESTS}/menit global, lock ${LOGIN_MAX_ACCOUNT_FAILURES}x gagal)`
    );
    console.log(`Poll Interval : ${POLL_INTERVAL_MS / 1000}s per active session`);
    if (MEDIA_CACHE_CLEANUP_ENABLED) {
      console.log(`Media Cleanup : [DEV ONLY] Auto-hapus cache > ${MEDIA_CACHE_MAX_AGE_DAYS} hari`);
    }
    console.log(`Web Dashboard : http://localhost:${PORT}`);
    for (const ip of ips) {
      console.log(`  LAN/Wi-Fi   : http://${ip.address}:${PORT} (${ip.interface})`);
    }
    console.log('Tekan Ctrl+C untuk berhenti.');
    console.log('========================================================================');
  });

  const shutdown = (sig) => {
    console.log(`\n[SHUTDOWN] ${sig}`);
    mediaCleanup.stop();
    loginRateLimiter.stop();
    sessionManager.stopAll();
    customMapEngine.closeAll().catch(() => {});
    server.close(() => {
      try {
        workflowDb.close();
      } catch (_) {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  startServer();
}

module.exports = {
  ProductionBridge,
  SessionManager,
  LoginRateLimiter,
  createRequestHandler,
  buildReportSummary,
  computeFatigueEscalations,
};
