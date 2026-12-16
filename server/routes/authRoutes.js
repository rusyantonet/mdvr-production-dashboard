'use strict';

const {
  isSecureRequest,
  buildSessionCookie,
  buildClearCookie,
} = require('../sessionManager');
const { sendJson, readJsonBody } = require('../httpUtils');

function createAuthRoutes({ sessionManager, loginRateLimiter, logger, cartoApiKey = '' }) {
  const cleanCartoKey = String(cartoApiKey || '').trim();
  const buildMapConfig = () => ({
    cartoDarkUrl: cleanCartoKey
      ? `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(cleanCartoKey)}`
      : null,
  });

  return async function handleAuthRoutes({ req, res, pathname }) {
    // --- AUTH: CHECK CURRENT SESSION ---
    if (req.method === 'GET' && pathname === '/api/auth/me') {
      // AUTH-03: /api/auth/me tidak memperpanjang idle timer secara diam-diam
      const session = sessionManager.getSessionFromRequest(req, { touchIdle: false });
      if (!session) {
        // SEC-09: Jangan ekspos serverUrl internal pada respons 401 unauthenticated
        sendJson(
          res,
          401,
          { authenticated: false },
          { 'Cache-Control': 'no-store' },
          req
        );
        return true;
      }
      sendJson(
        res,
        200,
        {
          authenticated: true,
          user: sessionManager.getPublicUser(session),
          csrfToken: session.csrfToken,
          mapConfig: buildMapConfig(),
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // --- AUTH: LOGIN KE SERVER PRODUCTION MS06 (dilindungi Anti-DDoS & Brute-Force Shield) ---
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const contentLen = Number(req.headers['content-length'] || 0);
      if (Number.isFinite(contentLen) && contentLen > loginRateLimiter.maxBodyBytes) {
        sendJson(
          res,
          413,
          { authenticated: false, error: 'Payload login terlalu besar.' },
          { 'Cache-Control': 'no-store' },
          req
        );
        return true;
      }

      const gate = loginRateLimiter.acquirePreCheck(req);
      if (!gate.allowed) {
        logger.warn('Login shield blocked request', {
          requestId: req.requestId,
          ip: gate.ip,
          reason: gate.reason,
          retryAfterSec: gate.retryAfterSec,
        });
        sendJson(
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
        return true;
      }

      let body = {};
      try {
        body = await readJsonBody(req, loginRateLimiter.maxBodyBytes, 8000);
        // SEC-05: Tolak karakter kontrol / CRLF sebelum diproses lebih lanjut
        if (/[\r\n\0]/.test(String(body.userId ?? '')) || /[\r\n\0]/.test(String(body.password ?? ''))) {
          sendJson(
            res,
            400,
            { authenticated: false, error: 'Username atau password mengandung karakter tidak valid.' },
            { 'Cache-Control': 'no-store' },
            req
          );
          return true;
        }
        const accLock = loginRateLimiter.checkAccountLock(gate.ip, body.userId);
        if (!accLock.allowed) {
          logger.warn('Login shield account locked', {
            requestId: req.requestId,
            ip: gate.ip,
            retryAfterSec: accLock.retryAfterSec,
          });
          sendJson(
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
          return true;
        }

        // AUTH-05: Verifikasi kredensial baru TERLEBIH DAHULU sebelum menghancurkan sesi lama
        // agar kesalahan ketik password tidak merusak sesi aktif operator.
        const previousSid =
          typeof sessionManager.getSessionIdFromRequest === 'function'
            ? sessionManager.getSessionIdFromRequest(req)
            : null;
        const session = await sessionManager.login({
          userId: body.userId,
          password: body.password,
        });
        if (previousSid && previousSid !== session.sid) {
          sessionManager.destroySession(previousSid);
        }
        loginRateLimiter.recordSuccess(gate.ip, body.userId);
        const cookie = buildSessionCookie(session.sid, sessionManager.sessionTtlMs / 1000, {
          secure: isSecureRequest(req),
        });
        logger.info('User login succeeded', {
          requestId: req.requestId,
          userId: session.userId,
          ip: gate.ip,
          devices: session.bridge.devices.length,
        });
        sendJson(
          res,
          200,
          {
            authenticated: true,
            user: sessionManager.getPublicUser(session),
            csrfToken: session.csrfToken,
            mapConfig: buildMapConfig(),
          },
          {
            'Set-Cookie': cookie,
            'Cache-Control': 'no-store',
            'X-RateLimit-Remaining': String(gate.remaining),
          },
          req
        );
        return true;
      } catch (err) {
        const code = err.statusCode || 401;
        // Catat kegagalan autentikasi (kecuali payload malformed / timeout sudah ditangani di rate limit)
        if (code === 401 || code === 403 || code === 400) {
          const lockSec = loginRateLimiter.recordFailure(gate.ip, body.userId);
          if (lockSec > 0) {
            logger.warn('Login shield lockout triggered', {
              requestId: req.requestId,
              ip: gate.ip,
              durationSec: lockSec,
            });
            sendJson(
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
            return true;
          }
        }
        sendJson(
          res,
          code,
          { authenticated: false, error: err.message || 'Login gagal' },
          {
            'Cache-Control': 'no-store',
            'X-RateLimit-Remaining': String(gate.remaining),
          },
          req
        );
        return true;
      } finally {
        gate.release();
      }
    }

    // --- AUTH: LOGOUT ---
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      sessionManager.logoutRequest(req);
      sendJson(
        res,
        200,
        { authenticated: false },
        {
          'Set-Cookie': buildClearCookie({ secure: isSecureRequest(req) }),
          'Cache-Control': 'no-store',
        },
        req
      );
      return true;
    }

    return false;
  };
}

module.exports = { createAuthRoutes };
