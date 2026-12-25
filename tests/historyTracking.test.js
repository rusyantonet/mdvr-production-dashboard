'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  Ms06Client,
  formatMs06LocalPlus8Space,
  buildMultipartFormData,
  parseHistoryTrackPayload,
} = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');
const { buildHistoryTrackCsv } = require('../server/reportsEngine');

test('historyTracking: formatMs06LocalPlus8Space and buildMultipartFormData format properly', () => {
  const formatted = formatMs06LocalPlus8Space('2026-12-15T03:00:58.000Z');
  assert.equal(formatted, '2026-12-15 11:00:58');

  const form = buildMultipartFormData([
    ['sssidArray[]', 'ABC123'],
    ['fromTime', '2026-12-15 11:00:58'],
    ['speedCompare', '>=0'],
  ]);
  assert.match(form.contentType, /^multipart\/form-data; boundary=----MineSafeDriveBoundary/);
  const bodyStr = form.body.toString('utf8');
  assert.ok(bodyStr.includes('name="sssidArray[]"'));
  assert.ok(bodyStr.includes('ABC123'));
  assert.ok(bodyStr.includes('name="speedCompare"'));
  assert.ok(bodyStr.includes('>=0'));
});

test('historyTracking: parseHistoryTrackPayload filters invalid GPS, extracts stops, ACC, and strict 4-category safety alarms', () => {
  const rawItems = [
    // Invalid GPS (gpsAvailable false) -> filtered
    {
      id: 100,
      gpsAvailable: false,
      latitude: -8.987,
      longitude: 116.757,
      gpsTime: '2026-12-15 11:00:00',
      speed: 0,
      eventId: 35,
    },
    // Invalid GPS (0, 0) -> filtered
    {
      id: 101,
      gpsAvailable: true,
      latitude: 0,
      longitude: 0,
      gpsTime: '2026-12-15 11:00:10',
      speed: 0,
      eventId: 35,
    },
    // Compressed stop with MS06 typo parkingDurtion
    {
      id: 102,
      gpsAvailable: true,
      latitude: -8.9872,
      longitude: 116.7571,
      timestamp: '2026-12-15 11:00:58',
      gpsTime: '2026-12-15 11:30:58',
      parkingStartTime: '2026-12-15 11:00:58',
      parkingEndTime: '2026-12-15 11:30:58',
      parkingDurtion: '00:30:00',
      isStop: true,
      isParking: true,
      speed: 0,
      direction: 0,
      trackerState: '0000',
      journey: 10000000,
      satellites: 14,
      eventId: 35, // non-safety device event
    },
    // Safety DMS alarm (#662) with meidaInfo typo & extendAlarmInfo
    {
      id: 103,
      gpsAvailable: true,
      latitude: -8.986,
      longitude: 116.758,
      gpsTime: '2026-12-15 11:40:00',
      speed: 32,
      direction: 63,
      trackerState: '0200',
      journey: 10002500,
      satellites: 16,
      eventId: 662,
      extendAlarmInfo: 'snap_662.jpg,2,1,2,clip_662.mp4',
      meidaInfo: {
        picList: [{ path: 'snap_662.jpg', chno: 1 }],
        videoList: [{ path1: 'D:\\MS06\\Upload\\clip_662.mp4', chno: 1 }],
      },
    },
    // Duplicate of id 103 -> deduplicated
    {
      id: 103,
      gpsAvailable: true,
      latitude: -8.986,
      longitude: 116.758,
      gpsTime: '2026-12-15 11:40:00',
      speed: 32,
      eventId: 662,
    },
    // BSD alarm (#671 must be BSD, not DMS!)
    {
      id: 104,
      gpsAvailable: true,
      latitude: -8.985,
      longitude: 116.759,
      gpsTime: '2026-12-15 11:45:00',
      speed: 44,
      direction: 90,
      trackerState: '0200',
      journey: 10005000,
      satellites: 15,
      eventId: 671,
    },
    // Overspeed (#19)
    {
      id: 105,
      gpsAvailable: true,
      latitude: -8.984,
      longitude: 116.76,
      gpsTime: '2026-12-15 11:50:00',
      speed: 62,
      direction: 120,
      trackerState: '0200',
      journey: 10008000,
      satellites: 15,
      eventId: 19,
    },
    // Non-safety event (29 Device Reboot) -> must NOT appear in alarmPins
    {
      id: 106,
      gpsAvailable: true,
      latitude: -8.983,
      longitude: 116.761,
      gpsTime: '2026-12-15 11:55:00',
      speed: 20,
      direction: 130,
      trackerState: '0200',
      journey: 10009550,
      satellites: 15,
      eventId: 29,
    },
  ];

  const parsed = parseHistoryTrackPayload(rawItems, {
    imei: '868291072145382',
    trackerName: 'BU089',
    totalRawRecords: 20,
    pageCount: 1,
    truncated: false,
  });

  assert.equal(parsed.summary.filteredInvalidPoints, 2);
  assert.equal(parsed.summary.totalPoints, 5);
  assert.equal(parsed.summary.stopCount, 1);
  assert.equal(parsed.summary.alarmCount, 3);
  assert.equal(parsed.summary.totalDistanceKm, 9.55);
  assert.equal(parsed.summary.maxSpeedKmh, 62);
  assert.equal(parsed.summary.stoppedDurationSec, 1800);
  assert.equal(parsed.summary.stoppedDuration, '00:30:00');
  assert.equal(parsed.points[0].accOn, false);
  assert.equal(parsed.points[1].accOn, true);

  // Verify strict 4-category alarm pins & BSD precedence
  assert.deepEqual(
    parsed.alarmPins.map((p) => [p.eventCode, p.category]),
    [
      [662, 'DMS'],
      [671, 'BSD'],
      [19, 'OVERSPEED'],
    ]
  );
  assert.equal(parsed.alarmPins[0].media.snapshotFile, 'snap_662.jpg');
  assert.equal(parsed.alarmPins[0].media.videoFile, 'clip_662.mp4');
  assert.match(parsed.alarmPins[0].media.snapshotUrl, /^\/api\/media\/download\?imei=868291072145382/);
});

