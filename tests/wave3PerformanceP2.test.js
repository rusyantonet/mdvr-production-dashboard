'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const { Ms06Client, ALLOWED_ALARM_CODES, getAlarmCategory } = require('../server/ms06Client');
const eventCatalog = require('../server/ms06/eventCatalog');
const { ProductionBridge } = require('../server/productionBridge');
const { WorkflowDb } = require('../server/workflowDb');
const { CustomMapEngine, TILE_CACHE_VERSION } = require('../server/customMapEngine');
const { createRequestHandler, SessionManager, Logger } = require('../server/index');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function httpRequestRaw(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('API-01 & API-02 & ARCH-02: literal comma AlarmTypes, incremental live polling, decoupled LastLocation & extracted eventCatalog', async () => {
  // ARCH-02: eventCatalog exports match ms06Client re-exports & keep BSD-before-DMS invariant
  assert.deepEqual(eventCatalog.ALLOWED_ALARM_CODES, ALLOWED_ALARM_CODES);
  assert.equal(eventCatalog.getAlarmCategory(670), 'BSD');
  assert.equal(getAlarmCategory(670), 'BSD');

  // API-01 & API-02: Verify literal commas in _authedGetJson & parallel batching in getLastLocations
  const client = new Ms06Client({ baseUrl: 'https://ms06.example', userId: 'u', password: 'p' });
  client.token = 'tok_test';
  client.tokenAcquiredAt = Date.now();
  const seenUrls = [];
  let active = 0;
  let peak = 0;
  client._getJson = async (urlStr) => {
    seenUrls.push(urlStr);
    active += 1;
    peak = Math.max(peak, active);
    await sleep(15);
    active -= 1;
    return { status: 200, json: { state: true, value: [{ sn_imei_id: '1' }] } };
  };

  const imeis120 = Array.from({ length: 120 }, (_, i) => `86793408000${String(i).padStart(4, '0')}`);
  const locs = await client.getLastLocations(imeis120, 3);
  assert.equal(locs.length, 3); // 3 batches of 50+50+20
  assert.ok(peak >= 2, `getLastLocations must run batches in parallel (peak=${peak})`);
  assert.equal(seenUrls[0].includes('%2C'), false, 'Imeis commas must stay literal');

  // Verify ProductionBridge incremental polling (tick 1 = 24h, tick 2 = 15m) & decoupled OpenAPI LastLocation
  const historyWindowsMin = [];
  let openApiLocCalls = 0;
  let historyAlarmTypesSeen = '';
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);

  const mockClient = {
    async getTrackers() {
      return [{ sn_imei_id: '111', tracker_name: 'DT-01' }];
    },
    async getSimpleUserTree() {
      return null;
    },
    async getLastLocations() {
      openApiLocCalls += 1;
      return [{ sn_imei_id: '111', gsm_signal: 24 }];
    },
    async getAllWebLastLocations() {
      return [{ tracker: { imei: '111', name: 'DT-01' }, lastLoc: { online: true, speed: 30 } }];
    },
    async getHistoryAlarms({ beginDate, endDate, alarmTypes }) {
      historyAlarmTypesSeen = alarmTypes;
      historyWindowsMin.push(Math.round((endDate.getTime() - beginDate.getTime()) / 60000));
      return [
        {
          meitrackeventid: 657,
          tracker_location: {
            id: 100 + historyWindowsMin.length,
            sn_imei_id: '111',
            alarm_id: 657,
            gps_info: { l_datetime: nowIso, speed: 35 },
          },
        },
      ];
    },
    async getValidatedAlarmsFromReport() {
      return [];
    },
  };

  const db = new WorkflowDb(':memory:');
  try {
    const bridge = new ProductionBridge(mockClient, db, {
      incrementalWindowMin: 15,
      openApiLastLocIntervalMs: 120000,
    });
    await bridge.syncNow();
    await bridge.syncNow();

    assert.equal(historyWindowsMin[0], 24 * 60, 'initial sync must cover 24h');
    assert.equal(historyWindowsMin[1], 15, 'subsequent sync must be incremental 15m');
    assert.equal(historyAlarmTypesSeen, ALLOWED_ALARM_CODES.join(','));
    assert.equal(openApiLocCalls, 1, 'OpenAPI LastLocation must not be called again within 2m interval');
    assert.equal(bridge.recentAlarms.length, 2, 'rolling 24h buffer merges both alarms');
  } finally {
    db.close();
  }
});

