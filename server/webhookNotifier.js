'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { computeFatigueEscalations } = require('./reportsEngine');

const CLOUD_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata',
  'fd00:ec2::254',
]);

const PRIVATE_IPV4_RE =
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function createDeliveryId() {
  return `whd_${crypto.randomBytes(6).toString('hex')}`;
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (PRIVATE_IPV4_RE.test(host)) return true;
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  return false;
}

function validateWebhookUrl(rawUrl, { allowPrivateUrls = true } = {}) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'URL Webhook wajib diisi.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Format URL Webhook tidak valid (gunakan http:// atau https://).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'URL Webhook hanya mendukung protokol http:// atau https://.' };
  }

  const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleanHost) {
    return { valid: false, error: 'Hostname URL Webhook tidak valid.' };
  }

  // Selalu blokir endpoint cloud metadata (SSRF protection)
  if (CLOUD_METADATA_HOSTS.has(cleanHost)) {
    return { valid: false, error: 'Host tujuan tidak diizinkan demi keamanan server.' };
  }

  if (!allowPrivateUrls && isPrivateHost(cleanHost)) {
    return {
      valid: false,
      error: 'URL jaringan lokal/private diblokir oleh kebijakan server (WEBHOOK_ALLOW_PRIVATE_URLS=false).',
    };
  }

  // URL tersanitasi untuk log/UI (tanpa query string agar token query tidak bocor ke log)
  const sanitizedUrl = `${parsed.origin}${parsed.pathname}`;
  return {
    valid: true,
    url: parsed.toString(),
    sanitizedUrl,
  };
}

function signWebhookPayload(rawBody, secret, timestampSec) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return null;
  const mac = crypto
    .createHmac('sha256', cleanSecret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${mac}`;
}

function formatLocalTimestamp(isoOrDate, timezoneOffsetHours = 8) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate || '-');
  const shifted = new Date(d.getTime() + timezoneOffsetHours * 3600 * 1000);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mon = MONTH_SHORT_ID[shifted.getUTCMonth()] || '';
  const yyyy = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  const tzLabel =
    timezoneOffsetHours === 7
      ? 'WIB'
      : timezoneOffsetHours === 8
        ? 'WITA'
        : timezoneOffsetHours === 9
          ? 'WIT'
          : `UTC${timezoneOffsetHours >= 0 ? '+' : ''}${timezoneOffsetHours}`;
  return `${dd} ${mon} ${yyyy} ${hh}:${mm}:${ss} ${tzLabel}`;
}

function evaluateTriggerReasons(alarm, settings, escalationInfo = null) {
  if (!alarm || !settings) return [];
  const reasons = [];
  const severity = String(alarm.severity || '').toLowerCase();
  const category = String(alarm.category || '').toUpperCase();
  const eventCode = Number(alarm.eventCode);

  if (settings.notifyCritical && severity === 'critical') {
    reasons.push('critical');
  }
  if (settings.notifyOverspeed && (category === 'OVERSPEED' || eventCode === 19)) {
    reasons.push('overspeed');
  }
  if (settings.notifyFatigueEscalation && escalationInfo && escalationInfo.active) {
    reasons.push('fatigue_escalation');
  }
  return reasons;
}

function buildAlarmMessage({ alarm, triggerReasons, escalationInfo, occurredAtLocal, googleMapsUrl }) {
  const isEscalation = Boolean(escalationInfo && escalationInfo.active);
  const sevTag = String(alarm.severity || 'info').toUpperCase();
  const catTag = String(alarm.category || 'SAFETY').toUpperCase();
  const badge = isEscalation
    ? '[FATIGUE ESCALATION]'
    : catTag === 'OVERSPEED'
      ? '[OVERSPEED]'
      : `[${sevTag}]`;

  const title = `${badge} MineSafeDrive Alert — ${alarm.trackerName || alarm.imei}`;
  const lines = [
    `*${title}*`,
    `• *Event:* ${alarm.eventName || '-'} (${catTag} #${alarm.eventCode ?? '-'})`,
    `• *Unit:* ${alarm.trackerName || '-'}${alarm.primaryOwner ? ` (${alarm.primaryOwner})` : ''}`,
    `• *IMEI:* ${alarm.imei || '-'}`,
    ...(alarm.driverName ? [`• *Driver:* ${alarm.driverName}`] : []),
    `• *Kecepatan:* ${alarm.speedKmh ?? 0} km/h`,
    `• *Waktu:* ${occurredAtLocal}`,
  ];

  if (isEscalation) {
    lines.push(
      `• *Status Risiko:* FATIGUE BERULANG (${escalationInfo.count}x dalam ${escalationInfo.windowMinutes} menit)`
    );
  }
  if (triggerReasons.length > 0) {
    lines.push(`• *Trigger:* ${triggerReasons.join(', ')}`);
  }
  if (googleMapsUrl) {
    lines.push(`• *Lokasi:* ${googleMapsUrl}`);
  }

  return {
    title,
    text: lines.join('\n'),
  };
}

