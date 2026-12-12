'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Ms06Client, splitDateRange } = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

test('splitDateRange: keeps <= 6d ranges as 1 chunk and splits 14d/30d/31d into continuous <= 6d chunks', () => {
  const end = new Date('2026-12-13T00:00:00.000Z');

  const chunks24h = splitDateRange(new Date(end.getTime() - 24 * 3600 * 1000), end, 6);
  assert.equal(chunks24h.length, 1);

  const chunks14d = splitDateRange(new Date(end.getTime() - 14 * 24 * 3600 * 1000), end, 6);
  assert.equal(chunks14d.length, 3);
  for (const c of chunks14d) {
    assert.ok(c.endDate.getTime() - c.beginDate.getTime() <= 6 * 24 * 3600 * 1000);
  }
  assert.equal(chunks14d[0].beginDate.getTime(), end.getTime() - 14 * 24 * 3600 * 1000);
  assert.equal(chunks14d[chunks14d.length - 1].endDate.getTime(), end.getTime());

  const chunks30d = splitDateRange(new Date(end.getTime() - 30 * 24 * 3600 * 1000), end, 6);
  assert.equal(chunks30d.length, 5);

  const chunks31d = splitDateRange(new Date(end.getTime() - 31 * 24 * 3600 * 1000), end, 6);
  assert.equal(chunks31d.length, 6);
  for (const c of chunks31d) {
    assert.ok(c.endDate.getTime() - c.beginDate.getTime() < 7 * 24 * 3600 * 1000);
  }
});

test('Ms06Client.getHistoryAlarms: chunks 14d with bounded concurrency and deduplicates records', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.test',
    userId: 'u',
    password: 'p',
  });

  let active = 0;
  let peak = 0;
  let calls = 0;

  client._authedGetJson = async (_path, queryObj) => {
    calls += 1;
    active += 1;
    peak = Math.max(peak, active);
    await sleep(15);
    active -= 1;
    return {
      status: 200,
      json: {
        state: true,
        value: [
          // Duplicate record across windows must be deduplicated
          {
            meitrackeventid: 657,
            tracker_location: {
              id: 1001,
              sn_imei_id: '867934084053448',
              alarm_id: 657,
              gps_info: { l_datetime: '2026-12-05 01:00:00', speed: 40 },
            },
          },
          // Unique per chunk
          {
            meitrackeventid: 19,
            tracker_location: {
              id: 2000 + calls,
              sn_imei_id: '867934084053448',
              alarm_id: 19,
              gps_info: { l_datetime: queryObj.BeginGMT, speed: 75 },
            },
          },
        ],
      },
    };
  };

  const end = new Date('2026-12-13T00:00:00.000Z');
  const begin = new Date(end.getTime() - 14 * 24 * 3600 * 1000);

  const res = await client.getHistoryAlarms({
    imeis: ['867934084053448'],
    beginDate: begin,
    endDate: end,
    chunkDays: 6,
    concurrency: 2,
  });

  assert.equal(calls, 3, '14d range split into 3 chunks of <= 6d');
  assert.ok(peak <= 2, `peak concurrency (${peak}) must be <= 2`);
  assert.equal(res.length, 4, '3 unique chunk records + 1 deduplicated shared record');
});

test('ProductionBridge.fetchAlarmsForRange: rejects > 31d, deduplicates concurrent calls, and caps queryCache RAM', async () => {
  let historyCalls = 0;
  const mockClient = {
    async getHistoryAlarms() {
      historyCalls += 1;
      await sleep(25);
      return [
        {
          meitrackeventid: 657,
          tracker_location: {
            id: 500 + historyCalls,
            sn_imei_id: '111',
            alarm_id: 657,
            gps_info: { l_datetime: '2026-12-10 02:00:00', speed: 45 },
          },
        },
        {
          meitrackeventid: 19,
          tracker_location: {
            id: 600 + historyCalls,
            sn_imei_id: '111',
            alarm_id: 19,
            gps_info: { l_datetime: '2026-12-11 03:00:00', speed: 80 },
          },
        },
      ];
    },
    async getValidatedAlarmsFromReport() {
      return [];
    },
  };

  const mockWorkflowDb = {
    mergeAlarms: (arr) => arr,
    syncFromMs06Handlers: () => 0,
  };

  const bridge = new ProductionBridge(mockClient, mockWorkflowDb, {
    maxReportRangeDays: 31,
    queryCacheTtlMs: 120000,
    queryCacheMaxEntries: 3,
    queryCacheMaxTotalAlarms: 3,
  });
  bridge.trackerMap.set('111', { sn_imei_id: '111', tracker_name: 'DT-01' });

  const end = new Date('2026-12-13T00:00:00.000Z');
  const from32d = new Date(end.getTime() - 32 * 24 * 3600 * 1000).toISOString();
  const from31d = new Date(end.getTime() - 31 * 24 * 3600 * 1000).toISOString();
  const from14d = new Date(end.getTime() - 14 * 24 * 3600 * 1000).toISOString();

  // 1. Rejects 32 days (> 31d guardrail) with 400
  await assert.rejects(
    () => bridge.fetchAlarmsForRange({ from: from32d, to: end.toISOString() }),
    (err) => err.statusCode === 400 && err.message.includes('31 hari')
  );

  // 2. Concurrent calls for same 31d range share ONE upstream request (in-flight dedup)
  const [a1, a2] = await Promise.all([
    bridge.fetchAlarmsForRange({ from: from31d, to: end.toISOString() }),
    bridge.fetchAlarmsForRange({ from: from31d, to: end.toISOString() }),
  ]);
  assert.equal(historyCalls, 1, 'concurrent calls must deduplicate into 1 upstream fetch');
  assert.equal(a1.length, 2);
  assert.equal(a2.length, 2);

  // 3. Subsequent call hits queryCache (still 1 upstream call)
  await bridge.fetchAlarmsForRange({ from: from31d, to: end.toISOString() });
  assert.equal(historyCalls, 1);

  // 4. Adding another 2-alarm entry exceeds queryCacheMaxTotalAlarms (3) -> evicts oldest entry
  await bridge.fetchAlarmsForRange({ from: from14d, to: end.toISOString() });
  assert.equal(historyCalls, 2);
  assert.equal(bridge.queryCache.size, 1, 'oldest cache entry evicted to honor max total alarms cap');
});