test('API-03: getValidatedAlarmsFromReport batches IMEIs by 30 and paginates when page hits limit', async () => {
  const client = new Ms06Client({ baseUrl: 'https://ms06.example', userId: 'u', password: 'p' });
  const calls = [];
  client._authedWebRequest = async (buildReq) => {
    const spec = buildReq({ token: 't', sssid: 's' });
    calls.push({ url: spec.url, imeisCount: spec.headers['X-Imeis'].split(',').length });
    const urlObj = new URL(spec.url);
    const offset = Number(urlObj.searchParams.get('offset') || 0);
    // For batch 1 only, simulate 100 rows on page 0 -> triggers page 1 (offset=100)
    const isFirstBatch = spec.headers['X-Imeis'].startsWith('imei_0,');
    if (isFirstBatch && offset === 0) {
      const rows = Array.from({ length: 100 }, (_, idx) => ({
        monitor_object: 'DT-01',
        event_id: 657,
        start_time: `2026-12-15 10:${String(Math.floor(idx / 60)).padStart(2, '0')}:${String(idx % 60).padStart(2, '0')}`,
        handle_state: 'Confirmed (True Alarm)(Checked)',
        handle: 'op1',
        handle_time: '2026-12-15 11:00:00',
      }));
      return { status: 200, json: { state: true, value: [{ type: 'Total.Detail', device: [{ rows }] }] } };
    }
    return { status: 200, json: { state: true, value: [{ type: 'Total.Detail', device: [] }] } };
  };

  const imeis = Array.from({ length: 65 }, (_, i) => `imei_${i}`);
  const out = await client.getValidatedAlarmsFromReport({
    imeis,
    beginDate: new Date('2026-12-15T00:00:00Z'),
    endDate: new Date('2026-12-15T12:00:00Z'),
    imeiBatchSize: 30,
    pageLimit: 100,
    maxPages: 3,
  });

  // 3 batches (30, 30, 5) + 1 extra pagination call on batch 1 = 4 calls total
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.imeisCount <= 30));
  assert.equal(out.length, 100);
});