function buildWebhookPayload({
  eventType = 'alarm.triggered',
  deliveryId,
  account,
  alarm,
  triggerReasons = [],
  escalationInfo = null,
  snapshot = null,
  timezoneOffsetHours = 8,
}) {
  const hasGps =
    alarm.latitude !== null &&
    alarm.latitude !== undefined &&
    alarm.longitude !== null &&
    alarm.longitude !== undefined &&
    Number.isFinite(Number(alarm.latitude)) &&
    Number.isFinite(Number(alarm.longitude));
  const googleMapsUrl = hasGps
    ? `https://www.google.com/maps?q=${alarm.latitude},${alarm.longitude}`
    : null;
  const occurredAtLocal = formatLocalTimestamp(alarm.occurredAt, timezoneOffsetHours);
  const message = buildAlarmMessage({
    alarm,
    triggerReasons,
    escalationInfo,
    occurredAtLocal,
    googleMapsUrl,
  });

  return {
    event: eventType,
    deliveryId,
    sentAt: new Date().toISOString(),
    source: 'MineSafeDrive',
    account: String(account || ''),
    triggerReasons,
    alarm: {
      alarmKey: alarm.alarmKey || '',
      eventCode: alarm.eventCode ?? null,
      eventName: alarm.eventName || '',
      category: alarm.category || '',
      severity: alarm.severity || '',
      status: alarm.status || 'open',
      occurredAt: alarm.occurredAt || null,
      occurredAtLocal,
      speedKmh: Number(alarm.speedKmh) || 0,
      latitude: hasGps ? Number(alarm.latitude) : null,
      longitude: hasGps ? Number(alarm.longitude) : null,
      googleMapsUrl,
      trackerName: alarm.trackerName || '',
      driverName: alarm.driverName || null,
      imei: alarm.imei || '',
      primaryOwner: alarm.primaryOwner || '',
      ownerAccounts: Array.isArray(alarm.ownerAccounts) ? alarm.ownerAccounts : [],
      fatigueEscalation: escalationInfo
        ? {
            active: Boolean(escalationInfo.active),
            count: Number(escalationInfo.count) || 0,
            windowMinutes: Number(escalationInfo.windowMinutes) || 30,
          }
        : { active: false, count: 0, windowMinutes: 30 },
    },
    media: snapshot
      ? {
          hasSnapshot: true,
          fileName: snapshot.fileName,
          mimeType: snapshot.mimeType,
          sizeBytes: snapshot.sizeBytes,
          snapshotBase64: snapshot.base64,
          snapshotDataUri: `data:${snapshot.mimeType};base64,${snapshot.base64}`,
        }
      : {
          hasSnapshot: false,
          fileName: alarm.media?.snapshotFile || null,
          mimeType: null,
          sizeBytes: 0,
          snapshotBase64: null,
          snapshotDataUri: null,
        },
    message,
  };
}