test('historyTracking: Ms06Client.getHistoryTrack paginates using pagination.endIndex + 1 and retries 401', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.local:37495',
    userId: 'demo',
    password: 'secret',
  });

  let authCalls = 0;
  client.ensureWebAuth = async (forceRefresh) => {
    authCalls += 1;
    return { token: forceRefresh ? 'tok-2' : 'tok-1', sssid: 'acct-sssid' };
  };

  const requestedFromIndexes = [];
  let callNum = 0;
  client._request = async (_url, opts) => {
    callNum += 1;
    const bodyText = opts.body.toString('utf8');
    const m = bodyText.match(/name="fromIndex"\r\n\r\n(\d+)/);
    const fromIdx = m ? Number(m[1]) : -1;
    requestedFromIndexes.push(fromIdx);

    // Simulasi 401 pada panggilan pertama -> harus retry dengan refresh token
    if (callNum === 1) {
      return { status: 401, body: Buffer.from(JSON.stringify({ state: false })) };
    }
    // Page 1: totalCount=1500, endIndex=999, tapi value hanya 2 item (terkompresi!)
    if (fromIdx === 0) {
      return {
        status: 200,
        body: Buffer.from(
          JSON.stringify({
            state: true,
            message: 'falied',
            total: 1500,
            pagination: { currentPage: 0, pageSize: 1000, totalPages: 2, totalCount: 1500, beginIndex: 0, endIndex: 999 },
            value: [{ id: 1 }, { id: 2 }],
          })
        ),
      };
    }
    // Page 2: fromIndex=1000, endIndex=1499 -> selesai
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          state: true,
          message: 'falied',
          total: 1500,
          pagination: { currentPage: 1, pageSize: 1000, totalPages: 2, totalCount: 1500, beginIndex: 1000, endIndex: 1499 },
          value: [{ id: 3 }],
        })
      ),
    };
  };

  const res = await client.getHistoryTrack({
    trackerSssid: 'TRACKER_SSSID_XYZ',
    beginDate: new Date('2026-12-15T00:00:00Z'),
    endDate: new Date('2026-12-15T06:00:00Z'),
    pageSize: 1000,
    maxPages: 5,
  });

  assert.equal(authCalls, 3); // call 1 (401), retry call 2 (ok), page 2 call 3 (ok)
  assert.deepEqual(requestedFromIndexes, [0, 0, 1000]);
  assert.equal(res.pageCount, 2);
  assert.equal(res.totalRawRecords, 1500);
  assert.equal(res.truncated, false);
  assert.equal(res.rawItems.length, 3);
});