test('API-04 & PERF-BE-02 & PERF-BE-04: Gzip compression > 4KB, single-pass summary, and single-flight atomic media download', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-w3-'));
  const db = new WorkflowDb(':memory:');
  let mediaDownloadCalls = 0;

  // Build 120 alarms (> 4 KB JSON payload to trigger Gzip compression!)
  const sampleAlarms = Array.from({ length: 120 }, (_, i) => ({
    alarmKey: `111:${1000 + i}:${i % 2 === 0 ? 657 : 19}`,
    imei: '111',
    trackerName: `UNIT-${i}`,
    eventCode: i % 2 === 0 ? 657 : 19,
    eventName: i % 2 === 0 ? 'FATIGUE_LEVEL1' : 'SPEEDING',
    category: i % 2 === 0 ? 'DMS' : 'OVERSPEED',
    severity: i % 2 === 0 ? 'critical' : 'high',
    status: i < 40 ? 'open' : i < 80 ? 'acknowledged' : 'resolved',
    validation: i < 30 ? 'true_alarm' : i < 50 ? 'false_alarm' : null,
    occurredAt: new Date(Date.now() - i * 1000).toISOString(),
    notes: 'Sample telemetry note payload padding for gzip verification',
  }));

  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: () => ({
      async ensureToken() {
        return 'tok';
      },
      async downloadMediaToFile(_imei, _file, destPath) {
        mediaDownloadCalls += 1;
        await sleep(30);
        // Valid minimal JPEG header + bytes
        const jpegBuf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0xaa)]);
        fs.writeFileSync(destPath, jpegBuf);
        return { status: 200, bytes: jpegBuf.length, headers: {} };
      },
      clearCredentials() {},
    }),
    createBridge: (client) => ({
      client,
      workflowDb: db,
      devices: [{ imei: '111', online: true }],
      recentAlarms: sampleAlarms,
      trackerMap: new Map([['111', { sn_imei_id: '111' }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      async fetchAlarmsForRange() {
        return sampleAlarms;
      },
      markMediaReady() {},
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
    const session = await sm.login({ userId: 'perfuser', password: 'ok' });
    const cookie = `ms06_sid=${session.sid}`;

    // API-04 & PERF-BE-04: Large /api/alarms response is gzip-compressed & 1-pass summary is exact
    const resGzip = await httpRequestRaw(port, 'GET', '/api/alarms?limit=5000', {
      Cookie: cookie,
      'Accept-Encoding': 'gzip, deflate',
    });
    assert.equal(resGzip.status, 200);
    assert.equal(resGzip.headers['content-encoding'], 'gzip');
    assert.ok(String(resGzip.headers['vary'] || '').toLowerCase().includes('accept-encoding'));
    const decoded = JSON.parse(zlib.gunzipSync(resGzip.body).toString('utf8'));
    assert.equal(decoded.summary.total, 120);
    assert.equal(decoded.summary.open, 40);
    assert.equal(decoded.summary.acknowledged, 40);
    assert.equal(decoded.summary.resolved, 40);
    assert.equal(decoded.summary.critical, 60);
    assert.equal(decoded.summary.criticalOpen, 20);
    assert.equal(decoded.summary.overspeed, 60);
    assert.equal(decoded.summary.overspeedOpen, 20);
    assert.equal(decoded.summary.trueAlarms, 30);
    assert.equal(decoded.summary.falseAlarms, 20);
    assert.equal(decoded.summary.unvalidatedAlarms, 70);

    // PERF-BE-02: 5 concurrent downloads for the same file share ONE upstream streaming download + atomic write
    const downloads = await Promise.all(
      Array.from({ length: 5 }, () =>
        httpRequestRaw(port, 'GET', '/api/media/download?imei=111&file=snap1.jpg', { Cookie: cookie })
      )
    );
    assert.equal(mediaDownloadCalls, 1, 'concurrent downloads must deduplicate via single-flight lock');
    for (const d of downloads) {
      assert.equal(d.status, 200);
      assert.equal(d.body[0], 0xff);
      assert.equal(d.body[1], 0xd8);
    }
    const leftovers = fs.readdirSync(path.join(tmpDir, 'media', '111')).filter((f) => f.endsWith('.tmp'));
    assert.equal(leftovers.length, 0, 'no .tmp partial files left after atomic rename');
  } finally {
    sm.stopAll();
    db.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DB-01 & PERF-BE-01: SQLite alarm_workflow retention prune and async CustomMapEngine tile cache prune', async () => {
  // DB-01: pruneAlarmWorkflow removes rows older than retentionDays
  const db = new WorkflowDb(':memory:');
  try {
    const oldIso = new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString();
    const recentIso = new Date().toISOString();
    db.db
      .prepare(
        `INSERT INTO alarm_workflow (alarm_key, imei, status, updated_at) VALUES (?, ?, 'resolved', ?)`
      )
      .run('111:old:657', '111', oldIso);
    db.db
      .prepare(
        `INSERT INTO alarm_workflow (alarm_key, imei, status, updated_at) VALUES (?, ?, 'open', ?)`
      )
      .run('111:new:657', '111', recentIso);

    const deleted = db.pruneAlarmWorkflow(180);
    assert.equal(deleted, 1);
    const remaining = db.db.prepare(`SELECT alarm_key FROM alarm_workflow`).all();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].alarm_key, '111:new:657');
  } finally {
    db.close();
  }

  // PERF-BE-01: pruneTileCacheAsync evicts oldest PNG tiles non-blockingly
  const tmpTiles = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-async-tiles-'));
  try {
    const engine = new CustomMapEngine({
      tileCacheDir: tmpTiles,
      maxCacheMb: 64,
      maxCacheFiles: 100,
      maxConcurrentRenders: 2,
    });
    const dir = path.join(tmpTiles, TILE_CACHE_VERSION, 'u1', 'm1', '12', '10');
    fs.mkdirSync(dir, { recursive: true });
    const baseSec = Math.floor(Date.now() / 1000) - 300;
    for (let i = 0; i < 115; i += 1) {
      const f = path.join(dir, `${i}.png`);
      fs.writeFileSync(f, Buffer.alloc(64, 2));
      fs.utimesSync(f, baseSec + i, baseSec + i);
    }
    const stats = await engine.pruneTileCacheAsync();
    assert.equal(stats.deletedFiles, 25);
    assert.equal(stats.remainingFiles, 90);
    assert.equal(fs.existsSync(path.join(dir, '0.png')), false);
    assert.equal(fs.existsSync(path.join(dir, '114.png')), true);
  } finally {
    fs.rmSync(tmpTiles, { recursive: true, force: true });
  }
});

test('SCALE-100: background non-blocking 24h full reconcile & lightweight fleet_update alarmsChanged flag', async () => {
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const delayedIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  let reconcileCalls = 0;

  const mockClient = {
    async getTrackers() {
      return [{ sn_imei_id: '222', tracker_name: 'DT-100' }];
    },
    async getSimpleUserTree() {
      return null;
    },
    async getLastLocations() {
      return [{ sn_imei_id: '222', gsm_signal: 22 }];
    },
    async getAllWebLastLocations() {
      return [{ tracker: { imei: '222', name: 'DT-100' }, lastLoc: { online: true, speed: 28 } }];
    },
    async getHistoryAlarms({ beginDate, endDate }) {
      const spanMin = Math.round((endDate.getTime() - beginDate.getTime()) / 60000);
      if (spanMin >= 23 * 60) {
        reconcileCalls += 1;
        if (reconcileCalls === 2) {
          // Simulasikan query 24 jam lambat di background (50ms) yang menemukan alarm susulan blank spot
          await sleep(50);
          return [
            {
              meitrackeventid: 657,
              tracker_location: { id: 1, sn_imei_id: '222', alarm_id: 657, gps_info: { l_datetime: nowIso, speed: 30 } },
            },
            {
              meitrackeventid: 673,
              tracker_location: { id: 2, sn_imei_id: '222', alarm_id: 673, gps_info: { l_datetime: delayedIso, speed: 25 } },
            },
          ];
        }
        return [
          {
            meitrackeventid: 657,
            tracker_location: { id: 1, sn_imei_id: '222', alarm_id: 657, gps_info: { l_datetime: nowIso, speed: 30 } },
          },
        ];
      }
      // Incremental 15m selalu cepat (< 5ms)
      return [
        {
          meitrackeventid: 657,
          tracker_location: { id: 1, sn_imei_id: '222', alarm_id: 657, gps_info: { l_datetime: nowIso, speed: 30 } },
        },
      ];
    },
    async getValidatedAlarmsFromReport() {
      return [];
    },
  };

  const db = new WorkflowDb(':memory:');
  try {
    const bridge = new ProductionBridge(mockClient, db, {
      incrementalWindowMin: 15,
      fullReconcileIntervalMs: 60000,
    });
    const fleetUpdates = [];
    const bulkUpdates = [];
    bridge.on('fleet_update', (p) => fleetUpdates.push(p));
    bridge.on('alarm_updated', (p) => {
      if (p?.bulk) bulkUpdates.push(p);
    });

    // Tick 1: initial sync (blocking 24h)
    await bridge.syncNow();
    assert.equal(reconcileCalls, 1);
    assert.equal(bridge.recentAlarms.length, 1);

    // Paksa jatuh tempo full reconcile lalu jalankan tick 2 -> syncNow() harus selesai cepat (< 35ms) non-blocking
    bridge.lastFullAlarmSyncAt = Date.now() - 120000;
    const t0 = Date.now();
    await bridge.syncNow();
    const tickElapsed = Date.now() - t0;
    assert.ok(tickElapsed < 40, `syncNow() must stay non-blocking during background reconcile (took ${tickElapsed}ms)`);
    assert.equal(fleetUpdates[fleetUpdates.length - 1].alarmsChanged, false, 'routine tick emits alarmsChanged=false');

    // Tunggu background reconcile selesai -> alarm susulan blank spot harus ter-merge & emit bulk alarm_updated
    await sleep(90);
    assert.equal(reconcileCalls, 2);
    assert.equal(bridge.recentAlarms.length, 2);
    assert.ok(bulkUpdates.some((u) => u.source === 'full_reconcile'));

    // Manual forceFull harus menandai alarmsChanged=true
    await bridge.syncNow({ forceFull: true });
    assert.equal(fleetUpdates[fleetUpdates.length - 1].alarmsChanged, true);
  } finally {
    db.close();
  }
});
