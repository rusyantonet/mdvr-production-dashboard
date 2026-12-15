'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Ms06Client,
  parseHmsToSeconds,
  formatSecondsToHms,
  parseTripReportPayload,
  mergeTripReportChunks,
} = require('../server/ms06Client');
const { ProductionBridge, decomposeRangeByCompletedDays } = require('../server/productionBridge');
const { WorkflowDb } = require('../server/workflowDb');
const { buildTripReportCsv } = require('../server/reportsEngine');

test('tripReport: parseHmsToSeconds and formatSecondsToHms handle multi-hour durations', () => {
  assert.equal(parseHmsToSeconds('26:41:23'), 26 * 3600 + 41 * 60 + 23);
  assert.equal(parseHmsToSeconds('4:52:11'), 4 * 3600 + 52 * 60 + 11);
  assert.equal(parseHmsToSeconds('0:48:50'), 48 * 60 + 50);
  assert.equal(parseHmsToSeconds('-'), 0);
  assert.equal(parseHmsToSeconds(''), 0);

  assert.equal(formatSecondsToHms(26 * 3600 + 41 * 60 + 23), '26:41:23');
  assert.equal(formatSecondsToHms(48 * 60 + 50), '00:48:50');
  assert.equal(formatSecondsToHms(0), '00:00:00');
});

test('tripReport: parseTripReportPayload parses Trip.Sum, Trip.SumDetail, and Trip.Detail cleanly', () => {
  const sample = {
    state: true,
    message: 'falied', // literal quirk from MS06 production response
    value: [
      {
        type: 'Trip.Sum',
        rows: [
          {
            device_num: 2,
            time_interval: '2026-12-13 00:00:00~2026-12-13 23:59:59',
            trip_num: 22,
            trip_mileage_sum: 277.33,
            trip_time: '9:02:26',
            ave_speed: 26.8,
            max_speed: 59.0,
          },
        ],
      },
      {
        type: 'Trip.SumDetail',
        rows: [
          {
            monitor_object: 'BU141',
            trip_num: 12,
            trip_mileage_sum: 133.04,
            trip_time: '4:52:11',
            ave_speed: 23.56,
            max_speed: 59.0,
          },
          {
            monitor_object: 'BU089',
            trip_num: 10,
            trip_mileage_sum: 144.29,
            trip_time: '4:10:15',
            ave_speed: 30.56,
            max_speed: 54.0,
          },
        ],
      },
      {
        type: 'Trip.Detail',
        device: [
          {
            monitor_object: 'BU141',
            total: 1,
            rows: [
              {
                imei: 'dVhEb3RGTnJMbDhndUk1aFVFR0wzQT09',
                monitor_object: 'BU141',
                start_time: '2026-12-13 17:40:58',
                end_time: '2026-12-13 18:17:24',
                max_speed: 59.0,
                ave_speed: 21.19,
                trip_mileage: 12.87,
                mileage_total: 4005.68,
                trip_time: '0:36:26',
                start_address: '-8.957815,116.858955',
                stop_address: '-8.957675,116.859058',
              },
            ],
          },
        ],
      },
    ],
  };

  const parsed = parseTripReportPayload(sample);
  assert.equal(parsed.sum.deviceCount, 2);
  assert.equal(parsed.sum.tripCount, 22);
  assert.equal(parsed.sum.totalMileageKm, 277.33);
  assert.equal(parsed.sum.drivingDuration, '09:02:26');
  assert.equal(parsed.sum.avgSpeedKmh, 26.8);
  assert.equal(parsed.sum.maxSpeedKmh, 59);

  assert.equal(parsed.byDevice.length, 2);
  assert.equal(parsed.byDevice[0].monitorObject, 'BU141');
  assert.equal(parsed.byDevice[0].tripCount, 12);
  assert.equal(parsed.byDevice[0].totalMileageKm, 133.04);
  assert.equal(parsed.byDevice[0].trips, undefined);
});

