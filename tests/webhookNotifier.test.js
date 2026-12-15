'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowDb } = require('../server/workflowDb');
const {
  OutboundWebhookNotifier,
  validateWebhookUrl,
  signWebhookPayload,
  evaluateTriggerReasons,
} = require('../server/webhookNotifier');

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

test('webhookNotifier: validateWebhookUrl allows http/https, strips query for logs, and blocks metadata/private when configured', () => {
  const pub = validateWebhookUrl('https://n8n.example.com/webhook/abc?token=secret123');
  assert.equal(pub.valid, true);
  assert.equal(pub.sanitizedUrl, 'https://n8n.example.com/webhook/abc');

  const localAllowed = validateWebhookUrl('http://127.0.0.1:5678/webhook/test', {
    allowPrivateUrls: true,
  });
  assert.equal(localAllowed.valid, true);

  const localBlocked = validateWebhookUrl('http://127.0.0.1:5678/webhook/test', {
    allowPrivateUrls: false,
  });
  assert.equal(localBlocked.valid, false);

  const metadata = validateWebhookUrl('http://169.254.169.254/latest/meta-data', {
    allowPrivateUrls: true,
  });
  assert.equal(metadata.valid, false);

  const badProto = validateWebhookUrl('file:///etc/passwd');
  assert.equal(badProto.valid, false);
});

test('webhookNotifier: evaluateTriggerReasons matches Critical, Overspeed (#19), and Fatigue Escalation accurately', () => {
  const settings = {
    notifyCritical: true,
    notifyOverspeed: true,
    notifyFatigueEscalation: true,
  };

  assert.deepEqual(
    evaluateTriggerReasons({ severity: 'critical', category: 'DMS', eventCode: 657 }, settings),
    ['critical']
  );

  assert.deepEqual(
    evaluateTriggerReasons({ severity: 'high', category: 'OVERSPEED', eventCode: 19 }, settings),
    ['overspeed']
  );

  assert.deepEqual(
    evaluateTriggerReasons(
      { severity: 'critical', category: 'DMS', eventCode: 657 },
      settings,
      { active: true, count: 2, windowMinutes: 30 }
    ),
    ['critical', 'fatigue_escalation']
  );

  // Medium ADAS tanpa overspeed/escalation harus diabaikan
  assert.deepEqual(
    evaluateTriggerReasons({ severity: 'medium', category: 'ADAS', eventCode: 655 }, settings),
    []
  );
});

