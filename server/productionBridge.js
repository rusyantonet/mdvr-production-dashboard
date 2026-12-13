'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const {
  normalizeDevice,
  normalizeAlarm,
  isAllowedAlarmCategory,
  parseAccountHierarchy,
} = require('./ms06Client');
const { config } = require('./config');
const { isValidImageBuffer, isValidCachedImageFile } = require('./httpUtils');

class ProductionBridge extends EventEmitter {
  constructor(client, workflowDb, options = {}) {
    super();
    // Banyak tab browser untuk 1 akun bisa menempelkan listener SSE pada bridge bersama
    this.setMaxListeners(100);
    this.client = client;
    this.workflowDb = workflowDb;
    this.pollIntervalMs = options.pollIntervalMs || config.POLL_INTERVAL_MS;
    this.onlineThresholdMs = options.onlineThresholdMs || config.ONLINE_THRESHOLD_MS;
    this.mediaCacheDir = options.mediaCacheDir || config.MEDIA_CACHE_DIR;
    this.maxReportRangeDays = options.maxReportRangeDays ?? config.REPORT_MAX_RANGE_DAYS;
    this.historyChunkDays = options.historyChunkDays ?? config.MS06_HISTORY_CHUNK_DAYS;
    this.historyConcurrency = options.historyConcurrency ?? config.MS06_HISTORY_CONCURRENCY;
    this.historyTimeoutMs = options.historyTimeoutMs ?? config.MS06_HISTORY_TIMEOUT_MS;
    this.queryCacheTtlMs = options.queryCacheTtlMs ?? config.QUERY_CACHE_TTL_MS;
    this.queryCacheMaxEntries = options.queryCacheMaxEntries ?? config.QUERY_CACHE_MAX_ENTRIES;
    this.queryCacheMaxTotalAlarms =
      options.queryCacheMaxTotalAlarms ?? config.QUERY_CACHE_MAX_TOTAL_ALARMS;
    this.logger = options.logger || null;

    this.startedAt = new Date();
    this.trackerMap = new Map();
    this.devices = [];
    this.rawAccountGroups = [];
    this.accountGroups = [];
    this.ownerByImei = new Map(); // imei -> { ownerAccounts: string[], primaryOwner: string }
    this.recentAlarms = [];
    this.seenAlarmKeys = new Set();
    this.alarmMediaSig = new Map(); // alarmKey -> "snap|vid|readyAt|val|notes"
    this.mediaReadyAt = new Map(); // "imei:file" -> ms timestamp
    this.mediaPrefetchAttempts = new Map(); // "imei:file" -> attempts count
    this.lastTrackersSyncAt = 0;
    this.lastValidationSyncAt = 0;
    this.initialPollDone = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.queryCache = new Map(); // key -> { ts, data }
    this.inFlightRangeQueries = new Map(); // cacheKey -> Promise<Alarm[]>
    this.tripQueryCache = new Map(); // key -> { ts, data }
    this.inFlightTripQueries = new Map(); // cacheKey -> Promise<TripReport>
    this.pollTimer = null;
    this.polling = false;
  }

  _log(level, msg, meta = {}) {
    if (this.logger && typeof this.logger[level] === 'function') {
      this.logger[level](msg, meta);
      return;
    }
    const prefix = `[BRIDGE ${level.toUpperCase()}]`;
    if (level === 'error' || level === 'warn') {
      console.error(prefix, msg, meta.err?.message || meta.error || '');
    }
  }

  _buildAlarmSig(a) {
    return `${a.media?.snapshotFile || ''}|${a.media?.videoFile || ''}|${a.media?.readyAt || ''}|${a.validation || ''}|${a.notes || ''}`;
  }