test('historyTracking: ProductionBridge.fetchHistoryTrack enforces 24-hour max range, IMEI ownership, and caches results', async () => {
  let upstreamCalls = 0;
  const fakeClient = {
    async getAllWebLastLocations() {
      return [
        {
          tracker: { imei: '868291072145382', sssid: 'SSSID_UNIT_1', name: 'BU089' },
        },
      ];
    },
    async getHistoryTrack({ trackerSssid }) {
      upstreamCalls += 1;
      assert.equal(trackerSssid, 'SSSID_UNIT_1');
      return {
        rawItems: [
          {
            id: 501,
            gpsAvailable: true,
            latitude: -8.987,
            longitude: 116.757,
            gpsTime: '2026-12-15 11:00:00',
            speed: 25,
            direction: 45,
            trackerState: '0200',
            journey: 10000,
            eventId: 35,
          },
          {
            id: 502,
            gpsAvailable: true,
            latitude: -8.985,
            longitude: 116.759,
            gpsTime: '2026-12-15 11:05:00',
            speed: 40,
            direction: 90,
            trackerState: '0200',
            journey: 11500,
            eventId: 659,
          },
        ],
        totalRawRecords: 2,
        pageCount: 1,
        truncated: false,
      };
    },
  };

  const bridge = new ProductionBridge(fakeClient, null, {
    historyTrackMaxRangeHours: 24,
  });
  bridge.trackerMap.set('868291072145382', {
    sn_imei_id: '868291072145382',
    tracker_name: 'BU089',
    tracker_type_name: 'MD600',
  });

  // 1. Rejects > 24h range
  await assert.rejects(
    () =>
      bridge.fetchHistoryTrack({
        imei: '868291072145382',
        from: '2026-12-13T00:00:00.000Z',
        to: '2026-12-15T00:00:00.000Z',
      }),
    (err) => err.statusCode === 400 && /24 jam/i.test(err.message)
  );

  // 2. Rejects unauthorized IMEI
  await assert.rejects(
    () =>
      bridge.fetchHistoryTrack({
        imei: '999999999999999',
        from: '2026-12-15T00:00:00.000Z',
        to: '2026-12-15T06:00:00.000Z',
      }),
    (err) => err.statusCode === 403
  );

  // 3. Valid <= 24h fetch succeeds and caches subsequent identical call
  const first = await bridge.fetchHistoryTrack({
    imei: '868291072145382',
    from: '2026-12-15T00:00:00.000Z',
    to: '2026-12-15T12:00:00.000Z',
  });
  const second = await bridge.fetchHistoryTrack({
    imei: '868291072145382',
    from: '2026-12-15T00:00:00.000Z',
    to: '2026-12-15T12:00:00.000Z',
  });

  assert.equal(upstreamCalls, 1);
  assert.equal(first.device.trackerName, 'BU089');
  assert.equal(first.range.maxRangeHours, 24);
  assert.equal(first.summary.totalPoints, 2);
  assert.equal(first.summary.alarmCount, 1);
  assert.equal(second.summary.totalPoints, 2);

  // 4. White-label CSV export
  const csv = buildHistoryTrackCsv(first);
  assert.ok(csv.startsWith('\uFEFFUnit,IMEI,Akun Pemilik'));
  assert.ok(csv.includes('BU089'));
  assert.ok(csv.includes('DISTRACTED_DRIVING'));
  assert.equal(/ms06|meitrack/i.test(csv), false);
});

