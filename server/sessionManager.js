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
    createBridge,
  }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.strictSsl = strictSsl;
    this.sessionTtlMs = sessionTtlMs;
    this.createBridge = createBridge;
    this.sessions = new Map(); // sid -> SessionRecord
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

    const client = new Ms06Client({
      baseUrl: this.baseUrl,
      userId: cleanUser,
      password: cleanPass,
      strictSsl: this.strictSsl,
    });

    // Validasi kredensial langsung ke server production MS06 (/openapi/api/Login)
    try {
      await client.ensureToken(true);
    } catch (err) {
      const msg = String(err.message || '');
      const authErr = new Error(
        msg.includes('MS06_LOGIN_FAILED')
          ? 'Username atau password tidak sesuai dengan server production MS06.'
          : `Gagal terhubung ke server MS06: ${msg}`
      );
      authErr.statusCode = msg.includes('MS06_LOGIN_FAILED') ? 401 : 502;
      throw authErr;
    }

    const bridge = this.createBridge(client);
    // Sync awal agar unit & alarm akun ini langsung siap saat dashboard terbuka
    await bridge.syncNow();
    bridge.startPolling(false);

    const sid = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const session = {
      sid,
      userId: cleanUser,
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
    try {
      session.bridge.stopPolling();
    } catch (_) {}
    for (const c of session.sseClients) {
      try {
        c.cleanup();
        c.res.end();
      } catch (_) {}
    }
    session.sseClients.clear();
    return true;
  }

  logoutRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid) {
      this.destroySession(sid);
    }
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