  _pruneMemoryMaps(activeAlarms) {
    // Pertahankan key yang masih aktif di 24 jam terakhir agar memori tetap stabil 24/7
    const activeAlarmKeys = new Set(activeAlarms.map((a) => a.alarmKey));
    if (this.seenAlarmKeys.size > activeAlarmKeys.size + 500) {
      for (const k of this.seenAlarmKeys) {
        if (!activeAlarmKeys.has(k)) this.seenAlarmKeys.delete(k);
      }
    }
    if (this.alarmMediaSig.size > activeAlarmKeys.size + 500) {
      for (const k of this.alarmMediaSig.keys()) {
        if (!activeAlarmKeys.has(k)) this.alarmMediaSig.delete(k);
      }
    }
    const mediaCutoff = Date.now() - 48 * 3600 * 1000;
    if (this.mediaReadyAt.size > 1000) {
      for (const [k, ts] of this.mediaReadyAt.entries()) {
        if (ts < mediaCutoff) this.mediaReadyAt.delete(k);
      }
    }
  }

  async syncNow() {
    if (this.polling) return;
    this.polling = true;
    try {
      // 1. Fetch daftar tracker + pohon hierarki pemilik akun (refresh tiap 5 menit atau saat pertama kali)
      if (
        this.trackerMap.size === 0 ||
        !this.lastTrackersSyncAt ||
        Date.now() - this.lastTrackersSyncAt > 5 * 60 * 1000
      ) {
        const [trackers, userTree] = await Promise.all([
          this.client.getTrackers(),
          typeof this.client.getSimpleUserTree === 'function'
            ? this.client.getSimpleUserTree().catch((err) => {
                this._log('warn', 'MS06 user hierarchy fallback', { err });
                return null;
              })
            : Promise.resolve(null),
        ]);
        this.trackerMap = new Map(trackers.map((t) => [String(t.sn_imei_id), t]));
        if (userTree) {
          const parsed = parseAccountHierarchy(userTree);
          this.rawAccountGroups = parsed.groups;
          this.ownerByImei = parsed.ownerByImei;
        }
        this.lastTrackersSyncAt = Date.now();
      }

      const imeis = Array.from(this.trackerMap.keys());
      if (imeis.length === 0) return;

      // 2. Fetch LastLocation dari OpenAPI + status realtime Online/Offline asli dari Web MS06 (/Location/GetAllLastLocations)
      const [lastLocs, webLocs] = await Promise.all([
        this.client.getLastLocations(imeis),
        this.client.getAllWebLastLocations({ onlyOnline: false }).catch((err) => {
          this._log('warn', 'MS06 web last-locations fallback', { err });
          return [];
        }),
      ]);
      const locMap = new Map(lastLocs.map((l) => [String(l.sn_imei_id), l]));
      const webLocMap = new Map(
        webLocs
          .filter((item) => item?.tracker?.imei)
          .map((item) => [String(item.tracker.imei), item])
      );

      // 3. Fetch alarm 24 jam terakhir untuk Live Feed
      const now = new Date();
      const begin = new Date(now.getTime() - 24 * 3600 * 1000);
      const rawAlarms = await this.client.getHistoryAlarms({
        imeis,
        beginDate: begin,
        endDate: now,
        limit: 0,
      });

      const normalizedAlarms = rawAlarms
        .map((r) => normalizeAlarm(r, this.trackerMap))
        .filter((a) => isAllowedAlarmCategory(a.category))
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

      // Sinkronisasi 2 arah status validasi (True/False + Remark) dari MS06 Web Report (tiap 60 detik / saat awal)
      if (!this.lastValidationSyncAt || Date.now() - this.lastValidationSyncAt >= 60 * 1000) {
        await this.syncValidationsFromMs06(normalizedAlarms, { imeis, beginDate: begin, endDate: now });
        this.lastValidationSyncAt = Date.now();
      }

      const mergedAlarms = this.workflowDb
        .mergeAlarms(normalizedAlarms)
        .map((a) => this.attachOwnerMeta(this.attachMediaReadyMeta(a)));

      // Deteksi alarm baru & alarm lama yang baru mendapatkan media/foto/validasi MS06
      const newAlarms = [];
      const mediaUpdatedAlarms = [];
      for (const a of mergedAlarms) {
        const sig = this._buildAlarmSig(a);
        if (!this.seenAlarmKeys.has(a.alarmKey)) {
          this.seenAlarmKeys.add(a.alarmKey);
          this.alarmMediaSig.set(a.alarmKey, sig);
          if (this.initialPollDone) {
            newAlarms.push(a);
          }
        } else if (this.initialPollDone) {
          const prevSig = this.alarmMediaSig.get(a.alarmKey);
          if (prevSig !== sig) {
            this.alarmMediaSig.set(a.alarmKey, sig);
            mediaUpdatedAlarms.push(a);
          }
        }
      }

      // Hitung open alarms per device
      const openCountByImei = new Map();
      const totalCountByImei = new Map();
      const latestAlarmByImei = new Map();
      for (const a of mergedAlarms) {
        totalCountByImei.set(a.imei, (totalCountByImei.get(a.imei) || 0) + 1);
        if (a.status === 'open') {
          openCountByImei.set(a.imei, (openCountByImei.get(a.imei) || 0) + 1);
        }
        if (!latestAlarmByImei.has(a.imei)) {
          latestAlarmByImei.set(a.imei, a);
        }
      }

      this.devices = Array.from(this.trackerMap.values())
        .map((t) => {
          const imei = String(t.sn_imei_id);
          const d = normalizeDevice(t, locMap.get(imei), this.onlineThresholdMs, webLocMap.get(imei) || null);
          const ownerMeta = this.ownerByImei.get(imei);
          return {
            ...d,
            ownerAccounts: ownerMeta ? ownerMeta.ownerAccounts : [],
            primaryOwner: ownerMeta ? ownerMeta.primaryOwner : '',
            alarms24h: totalCountByImei.get(imei) || 0,
            openAlarms24h: openCountByImei.get(imei) || 0,
            latestAlarm: latestAlarmByImei.get(imei) || null,
          };
        })
        .sort((a, b) => {
          if (a.online !== b.online) return a.online ? -1 : 1;
          return (b.lastSeenAt || '').localeCompare(a.lastSeenAt || '');
        });

      const deviceByImei = new Map(this.devices.map((d) => [d.imei, d]));
      this.accountGroups = this.rawAccountGroups
        .map((g) => {
          const validImeis = g.imeis.filter((im) => deviceByImei.has(im));
          const onlineCount = validImeis.filter((im) => deviceByImei.get(im)?.online).length;
          return {
            ...g,
            imeis: validImeis,
            deviceCount: validImeis.length,
            onlineCount,
          };
        })
        .filter((g) => g.deviceCount > 0);

      this.recentAlarms = mergedAlarms;
      this._pruneMemoryMaps(mergedAlarms);
      this.lastSyncAt = Date.now();
      this.lastError = null;
      this.initialPollDone = true;

      for (const fresh of newAlarms.reverse()) {
        this.emit('alarm', fresh);
      }
      for (const upd of mediaUpdatedAlarms) {
        this.emit('alarm_updated', upd);
      }
      this.emit('fleet_update', {
        syncedAt: new Date(this.lastSyncAt).toISOString(),
        onlineCount: this.devices.filter((d) => d.online).length,
        totalDevices: this.devices.length,
        alarms24h: this.recentAlarms.length,
      });

      // Cek di background apakah foto alarm terbaru (< 5 menit) sudah selesai diupload ke MS06
      this.prefetchRecentSnapshots().catch(() => {});
    } catch (err) {
      this.lastError = err.message;
      this._log('error', 'MS06 sync error', { err });
    } finally {
      this.polling = false;
    }
  }