test('tripReport: mergeTripReportChunks aggregates multi-chunk ranges accurately and deduplicates trips', () => {
  const chunk1 = parseTripReportPayload({
    state: true,
    value: [
      {
        type: 'Trip.SumDetail',
        rows: [
          {
            monitor_object: 'BU141',
            trip_num: 5,
            trip_mileage_sum: 100.5,
            trip_time: '2:00:00',
            ave_speed: 20.0,
            max_speed: 52.0,
          },
        ],
      },
      {
        type: 'Trip.Detail',
        device: [
          {
            monitor_object: 'BU141',
            rows: [
              {
                start_time: '2026-12-01 08:00:00',
                end_time: '2026-12-01 09:00:00',
                trip_mileage: 25,
                trip_time: '1:00:00',
                ave_speed: 25,
                max_speed: 52,
              },
            ],
          },
        ],
      },
    ],
  });

  const chunk2 = parseTripReportPayload({
    state: true,
    value: [
      {
        type: 'Trip.SumDetail',
        rows: [
          {
            monitor_object: 'BU141',
            trip_num: 7,
            trip_mileage_sum: 150.25,
            trip_time: '4:00:00',
            ave_speed: 35.0,
            max_speed: 61.5,
          },
        ],
      },
      {
        type: 'Trip.Detail',
        device: [
          {
            monitor_object: 'BU141',
            rows: [
              {
                // duplicate across chunk boundary
                start_time: '2026-12-01 08:00:00',
                end_time: '2026-12-01 09:00:00',
                trip_mileage: 25,
                trip_time: '1:00:00',
                ave_speed: 25,
                max_speed: 52,
              },
              {
                start_time: '2026-12-07 10:00:00',
                end_time: '2026-12-07 11:00:00',
                trip_mileage: 35,
                trip_time: '1:00:00',
                ave_speed: 35,
                max_speed: 61.5,
              },
            ],
          },
        ],
      },
    ],
  });

  const merged = mergeTripReportChunks([chunk1, chunk2]);
  assert.equal(merged.chunkCount, 2);
  assert.equal(merged.byDevice.length, 1);
  const bu141 = merged.byDevice[0];
  assert.equal(bu141.tripCount, 12);
  assert.equal(bu141.totalMileageKm, 250.75);
  assert.equal(bu141.drivingDuration, '06:00:00');
  assert.equal(bu141.maxSpeedKmh, 61.5);
  // Duration-weighted average: (20 * 2h + 35 * 4h) / 6h = 180 / 6 = 30.0
  assert.equal(bu141.avgSpeedKmh, 30);
  assert.equal(merged.summary.tripCount, 12);
  assert.equal(merged.summary.totalMileageKm, 250.75);
  assert.equal(merged.summary.avgSpeedKmh, 30);
  assert.equal(merged.summary.maxSpeedKmh, 61.5);
});

test('tripReport: ProductionBridge.fetchTripReportForRange enforces 31d cap, dedups in-flight, and enriches owners', async () => {
  let upstreamCalls = 0;
  const fakeClient = {
    async getTripReport({ imeis }) {
      upstreamCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        chunkCount: 1,
        summary: {
          deviceCount: imeis.length,
          tripCount: 10,
          totalMileageKm: 144.29,
          drivingDurationSec: 15015,
          drivingDuration: '04:10:15',
          avgSpeedKmh: 30.56,
          maxSpeedKmh: 54,
        },
        byDevice: [
          {
            monitorObject: 'BU089',
            tripCount: 10,
            totalMileageKm: 144.29,
            drivingDurationSec: 15015,
            drivingDuration: '04:10:15',
            avgSpeedKmh: 30.56,
            maxSpeedKmh: 54,
            trips: [],
          },
        ],
      };
    },
  };

  const bridge = new ProductionBridge(fakeClient, { mergeAlarms: (a) => a }, {
    maxReportRangeDays: 31,
    queryCacheTtlMs: 60000,
  });
  bridge.trackerMap.set('867934084050001', { sn_imei_id: '867934084050001', tracker_name: 'BU089' });
  bridge.devices = [
    {
      imei: '867934084050001',
      trackerName: 'BU089',
      trackerType: 'MD600',
      online: true,
      ownerAccounts: ['amman', 'satnetcom'],
      primaryOwner: 'amman',
    },
  ];
  bridge.accountGroups = [
    { account: 'amman', imeis: ['867934084050001'], deviceCount: 1, onlineCount: 1 },
  ];
  bridge.ownerByImei.set('867934084050001', {
    ownerAccounts: ['amman', 'satnetcom'],
    primaryOwner: 'amman',
  });

  // Guardrail > 31 hari ditolak dengan HTTP 400
  await assert.rejects(
    () =>
      bridge.fetchTripReportForRange({
        from: '2026-10-01T00:00:00.000Z',
        to: '2026-11-15T00:00:00.000Z',
      }),
    (err) => err.statusCode === 400
  );

  // In-flight deduplication: 2 panggilan paralel hanya menembak upstream 1x
  const [r1, r2] = await Promise.all([
    bridge.fetchTripReportForRange({
      from: '2026-12-13T00:00:00.000Z',
      to: '2026-12-13T12:00:00.000Z',
      owner: 'amman',
    }),
    bridge.fetchTripReportForRange({
      from: '2026-12-13T00:00:00.000Z',
      to: '2026-12-13T12:00:00.000Z',
      owner: 'amman',
    }),
  ]);
  assert.equal(upstreamCalls, 1);
  assert.equal(r1.byDevice[0].imei, '867934084050001');
  assert.deepEqual(r1.byDevice[0].ownerAccounts, ['amman', 'satnetcom']);
  assert.equal(r1.byDevice[0].parkingDurationSec, 28185);
  assert.equal(r1.byDevice[0].parkingDuration, '07:49:45');
  assert.equal(r1.byDevice[0].utilizationPct, 34.8);
  assert.equal(r1.summary.parkingDurationSec, 28185);
  assert.equal(r1.summary.parkingDuration, '07:49:45');
  assert.equal(r1.summary.utilizationPct, 34.8);
  assert.equal(r2.summary.tripCount, 10);

  // Export CSV white-label (termasuk Parking Time & Utilization %)
  const csv = buildTripReportCsv(r1);
  assert.ok(
    csv.includes(
      'Unit,Akun Pemilik,IMEI,Trip Count,Total Mileage (km),Driving Duration,Parking Time,Utilization (%),Average Speed (km/h),Max Speed (km/h)'
    )
  );
  assert.ok(
    csv.includes('BU089,amman; satnetcom,867934084050001,10,144.29,04:10:15,07:49:45,34.8,30.56,54')
  );
  assert.equal(/ms06|meitrack/i.test(csv), false);
});

