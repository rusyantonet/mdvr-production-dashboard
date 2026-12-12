'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SessionManager,
  parseCookies,
  buildSessionCookie,
  SESSION_COOKIE_NAME,
} = require('../server/sessionManager');

function createMockBridge(client) {
  return {
    client,
    devices: [{ imei: '111' }],
    initialPollDone: false,
    syncCalls: 0,
    startCalls: 0,
    stopCalls: 0,
    async syncNow() {
      this.syncCalls += 1;
      this.initialPollDone = true;
    },
    startPolling() {
      this.startCalls += 1;
    },
    stopPolling() {
      this.stopCalls += 1;
    },
  };
}

test('sessionManager: shares one ref-counted ProductionBridge per unique account', async () => {
  let bridgeCreatedCount = 0;
  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: ({ userId, password }) => ({
      userId,
      password,
      async ensureToken() {
        if (password !== 'secret123') throw new Error('MS06_LOGIN_FAILED: Invalid');
        return 'tok_' + userId;
      },
    }),
    createBridge: (client) => {
      bridgeCreatedCount += 1;
      return createMockBridge(client);
    },
  });

  const s1 = await sm.login({ userId: 'OperatorA', password: 'secret123' });
  const s2 = await sm.login({ userId: 'operatora', password: 'secret123' });

  assert.equal(bridgeCreatedCount, 1, 'same account must share 1 bridge');
  assert.equal(s1.bridge, s2.bridge);
  assert.equal(s1.bridge.startCalls, 1);
  assert.deepEqual(sm.getStats(), {
    activeSessions: 2,
    uniqueAccounts: 1,
    totalSseClients: 0,
  });

  // Destroying first session keeps shared bridge polling alive
  sm.destroySession(s1.sid);
  assert.equal(s2.bridge.stopCalls, 0);
  assert.deepEqual(sm.getStats(), {
    activeSessions: 1,
    uniqueAccounts: 1,
    totalSseClients: 0,
  });

  // Destroying last session stops bridge polling and frees account entry
  sm.destroySession(s2.sid);
  assert.equal(s2.bridge.stopCalls, 1);
  assert.deepEqual(sm.getStats(), {
    activeSessions: 0,
    uniqueAccounts: 0,
    totalSseClients: 0,
  });
});

test('sessionManager: ALWAYS verifies password even when shared bridge exists', async () => {
  const sm = new SessionManager({
    baseUrl: 'https://example.test',
    createClient: ({ password }) => ({
      async ensureToken() {
        if (password !== 'correct') throw new Error('MS06_LOGIN_FAILED: Bad credentials');
        return 'tok_ok';
      },
    }),
    createBridge: (client) => createMockBridge(client),
  });

  const s1 = await sm.login({ userId: 'admin', password: 'correct' });
  await assert.rejects(
    () => sm.login({ userId: 'admin', password: 'wrong' }),
    (err) => err.statusCode === 401
  );
  assert.equal(sm.getStats().activeSessions, 1);
  sm.destroySession(s1.sid);
});

test('sessionManager: cookie build & parse roundtrip', () => {
  const cookie = buildSessionCookie('abc123', 3600, { secure: true });
  assert.ok(cookie.includes('HttpOnly'));
  assert.ok(cookie.includes('Secure'));
  const parsed = parseCookies(cookie.split(';')[0]);
  assert.equal(parsed[SESSION_COOKIE_NAME], 'abc123');
});
