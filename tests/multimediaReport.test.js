'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  Ms06Client,
  parseFileSizeToBytes,
  extractDvrFileName,
  normalizeDvrEvent,
  parseDvrFilesPayload,
} = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');
const { buildMultimediaReportCsv } = require('../server/reportsEngine');
const { createMediaRoutes } = require('../server/routes/mediaRoutes');
const { createRequestHandler, SessionManager, Logger } = require('../server/index');

const SAMPLE_VIDEOS = [
  {
    id: 0,
    tracker_name: 'SNC-05',
    imei: '868291072146034',
    channel: 'CH1',
    ch: 1,
    start_time: '2026-12-25 14:00:37',
    end_time: '2026-12-25 14:00:50',
    duration: '00:00:13',
    alarm_id: 647,
    alarm_type: 'Face Recognition',
    sub_event_code: 0,
    stream_type: 0,
    bit_stream: 1,
    file_len: 0,
    file_size: '4.180MB',
    file_path:
      'D:\\MS06\\Upload\\ftpadmin\\868291072146034\\2026-12-25\\CH1_20261225140037_20261225140050_647_0_1_1_ALARM.mp4',
    color: 'red',
    latitude: null,
    longitude: null,
  },
  {
    id: 0,
    tracker_name: 'SNC-05',
    imei: '868291072146034',
    channel: 'CH2',
    ch: 2,
    start_time: '2026-12-25 14:10:48',
    end_time: '2026-12-25 14:11:01',
    duration: '00:00:13',
    alarm_id: 650,
    alarm_type: 'Pedestrian Collision',
    sub_event_code: 0,
    stream_type: 0,
    bit_stream: 1,
    file_len: 0,
    file_size: '5.318MB',
    file_path:
      'D:\\MS06\\Upload\\ftpadmin\\868291072146034\\2026-12-25\\CH2_20261225141048_20261225141101_650_0_1_1_ALARM.mp4',
    color: 'red',
    latitude: null,
    longitude: null,
  },
];

const SAMPLE_IMAGES = [
  {
    id: 0,
    tracker_name: 'SNC-05',
    imei: '868291072146034',
    channel: 'CH1',
    ch: 1,
    start_time: '2026-12-25 14:00:40',
    end_time: '2026-12-25 14:00:40',
    duration: '00:00:00',
    alarm_id: -1,
    alarm_type: 'E647',
    sub_event_code: 0,
    stream_type: 4,
    bit_stream: 0,
    file_len: 0,
    file_size: '0.055MB',
    file_path:
      'D:\\MS06\\Upload\\ftpadmin\\868291072146034\\2026-12-25\\20261225140040_CH1_E647_1.jpg',
    color: 'red',
  },
  {
    id: 0,
    tracker_name: 'SNC-05',
    imei: '868291072146034',
    channel: 'CH1',
    ch: 1,
    start_time: '2026-12-25 14:00:40',
    end_time: '2026-12-25 14:00:40',
    duration: '00:00:00',
    alarm_id: -1,
    alarm_type: 'face',
    sub_event_code: 0,
    stream_type: 4,
    bit_stream: 0,
    file_len: 0,
    file_size: '0.055MB',
    file_path:
      'D:\\MS06\\Upload\\ftpadmin\\868291072146034\\2026-12-25\\20261225140040_CH1_face_error.jpg',
    color: 'red',
  },
];

test('multimediaReport: helpers parse sizes, strip Windows paths, and normalize DVR events', () => {
  assert.equal(parseFileSizeToBytes('4.180MB', 0), Math.round(4.18 * 1024 * 1024));
  assert.equal(parseFileSizeToBytes('512KB', 0), 512 * 1024);
  assert.equal(parseFileSizeToBytes('', 12345), 12345);

  const stripped = extractDvrFileName(SAMPLE_VIDEOS[0].file_path);
  assert.equal(stripped, 'CH1_20261225140037_20261225140050_647_0_1_1_ALARM.mp4');
  assert.equal(stripped.includes('MS06'), false, 'must never leak internal Windows server paths');

  const evFaceCode = normalizeDvrEvent(-1, 'E647', '20261225140040_CH1_E647_1.jpg', 'red');
  assert.equal(evFaceCode.eventCode, 647);
  assert.equal(evFaceCode.eventLabel, 'Face Recognition');
  assert.equal(evFaceCode.category, 'FACE');
  assert.equal(evFaceCode.isSafetyAlarm, false);

  const evFaceErr = normalizeDvrEvent(-1, 'face', '20261225140040_CH1_face_error.jpg', 'red');
  assert.equal(evFaceErr.eventLabel, 'Face Check (Unmatched)');
  assert.equal(evFaceErr.category, 'FACE');

  const evSafety = normalizeDvrEvent(650, 'Pedestrian Collision', 'CH2_..._650_0_1_1_ALARM.mp4', 'red');
  assert.equal(evSafety.eventCode, 650);
  assert.equal(evSafety.category, 'ADAS');
  assert.equal(evSafety.isSafetyAlarm, true);
  assert.equal(evSafety.recordType, 'alarm');

  const evNormal = normalizeDvrEvent(0, '', 'CH1_20261225100000_NORMAL.mp4', '');
  assert.equal(evNormal.category, 'NORMAL');
  assert.equal(evNormal.recordType, 'normal');
});

