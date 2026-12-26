'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const {
  normalizeDevice,
  normalizeAlarm,
  isAllowedAlarmCategory,
  ALLOWED_ALARM_CODES,
  parseAccountHierarchy,
  formatSecondsToHms,
  mergeTripReportChunks,
  parseHistoryTrackPayload,
  parseDvrFilesPayload,
  extractDriverMeta,
  buildAlarmDriverIndex,
  matchAlarmDriver,
  runWithConcurrency,
} = require('./ms06Client');
const { config } = require('./config');
const { isValidImageBuffer, isValidCachedImageFile } = require('./httpUtils');

const COMPLETED_DAY_BUFFER_MS = 15 * 60 * 1000; // 15 menit setelah 23:59:59 lokal agar upload MDVR tertunda aman

function pad2Local(n) {
  return String(n).padStart(2, '0');
}

/**
 * Memecah rentang [fromDate, toDate] menjadi:
 * - completedDays: hari kalender penuh (00:00:00..23:59:59 lokal) yang sudah selesai >= 15 menit lalu (aman di-cache permanen)
 * - liveWindows: potongan awal/akhir parsial atau hari berjalan yang tetap ditarik live dari MS06
 */
function decomposeRangeByCompletedDays(
  fromDate,
  toDate,
  tzOffsetHours = config.TIMEZONE_OFFSET_HOURS,
  nowMs = Date.now()
) {
  const fromMs = fromDate.getTime();
  const toMs = toDate.getTime();
  const offsetMs = (Number(tzOffsetHours) || 0) * 3600 * 1000;
  const completedDays = [];

  const localStart = new Date(fromMs + offsetMs);
  let cursorUtc = Date.UTC(
    localStart.getUTCFullYear(),
    localStart.getUTCMonth(),
    localStart.getUTCDate()
  );

  for (let i = 0; i < 366; i += 1) {
    const dayStartMs = cursorUtc - offsetMs;
    const dayEndMs = cursorUtc + 24 * 3600 * 1000 - 1000 - offsetMs; // 23:59:59 lokal
    if (dayStartMs > toMs) break;

    const coversStart = fromMs <= dayStartMs + 1000;
    const coversEnd = toMs >= dayEndMs - 60 * 1000; // toleransi 23:59:00 dari DateTimeRangePicker
    const isFinished = nowMs >= dayEndMs + COMPLETED_DAY_BUFFER_MS;

    if (coversStart && coversEnd && isFinished) {
      const d = new Date(cursorUtc);
      const dayYmd = `${d.getUTCFullYear()}-${pad2Local(d.getUTCMonth() + 1)}-${pad2Local(d.getUTCDate())}`;
      completedDays.push({
        dayYmd,
        beginDate: new Date(dayStartMs),
        endDate: new Date(dayEndMs),
      });
    }
    cursorUtc += 24 * 3600 * 1000;
  }

  if (completedDays.length === 0) {
    return { completedDays: [], liveWindows: [{ beginDate: fromDate, endDate: toDate }] };
  }

  const liveWindows = [];
  const firstCompletedStartMs = completedDays[0].beginDate.getTime();
  const lastCompletedEndMs = completedDays[completedDays.length - 1].endDate.getTime();

  if (fromMs + 1000 < firstCompletedStartMs) {
    liveWindows.push({
      beginDate: fromDate,
      endDate: new Date(firstCompletedStartMs - 1000),
    });
  }
  if (toMs > lastCompletedEndMs + 1000) {
    liveWindows.push({
      beginDate: new Date(lastCompletedEndMs + 1000),
      endDate: toDate,
    });
  }

  return { completedDays, liveWindows };
}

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
    this.tripChunkDays = options.tripChunkDays ?? config.MS06_TRIP_CHUNK_DAYS;
    this.tripConcurrency = options.tripConcurrency ?? config.MS06_TRIP_CONCURRENCY;
    this.tripTimeoutMs = options.tripTimeoutMs ?? config.MS06_TRIP_TIMEOUT_MS;
    this.tripDetailLimit = options.tripDetailLimit ?? config.MS06_TRIP_DETAIL_LIMIT;
    this.tripImeiBatchSize = options.tripImeiBatchSize ?? config.MS06_TRIP_IMEI_BATCH_SIZE;
    this.tripDailyCacheRetentionDays =
      options.tripDailyCacheRetentionDays ?? config.TRIP_DAILY_CACHE_RETENTION_DAYS;
    this.geofenceChunkDays = options.geofenceChunkDays ?? config.MS06_GEOFENCE_CHUNK_DAYS;
    this.geofenceConcurrency = options.geofenceConcurrency ?? config.MS06_GEOFENCE_CONCURRENCY;
    this.geofenceTimeoutMs = options.geofenceTimeoutMs ?? config.MS06_GEOFENCE_TIMEOUT_MS;
    this.geofenceDetailLimit = options.geofenceDetailLimit ?? config.MS06_GEOFENCE_DETAIL_LIMIT;
    this.geofenceImeiBatchSize =
      options.geofenceImeiBatchSize ?? config.MS06_GEOFENCE_IMEI_BATCH_SIZE;
    this.historyTrackMaxRangeHours =
      options.historyTrackMaxRangeHours ?? config.HISTORY_TRACK_MAX_RANGE_HOURS;
    this.historyTrackPageSize =
      options.historyTrackPageSize ?? config.MS06_HISTORY_TRACK_PAGE_SIZE;
    this.historyTrackMaxPages =
      options.historyTrackMaxPages ?? config.MS06_HISTORY_TRACK_MAX_PAGES;
    this.historyTrackConcurrency =
      options.historyTrackConcurrency ?? config.MS06_HISTORY_TRACK_CONCURRENCY;
    this.historyTrackTimeoutMs =
      options.historyTrackTimeoutMs ?? config.MS06_HISTORY_TRACK_TIMEOUT_MS;
    this.historyTrackMaxRenderPoints =
      options.historyTrackMaxRenderPoints ?? config.HISTORY_TRACK_MAX_RENDER_POINTS;
    this.historyTrackCacheMaxEntries =
      options.historyTrackCacheMaxEntries ?? config.HISTORY_TRACK_CACHE_MAX_ENTRIES;
    this.dvrFilesMaxRangeHours = options.dvrFilesMaxRangeHours ?? 24;
    this.dvrFilesTimeoutMs = options.dvrFilesTimeoutMs ?? config.MS06_HISTORY_TRACK_TIMEOUT_MS;
    this.dvrFilesCacheMaxEntries = options.dvrFilesCacheMaxEntries ?? 15;
    this.timezoneOffsetHours = options.timezoneOffsetHours ?? config.TIMEZONE_OFFSET_HOURS;
    this.lastTripDailyPruneAt = 0;
    this.queryCacheTtlMs = options.queryCacheTtlMs ?? config.QUERY_CACHE_TTL_MS;
    this.queryCacheMaxEntries = options.queryCacheMaxEntries ?? config.QUERY_CACHE_MAX_ENTRIES;
    this.queryCacheMaxTotalAlarms =
      options.queryCacheMaxTotalAlarms ?? config.QUERY_CACHE_MAX_TOTAL_ALARMS;
    this.logger = options.logger || null;

    this.startedAt = new Date();
    this.trackerMap = new Map();
    this.trackerSssidByImei = new Map(); // imei -> encrypted tracker.sssid (internal BFF)
    this.devices = [];
    this.rawAccountGroups = [];
    this.accountGroups = [];
    this.ownerByImei = new Map(); // imei -> { ownerAccounts: string[], primaryOwner: string }
    this.excludedImeis = new Set(); // IMEI yang hanya berada di sub-akun teknis/ignored (mis. ftpadmin)
    this.recentAlarms = [];
    // API-01: Rolling 24h buffer agar polling 15 detik bersifat incremental pasca initial sync
    this.rawAlarms24hMap = new Map(); // alarmKey -> normalizedAlarm
    this.lastFullAlarmSyncAt = 0;
    this.fullReconcileInFlight = false;
    this.incrementalWindowMin =
      options.incrementalWindowMin ?? config.LIVE_INCREMENTAL_WINDOW_MIN;
    this.fullReconcileIntervalMs =
      options.fullReconcileIntervalMs ?? config.LIVE_FULL_RECONCILE_INTERVAL_MS;
    this.historyAlarmTypesFilter =
      options.historyAlarmTypesFilter ?? config.MS06_HISTORY_ALARM_TYPES_FILTER;
    // API-02: Cache OpenAPI LastLocation (dipanggil tiap 2 menit untuk obd_stream/channel)
    this.openApiLastLocIntervalMs =
      options.openApiLastLocIntervalMs ?? config.OPENAPI_LAST_LOC_INTERVAL_MS;
    this.lastOpenApiLocSyncAt = 0;
    this.cachedOpenApiLocMap = new Map();
    // API-03: Single-flight background sync validasi 2 arah
    this.validationImeiBatchSize =
      options.validationImeiBatchSize ?? config.MS06_VALIDATION_IMEI_BATCH_SIZE;
    this.validationSyncInFlight = false;
    // Driver enrichment bertingkat (per-alarm Notification Center / Statistics + fallback live webLoc)
    this.driverByAlarmKey = new Map(); // alarmKey -> { driverName, driverCode, driverPhone }
    this.driverByImei = new Map(); // imei -> { driverName, driverCode, driverPhone }
    this.lastDriverSyncAt = 0;
    this.driverSyncInFlight = false;
    this.seenAlarmKeys = new Set();
    this.alarmMediaSig = new Map(); // alarmKey -> "snap|vid|readyAt|val|notes"
    this.mediaReadyAt = new Map(); // "imei:file" -> ms timestamp
    // PERF-BE-01: Negative cache singkat (15s) mencegah 5x syscall fs.*Sync berulang per alarm belum ter-cache
    this.mediaMissingCheckedAt = new Map(); // "imei:file" -> ms timestamp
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
    this.geofenceQueryCache = new Map(); // key -> { ts, data }
    this.inFlightGeofenceQueries = new Map(); // cacheKey -> Promise<GeofenceReport>
    this.historyTrackCache = new Map(); // key -> { ts, data }
    this.inFlightHistoryTrackQueries = new Map(); // cacheKey -> Promise<HistoryTrackData>
    this.dvrFilesCache = new Map(); // key -> { ts, data }
    this.inFlightDvrFilesQueries = new Map(); // cacheKey -> Promise<MultimediaReportData>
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
    return `${a.media?.snapshotFile || ''}|${a.media?.videoFile || ''}|${a.media?.readyAt || ''}|${a.validation || ''}|${a.notes || ''}|${a.driverName || ''}`;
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
    if (this.driverByAlarmKey.size > activeAlarmKeys.size + 500) {
      for (const k of this.driverByAlarmKey.keys()) {
        if (!activeAlarmKeys.has(k)) this.driverByAlarmKey.delete(k);
      }
    }
    const mediaCutoff = Date.now() - 48 * 3600 * 1000;
    if (this.mediaReadyAt.size > 1000) {
      for (const [k, ts] of this.mediaReadyAt.entries()) {
        if (ts < mediaCutoff) this.mediaReadyAt.delete(k);
      }
    }
  }

  async syncNow({ forceFull = false } = {}) {
    if (this.polling) return;
    this.polling = true;
    try {
      const nowMs = Date.now();
      let membershipChanged = false;
      // 1. Fetch daftar tracker + pohon hierarki pemilik akun (refresh tiap 5 menit, saat pertama kali, atau saat forceFull)
      if (
        forceFull ||
        this.trackerMap.size === 0 ||
        !this.lastTrackersSyncAt ||
        nowMs - this.lastTrackersSyncAt > 5 * 60 * 1000
      ) {
        const prevImeiSet = new Set(this.trackerMap.keys());
        const [trackers, userTree] = await Promise.all([
          this.client.getTrackers(),
          typeof this.client.getSimpleUserTree === 'function'
            ? this.client.getSimpleUserTree().catch((err) => {
                this._log('warn', 'MS06 user hierarchy fallback', { err });
                return null;
              })
            : Promise.resolve(null),
        ]);
        if (userTree) {
          const parsed = parseAccountHierarchy(userTree, {
            ignoredAccounts: config.MS06_IGNORED_OWNER_ACCOUNTS,
          });
          this.rawAccountGroups = parsed.groups;
          this.ownerByImei = parsed.ownerByImei;
          this.excludedImeis = parsed.excludedImeis || new Set();
        }
        const activeTrackers = trackers.filter(
          (t) => !this.excludedImeis.has(String(t.sn_imei_id || '').trim())
        );
        this.trackerMap = new Map(activeTrackers.map((t) => [String(t.sn_imei_id), t]));
        this.lastTrackersSyncAt = Date.now();

        // Bersihkan state lama untuk unit yang sudah dihapus / pindah ke ftpadmin-only
        membershipChanged = prevImeiSet.size !== this.trackerMap.size;
        if (!membershipChanged) {
          for (const k of this.trackerMap.keys()) {
            if (!prevImeiSet.has(k)) {
              membershipChanged = true;
              break;
            }
          }
        }
        if (membershipChanged) {
          for (const [alarmKey, existing] of this.rawAlarms24hMap.entries()) {
            if (!this.trackerMap.has(existing.imei)) {
              this.rawAlarms24hMap.delete(alarmKey);
            }
          }
          for (const imeiKey of this.cachedOpenApiLocMap.keys()) {
            if (!this.trackerMap.has(imeiKey)) {
              this.cachedOpenApiLocMap.delete(imeiKey);
            }
          }
          for (const imeiKey of this.trackerSssidByImei.keys()) {
            if (!this.trackerMap.has(imeiKey)) {
              this.trackerSssidByImei.delete(imeiKey);
            }
          }
          if (this.queryCache) this.queryCache.clear();
          if (this.tripQueryCache) this.tripQueryCache.clear();
          if (this.geofenceQueryCache) this.geofenceQueryCache.clear();
        }
      }

      const imeis = Array.from(this.trackerMap.keys());
      if (imeis.length === 0) {
        this.devices = [];
        this.recentAlarms = [];
        this.accountGroups = [];
        this.rawAlarms24hMap.clear();
        this.lastSyncAt = Date.now();
        this.initialPollDone = true;
        this.emit('fleet_update', {
          syncedAt: new Date(this.lastSyncAt).toISOString(),
          devices: [],
          alarms24h: 0,
          alarmsChanged: true,
        });
        return;
      }

      // 2. API-02: Fetch status realtime Online/Offline dari Web MS06 tiap 15s;
      // OpenAPI /openapi/api/LastLocation hanya dipanggil tiap 2 menit (atau bila webLocs kosong)
      const needOpenApiLocs =
        forceFull ||
        this.cachedOpenApiLocMap.size === 0 ||
        nowMs - this.lastOpenApiLocSyncAt >= this.openApiLastLocIntervalMs;

      const [maybeLastLocs, webLocs] = await Promise.all([
        needOpenApiLocs ? this.client.getLastLocations(imeis) : Promise.resolve(null),
        this.client.getAllWebLastLocations({ onlyOnline: false }).catch((err) => {
          this._log('warn', 'MS06 web last-locations fallback', { err });
          return [];
        }),
      ]);

      let effectiveLastLocs = maybeLastLocs;
      if (!effectiveLastLocs && webLocs.length === 0) {
        effectiveLastLocs = await this.client.getLastLocations(imeis);
      }
      if (Array.isArray(effectiveLastLocs)) {
        this.cachedOpenApiLocMap = new Map(
          effectiveLastLocs.map((l) => [String(l.sn_imei_id), l])
        );
        this.lastOpenApiLocSyncAt = Date.now();
      }
      const locMap = this.cachedOpenApiLocMap;
      const webLocMap = new Map(
        webLocs
          .filter((item) => item?.tracker?.imei)
          .map((item) => [String(item.tracker.imei), item])
      );
      for (const [locImei, item] of webLocMap.entries()) {
        const sssid = String(item?.tracker?.sssid || '').trim();
        if (sssid) {
          this.trackerSssidByImei.set(locImei, sssid);
        }
        const liveDriver = extractDriverMeta(item?.lastLoc, item?.tracker);
        if (liveDriver.driverName) {
          this.driverByImei.set(locImei, liveDriver);
        } else {
          this.driverByImei.delete(locImei);
        }
      }

      // 3. API-01: Incremental polling pasca initial sync 24 jam;
      // Full reconcile 24 jam berkala dipindah ke background non-blocking agar polling 15 detik tidak pernah tertahan di skala 100+ unit
      const now = new Date();
      const cutoff24hMs = now.getTime() - 24 * 3600 * 1000;
      const begin24h = new Date(cutoff24hMs);
      const shouldBlockingFullFetch =
        forceFull || !this.initialPollDone || this.rawAlarms24hMap.size === 0;
      const shouldBackgroundFullReconcile =
        !shouldBlockingFullFetch &&
        now.getTime() - this.lastFullAlarmSyncAt >= this.fullReconcileIntervalMs;

      const fetchBegin = shouldBlockingFullFetch
        ? begin24h
        : new Date(now.getTime() - this.incrementalWindowMin * 60 * 1000);

      const alarmTypesParam = this.historyAlarmTypesFilter ? ALLOWED_ALARM_CODES.join(',') : '';
      const rawAlarms = await this.client.getHistoryAlarms({
        imeis,
        beginDate: fetchBegin,
        endDate: now,
        alarmTypes: alarmTypesParam,
        limit: 0,
      });

      const fetchedNormalized = rawAlarms
        .map((r) => normalizeAlarm(r, this.trackerMap))
        .filter((a) => isAllowedAlarmCategory(a.category) && this.trackerMap.has(a.imei));

      if (shouldBlockingFullFetch) {
        this.rawAlarms24hMap.clear();
        for (const a of fetchedNormalized) {
          this.rawAlarms24hMap.set(a.alarmKey, a);
        }
        this.lastFullAlarmSyncAt = now.getTime();
      } else {
        for (const a of fetchedNormalized) {
          this.rawAlarms24hMap.set(a.alarmKey, a);
        }
        // Pangkas alarm > 24 jam dari buffer rolling
        for (const [k, existing] of this.rawAlarms24hMap.entries()) {
          const ts = new Date(existing.occurredAt).getTime();
          if (Number.isFinite(ts) && ts < cutoff24hMs) {
            this.rawAlarms24hMap.delete(k);
          }
        }
        if (shouldBackgroundFullReconcile) {
          this._scheduleBackgroundFullReconcile({ imeis, alarmTypesParam });
        }
      }

      const normalizedAlarms = Array.from(this.rawAlarms24hMap.values()).sort((a, b) =>
        b.occurredAt.localeCompare(a.occurredAt)
      );

      // 4. API-03: Sinkronisasi 2 arah status validasi & driver per-alarm (blocking hanya saat initial/forceFull; non-blocking di background tiap 60s)
      const needBlockingMetaSync = !this.lastValidationSyncAt || forceFull;
      if (needBlockingMetaSync) {
        await Promise.all([
          this.syncValidationsFromMs06(normalizedAlarms, {
            imeis,
            beginDate: begin24h,
            endDate: now,
          }),
          this.syncDriversFromMs06(normalizedAlarms, {
            imeis,
            beginDate: begin24h,
            endDate: now,
          }),
        ]);
        const doneAt = Date.now();
        this.lastValidationSyncAt = doneAt;
        this.lastDriverSyncAt = doneAt;
      } else {
        const nowSync = Date.now();
        if (nowSync - this.lastValidationSyncAt >= 60 * 1000) {
          this.lastValidationSyncAt = nowSync;
          this._scheduleBackgroundValidationSync(normalizedAlarms, {
            imeis,
            beginDate: begin24h,
            endDate: now,
          });
        }
        if (nowSync - this.lastDriverSyncAt >= 60 * 1000) {
          this.lastDriverSyncAt = nowSync;
          this._scheduleBackgroundDriverSync(normalizedAlarms, {
            imeis,
            beginDate: begin24h,
            endDate: now,
          });
        }
      }

      const mergedAlarms = this.workflowDb
        .mergeAlarms(normalizedAlarms)
        .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));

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
        alarmsChanged: Boolean(forceFull || membershipChanged || shouldBlockingFullFetch),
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

  _pruneGeofenceQueryCache(now = Date.now()) {
    for (const [k, entry] of this.geofenceQueryCache.entries()) {
      if (now - entry.ts >= this.queryCacheTtlMs) {
        this.geofenceQueryCache.delete(k);
      }
    }
    while (this.geofenceQueryCache.size > this.queryCacheMaxEntries) {
      const oldestKey = this.geofenceQueryCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.geofenceQueryCache.delete(oldestKey);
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

  attachDriverMeta(alarm, { allowLiveFallback = true } = {}) {
    if (!alarm) return alarm;
    if (alarm.driverName) return alarm;
    const perAlarm = this.driverByAlarmKey.get(alarm.alarmKey);
    if (perAlarm?.driverName) {
      return {
        ...alarm,
        driverName: perAlarm.driverName,
        driverCode: alarm.driverCode || perAlarm.driverCode || null,
        driverPhone: alarm.driverPhone || perAlarm.driverPhone || null,
      };
    }
    if (allowLiveFallback) {
      const liveDriver = this.driverByImei.get(String(alarm.imei || ''));
      if (liveDriver?.driverName) {
        return {
          ...alarm,
          driverName: liveDriver.driverName,
          driverCode: alarm.driverCode || liveDriver.driverCode || null,
          driverPhone: alarm.driverPhone || liveDriver.driverPhone || null,
        };
      }
    }
    return {
      ...alarm,
      driverName: alarm.driverName ?? null,
    };
  }

  async syncDriversFromMs06(alarms, { imeis, beginDate, endDate }) {
    if (!alarms || alarms.length === 0) return 0;
    if (typeof this.client.getAlarmDriverRecords !== 'function') return 0;
    try {
      const records = await this.client.getAlarmDriverRecords({
        imeis,
        beginDate,
        endDate,
        chunkDays: this.historyChunkDays,
        concurrency: this.historyConcurrency,
        timeoutMs: Math.min(this.historyTimeoutMs, 30000),
        imeiBatchSize: this.validationImeiBatchSize,
      });
      if (!Array.isArray(records) || records.length === 0) return 0;
      const index = buildAlarmDriverIndex(records);
      let matchedCount = 0;
      for (const a of alarms) {
        const hit = matchAlarmDriver(a, index);
        if (hit?.driverName) {
          this.driverByAlarmKey.set(a.alarmKey, {
            driverName: hit.driverName,
            driverCode: hit.driverCode || null,
            driverPhone: hit.driverPhone || null,
          });
          a.driverName = hit.driverName;
          a.driverCode = a.driverCode || hit.driverCode || null;
          a.driverPhone = a.driverPhone || hit.driverPhone || null;
          matchedCount += 1;
        }
      }
      return matchedCount;
    } catch (err) {
      this._log('warn', 'MS06 alarm driver sync failed (non-fatal)', { err });
      return 0;
    }
  }

  _scheduleBackgroundDriverSync(alarms, params) {
    if (this.driverSyncInFlight) return;
    if (typeof this.client.getAlarmDriverRecords !== 'function') return;
    this.driverSyncInFlight = true;
    const snapshotAlarms = alarms.slice();
    Promise.resolve()
      .then(() => this.syncDriversFromMs06(snapshotAlarms, params))
      .then((matched) => {
        if (matched > 0 && this.recentAlarms.length > 0) {
          let changed = false;
          this.recentAlarms = this.recentAlarms.map((a) => {
            const enriched = this.attachDriverMeta(a);
            if (enriched.driverName !== a.driverName) {
              changed = true;
              this.alarmMediaSig.set(enriched.alarmKey, this._buildAlarmSig(enriched));
            }
            return enriched;
          });
          if (changed) {
            this.emit('alarm_updated', {
              bulk: true,
              source: 'driver_sync',
              matched,
            });
          }
        }
      })
      .catch((err) => {
        this._log('warn', 'Background driver sync failed', { err });
      })
      .finally(() => {
        this.driverSyncInFlight = false;
      });
  }

  _scheduleBackgroundFullReconcile({ imeis, alarmTypesParam }) {
    if (this.fullReconcileInFlight || !Array.isArray(imeis) || imeis.length === 0) return;
    this.fullReconcileInFlight = true;
    const startedAtMs = Date.now();
    this.lastFullAlarmSyncAt = startedAtMs;
    const beginDate = new Date(startedAtMs - 24 * 3600 * 1000);
    const endDate = new Date(startedAtMs);

    Promise.resolve()
      .then(() =>
        this.client.getHistoryAlarms({
          imeis,
          beginDate,
          endDate,
          alarmTypes: alarmTypesParam,
          limit: 0,
        })
      )
      .then((rawAlarms) => {
        if (!Array.isArray(rawAlarms)) return;
        const nowMs = Date.now();
        const cutoff24hMs = nowMs - 24 * 3600 * 1000;
        const fetched = rawAlarms
          .map((r) => normalizeAlarm(r, this.trackerMap))
          .filter((a) => isAllowedAlarmCategory(a.category) && this.trackerMap.has(a.imei));

        const fetchedKeys = new Set();
        let mapChanged = false;
        for (const a of fetched) {
          fetchedKeys.add(a.alarmKey);
          const prev = this.rawAlarms24hMap.get(a.alarmKey);
          if (
            !prev ||
            prev.media?.snapshotFile !== a.media?.snapshotFile ||
            prev.media?.videoFile !== a.media?.videoFile
          ) {
            mapChanged = true;
          }
          this.rawAlarms24hMap.set(a.alarmKey, a);
        }

        // Pertahankan alarm ultra-baru yang tiba setelah beginDate background reconcile, pangkas yang > 24 jam atau terhapus di MS06
        for (const [k, existing] of this.rawAlarms24hMap.entries()) {
          const ts = new Date(existing.occurredAt).getTime();
          if (Number.isFinite(ts) && ts < cutoff24hMs) {
            this.rawAlarms24hMap.delete(k);
            mapChanged = true;
            continue;
          }
          if (
            !fetchedKeys.has(k) &&
            Number.isFinite(ts) &&
            ts <= startedAtMs - 60 * 1000
          ) {
            this.rawAlarms24hMap.delete(k);
            mapChanged = true;
          }
        }

        if (!mapChanged) return;

        const normalizedAlarms = Array.from(this.rawAlarms24hMap.values()).sort((a, b) =>
          b.occurredAt.localeCompare(a.occurredAt)
        );
        const mergedAlarms = this.workflowDb
          .mergeAlarms(normalizedAlarms)
          .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));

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
          if (!this.seenAlarmKeys.has(a.alarmKey)) {
            this.seenAlarmKeys.add(a.alarmKey);
            this.alarmMediaSig.set(a.alarmKey, this._buildAlarmSig(a));
          }
        }

        this.recentAlarms = mergedAlarms;
        this.devices = this.devices.map((d) => ({
          ...d,
          alarms24h: totalCountByImei.get(d.imei) || 0,
          openAlarms24h: openCountByImei.get(d.imei) || 0,
          latestAlarm: latestAlarmByImei.get(d.imei) || null,
        }));
        this._pruneMemoryMaps(mergedAlarms);
        this.emit('alarm_updated', {
          bulk: true,
          source: 'full_reconcile',
          total: mergedAlarms.length,
        });
      })
      .catch((err) => {
        this._log('warn', 'MS06 background full reconcile failed (non-fatal)', { err });
      })
      .finally(() => {
        this.fullReconcileInFlight = false;
      });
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
        .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));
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
        .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));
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

        await Promise.all([
          this.syncValidationsFromMs06(normalized, {
            imeis: targetImeis,
            beginDate: fromDate,
            endDate: toDate,
          }),
          this.syncDriversFromMs06(normalized, {
            imeis: targetImeis,
            beginDate: fromDate,
            endDate: toDate,
          }),
        ]);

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
      .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));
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

    const periodDurationSec = Math.max(0, Math.round((toDate.getTime() - fromDate.getTime()) / 1000));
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
          parkedOnlyCount: 0,
          tripCount: 0,
          totalMileageKm: 0,
          periodDurationSec,
          drivingDurationSec: 0,
          drivingDuration: '00:00:00',
          parkingDurationSec: 0,
          parkingDuration: '00:00:00',
          utilizationPct: 0,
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
        const startedAt = Date.now();

        // Index perangkat berdasarkan trackerName (case-insensitive) & IMEI
        const deviceByName = new Map();
        const deviceByImei = new Map();
        for (const d of this.devices) {
          if (d.imei) deviceByImei.set(String(d.imei), d);
          if (d.trackerName) deviceByName.set(String(d.trackerName).trim().toLowerCase(), d);
        }
        for (const [trImei, tr] of this.trackerMap.entries()) {
          if (!deviceByImei.has(trImei)) {
            const name = String(tr?.tracker_name || '').trim();
            if (name && !deviceByName.has(name.toLowerCase())) {
              deviceByName.set(name.toLowerCase(), {
                imei: trImei,
                trackerName: name,
                trackerType: tr?.tracker_type_name || 'MD600',
                online: false,
              });
            }
          }
        }

        const supportsDailyCache =
          this.workflowDb &&
          typeof this.workflowDb.getTripDailyCache === 'function' &&
          typeof this.workflowDb.upsertTripDailyCache === 'function';
        const cacheUserId = String(this.client?.userId || 'default').trim().toLowerCase();

        let rawReport;
        let cachedDayCount = 0;
        let fetchedDayCount = 0;
        let liveWindowCount = 0;

        if (supportsDailyCache) {
          const { completedDays, liveWindows } = decomposeRangeByCompletedDays(
            fromDate,
            toDate,
            this.timezoneOffsetHours,
            Date.now()
          );
          liveWindowCount = liveWindows.length;
          const allChunks = [];

          if (completedDays.length > 0) {
            const dayYmds = completedDays.map((d) => d.dayYmd);
            const cachedMap = this.workflowDb.getTripDailyCache(cacheUserId, dayYmds, targetImeis);
            const missingDayTasks = [];

            for (const day of completedDays) {
              const cachedByDevice = [];
              const missingImeis = [];
              for (const targetImei of targetImeis) {
                const hit = cachedMap.get(`${day.dayYmd}|${targetImei}`);
                if (hit) {
                  if (hit.tripCount > 0) {
                    const dev = deviceByImei.get(targetImei);
                    cachedByDevice.push({
                      monitorObject: dev?.trackerName || hit.trackerName || targetImei,
                      tripCount: hit.tripCount,
                      totalMileageKm: hit.totalMileageKm,
                      drivingDurationSec: hit.drivingDurationSec,
                      drivingDuration: formatSecondsToHms(hit.drivingDurationSec),
                      avgSpeedKmh: hit.avgSpeedKmh,
                      maxSpeedKmh: hit.maxSpeedKmh,
                    });
                  }
                } else {
                  missingImeis.push(targetImei);
                }
              }

              if (cachedByDevice.length > 0) {
                allChunks.push({ sum: null, byDevice: cachedByDevice });
              }
              if (missingImeis.length === 0) {
                cachedDayCount += 1;
              } else {
                missingDayTasks.push({ day, missingImeis });
              }
            }

            if (missingDayTasks.length > 0) {
              fetchedDayCount = missingDayTasks.length;
              const fetchedDayChunks = await runWithConcurrency(
                missingDayTasks,
                this.tripConcurrency,
                async ({ day, missingImeis }) => {
                  const dayReport = await this.client.getTripReport({
                    imeis: missingImeis,
                    beginDate: day.beginDate,
                    endDate: day.endDate,
                    chunkDays: 1,
                    concurrency: 1,
                    timeoutMs: this.tripTimeoutMs,
                    detailLimit: this.tripDetailLimit,
                    imeiBatchSize: this.tripImeiBatchSize,
                  });

                  const hitByImei = new Map();
                  for (const row of dayReport.byDevice || []) {
                    const dev = deviceByName.get(String(row.monitorObject || '').trim().toLowerCase());
                    if (dev?.imei) {
                      hitByImei.set(String(dev.imei), row);
                    }
                  }
                  const rowsToSave = missingImeis.map((im) => {
                    const dev = deviceByImei.get(im);
                    const tr = this.trackerMap.get(im);
                    const row = hitByImei.get(im);
                    return {
                      dayYmd: day.dayYmd,
                      imei: im,
                      trackerName: dev?.trackerName || tr?.tracker_name || row?.monitorObject || '',
                      tripCount: row ? row.tripCount : 0,
                      totalMileageKm: row ? row.totalMileageKm : 0,
                      drivingDurationSec: row ? row.drivingDurationSec : 0,
                      avgSpeedKmh: row ? row.avgSpeedKmh : 0,
                      maxSpeedKmh: row ? row.maxSpeedKmh : 0,
                    };
                  });
                  try {
                    this.workflowDb.upsertTripDailyCache(cacheUserId, rowsToSave);
                  } catch (err) {
                    this._log('warn', 'Failed to persist trip_daily_cache', { err });
                  }

                  return { sum: dayReport.summary, byDevice: dayReport.byDevice || [] };
                }
              );
              for (const ch of fetchedDayChunks) {
                allChunks.push(ch);
              }

              if (
                typeof this.workflowDb.pruneTripDailyCache === 'function' &&
                Date.now() - this.lastTripDailyPruneAt >= 6 * 3600 * 1000
              ) {
                this.lastTripDailyPruneAt = Date.now();
                try {
                  this.workflowDb.pruneTripDailyCache(this.tripDailyCacheRetentionDays);
                } catch (_) {}
              }
            }
          }

          if (liveWindows.length > 0) {
            const liveChunks = await runWithConcurrency(
              liveWindows,
              this.tripConcurrency,
              async (win) => {
                const rep = await this.client.getTripReport({
                  imeis: targetImeis,
                  beginDate: win.beginDate,
                  endDate: win.endDate,
                  chunkDays: this.tripChunkDays,
                  concurrency: this.tripConcurrency,
                  timeoutMs: this.tripTimeoutMs,
                  detailLimit: this.tripDetailLimit,
                  imeiBatchSize: this.tripImeiBatchSize,
                });
                return { sum: rep.summary, byDevice: rep.byDevice || [] };
              }
            );
            for (const ch of liveChunks) {
              allChunks.push(ch);
            }
          }

          rawReport = mergeTripReportChunks(allChunks);
        } else {
          rawReport = await this.client.getTripReport({
            imeis: targetImeis,
            beginDate: fromDate,
            endDate: toDate,
            chunkDays: this.tripChunkDays,
            concurrency: this.tripConcurrency,
            timeoutMs: this.tripTimeoutMs,
            detailLimit: this.tripDetailLimit,
            imeiBatchSize: this.tripImeiBatchSize,
          });
        }

        const seenImeis = new Set();
        const seenNames = new Set();
        const byDevice = (rawReport.byDevice || []).map((row) => {
          const normName = String(row.monitorObject || '').trim().toLowerCase();
          const dev = deviceByName.get(normName) || null;
          const resolvedImei = dev?.imei || '';
          if (resolvedImei) seenImeis.add(resolvedImei);
          if (normName) seenNames.add(normName);
          const ownerMeta = resolvedImei ? this.ownerByImei.get(resolvedImei) : null;
          const drivingSec = Math.max(0, Number(row.drivingDurationSec) || 0);
          const parkingDurationSec = Math.max(0, periodDurationSec - drivingSec);
          const utilizationPct =
            periodDurationSec > 0
              ? Number(Math.min(100, (drivingSec / periodDurationSec) * 100).toFixed(1))
              : 0;
          return {
            imei: resolvedImei,
            trackerName: dev?.trackerName || row.monitorObject,
            trackerType: dev?.trackerType || 'MD600',
            online: Boolean(dev?.online),
            ownerAccounts: dev?.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
            primaryOwner: dev?.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
            tripCount: row.tripCount,
            totalMileageKm: row.totalMileageKm,
            drivingDurationSec: drivingSec,
            drivingDuration: row.drivingDuration,
            parkingDurationSec,
            parkingDuration: formatSecondsToHms(parkingDurationSec),
            utilizationPct,
            avgSpeedKmh: row.avgSpeedKmh,
            maxSpeedKmh: row.maxSpeedKmh,
          };
        });

        // Sertakan unit di cakupan query yang tidak memiliki trip (00:00:00 driving) jika:
        // 1) sedang Online, ATAU
        // 2) sempat terlihat/melapor (lastSeenAt) di dalam rentang [from, to] (tahan blank spot sinyal).
        // Unit yang benar-benar offline di luar periode (mis. workshop/mati berhari-hari) tetap tidak disertakan.
        const fromMs = fromDate.getTime();
        const toMs = toDate.getTime();
        let parkedOnlyCount = 0;
        for (const targetImei of targetImeis) {
          if (seenImeis.has(targetImei)) continue;
          const dev = deviceByImei.get(targetImei);
          if (!dev) continue;
          const lastSeenMs = dev.lastSeenAt ? new Date(dev.lastSeenAt).getTime() : NaN;
          const seenInPeriod =
            Number.isFinite(lastSeenMs) && lastSeenMs >= fromMs && lastSeenMs <= toMs;
          if (!dev.online && !seenInPeriod) continue;
          const normDevName = String(dev.trackerName || '').trim().toLowerCase();
          if (normDevName && seenNames.has(normDevName)) continue;
          seenImeis.add(targetImei);
          if (normDevName) seenNames.add(normDevName);
          const ownerMeta = this.ownerByImei.get(targetImei) || null;
          parkedOnlyCount += 1;
          byDevice.push({
            imei: targetImei,
            trackerName: dev.trackerName || `MDVR-${targetImei.slice(-4)}`,
            trackerType: dev.trackerType || 'MD600',
            online: Boolean(dev.online),
            ownerAccounts: dev.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
            primaryOwner: dev.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
            tripCount: 0,
            totalMileageKm: 0,
            drivingDurationSec: 0,
            drivingDuration: '00:00:00',
            parkingDurationSec: periodDurationSec,
            parkingDuration: formatSecondsToHms(periodDurationSec),
            utilizationPct: 0,
            avgSpeedKmh: 0,
            maxSpeedKmh: 0,
          });
        }

        byDevice.sort(
          (a, b) =>
            b.totalMileageKm - a.totalMileageKm ||
            b.tripCount - a.tripCount ||
            a.trackerName.localeCompare(b.trackerName)
        );

        const totalParkingDurationSec = byDevice.reduce((acc, d) => acc + d.parkingDurationSec, 0);
        const totalPossibleSec = byDevice.length * periodDurationSec;
        const fleetDrivingSec = Math.max(0, Number(rawReport.summary?.drivingDurationSec) || 0);
        const fleetUtilizationPct =
          totalPossibleSec > 0
            ? Number(Math.min(100, (fleetDrivingSec / totalPossibleSec) * 100).toFixed(1))
            : 0;

        const result = {
          range: {
            from: fromDate.toISOString(),
            to: toDate.toISOString(),
            chunkCount: rawReport.chunkCount || 1,
          },
          summary: {
            ...rawReport.summary,
            parkedOnlyCount,
            periodDurationSec,
            parkingDurationSec: totalParkingDurationSec,
            parkingDuration: formatSecondsToHms(totalParkingDurationSec),
            utilizationPct: fleetUtilizationPct,
          },
          byDevice,
        };

        this._log('info', 'Trip report fetched', {
          durationMs: Date.now() - startedAt,
          imeiCount: targetImeis.length,
          cachedDays: cachedDayCount,
          fetchedDays: fetchedDayCount,
          liveWindows: liveWindowCount,
          activeDevices: byDevice.length,
          tripCount: result.summary.tripCount,
        });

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

  async fetchGeofenceReportForRange({ from, to, imei, owner, areaName } = {}) {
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

    const emptyBase = {
      range: {
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        chunkCount: 0,
      },
      summary: {
        activeDeviceCount: 0,
        areaCount: 0,
        totalEntriesExits: 0,
        totalStopDurationSec: 0,
        totalStopDuration: '00:00:00',
      },
      areaOptions: [],
      byArea: [],
      byDeviceArea: [],
      events: [],
    };

    if (targetImeis.length === 0) {
      return emptyBase;
    }

    const cacheKey = `${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}|${owner || 'ALL'}|${imei || 'ALL'}`;
    let baseData = null;
    const cached = this.geofenceQueryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.queryCacheTtlMs) {
      baseData = cached.data;
    } else {
      let inflight = this.inFlightGeofenceQueries.get(cacheKey);
      if (!inflight) {
        inflight = (async () => {
          const startedAt = Date.now();
          const rawReport = await this.client.getGeofenceReport({
            imeis: targetImeis,
            beginDate: fromDate,
            endDate: toDate,
            account: this.client?.userId || '',
            chunkDays: this.geofenceChunkDays,
            concurrency: this.geofenceConcurrency,
            timeoutMs: this.geofenceTimeoutMs,
            detailLimit: this.geofenceDetailLimit,
            imeiBatchSize: this.geofenceImeiBatchSize,
          });

          const deviceByName = new Map();
          for (const d of this.devices) {
            if (d.trackerName) deviceByName.set(String(d.trackerName).trim().toLowerCase(), d);
          }
          for (const [trImei, tr] of this.trackerMap.entries()) {
            const name = String(tr?.tracker_name || '').trim();
            if (name && !deviceByName.has(name.toLowerCase())) {
              deviceByName.set(name.toLowerCase(), {
                imei: trImei,
                trackerName: name,
                trackerType: tr?.tracker_type_name || 'MD600',
                online: false,
              });
            }
          }

          const enrichUnit = (monitorObject) => {
            const dev = deviceByName.get(String(monitorObject || '').trim().toLowerCase()) || null;
            const resolvedImei = dev?.imei || '';
            const ownerMeta = resolvedImei ? this.ownerByImei.get(resolvedImei) : null;
            return {
              imei: resolvedImei,
              trackerName: dev?.trackerName || monitorObject,
              online: Boolean(dev?.online),
              ownerAccounts: dev?.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
              primaryOwner: dev?.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
            };
          };

          const byDeviceArea = (rawReport.byDeviceArea || []).map((row) => ({
            ...enrichUnit(row.monitorObject),
            areaName: row.areaName,
            areaType: row.areaType,
            entryExitCount: row.entryExitCount,
            stopDurationSec: row.stopDurationSec,
            stopDuration: row.stopDuration,
          }));

          const events = (rawReport.events || []).map((ev) => ({
            ...enrichUnit(ev.monitorObject),
            areaName: ev.areaName,
            areaType: ev.areaType,
            inTime: ev.inTime,
            outTime: ev.outTime,
            stopDurationSec: ev.stopDurationSec,
            stopDuration: ev.stopDuration,
            startAddress: ev.startAddress,
            stopAddress: ev.stopAddress,
          }));

          const byArea = rawReport.byArea || [];
          const areaOptions = byArea.map((a) => ({
            areaName: a.areaName,
            areaType: a.areaType,
            entryExitCount: a.entryExitCount,
          }));

          const built = {
            range: {
              from: fromDate.toISOString(),
              to: toDate.toISOString(),
              chunkCount: rawReport.chunkCount || 1,
            },
            summary: rawReport.summary,
            areaOptions,
            byArea,
            byDeviceArea,
            events,
          };

          this._log('info', 'Geofence report fetched', {
            durationMs: Date.now() - startedAt,
            imeiCount: targetImeis.length,
            chunkCount: built.range.chunkCount,
            activeDevices: built.summary.activeDeviceCount,
            areaCount: built.summary.areaCount,
            totalEntriesExits: built.summary.totalEntriesExits,
          });

          this.geofenceQueryCache.delete(cacheKey);
          this.geofenceQueryCache.set(cacheKey, { ts: Date.now(), data: built });
          this._pruneGeofenceQueryCache();
          return built;
        })().finally(() => {
          this.inFlightGeofenceQueries.delete(cacheKey);
        });
        this.inFlightGeofenceQueries.set(cacheKey, inflight);
      }
      baseData = await inflight;
    }

    const cleanArea = String(areaName || '').trim().toLowerCase();
    if (!cleanArea) {
      return baseData;
    }

    // Filter area secara instan dari hasil cache tanpa memanggil ulang MS06
    const filteredByArea = baseData.byArea.filter(
      (a) => a.areaName.toLowerCase() === cleanArea
    );
    const filteredByDeviceArea = baseData.byDeviceArea.filter(
      (r) => r.areaName.toLowerCase() === cleanArea
    );
    const filteredEvents = baseData.events.filter(
      (e) => e.areaName.toLowerCase() === cleanArea
    );
    const activeSet = new Set(
      filteredByDeviceArea
        .filter((r) => r.entryExitCount > 0)
        .map((r) => (r.imei || r.trackerName).toLowerCase())
    );
    const totalEntriesExits = filteredByDeviceArea.reduce((s, r) => s + r.entryExitCount, 0);
    const totalStopDurationSec = filteredByDeviceArea.reduce((s, r) => s + r.stopDurationSec, 0);

    return {
      range: baseData.range,
      summary: {
        activeDeviceCount: activeSet.size,
        areaCount: filteredByArea.length,
        totalEntriesExits,
        totalStopDurationSec,
        totalStopDuration: formatSecondsToHms(totalStopDurationSec),
      },
      areaOptions: baseData.areaOptions,
      byArea: filteredByArea,
      byDeviceArea: filteredByDeviceArea,
      events: filteredEvents,
    };
  }

  _pruneHistoryTrackCache() {
    const now = Date.now();
    for (const [k, v] of this.historyTrackCache.entries()) {
      if (now - v.ts > this.queryCacheTtlMs) {
        this.historyTrackCache.delete(k);
      }
    }
    while (this.historyTrackCache.size > this.historyTrackCacheMaxEntries) {
      const oldestKey = this.historyTrackCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.historyTrackCache.delete(oldestKey);
    }
  }

  _pruneDvrFilesCache() {
    const now = Date.now();
    for (const [k, v] of this.dvrFilesCache.entries()) {
      if (now - v.ts > this.queryCacheTtlMs) {
        this.dvrFilesCache.delete(k);
      }
    }
    while (this.dvrFilesCache.size > this.dvrFilesCacheMaxEntries) {
      const oldestKey = this.dvrFilesCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.dvrFilesCache.delete(oldestKey);
    }
  }

  async resolveTrackerSssid(imei) {
    const cleanImei = String(imei || '').trim();
    if (!cleanImei) return '';
    const cached = this.trackerSssidByImei.get(cleanImei);
    if (cached) return cached;

    if (typeof this.client.getAllWebLastLocations === 'function') {
      const webLocs = await this.client.getAllWebLastLocations({ onlyOnline: false });
      for (const item of Array.isArray(webLocs) ? webLocs : []) {
        const locImei = String(item?.tracker?.imei || '').trim();
        const sssid = String(item?.tracker?.sssid || '').trim();
        if (locImei && sssid) {
          this.trackerSssidByImei.set(locImei, sssid);
        }
      }
    }
    return this.trackerSssidByImei.get(cleanImei) || '';
  }

  async fetchHistoryTrack({ imei, from, to } = {}) {
    const cleanImei = String(imei || '').trim();
    if (!cleanImei) {
      const err = new Error('Pilih satu unit terlebih dahulu untuk memuat Tracking History.');
      err.statusCode = 400;
      throw err;
    }
    if (this.trackerMap.size > 0 && !this.trackerMap.has(cleanImei)) {
      const err = new Error('Unit tidak terdaftar pada akun Anda.');
      err.statusCode = 403;
      throw err;
    }

    const fromDate = from ? new Date(from) : new Date(Date.now() - 6 * 3600 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      const err = new Error('Format parameter tanggal from/to tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    if (fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Waktu mulai (from) tidak boleh lebih besar dari waktu selesai (to).');
      err.statusCode = 400;
      throw err;
    }

    const maxRangeMs = this.historyTrackMaxRangeHours * 3600 * 1000 + 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxRangeMs) {
      const err = new Error(
        `Rentang Tracking History maksimal adalah ${this.historyTrackMaxRangeHours} jam. Silakan perkecil rentang waktu.`
      );
      err.statusCode = 400;
      throw err;
    }

    const cacheKey = `${cleanImei}|${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}`;
    const cached = this.historyTrackCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.queryCacheTtlMs) {
      return cached.data;
    }

    let inflight = this.inFlightHistoryTrackQueries.get(cacheKey);
    if (!inflight) {
      inflight = (async () => {
        const startedAt = Date.now();
        const trackerSssid = await this.resolveTrackerSssid(cleanImei);
        if (!trackerSssid) {
          const err = new Error(
            'Identifier lokasi rute untuk unit ini tidak tersedia di server. Coba sinkronkan ulang data armada.'
          );
          err.statusCode = 404;
          throw err;
        }

        const dev = this.devices.find((d) => d.imei === cleanImei) || null;
        const tracker = this.trackerMap.get(cleanImei) || null;
        const ownerMeta = this.ownerByImei.get(cleanImei) || null;
        const trackerName =
          dev?.trackerName || tracker?.tracker_name || `MDVR-${cleanImei.slice(-4)}`;

        const rawResult = await this.client.getHistoryTrack({
          trackerSssid,
          beginDate: fromDate,
          endDate: toDate,
          pageSize: this.historyTrackPageSize,
          maxPages: this.historyTrackMaxPages,
          concurrency: this.historyTrackConcurrency,
          timeoutMs: this.historyTrackTimeoutMs,
        });

        const parsed = parseHistoryTrackPayload(rawResult.rawItems, {
          imei: cleanImei,
          trackerName,
          totalRawRecords: rawResult.totalRawRecords,
          pageCount: rawResult.pageCount,
          truncated: rawResult.truncated,
          maxRenderPoints: this.historyTrackMaxRenderPoints,
        });

        const built = {
          range: {
            from: fromDate.toISOString(),
            to: toDate.toISOString(),
            maxRangeHours: this.historyTrackMaxRangeHours,
          },
          device: {
            imei: cleanImei,
            trackerName,
            trackerType: dev?.trackerType || tracker?.tracker_type_name || 'MD600',
            online: Boolean(dev?.online),
            ownerAccounts: dev?.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
            primaryOwner: dev?.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
          },
          summary: parsed.summary,
          points: parsed.points,
          stops: parsed.stops,
          alarmPins: parsed.alarmPins,
        };

        this._log('info', 'History track fetched', {
          durationMs: Date.now() - startedAt,
          imei: cleanImei,
          trackerName,
          points: built.summary.totalPoints,
          rawRecords: built.summary.rawRecords,
          stops: built.summary.stopCount,
          alarms: built.summary.alarmCount,
          pageCount: built.summary.pageCount,
          truncated: built.summary.truncated,
        });

        this.historyTrackCache.delete(cacheKey);
        this.historyTrackCache.set(cacheKey, { ts: Date.now(), data: built });
        this._pruneHistoryTrackCache();
        return built;
      })().finally(() => {
        this.inFlightHistoryTrackQueries.delete(cacheKey);
      });
      this.inFlightHistoryTrackQueries.set(cacheKey, inflight);
    }

    return inflight;
  }

  async fetchDvrFiles({ imei, from, to } = {}) {
    const cleanImei = String(imei || '').trim();
    if (!cleanImei) {
      const err = new Error('Pilih satu unit terlebih dahulu untuk memuat Multimedia Report.');
      err.statusCode = 400;
      throw err;
    }
    if (this.trackerMap.size > 0 && !this.trackerMap.has(cleanImei)) {
      const err = new Error('Unit tidak terdaftar pada akun Anda.');
      err.statusCode = 403;
      throw err;
    }

    const fromDate = from ? new Date(from) : new Date(Date.now() - 24 * 3600 * 1000);
    const toDate = to ? new Date(to) : new Date();
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      const err = new Error('Format parameter tanggal from/to tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    if (fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Waktu mulai (from) tidak boleh lebih besar dari waktu selesai (to).');
      err.statusCode = 400;
      throw err;
    }

    const maxRangeMs = this.dvrFilesMaxRangeHours * 3600 * 1000 + 60 * 1000;
    if (toDate.getTime() - fromDate.getTime() > maxRangeMs) {
      const err = new Error(
        `Rentang Multimedia Report maksimal adalah 1 hari (${this.dvrFilesMaxRangeHours} jam) per unit. Silakan perkecil rentang waktu.`
      );
      err.statusCode = 400;
      throw err;
    }

    const cacheKey = `${cleanImei}|${fromDate.toISOString().slice(0, 16)}|${toDate.toISOString().slice(0, 16)}`;
    const cached = this.dvrFilesCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.queryCacheTtlMs) {
      return cached.data;
    }

    let inflight = this.inFlightDvrFilesQueries.get(cacheKey);
    if (!inflight) {
      inflight = (async () => {
        const startedAt = Date.now();
        const trackerSssid = await this.resolveTrackerSssid(cleanImei);
        if (!trackerSssid) {
          const err = new Error(
            'Identifier unit untuk DVR Files belum tersedia di server. Coba sinkronkan ulang data armada.'
          );
          err.statusCode = 404;
          throw err;
        }

        const dev = this.devices.find((d) => d.imei === cleanImei) || null;
        const tracker = this.trackerMap.get(cleanImei) || null;
        const ownerMeta = this.ownerByImei.get(cleanImei) || null;
        const trackerName =
          dev?.trackerName || tracker?.tracker_name || `MDVR-${cleanImei.slice(-4)}`;
        const chCount = Math.max(4, Math.min(8, Number(dev?.videoChannelCount) || 4));
        const channels = Array.from({ length: chCount }, (_, i) => i + 1);

        const raw = await this.client.getDvrFiles({
          trackerSssid,
          beginDate: fromDate,
          endDate: toDate,
          channels,
          timeoutMs: this.dvrFilesTimeoutMs,
        });

        const parsed = parseDvrFilesPayload(raw.videoItems, raw.imageItems, {
          imei: cleanImei,
          trackerName,
        });

        const built = {
          range: {
            from: fromDate.toISOString(),
            to: toDate.toISOString(),
            maxRangeHours: this.dvrFilesMaxRangeHours,
          },
          device: {
            imei: cleanImei,
            trackerName,
            trackerType: dev?.trackerType || tracker?.tracker_type_name || 'MD600',
            online: Boolean(dev?.online),
            ownerAccounts: dev?.ownerAccounts || (ownerMeta ? ownerMeta.ownerAccounts : []),
            primaryOwner: dev?.primaryOwner || (ownerMeta ? ownerMeta.primaryOwner : ''),
          },
          summary: parsed.summary,
          files: parsed.files,
        };

        this._log('info', 'DVR multimedia files fetched', {
          durationMs: Date.now() - startedAt,
          imei: cleanImei,
          trackerName,
          totalFiles: built.summary.totalFiles,
          videoCount: built.summary.videoCount,
          imageCount: built.summary.imageCount,
        });

        this.dvrFilesCache.delete(cacheKey);
        this.dvrFilesCache.set(cacheKey, { ts: Date.now(), data: built });
        this._pruneDvrFilesCache();
        return built;
      })().finally(() => {
        this.inFlightDvrFilesQueries.delete(cacheKey);
      });
      this.inFlightDvrFilesQueries.set(cacheKey, inflight);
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
        imeiBatchSize: this.validationImeiBatchSize,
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

  _scheduleBackgroundValidationSync(alarms, rangeOpts) {
    if (this.validationSyncInFlight) return;
    this.validationSyncInFlight = true;
    this.syncValidationsFromMs06(alarms, rangeOpts)
      .then((syncedCount) => {
        if (syncedCount > 0) {
          this.refreshWorkflowState();
          this.emit('alarm_updated', { bulk: true, source: 'ms06_sync', syncedCount });
        }
      })
      .catch((err) => {
        this._log('warn', 'Background MS06 validation sync failed', { err });
      })
      .finally(() => {
        this.validationSyncInFlight = false;
      });
  }

  attachMediaReadyMeta(alarm) {
    if (!alarm || !alarm.media || !alarm.media.snapshotFile) return alarm;
    const imei = String(alarm.imei || '').replace(/[^0-9A-Za-z_-]/g, '');
    const file = path.basename(alarm.media.snapshotFile);
    const cacheKey = `${imei}:${file}`;
    let readyAt = this.mediaReadyAt.get(cacheKey) || null;
    if (!readyAt) {
      // PERF-BE-01: Negative cache 15 detik untuk menghindari 5x syscall fs.*Sync berulang per alarm belum ter-cache
      const now = Date.now();
      const lastMiss = this.mediaMissingCheckedAt.get(cacheKey) || 0;
      if (now - lastMiss >= 15_000) {
        const ext = path.extname(file).toLowerCase();
        const cachedPath = path.join(this.mediaCacheDir, imei, file);
        if (isValidCachedImageFile(cachedPath, ext)) {
          try {
            readyAt = Math.floor(fs.statSync(cachedPath).mtimeMs);
            this.mediaReadyAt.set(cacheKey, readyAt);
            this.mediaMissingCheckedAt.delete(cacheKey);
          } catch (_) {}
        } else {
          this.mediaMissingCheckedAt.set(cacheKey, now);
          if (this.mediaMissingCheckedAt.size > 5000) {
            this.mediaMissingCheckedAt.clear();
          }
        }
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
    this.mediaMissingCheckedAt.delete(cacheKey);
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

  // ARCH-01: Enkapsulasi refresh state workflow agar route tidak memutasi recentAlarms secara langsung
  refreshWorkflowState() {
    this.recentAlarms = this.workflowDb
      .mergeAlarms(this.recentAlarms)
      .map((a) => this.attachDriverMeta(this.attachOwnerMeta(this.attachMediaReadyMeta(a))));
    return this.recentAlarms;
  }

  findAlarmByKey(alarmKey) {
    const found = this.recentAlarms.find((a) => a.alarmKey === alarmKey);
    if (found) {
      return this.attachDriverMeta(
        this.attachOwnerMeta(this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([found])[0]))
      );
    }
    for (const entry of this.queryCache.values()) {
      const match = entry.data.find((a) => a.alarmKey === alarmKey);
      if (match) {
        return this.attachDriverMeta(
          this.attachOwnerMeta(this.attachMediaReadyMeta(this.workflowDb.mergeAlarms([match])[0]))
        );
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
  decomposeRangeByCompletedDays,
};