test('webhookNotifier: delivers signed payload with inline base64 snapshot, deduplicates alarmKey, and enforces cooldown', async () => {
  const db = new WorkflowDb(':memory:');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-wh-test-'));
  const imei = '867934089103115';
  const snapFile = 'snap_1.jpg';
  const snapDir = path.join(tmpDir, imei);
  fs.mkdirSync(snapDir, { recursive: true });
  // Minimal fake JPEG (>256 bytes)
  const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(512, 0xab)]);
  fs.writeFileSync(path.join(snapDir, snapFile), fakeJpeg);

  const sentRequests = [];
  const notifier = new OutboundWebhookNotifier({
    workflowDb: db,
    mediaCacheDir: tmpDir,
    enabled: true,
    maxRetries: 1,
    retryBaseDelayMs: 10,
    sendDelayMs: 0,
    snapshotWaitMs: 500,
    allowPrivateUrls: true,
    httpPost: async (req) => {
      sentRequests.push(req);
      return { statusCode: 200, bodySnippet: '{"ok":true}' };
    },
  });

  db.upsertWebhookSettings('admin', {
    enabled: true,
    url: 'http://127.0.0.1:5678/webhook/msd',
    secret: 'super-secret-key',
    notifyCritical: true,
    notifyOverspeed: true,
    notifyFatigueEscalation: true,
    includeSnapshot: true,
    cooldownSec: 300,
    customHeaders: { 'X-N8N-Token': 'tok-123' },
  });

  const pubSettings = notifier.getPublicSettings('admin');
  assert.equal(pubSettings.hasSecret, true);
  assert.equal(pubSettings.secret, undefined); // Secret tidak pernah bocor ke public settings

  const bridge = new EventEmitter();
  bridge.recentAlarms = [];
  bridge.devices = [];
  notifier.attachBridge('admin', bridge);

  const alarm1 = {
    alarmKey: `${imei}|657|2026-12-15T09:00:00.000Z`,
    eventCode: 657,
    eventName: 'Fatigue Driving',
    category: 'DMS',
    severity: 'critical',
    status: 'open',
    occurredAt: '2026-12-15T09:00:00.000Z',
    speedKmh: 45,
    latitude: -2.12,
    longitude: 115.56,
    trackerName: 'DT-042',
    imei,
    primaryOwner: 'Pit Utara',
    ownerAccounts: ['Pit Utara'],
    media: { snapshotFile: snapFile },
  };

  bridge.emit('alarm', alarm1);
  // Emit duplikat alarmKey yang sama -> harus diabaikan
  bridge.emit('alarm', alarm1);
  // Emit alarm baru unit & eventCode sama dalam masa cooldown -> harus skipped_cooldown
  bridge.emit('alarm', {
    ...alarm1,
    alarmKey: `${imei}|657|2026-12-15T09:01:00.000Z`,
    occurredAt: '2026-12-15T09:01:00.000Z',
  });
  // Emit Overspeed (#19) pada unit sama -> eventCode berbeda, harus terkirim!
  bridge.emit('alarm', {
    ...alarm1,
    alarmKey: `${imei}|19|2026-12-15T09:02:00.000Z`,
    eventCode: 19,
    eventName: 'Overspeed',
    category: 'OVERSPEED',
    severity: 'high',
    speedKmh: 62,
    media: null,
  });

  await wait(80);

  assert.equal(sentRequests.length, 2);

  // Verifikasi request pertama (Critical + Snapshot + HMAC Signature + Custom Header)
  const req1 = sentRequests[0];
  assert.equal(req1.headers['X-MineSafeDrive-Event'], 'alarm.triggered');
  assert.equal(req1.headers['X-N8N-Token'], 'tok-123');
  const expectedSig = signWebhookPayload(
    req1.body,
    'super-secret-key',
    req1.headers['X-MineSafeDrive-Timestamp']
  );
  assert.equal(req1.headers['X-MineSafeDrive-Signature'], expectedSig);

  const payload1 = JSON.parse(req1.body);
  assert.equal(payload1.source, 'MineSafeDrive');
  assert.equal(payload1.alarm.trackerName, 'DT-042');
  assert.equal(payload1.media.hasSnapshot, true);
  assert.equal(payload1.media.mimeType, 'image/jpeg');
  assert.equal(payload1.media.snapshotBase64, fakeJpeg.toString('base64'));
  assert.ok(payload1.message.text.includes('DT-042'));

  // Verifikasi request kedua (Overspeed tanpa foto)
  const payload2 = JSON.parse(sentRequests[1].body);
  assert.deepEqual(payload2.triggerReasons, ['overspeed']);
  assert.equal(payload2.media.hasSnapshot, false);

  // Verifikasi audit log SQLite mencatat 2 sent + 1 skipped_cooldown
  const logs = db.listWebhookLogs('admin', 20);
  assert.equal(logs.length, 3);
  assert.equal(logs.filter((l) => l.status === 'sent').length, 2);
  assert.equal(logs.filter((l) => l.status === 'skipped_cooldown').length, 1);

  notifier.stop();
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('webhookNotifier: sendTestWebhook retries transient 502 and succeeds on 2nd attempt', async () => {
  const db = new WorkflowDb(':memory:');
  let calls = 0;
  const notifier = new OutboundWebhookNotifier({
    workflowDb: db,
    mediaCacheDir: os.tmpdir(),
    enabled: true,
    maxRetries: 1,
    retryBaseDelayMs: 10,
    sendDelayMs: 0,
    allowPrivateUrls: true,
    httpPost: async () => {
      calls += 1;
      if (calls === 1) return { statusCode: 502, bodySnippet: 'Bad Gateway' };
      return { statusCode: 200, bodySnippet: 'ok' };
    },
  });

  const res = await notifier.sendTestWebhook('admin', {
    url: 'https://n8n.example.com/webhook/test',
  });
  assert.equal(res.ok, true);
  assert.equal(res.httpStatus, 200);
  assert.equal(res.attempts, 2);
  assert.equal(calls, 2);

  const logs = db.listWebhookLogs('admin', 10);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].eventType, 'webhook.test');
  assert.equal(logs[0].status, 'sent');

  notifier.stop();
  db.close();
});
