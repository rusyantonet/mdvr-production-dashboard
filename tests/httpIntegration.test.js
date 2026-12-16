'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRequestHandler, SessionManager, Logger } = require('../server/index');

function httpRequest(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers },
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
    req.end();
  });
}

test('httpIntegration: attaches X-Request-Id and serves enriched /api/health diagnostics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-http-'));
  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: () => ({
      async ensureToken() {
        return 'tok';
      },
    }),
    createBridge: (client) => ({
      client,
      devices: [{ imei: '111', online: true }],
      recentAlarms: [{ alarmKey: 'k1', status: 'open' }],
      trackerMap: new Map([['111', { sn_imei_id: '111' }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      async syncNow() {},
      startPolling() {},
      stopPolling() {},
    }),
  });

  const silentLogger = new Logger({ level: 'error', format: 'json' });
  const handler = createRequestHandler(sm, {
    customMapsDir: path.join(tmpDir, 'maps'),
    mediaCacheDir: path.join(tmpDir, 'media'),
    logger: silentLogger,
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 0. Unauthenticated /healthz liveness probe returns 200 without leaking internal stats
    const liveness = await httpRequest(port, 'GET', '/healthz');
    assert.equal(liveness.status, 200);
    assert.equal(liveness.json.ok, true);

    // 1. Unauthenticated /api/health returns 401 with X-Request-Id header and body.requestId
    const unauth = await httpRequest(port, 'GET', '/api/health');
    assert.equal(unauth.status, 401);
    assert.ok(unauth.headers['x-request-id']?.startsWith('req_'));
    assert.equal(unauth.json.requestId, unauth.headers['x-request-id']);

    // 2. Login via SessionManager and query /api/health with cookie
    const session = await sm.login({ userId: 'tester', password: 'ok' });
    const health = await httpRequest(port, 'GET', '/api/health', {
      Cookie: `ms06_sid=${session.sid}`,
    });
    assert.equal(health.status, 200);
    assert.ok(health.headers['x-request-id']?.startsWith('req_'));
    assert.equal(health.json.status, 'ok');
    assert.equal(health.json.localIps, undefined, 'localIps must not be leaked');
    assert.equal(health.json.diagnostics.sessions, undefined, 'cross-account sessions must not be leaked');
    assert.ok(typeof health.json.diagnostics.memoryMb.rss === 'number');
    assert.ok(typeof health.json.diagnostics.mediaTranscoder.maxConcurrent === 'number');
    assert.ok(typeof health.json.diagnostics.customMaps.maxCacheMb === 'number');
  } finally {
    sm.stopAll();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
