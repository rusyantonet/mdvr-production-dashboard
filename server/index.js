'use strict';

const http = require('http');
const { config, ensureRuntimeDirs } = require('./config');
const { Logger, createRequestId } = require('./logger');
const { getLocalIPv4s, corsHeaders, sendJson } = require('./httpUtils');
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
const { startDevMediaCacheCleanup } = require('./devMediaCacheCleanup');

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
  const liveStreamManager =
    deps.liveStreamManager ||
    new LiveStreamManager({
      dvrWsUrl: config.MS06_DVR_WS_URL || deriveDefaultDvrWsUrl(config.MS06_BASE_URL),
      strictSsl: config.MS06_STRICT_SSL,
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
    logger,
  });
  const handleReportRoutes = createReportRoutes();
  const handleMediaRoutes = createMediaRoutes({
    mediaCacheDir,
    mediaTranscoder,
    logger,
  });
  const handleCustomMapRoutes = createCustomMapRoutes({
    customMapEngine,
    customMapsDir,
    maxFileBytes: config.CUSTOM_MAP_MAX_FILE_BYTES,
    chunkBytes: config.CUSTOM_MAP_CHUNK_BYTES,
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
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Request-Id', requestId);
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req, { 'X-Request-Id': requestId }));
      res.end();
      return;
    }

    const startedAt = Date.now();
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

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

    try {
      // --- STATIC PRODUCTION SPA (selalu bisa diakses agar halaman Login tampil; dukung GET & HEAD) ---
      if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) {
        const headOnly = req.method === 'HEAD';
        if (staticServer.tryServeSpa(pathname, res, { headOnly })) return;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (headOnly) {
          res.end();
        } else {
          res.end(
            '<h2>MineSafeDrive BFF Ready</h2><p>Jalankan <code>npm run build:web</code> terlebih dahulu.</p>'
          );
        }
        return;
      }

      // --- PUBLIC AUTH ROUTES ---
      if (await handleAuthRoutes({ req, res, urlObj, pathname })) return;

      // --- AUTH GUARD UNTUK SEMUA ENDPOINT API LAINNYA ---
      const session = sessionManager.getSessionFromRequest(req);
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

      const ctx = {
        req,
        res,
        urlObj,
        pathname,
        session,
        bridge: session.bridge,
        sseClients: session.sseClients,
      };

      for (const handler of protectedHandlers) {
        if (await handler(ctx)) return;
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
        sendJson(res, code, { error: err.message || 'Internal Server Error' }, {}, req);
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
  const customMapEngine = new CustomMapEngine({
    tileCacheDir: config.CUSTOM_MAP_TILES_DIR,
    maxCacheMb: config.CUSTOM_MAP_TILE_CACHE_MAX_MB,
    maxCacheFiles: config.CUSTOM_MAP_TILE_CACHE_MAX_FILES,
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
    sessionTtlMs: config.SESSION_TTL_MS,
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
    maxConcurrentStreams: config.LIVE_STREAM_MAX_CONCURRENT,
    maxStreamsPerAccount: config.LIVE_STREAM_MAX_PER_ACCOUNT,
    maxViewersPerStream: config.LIVE_STREAM_MAX_VIEWERS_PER_STREAM,
    maxCompatTranscoders: config.LIVE_STREAM_MAX_COMPAT_FFMPEG,
    graceCloseMs: config.LIVE_STREAM_GRACE_CLOSE_MS,
    stallTimeoutMs: config.LIVE_STREAM_STALL_TIMEOUT_MS,
    logger,
  });

  // [DEV ONLY] Hapus baris ini saat tahap deployment
  const mediaCleanup = startDevMediaCacheCleanup({
    cacheDir: config.MEDIA_CACHE_DIR,
    enabled: config.MEDIA_CACHE_CLEANUP_ENABLED,
    maxAgeDays: config.MEDIA_CACHE_MAX_AGE_DAYS,
    intervalMs: config.MEDIA_CACHE_CLEANUP_INTERVAL_MS,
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
    if (config.MEDIA_CACHE_CLEANUP_ENABLED) {
      console.log(`Media Cleanup : [DEV ONLY] Auto-hapus cache > ${config.MEDIA_CACHE_MAX_AGE_DAYS} hari`);
    }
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
    mediaCleanup.stop();
    loginRateLimiter.stop();
    liveStreamManager.stopAll();
    webhookNotifier.stop();
    requestHandler.closeWss();
    sessionManager.stopAll();
    customMapEngine.closeAll().catch(() => {});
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
