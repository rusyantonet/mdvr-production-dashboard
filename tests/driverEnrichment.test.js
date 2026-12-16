'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Ms06Client,
  normalizeDevice,
  parseHistoryTrackPayload,
  normalizeDriverName,
  parseAlarmDriverRecord,
  buildAlarmDriverIndex,
  matchAlarmDriver,
} = require('../server/ms06Client');
const { ProductionBridge } = require('../server/productionBridge');
const { WorkflowDb } = require('../server/workflowDb');
const { buildAlarmsCsv } = require('../server/reportsEngine');
const { buildWebhookPayload } = require('../server/webhookNotifier');

test('driverEnrichment: normalizeDriverName, parseAlarmDriverRecord & 3-tier matchAlarmDriver', () => {
  assert.equal(normalizeDriverName('  Budi   Santoso '), 'Budi Santoso');
  assert.equal(normalizeDriverName('-'), null);
  assert.equal(normalizeDriverName('null'), null);
  assert.equal(normalizeDriverName(''), null);

  const recById = parseAlarmDriverRecord({
    alarm_info_auto_id: 9001,
    imei: '867934084053448',
    trackerName: 'BU141',
    eventId: 657,
    gpsTime: '2026-12-16 10:15:00',
    driverName: 'Budi Santoso',
    icCard: 'RFID-001',
    driverPhone: '08123456789',
  });
  assert.equal(recById.ms06Id, '9001');
  assert.equal(recById.driverName, 'Budi Santoso');
  assert.equal(recById.driverCode, 'RFID-001');

  const recByTime = parseAlarmDriverRecord({
    trackerName: 'BU141',
    eventId: 657,
    gpsTime: '2026-12-16 22:15:10',
    driverName: 'Agus Wijaya',
  });
  assert.equal(recByTime.ms06Id, null);

  const index = buildAlarmDriverIndex([recById, recByTime]);

  // Tier 1: exact ms06Id match
  const hit1 = matchAlarmDriver(
    {
      ms06Id: 9001,
      imei: '867934084053448',
      trackerName: 'BU141',
      eventCode: 657,
      occurredAt: '2026-12-16T02:15:00.000Z',
    },
    index
  );
  assert.equal(hit1.driverName, 'Budi Santoso');

  // Tier 3: trackerName + eventCode + closest timestamp (±60s)
  const hit2 = matchAlarmDriver(
    {
      ms06Id: 9999,
      imei: '867934084053448',
      trackerName: 'BU141',
      eventCode: 657,
      occurredAt: '2026-12-16T14:15:00.000Z', // 22:15:00 UTC+8 (10s diff from 22:15:10)
    },
    index
  );
  assert.equal(hit2.driverName, 'Agus Wijaya');
});

