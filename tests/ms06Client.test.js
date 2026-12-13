'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getAlarmCategory,
  getAlarmSeverity,
  isAllowedAlarmCategory,
  FATIGUE_ESCALATION_CODES,
  isFatigueAlarmCode,
  parseMs06HandleState,
  normalizeDevice,
} = require('../server/ms06Client');

test('ms06Client: BSD (669-672) takes precedence over DMS (655-673)', () => {
  for (const code of [669, 670, 671, 672]) {
    assert.equal(getAlarmCategory(code), 'BSD', `code ${code} must be BSD`);
  }
  assert.equal(getAlarmCategory(657), 'DMS');
  assert.equal(getAlarmCategory(673), 'DMS');
  assert.equal(getAlarmCategory(660), 'DMS');
  assert.equal(getAlarmCategory(19), 'OVERSPEED');
  assert.equal(getAlarmCategory(648), 'ADAS');
});

test('ms06Client: only 4 safety categories are allowed', () => {
  assert.equal(isAllowedAlarmCategory('DMS'), true);
  assert.equal(isAllowedAlarmCategory('ADAS'), true);
  assert.equal(isAllowedAlarmCategory('BSD'), true);
  assert.equal(isAllowedAlarmCategory('OVERSPEED'), true);
  assert.equal(isAllowedAlarmCategory('OTHER'), false);
  assert.equal(isAllowedAlarmCategory('TELEMETRY'), false);
});

test('ms06Client: getAlarmSeverity maps all active safety alarms accurately', () => {
  for (const code of [657, 661, 662, 673]) {
    assert.equal(getAlarmSeverity(code), 'critical', `code #${code} must be critical`);
  }
  for (const code of [19, 648, 650, 653, 655, 663, 670, 671, 672]) {
    assert.equal(getAlarmSeverity(code), 'high', `code #${code} must be high`);
  }
  for (const code of [651, 652, 658, 659, 660]) {
    assert.equal(getAlarmSeverity(code), 'medium', `code #${code} must be medium`);
  }
  for (const code of [647, 656, 669]) {
    assert.equal(getAlarmSeverity(code), 'low', `code #${code} must be low`);
  }
});

test('ms06Client: fatigue escalation codes are strictly #657 and #673', () => {
  assert.deepEqual(Array.from(FATIGUE_ESCALATION_CODES).sort((a, b) => a - b), [657, 673]);
  assert.equal(isFatigueAlarmCode(657), true);
  assert.equal(isFatigueAlarmCode(673), true);
  assert.equal(isFatigueAlarmCode(660), false);
  assert.equal(isFatigueAlarmCode(19), false);
});

test('ms06Client: parseMs06HandleState parses True, False, and Unhandled correctly', () => {
  const trueRes = parseMs06HandleState('Confirmed (True Alarm)(Driver mengantuk berat)');
  assert.equal(trueRes.isTrueAlarm, true);
  assert.equal(trueRes.remark, 'Driver mengantuk berat');

  const falseRes = parseMs06HandleState('Confirmed (False Alarm)(Tes Validasi Dari Platform baru)');
  assert.equal(falseRes.isTrueAlarm, false);
  assert.equal(falseRes.remark, 'Tes Validasi Dari Platform baru');

  const unhandled = parseMs06HandleState('-');
  assert.equal(unhandled, null);
});

test('ms06Client: normalizeDevice honors webLoc online status and network label', () => {
  const tracker = {
    sn_imei_id: '867934084053448',
    tracker_name: 'BU141',
    tracker_type: 'MD600',
  };
  const loc = {
    sn_imei_id: '867934084053448',
    latitude: -8.986751,
    longitude: 116.757155,
    speed: 42,
    gsm_signal: 24,
    network_type: 2,
    gps_time: '2026-12-12 02:11:41',
  };
  const webLoc = {
    lastLoc: {
      online: true,
      currentNetwork: 'Mobile network(TDD LTE)',
      gsmsignal: 25,
      latitude: -8.986751,
      longitude: 116.757155,
      speed: 42,
    },
  };

  const dev = normalizeDevice(tracker, loc, 300000, webLoc);
  assert.equal(dev.online, true);
  assert.equal(dev.networkType, 'Mobile network(TDD LTE)');
  assert.equal(dev.gsmSignal, 25);

  const devOffline = normalizeDevice(tracker, loc, 300000, {
    lastLoc: { ...webLoc.lastLoc, online: false },
  });
  assert.equal(devOffline.online, false);
});
