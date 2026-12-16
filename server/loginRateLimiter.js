'use strict';

/**
 * Multi-Layer Anti-DDoS & Anti-Brute-Force Shield khusus endpoint POST /api/auth/login.
 *
 * Lapisan proteksi:
 * 1. Real-IP extraction (mendukung Cloudflare Tunnel `cf-connecting-ip`, `x-real-ip`, `x-forwarded-for`).
 * 2. Concurrency cap per IP & global (mencegah upstream MS06 kebanjiran request login serentak).
 * 3. Sliding-window burst rate limit per IP & global circuit breaker (anti-botnet / volumetric flood).
 * 4. Progressive lockout per (IP + akun) dan per IP (anti password-spraying / brute-force) dengan
 *    exponential backoff (2 menit -> 5 menit -> 15 menit) dan reset otomatis saat login berhasil.
 * 5. Memory-safe auto-pruning & hard cap map entries (anti memory-exhaustion DDoS).
 */

const DEFAULT_LOCKOUT_STEPS_MS = [
  2 * 60 * 1000,   // Lockout ke-1: 2 menit
  5 * 60 * 1000,   // Lockout ke-2: 5 menit
  15 * 60 * 1000,  // Lockout ke-3+: 15 menit
];

const DEFAULT_TRUSTED_PROXIES = ['127.0.0.1', '::1'];

function normalizeIp(raw) {
  if (!raw || typeof raw !== 'string') return 'unknown';
  let ip = raw.split(',')[0].trim();
  if (!ip) return 'unknown';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip.slice(0, 64);
}

function ipv4ToInt(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function isTrustedProxyIp(remoteIp, trustedProxies = DEFAULT_TRUSTED_PROXIES) {
  const norm = normalizeIp(remoteIp).toLowerCase();
  if (!norm || norm === 'unknown') return false;
  if (!Array.isArray(trustedProxies) || trustedProxies.length === 0) return false;
  const remoteInt = ipv4ToInt(norm);

  for (const rawRule of trustedProxies) {
    const trimmed = String(rawRule || '').trim();
    if (!trimmed) continue;
    if (trimmed.includes('/') && remoteInt !== null) {
      const [base, bitsStr] = trimmed.split('/');
      const baseInt = ipv4ToInt(normalizeIp(base));
      const bits = Number(bitsStr);
      if (baseInt !== null && Number.isInteger(bits) && bits >= 0 && bits <= 32) {
        const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
        if ((remoteInt & mask) === (baseInt & mask)) return true;
      }
      continue;
    }
    if (normalizeIp(trimmed).toLowerCase() === norm) return true;
  }
  return false;
}

function getClientIp(req, trustProxy = true, trustedProxies = DEFAULT_TRUSTED_PROXIES) {
  const remoteIp = normalizeIp(req?.socket?.remoteAddress || 'unknown');
  // SEC-07: Hanya terima forwarded header bila remote socket benar-benar berasal dari TRUSTED_PROXIES
  if (trustProxy && req && req.headers && isTrustedProxyIp(remoteIp, trustedProxies)) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp) return normalizeIp(String(cfIp));
    const realIp = req.headers['x-real-ip'];
    if (realIp) return normalizeIp(String(realIp));
    const xff = req.headers['x-forwarded-for'];
    if (xff) return normalizeIp(String(xff));
  }
  return remoteIp;
}

function pruneTimestamps(arr, cutoffMs) {
  let idx = 0;
  while (idx < arr.length && arr[idx] <= cutoffMs) idx += 1;
  if (idx > 0) arr.splice(0, idx);
}

