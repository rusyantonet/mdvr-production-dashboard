'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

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

  updateWorkflow(alarmKey, { imei = '', status, acknowledgedBy, notes }) {
    const existing = this.stmtGet.get(alarmKey);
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
      imei || existing?.imei || '',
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

  updateValidation(alarmKey, { imei = '', isTrueAlarm, remark = '', acknowledgedBy = 'Dispatcher', ms06SyncedAt = null }) {
    const existing = this.stmtGet.get(alarmKey);
    const nextValidation = isTrueAlarm ? 'true_alarm' : 'false_alarm';
    const nextStatus = 'resolved';
    const nextNotes = String(remark || '').trim().slice(0, 500);
    const nextBy = String(acknowledgedBy || existing?.acknowledged_by || 'Dispatcher').trim().slice(0, 64);
    const now = new Date().toISOString();
    const nextAckAt = existing?.acknowledged_at || now;
    const syncedAt = ms06SyncedAt || now;

    this.stmtUpsert.run(
      alarmKey,
      imei || existing?.imei || '',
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

  close() {
    this.db.close();
  }
}

module.exports = { WorkflowDb };