test('tripReport: includes Online and blank-spot (lastSeenInPeriod) 0-driving units in Parking Time without adding out-of-period Offline units', async () => {
  const fakeClient = {
    async getTripReport() {
      return {
        chunkCount: 1,
        summary: {
          deviceCount: 1,
          tripCount: 4,
          totalMileageKm: 80,
          drivingDurationSec: 6 * 3600,
          drivingDuration: '06:00:00',
          avgSpeedKmh: 25,
          maxSpeedKmh: 45,
        },
        byDevice: [
          {
            monitorObject: 'UNIT-DRIVE',
            tripCount: 4,
            totalMileageKm: 80,
            drivingDurationSec: 6 * 3600,
            drivingDuration: '06:00:00',
            avgSpeedKmh: 25,
            maxSpeedKmh: 45,
          },
        ],
      };
    },
  };

  const bridge = new ProductionBridge(fakeClient, null, {
    maxReportRangeDays: 31,
    queryCacheTtlMs: 60000,
  });
  bridge.trackerMap.set('111', { sn_imei_id: '111', tracker_name: 'UNIT-DRIVE' });
  bridge.trackerMap.set('222', { sn_imei_id: '222', tracker_name: 'UNIT-ONLINE-PARKED' });
  bridge.trackerMap.set('333', { sn_imei_id: '333', tracker_name: 'UNIT-BLANKSPOT' });
  bridge.trackerMap.set('444', { sn_imei_id: '444', tracker_name: 'UNIT-OFFLINE-OLD' });
  bridge.devices = [
    { imei: '111', trackerName: 'UNIT-DRIVE', trackerType: 'MD600', online: true, lastSeenAt: '2026-12-15T11:55:00.000Z' },
    { imei: '222', trackerName: 'UNIT-ONLINE-PARKED', trackerType: 'MD600', online: true, lastSeenAt: '2026-12-15T11:59:00.000Z' },
    { imei: '333', trackerName: 'UNIT-BLANKSPOT', trackerType: 'MD600', online: false, lastSeenAt: '2026-12-15T06:30:00.000Z' },
    { imei: '444', trackerName: 'UNIT-OFFLINE-OLD', trackerType: 'MD600', online: false, lastSeenAt: '2026-12-10T08:00:00.000Z' },
  ];

  // Periode 12 jam (43200s):
  // - UNIT-DRIVE (6j driving, 6j parking)
  // - UNIT-ONLINE-PARKED (0j driving, 12j parking)
  // - UNIT-BLANKSPOT (offline saat ini, tapi lastSeenAt 06:30 di dalam periode -> 0j driving, 12j parking)
  // - UNIT-OFFLINE-OLD (lastSeenAt 5 hari lalu di luar periode -> tidak disertakan)
  // Total parking = 6 + 12 + 12 = 30j, Utilisasi armada = 6 / (3 * 12) = 16.7%
  const rep = await bridge.fetchTripReportForRange({
    from: '2026-12-15T00:00:00.000Z',
    to: '2026-12-15T12:00:00.000Z',
  });

  assert.equal(rep.byDevice.length, 3);
  assert.equal(rep.summary.deviceCount, 1);
  assert.equal(rep.summary.parkedOnlyCount, 2);
  assert.equal(rep.summary.parkingDurationSec, 30 * 3600);
  assert.equal(rep.summary.parkingDuration, '30:00:00');
  assert.equal(rep.summary.utilizationPct, 16.7);

  const blankSpotRow = rep.byDevice.find((d) => d.imei === '333');
  assert.ok(blankSpotRow);
  assert.equal(blankSpotRow.online, false);
  assert.equal(blankSpotRow.parkingDuration, '12:00:00');
  assert.equal(rep.byDevice.find((d) => d.imei === '444'), undefined);
});

