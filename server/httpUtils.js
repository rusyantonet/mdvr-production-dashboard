'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const { config } = require('./config');

const GZIP_MIN_BYTES = 4096;

const SPA_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://server.arcgisonline.com https://*.basemaps.cartocdn.com https://*.google.com https://*.googleapis.com",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const WORKER_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

function getLocalIPv4s() {
  const nets = os.networkInterfaces();
  const out = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        out.push({ interface: name, address: net.address });
      }
    }
  }
  return out;
}

function isSecureRequest(req) {
  if (!req) return false;
  if (req.socket && req.socket.encrypted) return true;
  const xfProto = String(req.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return xfProto === 'https';
}

function normalizeOrigin(rawOrigin) {
  if (!rawOrigin || typeof rawOrigin !== 'string') return '';
  try {
    const parsed = new URL(rawOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return '';
  }
}

function isAllowedOrigin(req, rawOrigin, allowedOrigins = config.ALLOWED_ORIGINS) {
  const norm = normalizeOrigin(rawOrigin);
  if (!norm) return false;

  // 1. Explicit whitelist dari ALLOWED_ORIGINS (.env) — tidak pernah menerima '*'
  if (Array.isArray(allowedOrigins) && allowedOrigins.length > 0) {
    for (const entry of allowedOrigins) {
      if (normalizeOrigin(entry) === norm) return true;
    }
  }

  // 2. Same-origin check terhadap header Host request saat ini
  const reqHost = String(req?.headers?.host || '').trim().toLowerCase();
  if (reqHost) {
    try {
      const parsed = new URL(norm);
      if (parsed.host.toLowerCase() === reqHost) {
        return true;
      }
    } catch {}
  }

  return false;
}

function securityHeaders(req = null, { isHtml = false, isWorker = false, extra = {} } = {}) {
  const csp = isHtml
    ? SPA_CONTENT_SECURITY_POLICY
    : isWorker
    ? WORKER_CONTENT_SECURITY_POLICY
    : API_CONTENT_SECURITY_POLICY;
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // SPA HTML wajib mengirim origin Referer (strict-origin-when-cross-origin) agar tile OpenStreetMap tidak memblokir (403 Access Blocked)
    'Referrer-Policy': isHtml ? 'strict-origin-when-cross-origin' : 'no-referrer',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Content-Security-Policy': csp,
  };
  if (isSecureRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return { ...headers, ...extra };
}

function corsHeaders(req, extra = {}, options = {}) {
  const origin = req?.headers?.origin;
  const allowedOrigins =
    options && Array.isArray(options.allowedOrigins)
      ? options.allowedOrigins
      : Array.isArray(req?.allowedOrigins)
      ? req.allowedOrigins
      : config.ALLOWED_ORIGINS;
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CSRF-Token',
    'Access-Control-Expose-Headers': 'X-Request-Id, Retry-After, X-RateLimit-Remaining',
    Vary: 'Origin',
  };
  // SEC-01: Hanya kirim Access-Control-Allow-Origin + Credentials bila Origin lolos whitelist atau same-origin
  if (origin && isAllowedOrigin(req, origin, allowedOrigins)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return { ...headers, ...extra };
}

function sendJson(res, status, data, extraHeaders = {}, req = null) {
  let payloadData = data;
  if (
    req &&
    req.requestId &&
    status >= 400 &&
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    data.requestId === undefined
  ) {
    payloadData = { ...data, requestId: req.requestId };
  }
  const bodyBuf = Buffer.from(JSON.stringify(payloadData), 'utf8');
  const baseHeaders = {
    ...securityHeaders(req, { isHtml: false }),
    ...corsHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(req && req.requestId ? { 'X-Request-Id': req.requestId } : {}),
    ...extraHeaders,
  };

  // API-04: Kompresi Gzip non-blocking untuk respons JSON > 4 KB bila klien mendukung Accept-Encoding: gzip
  const acceptEncoding = String(req?.headers?.['accept-encoding'] || '').toLowerCase();
  const canGzip =
    bodyBuf.length > GZIP_MIN_BYTES &&
    acceptEncoding.includes('gzip') &&
    !baseHeaders['Content-Encoding'] &&
    !baseHeaders['content-encoding'];

  if (canGzip) {
    const prevVary = String(baseHeaders.Vary || baseHeaders.vary || '');
    const varyParts = prevVary
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!varyParts.some((v) => v.toLowerCase() === 'accept-encoding')) {
      varyParts.push('Accept-Encoding');
    }
    baseHeaders.Vary = varyParts.join(', ');

    zlib.gzip(bodyBuf, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
      if (res.writableEnded || res.destroyed) return;
      if (err || !compressed || compressed.length >= bodyBuf.length) {
        res.writeHead(status, { ...baseHeaders, 'Content-Length': bodyBuf.length });
        res.end(bodyBuf);
        return;
      }
      res.writeHead(status, {
        ...baseHeaders,
        'Content-Encoding': 'gzip',
        'Content-Length': compressed.length,
      });
      res.end(compressed);
    });
    return;
  }

  res.writeHead(status, { ...baseHeaders, 'Content-Length': bodyBuf.length });
  res.end(bodyBuf);
}