function defaultHttpPost({ url, body, headers, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;
    const rawBuf = Buffer.from(body, 'utf8');

    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': rawBuf.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total <= 4096) chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            bodySnippet: Buffer.concat(chunks).toString('utf8').slice(0, 400),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`WEBHOOK_TIMEOUT (${timeoutMs}ms)`));
    });
    req.on('error', (err) => reject(err));
    req.write(rawBuf);
    req.end();
  });
}

function sleep(ms, timerSet = null) {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      if (timerSet) timerSet.delete(t);
      resolve();
    }, ms);
    if (timerSet) timerSet.add(t);
  });
}

function getMimeForFile(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

class OutboundWebhookNotifier {
  constructor({
    workflowDb,
    mediaCacheDir,
    enabled = true,
    timeoutMs = 10000,
    maxRetries = 2,
    retryBaseDelayMs = 1200,
    maxQueue = 100,
    sendDelayMs = 500,
    snapshotWaitMs = 8000,
    maxSnapshotBytes = 2 * 1024 * 1024,
    allowPrivateUrls = true,
    timezoneOffsetHours = 8,
    fatigueWindowMin = 30,
    fatigueThreshold = 2,
    httpPost = defaultHttpPost,
    logger = null,
  }) {
    this.workflowDb = workflowDb;
    this.mediaCacheDir = mediaCacheDir;
    this.enabled = Boolean(enabled);
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = Math.max(0, Number(retryBaseDelayMs) || 0);
    this.maxQueue = maxQueue;
    this.sendDelayMs = sendDelayMs;
    this.snapshotWaitMs = snapshotWaitMs;
    this.maxSnapshotBytes = maxSnapshotBytes;
    this.allowPrivateUrls = allowPrivateUrls;
    this.timezoneOffsetHours = timezoneOffsetHours;
    this.fatigueWindowMin = fatigueWindowMin;
    this.fatigueThreshold = fatigueThreshold;
    this.httpPost = httpPost;
    this.logger = logger;

    this.queue = [];
    this.processing = false;
    this.stopped = false;
    this.activeTimers = new Set();
    this.inFlightAlarmKeys = new Set(); // `${userKey}|${alarmKey}`
    this.cooldownMap = new Map(); // `${userKey}|${imei}|${eventCode}` -> lastSentMs
    this.attachedBridges = new WeakMap(); // bridge -> { userId, handler }
    this.stats = {
      enqueued: 0,
      sent: 0,
      failed: 0,
      skippedCooldown: 0,
      droppedQueueFull: 0,
    };
  }

  _log(level, msg, meta = {}) {
    if (this.logger && typeof this.logger[level] === 'function') {
      this.logger[level](msg, meta);
    }
  }

  getStats() {
    return {
      enabled: this.enabled,
      queueSize: this.queue.length,
      processing: this.processing,
      maxQueue: this.maxQueue,
      allowPrivateUrls: this.allowPrivateUrls,
      ...this.stats,
    };
  }

  getPublicSettings(userId) {
    const raw = this.workflowDb.getWebhookSettings(userId);
    const headerKeys = Object.keys(raw.customHeaders || {});
    return {
      enabled: raw.enabled,
      url: raw.url,
      hasSecret: Boolean(raw.secret),
      notifyCritical: raw.notifyCritical,
      notifyOverspeed: raw.notifyOverspeed,
      notifyFatigueEscalation: raw.notifyFatigueEscalation,
      includeSnapshot: raw.includeSnapshot,
      cooldownSec: raw.cooldownSec,
      customHeaders: raw.customHeaders || {},
      customHeaderCount: headerKeys.length,
      updatedAt: raw.updatedAt,
      serverEnabled: this.enabled,
      allowPrivateUrls: this.allowPrivateUrls,
    };
  }

  attachBridge(userId, bridge) {
    if (!bridge || typeof bridge.on !== 'function') return () => {};
    if (this.attachedBridges.has(bridge)) {
      return () => this.detachBridge(bridge);
    }
    const handler = (alarm) => {
      try {
        this.enqueueAlarm(userId, alarm, bridge);
      } catch (err) {
        this._log('error', 'Webhook alarm enqueue error', { userId, err });
      }
    };
    bridge.on('alarm', handler);
    this.attachedBridges.set(bridge, { userId, handler });
    return () => this.detachBridge(bridge);
  }

  detachBridge(bridge) {
    const entry = this.attachedBridges.get(bridge);
    if (!entry) return;
    try {
      if (typeof bridge.off === 'function') {
        bridge.off('alarm', entry.handler);
      } else if (typeof bridge.removeListener === 'function') {
        bridge.removeListener('alarm', entry.handler);
      }
    } catch (_) {}
    this.attachedBridges.delete(bridge);
  }

  _getEscalationInfo(alarm, bridge) {
    if (!alarm || !bridge) return null;
    const code = Number(alarm.eventCode);
    if (code !== 657 && code !== 673) return null;
    try {
      const escalations = computeFatigueEscalations(bridge.recentAlarms || [], bridge.devices || [], {
        windowMin: this.fatigueWindowMin,
        threshold: this.fatigueThreshold,
      });
      const match = escalations.find((e) => e.imei === alarm.imei);
      if (!match) return null;
      return {
        active: true,
        count: match.count,
        windowMinutes: this.fatigueWindowMin,
      };
    } catch (_) {
      return null;
    }
  }

  enqueueAlarm(userId, alarm, bridge = null) {
    if (!this.enabled || this.stopped || !alarm) return { queued: false, reason: 'disabled' };
    const cleanUser = String(userId || '').trim();
    const userKey = cleanUser.toLowerCase();
    if (!userKey) return { queued: false, reason: 'no_user' };

    const settings = this.workflowDb.getWebhookSettings(userKey);
    if (!settings.enabled || !settings.url) {
      return { queued: false, reason: 'not_configured' };
    }

    const urlCheck = validateWebhookUrl(settings.url, {
      allowPrivateUrls: this.allowPrivateUrls,
    });
    if (!urlCheck.valid) {
      return { queued: false, reason: 'invalid_url' };
    }

    const escalationInfo = this._getEscalationInfo(alarm, bridge);
    const triggerReasons = evaluateTriggerReasons(alarm, settings, escalationInfo);
    if (triggerReasons.length === 0) {
      return { queued: false, reason: 'filtered_out' };
    }

    // Deduplikasi: 1 alarmKey hanya dikirim 1x per akun
    const dedupKey = `${userKey}|${alarm.alarmKey}`;
    if (
      this.inFlightAlarmKeys.has(dedupKey) ||
      this.workflowDb.hasWebhookDeliveryForAlarm(userKey, alarm.alarmKey)
    ) {
      return { queued: false, reason: 'duplicate' };
    }

    // Cooldown per (user + imei + eventCode) untuk mencegah flood/ban WhatsApp
    const cooldownMs = Math.max(0, Number(settings.cooldownSec) || 0) * 1000;
    const cooldownKey = `${userKey}|${alarm.imei}|${alarm.eventCode}`;
    const lastSentAt = this.cooldownMap.get(cooldownKey) || 0;
    const now = Date.now();
    if (cooldownMs > 0 && lastSentAt > 0 && now - lastSentAt < cooldownMs) {
      this.stats.skippedCooldown += 1;
      const remainSec = Math.ceil((cooldownMs - (now - lastSentAt)) / 1000);
      this.workflowDb.recordWebhookLog({
        id: createDeliveryId(),
        userId: userKey,
        alarmKey: alarm.alarmKey,
        eventType: 'alarm.triggered',
        imei: alarm.imei,
        trackerName: alarm.trackerName,
        severity: alarm.severity,
        category: alarm.category,
        eventName: alarm.eventName,
        targetUrl: urlCheck.sanitizedUrl,
        status: 'skipped_cooldown',
        httpStatus: null,
        durationMs: 0,
        attempts: 0,
        errorMessage: `Ditahan cooldown (${remainSec} detik tersisa untuk unit & event sama).`,
      });
      return { queued: false, reason: 'cooldown' };
    }

    if (this.queue.length >= this.maxQueue) {
      this.stats.droppedQueueFull += 1;
      this._log('warn', 'Webhook queue full, dropping alarm notification', {
        userId: cleanUser,
        alarmKey: alarm.alarmKey,
        queueSize: this.queue.length,
      });
      return { queued: false, reason: 'queue_full' };
    }

    this.inFlightAlarmKeys.add(dedupKey);
    this.cooldownMap.set(cooldownKey, now);
    this.stats.enqueued += 1;

    this.queue.push({
      userId: cleanUser,
      userKey,
      dedupKey,
      alarm,
      bridge,
      settings,
      urlCheck,
      triggerReasons,
      escalationInfo,
    });

    this._scheduleDrain();
    return { queued: true, reason: 'enqueued', triggerReasons };
  }

  _scheduleDrain() {
    if (this.processing || this.stopped) return;
    this.processing = true;
    Promise.resolve()
      .then(() => this._drainQueue())
      .catch((err) => {
        this._log('error', 'Webhook queue drain unexpected error', { err });
      })
      .finally(() => {
        this.processing = false;
        if (this.queue.length > 0 && !this.stopped) {
          this._scheduleDrain();
        }
      });
  }

  async _drainQueue() {
    while (this.queue.length > 0 && !this.stopped) {
      const job = this.queue.shift();
      try {
        await this._processAlarmJob(job);
      } finally {
        this.inFlightAlarmKeys.delete(job.dedupKey);
      }
      if (this.queue.length > 0 && this.sendDelayMs > 0 && !this.stopped) {
        await sleep(this.sendDelayMs, this.activeTimers);
      }
    }
  }

  _readCachedSnapshot(alarm) {
    if (!alarm?.media?.snapshotFile || !this.mediaCacheDir) return null;
    const cleanImei = String(alarm.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const cleanFile = path.basename(alarm.media.snapshotFile);
    if (!cleanImei || !cleanFile) return null;
    const filePath = path.join(this.mediaCacheDir, cleanImei, cleanFile);
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size < 256 || stat.size > this.maxSnapshotBytes) {
        return null;
      }
      const buf = fs.readFileSync(filePath);
      return {
        fileName: cleanFile,
        mimeType: getMimeForFile(cleanFile),
        sizeBytes: buf.length,
        base64: buf.toString('base64'),
      };
    } catch {
      return null;
    }
  }

  async _waitForSnapshot(alarm, bridge) {
    const immediate = this._readCachedSnapshot(alarm);
    if (immediate) return immediate;
    if (!alarm?.media?.snapshotFile || this.snapshotWaitMs <= 0 || !bridge) return null;

    return new Promise((resolve) => {
      let done = false;
      const finish = (snap) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (typeof bridge.off === 'function') {
          bridge.off('alarm_updated', onUpdated);
        } else if (typeof bridge.removeListener === 'function') {
          bridge.removeListener('alarm_updated', onUpdated);
        }
        resolve(snap);
      };

      const onUpdated = (updated) => {
        if (updated && updated.alarmKey === alarm.alarmKey) {
          const snap = this._readCachedSnapshot(updated);
          if (snap) finish(snap);
        }
      };

      const timer = setTimeout(() => {
        finish(this._readCachedSnapshot(alarm));
      }, this.snapshotWaitMs);
      if (timer.unref) timer.unref();

      if (typeof bridge.on === 'function') {
        bridge.on('alarm_updated', onUpdated);
      }
    });
  }

  async _deliverPayload({ eventType, payload, settings, urlCheck }) {
    const rawBody = JSON.stringify(payload);
    const timestampSec = Math.floor(Date.now() / 1000);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': 'MineSafeDrive-Webhook/1.0',
      'X-MineSafeDrive-Event': eventType,
      'X-MineSafeDrive-Delivery': payload.deliveryId,
      'X-MineSafeDrive-Timestamp': String(timestampSec),
    };

    if (settings.customHeaders && typeof settings.customHeaders === 'object') {
      for (const [k, v] of Object.entries(settings.customHeaders)) {
        const lower = k.toLowerCase();
        if (
          lower === 'content-type' ||
          lower === 'content-length' ||
          lower === 'host' ||
          lower.startsWith('x-minesafedrive-')
        ) {
          continue;
        }
        headers[k] = v;
      }
    }

    const signature = signWebhookPayload(rawBody, settings.secret, timestampSec);
    if (signature) {
      headers['X-MineSafeDrive-Signature'] = signature;
    }

    const maxAttempts = Math.max(1, 1 + (Number(this.maxRetries) || 0));
    const startedAt = Date.now();
    let lastHttpStatus = null;
    let lastError = '';
    let attempts = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      try {
        const res = await this.httpPost({
          url: urlCheck.url,
          body: rawBody,
          headers,
          timeoutMs: this.timeoutMs,
        });
        lastHttpStatus = res.statusCode;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          return {
            ok: true,
            httpStatus: res.statusCode,
            durationMs: Date.now() - startedAt,
            attempts,
            errorMessage: '',
            responseSnippet: res.bodySnippet || '',
          };
        }
        lastError = `HTTP ${res.statusCode}${res.bodySnippet ? `: ${res.bodySnippet.slice(0, 180)}` : ''}`;
        // Jangan retry untuk error 4xx kecuali 408 / 429
        if (res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 408 && res.statusCode !== 429) {
          break;
        }
      } catch (err) {
        lastError = err?.message || 'Gagal terhubung ke URL webhook.';
      }

      if (attempt < maxAttempts && !this.stopped) {
        const delayMs = Math.min(4000, attempt * this.retryBaseDelayMs);
        if (delayMs > 0) {
          await sleep(delayMs, this.activeTimers);
        }
      }
    }

    return {
      ok: false,
      httpStatus: lastHttpStatus,
      durationMs: Date.now() - startedAt,
      attempts,
      errorMessage: lastError || 'Pengiriman webhook gagal.',
      responseSnippet: '',
    };
  }

  async _processAlarmJob(job) {
    const { userId, userKey, alarm, bridge, settings, urlCheck, triggerReasons, escalationInfo } = job;
    const deliveryId = createDeliveryId();

    let snapshot = null;
    if (settings.includeSnapshot && alarm.media?.snapshotFile) {
      snapshot = await this._waitForSnapshot(alarm, bridge);
    }

    const payload = buildWebhookPayload({
      eventType: 'alarm.triggered',
      deliveryId,
      account: userId,
      alarm,
      triggerReasons,
      escalationInfo,
      snapshot,
      timezoneOffsetHours: this.timezoneOffsetHours,
    });

    const outcome = await this._deliverPayload({
      eventType: 'alarm.triggered',
      payload,
      settings,
      urlCheck,
    });

    if (outcome.ok) {
      this.stats.sent += 1;
      this._log('info', 'Outbound webhook delivered', {
        deliveryId,
        userId,
        alarmKey: alarm.alarmKey,
        httpStatus: outcome.httpStatus,
        durationMs: outcome.durationMs,
        hasSnapshot: Boolean(snapshot),
      });
    } else {
      this.stats.failed += 1;
      this._log('warn', 'Outbound webhook delivery failed', {
        deliveryId,
        userId,
        alarmKey: alarm.alarmKey,
        httpStatus: outcome.httpStatus,
        attempts: outcome.attempts,
        error: outcome.errorMessage,
      });
    }

    this.workflowDb.recordWebhookLog({
      id: deliveryId,
      userId: userKey,
      alarmKey: alarm.alarmKey,
      eventType: 'alarm.triggered',
      imei: alarm.imei,
      trackerName: alarm.trackerName,
      severity: alarm.severity,
      category: alarm.category,
      eventName: alarm.eventName,
      targetUrl: urlCheck.sanitizedUrl,
      status: outcome.ok ? 'sent' : 'failed',
      httpStatus: outcome.httpStatus,
      durationMs: outcome.durationMs,
      attempts: outcome.attempts,
      errorMessage: outcome.errorMessage,
    });

    return outcome;
  }

  async sendTestWebhook(userId, override = {}) {
    if (!this.enabled) {
      const err = new Error('Fitur Outbound Webhook dinonaktifkan di konfigurasi server (WEBHOOK_ENABLED=false).');
      err.statusCode = 503;
      throw err;
    }

    const cleanUser = String(userId || '').trim();
    const userKey = cleanUser.toLowerCase();
    const saved = this.workflowDb.getWebhookSettings(userKey);
    const effective = {
      ...saved,
      url: override.url !== undefined ? String(override.url || '').trim() : saved.url,
      secret:
        override.clearSecret === true
          ? ''
          : typeof override.secret === 'string' && override.secret.trim() !== ''
            ? override.secret.trim()
            : saved.secret,
      customHeaders:
        override.customHeaders && typeof override.customHeaders === 'object'
          ? override.customHeaders
          : saved.customHeaders,
    };

    const urlCheck = validateWebhookUrl(effective.url, {
      allowPrivateUrls: this.allowPrivateUrls,
    });
    if (!urlCheck.valid) {
      const err = new Error(urlCheck.error);
      err.statusCode = 400;
      throw err;
    }

    const deliveryId = createDeliveryId();
    const sampleAlarm = {
      alarmKey: `test|657|${Date.now()}`,
      eventCode: 657,
      eventName: 'Fatigue Driving (Test Webhook)',
      category: 'DMS',
      severity: 'critical',
      status: 'open',
      occurredAt: new Date().toISOString(),
      speedKmh: 48,
      latitude: -2.2083,
      longitude: 115.4628,
      trackerName: 'UNIT-TEST-01',
      imei: '000000000000000',
      primaryOwner: cleanUser,
      ownerAccounts: [cleanUser],
    };

    const payload = buildWebhookPayload({
      eventType: 'webhook.test',
      deliveryId,
      account: cleanUser,
      alarm: sampleAlarm,
      triggerReasons: ['critical'],
      escalationInfo: null,
      snapshot: null,
      timezoneOffsetHours: this.timezoneOffsetHours,
    });

    const outcome = await this._deliverPayload({
      eventType: 'webhook.test',
      payload,
      settings: effective,
      urlCheck,
    });

    this.workflowDb.recordWebhookLog({
      id: deliveryId,
      userId: userKey,
      alarmKey: '',
      eventType: 'webhook.test',
      imei: sampleAlarm.imei,
      trackerName: sampleAlarm.trackerName,
      severity: sampleAlarm.severity,
      category: sampleAlarm.category,
      eventName: sampleAlarm.eventName,
      targetUrl: urlCheck.sanitizedUrl,
      status: outcome.ok ? 'sent' : 'failed',
      httpStatus: outcome.httpStatus,
      durationMs: outcome.durationMs,
      attempts: outcome.attempts,
      errorMessage: outcome.errorMessage,
    });

    return {
      deliveryId,
      targetUrl: urlCheck.sanitizedUrl,
      ...outcome,
    };
  }

  stop() {
    this.stopped = true;
    this.queue.length = 0;
    for (const t of this.activeTimers) {
      clearTimeout(t);
    }
    this.activeTimers.clear();
  }
}

module.exports = {
  OutboundWebhookNotifier,
  validateWebhookUrl,
  signWebhookPayload,
  evaluateTriggerReasons,
  buildWebhookPayload,
  formatLocalTimestamp,
};