function formatWaitIndo(sec) {
  const s = Math.max(1, Math.ceil(sec));
  if (s < 60) return `${s} detik`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} menit ${rem} detik` : `${m} menit`;
}

class LoginRateLimiter {
  constructor(options = {}) {
    this.trustProxy = options.trustProxy !== false;
    this.trustedProxies =
      Array.isArray(options.trustedProxies) && options.trustedProxies.length > 0
        ? options.trustedProxies
        : DEFAULT_TRUSTED_PROXIES;
    this.ipWindowMs = Math.max(5000, Number(options.ipWindowMs || 60 * 1000));
    this.ipMaxRequests = Math.max(1, Number(options.ipMaxRequests || 10));
    this.globalWindowMs = Math.max(5000, Number(options.globalWindowMs || 60 * 1000));
    this.globalMaxRequests = Math.max(5, Number(options.globalMaxRequests || 60));

    this.maxConcurrentPerIp = Math.max(1, Number(options.maxConcurrentPerIp || 3));
    this.maxConcurrentGlobal = Math.max(2, Number(options.maxConcurrentGlobal || 20));

    this.failureWindowMs = Math.max(30000, Number(options.failureWindowMs || 15 * 60 * 1000));
    this.maxAccountFailures = Math.max(2, Number(options.maxAccountFailures || 5));
    this.maxIpFailures = Math.max(5, Number(options.maxIpFailures || 12));
    this.lockoutStepsMs =
      Array.isArray(options.lockoutStepsMs) && options.lockoutStepsMs.length > 0
        ? options.lockoutStepsMs
        : DEFAULT_LOCKOUT_STEPS_MS;

    this.maxBodyBytes = Math.max(512, Number(options.maxBodyBytes || 4096));
    this.maxEntries = Math.max(500, Number(options.maxEntries || 10000));

    // State in-memory
    this.globalTimestamps = [];
    this.ipRequests = new Map(); // ip -> number[]
    this.ipInFlight = new Map(); // ip -> number
    this.globalInFlight = 0;

    // Failure & progressive lockout state: key -> { failures: number[], lockCount: number, lockedUntil: number, lastSeen: number }
    this.accountFailures = new Map(); // `${ip}|${userId}` -> state
    this.ipFailures = new Map(); // ip -> state

    this.cleanupTimer = null;
  }

  startCleanup(intervalMs = 60 * 1000) {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.cleanup(), intervalMs);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  stop() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  extractIp(req) {
    return getClientIp(req, this.trustProxy, this.trustedProxies);
  }

  _evictOldestIfNeeded(map) {
    if (map.size < this.maxEntries) return;
    const removeCount = Math.max(1, Math.floor(this.maxEntries * 0.1));
    let removed = 0;
    for (const key of map.keys()) {
      map.delete(key);
      removed += 1;
      if (removed >= removeCount) break;
    }
  }

  _checkLock(state, now) {
    if (!state) return 0;
    if (state.lockedUntil && state.lockedUntil > now) {
      return Math.ceil((state.lockedUntil - now) / 1000);
    }
    return 0;
  }

  /**
   * Cek pra-body (sebelum parse JSON / koneksi ke MS06):
   * - Cek IP lockout (password spraying)
   * - Cek batas burst sliding-window per IP
   * - Cek global circuit breaker (volumetric DDoS)
   * - Cek batas request concurrent per IP & global
   */
  acquirePreCheck(req, now = Date.now()) {
    const ip = this.extractIp(req);

    // 1. Cek IP lockout (banyak gagal lintas akun)
    const ipLockSec = this._checkLock(this.ipFailures.get(ip), now);
    if (ipLockSec > 0) {
      return {
        allowed: false,
        ip,
        statusCode: 429,
        retryAfterSec: ipLockSec,
        reason: 'IP_LOCKED',
        message: `Akses login dibatasi sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${formatWaitIndo(ipLockSec)}.`,
      };
    }

    // 2. Cek batas concurrency per IP & global
    const currIpConc = this.ipInFlight.get(ip) || 0;
    if (currIpConc >= this.maxConcurrentPerIp) {
      return {
        allowed: false,
        ip,
        statusCode: 429,
        retryAfterSec: 5,
        reason: 'IP_CONCURRENCY',
        message: 'Terlalu banyak permintaan login bersamaan dari perangkat Anda. Mohon tunggu sebentar.',
      };
    }
    if (this.globalInFlight >= this.maxConcurrentGlobal) {
      return {
        allowed: false,
        ip,
        statusCode: 503,
        retryAfterSec: 10,
        reason: 'GLOBAL_CONCURRENCY',
        message: 'Server autentikasi sedang sibuk. Silakan coba beberapa detik lagi.',
      };
    }

    // 3. Cek sliding-window burst per IP
    let ipTs = this.ipRequests.get(ip);
    if (!ipTs) {
      this._evictOldestIfNeeded(this.ipRequests);
      ipTs = [];
      this.ipRequests.set(ip, ipTs);
    }
    pruneTimestamps(ipTs, now - this.ipWindowMs);
    if (ipTs.length >= this.ipMaxRequests) {
      const oldest = ipTs[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.ipWindowMs - now) / 1000));
      return {
        allowed: false,
        ip,
        statusCode: 429,
        retryAfterSec,
        reason: 'IP_RATE_LIMIT',
        message: `Terlalu banyak percobaan login. Silakan coba lagi dalam ${formatWaitIndo(retryAfterSec)}.`,
      };
    }

    // 4. Cek global sliding-window circuit breaker (anti-DDoS terdistribusi)
    pruneTimestamps(this.globalTimestamps, now - this.globalWindowMs);
    if (this.globalTimestamps.length >= this.globalMaxRequests) {
      const oldest = this.globalTimestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.globalWindowMs - now) / 1000));
      return {
        allowed: false,
        ip,
        statusCode: 429,
        retryAfterSec,
        reason: 'GLOBAL_RATE_LIMIT',
        message: `Lalu lintas login sedang padat (proteksi anti-DDoS aktif). Coba lagi dalam ${formatWaitIndo(retryAfterSec)}.`,
      };
    }

    // Catat request & slot in-flight
    ipTs.push(now);
    this.globalTimestamps.push(now);
    this.ipInFlight.set(ip, currIpConc + 1);
    this.globalInFlight += 1;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.globalInFlight = Math.max(0, this.globalInFlight - 1);
      const left = (this.ipInFlight.get(ip) || 1) - 1;
      if (left <= 0) this.ipInFlight.delete(ip);
      else this.ipInFlight.set(ip, left);
    };

    return {
      allowed: true,
      ip,
      remaining: Math.max(0, this.ipMaxRequests - ipTs.length),
      release,
    };
  }

  /**
   * Cek lockout khusus pasangan (IP + username) setelah JSON body dibaca.
   * Sengaja per (IP + username) agar penyerang dari IP lain tidak bisa mengunci akun operator sah.
   */
  checkAccountLock(ip, userId, now = Date.now()) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) return { allowed: true };
    const key = `${ip}|${cleanUser}`;
    const lockSec = this._checkLock(this.accountFailures.get(key), now);
    if (lockSec > 0) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfterSec: lockSec,
        reason: 'ACCOUNT_LOCKED',
        message: `Terlalu banyak percobaan login gagal untuk akun ini. Coba lagi dalam ${formatWaitIndo(lockSec)}.`,
      };
    }
    return { allowed: true };
  }

  _recordFailureOnMap(map, key, threshold, now) {
    let state = map.get(key);
    if (!state) {
      this._evictOldestIfNeeded(map);
      state = { failures: [], lockCount: 0, lockedUntil: 0, lastSeen: now };
      map.set(key, state);
    }
    pruneTimestamps(state.failures, now - this.failureWindowMs);
    state.failures.push(now);
    state.lastSeen = now;

    if (state.failures.length >= threshold) {
      const stepIdx = Math.min(state.lockCount, this.lockoutStepsMs.length - 1);
      const lockMs = this.lockoutStepsMs[stepIdx];
      state.lockedUntil = now + lockMs;
      state.lockCount += 1;
      state.failures = [];
      return Math.ceil(lockMs / 1000);
    }
    return 0;
  }

  recordFailure(ip, userId, now = Date.now()) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    let accountLockSec = 0;
    if (cleanUser) {
      accountLockSec = this._recordFailureOnMap(
        this.accountFailures,
        `${ip}|${cleanUser}`,
        this.maxAccountFailures,
        now
      );
    }
    const ipLockSec = this._recordFailureOnMap(this.ipFailures, ip, this.maxIpFailures, now);
    return Math.max(accountLockSec, ipLockSec);
  }

  recordSuccess(ip, userId) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (cleanUser) {
      this.accountFailures.delete(`${ip}|${cleanUser}`);
    }
  }

  cleanup(now = Date.now()) {
    pruneTimestamps(this.globalTimestamps, now - this.globalWindowMs);

    for (const [ip, arr] of this.ipRequests.entries()) {
      pruneTimestamps(arr, now - this.ipWindowMs);
      if (arr.length === 0) this.ipRequests.delete(ip);
    }

    const expireFailureMap = (map) => {
      for (const [key, state] of map.entries()) {
        pruneTimestamps(state.failures, now - this.failureWindowMs);
        const lockExpired = !state.lockedUntil || state.lockedUntil <= now;
        const stale = now - state.lastSeen > this.failureWindowMs * 2;
        if (state.failures.length === 0 && lockExpired && stale) {
          map.delete(key);
        }
      }
    };

    expireFailureMap(this.accountFailures);
    expireFailureMap(this.ipFailures);
  }

  getStats(now = Date.now()) {
    let lockedAccounts = 0;
    for (const st of this.accountFailures.values()) {
      if (st.lockedUntil && st.lockedUntil > now) lockedAccounts += 1;
    }
    let lockedIps = 0;
    for (const st of this.ipFailures.values()) {
      if (st.lockedUntil && st.lockedUntil > now) lockedIps += 1;
    }
    return {
      globalInFlight: this.globalInFlight,
      trackedIps: this.ipRequests.size,
      lockedAccounts,
      lockedIps,
    };
  }
}

module.exports = {
  LoginRateLimiter,
  DEFAULT_TRUSTED_PROXIES,
  isTrustedProxyIp,
  getClientIp,
  normalizeIp,
};