test('tripReport: Ms06Client.getTripReport uses compact limit and adaptively splits timed-out chunks', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'demo',
    password: 'secret',
  });
  client.ensureWebAuth = async () => ({ token: 'tok', sssid: 'acct' });

  const requestedUrls = [];
  client._request = async (url) => {
    requestedUrls.push(url);
    assert.ok(url.includes('limit=1'), 'must use minimal detailLimit=1');
    // Simulasikan timeout bila jendela pertama masih > 1 hari (2026-12-01..2026-12-03)
    if (url.includes('startTime=2026-12-01+08:00:00') && url.includes('endTime=2026-12-03+08:00:00')) {
      throw new Error('MS06_TIMEOUT: /Report/Base/Trip');
    }
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          state: true,
          value: [
            {
              type: 'Trip.SumDetail',
              rows: [
                {
                  monitor_object: 'BU141',
                  trip_num: 3,
                  trip_mileage_sum: 40.5,
                  trip_time: '1:00:00',
                  ave_speed: 30,
                  max_speed: 55,
                },
              ],
            },
          ],
        })
      ),
    };
  };

  const report = await client.getTripReport({
    imeis: ['867934084053448'],
    beginDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date('2026-12-03T00:00:00.000Z'),
    chunkDays: 2,
    concurrency: 1,
    timeoutMs: 60000,
    detailLimit: 1,
  });

  // 1 percobaan 2-hari (timeout) + 2 sub-jendela 1-hari (sukses) = 3 request
  assert.equal(requestedUrls.length, 3);
  assert.equal(report.chunkCount, 2);
  assert.equal(report.summary.tripCount, 6);
  assert.equal(report.summary.totalMileageKm, 81);
  assert.equal(report.summary.drivingDuration, '02:00:00');
});

test('tripReport: Ms06Client.getTripReport batches 100+ IMEIs into safe X-Imeis chunks', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'demo',
    password: 'secret',
  });
  client.ensureWebAuth = async () => ({ token: 'tok', sssid: 'acct' });

  const batchSizes = [];
  client._request = async (_url, opts) => {
    const headerImeis = String(opts.headers['X-Imeis'] || '').split(',').filter(Boolean);
    batchSizes.push(headerImeis.length);
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          state: true,
          value: [
            {
              type: 'Trip.SumDetail',
              rows: [
                {
                  monitor_object: `UNIT-${headerImeis[0]}`,
                  trip_num: 2,
                  trip_mileage_sum: 25,
                  trip_time: '0:30:00',
                  ave_speed: 50,
                  max_speed: 60,
                },
              ],
            },
          ],
        })
      ),
    };
  };

  const imeis = Array.from({ length: 65 }, (_, i) => `86793408405${String(i).padStart(4, '0')}`);
  const report = await client.getTripReport({
    imeis,
    beginDate: new Date('2026-12-12T00:00:00.000Z'),
    endDate: new Date('2026-12-12T12:00:00.000Z'),
    chunkDays: 2,
    concurrency: 2,
    imeiBatchSize: 30,
  });

  assert.deepEqual(batchSizes.sort((a, b) => b - a), [30, 30, 5]);
  assert.equal(report.byDevice.length, 3);
  assert.equal(report.summary.tripCount, 6);
  assert.equal(report.summary.totalMileageKm, 75);
});

