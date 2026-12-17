'use strict';

const http = require('http');
const { config, ensureRuntimeDirs } = require('./config');
const { Logger, createRequestId } = require('./logger');
const {
  getLocalIPv4s,
  corsHeaders,
  securityHeaders,
  sendJson,
  verifyCsrfRequest,
  SessionActionRateLimiter,
} = require('./httpUtils');
const { MediaTranscoder } = require('./mediaTranscoder');
const { buildReportSummary, computeFatigueEscalations } = require('./reportsEngine');
const { ProductionBridge } = require('./productionBridge');
const { createStaticServer } = require('./staticServer');
const { WorkflowDb } = require('./workflowDb');
const { SessionManager } = require('./sessionManager');
const { CustomMapEngine } = require('./customMapEngine');
const { LoginRateLimiter } = require('./loginRateLimiter');
const { LiveStreamManager, deriveDefaultDvrWsUrl } = require('./liveStreamManager');
const { OutboundWebhookNotifier } = require('./webhookNotifier');
const { startMediaCachePruner } = require('./mediaCachePruner');

const { createAuthRoutes } = require('./routes/authRoutes');
const { createAlarmRoutes } = require('./routes/alarmRoutes');
const { createReportRoutes } = require('./routes/reportRoutes');
const { createMediaRoutes } = require('./routes/mediaRoutes');
const { createCustomMapRoutes } = require('./routes/customMapRoutes');
const { createStreamRoutes } = require('./routes/streamRoutes');
const { createLiveStreamRoutes } = require('./routes/liveStreamRoutes');
const { createWebhookRoutes } = require('./routes/webhookRoutes');

ensureRuntimeDirs();

function createDefaultLogger() {
  return new Logger({
    level: config.LOG_LEVEL,
    format: config.LOG_FORMAT,
    logDir: config.LOG_DIR,
  });
}

