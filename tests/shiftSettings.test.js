'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { WorkflowDb } = require('../server/workflowDb');
const { buildReportSummary, getShiftForHour } = require('../server/reportsEngine');
const { createRequestHandler, SessionManager, Logger } = require('../server/index');

function httpRequest(port, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const bodyStr = body === null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const reqHeaders = { Connection: 'close', ...headers };
    if (bodyStr !== null) {
      reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);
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
    if (bodyStr !== null) req.write(bodyStr);
    req.end();
  });
}

test('WorkflowDb: per-account shift settings defaults, upsert, isolation, validation, and reset', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-shift-db-'));
  const dbPath = path.join(tmpDir, 'workflow.db');
  const db = new WorkflowDb(dbPath);

  try {
    const userA = db.forUser('site_kalimantan', ['111']);
    const userB = db.forUser('site_sumatra', ['222']);

    // Default fallback
    const defA = userA.getShiftSettings();
    assert.equal(defA.isCustom, false);
    assert.equal(defA.timezoneOffsetHours, 8);
    assert.equal(defA.shiftDayStartHour, 6);
    assert.equal(defA.shiftNightStartHour, 18);
    assert.equal(defA.updatedAt, null);

    // Upsert for userA
    const savedA = userA.upsertShiftSettings({
      timezoneOffsetHours: 7,
      shiftDayStartHour: 7,
      shiftNightStartHour: 19,
    });
    assert.equal(savedA.isCustom, true);
    assert.equal(savedA.timezoneOffsetHours, 7);
    assert.equal(savedA.shiftDayStartHour, 7);
    assert.equal(savedA.shiftNightStartHour, 19);
    assert.ok(savedA.updatedAt);

    // Strict isolation: userB remains at default
    const readB = userB.getShiftSettings();
    assert.equal(readB.isCustom, false);
    assert.equal(readB.timezoneOffsetHours, 8);
    assert.equal(readB.shiftDayStartHour, 6);
    assert.equal(readB.shiftNightStartHour, 18);

    // Validation errors
    assert.throws(
      () =>
        userA.upsertShiftSettings({
          timezoneOffsetHours: 8,
          shiftDayStartHour: 7,
          shiftNightStartHour: 7,
        }),
      (err) => err.statusCode === 400
    );
    assert.throws(
      () =>
        userA.upsertShiftSettings({
          timezoneOffsetHours: 20,
          shiftDayStartHour: 6,
          shiftNightStartHour: 18,
        }),
      (err) => err.statusCode === 400
    );
    assert.throws(
      () =>
        userA.upsertShiftSettings({
          timezoneOffsetHours: 8,
          shiftDayStartHour: -1,
          shiftNightStartHour: 18,
        }),
      (err) => err.statusCode === 400
    );

    // Reset restores default
    const resetA = userA.resetShiftSettings();
    assert.equal(resetA.isCustom, false);
    assert.equal(resetA.timezoneOffsetHours, 8);
    assert.equal(resetA.shiftDayStartHour, 6);
    assert.equal(resetA.shiftNightStartHour, 18);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reportsEngine: getShiftForHour and buildReportSummary respect custom shift & wrap-around', () => {
  // Normal 07:00–19:00
  assert.equal(getShiftForHour(6, 7, 19), 'night');
  assert.equal(getShiftForHour(7, 7, 19), 'day');
  assert.equal(getShiftForHour(18, 7, 19), 'day');
  assert.equal(getShiftForHour(19, 7, 19), 'night');

  // Wrap-around 20:00–08:00
  assert.equal(getShiftForHour(20, 20, 8), 'day');
  assert.equal(getShiftForHour(2, 20, 8), 'day');
  assert.equal(getShiftForHour(8, 20, 8), 'night');
  assert.equal(getShiftForHour(19, 20, 8), 'night');

  // Event at 11:30 UTC:
  // - In WIB (UTC+7) -> 18:30 local -> Shift Siang for 07:00–19:00
  // - In WITA (UTC+8) -> 19:30 local -> Shift Malam for 06:00–18:00
  const alarm = {
    alarmKey: 'k_shift_1',
    imei: '111',
    trackerName: 'DT-01',
    eventCode: 657,
    eventName: 'FATIGUE_DRIVING',
    category: 'DMS',
    severity: 'critical',
    status: 'open',
    validation: null,
    occurredAt: '2026-12-20T11:30:00.000Z',
    speedKmh: 35,
  };
  const devices = [{ imei: '111', trackerName: 'DT-01', trackerType: 'MD600', online: true }];

  const wibSummary = buildReportSummary(
    [alarm],
    devices,
    { from: '2026-12-20T00:00:00.000Z', to: '2026-12-20T23:59:59.000Z' },
    { timezoneOffsetHours: 7, shiftDayStartHour: 7, shiftNightStartHour: 19 }
  );
  assert.equal(wibSummary.shiftAnalytics.timezoneLabel, 'WIB · UTC+7');
  assert.equal(wibSummary.shiftAnalytics.dayShiftLabel, 'Shift Siang (07:00–19:00)');
  assert.equal(wibSummary.shiftAnalytics.day.total, 1);
  assert.equal(wibSummary.shiftAnalytics.night.total, 0);

  const witaSummary = buildReportSummary(
    [alarm],
    devices,
    { from: '2026-12-20T00:00:00.000Z', to: '2026-12-20T23:59:59.000Z' },
    { timezoneOffsetHours: 8, shiftDayStartHour: 6, shiftNightStartHour: 18 }
  );
  assert.equal(witaSummary.shiftAnalytics.timezoneLabel, 'WITA · UTC+8');
  assert.equal(witaSummary.shiftAnalytics.day.total, 0);
  assert.equal(witaSummary.shiftAnalytics.night.total, 1);
});