test('driverEnrichment: Ms06Client.getAlarmDriverRecords uses literal-comma /Alarm/GetAlarmListByImeis and falls back to /Statistics/GetAlarms', async () => {
  const client = new Ms06Client({ baseUrl: 'https://ms06.example', userId: 'u', password: 'p' });
  const requestedUrls = [];

  client._authedWebRequest = async (buildReq) => {
    const spec = buildReq({ token: 'jwt', sssid: 'SSSID_ENC' });
    requestedUrls.push({ url: spec.url, headers: spec.headers });
    if (spec.url.includes('/Alarm/GetAlarmListByImeis')) {
      return {
        status: 200,
        json: {
          state: true,
          value: [
            {
              alarm_info_auto_id: 5001,
              imei: '867934084053448',
              eventId: 657,
              gpsTime: '2026-12-16 09:00:00',
              driverName: 'Siti Rahma',
              driverCode: 'DRV-09',
            },
          ],
        },
      };
    }
    return { status: 200, json: { state: true, value: [] } };
  };

  const primary = await client.getAlarmDriverRecords({
    imeis: ['867934084053448'],
    beginDate: new Date('2026-12-16T00:00:00Z'),
    endDate: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(primary.length, 1);
  assert.equal(primary[0].driverName, 'Siti Rahma');
  assert.equal(requestedUrls.length, 1, 'must NOT call fallback when primary succeeds');
  assert.ok(requestedUrls[0].url.includes('alarmIds=19,'), 'alarmIds must keep literal commas');
  assert.equal(requestedUrls[0].url.includes('%2C'), false);
  assert.equal(requestedUrls[0].headers['X-Imeis'], '867934084053448');

  // Now simulate primary returning empty -> must fallback to /Statistics/GetAlarms
  const fallbackUrls = [];
  client._authedWebRequest = async (buildReq) => {
    const spec = buildReq({ token: 'jwt', sssid: 'SSSID_ENC' });
    fallbackUrls.push(spec.url);
    if (spec.url.includes('/Alarm/GetAlarmListByImeis')) {
      return { status: 200, json: { state: true, value: [] } };
    }
    if (spec.url.includes('/Statistics/GetAlarms')) {
      return {
        status: 200,
        json: {
          state: true,
          value: [
            {
              id: 7002,
              trackerName: 'BU141',
              eventId: 19,
              gpsTime: '2026-12-16 11:00:00',
              driverName: 'Rudi Hartono',
            },
          ],
        },
      };
    }
    return { status: 200, json: { state: true, value: [] } };
  };

  const fallback = await client.getAlarmDriverRecords({
    imeis: ['867934084053448'],
    beginDate: new Date('2026-12-16T00:00:00Z'),
    endDate: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].driverName, 'Rudi Hartono');
  assert.ok(fallbackUrls.some((u) => u.includes('/Statistics/GetAlarms')));
});

test('driverEnrichment: ProductionBridge tiered enrichment, Tracking History, CSV & Webhook preserve per-shift driverName', async () => {
  const db = new WorkflowDb(':memory:');
  const now = new Date();
  const tDay = new Date(now.getTime() - 2 * 3600 * 1000);
  const tRecent = new Date(now.getTime() - 5 * 60 * 1000);
  const fmtUtc = (d) => d.toISOString().replace('T', ' ').slice(0, 19);

  const mockClient = {
    async getTrackers() {
      return [{ sn_imei_id: '867934084053448', tracker_name: 'BU141', tracker_type_name: 'MD600' }];
    },
    async getSimpleUserTree() {
      return {
        account: 'amman',
        nickName: 'amman',
        trackers: [{ imei: '867934084053448', name: 'BU141' }],
        users: [],
      };
    },
    async getLastLocations() {
      return [];
    },
    async getAllWebLastLocations() {
      return [
        {
          tracker: { imei: '867934084053448', name: 'BU141', sssid: 's1' },
          lastLoc: {
            online: true,
            trackerState: '0200',
            latitude: -8.98,
            longitude: 116.75,
            speed: 35,
            driverName: 'Driver Shift Malam',
            driverCode: 'DRV-NIGHT',
          },
        },
      ];
    },
    async getHistoryAlarms() {
      return [
        {
          meitrackeventid: 657,
          tracker_location: {
            id: 1001,
            sn_imei_id: '867934084053448',
            tracker_name: 'BU141',
            r_datetime: fmtUtc(tDay),
            gps_info: { l_datetime: fmtUtc(tDay), latitude: -8.98, longitude: 116.75, speed: 42, gps_valid: true },
          },
        },
        {
          meitrackeventid: 19,
          tracker_location: {
            id: 1002,
            sn_imei_id: '867934084053448',
            tracker_name: 'BU141',
            r_datetime: fmtUtc(tRecent),
            gps_info: { l_datetime: fmtUtc(tRecent), latitude: -8.98, longitude: 116.75, speed: 68, gps_valid: true },
          },
        },
      ];
    },
    async getValidatedAlarmsFromReport() {
      return [];
    },
    async getAlarmDriverRecords() {
      // Hanya alarm #1001 yang punya catatan per-alarm (Shift Siang); #1002 akan fallback ke live webLoc (Shift Malam)
      return [
        {
          ms06Id: '1001',
          imei: '867934084053448',
          trackerName: 'BU141',
          eventCode: 657,
          occurredMs: tDay.getTime(),
          driverName: 'Driver Shift Siang',
          driverCode: 'DRV-DAY',
          driverPhone: null,
        },
      ];
    },
  };

  try {
    const bridge = new ProductionBridge(mockClient, db);
    await bridge.syncNow();

    // Device membawa driver aktif dari webLoc
    assert.equal(bridge.devices[0].driverName, 'Driver Shift Malam');
    assert.equal(bridge.devices[0].driverCode, 'DRV-NIGHT');

    const a1 = bridge.recentAlarms.find((a) => a.ms06Id === 1001);
    const a2 = bridge.recentAlarms.find((a) => a.ms06Id === 1002);
    assert.equal(a1.driverName, 'Driver Shift Siang', 'per-alarm driver must win over live device driver');
    assert.equal(a2.driverName, 'Driver Shift Malam', 'alarm without per-alarm record falls back to live device driver');

    // CSV includes Nama Driver column
    const csv = buildAlarmsCsv([a1, a2]);
    assert.ok(csv.includes('Nama Driver'));
    assert.ok(csv.includes('Driver Shift Siang'));
    assert.ok(csv.includes('Driver Shift Malam'));

    // Webhook payload & WhatsApp message include driverName
    const wh = buildWebhookPayload({
      deliveryId: 'd1',
      account: 'amman',
      alarm: a1,
      triggerReasons: ['critical'],
    });
    assert.equal(wh.alarm.driverName, 'Driver Shift Siang');
    assert.ok(wh.message.text.includes('*Driver:* Driver Shift Siang'));

    // Tracking History parser preserves driverName on points & alarmPins
    const track = parseHistoryTrackPayload(
      [
        {
          id: 55,
          gpsTime: '2026-12-16 10:00:00',
          latitude: -8.98,
          longitude: 116.75,
          speed: 45,
          gpsAvailable: true,
          eventId: 657,
          driverName: 'Driver Track A',
          driverCode: 'IC-55',
        },
      ],
      { imei: '867934084053448', trackerName: 'BU141' }
    );
    assert.equal(track.points[0].driverName, 'Driver Track A');
    assert.equal(track.alarmPins[0].driverName, 'Driver Track A');

    // normalizeDevice preserves driverName directly
    const dev = normalizeDevice(
      { sn_imei_id: '867934084053448', tracker_name: 'BU141' },
      null,
      300000,
      { lastLoc: { online: true, driverName: 'Andi Pratama', icCard: 'IC-99' } }
    );
    assert.equal(dev.driverName, 'Andi Pratama');
    assert.equal(dev.driverCode, 'IC-99');
  } finally {
    db.close();
  }
});