function safeDecodeURIComponent(value, label = 'parameter URL') {
  try {
    return decodeURIComponent(String(value ?? ''));
  } catch {
    const err = new Error(`Format ${label} tidak valid.`);
    err.statusCode = 400;
    throw err;
  }
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyCsrfRequest(
  req,
  session = null,
  {
    allowedOrigins = config.ALLOWED_ORIGINS,
    requireToken = true,
    allowedContentTypes = ['application/json'],
  } = {}
) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }

  // 1. Validasi Origin / Sec-Fetch-Site / Referer untuk mencegah cross-site request
  const origin = req.headers?.origin;
  if (origin) {
    if (!isAllowedOrigin(req, origin, allowedOrigins)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'CSRF_ORIGIN_DENIED',
        message: 'Permintaan lintas origin tidak diizinkan.',
      };
    }
  } else {
    const fetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return {
        ok: false,
        statusCode: 403,
        error: 'CSRF_ORIGIN_DENIED',
        message: 'Permintaan lintas situs tidak diizinkan.',
      };
    }
    const referer = req.headers?.referer;
    if (referer && !isAllowedOrigin(req, referer, allowedOrigins)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'CSRF_ORIGIN_DENIED',
        message: 'Referer lintas origin tidak diizinkan.',
      };
    }
  }

  // 2. Validasi Content-Type bila request memiliki body (mencegah HTML form CSRF sederhana)
  const contentLength = Number(req.headers?.['content-length'] || 0);
  const hasTransferEncoding = Boolean(req.headers?.['transfer-encoding']);
  const rawContentType = String(req.headers?.['content-type'] || '').trim();
  const hasBody = contentLength > 0 || hasTransferEncoding || rawContentType.length > 0;
  if (hasBody && Array.isArray(allowedContentTypes) && allowedContentTypes.length > 0) {
    const mediaType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!mediaType || !allowedContentTypes.includes(mediaType)) {
      return {
        ok: false,
        statusCode: 415,
        error: 'UNSUPPORTED_MEDIA_TYPE',
        message: `Content-Type tidak didukung. Gunakan ${allowedContentTypes.join(' atau ')}.`,
      };
    }
  }

  // 3. Validasi per-session X-CSRF-Token dengan timingSafeEqual
  if (requireToken && session && session.csrfToken) {
    const headerToken = String(req.headers?.['x-csrf-token'] || '').trim();
    if (!headerToken || !timingSafeStringEqual(headerToken, session.csrfToken)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'CSRF_TOKEN_INVALID',
        message: 'Token keamanan (CSRF) tidak valid atau hilang. Muat ulang halaman lalu coba lagi.',
      };
    }
  }

  return { ok: true };
}

