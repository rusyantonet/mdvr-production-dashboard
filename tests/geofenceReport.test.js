'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Ms06Client,
  parseGeofenceReportPayload,
  mergeGeofenceReportChunks,
} = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');
const { buildGeofenceReportCsv } = require('../server/reportsEngine');

test('geofenceReport: parseGeofenceReportPayload handles MS06 shape including string in_out_area_sum', () => {
  const sample = {
    state: true,
    message: 'falied',
    value: [
      {
        type: 'InOutArea.Sum',
        rows: [
          {
            device_num: 3,
            time_interval: '2026-12-11 00:00:00~2026-12-11 23:59:59',
            in_out_area_sum: '4',
            stop_times: '0:01:20',
          },
        ],
      },
      {
        type: 'InOutArea.SumDetail',
        rows: [
          {
            monitor_object: 'SNC-05',
            area_name: 'SNC Office',
            in_out_area_num: 4,
            area_type: 'Polygon',
            stop_times: '0:01:20',
          },
        ],
      },
      {
        type: 'InOutArea.Detail',
        device: [
          {
            monitor_object: 'SNC-05',
            total: 2,
            rows: [
              {
                monitor_object: 'SNC-05',
                in_time: '2026-12-11 17:20:01',
                out_time: '2026-12-11 17:20:21',
                stop_times: '0:00:20',
                area_type: 'Polygon',
                area_name: 'SNC Office',
                start_address: '-1.241911,116.878881',
                stop_address: '-1.24189,116.878913',
              },
              {
                monitor_object: 'SNC-05',
                in_time: '2026-12-11 08:33:48',
                out_time: '2026-12-11 08:33:58',
                stop_times: '0:00:10',
                area_type: 'Polygon',
                area_name: 'SNC Office',
                start_address: '-1.241913,116.878896',
                stop_address: '-1.241898,116.878936',
              },
            ],
          },
        ],
      },
    ],
  };

  const parsed = parseGeofenceReportPayload(sample);
  assert.equal(parsed.sum.totalEntriesExits, 4);
  assert.equal(parsed.sum.totalStopDurationSec, 80);
  assert.equal(parsed.byDeviceArea.length, 1);
  assert.equal(parsed.byDeviceArea[0].areaName, 'SNC Office');
  assert.equal(parsed.byDeviceArea[0].entryExitCount, 4);
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.events[0].inTime, '2026-12-11 17:20:01');
});

test('geofenceReport: mergeGeofenceReportChunks merges multi-chunk data and deduplicates events', () => {
  const c1 = parseGeofenceReportPayload({
    state: true,
    value: [
      {
        type: 'InOutArea.SumDetail',
        rows: [
          {
            monitor_object: 'SNC-05',
            area_name: 'Pit Utara',
            area_type: 'Polygon',
            in_out_area_num: 3,
            stop_times: '0:10:00',
          },
        ],
      },
      {
        type: 'InOutArea.Detail',
        device: [
          {
            monitor_object: 'SNC-05',
            rows: [
              {
                monitor_object: 'SNC-05',
                area_name: 'Pit Utara',
                area_type: 'Polygon',
                in_time: '2026-12-01 08:00:00',
                out_time: '2026-12-01 08:05:00',
                stop_times: '0:05:00',
              },
            ],
          },
        ],
      },
    ],
  });

  const c2 = parseGeofenceReportPayload({
    state: true,
    value: [
      {
        type: 'InOutArea.SumDetail',
        rows: [
          {
            monitor_object: 'SNC-05',
            area_name: 'Pit Utara',
            area_type: 'Polygon',
            in_out_area_num: 2,
            stop_times: '0:05:30',
          },
          {
            monitor_object: 'BU141',
            area_name: 'Workshop',
            area_type: 'Circle',
            in_out_area_num: 1,
            stop_times: '0:20:00',
          },
        ],
      },
      {
        type: 'InOutArea.Detail',
        device: [
          {
            monitor_object: 'SNC-05',
            rows: [
              {
                // duplicate event across chunk boundary
                monitor_object: 'SNC-05',
                area_name: 'Pit Utara',
                area_type: 'Polygon',
                in_time: '2026-12-01 08:00:00',
                out_time: '2026-12-01 08:05:00',
                stop_times: '0:05:00',
              },
              {
                monitor_object: 'SNC-05',
                area_name: 'Pit Utara',
                area_type: 'Polygon',
                in_time: '2026-12-08 09:00:00',
                out_time: '2026-12-08 09:05:30',
                stop_times: '0:05:30',
              },
            ],
          },
        ],
      },
    ],
  });

  const merged = mergeGeofenceReportChunks([c1, c2]);
  assert.equal(merged.summary.activeDeviceCount, 2);
  assert.equal(merged.summary.areaCount, 2);
  assert.equal(merged.summary.totalEntriesExits, 6);
  assert.equal(merged.summary.totalStopDuration, '00:35:30');
  assert.equal(merged.byArea.length, 2);
  assert.equal(merged.byArea[0].areaName, 'Pit Utara');
  assert.equal(merged.byArea[0].entryExitCount, 5);
  assert.equal(merged.events.length, 2); // deduplicated!
  assert.equal(merged.events[0].inTime, '2026-12-08 09:00:00'); // sorted newest first
});

