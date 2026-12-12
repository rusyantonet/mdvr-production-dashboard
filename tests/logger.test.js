'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Logger, createRequestId, sanitizeValue } = require('../server/logger');

test('logger: redacts sensitive keys recursively and handles circular refs', () => {
  const payload = {
    userId: 'admin',
    password: 'super-secret-password',
    token: 'jwt-123',
    headers: {
      authorization: 'Bearer abc',
      cookie: 'ms06_sid=xyz',
      'x-custom': 'safe',
    },
    nested: [{ sid: 's1', ok: true }],
  };
  payload.self = payload;

  const clean = sanitizeValue(payload);
  assert.equal(clean.userId, 'admin');
  assert.equal(clean.password, '[REDACTED]');
  assert.equal(clean.token, '[REDACTED]');
  assert.equal(clean.headers.authorization, '[REDACTED]');
  assert.equal(clean.headers.cookie, '[REDACTED]');
  assert.equal(clean.headers['x-custom'], 'safe');
  assert.equal(clean.nested[0].sid, '[REDACTED]');
  assert.equal(clean.nested[0].ok, true);
  assert.equal(clean.self, '[Circular]');
});

test('logger: createRequestId returns unique req_-prefixed IDs', () => {
  const ids = new Set();
  for (let i = 0; i < 50; i += 1) {
    const id = createRequestId();
    assert.ok(id.startsWith('req_'));
    ids.add(id);
  }
  assert.equal(ids.size, 50);
});

test('logger: formats JSON and respects minimum log level', () => {
  const captured = [];
  const origLog = console.log;
  const origWarn = console.warn;
  console.log = (msg) => captured.push(msg);
  console.warn = (msg) => captured.push(msg);

  try {
    const logger = new Logger({ level: 'warn', format: 'json', baseMeta: { service: 'bff' } });
    logger.debug('should skip');
    logger.info('should also skip');
    logger.warn('visible warning', { password: 'hidden', requestId: 'req_1' });

    assert.equal(captured.length, 1);
    const parsed = JSON.parse(captured[0]);
    assert.equal(parsed.level, 'warn');
    assert.equal(parsed.msg, 'visible warning');
    assert.equal(parsed.service, 'bff');
    assert.equal(parsed.password, '[REDACTED]');
    assert.equal(parsed.requestId, 'req_1');
  } finally {
    console.log = origLog;
    console.warn = origWarn;
  }
});