function createRequestHandler(sessionManager, deps = {}) {
  const logger = deps.logger || createDefaultLogger();
  const customMapEngine =
    deps.customMapEngine ||
    new CustomMapEngine({
      tileCacheDir: config.CUSTOM_MAP_TILES_DIR,
      maxCacheMb: config.CUSTOM_MAP_TILE_CACHE_MAX_MB,
      maxCacheFiles: config.CUSTOM_MAP_TILE_CACHE_MAX_FILES,
      maxConcurrentRenders: config.CUSTOM_MAP_MAX_CONCURRENT_RENDERS,
      logger,
    });
  const customMapsDir = deps.customMapsDir || config.CUSTOM_MAPS_DIR;
  const mediaCacheDir = deps.mediaCacheDir || config.MEDIA_CACHE_DIR;
  const mediaTranscoder =
    deps.mediaTranscoder ||
    new MediaTranscoder({
      maxConcurrent: config.FFMPEG_MAX_CONCURRENT,
      timeoutMs: config.FFMPEG_TIMEOUT_MS,
      logger,
    });
  const loginRateLimiter =
    deps.loginRateLimiter ||
    new LoginRateLimiter({
      trustProxy: config.LOGIN_TRUST_PROXY,
      trustedProxies: config.TRUSTED_PROXIES,
      ipWindowMs: config.LOGIN_IP_WINDOW_MS,
      ipMaxRequests: config.LOGIN_IP_MAX_REQUESTS,
      globalWindowMs: config.LOGIN_GLOBAL_WINDOW_MS,
      globalMaxRequests: config.LOGIN_GLOBAL_MAX_REQUESTS,
      maxConcurrentPerIp: config.LOGIN_MAX_CONCURRENT_PER_IP,
      maxConcurrentGlobal: config.LOGIN_MAX_CONCURRENT_GLOBAL,
      failureWindowMs: config.LOGIN_FAILURE_WINDOW_MS,
      maxAccountFailures: config.LOGIN_MAX_ACCOUNT_FAILURES,
      maxIpFailures: config.LOGIN_MAX_IP_FAILURES,
    });
  const sessionActionRateLimiter =
    deps.sessionActionRateLimiter ||
    new SessionActionRateLimiter({
      windowMs: config.SESSION_HEAVY_ACTION_WINDOW_MS,
      maxRequests: config.SESSION_HEAVY_ACTION_MAX,
    });
  const allowedOrigins = Array.isArray(deps.allowedOrigins)
    ? deps.allowedOrigins
    : config.ALLOWED_ORIGINS;
  const liveStreamManager =
    deps.liveStreamManager ||
    new LiveStreamManager({
      dvrWsUrl: config.MS06_DVR_WS_URL || deriveDefaultDvrWsUrl(config.MS06_BASE_URL),
      strictSsl: config.MS06_STRICT_SSL,
      caCertPath: config.MS06_CA_CERT_PATH,
      maxConcurrentStreams: config.LIVE_STREAM_MAX_CONCURRENT,
      maxStreamsPerAccount: config.LIVE_STREAM_MAX_PER_ACCOUNT,
      maxViewersPerStream: config.LIVE_STREAM_MAX_VIEWERS_PER_STREAM,
      maxCompatTranscoders: config.LIVE_STREAM_MAX_COMPAT_FFMPEG,
      graceCloseMs: config.LIVE_STREAM_GRACE_CLOSE_MS,
      stallTimeoutMs: config.LIVE_STREAM_STALL_TIMEOUT_MS,
      logger,
    });
  const staticServer =
    deps.staticServer ||
    createStaticServer({
      webDistDir: config.WEB_DIST_DIR,
      customSoundsDir: config.CUSTOM_SOUNDS_DIR,
      logger,
    });

  const handleAuthRoutes = createAuthRoutes({
    sessionManager,
    loginRateLimiter,
    logger,
    cartoApiKey: config.CARTO_API_KEY,
  });
  const handleAlarmRoutes = createAlarmRoutes({
    config,
    sessionManager,
    mediaTranscoder,
    customMapEngine,
    loginRateLimiter,
    liveStreamManager,
    webhookNotifier: deps.webhookNotifier || null,
    sessionActionRateLimiter,
    logger,
  });
  const handleReportRoutes = createReportRoutes();
  const handleMediaRoutes = createMediaRoutes({
    mediaCacheDir,
    mediaTranscoder,
    sessionActionRateLimiter,
    logger,
  });
  const handleCustomMapRoutes = createCustomMapRoutes({
    customMapEngine,
    customMapsDir,
    maxFileBytes: config.CUSTOM_MAP_MAX_FILE_BYTES,
    chunkBytes: config.CUSTOM_MAP_CHUNK_BYTES,
    maxPendingPerUser: config.CUSTOM_MAP_MAX_PENDING_PER_USER,
    pendingTtlMs: config.CUSTOM_MAP_PENDING_TTL_MS,
    sessionActionRateLimiter,
    logger,
  });
  const handleStreamRoutes = createStreamRoutes();
  const liveStreamRoutes = createLiveStreamRoutes({
    sessionManager,
    liveStreamManager,
    logger,
  });
  const handleWebhookRoutes = createWebhookRoutes({
    webhookNotifier: deps.webhookNotifier || null,
    workflowDb: deps.workflowDb || null,
    logger,
  });

  const protectedHandlers = [
    handleAlarmRoutes,
    handleReportRoutes,
    handleMediaRoutes,
    handleCustomMapRoutes,
    handleStreamRoutes,
    liveStreamRoutes.handleLiveStreamHttp,
    handleWebhookRoutes,
  ];

  const handler = async (req, res) => {
    const requestId = createRequestId();
    req.requestId = requestId;
    req.allowedOrigins = allowedOrigins;
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Request-Id', requestId);
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(
        204,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, { 'X-Request-Id': requestId }, { allowedOrigins }),
        }
      );
      res.end();
      return;
    }

    const startedAt = Date.now();
    let pathname = '/';

    try {
      // BEFE-01: Parsing URL berada di dalam try/catch agar Host/URL cacat mengembalikan 400 JSON
      let urlObj;
      try {
        const rawHost = String(req.headers.host || 'localhost').trim();
        if (!rawHost || /[\s/\\@#?]/.test(rawHost)) {
          throw new TypeError('Invalid Host header');
        }
        urlObj = new URL(req.url, `http://${rawHost}`);
      } catch {
        sendJson(
          res,
          400,
          { error: 'BAD_REQUEST', message: 'URL atau header Host permintaan tidak valid.' },
          {},
          req
        );
        return;
      }

      pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

      if (
        pathname.startsWith('/api/') &&
        !pathname.includes('/tiles/') &&
        pathname !== '/api/stream' &&
        pathname !== '/api/live-stream/mjpeg'
      ) {
        res.on('finish', () => {
          const durationMs = Date.now() - startedAt;
          const status = res.statusCode;
          const meta = {
            requestId,
            method: req.method,
            path: pathname,
            status,
            durationMs,
          };
          if (status >= 500) {
            logger.error('API request failed', meta);
          } else if (status >= 400 && status !== 401) {
            logger.warn('API request client error', meta);
          } else {
            logger.debug('API request completed', meta);
          }
        });
      }

      // BEFE-04: Unauthenticated liveness probe untuk Nginx / Docker / Kubernetes / PM2 healthcheck
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/healthz') {
        const headers = {
          ...securityHeaders(req, { isHtml: false }),
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Request-Id': requestId,
        };
        if (req.method === 'HEAD') {
          res.writeHead(200, headers);
          res.end();
        } else {
          const body = JSON.stringify({ ok: true, status: 'alive' });
          res.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(body) });
          res.end(body);
        }
        return;
      }

      // --- STATIC PRODUCTION SPA (selalu bisa diakses agar halaman Login tampil; dukung GET & HEAD) ---
      if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) {
        const headOnly = req.method === 'HEAD';
        if (staticServer.tryServeSpa(pathname, res, { headOnly, req })) return;
        res.writeHead(200, {
          ...securityHeaders(req, { isHtml: true }),
          'Content-Type': 'text/html; charset=utf-8',
        });
        if (headOnly) {
          res.end();
        } else {
          res.end(
            '<h2>MineSafeDrive BFF Ready</h2><p>Jalankan <code>npm run build:web</code> terlebih dahulu.</p>'
          );
        }
        return;
      }

      // SEC-12: Validasi CSRF dasar (Origin/Sec-Fetch-Site + Content-Type) pada public auth POST
      if (pathname === '/api/auth/login' && req.method === 'POST') {
        const csrfCheck = verifyCsrfRequest(req, null, {
          allowedOrigins,
          requireToken: false,
          allowedContentTypes: ['application/json'],
        });
        if (!csrfCheck.ok) {
          sendJson(
            res,
            csrfCheck.statusCode,
            { error: csrfCheck.error, message: csrfCheck.message },
            {},
            req
          );
          return;
        }
      } else if (pathname === '/api/auth/logout' && req.method === 'POST') {
        const activeSession = sessionManager.getSessionFromRequest(req);
        const csrfCheck = verifyCsrfRequest(req, activeSession, {
          allowedOrigins,
          requireToken: Boolean(activeSession),
          allowedContentTypes: ['application/json'],
        });
        if (!csrfCheck.ok) {
          sendJson(
            res,
            csrfCheck.statusCode,
            { error: csrfCheck.error, message: csrfCheck.message },
            {},
            req
          );
          return;
        }
      }

      // --- PUBLIC AUTH ROUTES ---
      if (await handleAuthRoutes({ req, res, urlObj, pathname })) return;

      // --- AUTH GUARD UNTUK SEMUA ENDPOINT API LAINNYA ---
      // AUTH-03: Background polling otomatis (/api/health & /api/stream) tidak memperpanjang idle timer sesi
      const isBackgroundPollPath =
        req.method === 'GET' && (pathname === '/api/health' || pathname === '/api/stream');
      const session = sessionManager.getSessionFromRequest(req, {
        touchIdle: !isBackgroundPollPath,
      });
      if (!session) {
        sendJson(
          res,
          401,
          {
            error: 'UNAUTHORIZED',
            message: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.',
          },
          { 'Cache-Control': 'no-store' },
          req
        );
        return;
      }

      // SEC-12: Proteksi CSRF penuh (Origin/Sec-Fetch-Site + Content-Type + X-CSRF-Token) untuk semua mutasi terautentikasi
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        const isBinaryChunk =
          req.method === 'POST' && pathname === '/api/custom-maps/upload/chunk';
        const csrfCheck = verifyCsrfRequest(req, session, {
          allowedOrigins,
          requireToken: true,
          allowedContentTypes: isBinaryChunk ? ['application/octet-stream'] : ['application/json'],
        });
        if (!csrfCheck.ok) {
          sendJson(
            res,
            csrfCheck.statusCode,
            { error: csrfCheck.error, message: csrfCheck.message },
            {},
            req
          );
          return;
        }
      }

      // ARCH-01: Least-Privilege immutable auth context (tanpa client/password/token upstream) + scoped repository
      const auth =
        typeof sessionManager.getPublicAuthContext === 'function'
          ? sessionManager.getPublicAuthContext(session)
          : Object.freeze({
              userId: session.userId,
              userKey: session.userKey,
              sessionId: session.sid,
              loginAt: session.loginAt,
              serverUrl: session.serverUrl,
            });
      req.auth = auth;
      const baseWorkflowDb = deps.workflowDb || session.bridge?.workflowDb || null;
      const scopedDb =
        baseWorkflowDb && typeof baseWorkflowDb.forUser === 'function'
          ? baseWorkflowDb.forUser(auth.userId, session.bridge?.trackerMap || null)
          : null;

      const ctx = {
        req,
        res,
        urlObj,
        pathname,
        auth,
        session: auth,
        scopedDb,
        bridge: session.bridge,
        sseClients: session.sseClients,
      };

      for (const routeHandler of protectedHandlers) {
        if (await routeHandler(ctx)) return;
      }

      sendJson(res, 404, { error: 'Not Found' }, {}, req);
    } catch (err) {
      const code =
        Number(err.statusCode) >= 400 && Number(err.statusCode) < 600 ? Number(err.statusCode) : 500;
      if (code >= 500) {
        logger.error('Unhandled BFF request error', {
          requestId,
          method: req.method,
          path: pathname,
          err,
        });
      }
      if (!res.headersSent) {
        // SEC-09: Jangan pernah membocorkan raw internal error message pada HTTP >= 500
        const safeMessage =
          code >= 500
            ? 'Terjadi kesalahan internal pada server. Silakan coba beberapa saat lagi.'
            : err.message || 'Permintaan tidak valid.';
        sendJson(
          res,
          code,
          {
            error: code >= 500 ? 'INTERNAL_SERVER_ERROR' : safeMessage,
            message: safeMessage,
          },
          {},
          req
        );
      } else {
        try {
          res.end();
        } catch (_) {}
      }
    }
  };

  handler.handleUpgrade = liveStreamRoutes.handleUpgrade;
  handler.closeWss = liveStreamRoutes.closeWss;
  return handler;
}