test('historyTracking: parses real history_tracking.json fixture cleanly if present', () => {
  const samplePath = path.resolve(__dirname, '..', 'history_tracking.json');
  if (!fs.existsSync(samplePath)) return;

  const raw = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
  const parsed = parseHistoryTrackPayload(raw.value, {
    imei: '868291072145382',
    trackerName: 'BU089',
    totalRawRecords: raw.pagination?.totalCount || raw.total,
    pageCount: 1,
    truncated: false,
  });

  assert.ok(parsed.summary.totalPoints > 200);
  assert.equal(parsed.summary.filteredInvalidPoints, 3);
  assert.equal(parsed.summary.stopCount, 4);
  assert.equal(parsed.summary.totalDistanceKm, 9.55);
  assert.equal(parsed.summary.maxSpeedKmh, 50);
  assert.ok(parsed.summary.alarmCount > 0);
  for (const pin of parsed.alarmPins) {
    assert.ok(['DMS', 'ADAS', 'BSD', 'OVERSPEED'].includes(pin.category));
  }
});

test('historyTracking: parallel pagination fetches 65,000+ dense records completely and simplifies render points while preserving stops, alarms, and exact pointIndex', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.local:37495',
    userId: 'demo',
    password: 'secret',
  });
  client.ensureWebAuth = async () => ({ token: 'tok', sssid: 'acct' });

  // Simulasikan server yang membatasi pageSize aktual ke 1000 meski diminta 5000, untuk 65.000 raw record
  const seenOffsets = new Set();
  client._request = async (_url, opts) => {
    const bodyText = opts.body.toString('utf8');
    const m = bodyText.match(/name="fromIndex"\r\n\r\n(\d+)/);
    const fromIdx = m ? Number(m[1]) : 0;
    seenOffsets.add(fromIdx);
    const endIdx = Math.min(64999, fromIdx + 999);
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          state: true,
          message: 'falied',
          total: 65000,
          pagination: {
            currentPage: Math.floor(fromIdx / 1000),
            pageSize: 1000,
            totalPages: 65,
            totalCount: 65000,
            beginIndex: fromIdx,
            endIndex: endIdx,
          },
          value: [{ id: fromIdx + 1 }],
        })
      ),
    };
  };

  const res = await client.getHistoryTrack({
    trackerSssid: 'SSSID_BUSY_UNIT',
    beginDate: new Date('2026-12-15T00:00:00Z'),
    endDate: new Date('2026-12-15T23:59:00Z'),
    pageSize: 5000,
    maxPages: 120,
    concurrency: 4,
  });

  assert.equal(res.truncated, false);
  assert.equal(res.pageCount, 65);
  assert.equal(res.totalRawRecords, 65000);
  assert.equal(seenOffsets.size, 65);
  assert.equal(res.rawItems.length, 65);

  // Uji smart simplification pada 500 titik padat dengan maxRenderPoints = 60
  const denseRaw = [];
  const baseMs = new Date('2026-12-15T00:00:00+08:00').getTime();
  for (let i = 0; i < 500; i += 1) {
    const dt = new Date(baseMs + i * 10000);
    const pad = (n) => String(n).padStart(2, '0');
    const local = new Date(dt.getTime() + 8 * 3600 * 1000);
    const timeStr = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
    const isStop = i === 120 || i === 340;
    const isAlarm = i === 250 || i === 410;
    denseRaw.push({
      id: 1000 + i,
      gpsAvailable: true,
      latitude: -8.98 + i * 0.0001,
      longitude: 116.75 + i * 0.0001,
      gpsTime: timeStr,
      speed: isStop ? 0 : i === 410 ? 64 : 30,
      direction: i > 200 ? 90 : 45,
      trackerState: isStop ? '0000' : '0200',
      journey: 100000 + i * 50,
      isStop,
      parkingDurtion: isStop ? '00:05:00' : '00:00:00',
      eventId: i === 250 ? 657 : i === 410 ? 19 : 35,
    });
  }

  const parsed = parseHistoryTrackPayload(denseRaw, {
    imei: '868291072145382',
    trackerName: 'BU089',
    totalRawRecords: 500,
    pageCount: 1,
    truncated: false,
    maxRenderPoints: 60,
  });

  assert.equal(parsed.summary.simplified, true);
  assert.equal(parsed.summary.originalValidPoints, 500);
  assert.ok(parsed.points.length <= 60);
  assert.equal(parsed.summary.stopCount, 2);
  assert.equal(parsed.summary.alarmCount, 2);
  assert.equal(parsed.summary.maxSpeedKmh, 64);
  assert.equal(parsed.summary.totalDistanceKm, 24.95);

  // Pastikan setiap stop & alarmPin tetap menunjuk tepat ke titik yang benar setelah remapping
  for (const st of parsed.stops) {
    assert.equal(parsed.points[st.pointIndex].isStop, true);
    assert.equal(parsed.points[st.pointIndex].id, st.id);
  }
  for (const pin of parsed.alarmPins) {
    assert.equal(parsed.points[pin.pointIndex].isSafetyAlarm, true);
    assert.equal(parsed.points[pin.pointIndex].id, pin.id);
  }
});