class SessionActionRateLimiter {
  constructor({ windowMs = 60 * 1000, maxRequests = 20 } = {}) {
    this.windowMs = Math.max(1000, Number(windowMs) || 60000);
    this.maxRequests = Math.max(1, Number(maxRequests) || 20);
    this.buckets = new Map(); // key -> number[] timestamps
  }

  check(userKey, action, now = Date.now(), customMax = null) {
    const key = `${String(userKey || 'anon').toLowerCase()}::${String(action || 'default')}`;
    const limit = Math.max(1, Number(customMax) || this.maxRequests);
    const cutoff = now - this.windowMs;
    const list = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= limit) {
      const oldest = list[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, list);
      return {
        allowed: false,
        retryAfterSec,
        remaining: 0,
      };
    }
    list.push(now);
    this.buckets.set(key, list);
    if (this.buckets.size > 2000) {
      this.prune(now);
    }
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, limit - list.length),
    };
  }

  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [k, list] of this.buckets.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) this.buckets.delete(k);
      else this.buckets.set(k, kept);
    }
  }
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

function readJsonBody(req, maxBytes = 1024 * 1024, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    let timer = null;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        const err = new Error('REQUEST_TIMEOUT');
        err.statusCode = 408;
        fail(err);
        try {
          req.destroy();
        } catch (_) {}
      }, timeoutMs);
    }
    req.on('data', (c) => {
      if (settled) return;
      total += c.length;
      if (total > maxBytes) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        fail(err);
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
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', fail);
  });
}

function pipeFileSafe(filePath, res, streamOpts = undefined, logger = null) {
  const rs = fs.createReadStream(filePath, streamOpts);
  rs.on('error', (err) => {
    if (logger) logger.warn('File stream error', { filePath, err });
    else console.error('[STREAM ERROR]', filePath, err.message);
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

function streamFileWithRange(req, res, filePath, contentType, downloadFilename = null, logger = null) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return sendJson(res, 404, { error: 'File tidak ditemukan' }, { 'Cache-Control': 'no-store' }, req);
  }
  const totalSize = stat.size;
  const headers = {
    ...securityHeaders(req, { isHtml: false }),
    ...corsHeaders(req, {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=86400',
      ...(req?.requestId ? { 'X-Request-Id': req.requestId } : {}),
    }),
  };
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
        res.writeHead(416, {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, { 'Content-Range': `bytes */${totalSize}` }),
        });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': end - start + 1,
      });
      pipeFileSafe(filePath, res, { start, end }, logger);
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': totalSize });
  pipeFileSafe(filePath, res, undefined, logger);
}

function streamChunkToFile(req, filePath, maxBytes) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(filePath, { flags: 'a' });
    let written = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        out.destroy();
      } catch {}
      reject(err);
    };
    req.on('data', (chunk) => {
      written += chunk.length;
      if (written > maxBytes) {
        const err = new Error('Chunk terlalu besar');
        err.statusCode = 413;
        fail(err);
        req.destroy();
        return;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });
    req.on('end', () => {
      if (settled) return;
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve(written);
      });
    });
    req.on('error', fail);
    out.on('error', fail);
  });
}

module.exports = {
  SPA_CONTENT_SECURITY_POLICY,
  WORKER_CONTENT_SECURITY_POLICY,
  API_CONTENT_SECURITY_POLICY,
  getLocalIPv4s,
  isSecureRequest,
  normalizeOrigin,
  isAllowedOrigin,
  securityHeaders,
  corsHeaders,
  sendJson,
  safeDecodeURIComponent,
  timingSafeStringEqual,
  verifyCsrfRequest,
  SessionActionRateLimiter,
  isValidImageBuffer,
  isValidCachedImageFile,
  readJsonBody,
  pipeFileSafe,
  streamFileWithRange,
  streamChunkToFile,
};
