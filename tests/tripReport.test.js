'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseHmsToSeconds,
  formatSecondsToHms,
  parseTripReportPayload,
  mergeTripReportChunks,
} = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');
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
  assert.equal(parsed.byDevice[0].trips.length, 1);
  assert.equal(parsed.byDevice[0].trips[0].tripMileageKm, 12.87);
  assert.equal(parsed.byDevice[0].trips[0].odometerKm, 4005.68);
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
  assert.equal(bu141.trips.length, 2); // deduplicated!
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
  assert.equal(r2.summary.tripCount, 10);

  // Export CSV white-label
  const csv = buildTripReportCsv(r1);
  assert.ok(csv.includes('Unit,Akun Pemilik,IMEI,Trip Count,Total Mileage (km),Driving Duration,Average Speed (km/h),Max Speed (km/h)'));
  assert.ok(csv.includes('BU089,amman; satnetcom,867934084050001,10,144.29,04:10:15,30.56,54'));
  assert.equal(/ms06|meitrack/i.test(csv), false);
});