test('historyTracking: getHistoryTrack retries transient ETIMEDOUT on pagination page and returns 504 if exhausted', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid:37495',
    userId: 'tester',
    password: 'secret',
  });
  client.webToken = 'JWT_OK';
  client.webTokenAcquiredAt = Date.now();
  client.webSssid = 'SSSID_ACC';

  let page2Attempts = 0;
  client._request = async (_url, opts) => {
    const bodyStr = Buffer.isBuffer(opts.body) ? opts.body.toString('utf8') : String(opts.body || '');
    const m = bodyStr.match(/name="fromIndex"\r\n\r\n(\d+)/);
    const fromIdx = m ? Number(m[1]) : 0;
    if (fromIdx === 0) {
      return {
        status: 200,
        body: Buffer.from(
          JSON.stringify({
            pagination: { totalCount: 2000, beginIndex: 0, endIndex: 999 },
            value: [{ id: 1 }],
          })
        ),
      };
    }
    page2Attempts += 1;
    if (page2Attempts === 1) {
      const err = new Error('connect ETIMEDOUT 203.80.15.30:37495');
      err.code = 'ETIMEDOUT';
      throw err;
    }
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          pagination: { totalCount: 2000, beginIndex: 1000, endIndex: 1999 },
          value: [{ id: 2 }],
        })
      ),
    };
  };

  const okRes = await client.getHistoryTrack({
    trackerSssid: 'UNIT_SSSID',
    beginDate: new Date('2026-12-25T00:00:00Z'),
    endDate: new Date('2026-12-25T06:00:00Z'),
    pageSize: 1000,
    concurrency: 2,
    maxRetries: 2,
  });
  assert.equal(page2Attempts, 2, 'Page 2 must retry once after transient ETIMEDOUT');
  assert.equal(okRes.rawItems.length, 2);

  // When transient timeout persists past maxRetries, surface clean HTTP 504 error
  client._request = async () => {
    const err = new Error('connect ETIMEDOUT 203.80.15.30:37495');
    err.code = 'ETIMEDOUT';
    throw err;
  };
  await assert.rejects(
    () =>
      client.getHistoryTrack({
        trackerSssid: 'UNIT_SSSID',
        beginDate: new Date('2026-12-25T00:00:00Z'),
        endDate: new Date('2026-12-25T06:00:00Z'),
        maxRetries: 1,
      }),
    (err) => err && err.statusCode === 504
  );
});