  _pruneQueryCache(now = Date.now()) {
    let totalItems = 0;
    for (const [k, entry] of this.queryCache.entries()) {
      if (now - entry.ts >= this.queryCacheTtlMs) {
        this.queryCache.delete(k);
      } else {
        totalItems += entry.data.length;
      }
    }

    while (
      this.queryCache.size > this.queryCacheMaxEntries ||
      (totalItems > this.queryCacheMaxTotalAlarms && this.queryCache.size > 1)
    ) {
      const oldestKey = this.queryCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.queryCache.get(oldestKey);
      this.queryCache.delete(oldestKey);
      if (oldest) totalItems -= oldest.data.length;
    }
  }

  _pruneTripQueryCache(now = Date.now()) {
    for (const [k, entry] of this.tripQueryCache.entries()) {
      if (now - entry.ts >= this.queryCacheTtlMs) {
        this.tripQueryCache.delete(k);
      }
    }
    while (this.tripQueryCache.size > this.queryCacheMaxEntries) {
      const oldestKey = this.tripQueryCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.tripQueryCache.delete(oldestKey);
    }
  }

  attachOwnerMeta(alarm) {
    if (!alarm) return alarm;
    const ownerMeta = this.ownerByImei.get(String(alarm.imei || ''));
    if (!ownerMeta) return alarm;
    return {
      ...alarm,
      ownerAccounts: ownerMeta.ownerAccounts,
      primaryOwner: ownerMeta.primaryOwner,
    };
  }