test('multimediaReport: parseDvrFilesPayload combines videos + images, summarizes totals & builds safe URLs', () => {
  const parsed = parseDvrFilesPayload(SAMPLE_VIDEOS, SAMPLE_IMAGES, {
    imei: '868291072146034',
    trackerName: 'SNC-05',
  });

  assert.equal(parsed.summary.totalFiles, 4);
  assert.equal(parsed.summary.videoCount, 2);
  assert.equal(parsed.summary.imageCount, 2);
  assert.equal(parsed.summary.safetyAlarmCount, 1); // #650 Pedestrian Collision
  assert.equal(parsed.summary.totalVideoDurationSec, 26);
  assert.equal(parsed.summary.totalVideoDuration, '00:00:26');
  assert.ok(parsed.summary.totalSizeBytes > 9 * 1024 * 1024);
  assert.equal(parsed.summary.channels.length, 2);
  assert.equal(parsed.summary.channels[0].channelLabel, 'CH1');
  assert.equal(parsed.summary.channels[0].total, 3);
  assert.equal(parsed.summary.channels[1].channelLabel, 'CH2');
  assert.equal(parsed.summary.channels[1].total, 1);

  // Sorted newest first: 14:10:48 (CH2 video) comes first
  assert.equal(parsed.files[0].mediaType, 'video');
  assert.equal(parsed.files[0].channel, 2);
  assert.ok(parsed.files[0].playableUrl.includes('&playable=1'));
  assert.ok(parsed.files[0].downloadUrl.includes('&download=1'));
  assert.equal(parsed.files.every((f) => !f.fileName.includes('\\')), true);
});

test('multimediaReport: Ms06Client.getDvrFiles sends X-Sssid header, splits cross-midnight 24h & retries ETIMEDOUT', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://ms06.test',
    userId: 'u',
    password: 'p',
  });

  let attempts = 0;
  const seenCalls = [];
  client._authedWebRequest = async (buildReq) => {
    attempts += 1;
    const req = buildReq({ token: 'tok', sssid: 'acct' });
    assert.equal(req.headers['X-Sssid'], 'ENC_SSSID', 'must send X-Sssid header required by MS06');
    const bodyStr = req.body.toString('utf8');
    const stMatch = bodyStr.match(/name="streamType"\r\n\r\n(\d+)/);
    const startMatch = bodyStr.match(/name="startTime"\r\n\r\n([^\r\n]+)/);
    const endMatch = bodyStr.match(/name="endTime"\r\n\r\n([^\r\n]+)/);
    const st = stMatch ? stMatch[1] : '?';
    seenCalls.push({ st, start: startMatch?.[1], end: endMatch?.[1] });
    if (st === '0' && attempts === 1) {
      const err = new Error('connect ETIMEDOUT');
      err.code = 'ETIMEDOUT';
      throw err;
    }
    return {
      status: 200,
      json: { state: true, value: st === '0' ? SAMPLE_VIDEOS : SAMPLE_IMAGES },
    };
  };

  // Same-day local (+8): 08:00..20:00 -> 1 window x 2 streamTypes + 1 retry = 3 attempts
  const res = await client.getDvrFiles({
    trackerSssid: 'ENC_SSSID',
    beginDate: new Date('2026-12-25T00:00:00.000Z'),
    endDate: new Date('2026-12-25T12:00:00.000Z'),
    maxRetries: 2,
  });

  assert.equal(res.videoItems.length, 2);
  assert.equal(res.imageItems.length, 2);
  assert.ok(seenCalls.some((c) => c.st === '0'));
  assert.ok(seenCalls.some((c) => c.st === '4'));
  assert.equal(attempts, 3);

  // Cross-midnight local (+8): 2026-12-25 18:00 -> 2026-12-26 17:00 -> splits into 2 same-day windows (4 calls)
  seenCalls.length = 0;
  await client.getDvrFiles({
    trackerSssid: 'ENC_SSSID',
    beginDate: new Date('2026-12-25T10:00:00.000Z'),
    endDate: new Date('2026-12-26T09:00:00.000Z'),
    maxRetries: 0,
  });
  assert.equal(seenCalls.length, 4);
  assert.equal(
    seenCalls.every((c) => c.start.slice(0, 10) === c.end.slice(0, 10)),
    true,
    'every MS06 GetMovieList call must stay within a single local calendar day'
  );
});

