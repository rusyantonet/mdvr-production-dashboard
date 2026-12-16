'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { Ms06Client, parseJwtExpMs, isWebAuthExpiredResponse } = require('../server/ms06Client');
const { SessionManager } = require('../server/sessionManager');
const { WorkflowDb } = require('../server/workflowDb');
const { createRequestHandler, Logger } = require('../server/index');

function makeFakeJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.signature`;
}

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

test('AUTH-01: _authedWebRequest auto-refreshes JWT on HTTP 200 state:false (token expired) across Web MS06 methods', async () => {
  assert.equal(isWebAuthExpiredResponse(401, null), true);
  assert.equal(isWebAuthExpiredResponse(200, { state: false, message: 'Token expired' }), true);
  assert.equal(isWebAuthExpiredResponse(200, { state: false, code: 401, message: 'failed' }), true);
  assert.equal(isWebAuthExpiredResponse(200, { state: true, message: 'falied', value: [] }), false);

  const client = new Ms06Client({
    baseUrl: 'https://ms06.example',
    userId: 'op1',
    password: 'pw1',
  });

  let webLoginCalls = 0;
  let locCalls = 0;
  let treeCalls = 0;

  client.ensureWebAuth = async (forceRefresh) => {
    if (forceRefresh || !client.webToken) {
      webLoginCalls += 1;
      client.webToken = `jwt_v${webLoginCalls}`;
      client.webSssid = 'sssid_ok';
    }
    return { token: client.webToken, sssid: client.webSssid };
  };

  client._request = async (urlStr, opts) => {
    if (urlStr.includes('/Location/GetAllLastLocations')) {
      locCalls += 1;
      if (locCalls === 1) {
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ state: false, message: 'Invalid token please login again' })),
        };
      }
      return {
        status: 200,
        headers: {},
        body: Buffer.from(JSON.stringify({ state: true, value: [{ tracker: { imei: '111' } }] })),
      };
    }
    if (urlStr.includes('/User/GetSimpleUser')) {
      treeCalls += 1;
      if (treeCalls === 1) {
        return {
          status: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ state: false, errorMessage: 'Auth session expired' })),
        };
      }
      return {
        status: 200,
        headers: {},
        body: Buffer.from(JSON.stringify({ state: true, value: { account: 'op1', trackers: [] } })),
      };
    }
    throw new Error(`Unexpected URL: ${urlStr} (${opts.method})`);
  };

  const locs = await client.getAllWebLastLocations();
  assert.equal(locs.length, 1);
  assert.equal(locCalls, 2, 'must retry GetAllLastLocations after HTTP 200 token expired');
  assert.equal(webLoginCalls, 2);

  const tree = await client.getSimpleUserTree();
  assert.equal(tree.account, 'op1');
  assert.equal(treeCalls, 2, 'must retry GetSimpleUser after HTTP 200 auth expired');
  assert.equal(webLoginCalls, 3);
});

test('AUTH-02: parseJwtExpMs parses JWT exp claim and ensureWebAuth proactively refreshes 60s before expiry', async () => {
  const futureExpSec = Math.floor(Date.now() / 1000) + 3600;
  const freshJwt = makeFakeJwt({ exp: futureExpSec, useraccount: 'admin' });
  assert.equal(parseJwtExpMs(freshJwt), futureExpSec * 1000);
  assert.equal(parseJwtExpMs('not-a-jwt'), null);

  const client = new Ms06Client({
    baseUrl: 'https://ms06.example',
    userId: 'op1',
    password: 'pw1',
  });

  let loginCalls = 0;
  client._request = async () => {
    loginCalls += 1;
    // First token expires in 30s (within 60s buffer -> next call MUST refresh proactively!)
    // Second token expires in 3600s (-> third call MUST reuse cached token!)
    const expSec = Math.floor(Date.now() / 1000) + (loginCalls === 1 ? 30 : 3600);
    return {
      status: 200,
      headers: {},
      body: Buffer.from(
        JSON.stringify({
          state: true,
          value: { userToken: makeFakeJwt({ exp: expSec }), sssid: 'sssid_1' },
        })
      ),
    };
  };

  await client.ensureWebAuth(false);
  assert.equal(loginCalls, 1);
  assert.ok(typeof client.webTokenExpiresAt === 'number');

  // Within 60s of exp -> proactive refresh triggers automatically
  await client.ensureWebAuth(false);
  assert.equal(loginCalls, 2);

  // Far from exp -> reuses cached JWT without calling upstream
  await client.ensureWebAuth(false);
  assert.equal(loginCalls, 2);
});

test('AUTH-03 & AUTH-04: Absolute vs Idle TTL, non-touch background polling, session caps, and Web JWT preservation', async () => {
  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    sessionTtlMs: 10_000, // 10s absolute max lifetime
    sessionIdleTtlMs: 3_000, // 3s idle timeout
    maxSessionsPerAccount: 2,
    maxTotalSessions: 3,
    createClient: ({ userId, password }) => {
      const c = new Ms06Client({ baseUrl: 'https://example.test', userId, password });
      c.ensureToken = async () => 'tok_ok';
      return c;
    },
    createBridge: (client) => ({
      client,
      devices: [{ imei: '111' }],
      initialPollDone: true,
      async syncNow() {},
      startPolling() {},
      stopPolling() {},
    }),
  });

  const s1 = await sm.login({ userId: 'alice', password: 'pw' });
  // Simulate active Web JWT on s1's client
  const validExpSec = Math.floor(Date.now() / 1000) + 1800;
  s1.bridge.client.webToken = makeFakeJwt({ exp: validExpSec });
  s1.bridge.client.webSssid = 'sssid_preserved';
  s1.bridge.client.webTokenAcquiredAt = Date.now();
  s1.bridge.client.webTokenExpiresAt = validExpSec * 1000;

  // AUTH-04: 2nd login for same account preserves valid Web JWT on shared bridge
  const s2 = await sm.login({ userId: 'alice', password: 'pw' });
  assert.equal(s2.bridge.client.webSssid, 'sssid_preserved');
  assert.ok(s2.bridge.client.webToken);

  // AUTH-04: 3rd login for same account evicts oldest session (maxSessionsPerAccount=2)
  s1.lastActiveAt = Date.now() - 500;
  const s3 = await sm.login({ userId: 'alice', password: 'pw' });
  assert.equal(sm.sessions.has(s1.sid), false, 'oldest session must be evicted');
  assert.equal(sm.sessions.has(s2.sid), true);
  assert.equal(sm.sessions.has(s3.sid), true);

  // AUTH-03: Background poll (touchIdle: false) does NOT extend lastActiveAt
  const baseTime = s3.lastActiveAt;
  const fakeReq = { headers: { cookie: `ms06_sid=${s3.sid}` } };
  const pollHit = sm.getSessionFromRequest(fakeReq, { touchIdle: false, now: baseTime + 2000 });
  assert.ok(pollHit);
  assert.equal(s3.lastActiveAt, baseTime, 'background poll must not touch idle timestamp');

  // Idle timeout expires after > 3000ms without interactive activity
  const idleExpired = sm.getSessionFromRequest(fakeReq, { touchIdle: false, now: baseTime + 3500 });
  assert.equal(idleExpired, null);
  assert.equal(sm.sessions.has(s3.sid), false);

  // Absolute Max TTL expires even if continuously active
  const fakeReq2 = { headers: { cookie: `ms06_sid=${s2.sid}` } };
  const tLogin = s2.loginAtMs;
  assert.ok(sm.getSessionFromRequest(fakeReq2, { touchIdle: true, now: tLogin + 2500 }));
  assert.ok(sm.getSessionFromRequest(fakeReq2, { touchIdle: true, now: tLogin + 5000 }));
  assert.ok(sm.getSessionFromRequest(fakeReq2, { touchIdle: true, now: tLogin + 7500 }));
  assert.ok(sm.getSessionFromRequest(fakeReq2, { touchIdle: true, now: tLogin + 9500 }));
  const absExpired = sm.getSessionFromRequest(fakeReq2, { touchIdle: true, now: tLogin + 10500 });
  assert.equal(absExpired, null, 'session must expire after absolute max lifetime');

  sm.stopAll();
});

test('AUTH-05 & ARCH-01: Failed re-login preserves active session; ctx.auth is frozen least-privilege & WorkflowDb.forUser isolates tenants', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-w2-'));
  const db = new WorkflowDb(':memory:');
  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: ({ userId, password }) => ({
      userId,
      async ensureToken() {
        if (password !== 'goodpass') throw new Error('MS06_LOGIN_FAILED: Wrong password');
        return 'tok';
      },
      clearCredentials() {},
    }),
    createBridge: (client) => ({
      client,
      workflowDb: db,
      devices: [{ imei: '111', online: true }],
      recentAlarms: [],
      trackerMap: new Map([['111', { sn_imei_id: '111' }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      async syncNow() {},
      startPolling() {},
      stopPolling() {},
    }),
  });

  const handler = createRequestHandler(sm, {
    workflowDb: db,
    customMapsDir: path.join(tmpDir, 'maps'),
    mediaCacheDir: path.join(tmpDir, 'media'),
    logger: new Logger({ level: 'error', format: 'json' }),
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. Login cleanly
    const s1 = await sm.login({ userId: 'operator1', password: 'goodpass' });

    // 2. AUTH-05: Attempt re-login with WRONG password while sending existing cookie
    const failedRelogin = await httpRequest(
      port,
      'POST',
      '/api/auth/login',
      {
        Cookie: `ms06_sid=${s1.sid}`,
        'Content-Type': 'application/json',
      },
      JSON.stringify({ userId: 'operator1', password: 'wrongpassword' })
    );
    assert.equal(failedRelogin.status, 401);

    // Existing active session MUST still be alive!
    const stillAuthed = await httpRequest(port, 'GET', '/api/auth/me', {
      Cookie: `ms06_sid=${s1.sid}`,
    });
    assert.equal(stillAuthed.status, 200);
    assert.equal(stillAuthed.json.authenticated, true);

    // 3. ARCH-01: getPublicAuthContext is frozen and excludes upstream client/password/tokens
    const authCtx = sm.getPublicAuthContext(s1);
    assert.equal(Object.isFrozen(authCtx), true);
    assert.equal(authCtx.client, undefined);
    assert.equal(authCtx.password, undefined);
    assert.equal(authCtx.csrfToken, undefined);

    // 4. ARCH-01: WorkflowDb.forUser enforces strict tenant scoping for custom maps & alarm workflow
    const repoA = db.forUser('alice', new Set(['111']));
    const repoB = db.forUser('bob', new Set(['222']));
    repoA.createCustomMap({
      id: 'map_a',
      name: 'Pit A',
      originalFilename: 'a.tif',
      filePath: '/tmp/a.tif',
      bounds: { south: 0, west: 0, north: 1, east: 1 },
      center: { lat: 0.5, lng: 0.5 },
    });
    assert.equal(repoA.listCustomMaps().length, 1);
    assert.equal(repoB.listCustomMaps().length, 0);
    assert.equal(repoB.getCustomMap('map_a'), null);
    assert.throws(
      () => repoB.updateAlarmWorkflow('111:55:657', { imei: '111', status: 'resolved' }),
      (err) => err.statusCode === 403
    );
  } finally {
    sm.stopAll();
    db.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BEFE-06: Built Service Worker stamps unique CACHE_VERSION while bypassing /api/* and /sounds/*', () => {
  const rootDir = path.resolve(__dirname, '..');
  const publicSw = fs.readFileSync(path.join(rootDir, 'web', 'public', 'sw.js'), 'utf8');
  assert.equal(publicSw.includes('__MSD_SW_VERSION__'), true);
  assert.equal(publicSw.includes("url.pathname.startsWith('/api/')"), true);

  const distSwPath = path.join(rootDir, 'web', 'dist', 'sw.js');
  if (fs.existsSync(distSwPath)) {
    const distSw = fs.readFileSync(distSwPath, 'utf8');
    assert.equal(distSw.includes('__MSD_SW_VERSION__'), false, 'dist/sw.js must have stamped release version');
  }

  // Pastikan /sw.js dilayani dengan CSP yang mengizinkan connect-src 'self' (BUKAN default-src 'none')
  const { createStaticServer } = require('../server/staticServer');
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-sw-csp-'));
  try {
    fs.writeFileSync(path.join(tmpDist, 'sw.js'), 'self.addEventListener("fetch", () => {});', 'utf8');
    const staticServer = createStaticServer({
      webDistDir: tmpDist,
      customSoundsDir: path.join(tmpDist, 'sounds'),
    });
    let capturedHeaders = null;
    const mockRes = {
      writeHead(_status, headers) {
        capturedHeaders = headers;
      },
      end() {},
    };
    const served = staticServer.tryServeSpa('/sw.js', mockRes, { headOnly: true });
    assert.equal(served, true);
    const csp = String(capturedHeaders?.['Content-Security-Policy'] || '');
    assert.equal(csp.includes("connect-src 'self'"), true, `sw.js CSP must allow connect-src 'self', got: ${csp}`);
    assert.equal(csp.includes("default-src 'none'"), false, `sw.js CSP must NOT use default-src 'none', got: ${csp}`);
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});
