'use strict';

const crypto = require('crypto');
const { Ms06Client } = require('./ms06Client');

const SESSION_COOKIE_NAME = 'ms06_sid';

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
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

function buildSessionCookie(sid, maxAgeSec, { secure = false } = {}) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sid)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function buildClearCookie({ secure = false } = {}) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

class SessionManager {
  constructor({
    baseUrl,
    strictSsl = true,
    caCertPath = '',
    sessionTtlMs = 12 * 60 * 60 * 1000,
    sessionIdleTtlMs = null,
    maxSessionsPerAccount = 10,
    maxTotalSessions = 500,
    loginTimeoutMs = 10000,
    loginMaxAttempts = 3,
    createBridge,
    createClient = null,
    logger = null,
  }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.strictSsl = strictSsl !== false;
    this.caCertPath = String(caCertPath || '').trim();
    // AUTH-03: Absolute Max Lifetime (selaras dengan Max-Age cookie) & Idle Timeout terpisah
    this.sessionTtlMs = Math.max(1000, Number(sessionTtlMs) || 12 * 60 * 60 * 1000);
    const defaultIdle = Math.min(this.sessionTtlMs, 4 * 60 * 60 * 1000);
    this.sessionIdleTtlMs =
      sessionIdleTtlMs !== null && sessionIdleTtlMs !== undefined
        ? Math.max(1000, Math.min(this.sessionTtlMs, Number(sessionIdleTtlMs) || defaultIdle))
        : defaultIdle;
    // AUTH-04: Batas sesi per akun & global (anti memory exhaustion)
    this.maxSessionsPerAccount = Math.max(1, Number(maxSessionsPerAccount) || 10);
    this.maxTotalSessions = Math.max(1, Number(maxTotalSessions) || 500);
    this.loginTimeoutMs = loginTimeoutMs;
    this.loginMaxAttempts = loginMaxAttempts;
    this.createBridge = createBridge;
    this.createClient =
      createClient ||
      (({ baseUrl: url, userId, password, strictSsl: ssl, caCertPath: caPath }) =>
        new Ms06Client({
          baseUrl: url,
          userId,
          password,
          strictSsl: ssl,
          caCertPath: caPath,
          loginTimeoutMs: this.loginTimeoutMs,
          loginMaxAttempts: this.loginMaxAttempts,
          logger: this.logger,
        }));
    this.logger = logger;
    this.sessions = new Map(); // sid -> SessionRecord
    this.bridgesByUser = new Map(); // userKey (lowercase) -> { bridge, refCount, userId }
    this.cleanupTimer = null;
  }