test('httpIntegration: /api/settings/shift persists per account and drives /api/reports/summary', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-shift-http-'));
  const workflowDb = new WorkflowDb(path.join(tmpDir, 'workflow.db'));

  const sharedAlarm = {
    alarmKey: 'k_http_shift',
    imei: '111',
    trackerName: 'BU141',
    eventCode: 657,
    eventName: 'FATIGUE_DRIVING',
    category: 'DMS',
    severity: 'critical',
    status: 'open',
    validation: null,
    occurredAt: '2026-12-20T11:30:00.000Z', // 18:30 WIB / 19:30 WITA
    speedKmh: 40,
  };

  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    workflowDb,
    createClient: () => ({
      async ensureToken() {
        return 'tok';
      },
    }),
    createBridge: (client) => ({
      client,
      devices: [{ imei: '111', trackerName: 'BU141', trackerType: 'MD600', online: true }],
      recentAlarms: [sharedAlarm],
      trackerMap: new Map([['111', { sn_imei_id: '111' }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      async syncNow() {},
      startPolling() {},
      stopPolling() {},
      async fetchAlarmsForRange() {
        return [sharedAlarm];
      },
    }),
  });

  const silentLogger = new Logger({ level: 'error', format: 'json' });
  const handler = createRequestHandler(sm, {
    workflowDb,
    customMapsDir: path.join(tmpDir, 'maps'),
    mediaCacheDir: path.join(tmpDir, 'media'),
    logger: silentLogger,
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const sessA = await sm.login({ userId: 'akun_a', password: 'ok' });
    const sessB = await sm.login({ userId: 'akun_b', password: 'ok' });
    const authA = {
      Cookie: `ms06_sid=${sessA.sid}`,
      'X-CSRF-Token': sessA.csrfToken,
      Origin: `http://127.0.0.1:${port}`,
    };
    const authB = {
      Cookie: `ms06_sid=${sessB.sid}`,
      'X-CSRF-Token': sessB.csrfToken,
      Origin: `http://127.0.0.1:${port}`,
    };

    // 1. Default GET
    const getDef = await httpRequest(port, 'GET', '/api/settings/shift', { headers: authA });
    assert.equal(getDef.status, 200);
    assert.equal(getDef.json.data.isCustom, false);
    assert.equal(getDef.json.data.timezoneOffsetHours, 8);

    // 2. Reject invalid PUT (dayStart === nightStart)
    const badPut = await httpRequest(port, 'PUT', '/api/settings/shift', {
      headers: authA,
      body: { timezoneOffsetHours: 7, shiftDayStartHour: 8, shiftNightStartHour: 8 },
    });
    assert.equal(badPut.status, 400);

    // 3. Valid PUT for akun_a: WIB 07:00–19:00
    const putA = await httpRequest(port, 'PUT', '/api/settings/shift', {
      headers: authA,
      body: { timezoneOffsetHours: 7, shiftDayStartHour: 7, shiftNightStartHour: 19 },
    });
    assert.equal(putA.status, 200);
    assert.equal(putA.json.data.isCustom, true);
    assert.equal(putA.json.data.timezoneOffsetHours, 7);
    assert.equal(putA.json.data.shiftDayStartHour, 7);
    assert.equal(putA.json.data.shiftNightStartHour, 19);

    // 4. Reports summary reflects akun_a's shift (day=1) while akun_b still uses default WITA 06–18 (night=1)
    const rangeQs = 'from=2026-12-20T00:00:00.000Z&to=2026-12-20T23:59:59.000Z';
    const repA = await httpRequest(port, 'GET', `/api/reports/summary?${rangeQs}`, {
      headers: authA,
    });
    assert.equal(repA.status, 200);
    assert.equal(repA.json.data.shiftAnalytics.timezoneLabel, 'WIB · UTC+7');
    assert.equal(repA.json.data.shiftAnalytics.dayShiftLabel, 'Shift Siang (07:00–19:00)');
    assert.equal(repA.json.data.shiftAnalytics.day.total, 1);
    assert.equal(repA.json.data.shiftAnalytics.night.total, 0);

    const repB = await httpRequest(port, 'GET', `/api/reports/summary?${rangeQs}`, {
      headers: authB,
    });
    assert.equal(repB.status, 200);
    assert.equal(repB.json.data.shiftAnalytics.timezoneLabel, 'WITA · UTC+8');
    assert.equal(repB.json.data.shiftAnalytics.day.total, 0);
    assert.equal(repB.json.data.shiftAnalytics.night.total, 1);

    // 5. DELETE resets akun_a back to default
    const delA = await httpRequest(port, 'DELETE', '/api/settings/shift', { headers: authA });
    assert.equal(delA.status, 200);
    assert.equal(delA.json.data.isCustom, false);
    assert.equal(delA.json.data.timezoneOffsetHours, 8);
  } finally {
    sm.stopAll();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    workflowDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
