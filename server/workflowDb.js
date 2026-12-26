'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { config } = require('./config');

class WorkflowDb {
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS alarm_workflow (
        alarm_key TEXT PRIMARY KEY,
        imei TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        acknowledged_by TEXT,
        acknowledged_at TEXT,
        notes TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_wf_imei ON alarm_workflow (imei);
      CREATE INDEX IF NOT EXISTS idx_wf_status ON alarm_workflow (status);

      CREATE TABLE IF NOT EXISTS custom_maps (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        crs TEXT DEFAULT '',
        bounds_json TEXT NOT NULL,
        center_json TEXT NOT NULL,
        min_zoom INTEGER NOT NULL DEFAULT 4,
        max_zoom INTEGER NOT NULL DEFAULT 20,
        overview_count INTEGER NOT NULL DEFAULT 0,
        is_tiled INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        opacity REAL NOT NULL DEFAULT 0.9,
        z_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_custom_maps_user ON custom_maps (user_id, z_order);

      CREATE TABLE IF NOT EXISTS trip_daily_cache (
        user_id TEXT NOT NULL,
        day_ymd TEXT NOT NULL,
        imei TEXT NOT NULL,
        tracker_name TEXT NOT NULL DEFAULT '',
        trip_count INTEGER NOT NULL DEFAULT 0,
        total_mileage_km REAL NOT NULL DEFAULT 0,
        driving_duration_sec INTEGER NOT NULL DEFAULT 0,
        avg_speed_kmh REAL NOT NULL DEFAULT 0,
        max_speed_kmh REAL NOT NULL DEFAULT 0,
        cached_at TEXT NOT NULL,
        PRIMARY KEY (user_id, day_ymd, imei)
      );

      CREATE INDEX IF NOT EXISTS idx_trip_daily_user_day ON trip_daily_cache (user_id, day_ymd);

      CREATE TABLE IF NOT EXISTS webhook_settings (
        user_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        url TEXT NOT NULL DEFAULT '',
        secret TEXT NOT NULL DEFAULT '',
        notify_critical INTEGER NOT NULL DEFAULT 1,
        notify_overspeed INTEGER NOT NULL DEFAULT 1,
        notify_fatigue_escalation INTEGER NOT NULL DEFAULT 1,
        include_snapshot INTEGER NOT NULL DEFAULT 1,
        cooldown_sec INTEGER NOT NULL DEFAULT 300,
        custom_headers_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        alarm_key TEXT DEFAULT '',
        event_type TEXT NOT NULL,
        imei TEXT DEFAULT '',
        tracker_name TEXT DEFAULT '',
        severity TEXT DEFAULT '',
        category TEXT DEFAULT '',
        event_name TEXT DEFAULT '',
        target_url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        http_status INTEGER DEFAULT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 1,
        error_message TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_webhook_logs_user_created ON webhook_logs (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_webhook_logs_user_alarm ON webhook_logs (user_id, alarm_key);

      CREATE TABLE IF NOT EXISTS account_shift_settings (
        user_id TEXT PRIMARY KEY,
        timezone_offset_hours INTEGER NOT NULL,
        shift_day_start_hour INTEGER NOT NULL,
        shift_night_start_hour INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    // Migrasi aman kolom validasi MS06 (True/False Alarm) untuk DB yang sudah ada
    const cols = this.db.prepare(`PRAGMA table_info(alarm_workflow)`).all().map((c) => c.name);
    if (!cols.includes('validation')) {
      this.db.exec(`ALTER TABLE alarm_workflow ADD COLUMN validation TEXT DEFAULT NULL`);
    }
    if (!cols.includes('ms06_synced_at')) {
      this.db.exec(`ALTER TABLE alarm_workflow ADD COLUMN ms06_synced_at TEXT DEFAULT NULL`);
    }

    this.stmtGet = this.db.prepare(`SELECT * FROM alarm_workflow WHERE alarm_key = ?`);
    this.stmtUpsert = this.db.prepare(`
      INSERT INTO alarm_workflow (alarm_key, imei, status, acknowledged_by, acknowledged_at, notes, validation, ms06_synced_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(alarm_key) DO UPDATE SET
        status = excluded.status,
        acknowledged_by = excluded.acknowledged_by,
        acknowledged_at = excluded.acknowledged_at,
        notes = excluded.notes,
        validation = excluded.validation,
        ms06_synced_at = excluded.ms06_synced_at,
        updated_at = excluded.updated_at
    `);
    this.stmtUpsertTripDaily = this.db.prepare(`
      INSERT INTO trip_daily_cache (
        user_id, day_ymd, imei, tracker_name, trip_count,
        total_mileage_km, driving_duration_sec, avg_speed_kmh, max_speed_kmh, cached_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, day_ymd, imei) DO UPDATE SET
        tracker_name = excluded.tracker_name,
        trip_count = excluded.trip_count,
        total_mileage_km = excluded.total_mileage_km,
        driving_duration_sec = excluded.driving_duration_sec,
        avg_speed_kmh = excluded.avg_speed_kmh,
        max_speed_kmh = excluded.max_speed_kmh,
        cached_at = excluded.cached_at
    `);
  }

  getMapForKeys(keys) {
    const map = new Map();
    if (!keys || keys.length === 0) return map;
    const batchSize = 400;
    for (let i = 0; i < keys.length; i += batchSize) {
      const slice = keys.slice(i, i + batchSize);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT * FROM alarm_workflow WHERE alarm_key IN (${placeholders})`)
        .all(...slice);
      for (const r of rows) {
        map.set(r.alarm_key, {
          status: r.status,
          acknowledgedBy: r.acknowledged_by || null,
          acknowledgedAt: r.acknowledged_at || null,
          notes: r.notes || '',
          validation: r.validation || null,
          ms06SyncedAt: r.ms06_synced_at || null,
        });
      }
    }
    return map;
  }

  mergeAlarms(alarms) {
    const wfMap = this.getMapForKeys(alarms.map((a) => a.alarmKey));
    return alarms.map((a) => {
      const wf = wfMap.get(a.alarmKey);
      return {
        ...a,
        status: wf?.status || 'open',
        acknowledgedBy: wf?.acknowledgedBy || null,
        acknowledgedAt: wf?.acknowledgedAt || null,
        notes: wf?.notes || '',
        validation: wf?.validation || null,
        ms06SyncedAt: wf?.ms06SyncedAt || null,
      };
    });
  }

  _assertAlarmOwnership(alarmKey, imei, existing, allowedImeis) {
    const keyStr = String(alarmKey || '');
    const keyPrefixImei = keyStr.includes(':') ? keyStr.split(':')[0] : '';
    const resolvedImei = String(imei || existing?.imei || keyPrefixImei || '').trim();
    if (existing && existing.imei && resolvedImei && existing.imei !== resolvedImei) {
      const err = new Error('FORBIDDEN: Alarm tidak cocok dengan IMEI unit.');
      err.statusCode = 403;
      throw err;
    }
    if (allowedImeis) {
      const hasImei =
        typeof allowedImeis.has === 'function'
          ? allowedImeis.has(resolvedImei)
          : Array.isArray(allowedImeis)
          ? allowedImeis.includes(resolvedImei)
          : false;
      if (!resolvedImei || !keyStr.startsWith(`${resolvedImei}:`) || !hasImei) {
        const err = new Error('FORBIDDEN: Alarm bukan milik akun Anda.');
        err.statusCode = 403;
        throw err;
      }
    }
    return resolvedImei;
  }

  updateWorkflow(alarmKey, { imei = '', status, acknowledgedBy, notes, allowedImeis = null }) {
    const existing = this.stmtGet.get(alarmKey);
    const resolvedImei = this._assertAlarmOwnership(alarmKey, imei, existing, allowedImeis);
    const valid = ['open', 'acknowledged', 'resolved'];
    const nextStatus = status && valid.includes(status) ? status : existing?.status || 'open';
    const nextNotes = notes !== undefined ? String(notes).slice(0, 500) : existing?.notes || '';
    const nextBy =
      nextStatus === 'open'
        ? null
        : String(acknowledgedBy || existing?.acknowledged_by || 'Dispatcher').trim().slice(0, 64);
    const nextAckAt =
      nextStatus === 'open' ? null : existing?.acknowledged_at || new Date().toISOString();
    const nextValidation = existing?.validation || null;
    const nextSyncedAt = existing?.ms06_synced_at || null;
    const now = new Date().toISOString();

    this.stmtUpsert.run(
      alarmKey,
      resolvedImei || existing?.imei || '',
      nextStatus,
      nextBy,
      nextAckAt,
      nextNotes,
      nextValidation,
      nextSyncedAt,
      now
    );

    return {
      alarmKey,
      status: nextStatus,
      acknowledgedBy: nextBy,
      acknowledgedAt: nextAckAt,
      notes: nextNotes,
      validation: nextValidation,
      ms06SyncedAt: nextSyncedAt,
    };
  }

  updateValidation(
    alarmKey,
    { imei = '', isTrueAlarm, remark = '', acknowledgedBy = 'Dispatcher', ms06SyncedAt = null, allowedImeis = null }
  ) {
    const existing = this.stmtGet.get(alarmKey);
    const resolvedImei = this._assertAlarmOwnership(alarmKey, imei, existing, allowedImeis);
    const nextValidation = isTrueAlarm ? 'true_alarm' : 'false_alarm';
    const nextStatus = 'resolved';
    const nextNotes = String(remark || '').trim().slice(0, 500);
    const nextBy = String(acknowledgedBy || existing?.acknowledged_by || 'Dispatcher').trim().slice(0, 64);
    const now = new Date().toISOString();
    const nextAckAt = existing?.acknowledged_at || now;
    const syncedAt = ms06SyncedAt || now;

    this.stmtUpsert.run(
      alarmKey,
      resolvedImei || existing?.imei || '',
      nextStatus,
      nextBy,
      nextAckAt,
      nextNotes,
      nextValidation,
      syncedAt,
      now
    );

    return {
      alarmKey,
      status: nextStatus,
      acknowledgedBy: nextBy,
      acknowledgedAt: nextAckAt,
      notes: nextNotes,
      validation: nextValidation,
      ms06SyncedAt: syncedAt,
    };
  }

  bulkAcknowledge(items, { acknowledgedBy = 'Dispatcher', notes = '' } = {}) {
    const now = new Date().toISOString();
    const by = String(acknowledgedBy || 'Dispatcher').trim().slice(0, 64);
    const note = String(notes || '').slice(0, 500);
    let updatedCount = 0;

    this.db.exec('BEGIN');
    try {
      for (const item of items) {
        const existing = this.stmtGet.get(item.alarmKey);
        if (existing && existing.status !== 'open') continue;
        this.stmtUpsert.run(
          item.alarmKey,
          item.imei || '',
          'acknowledged',
          by,
          now,
          note || existing?.notes || '',
          existing?.validation || null,
          existing?.ms06_synced_at || null,
          now
        );
        updatedCount += 1;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { updatedCount };
  }

  syncFromMs06Handlers(items) {
    if (!Array.isArray(items) || items.length === 0) return 0;
    const now = new Date().toISOString();
    let synced = 0;
    this.db.exec('BEGIN');
    try {
      for (const item of items) {
        if (!item?.alarmKey || typeof item.isTrueAlarm !== 'boolean') continue;
        const existing = this.stmtGet.get(item.alarmKey);
        const nextValidation = item.isTrueAlarm ? 'true_alarm' : 'false_alarm';
        const nextNotes = String(item.remark ?? existing?.notes ?? '').trim().slice(0, 500);
        const nextBy = String(item.handlerUser || existing?.acknowledged_by || 'MS06').trim().slice(0, 64);
        const nextAckAt = item.handlerTime || existing?.acknowledged_at || now;
        const nextSyncedAt = item.handlerTime || now;
        if (
          existing &&
          existing.validation === nextValidation &&
          (existing.notes || '') === nextNotes &&
          existing.status === 'resolved'
        ) {
          continue;
        }
        this.stmtUpsert.run(
          item.alarmKey,
          item.imei || existing?.imei || '',
          'resolved',
          nextBy,
          nextAckAt,
          nextNotes,
          nextValidation,
          nextSyncedAt,
          now
        );
        synced += 1;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return synced;
  }

  _formatCustomMapRow(row) {
    if (!row) return null;
    let bounds = null;
    let center = null;
    try {
      bounds = JSON.parse(row.bounds_json);
    } catch {
      bounds = null;
    }
    try {
      center = JSON.parse(row.center_json);
    } catch {
      center = null;
    }
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      originalFilename: row.original_filename,
      filePath: row.file_path,
      fileSize: Number(row.file_size || 0),
      width: Number(row.width || 0),
      height: Number(row.height || 0),
      crs: row.crs || '',
      bounds,
      center,
      minZoom: Number(row.min_zoom || 4),
      maxZoom: Number(row.max_zoom || 20),
      overviewCount: Number(row.overview_count || 0),
      isTiled: Boolean(row.is_tiled),
      enabled: Boolean(row.enabled),
      opacity: typeof row.opacity === 'number' ? row.opacity : 0.9,
      zOrder: Number(row.z_order || 0),
      tileUrl: `/api/custom-maps/${encodeURIComponent(row.id)}/tiles/{z}/{x}/{y}.png?v=2`,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listCustomMaps(userId) {
    const uid = String(userId || '').trim().toLowerCase();
    const rows = this.db
      .prepare(`SELECT * FROM custom_maps WHERE user_id = ? ORDER BY z_order ASC, created_at ASC`)
      .all(uid);
    return rows.map((r) => this._formatCustomMapRow(r));
  }

  getCustomMap(id, userId) {
    const uid = String(userId || '').trim().toLowerCase();
    const row = this.db
      .prepare(`SELECT * FROM custom_maps WHERE id = ? AND user_id = ?`)
      .get(String(id || ''), uid);
    return this._formatCustomMapRow(row);
  }

  createCustomMap(record) {
    const uid = String(record.userId || '').trim().toLowerCase();
    const maxRow = this.db
      .prepare(`SELECT COALESCE(MAX(z_order), 0) AS maxOrder FROM custom_maps WHERE user_id = ?`)
      .get(uid);
    const nextOrder = Number(maxRow?.maxOrder || 0) + 1;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO custom_maps (
          id, user_id, name, original_filename, file_path, file_size,
          width, height, crs, bounds_json, center_json, min_zoom, max_zoom,
          overview_count, is_tiled, enabled, opacity, z_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        uid,
        String(record.name || 'Custom Map').trim().slice(0, 100),
        String(record.originalFilename || 'map.tif').slice(0, 200),
        record.filePath,
        Number(record.fileSize || 0),
        Number(record.width || 0),
        Number(record.height || 0),
        String(record.crs || '').slice(0, 120),
        JSON.stringify(record.bounds || null),
        JSON.stringify(record.center || null),
        Number(record.minZoom || 4),
        Number(record.maxZoom || 20),
        Number(record.overviewCount || 0),
        record.isTiled ? 1 : 0,
        record.enabled === false ? 0 : 1,
        typeof record.opacity === 'number' ? Math.max(0.05, Math.min(1, record.opacity)) : 1,
        typeof record.zOrder === 'number' ? record.zOrder : nextOrder,
        now,
        now
      );

    return this.getCustomMap(record.id, uid);
  }

  updateCustomMap(id, userId, patch = {}) {
    const existing = this.getCustomMap(id, userId);
    if (!existing) return null;

    const nextName =
      patch.name !== undefined && String(patch.name).trim()
        ? String(patch.name).trim().slice(0, 100)
        : existing.name;
    const nextEnabled =
      typeof patch.enabled === 'boolean' ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
    const nextOpacity =
      typeof patch.opacity === 'number' && Number.isFinite(patch.opacity)
        ? Math.max(0.05, Math.min(1, Number(patch.opacity.toFixed(2))))
        : existing.opacity;
    const nextZOrder =
      typeof patch.zOrder === 'number' && Number.isFinite(patch.zOrder)
        ? Math.round(patch.zOrder)
        : existing.zOrder;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE custom_maps
         SET name = ?, enabled = ?, opacity = ?, z_order = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(nextName, nextEnabled, nextOpacity, nextZOrder, now, existing.id, existing.userId);

    return this.getCustomMap(existing.id, existing.userId);
  }

  deleteCustomMap(id, userId) {
    const existing = this.getCustomMap(id, userId);
    if (!existing) return null;
    this.db
      .prepare(`DELETE FROM custom_maps WHERE id = ? AND user_id = ?`)
      .run(existing.id, existing.userId);
    return existing;
  }

  getTripDailyCache(userId, dayYmds, imeis) {
    const map = new Map(); // `${dayYmd}|${imei}` -> row
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser || !Array.isArray(dayYmds) || dayYmds.length === 0) return map;
    if (!Array.isArray(imeis) || imeis.length === 0) return map;

    const dayPlaceholders = dayYmds.map(() => '?').join(',');
    const batchSize = 250;
    for (let i = 0; i < imeis.length; i += batchSize) {
      const imeiSlice = imeis.slice(i, i + batchSize);
      const imeiPlaceholders = imeiSlice.map(() => '?').join(',');
      const rows = this.db
        .prepare(
          `SELECT * FROM trip_daily_cache
           WHERE user_id = ?
             AND day_ymd IN (${dayPlaceholders})
             AND imei IN (${imeiPlaceholders})`
        )
        .all(cleanUser, ...dayYmds, ...imeiSlice);
      for (const r of rows) {
        map.set(`${r.day_ymd}|${r.imei}`, {
          dayYmd: r.day_ymd,
          imei: r.imei,
          trackerName: r.tracker_name || '',
          tripCount: Number(r.trip_count) || 0,
          totalMileageKm: Number(r.total_mileage_km) || 0,
          drivingDurationSec: Number(r.driving_duration_sec) || 0,
          avgSpeedKmh: Number(r.avg_speed_kmh) || 0,
          maxSpeedKmh: Number(r.max_speed_kmh) || 0,
          cachedAt: r.cached_at,
        });
      }
    }
    return map;
  }

  upsertTripDailyCache(userId, rows) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser || !Array.isArray(rows) || rows.length === 0) return 0;
    const now = new Date().toISOString();
    let count = 0;
    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        if (!r?.dayYmd || !r?.imei) continue;
        this.stmtUpsertTripDaily.run(
          cleanUser,
          String(r.dayYmd),
          String(r.imei),
          String(r.trackerName || ''),
          Math.max(0, Math.round(Number(r.tripCount) || 0)),
          Number(r.totalMileageKm) || 0,
          Math.max(0, Math.round(Number(r.drivingDurationSec) || 0)),
          Number(r.avgSpeedKmh) || 0,
          Number(r.maxSpeedKmh) || 0,
          now
        );
        count += 1;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return count;
  }

  pruneTripDailyCache(maxAgeDays = 45) {
    const days = Math.max(7, Number(maxAgeDays) || 45);
    const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const res = this.db
      .prepare(`DELETE FROM trip_daily_cache WHERE day_ymd < ?`)
      .run(cutoff);
    return Number(res?.changes || 0);
  }

  _normalizeWebhookRow(row, userId) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!row) {
      return {
        userId: cleanUser,
        enabled: false,
        url: '',
        secret: '',
        notifyCritical: true,
        notifyOverspeed: true,
        notifyFatigueEscalation: true,
        includeSnapshot: true,
        cooldownSec: 300,
        customHeaders: {},
        updatedAt: null,
      };
    }
    let customHeaders = {};
    try {
      const parsed = JSON.parse(row.custom_headers_json || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        customHeaders = parsed;
      }
    } catch (_) {}
    return {
      userId: row.user_id,
      enabled: Boolean(row.enabled),
      url: String(row.url || ''),
      secret: String(row.secret || ''),
      notifyCritical: Boolean(row.notify_critical),
      notifyOverspeed: Boolean(row.notify_overspeed),
      notifyFatigueEscalation: Boolean(row.notify_fatigue_escalation),
      includeSnapshot: Boolean(row.include_snapshot),
      cooldownSec: Math.max(0, Math.min(86400, Number(row.cooldown_sec) || 0)),
      customHeaders,
      updatedAt: row.updated_at || null,
    };
  }

  getWebhookSettings(userId) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) return this._normalizeWebhookRow(null, '');
    const row = this.db
      .prepare(`SELECT * FROM webhook_settings WHERE user_id = ?`)
      .get(cleanUser);
    return this._normalizeWebhookRow(row, cleanUser);
  }

  upsertWebhookSettings(userId, patch = {}) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) throw new Error('userId wajib diisi');
    const existing = this.getWebhookSettings(cleanUser);
    const now = new Date().toISOString();

    const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
    const url = patch.url !== undefined ? String(patch.url || '').trim() : existing.url;
    let secret = existing.secret;
    if (patch.clearSecret === true) {
      secret = '';
    } else if (typeof patch.secret === 'string' && patch.secret.trim() !== '') {
      secret = patch.secret.trim();
    }
    const notifyCritical =
      patch.notifyCritical !== undefined ? (patch.notifyCritical ? 1 : 0) : existing.notifyCritical ? 1 : 0;
    const notifyOverspeed =
      patch.notifyOverspeed !== undefined ? (patch.notifyOverspeed ? 1 : 0) : existing.notifyOverspeed ? 1 : 0;
    const notifyFatigueEscalation =
      patch.notifyFatigueEscalation !== undefined
        ? patch.notifyFatigueEscalation
          ? 1
          : 0
        : existing.notifyFatigueEscalation
          ? 1
          : 0;
    const includeSnapshot =
      patch.includeSnapshot !== undefined ? (patch.includeSnapshot ? 1 : 0) : existing.includeSnapshot ? 1 : 0;
    const cooldownSec =
      patch.cooldownSec !== undefined
        ? Math.max(0, Math.min(86400, Math.round(Number(patch.cooldownSec) || 0)))
        : existing.cooldownSec;

    let customHeaders = existing.customHeaders;
    if (patch.customHeaders !== undefined && patch.customHeaders && typeof patch.customHeaders === 'object') {
      const cleaned = {};
      for (const [k, v] of Object.entries(patch.customHeaders)) {
        const key = String(k || '').trim();
        const val = String(v ?? '').trim();
        if (!key || !val) continue;
        if (key.length > 64 || val.length > 512) continue;
        cleaned[key] = val;
      }
      customHeaders = cleaned;
    }

    this.db
      .prepare(
        `INSERT INTO webhook_settings (
           user_id, enabled, url, secret,
           notify_critical, notify_overspeed, notify_fatigue_escalation,
           include_snapshot, cooldown_sec, custom_headers_json, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           enabled = excluded.enabled,
           url = excluded.url,
           secret = excluded.secret,
           notify_critical = excluded.notify_critical,
           notify_overspeed = excluded.notify_overspeed,
           notify_fatigue_escalation = excluded.notify_fatigue_escalation,
           include_snapshot = excluded.include_snapshot,
           cooldown_sec = excluded.cooldown_sec,
           custom_headers_json = excluded.custom_headers_json,
           updated_at = excluded.updated_at`
      )
      .run(
        cleanUser,
        enabled,
        url,
        secret,
        notifyCritical,
        notifyOverspeed,
        notifyFatigueEscalation,
        includeSnapshot,
        cooldownSec,
        JSON.stringify(customHeaders),
        now
      );

    return this.getWebhookSettings(cleanUser);
  }

  hasWebhookDeliveryForAlarm(userId, alarmKey) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    const cleanKey = String(alarmKey || '').trim();
    if (!cleanUser || !cleanKey) return false;
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM webhook_logs
         WHERE user_id = ? AND alarm_key = ? AND status IN ('sent', 'skipped_cooldown')
         LIMIT 1`
      )
      .get(cleanUser, cleanKey);
    return Boolean(row && row.found);
  }

  recordWebhookLog(entry) {
    const cleanUser = String(entry.userId || '').trim().toLowerCase();
    if (!cleanUser || !entry.id) return;
    const now = entry.createdAt || new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO webhook_logs (
           id, user_id, alarm_key, event_type, imei, tracker_name,
           severity, category, event_name, target_url, status,
           http_status, duration_ms, attempts, error_message, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(entry.id),
        cleanUser,
        String(entry.alarmKey || ''),
        String(entry.eventType || 'alarm.triggered'),
        String(entry.imei || ''),
        String(entry.trackerName || ''),
        String(entry.severity || ''),
        String(entry.category || ''),
        String(entry.eventName || ''),
        String(entry.targetUrl || ''),
        String(entry.status || 'failed'),
        entry.httpStatus !== undefined && entry.httpStatus !== null ? Number(entry.httpStatus) : null,
        Math.max(0, Math.round(Number(entry.durationMs) || 0)),
        Math.max(1, Math.round(Number(entry.attempts) || 1)),
        String(entry.errorMessage || '').slice(0, 500),
        now
      );

    // Pertahankan maksimal 200 log terbaru per akun agar DB tetap ringan
    this.db
      .prepare(
        `DELETE FROM webhook_logs
         WHERE user_id = ?
           AND id NOT IN (
             SELECT id FROM webhook_logs
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT 200
           )`
      )
      .run(cleanUser, cleanUser);
  }

  listWebhookLogs(userId, limit = 50) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) return [];
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const rows = this.db
      .prepare(
        `SELECT * FROM webhook_logs
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(cleanUser, safeLimit);
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      alarmKey: r.alarm_key || '',
      eventType: r.event_type,
      imei: r.imei || '',
      trackerName: r.tracker_name || '',
      severity: r.severity || '',
      category: r.category || '',
      eventName: r.event_name || '',
      targetUrl: r.target_url || '',
      status: r.status,
      httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
      durationMs: Number(r.duration_ms) || 0,
      attempts: Number(r.attempts) || 1,
      errorMessage: r.error_message || '',
      createdAt: r.created_at,
    }));
  }

  clearWebhookLogs(userId) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) return 0;
    const res = this.db.prepare(`DELETE FROM webhook_logs WHERE user_id = ?`).run(cleanUser);
    return Number(res?.changes || 0);
  }

  // --- Per-Account Operational Shift Configuration (Opsi 1: Shift Siang, Shift Malam & Zona Waktu) ---
  getShiftSettings(userId, defaults = {}) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    const defTz = Number.isInteger(defaults.timezoneOffsetHours)
      ? defaults.timezoneOffsetHours
      : config.TIMEZONE_OFFSET_HOURS;
    const defDay = Number.isInteger(defaults.shiftDayStartHour)
      ? defaults.shiftDayStartHour
      : config.SHIFT_DAY_START_HOUR;
    const defNight = Number.isInteger(defaults.shiftNightStartHour)
      ? defaults.shiftNightStartHour
      : config.SHIFT_NIGHT_START_HOUR;

    const fallback = {
      userId: cleanUser,
      timezoneOffsetHours: defTz,
      shiftDayStartHour: defDay,
      shiftNightStartHour: defNight,
      isCustom: false,
      updatedAt: null,
    };
    if (!cleanUser) return fallback;

    const row = this.db
      .prepare(
        `SELECT user_id, timezone_offset_hours, shift_day_start_hour, shift_night_start_hour, updated_at
         FROM account_shift_settings WHERE user_id = ?`
      )
      .get(cleanUser);
    if (!row) return fallback;
    return {
      userId: row.user_id,
      timezoneOffsetHours: Number(row.timezone_offset_hours),
      shiftDayStartHour: Number(row.shift_day_start_hour),
      shiftNightStartHour: Number(row.shift_night_start_hour),
      isCustom: true,
      updatedAt: row.updated_at || null,
    };
  }

  upsertShiftSettings(userId, patch = {}) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (!cleanUser) {
      const err = new Error('Akun tidak valid untuk menyimpan konfigurasi shift.');
      err.statusCode = 400;
      throw err;
    }

    const current = this.getShiftSettings(cleanUser);
    const tz =
      patch.timezoneOffsetHours !== undefined
        ? Number(patch.timezoneOffsetHours)
        : current.timezoneOffsetHours;
    const dayStart =
      patch.shiftDayStartHour !== undefined
        ? Number(patch.shiftDayStartHour)
        : current.shiftDayStartHour;
    const nightStart =
      patch.shiftNightStartHour !== undefined
        ? Number(patch.shiftNightStartHour)
        : current.shiftNightStartHour;

    if (!Number.isInteger(tz) || tz < -12 || tz > 14) {
      const err = new Error('Zona waktu harus berupa bilangan bulat antara UTC-12 hingga UTC+14.');
      err.statusCode = 400;
      throw err;
    }
    if (!Number.isInteger(dayStart) || dayStart < 0 || dayStart > 23) {
      const err = new Error('Jam mulai Shift Siang harus antara 00:00 hingga 23:00.');
      err.statusCode = 400;
      throw err;
    }
    if (!Number.isInteger(nightStart) || nightStart < 0 || nightStart > 23) {
      const err = new Error('Jam mulai Shift Malam harus antara 00:00 hingga 23:00.');
      err.statusCode = 400;
      throw err;
    }
    if (dayStart === nightStart) {
      const err = new Error('Jam mulai Shift Siang dan Shift Malam tidak boleh sama.');
      err.statusCode = 400;
      throw err;
    }

    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO account_shift_settings (
           user_id, timezone_offset_hours, shift_day_start_hour, shift_night_start_hour, updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           timezone_offset_hours = excluded.timezone_offset_hours,
           shift_day_start_hour = excluded.shift_day_start_hour,
           shift_night_start_hour = excluded.shift_night_start_hour,
           updated_at = excluded.updated_at`
      )
      .run(cleanUser, tz, dayStart, nightStart, nowIso);

    return {
      userId: cleanUser,
      timezoneOffsetHours: tz,
      shiftDayStartHour: dayStart,
      shiftNightStartHour: nightStart,
      isCustom: true,
      updatedAt: nowIso,
    };
  }

  resetShiftSettings(userId, defaults = {}) {
    const cleanUser = String(userId || '').trim().toLowerCase();
    if (cleanUser) {
      this.db.prepare(`DELETE FROM account_shift_settings WHERE user_id = ?`).run(cleanUser);
    }
    return this.getShiftSettings(cleanUser, defaults);
  }

  // ARCH-01: Scoped Repository terikat penuh pada (userId, allowedImeis) agar isolasi tenant ditegakkan di layer data
  forUser(userId, allowedImeis = null) {
    const scopedUser = String(userId || '').trim().toLowerCase();
    return Object.freeze({
      userId: scopedUser,
      listCustomMaps: () => this.listCustomMaps(scopedUser),
      getCustomMap: (id) => this.getCustomMap(id, scopedUser),
      createCustomMap: (record) => this.createCustomMap({ ...record, userId: scopedUser }),
      updateCustomMap: (id, patch) => this.updateCustomMap(id, scopedUser, patch),
      deleteCustomMap: (id) => this.deleteCustomMap(id, scopedUser),
      updateAlarmWorkflow: (alarmKey, payload) =>
        this.updateWorkflow(alarmKey, { ...payload, allowedImeis }),
      updateAlarmValidation: (alarmKey, payload) =>
        this.updateValidation(alarmKey, { ...payload, allowedImeis }),
      bulkAcknowledgeAlarms: (items, opts) => {
        const filtered = allowedImeis
          ? (items || []).filter((item) => {
              const imei = String(item?.imei || String(item?.alarmKey || '').split(':')[0] || '');
              return typeof allowedImeis.has === 'function'
                ? allowedImeis.has(imei)
                : Array.isArray(allowedImeis)
                ? allowedImeis.includes(imei)
                : false;
            })
          : items;
        return this.bulkAcknowledge(filtered, opts);
      },
      getWebhookSettings: () => this.getWebhookSettings(scopedUser),
      upsertWebhookSettings: (patch) => this.upsertWebhookSettings(scopedUser, patch),
      listWebhookLogs: (limit) => this.listWebhookLogs(scopedUser, limit),
      clearWebhookLogs: () => this.clearWebhookLogs(scopedUser),
      getShiftSettings: (defaults) => this.getShiftSettings(scopedUser, defaults),
      upsertShiftSettings: (patch) => this.upsertShiftSettings(scopedUser, patch),
      resetShiftSettings: (defaults) => this.resetShiftSettings(scopedUser, defaults),
    });
  }

  // DB-01: Auto-prune baris alarm_workflow lama berdasarkan retensi (hari) + WAL checkpoint berkala
  pruneAlarmWorkflow(retentionDays = 180) {
    const safeDays = Math.max(7, Math.min(3650, Number(retentionDays) || 180));
    const cutoffIso = new Date(Date.now() - safeDays * 24 * 3600 * 1000).toISOString();
    const res = this.db
      .prepare(`DELETE FROM alarm_workflow WHERE updated_at < ?`)
      .run(cutoffIso);
    return Number(res?.changes || 0);
  }

  checkpointWal() {
    if (this.dbPath === ':memory:') return null;
    try {
      return this.db.prepare(`PRAGMA wal_checkpoint(TRUNCATE)`).get();
    } catch {
      return null;
    }
  }

  startMaintenance({ retentionDays = 180, intervalMs = 24 * 60 * 60 * 1000, logger = null } = {}) {
    if (this.maintenanceTimer) return;
    const run = () => {
      try {
        const deleted = this.pruneAlarmWorkflow(retentionDays);
        const ckpt = this.checkpointWal();
        if (deleted > 0 && logger) {
          logger.info('SQLite maintenance completed', {
            deletedWorkflowRows: deleted,
            retentionDays,
            walCheckpoint: ckpt,
          });
        }
      } catch (err) {
        if (logger) logger.warn('SQLite maintenance warning', { err });
      }
    };
    // Jalankan pembersihan awal ringan setelah startup 60 detik, lalu periodik harian
    this.maintenanceInitTimer = setTimeout(run, 60 * 1000);
    if (this.maintenanceInitTimer.unref) this.maintenanceInitTimer.unref();
    this.maintenanceTimer = setInterval(run, Math.max(60 * 60 * 1000, Number(intervalMs) || 86400000));
    if (this.maintenanceTimer.unref) this.maintenanceTimer.unref();
  }

  stopMaintenance() {
    if (this.maintenanceInitTimer) {
      clearTimeout(this.maintenanceInitTimer);
      this.maintenanceInitTimer = null;
    }
    if (this.maintenanceTimer) {
      clearInterval(this.maintenanceTimer);
      this.maintenanceTimer = null;
    }
  }

  close() {
    this.stopMaintenance();
    this.checkpointWal();
    this.db.close();
  }
}

module.exports = { WorkflowDb };