test('multimediaReport: ProductionBridge.fetchDvrFiles enforces 1-day (24h) max range, IMEI ownership & caches', async () => {
  let dvrCalls = 0;
  const mockClient = {
    async getDvrFiles() {
      dvrCalls += 1;
      return { videoItems: SAMPLE_VIDEOS, imageItems: SAMPLE_IMAGES };
    },
  };
  const bridge = new ProductionBridge(mockClient, null);
  bridge.trackerMap.set('868291072146034', {
    sn_imei_id: '868291072146034',
    tracker_name: 'SNC-05',
  });
  bridge.trackerSssidByImei.set('868291072146034', 'ENC_SSSID');
  bridge.devices = [
    {
      imei: '868291072146034',
      trackerName: 'SNC-05',
      trackerType: 'MD300',
      online: true,
      videoChannelCount: 4,
      ownerAccounts: ['admin'],
      primaryOwner: 'admin',
    },
  ];

  // Reject > 24h (1 day)
  await assert.rejects(
    () =>
      bridge.fetchDvrFiles({
        imei: '868291072146034',
        from: '2026-12-24T00:00:00.000Z',
        to: '2026-12-25T23:59:59.000Z',
      }),
    (err) => err.statusCode === 400
  );

  // Reject foreign IMEI
  await assert.rejects(
    () =>
      bridge.fetchDvrFiles({
        imei: '999999999999999',
        from: '2026-12-25T00:00:00.000Z',
        to: '2026-12-25T23:59:59.000Z',
      }),
    (err) => err.statusCode === 403
  );

  // Valid 24h range succeeds and caches on 2nd call
  const r1 = await bridge.fetchDvrFiles({
    imei: '868291072146034',
    from: '2026-12-25T00:00:00.000Z',
    to: '2026-12-25T23:59:59.000Z',
  });
  const r2 = await bridge.fetchDvrFiles({
    imei: '868291072146034',
    from: '2026-12-25T00:00:00.000Z',
    to: '2026-12-25T23:59:59.000Z',
  });
  assert.equal(dvrCalls, 1);
  assert.equal(r1.summary.totalFiles, 4);
  assert.equal(r2.summary.totalFiles, 4);

  const csvAll = buildMultimediaReportCsv(r1);
  assert.equal(csvAll.includes('MS06'), false, 'CSV must remain white-label');
  assert.equal(csvAll.trim().split('\r\n').length, 5); // header + 4 rows

  const csvVidOnly = buildMultimediaReportCsv(r1, { mediaType: 'video' });
  assert.equal(csvVidOnly.trim().split('\r\n').length, 3); // header + 2 video rows
});