  getImeisForOwner(ownerAccount) {
    const clean = String(ownerAccount || '').trim().toLowerCase();
    if (!clean) return null;
    const group = this.accountGroups.find((g) => g.account.toLowerCase() === clean);
    if (group) return new Set(group.imeis);
    const matched = new Set();
    for (const d of this.devices) {
      if (
        Array.isArray(d.ownerAccounts) &&
        d.ownerAccounts.some((acc) => String(acc).toLowerCase() === clean)
      ) {
        matched.add(d.imei);
      }
    }
    return matched;
  }

  async fetchAlarmsForRange({ from, to, imei }) {
    // Jika rentang kosong, pakai recentAlarms (24 jam terakhir) langsung dari cache
    if (!from && !to) {
      const list = imei
        ? this.recentAlarms.filter((a) => a.imei === imei)
        : this.recentAlarms;
      return this.workflowDb
        .mergeAlarms(list)
        .map((a) => this.attachOwnerMeta(this.attachMediaReadyMeta(a)));
    }

    const fromDate = from ? new Date(from) : new Date(Date.now() - 24 * 3600 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      const err = new Error('Format parameter tanggal from/to tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    if (fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Tanggal awal (from) tidak boleh lebih besar dari tanggal akhir (to).');
      err.statusCode = 400;
      throw err;
    }

    // Guardrail #4: Batas maksimal rentang laporan (default 31 hari + toleransi 1 menit pembulatan jam)
    const maxRangeMs = this.maxReportRangeDays * 24 * 3600 * 1000 + 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxRangeMs) {
      const err = new Error(
        `Rentang laporan maksimal adalah ${this.maxReportRangeDays} hari. Silakan perkecil rentang tanggal.`
      );
      err.statusCode = 400;
      throw err;
    }

    const targetImeis = imei ? [imei] : Array.from(this.trackerMap.keys());
    if (targetImeis.length === 0) return [];