test('geofenceReport: Ms06Client.getGeofenceReport sends account param & batches IMEIs', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'admin',
    password: 'secret',
  });
  client.ensureWebAuth = async () => ({ token: 'tok', sssid: 'acct' });

  const batchSizes = [];
  client._request = async (url, opts) => {
    assert.ok(url.includes('/Report/Geofence/InOutArea'), 'must call InOutArea endpoint');
    assert.ok(url.includes('account=admin'), 'must include plain account query param');
    const headerImeis = String(opts.headers['X-Imeis'] || '').split(',').filter(Boolean);
    batchSizes.push(headerImeis.length);
    return {
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          state: true,
          value: [
            {
              type: 'InOutArea.SumDetail',
              rows: [
                {
                  monitor_object: `U-${headerImeis[0]}`,
                  area_name: 'ROM Coal',
                  area_type: 'Polygon',
                  in_out_area_num: 2,
                  stop_times: '0:02:00',
                },
              ],
            },
          ],
        })
      ),
    };
  };

  const imeis = Array.from({ length: 35 }, (_, i) => `86793408409${String(i).padStart(4, '0')}`);
  const rep = await client.getGeofenceReport({
    imeis,
    beginDate: new Date('2026-12-11T00:00:00+08:00'),
    endDate: new Date('2026-12-11T23:59:59+08:00'),
    imeiBatchSize: 30,
  });

  assert.deepEqual(batchSizes.sort((a, b) => b - a), [30, 5]);
  assert.equal(rep.summary.totalEntriesExits, 4);
  assert.equal(rep.byArea[0].areaName, 'ROM Coal');
});

test('geofenceReport: ProductionBridge filters areaName from cache, enforces 31d cap & exports white-label CSV', async () => {
  let upstreamCalls = 0;
  const fakeClient = {
    userId: 'admin',
    async getGeofenceReport() {
      upstreamCalls += 1;
      return {
        chunkCount: 1,
        summary: {
          activeDeviceCount: 1,
          areaCount: 2,
          totalEntriesExits: 5,
          totalStopDurationSec: 120,
          totalStopDuration: '00:02:00',
        },
        byArea: [
          { areaName: 'SNC Office', areaType: 'Polygon', entryExitCount: 4, deviceCount: 1, stopDurationSec: 80, stopDuration: '00:01:20' },
          { areaName: 'Pit Selatan', areaType: 'Polygon', entryExitCount: 1, deviceCount: 1, stopDurationSec: 40, stopDuration: '00:00:40' },
        ],
        byDeviceArea: [
          { monitorObject: 'SNC-05', areaName: 'SNC Office', areaType: 'Polygon', entryExitCount: 4, stopDurationSec: 80, stopDuration: '00:01:20' },
          { monitorObject: 'SNC-05', areaName: 'Pit Selatan', areaType: 'Polygon', entryExitCount: 1, stopDurationSec: 40, stopDuration: '00:00:40' },
        ],
        events: [
          {
            monitorObject: 'SNC-05',
            areaName: 'SNC Office',
            areaType: 'Polygon',
            inTime: '2026-12-11 17:20:01',
            outTime: '2026-12-11 17:20:21',
            stopDurationSec: 20,
            stopDuration: '00:00:20',
            startAddress: '-1.241911,116.878881',
            stopAddress: '-1.24189,116.878913',
          },
          {
            monitorObject: 'SNC-05',
            areaName: 'Pit Selatan',
            areaType: 'Polygon',
            inTime: '2026-12-11 10:00:00',
            outTime: '2026-12-11 10:00:40',
            stopDurationSec: 40,
            stopDuration: '00:00:40',
            startAddress: '-1.250000,116.880000',
            stopAddress: '-1.250100,116.880100',
          },
        ],
      };
    },
  };

  const bridge = new ProductionBridge(fakeClient, { mergeAlarms: (a) => a }, {
    maxReportRangeDays: 31,
    queryCacheTtlMs: 60000,
  });
  bridge.trackerMap.set('867934084050005', { sn_imei_id: '867934084050005', tracker_name: 'SNC-05' });
  bridge.devices = [
    {
      imei: '867934084050005',
      trackerName: 'SNC-05',
      trackerType: 'MD600',
      online: true,
      ownerAccounts: ['satnetcom'],
      primaryOwner: 'satnetcom',
    },
  ];

  // Guardrail > 31 hari ditolak HTTP 400
  await assert.rejects(
    () =>
      bridge.fetchGeofenceReportForRange({
        from: '2026-10-01T00:00:00.000Z',
        to: '2026-11-15T00:00:00.000Z',
      }),
    (err) => err.statusCode === 400
  );

  const full = await bridge.fetchGeofenceReportForRange({
    from: '2026-12-11T00:00:00+08:00',
    to: '2026-12-11T23:59:59+08:00',
  });
  assert.equal(upstreamCalls, 1);
  assert.equal(full.summary.totalEntriesExits, 5);
  assert.equal(full.areaOptions.length, 2);
  assert.equal(full.events[0].imei, '867934084050005');
  assert.equal(full.events[0].primaryOwner, 'satnetcom');

  // Filter areaName dilayani instan dari cache (tanpa memanggil upstream ulang!)
  const onlyOffice = await bridge.fetchGeofenceReportForRange({
    from: '2026-12-11T00:00:00+08:00',
    to: '2026-12-11T23:59:59+08:00',
    areaName: 'SNC Office',
  });
  assert.equal(upstreamCalls, 1);
  assert.equal(onlyOffice.summary.totalEntriesExits, 4);
  assert.equal(onlyOffice.events.length, 1);
  assert.equal(onlyOffice.areaOptions.length, 2); // opsi dropdown area tetap lengkap

  const csv = buildGeofenceReportCsv(onlyOffice);
  assert.ok(csv.includes('Unit,Akun Pemilik,IMEI,Area GeoFence,Tipe Area,Waktu Masuk,Waktu Keluar,Durasi di Area'));
  assert.ok(csv.includes('SNC-05,satnetcom,867934084050005,SNC Office,Polygon,2026-12-11 17:20:01,2026-12-11 17:20:21,00:00:20'));
  assert.equal(/ms06|meitrack/i.test(csv), false);
});