test('httpIntegration: /api/reports/multimedia and /export.csv return DVR files & white-label CSV', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-media-http-'));
  const parsed = parseDvrFilesPayload(SAMPLE_VIDEOS, SAMPLE_IMAGES, {
    imei: '868291072146034',
    trackerName: 'SNC-05',
  });
  const sampleReport = {
    range: {
      from: '2026-12-25T00:00:00.000Z',
      to: '2026-12-25T23:59:59.000Z',
      maxRangeHours: 24,
    },
    device: {
      imei: '868291072146034',
      trackerName: 'SNC-05',
      trackerType: 'MD300',
      online: true,
      ownerAccounts: ['admin'],
      primaryOwner: 'admin',
    },
    summary: parsed.summary,
    files: parsed.files,
  };

  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: () => ({
      async ensureToken() {
        return 'tok';
      },
    }),
    createBridge: (client) => ({
      client,
      devices: [sampleReport.device],
      recentAlarms: [],
      trackerMap: new Map([['868291072146034', { sn_imei_id: '868291072146034' }]]),
      lastSyncAt: Date.now(),
      lastError: null,
      initialPollDone: true,
      async syncNow() {},
      startPolling() {},
      stopPolling() {},
      async fetchDvrFiles() {
        return sampleReport;
      },
    }),
  });

  const handler = createRequestHandler(sm, {
    customMapsDir: path.join(tmpDir, 'maps'),
    mediaCacheDir: path.join(tmpDir, 'media'),
    logger: new Logger({ level: 'error', format: 'json' }),
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const request = (urlPath, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, method: 'GET', path: urlPath, headers: { Connection: 'close', ...headers } },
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

  try {
    const sess = await sm.login({ userId: 'tester', password: 'ok' });
    const cookie = { Cookie: `ms06_sid=${sess.sid}` };

    const missingImei = await request('/api/reports/multimedia', cookie);
    assert.equal(missingImei.status, 400);

    const foreignImei = await request('/api/reports/multimedia?imei=000000', cookie);
    assert.equal(foreignImei.status, 403);

    const okRes = await request(
      '/api/reports/multimedia?imei=868291072146034&from=2026-12-25T00:00:00.000Z&to=2026-12-25T23:59:59.000Z',
      cookie
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.data.summary.videoCount, 2);
    assert.equal(okRes.json.data.summary.imageCount, 2);

    const csvRes = await request(
      '/api/reports/multimedia/export.csv?imei=868291072146034&mediaType=image',
      cookie
    );
    assert.equal(csvRes.status, 200);
    assert.ok(String(csvRes.headers['content-type']).includes('text/csv'));
    assert.equal(csvRes.text.trim().split('\r\n').length, 3);
  } finally {
    sm.stopAll();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('QA-04: mediaRoutes caps concurrent upstream media downloads to prevent HTTP/2 thumbnail burst ETIMEDOUT', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-media-cap-'));
  let active = 0;
  let peak = 0;
  // Valid minimal JPEG bytes (>= 32 bytes required by isValidImageBuffer)
  const fakeJpeg = Buffer.alloc(64, 0x00);
  fakeJpeg[0] = 0xff;
  fakeJpeg[1] = 0xd8;
  fakeJpeg[2] = 0xff;
  fakeJpeg[3] = 0xe0;
  fakeJpeg[62] = 0xff;
  fakeJpeg[63] = 0xd9;

  const bridge = {
    trackerMap: new Map([['868291072146034', { sn_imei_id: '868291072146034' }]]),
    client: {
      async downloadMediaToFile(_imei, _file, destPath) {
        active += 1;
        if (active > peak) peak = active;
        await new Promise((r) => setTimeout(r, 25));
        fs.writeFileSync(destPath, fakeJpeg);
        active -= 1;
        return { status: 200, bytes: fakeJpeg.length };
      },
    },
  };

  const handleMedia = createMediaRoutes({
    mediaCacheDir: tmpDir,
    mediaTranscoder: { async transcodeForBrowser() { return false; } },
    maxConcurrentUpstreamDownloads: 4,
    logger: new Logger({ level: 'error', format: 'json' }),
  });

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    handleMedia({
      req,
      res,
      urlObj,
      pathname: urlObj.pathname,
      session: { userId: 'qa' },
      bridge,
    }).catch((err) => {
      res.statusCode = 500;
      res.end(err.message);
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const fetchThumb = (idx) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            method: 'GET',
            path: `/api/media/download?imei=868291072146034&file=thumb_${idx}.jpg`,
            headers: { Connection: 'close' },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          }
        );
        req.on('error', reject);
        req.end();
      });

    // Fire 12 concurrent thumbnail downloads at once (simulating HTTP/2 gallery load)
    const statuses = await Promise.all(Array.from({ length: 12 }, (_, i) => fetchThumb(i)));
    assert.equal(statuses.every((s) => s === 200), true);
    assert.ok(peak <= 4, `Expected peak concurrent upstream downloads <= 4, got ${peak}`);
    assert.ok(peak >= 2, `Expected parallel downloads up to cap, got ${peak}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
