'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LoginRateLimiter, getClientIp } = require('../server/loginRateLimiter');

function fakeReq(ip, headers = {}) {
  return {
    headers,
    socket: { remoteAddress: ip },
  };
}

test('loginRateLimiter: extracts client IP from proxy headers when trustProxy=true', () => {
  const reqCf = fakeReq('127.0.0.1', { 'cf-connecting-ip': '203.0.113.10' });
  assert.equal(getClientIp(reqCf, true), '203.0.113.10');

  const reqXff = fakeReq('127.0.0.1', { 'x-forwarded-for': '198.51.100.5, 10.0.0.1' });
  assert.equal(getClientIp(reqXff, true), '198.51.100.5');

  const reqNoTrust = fakeReq('192.168.1.50', { 'x-forwarded-for': '198.51.100.5' });
  assert.equal(getClientIp(reqNoTrust, false), '192.168.1.50');
});

test('loginRateLimiter: blocks IP burst exceeding ipMaxRequests with 429', () => {
  const limiter = new LoginRateLimiter({
    ipWindowMs: 60000,
    ipMaxRequests: 3,
    globalMaxRequests: 50,
    maxConcurrentPerIp: 10,
  });
  const req = fakeReq('10.1.1.1');

  for (let i = 0; i < 3; i += 1) {
    const g = limiter.acquirePreCheck(req, 1000 + i * 10);
    assert.equal(g.allowed, true);
    g.release();
  }

  const blocked = limiter.acquirePreCheck(req, 1050);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.reason, 'IP_RATE_LIMIT');
  assert.ok(blocked.retryAfterSec >= 1);
});

test('loginRateLimiter: enforces per-IP concurrency limit and releases cleanly', () => {
  const limiter = new LoginRateLimiter({
    maxConcurrentPerIp: 2,
    ipMaxRequests: 20,
  });
  const req = fakeReq('10.2.2.2');
  const g1 = limiter.acquirePreCheck(req, 1000);
  const g2 = limiter.acquirePreCheck(req, 1001);
  const g3 = limiter.acquirePreCheck(req, 1002);

  assert.equal(g1.allowed, true);
  assert.equal(g2.allowed, true);
  assert.equal(g3.allowed, false);
  assert.equal(g3.statusCode, 429);
  assert.equal(g3.reason, 'IP_CONCURRENCY');

  g1.release();
  const g4 = limiter.acquirePreCheck(req, 1003);
  assert.equal(g4.allowed, true);
  g2.release();
  g4.release();
});

test('loginRateLimiter: locks (IP + account) without locking other IPs, and clears on success', () => {
  const limiter = new LoginRateLimiter({
    maxAccountFailures: 3,
    maxIpFailures: 10,
  });
  const now = 50000;
  assert.equal(limiter.recordFailure('10.3.3.1', 'admin', now), 0);
  assert.equal(limiter.recordFailure('10.3.3.1', 'admin', now + 10), 0);
  const lockSec = limiter.recordFailure('10.3.3.1', 'admin', now + 20);
  assert.ok(lockSec >= 60);

  // Attacker IP locked for 'admin'
  const locked = limiter.checkAccountLock('10.3.3.1', 'admin', now + 30);
  assert.equal(locked.allowed, false);
  assert.equal(locked.reason, 'ACCOUNT_LOCKED');

  // Legitimate operator from another IP is NOT locked out!
  const otherIp = limiter.checkAccountLock('10.3.3.99', 'admin', now + 30);
  assert.equal(otherIp.allowed, true);

  // After lock expires and login succeeds, failure state is cleared
  limiter.recordSuccess('10.3.3.1', 'admin');
  assert.equal(limiter.checkAccountLock('10.3.3.1', 'admin', now + 40).allowed, true);
});