    const cacheKey = `${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}|${imei || 'ALL'}`;
    const cached = this.queryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.queryCacheTtlMs) {
      return this.workflowDb
        .mergeAlarms(cached.data)
        .map((a) => this.attachOwnerMeta(this.attachMediaReadyMeta(a)));
    }

    // Guardrail #2: In-flight deduplication agar panggilan paralel (/reports/summary + /alarms) tidak menembak upstream 2x
    let inflight = this.inFlightRangeQueries.get(cacheKey);
    if (!inflight) {
      inflight = (async () => {
        const raw = await this.client.getHistoryAlarms({
          imeis: targetImeis,
          beginDate: fromDate,
          endDate: toDate,
          limit: 0,
          chunkDays: this.historyChunkDays,
          concurrency: this.historyConcurrency,
          timeoutMs: this.historyTimeoutMs,
        });

        const dedupByKey = new Map();
        for (const r of raw) {
          const item = normalizeAlarm(r, this.trackerMap);
          if (!isAllowedAlarmCategory(item.category)) continue;
          if (!dedupByKey.has(item.alarmKey)) {
            dedupByKey.set(item.alarmKey, item);
          }
        }
        const normalized = Array.from(dedupByKey.values()).sort((a, b) =>
          b.occurredAt.localeCompare(a.occurredAt)
        );

        await this.syncValidationsFromMs06(normalized, {
          imeis: targetImeis,
          beginDate: fromDate,
          endDate: toDate,
        });

        // Guardrail #3: Simpan dengan pemangkasan TTL + batas entri + batas total alarm di RAM
        this.queryCache.delete(cacheKey);
        this.queryCache.set(cacheKey, { ts: Date.now(), data: normalized });
        this._pruneQueryCache();
        return normalized;
      })().finally(() => {
        this.inFlightRangeQueries.delete(cacheKey);
      });
      this.inFlightRangeQueries.set(cacheKey, inflight);
    }

    const normalized = await inflight;
    return this.workflowDb
      .mergeAlarms(normalized)
      .map((a) => this.attachOwnerMeta(this.attachMediaReadyMeta(a)));
  }

  async fetchTripReportForRange({ from, to, imei, owner } = {}) {
    const fromDate = from ? new Date(from) : new Date(Date.now() - 24 * 3600 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      const err = new Error('Format parameter tanggal from/to tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    if (fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Tanggal awal (from) tidak boleh lebih besar dari tanggal akhir (to).');
      err.statusCode = 400;
      throw err;
    }
    const maxRangeMs = this.maxReportRangeDays * 24 * 3600 * 1000 + 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxRangeMs) {
      const err = new Error(
        `Rentang laporan maksimal adalah ${this.maxReportRangeDays} hari. Silakan perkecil rentang tanggal.`
      );
      err.statusCode = 400;
      throw err;
    }

    const ownerImeis = owner ? this.getImeisForOwner(owner) : null;
    let targetImeis;
    if (imei) {
      if (ownerImeis && !ownerImeis.has(imei)) {
        targetImeis = [];
      } else {
        targetImeis = [imei];
      }
    } else if (ownerImeis) {
      targetImeis = Array.from(ownerImeis);
    } else {
      targetImeis = Array.from(this.trackerMap.keys());
    }

    const rangeMeta = {
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      chunkCount: 0,
    };

    if (targetImeis.length === 0) {
      return {
        range: rangeMeta,
        summary: {
          deviceCount: 0,
          tripCount: 0,
          totalMileageKm: 0,
          drivingDurationSec: 0,
          drivingDuration: '00:00:00',
          avgSpeedKmh: 0,
          maxSpeedKmh: 0,
        },
        byDevice: [],
      };
    }

    const cacheKey = `${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}|${owner || 'ALL'}|${imei || 'ALL'}`;
    const cached = this.tripQueryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.queryCacheTtlMs) {
      return cached.data;
    }

    let inflight = this.inFlightTripQueries.get(cacheKey);
    if (!inflight) {
      inflight = (async () => {
        const rawReport = await this.client.getTripReport({
          imeis: targetImeis,
          beginDate: fromDate,
          endDate: toDate,
          chunkDays: this.historyChunkDays,
          concurrency: this.historyConcurrency,
          timeoutMs: this.historyTimeoutMs,
        });

        // Index perangkat berdasarkan trackerName (case-insensitive) untuk pengayaan IMEI & Akun Pemilik
        const deviceByName = new Map();
        for (const d of this.devices) {
          if (d.trackerName) deviceByName.set(String(d.trackerName).trim().toLowerCase(), d);
        }

        const byDevice = (rawReport.byDevice || [])
          .map((row) => {
            const dev = deviceByName.get(String(row.monitorObject || '').trim().toLowerCase()) || null;
            const resolvedImei = dev?.imei || '';
            const ownerMeta = resolvedImei ? this.ownerByImei.get(resolvedImei) : null;
            return {
              imei: resolvedImei,
              trackerName: dev?.trackerName || row.monitorObject,
              trackerType: dev?.trackerType || 'MD600',
              online: Boolean(dev?.online),
              ownerAccounts: dev?.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
              primaryOwner: dev?.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
              tripCount: row.tripCount,
              totalMileageKm: row.totalMileageKm,
              drivingDurationSec: row.drivingDurationSec,
              drivingDuration: row.drivingDuration,
              avgSpeedKmh: row.avgSpeedKmh,
              maxSpeedKmh: row.maxSpeedKmh,
              trips: row.trips || [],
            };
          })
          .sort((a, b) => b.totalMileageKm - a.totalMileageKm || b.tripCount - a.tripCount);

        const result = {
          range: {
            from: fromDate.toISOString(),
            to: toDate.toISOString(),
            chunkCount: rawReport.chunkCount || 1,
          },
          summary: rawReport.summary,
          byDevice,
        };

        this.tripQueryCache.delete(cacheKey);
        this.tripQueryCache.set(cacheKey, { ts: Date.now(), data: result });
        this._pruneTripQueryCache();
        return result;
      })().finally(() => {
        this.inFlightTripQueries.delete(cacheKey);
      });
      this.inFlightTripQueries.set(cacheKey, inflight);
    }

    return inflight;
  }

  async syncValidationsFromMs06(alarms, { imeis, beginDate, endDate }) {
    if (!alarms || alarms.length === 0 || !imeis || imeis.length === 0) return 0;
    try {
      const validatedList = await this.client.getValidatedAlarmsFromReport({
        imeis,
        beginDate,
        endDate,
        chunkDays: this.historyChunkDays,
        concurrency: this.historyConcurrency,
        timeoutMs: this.historyTimeoutMs,
      });
      if (!validatedList || validatedList.length === 0) return 0;

      // Index alarm berdasarkan trackerName (case-insensitive) & IMEI + eventCode untuk pencocokan cepat
      const byUnitEvent = new Map();
      const addIndex = (unitKey, entry) => {
        if (!unitKey) return;
        let arr = byUnitEvent.get(unitKey);
        if (!arr) {
          arr = [];
          byUnitEvent.set(unitKey, arr);
        }
        arr.push(entry);
      };
      for (const a of alarms) {
        const entry = { alarm: a, occurredMs: new Date(a.occurredAt).getTime() };
        const normName = String(a.trackerName || '').trim().toLowerCase();
        const normImei = String(a.imei || '').trim().toLowerCase();
        if (normName) addIndex(`${normName}|${a.eventCode}`, entry);
        if (normImei && normImei !== normName) addIndex(`${normImei}|${a.eventCode}`, entry);
      }

      const toSync = [];
      for (const v of validatedList) {
        const normObj = String(v.monitorObject || '').trim().toLowerCase();
        const candidates = byUnitEvent.get(`${normObj}|${v.eventCode}`);
        if (!candidates) continue;
        let best = null;
        let bestDiff = 5001; // toleransi ±5 detik antara GPS time & report start_time
        for (const c of candidates) {
          const diff = Math.abs(c.occurredMs - v.occurredMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = c.alarm;
          }
        }
        if (best) {
          toSync.push({
            alarmKey: best.alarmKey,
            imei: best.imei,
            isTrueAlarm: v.isTrueAlarm,
            remark: v.remark,
            handlerUser: v.handlerUser,
            handlerTime: v.handlerTime,
          });
        }
      }

      if (toSync.length === 0) return 0;
      return this.workflowDb.syncFromMs06Handlers(toSync);
    } catch (err) {
      this._log('warn', 'MS06 2-way validation sync warning', { err });
      return 0;
    }
  }

  attachMediaReadyMeta(alarm) {
    if (!alarm || !alarm.media || !alarm.media.snapshotFile) return alarm;
    const imei = String(alarm.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const file = path.basename(alarm.media.snapshotFile);
    const cacheKey = `${imei}:${file}`;
    let readyAt = this.mediaReadyAt.get(cacheKey) || null;
    if (!readyAt) {
      const ext = path.extname(file).toLowerCase();
      const cachedPath = path.join(this.mediaCacheDir, imei, file);
      if (isValidCachedImageFile(cachedPath, ext)) {
        try {
          readyAt = Math.floor(fs.statSync(cachedPath).mtimeMs);
          this.mediaReadyAt.set(cacheKey, readyAt);
        } catch (_) {}
      }
    }
    if (!readyAt) return alarm;
    return {
      ...alarm,
      media: {
        ...alarm.media,
        readyAt,
      },
    };
  }

  markMediaReady(imei, file) {
    const cleanImei = String(imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const cleanFile = path.basename(file || '');
    if (!cleanImei || !cleanFile) return;
    const cacheKey = `${cleanImei}:${cleanFile}`;
    const alreadyKnown = this.mediaReadyAt.has(cacheKey);
    const readyAt = this.mediaReadyAt.get(cacheKey) || Date.now();
    this.mediaReadyAt.set(cacheKey, readyAt);
    this.mediaPrefetchAttempts.delete(cacheKey);

    // Update recentAlarms & broadcast alarm_updated jika sebelumnya belum ready
    if (!alreadyKnown) {
      for (let i = 0; i < this.recentAlarms.length; i++) {
        const a = this.recentAlarms[i];
        if (a.imei === cleanImei && a.media?.snapshotFile === cleanFile) {
          const updated = {
            ...a,
            media: { ...a.media, readyAt },
          };
          this.recentAlarms[i] = updated;
          this.alarmMediaSig.set(updated.alarmKey, this._buildAlarmSig(updated));
          this.emit('alarm_updated', updated);
        }
      }
    }
  }

  async prefetchRecentSnapshots() {
    const cutoff = Date.now() - 5 * 60 * 1000;
    const candidates = [];
    const seenFiles = new Set();

    for (const a of this.recentAlarms) {
      if (candidates.length >= 6) break;
      const file = a.media?.snapshotFile;
      if (!file) continue;
      const occurredMs = new Date(a.occurredAt).getTime();
      if (Number.isNaN(occurredMs) || occurredMs < cutoff) continue;

      const cleanImei = String(a.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
      const cleanFile = path.basename(file);
      const cacheKey = `${cleanImei}:${cleanFile}`;
      if (seenFiles.has(cacheKey) || this.mediaReadyAt.has(cacheKey)) continue;
      const attempts = this.mediaPrefetchAttempts.get(cacheKey) || 0;
      if (attempts >= 12) continue;

      seenFiles.add(cacheKey);
      candidates.push({ imei: cleanImei, file: cleanFile, cacheKey });
    }

    for (const item of candidates) {
      const ext = path.extname(item.file).toLowerCase();
      if (!['.jpg', '.jpeg', '.png'].includes(ext)) continue;

      const deviceCacheDir = path.join(this.mediaCacheDir, item.imei);
      const cachedRawPath = path.join(deviceCacheDir, item.file);
      if (isValidCachedImageFile(cachedRawPath, ext)) {
        this.markMediaReady(item.imei, item.file);
        continue;
      }

      this.mediaPrefetchAttempts.set(
        item.cacheKey,
        (this.mediaPrefetchAttempts.get(item.cacheKey) || 0) + 1
      );
      try {
        const upstream = await this.client.downloadMedia(item.imei, item.file);
        if (upstream.status === 200 && isValidImageBuffer(upstream.body, ext)) {
          fs.mkdirSync(deviceCacheDir, { recursive: true });
          fs.writeFileSync(cachedRawPath, upstream.body);
          this.markMediaReady(item.imei, item.file);
        }
      } catch (_) {}
    }

    // Bersihkan map attempt yang terlalu besar
    if (this.mediaPrefetchAttempts.size > 200) {
      this.mediaPrefetchAttempts.clear();
    }
  }

  findAlarmByKey(alarmKey) {
    const found = this.recentAlarms.find((a) => a.alarmKey === alarmKey);
    if (found) {
      return this.attachOwnerMeta(this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([found])[0]));
    }
    for (const entry of this.queryCache.values()) {
      const match = entry.data.find((a) => a.alarmKey === alarmKey);
      if (match) {
        return this.attachOwnerMeta(this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([match])[0]));
      }
    }
    return null;
  }

  startPolling(runImmediately = true) {
    if (runImmediately) this.syncNow();
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.syncNow(), this.pollIntervalMs);
    if (this.pollTimer.unref) this.pollTimer.unref();
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

module.exports = {
  ProductionBridge,
};
