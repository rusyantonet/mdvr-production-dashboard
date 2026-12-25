'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Ms06Client,
  getAlarmCategory,
  getAlarmSeverity,
  isAllowedAlarmCategory,
  FATIGUE_ESCALATION_CODES,
  isFatigueAlarmCode,
  parseMs06HandleState,
  parseAccStatus,
  normalizeDevice,
  isTransientTransportError,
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
  for (const code of [19, 655, 663, 670, 671, 672]) {
    assert.equal(getAlarmSeverity(code), 'high', `code #${code} must be high`);
  }
  for (const code of [648, 650, 651, 652, 653, 658, 659, 660]) {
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
    lastLoc: { ...webLoc.lastLoc, online: false, trackerState: '0000' },
  });
  assert.equal(devOffline.online, false);
  assert.equal(devOffline.accOn, false);
});

test('ms06Client: parseAccStatus decodes Meitrack 16-bit trackerState bit 9 (0x0200)', () => {
  assert.equal(parseAccStatus('0200'), true);
  assert.equal(parseAccStatus('0600'), true);
  assert.equal(parseAccStatus('0000'), false);
  assert.equal(parseAccStatus('0100'), false);
  assert.equal(parseAccStatus(0x0200), true);
  assert.equal(parseAccStatus(0), false);
  assert.equal(parseAccStatus(null), null);
  assert.equal(parseAccStatus(''), null);

  const devAccOn = normalizeDevice(
    { sn_imei_id: '867934089103115', tracker_name: 'PTFI-001' },
    null,
    300000,
    { lastLoc: { online: true, trackerState: '0200', speed: 0 } }
  );
  assert.equal(devAccOn.accOn, true);
  assert.equal(devAccOn.trackerState, '0200');
});

test('ms06Client: isTransientTransportError distinguishes network/timeout vs auth/TLS cert errors', () => {
  assert.equal(isTransientTransportError(new Error('MS06_TIMEOUT: /openapi/api/Login')), true);
  const resetErr = new Error('socket hang up');
  resetErr.code = 'ECONNRESET';
  assert.equal(isTransientTransportError(resetErr), true);
  assert.equal(isTransientTransportError(new Error('MS06_NON_JSON (HTTP 502): Bad Gateway')), true);

  assert.equal(isTransientTransportError(new Error('MS06_LOGIN_FAILED: Invalid password')), false);
  assert.equal(isTransientTransportError(new Error('MS06_WEB_LOGIN_FAILED: Invalid password')), false);
  const certErr = new Error('unable to verify leaf signature');
  certErr.code = 'UNABLE_TO_VERIFY_LEAF_SIGNATURE';
  assert.equal(isTransientTransportError(certErr), false);
});

test('ms06Client: ensureToken retries transient timeout/ECONNRESET and succeeds on final attempt', async () => {
  const logs = [];
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'ops',
    password: 'secret',
    loginTimeoutMs: 10000,
    loginMaxAttempts: 3,
    loginRetryBaseDelayMs: 0,
    logger: {
      warn: (msg, meta) => logs.push({ level: 'warn', msg, meta }),
      info: (msg, meta) => logs.push({ level: 'info', msg, meta }),
    },
  });

  // Verify dedicated non-keepAlive agents are created
  assert.equal(client.httpsAgent.keepAlive, false);
  assert.equal(client.httpAgent.keepAlive, false);

  const seenTimeouts = [];
  let calls = 0;
  client._getJson = async (_url, opts = {}) => {
    calls += 1;
    seenTimeouts.push(opts.timeoutMs);
    if (calls === 1) throw new Error('MS06_TIMEOUT: /openapi/api/Login');
    if (calls === 2) {
      const e = new Error('socket hang up');
      e.code = 'ECONNRESET';
      throw e;
    }
    return { status: 200, json: { state: true, value: 'tok_ok_123' } };
  };

  const token = await client.ensureToken(true);
  assert.equal(token, 'tok_ok_123');
  assert.equal(calls, 3);
  assert.deepEqual(seenTimeouts, [10000, 10000, 15000]);
  assert.equal(logs.filter((l) => l.level === 'warn').length, 2);
  assert.equal(logs.filter((l) => l.level === 'info').length, 1);
});

test('ms06Client: ensureToken does NOT retry on MS06_LOGIN_FAILED (wrong credentials)', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'ops',
    password: 'wrong',
    loginMaxAttempts: 3,
    loginRetryBaseDelayMs: 0,
  });

  let calls = 0;
  client._getJson = async () => {
    calls += 1;
    return { status: 200, json: { state: false, message: 'Invalid username or password' } };
  };

  await assert.rejects(() => client.ensureToken(true), /MS06_LOGIN_FAILED/);
  assert.equal(calls, 1, 'must fail immediately on invalid credentials without retry');
});

test('ms06Client: ensureWebAuth retries transient timeout and succeeds on second attempt', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://example.invalid',
    userId: 'ops',
    password: 'secret',
    loginTimeoutMs: 10000,
    loginMaxAttempts: 3,
    loginRetryBaseDelayMs: 0,
  });

  let calls = 0;
  client._request = async () => {
    calls += 1;
    if (calls === 1) throw new Error('MS06_TIMEOUT: /Login/UserLoginWithCaptcha');
    return {
      status: 200,
      headers: {},
      body: Buffer.from(
        JSON.stringify({
          state: true,
          value: { userToken: 'jwt_ok', sssid: 'sssid_ok' },
        }),
        'utf8'
      ),
    };
  };

  const auth = await client.ensureWebAuth(true);
  assert.equal(auth.token, 'jwt_ok');
  assert.equal(auth.sssid, 'sssid_ok');
  assert.equal(calls, 2);
});

test('ms06Client: _authedGetJson auto-retries transient ETIMEDOUT during initial sync', async () => {
  const client = new Ms06Client({
    baseUrl: 'https://ms06.example:37495',
    userId: 'u',
    password: 'p',
  });
  client.token = 'TOK_OK';
  client.tokenAcquiredAt = Date.now();

  let calls = 0;
  client._getJson = async () => {
    calls += 1;
    if (calls === 1) {
      const err = new Error('connect ETIMEDOUT 203.80.15.30:37495');
      err.code = 'ETIMEDOUT';
      throw err;
    }
    return { status: 200, json: { state: true, value: [{ sn_imei_id: '111' }] } };
  };

  const trackers = await client.getTrackers();
  assert.equal(calls, 2);
  assert.equal(trackers.length, 1);
  assert.equal(trackers[0].sn_imei_id, '111');
});