test('tripReport: Completed-Day SQLite cache serves past days instantly and caches 0-trip units', async () => {
  // Verifikasi decomposeRangeByCompletedDays (WITA UTC+8)
  const from = new Date('2026-12-10T00:00:00+08:00');
  const to = new Date('2026-12-12T14:00:00+08:00');
  const nowMs = new Date('2026-12-12T14:05:00+08:00').getTime();
  const dec = decomposeRangeByCompletedDays(from, to, 8, nowMs);
  assert.deepEqual(
    dec.completedDays.map((d) => d.dayYmd),
    ['2026-12-10', '2026-12-11']
  );
  assert.equal(dec.liveWindows.length, 1);

  const db = new WorkflowDb(':memory:');
  let upstreamCalls = 0;
  const fakeClient = {
    userId: 'satnetcom',
    async getTripReport({ imeis }) {
      upstreamCalls += 1;
      // Hanya BU141 punya trip; BU089 0 trip (tetap harus di-negative-cache)
      const rows = imeis.includes('111')
        ? [
            {
              monitorObject: 'BU141',
              tripCount: 4,
              totalMileageKm: 60,
              drivingDurationSec: 7200,
              drivingDuration: '02:00:00',
              avgSpeedKmh: 30,
              maxSpeedKmh: 55,
            },
          ]
        : [];
      return {
        chunkCount: 1,
        summary: {
          deviceCount: rows.length,
          tripCount: rows.length ? 4 : 0,
          totalMileageKm: rows.length ? 60 : 0,
          drivingDurationSec: rows.length ? 7200 : 0,
          drivingDuration: rows.length ? '02:00:00' : '00:00:00',
          avgSpeedKmh: rows.length ? 30 : 0,
          maxSpeedKmh: rows.length ? 55 : 0,
        },
        byDevice: rows,
      };
    },
  };

  const bridge = new ProductionBridge(fakeClient, db, {
    timezoneOffsetHours: 8,
    tripConcurrency: 1,
    queryCacheTtlMs: 1, // Paksa memory queryCache segera expire agar SQLite daily cache benar-benar diuji
  });
  bridge.trackerMap.set('111', { sn_imei_id: '111', tracker_name: 'BU141' });
  bridge.trackerMap.set('222', { sn_imei_id: '222', tracker_name: 'BU089' });
  bridge.devices = [
    { imei: '111', trackerName: 'BU141', trackerType: 'MD600', online: true, ownerAccounts: ['amman'], primaryOwner: 'amman' },
    { imei: '222', trackerName: 'BU089', trackerType: 'MD600', online: false, ownerAccounts: ['amman'], primaryOwner: 'amman' },
  ];

  // Load 1 (2 hari lampau: 2026-12-01..2026-12-02) -> memanggil upstream 2x (1x/hari) lalu simpan ke SQLite
  const first = await bridge.fetchTripReportForRange({
    from: '2026-12-01T00:00:00+08:00',
    to: '2026-12-02T23:59:59+08:00',
  });
  assert.equal(upstreamCalls, 2);
  assert.equal(first.summary.tripCount, 8);
  assert.equal(first.summary.totalMileageKm, 120);
  assert.equal(first.summary.avgSpeedKmh, 30);

  // Tunggu > 5ms agar in-memory tripQueryCache expire, lalu load ulang -> HARUS 0 panggilan upstream (100% SQLite hit!)
  await new Promise((r) => setTimeout(r, 10));
  const second = await bridge.fetchTripReportForRange({
    from: '2026-12-01T00:00:00+08:00',
    to: '2026-12-02T23:59:59+08:00',
  });
  assert.equal(upstreamCalls, 2, 'completed days must be served from SQLite cache without calling upstream');
  assert.equal(second.summary.tripCount, 8);
  assert.equal(second.summary.totalMileageKm, 120);
  assert.equal(second.summary.avgSpeedKmh, 30);

  // Verifikasi single cached day juga menghitung avgSpeedKmh dengan benar
  const singleDay = await bridge.fetchTripReportForRange({
    from: '2026-12-01T00:00:00+08:00',
    to: '2026-12-01T23:59:59+08:00',
  });
  assert.equal(upstreamCalls, 2);
  assert.equal(singleDay.summary.avgSpeedKmh, 30);

  db.close();
});
