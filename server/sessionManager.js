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
    strictSsl = false,
    sessionTtlMs = 12 * 60 * 60 * 1000,
    loginTimeoutMs = 10000,
    loginMaxAttempts = 3,
    createBridge,
    createClient = null,
    logger = null,
  }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.strictSsl = strictSsl;
    this.sessionTtlMs = sessionTtlMs;
    this.loginTimeoutMs = loginTimeoutMs;
    this.loginMaxAttempts = loginMaxAttempts;
    this.createBridge = createBridge;
    this.createClient =
      createClient ||
      (({ baseUrl: url, userId, password, strictSsl: ssl }) =>
        new Ms06Client({
          baseUrl: url,
          userId,
          password,
          strictSsl: ssl,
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

  pruneExpired() {
    const now = Date.now();
    for (const [sid, s] of this.sessions.entries()) {
      if (now - s.lastActiveAt > this.sessionTtlMs) {
        this.destroySession(sid);
      }
    }
  }

  async login({ userId, password }) {
    const cleanUser = String(userId || '').trim();
    const cleanPass = String(password || '');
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
    let bridgeEntry = this.bridgesByUser.get(userKey);
    let bridge;
    if (bridgeEntry) {
      // Reuse bridge milik akun yang sama agar tidak menggandakan polling ke upstream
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
    const now = Date.now();
    const session = {
      sid,
      userId: cleanUser,
      userKey,
      serverUrl: this.baseUrl,
      loginAt: new Date(now).toISOString(),
      lastActiveAt: now,
      client,
      bridge,
      sseClients: new Set(),
    };
    this.sessions.set(sid, session);
    return session;
  }

  getSessionFromRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (!sid) return null;
    const session = this.sessions.get(sid);
    if (!session) return null;
    if (Date.now() - session.lastActiveAt > this.sessionTtlMs) {
      this.destroySession(sid);
      return null;
    }
    session.lastActiveAt = Date.now();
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
      }
    } else {
      try {
        session.bridge.stopPolling();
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

  getPublicUser(session) {
    return {
      userId: session.userId,
      serverUrl: session.serverUrl,
      loginAt: session.loginAt,
      deviceCount: session.bridge.devices.length,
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