  startCleanup() {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.pruneExpired(), 5 * 60 * 1000);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  stopAll() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const sid of Array.from(this.sessions.keys())) {
      this.destroySession(sid);
    }
    for (const entry of this.bridgesByUser.values()) {
      try {
        entry.bridge.stopPolling();
      } catch (_) {}
    }
    this.bridgesByUser.clear();
  }

  isSessionExpired(session, now = Date.now()) {
    if (!session) return true;
    const loginMs = typeof session.loginAtMs === 'number' ? session.loginAtMs : now;
    if (now - loginMs > this.sessionTtlMs) return true;
    if (now - session.lastActiveAt > this.sessionIdleTtlMs) return true;
    return false;
  }

  pruneExpired(now = Date.now()) {
    for (const [sid, s] of this.sessions.entries()) {
      if (this.isSessionExpired(s, now)) {
        this.destroySession(sid);
      }
    }
  }

  _evictOldestSessionsForCap(userKey) {
    // 1. Batas sesi per akun (AUTH-04)
    const userSessions = [];
    for (const s of this.sessions.values()) {
      if (s.userKey === userKey) userSessions.push(s);
    }
    if (userSessions.length >= this.maxSessionsPerAccount) {
      userSessions.sort((a, b) => a.lastActiveAt - b.lastActiveAt);
      const toEvict = userSessions.length - this.maxSessionsPerAccount + 1;
      for (let i = 0; i < toEvict; i += 1) {
        this.destroySession(userSessions[i].sid);
      }
    }

    // 2. Batas sesi global (AUTH-04)
    if (this.sessions.size >= this.maxTotalSessions) {
      const all = Array.from(this.sessions.values()).sort(
        (a, b) => a.lastActiveAt - b.lastActiveAt
      );
      const toEvict = this.sessions.size - this.maxTotalSessions + 1;
      for (let i = 0; i < toEvict && i < all.length; i += 1) {
        this.destroySession(all[i].sid);
      }
    }
  }

  async login({ userId, password }) {
    const rawUser = String(userId ?? '');
    const cleanPass = String(password ?? '');
    if (/[\r\n\0]/.test(rawUser) || /[\r\n\0]/.test(cleanPass)) {
      const err = new Error('Username atau password mengandung karakter tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    const cleanUser = rawUser.trim();
    if (!cleanUser || !cleanPass) {
      const err = new Error('Username dan password wajib diisi');
      err.statusCode = 400;
      throw err;
    }

    const client = this.createClient({
      baseUrl: this.baseUrl,
      userId: cleanUser,
      password: cleanPass,
      strictSsl: this.strictSsl,
      caCertPath: this.caCertPath,
    });

    // SECURITY INVARIANT: Validasi kredensial langsung ke server production MS06
    // sebelum menempelkan sesi ke shared ProductionBridge yang sudah ada.
    try {
      await client.ensureToken(true);
    } catch (err) {
      const msg = String(err.message || '');
      const isAuthFail = msg.includes('MS06_LOGIN_FAILED');
      if (!isAuthFail) {
        if (this.logger) {
          this.logger.error('Auth upstream error', {
            userId: cleanUser,
            code: err.code || null,
            err,
          });
        } else {
          console.error('[AUTH UPSTREAM ERROR]', msg);
        }
      }
      const authErr = new Error(
        isAuthFail
          ? 'Username atau password tidak sesuai.'
          : 'Gagal terhubung ke server autentikasi. Silakan coba beberapa saat lagi.'
      );
      authErr.statusCode = isAuthFail ? 401 : 502;
      throw authErr;
    }

    const userKey = cleanUser.toLowerCase();
    // AUTH-04: Terapkan cap sesi per akun & global sebelum menambah sesi baru
    this._evictOldestSessionsForCap(userKey);

    let bridgeEntry = this.bridgesByUser.get(userKey);
    let bridge;
    if (bridgeEntry) {
      // Reuse bridge milik akun yang sama agar tidak menggandakan polling ke upstream
      // AUTH-04: Pertahankan Web JWT aktif dari client sebelumnya agar tidak perlu login Web ulang
      const prevClient = bridgeEntry.bridge.client;
      if (
        prevClient &&
        typeof prevClient.exportWebAuthState === 'function' &&
        typeof client.importWebAuthState === 'function'
      ) {
        const prevWebAuth = prevClient.exportWebAuthState();
        if (prevWebAuth) client.importWebAuthState(prevWebAuth);
      }
      bridgeEntry.refCount += 1;
      bridgeEntry.bridge.client = client;
      bridge = bridgeEntry.bridge;
      if (!bridge.initialPollDone) {
        await bridge.syncNow();
      }
    } else {
      bridge = this.createBridge(client);
      // Sync awal agar unit & alarm akun ini langsung siap saat dashboard terbuka
      await bridge.syncNow();
      bridge.startPolling(false);
      bridgeEntry = { bridge, refCount: 1, userId: cleanUser };
      this.bridgesByUser.set(userKey, bridgeEntry);
    }

    const sid = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const session = {
      sid,
      csrfToken,
      userId: cleanUser,
      userKey,
      serverUrl: this.baseUrl,
      loginAt: new Date(now).toISOString(),
      loginAtMs: now,
      lastActiveAt: now,
      client,
      bridge,
      sseClients: new Set(),
    };
    this.sessions.set(sid, session);
    return session;
  }

  getSessionIdFromRequest(req) {
    const cookies = parseCookies(req?.headers?.cookie);
    return cookies[SESSION_COOKIE_NAME] || null;
  }

  getSessionFromRequest(req, { touchIdle = true, now = Date.now() } = {}) {
    const sid = this.getSessionIdFromRequest(req);
    if (!sid) return null;
    const session = this.sessions.get(sid);
    if (!session) return null;
    if (this.isSessionExpired(session, now)) {
      this.destroySession(sid);
      return null;
    }
    // AUTH-03: Jangan perpanjang idle timer saat request hanyalah background polling otomatis
    if (touchIdle) {
      session.lastActiveAt = now;
    }
    return session;
  }

  destroySession(sid) {
    const session = this.sessions.get(sid);
    if (!session) return false;
    this.sessions.delete(sid);

    for (const c of session.sseClients) {
      try {
        c.cleanup();
        c.res.end();
      } catch (_) {}
    }
    session.sseClients.clear();

    const userKey = session.userKey || String(session.userId || '').toLowerCase();
    const bridgeEntry = this.bridgesByUser.get(userKey);
    if (bridgeEntry && bridgeEntry.bridge === session.bridge) {
      bridgeEntry.refCount -= 1;
      if (bridgeEntry.refCount <= 0) {
        this.bridgesByUser.delete(userKey);
        try {
          bridgeEntry.bridge.stopPolling();
        } catch (_) {}
        try {
          bridgeEntry.bridge.client?.clearCredentials?.();
        } catch (_) {}
      }
    } else {
      try {
        session.bridge.stopPolling();
      } catch (_) {}
    }

    // SEC-05: Hapus kredensial klien yang tidak lagi direferensikan oleh bridge aktif
    if (session.client && (!bridgeEntry || bridgeEntry.refCount <= 0 || bridgeEntry.bridge.client !== session.client)) {
      try {
        session.client.clearCredentials?.();
      } catch (_) {}
    }

    return true;
  }

  logoutRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid) {
      this.destroySession(sid);
    }
  }

  getStats() {
    let totalSseClients = 0;
    for (const s of this.sessions.values()) {
      totalSseClients += s.sseClients.size;
    }
    return {
      activeSessions: this.sessions.size,
      uniqueAccounts: this.bridgesByUser.size,
      totalSseClients,
    };
  }

  // ARCH-01: Identitas immutable read-only tanpa referensi client/password/token upstream
  getPublicAuthContext(session) {
    return Object.freeze({
      userId: session.userId,
      userKey: session.userKey,
      sessionId: session.sid,
      loginAt: session.loginAt,
      serverUrl: session.serverUrl,
    });
  }

  getPublicUser(sessionOrAuth, explicitDeviceCount = null) {
    const deviceCount =
      typeof explicitDeviceCount === 'number'
        ? explicitDeviceCount
        : Array.isArray(sessionOrAuth?.bridge?.devices)
        ? sessionOrAuth.bridge.devices.length
        : 0;
    return {
      userId: sessionOrAuth.userId,
      serverUrl: sessionOrAuth.serverUrl,
      loginAt: sessionOrAuth.loginAt,
      deviceCount,
    };
  }
}

module.exports = {
  SessionManager,
  SESSION_COOKIE_NAME,
  parseCookies,
  isSecureRequest,
  buildSessionCookie,
  buildClearCookie,
};
