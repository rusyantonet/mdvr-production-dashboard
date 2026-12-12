'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAlarmsCsv,
  buildReportSummary,
  computeFatigueEscalations,
  matchesValidationFilter,
} = require('../server/reportsEngine');

function makeAlarm(overrides = {}) {
  return {
    alarmKey: `k_${Math.random().toString(36).slice(2)}`,
    imei: '867934084053448',
    trackerName: 'BU141',
    eventCode: 657,
    eventName: 'FATIGUE_DRIVING',
    category: 'DMS',
    severity: 'critical',
    status: 'open',
    validation: null,
    occurredAt: new Date().toISOString(),
    speedKmh: 45,
    latitude: -8.98,
    longitude: 116.75,
    notes: '',
    acknowledgedBy: '',
    acknowledgedAt: '',
    ms06SyncedAt: '',
    media: { snapshotFile: 'snap.jpg', videoFile: 'vid.mp4' },
    ...overrides,
  };
}

test('reportsEngine: computeFatigueEscalations triggers for >= 2 codes (#657/#673) within 30m', () => {
  const now = Date.now();
  const alarms = [
    makeAlarm({ eventCode: 657, occurredAt: new Date(now - 5 * 60 * 1000).toISOString() }),
    makeAlarm({ eventCode: 673, occurredAt: new Date(now - 12 * 60 * 1000).toISOString() }),
    // False alarm must be ignored
    makeAlarm({
      imei: '999',
      trackerName: 'DT-02',
      eventCode: 657,
      validation: 'false_alarm',
      occurredAt: new Date(now - 3 * 60 * 1000).toISOString(),
    }),
    makeAlarm({
      imei: '999',
      trackerName: 'DT-02',
      eventCode: 657,
      occurredAt: new Date(now - 4 * 60 * 1000).toISOString(),
    }),
    // Non-fatigue DMS code (#660) must be ignored
    makeAlarm({
      imei: '777',
      trackerName: 'DT-03',
      eventCode: 660,
      occurredAt: new Date(now - 2 * 60 * 1000).toISOString(),
    }),
    makeAlarm({
      imei: '777',
      trackerName: 'DT-03',
      eventCode: 660,
      occurredAt: new Date(now - 3 * 60 * 1000).toISOString(),
    }),
  ];

  const escalations = computeFatigueEscalations(alarms, [], now);
  assert.equal(escalations.length, 1);
  assert.equal(escalations[0].imei, '867934084053448');
  assert.equal(escalations[0].countInWindow, 2);
});

test('reportsEngine: buildReportSummary aggregates KPIs, shift analytics, daily trend, and speed analytics', () => {
  const t1 = '2026-12-12T03:00:00.000Z'; // 11:00 WITA (day shift)
  const t2 = '2026-12-12T15:00:00.000Z'; // 23:00 WITA (night shift)
  const alarms = [
    makeAlarm({
      eventCode: 657,
      category: 'DMS',
      severity: 'critical',
      status: 'open',
      validation: 'true_alarm',
      speedKmh: 40,
      occurredAt: t1,
    }),
    makeAlarm({
      eventCode: 19,
      eventName: 'SPEEDING',
      category: 'OVERSPEED',
      severity: 'high',
      status: 'acknowledged',
      validation: 'false_alarm',
      speedKmh: 82,
      occurredAt: t2,
    }),
  ];
  const devices = [
    { imei: '867934084053448', trackerName: 'BU141', trackerType: 'MD600', online: true },
  ];

  const summary = buildReportSummary(alarms, devices, { from: t1, to: t2 });
  assert.equal(summary.kpis.totalAlarms, 2);
  assert.equal(summary.kpis.openAlarms, 1);
  assert.equal(summary.kpis.criticalAlarms, 1);
  assert.equal(summary.kpis.trueAlarms, 1);
  assert.equal(summary.kpis.falseAlarms, 1);
  assert.equal(summary.kpis.aiAccuracyPct, 50);
  assert.equal(summary.hourlyProfile.length, 24);
  assert.equal(summary.shiftAnalytics.day.total, 1);
  assert.equal(summary.shiftAnalytics.night.total, 1);
  assert.equal(summary.speedAnalytics.totalOverspeedEvents, 1);
  assert.equal(summary.speedAnalytics.fleetMaxSpeedKmh, 82);
  assert.equal(summary.speedAnalytics.fleetAvgSpeedKmh, 61);
  assert.ok(summary.dailyTrend.length >= 1);
});

test('reportsEngine: matchesValidationFilter handles true_alarm, false_alarm, and unvalidated', () => {
  assert.equal(matchesValidationFilter({ validation: 'true_alarm' }, 'true_alarm'), true);
  assert.equal(matchesValidationFilter({ validation: 'false_alarm' }, 'false_alarm'), true);
  assert.equal(matchesValidationFilter({ validation: null }, 'unvalidated'), true);
  assert.equal(matchesValidationFilter({ validation: 'true_alarm' }, 'unvalidated'), false);
});

test('reportsEngine: buildAlarmsCsv escapes quotes/commas and contains no MS06 branding', () => {
  const csv = buildAlarmsCsv([
    makeAlarm({ notes: 'Catatan "penting", cek unit' }),
  ]);
  const [header, row] = csv.split('\n');
  assert.equal(header.includes('MS06'), false, 'CSV header must be 100% white-label');
  assert.equal(header.includes('Synced At'), true);
  assert.equal(row.includes('"Catatan ""penting"", cek unit"'), true);
});
