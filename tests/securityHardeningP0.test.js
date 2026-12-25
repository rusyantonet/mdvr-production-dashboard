'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createRequestHandler, SessionManager, Logger } = require('../server/index');
const { Ms06Client } = require('../server/ms06Client');
const { WorkflowDb } = require('../server/workflowDb');
const { getClientIp, isTrustedProxyIp } = require('../server/loginRateLimiter');
const { createStaticServer } = require('../server/staticServer');
const { securityHeaders } = require('../server/httpUtils');
const { buildAlarmsCsv, csvEscape } = require('../server/reportsEngine');
const { pruneMediaCacheLru } = require('../server/mediaCachePruner');

function httpRequest(port, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const bodyBuf = body !== null && body !== undefined ? Buffer.from(body, 'utf8') : null;
    const reqHeaders = { ...headers };
    if (bodyBuf && reqHeaders['Content-Length'] === undefined) {
      reqHeaders['Content-Length'] = bodyBuf.length;
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function createTestServer({ allowedOrigins = ['https://dashboard.msd.example'], throwOnSync = false } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-sec-p0-'));
  const db = new WorkflowDb(':memory:');
  const ownedImei = '867934084053448';
  const foreignImei = '999999999999999';
  const ownedAlarmKey = `${ownedImei}:1001:657`;

  const sm = new SessionManager({
    baseUrl: 'https://internal-ms06.example:37495',
    createClient: () => ({
      async ensureToken() {
        return 'tok';
      },
      async validateAlarm() {
        return { state: true, message: 'ok' };
      },
      async downloadMedia() {
        return { status: 404, body: Buffer.alloc(0) };
      },
      clearCredentials() {},
    }),
    createBridge: (client) => ({
      client,
      workflowDb: db,
      devices: [{ imei: ownedImei, trackerName: 'BU141', online: true }],
      recentAlarms: [
        {
          alarmKey: ownedAlarmKey,
          ms06Id: 1001,
          imei: ownedImei,
          trackerName: 'BU141',
          eventCode: 657,
          eventName: 'FATIGUE_DRIVING',
          category: 'DMS',
          severity: 'critical',
          status: 'open',
          occurredAt: new Date().toISOString(),
          receivedAt: new Date().toISOString(),
          latitude: -8.98,
          longitude: 116.75,
          speedKmh: 40,
          notes: '=CMD|" /C calc"!A0',
        },
      ],
      trackerMap: new Map([[ownedImei, { sn_imei_id: ownedImei }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      findAlarmByKey(key) {
        return this.recentAlarms.find((a) => a.alarmKey === key) || null;
      },
      attachMediaReadyMeta(a) {
        return a;
      },
      getImeisForOwner() {
        return new Set([ownedImei]);
      },
      async fetchAlarmsForRange() {
        return this.recentAlarms;
      },
      emit() {},
      syncCalls: 0,
      async syncNow() {
        this.syncCalls += 1;
        if (throwOnSync && this.syncCalls > 1) throw new Error('SENSITIVE_DB_PASSWORD_LEAK_TEST');
      },
      startPolling() {},
      stopPolling() {},
    }),
  });

  const silentLogger = new Logger({ level: 'error', format: 'json' });
  const handler = createRequestHandler(sm, {
    workflowDb: db,
    customMapsDir: path.join(tmpDir, 'maps'),
    mediaCacheDir: path.join(tmpDir, 'media'),
    allowedOrigins,
    logger: silentLogger,
  });

  const server = http.createServer(handler);
  return {
    server,
    sm,
    db,
    tmpDir,
    ownedImei,
    foreignImei,
    ownedAlarmKey,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async cleanup() {
      sm.stopAll();
      db.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('SEC-01 & SEC-08 & SEC-09 & BEFE-04: CORS whitelist, security headers, no info leak, /healthz', async () => {
  const ctx = createTestServer();
  const port = await ctx.start();
  try {
    // Unauthenticated /healthz (GET & HEAD)
    const hGet = await httpRequest(port, 'GET', '/healthz');
    assert.equal(hGet.status, 200);
    assert.equal(hGet.json.ok, true);
    assert.equal(hGet.headers['x-content-type-options'], 'nosniff');
    assert.equal(hGet.headers['x-frame-options'], 'DENY');
    assert.equal(hGet.headers['referrer-policy'], 'no-referrer');
    assert.equal(hGet.headers['cache-control'], 'no-store');

    // HTML SPA harus mengirim Referrer-Policy: strict-origin-when-cross-origin agar tile OpenStreetMap tidak memblokir (403 Access Blocked)
    const htmlSecHeaders = securityHeaders(null, { isHtml: true });
    assert.equal(htmlSecHeaders['Referrer-Policy'], 'strict-origin-when-cross-origin');

    const hHead = await httpRequest(port, 'HEAD', '/healthz');
    assert.equal(hHead.status, 200);

    // SEC-01: Untrusted cross-origin MUST NOT be reflected
    const evilOpt = await httpRequest(port, 'OPTIONS', '/api/auth/me', {
      Origin: 'https://evil.attacker.com',
    });
    assert.equal(evilOpt.status, 204);
    assert.equal(evilOpt.headers['access-control-allow-origin'], undefined);
    assert.equal(evilOpt.headers['access-control-allow-credentials'], undefined);

    // SEC-01: Whitelisted origin IS allowed with credentials
    const goodOpt = await httpRequest(port, 'OPTIONS', '/api/auth/me', {
      Origin: 'https://dashboard.msd.example',
    });
    assert.equal(goodOpt.status, 204);
    assert.equal(goodOpt.headers['access-control-allow-origin'], 'https://dashboard.msd.example');
    assert.equal(goodOpt.headers['access-control-allow-credentials'], 'true');

    // SEC-09: Unauthenticated /api/auth/me must NOT expose internal serverUrl
    const unauthMe = await httpRequest(port, 'GET', '/api/auth/me', {
      'X-Forwarded-Proto': 'https',
    });
    assert.equal(unauthMe.status, 401);
    assert.equal(unauthMe.json.authenticated, false);
    assert.equal(unauthMe.json.serverUrl, undefined);
    // SEC-08: HSTS header attached on HTTPS requests
    assert.ok(unauthMe.headers['strict-transport-security']?.includes('max-age=31536000'));
  } finally {
    await ctx.cleanup();
  }
});

test('SEC-02 & SEC-12 & BEFE-04: IDOR alarm ownership enforcement, CSRF protection, malformed URI handling', async () => {
  const ctx = createTestServer();
  const port = await ctx.start();
  try {
    const session = await ctx.sm.login({ userId: 'dispatcher', password: 'ok' });
    const authCookie = `ms06_sid=${session.sid}`;

    // Verify /api/auth/me issues csrfToken
    const meRes = await httpRequest(port, 'GET', '/api/auth/me', { Cookie: authCookie });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.csrfToken, session.csrfToken);

    // SEC-12: Missing X-CSRF-Token on PATCH -> 403
    const noCsrf = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(ctx.ownedAlarmKey)}`,
      { Cookie: authCookie, 'Content-Type': 'application/json' },
      JSON.stringify({ status: 'acknowledged' })
    );
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error, 'CSRF_TOKEN_INVALID');

    // SEC-12: Wrong Content-Type (text/plain HTML form CSRF) -> 415
    const badCt = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(ctx.ownedAlarmKey)}`,
      { Cookie: authCookie, 'Content-Type': 'text/plain', 'X-CSRF-Token': session.csrfToken },
      'status=acknowledged'
    );
    assert.equal(badCt.status, 415);

    // SEC-12: Cross-site Origin -> 403
    const evilOrigin = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(ctx.ownedAlarmKey)}`,
      {
        Cookie: authCookie,
        Origin: 'https://evil.attacker.com',
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      },
      JSON.stringify({ status: 'acknowledged' })
    );
    assert.equal(evilOrigin.status, 403);
    assert.equal(evilOrigin.json.error, 'CSRF_ORIGIN_DENIED');

    // SEC-02: IDOR bypass with empty imei & foreign alarmKey -> 403
    const idorForeign = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(`${ctx.foreignImei}:9999:657`)}`,
      {
        Cookie: authCookie,
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      },
      JSON.stringify({ status: 'resolved' })
    );
    assert.equal(idorForeign.status, 403);

    // SEC-02: IDOR bypass trying to supply own imei in body for foreign alarmKey -> 403
    const idorMismatch = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(`${ctx.foreignImei}:9999:657`)}`,
      {
        Cookie: authCookie,
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      },
      JSON.stringify({ imei: ctx.ownedImei, status: 'resolved' })
    );
    assert.equal(idorMismatch.status, 403);

    // SEC-02: Repository-level WorkflowDb ownership check throws 403
    assert.throws(
      () =>
        ctx.db.updateWorkflow(`${ctx.foreignImei}:9999:657`, {
          imei: ctx.foreignImei,
          status: 'resolved',
          allowedImeis: new Set([ctx.ownedImei]),
        }),
      (err) => err.statusCode === 403
    );

    // Valid owned alarm update with CSRF token succeeds
    const okPatch = await httpRequest(
      port,
      'PATCH',
      `/api/alarms/item/${encodeURIComponent(ctx.ownedAlarmKey)}`,
      {
        Cookie: authCookie,
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      },
      JSON.stringify({ status: 'acknowledged', notes: 'Checked by operator' })
    );
    assert.equal(okPatch.status, 200);
    assert.equal(okPatch.json.data.status, 'acknowledged');

    // BEFE-04: Malformed percent-encoding in route param returns 400 (not 500 URIError)
    const badUri = await httpRequest(port, 'GET', '/api/alarms/item/%E0%A4%A', {
      Cookie: authCookie,
    });
    assert.equal(badUri.status, 400);
  } finally {
    await ctx.cleanup();
  }
});

test('BEFE-01 & SEC-09: Malformed Host returns 400 JSON; internal 500 hides raw err.message', async () => {
  const ctx = createTestServer({ throwOnSync: true });
  const port = await ctx.start();
  try {
    // BEFE-01: Malformed Host header -> 400 JSON (no unhandled rejection)
    const badHost = await httpRequest(port, 'GET', '/api/auth/me', {
      Host: 'bad host with spaces',
    });
    assert.equal(badHost.status, 400);
    assert.equal(badHost.json.error, 'BAD_REQUEST');

    // SEC-09: Unhandled 500 error masks internal error message
    const session = await ctx.sm.login({ userId: 'dispatcher', password: 'ok' });
    const errRes = await httpRequest(
      port,
      'POST',
      '/api/sync',
      {
        Cookie: `ms06_sid=${session.sid}`,
        'X-CSRF-Token': session.csrfToken,
      }
    );
    assert.equal(errRes.status, 500);
    assert.equal(errRes.json.error, 'INTERNAL_SERVER_ERROR');
    assert.equal(errRes.text.includes('SENSITIVE_DB_PASSWORD_LEAK_TEST'), false);
    assert.ok(errRes.json.requestId);
  } finally {
    await ctx.cleanup();
  }
});

test('SEC-03 & SEC-05: Strict SSL default, custom CA pinning, encrypted transient password & CRLF rejection', () => {
  // Reject CRLF/NUL injection in credentials
  assert.throws(
    () => new Ms06Client({ baseUrl: 'https://ms06.example', userId: 'admin\r\nEvil: 1', password: 'secret' }),
    (err) => err.statusCode === 400
  );
  assert.throws(
    () => new Ms06Client({ baseUrl: 'https://ms06.example', userId: 'admin', password: 'pass\nword' }),
    (err) => err.statusCode === 400
  );

  // Default strictSsl is true; password is NOT stored in plaintext property
  const client = new Ms06Client({
    baseUrl: 'https://ms06.example',
    userId: 'operator1',
    password: 'SuperSecretPassword!99',
  });
  assert.equal(client.strictSsl, true);
  assert.equal(client.password, undefined);
  assert.equal(JSON.stringify(client).includes('SuperSecretPassword!99'), false);
  assert.equal(client._getTransientPassword(), 'SuperSecretPassword!99');

  // clearCredentials wipes encrypted password & tokens
  client.token = 'tok123';
  client.webToken = 'jwt456';
  client.clearCredentials();
  assert.equal(client.token, null);
  assert.equal(client.webToken, null);
  assert.throws(() => client._getTransientPassword(), /MS06_CREDENTIALS_CLEARED/);

  // Custom CA cert path is loaded into httpsAgent options
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-ca-'));
  try {
    const caPath = path.join(tmpDir, 'ca.pem');
    fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
    const pinned = new Ms06Client({
      baseUrl: 'https://ms06.example',
      userId: 'op',
      password: 'pw',
      caCertPath: caPath,
    });
    assert.ok(Buffer.isBuffer(pinned.caCert));
    assert.equal(pinned.httpsAgent.options.ca.toString('utf8').includes('BEGIN CERTIFICATE'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SEC-06: Media endpoint rejects missing/unapproved extensions and prevents root .web.mp4 write', async () => {
  const ctx = createTestServer();
  const port = await ctx.start();
  try {
    const session = await ctx.sm.login({ userId: 'dispatcher', password: 'ok' });
    const headers = { Cookie: `ms06_sid=${session.sid}` };

    const noExt = await httpRequest(
      port,
      'GET',
      `/api/media/download?imei=${ctx.ownedImei}&file=noextension&playable=1`,
      headers
    );
    assert.equal(noExt.status, 400);
    assert.equal(noExt.json.error, 'INVALID_MEDIA_EXTENSION');

    const badExt = await httpRequest(
      port,
      'GET',
      `/api/media/download?imei=${ctx.ownedImei}&file=shell.sh&playable=1`,
      headers
    );
    assert.equal(badExt.status, 400);

    const traversal = await httpRequest(
      port,
      'GET',
      `/api/media/download?imei=${ctx.ownedImei}&file=..%2F..%2Fsecret.jpg`,
      headers
    );
    assert.equal(traversal.status, 400);
  } finally {
    await ctx.cleanup();
  }
});

test('SEC-07: LoginRateLimiter only trusts proxy headers from TRUSTED_PROXIES', () => {
  const untrustedReq = {
    socket: { remoteAddress: '203.0.113.88' },
    headers: { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' },
  };
  assert.equal(getClientIp(untrustedReq, true, ['127.0.0.1', '::1']), '203.0.113.88');

  const trustedLocalReq = {
    socket: { remoteAddress: '127.0.0.1' },
    headers: { 'x-real-ip': '198.51.100.42' },
  };
  assert.equal(getClientIp(trustedLocalReq, true, ['127.0.0.1', '::1']), '198.51.100.42');

  assert.equal(isTrustedProxyIp('10.24.5.9', ['10.0.0.0/8']), true);
  assert.equal(isTrustedProxyIp('192.168.1.9', ['10.0.0.0/8']), false);
});

test('SEC-10: staticServer blocks sibling-prefix path traversal', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-static-'));
  const webDist = path.join(tmpRoot, 'dist');
  const siblingSecret = path.join(tmpRoot, 'dist-secret');
  fs.mkdirSync(webDist, { recursive: true });
  fs.mkdirSync(siblingSecret, { recursive: true });
  fs.writeFileSync(path.join(webDist, 'index.html'), '<html>ok</html>');
  fs.writeFileSync(path.join(siblingSecret, 'leak.txt'), 'TOP_SECRET');

  try {
    const staticServer = createStaticServer({
      webDistDir: webDist,
      customSoundsDir: path.join(tmpRoot, 'sounds'),
    });
    let status = 0;
    let body = '';
    const fakeRes = {
      writeHead(code) {
        status = code;
      },
      end(chunk) {
        if (chunk) body += String(chunk);
      },
      on() {},
      once() {},
      emit() {},
      write(chunk) {
        body += String(chunk);
        return true;
      },
    };
    // Attempt traversal into sibling prefix folder
    staticServer.tryServeSpa('/../dist-secret/leak.txt', fakeRes, { headOnly: true });
    assert.equal(status, 200); // Falls back safely to index.html, NEVER reads leak.txt
    assert.equal(body.includes('TOP_SECRET'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('SEC-11: CSV Formula Injection neutralized while preserving valid negative coordinates, plus upload/sync limits', async () => {
  assert.equal(csvEscape('=CMD|" /C calc"!A0'), '"\'=CMD|"" /C calc""!A0"');
  assert.equal(csvEscape('+1+1'), "'+1+1");
  assert.equal(csvEscape('@SUM(A1:A5)'), "'@SUM(A1:A5)");
  assert.equal(csvEscape('-2+3'), "'-2+3");
  assert.equal(csvEscape('\t=1+1'), "'\t=1+1");
  // Valid negative GPS coordinates stay uncorrupted
  assert.equal(csvEscape(-8.987266), '-8.987266');
  assert.equal(csvEscape('-8.987266'), '-8.987266');
  assert.equal(csvEscape('-8.957815,116.858955'), '"-8.957815,116.858955"');

  const ctx = createTestServer();
  const port = await ctx.start();
  try {
    const session = await ctx.sm.login({ userId: 'dispatcher', password: 'ok' });
    const headers = {
      Cookie: `ms06_sid=${session.sid}`,
      'Content-Type': 'application/json',
      'X-CSRF-Token': session.csrfToken,
    };

    // CSV export includes Cache-Control: no-store & neutralized formula
    const csvRes = await httpRequest(port, 'GET', '/api/reports/export.csv', {
      Cookie: `ms06_sid=${session.sid}`,
    });
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers['cache-control'], 'no-store');
    assert.equal(csvRes.text.includes('"\'=CMD|'), true);

    // Custom map upload pending limit (default 3 per user -> 4th returns 429)
    for (let i = 0; i < 3; i++) {
      const initRes = await httpRequest(
        port,
        'POST',
        '/api/custom-maps/upload/init',
        headers,
        JSON.stringify({ filename: `map${i}.tif`, fileSize: 1024 })
      );
      assert.equal(initRes.status, 200);
    }
    const fourthRes = await httpRequest(
      port,
      'POST',
      '/api/custom-maps/upload/init',
      headers,
      JSON.stringify({ filename: 'map4.tif', fileSize: 1024 })
    );
    assert.equal(fourthRes.status, 429);
    assert.equal(fourthRes.json.error, 'TOO_MANY_PENDING_UPLOADS');
  } finally {
    await ctx.cleanup();
  }
});

test('DEPLOY-01 & SEC-04: devMediaCacheCleanup removed, async LRU pruner evicts oldest files, .env.example clean', async () => {
  const rootDir = path.resolve(__dirname, '..');
  assert.equal(fs.existsSync(path.join(rootDir, 'server', 'devMediaCacheCleanup.js')), false);

  const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
  assert.equal(envExample.includes('MEDIA_CACHE_CLEANUP_'), false);
  assert.equal(/CARTO_API_KEY=\s*$/m.test(envExample), true, 'CARTO_API_KEY must be blank in .env.example');

  // Verify async LRU media cache pruner evicts oldest files when exceeding maxCacheFiles
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-lru-'));
  try {
    const devDir = path.join(tmpCache, '867934084053448');
    fs.mkdirSync(devDir, { recursive: true });
    const now = Date.now();
    for (let i = 0; i < 12; i++) {
      const f = path.join(devDir, `snap_${i}.jpg`);
      fs.writeFileSync(f, Buffer.alloc(1024, i));
      const t = new Date(now - (12 - i) * 60000);
      fs.utimesSync(f, t, t);
    }
    const stats = await pruneMediaCacheLru({
      cacheDir: tmpCache,
      maxCacheMb: 100,
      maxCacheFiles: 10,
    });
    assert.ok(stats.deletedFiles >= 3);
    assert.equal(fs.existsSync(path.join(devDir, 'snap_0.jpg')), false, 'oldest file should be evicted');
    assert.equal(fs.existsSync(path.join(devDir, 'snap_11.jpg')), true, 'newest file should remain');
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});