function startServer() {
  const logger = createDefaultLogger();
  const workflowDb = new WorkflowDb(config.DB_PATH);
  // DB-01: Auto-prune retensi alarm_workflow + WAL checkpoint periodik
  workflowDb.startMaintenance({
    retentionDays: config.WORKFLOW_RETENTION_DAYS,
    logger,
  });
  const customMapEngine = new CustomMapEngine({
    tileCacheDir: config.CUSTOM_MAP_TILES_DIR,
    maxCacheMb: config.CUSTOM_MAP_TILE_CACHE_MAX_MB,
    maxCacheFiles: config.CUSTOM_MAP_TILE_CACHE_MAX_FILES,
    maxConcurrentRenders: config.CUSTOM_MAP_MAX_CONCURRENT_RENDERS,
    logger,
  });
  customMapEngine.startCachePruner();

  const mediaTranscoder = new MediaTranscoder({
    maxConcurrent: config.FFMPEG_MAX_CONCURRENT,
    timeoutMs: config.FFMPEG_TIMEOUT_MS,
    logger,
  });

  const loginRateLimiter = new LoginRateLimiter({
    trustProxy: config.LOGIN_TRUST_PROXY,
    trustedProxies: config.TRUSTED_PROXIES,
    ipWindowMs: config.LOGIN_IP_WINDOW_MS,
    ipMaxRequests: config.LOGIN_IP_MAX_REQUESTS,
    globalWindowMs: config.LOGIN_GLOBAL_WINDOW_MS,
    globalMaxRequests: config.LOGIN_GLOBAL_MAX_REQUESTS,
    maxConcurrentPerIp: config.LOGIN_MAX_CONCURRENT_PER_IP,
    maxConcurrentGlobal: config.LOGIN_MAX_CONCURRENT_GLOBAL,
    failureWindowMs: config.LOGIN_FAILURE_WINDOW_MS,
    maxAccountFailures: config.LOGIN_MAX_ACCOUNT_FAILURES,
    maxIpFailures: config.LOGIN_MAX_IP_FAILURES,
  });
  loginRateLimiter.startCleanup();

  const webhookNotifier = new OutboundWebhookNotifier({
    workflowDb,
    mediaCacheDir: config.MEDIA_CACHE_DIR,
    enabled: config.WEBHOOK_ENABLED,
    timeoutMs: config.WEBHOOK_TIMEOUT_MS,
    maxRetries: config.WEBHOOK_MAX_RETRIES,
    maxQueue: config.WEBHOOK_MAX_QUEUE,
    sendDelayMs: config.WEBHOOK_SEND_DELAY_MS,
    snapshotWaitMs: config.WEBHOOK_SNAPSHOT_WAIT_MS,
    maxSnapshotBytes: config.WEBHOOK_MAX_SNAPSHOT_BYTES,
    allowPrivateUrls: config.WEBHOOK_ALLOW_PRIVATE_URLS,
    timezoneOffsetHours: config.TIMEZONE_OFFSET_HOURS,
    fatigueWindowMin: config.FATIGUE_ESCALATION_WINDOW_MIN,
    fatigueThreshold: config.FATIGUE_ESCALATION_THRESHOLD,
    logger,
  });

  const sessionManager = new SessionManager({
    baseUrl: config.MS06_BASE_URL,
    strictSsl: config.MS06_STRICT_SSL,
    caCertPath: config.MS06_CA_CERT_PATH,
    sessionTtlMs: config.SESSION_TTL_MS,
    sessionIdleTtlMs: config.SESSION_IDLE_TTL_MS,
    maxSessionsPerAccount: config.SESSION_MAX_PER_ACCOUNT,
    maxTotalSessions: config.SESSION_MAX_TOTAL,
    loginTimeoutMs: config.MS06_LOGIN_TIMEOUT_MS,
    loginMaxAttempts: config.MS06_LOGIN_MAX_RETRIES,
    createBridge: (client) => {
      const bridge = new ProductionBridge(client, workflowDb, { logger });
      webhookNotifier.attachBridge(client.userId, bridge);
      return bridge;
    },
    logger,
  });
  sessionManager.startCleanup();

  const liveStreamManager = new LiveStreamManager({
    dvrWsUrl: config.MS06_DVR_WS_URL || deriveDefaultDvrWsUrl(config.MS06_BASE_URL),
    strictSsl: config.MS06_STRICT_SSL,
    caCertPath: config.MS06_CA_CERT_PATH,
    maxConcurrentStreams: config.LIVE_STREAM_MAX_CONCURRENT,
    maxStreamsPerAccount: config.LIVE_STREAM_MAX_PER_ACCOUNT,
    maxViewersPerStream: config.LIVE_STREAM_MAX_VIEWERS_PER_STREAM,
    maxCompatTranscoders: config.LIVE_STREAM_MAX_COMPAT_FFMPEG,
    graceCloseMs: config.LIVE_STREAM_GRACE_CLOSE_MS,
    stallTimeoutMs: config.LIVE_STREAM_STALL_TIMEOUT_MS,
    logger,
  });

  // Production Async LRU Media Cache Pruner (menggantikan [DEV ONLY] cleanup)
  const mediaCachePruner = startMediaCachePruner({
    cacheDir: config.MEDIA_CACHE_DIR,
    maxCacheMb: config.MEDIA_CACHE_MAX_MB,
    maxCacheFiles: config.MEDIA_CACHE_MAX_FILES,
    intervalMs: config.MEDIA_CACHE_PRUNE_INTERVAL_MS,
    logger,
  });

  const requestHandler = createRequestHandler(sessionManager, {
    workflowDb,
    customMapEngine,
    customMapsDir: config.CUSTOM_MAPS_DIR,
    mediaCacheDir: config.MEDIA_CACHE_DIR,
    mediaTranscoder,
    loginRateLimiter,
    liveStreamManager,
    webhookNotifier,
    logger,
  });
  const server = http.createServer(requestHandler);
  // BEFE-04: HTTP Server Timeout Hardening (anti-Slowloris & graceful keep-alive alignment)
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 65000;
  server.requestTimeout = 120000;
  server.on('upgrade', requestHandler.handleUpgrade);

  server.listen(config.PORT, config.HOST, () => {
    const ips = getLocalIPv4s();
    console.log('========================================================================');
    console.log('MineSafeDrive — Fleet Safety & Fatigue Monitoring (MS06 Multi-Account)');
    console.log(`MS06 Upstream : ${config.MS06_BASE_URL}`);
    console.log(`Auth Mode     : Per-Account Login (Shared Bridge per Account)`);
    console.log(
      `Login Shield  : Anti-DDoS aktif (${config.LOGIN_IP_MAX_REQUESTS}/menit per IP, ${config.LOGIN_GLOBAL_MAX_REQUESTS}/menit global, lock ${config.LOGIN_MAX_ACCOUNT_FAILURES}x gagal)`
    );
    console.log(
      `Media Guard   : FFmpeg max ${config.FFMPEG_MAX_CONCURRENT} paralel (timeout ${Math.round(
        config.FFMPEG_TIMEOUT_MS / 1000
      )}s), Tile Cache max ${config.CUSTOM_MAP_TILE_CACHE_MAX_MB} MB`
    );
    console.log(
      `Live Stream   : Max ${config.LIVE_STREAM_MAX_CONCURRENT} stream aktif (shared WS proxy, compat FFmpeg max ${config.LIVE_STREAM_MAX_COMPAT_FFMPEG})`
    );
    console.log(
      `Webhook Alert : ${config.WEBHOOK_ENABLED ? 'Aktif (per-account HTTP POST + HMAC-SHA256)' : 'Nonaktif (WEBHOOK_ENABLED=false)'}`
    );
    console.log(
      `Logging       : level=${config.LOG_LEVEL}, format=${config.LOG_FORMAT}${
        config.LOG_DIR ? `, dir=${config.LOG_DIR}` : ''
      }`
    );
    console.log(`Poll Interval : ${config.POLL_INTERVAL_MS / 1000}s per unique account`);
    console.log(
      `Media Cache   : Async LRU Pruner (max ${config.MEDIA_CACHE_MAX_MB} MB / ${config.MEDIA_CACHE_MAX_FILES} file)`
    );
    console.log(
      `TLS Upstream  : ${config.MS06_STRICT_SSL ? 'Strict SSL aktif' : 'Self-signed mode (MS06_STRICT_SSL=false)'}${
        config.MS06_CA_CERT_PATH ? ` + Custom CA (${config.MS06_CA_CERT_PATH})` : ''
      }`
    );
    console.log(`Web Dashboard : http://localhost:${config.PORT}`);
    for (const ip of ips) {
      console.log(`  LAN/Wi-Fi   : http://${ip.address}:${config.PORT} (${ip.interface})`);
    }
    console.log('Tekan Ctrl+C untuk berhenti.');
    console.log('========================================================================');
  });

  let shuttingDown = false;
  const shutdown = (sig, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Graceful shutdown initiated', { signal: sig, exitCode });
    mediaCachePruner.stop();
    loginRateLimiter.stop();
    liveStreamManager.stopAll();
    webhookNotifier.stop();
    requestHandler.closeWss();
    sessionManager.stopAll();
    customMapEngine.closeAll().catch(() => {});
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
    server.close(() => {
      try {
        workflowDb.close();
      } catch (_) {}
      process.exit(exitCode);
    });
    setTimeout(() => process.exit(exitCode), 2500).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled Promise Rejection', {
      err: reason instanceof Error ? reason : new Error(String(reason)),
    });
  });
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught Exception — initiating safe shutdown', { err });
    shutdown('uncaughtException', 1);
  });

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = {
  ProductionBridge,
  SessionManager,
  LoginRateLimiter,
  MediaTranscoder,
  LiveStreamManager,
  OutboundWebhookNotifier,
  Logger,
  config,
  createRequestHandler,
  buildReportSummary,
  computeFatigueEscalations,
};
