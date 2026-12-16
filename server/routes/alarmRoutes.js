'use strict';

const { sendJson, readJsonBody, safeDecodeURIComponent } = require('../httpUtils');
const { computeFatigueEscalations, matchesValidationFilter } = require('../reportsEngine');

function createAlarmRoutes({
  config,
  sessionManager,
  mediaTranscoder,
  customMapEngine,
  sessionActionRateLimiter,
  logger,
}) {
  return async function handleAlarmRoutes({ req, res, urlObj, pathname, session, scopedDb, bridge, sseClients }) {
    const refreshBridgeWorkflow = () => {
      if (typeof bridge.refreshWorkflowState === 'function') {
        bridge.refreshWorkflowState();
      } else {
        bridge.recentAlarms = bridge.workflowDb
          .mergeAlarms(bridge.recentAlarms)
          .map((a) => bridge.attachMediaReadyMeta(a));
      }
    };

    // --- HEALTH (SEC-09: hanya data scoped akun ini, tanpa localIps / statistik lintas akun) ---
    if (req.method === 'GET' && pathname === '/api/health') {
      const onlineCount = bridge.devices.filter((d) => d.online).length;
      const openAlarms = bridge.recentAlarms.filter((a) => a.status === 'open').length;
      const mem = process.memoryUsage();
      sendJson(
        res,
        200,
        {
          status: bridge.lastError ? 'degraded' : 'ok',
          user: sessionManager.getPublicUser(session, bridge.devices.length),
          uptimeSec: Math.floor(process.uptime()),
          lastSyncAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          lastError: bridge.lastError ? 'Sinkronisasi upstream mengalami kendala sementara.' : null,
          pollIntervalMs: config.POLL_INTERVAL_MS,
          sseSubscribers: sseClients.size,
          stats: {
            totalDevices: bridge.devices.length,
            onlineDevices: onlineCount,
            alarms24h: bridge.recentAlarms.length,
            openAlarms24h: openAlarms,
          },
          diagnostics: {
            requestId: req.requestId || null,
            memoryMb: {
              rss: Math.round(mem.rss / 1048576),
              heapUsed: Math.round(mem.heapUsed / 1048576),
              heapTotal: Math.round(mem.heapTotal / 1048576),
            },
            mediaTranscoder: mediaTranscoder ? mediaTranscoder.getStats() : null,
            customMaps:
              customMapEngine && typeof customMapEngine.getStats === 'function'
                ? customMapEngine.getStats()
                : null,
          },
        },
        {},
        req
      );
      return true;
    }

    // --- FORCE SYNC (SEC-11: dilindungi rate limit per sesi) ---
    if (req.method === 'POST' && pathname === '/api/sync') {
      if (sessionActionRateLimiter) {
        const limitCheck = sessionActionRateLimiter.check(session.userId, 'sync', Date.now(), 6);
        if (!limitCheck.allowed) {
          sendJson(
            res,
            429,
            {
              error: 'RATE_LIMITED',
              message: `Terlalu banyak permintaan sinkronisasi manual. Coba lagi dalam ${limitCheck.retryAfterSec} detik.`,
              retryAfterSec: limitCheck.retryAfterSec,
            },
            { 'Retry-After': String(limitCheck.retryAfterSec) },
            req
          );
          return true;
        }
      }
      await bridge.syncNow({ forceFull: true });
      sendJson(
        res,
        200,
        {
          status: 'synced',
          syncedAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          devices: bridge.devices.length,
          alarms24h: bridge.recentAlarms.length,
        },
        {},
        req
      );
      return true;
    }

    // --- FLEET / DEVICES ---
    if (req.method === 'GET' && pathname === '/api/fleet') {
      const escalations = computeFatigueEscalations(bridge.recentAlarms, bridge.devices);
      sendJson(
        res,
        200,
        {
          count: bridge.devices.length,
          onlineCount: bridge.devices.filter((d) => d.online).length,
          syncedAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          escalations,
          accountGroups: bridge.accountGroups || [],
          data: bridge.devices,
        },
        {},
        req
      );
      return true;
    }

    // --- ALARMS LIST (FILTERABLE + PAGINATED) ---
    if (req.method === 'GET' && pathname === '/api/alarms') {
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const eventCode = urlObj.searchParams.get('eventCode');
      const severity = urlObj.searchParams.get('severity') || null;
      const status = urlObj.searchParams.get('status') || null;
      const validation = urlObj.searchParams.get('validation') || null;
      const category = urlObj.searchParams.get('category') || null;
      const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
      const page = Math.max(1, Number(urlObj.searchParams.get('page') || 1));
      const limit = Math.max(1, Math.min(5000, Number(urlObj.searchParams.get('limit') || 50)));

      let list = await bridge.fetchAlarmsForRange({ from, to, imei });
      if (owner) {
        const ownerImeis = bridge.getImeisForOwner(owner);
        list = ownerImeis ? list.filter((a) => ownerImeis.has(a.imei)) : [];
      }

      if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
        list = list.filter((a) => a.eventCode === Number(eventCode));
      }
      if (severity) list = list.filter((a) => a.severity === severity);
      if (status) list = list.filter((a) => a.status === status);
      if (validation) list = list.filter((a) => matchesValidationFilter(a, validation));
      if (category) list = list.filter((a) => a.category === category);
      if (search) {
        list = list.filter((a) => {
          const hay = `${a.trackerName} ${a.driverName || ''} ${a.imei} ${a.eventName} ${a.category} ${a.media?.snapshotFile || ''} ${a.notes || ''}`.toLowerCase();
          return hay.includes(search);
        });
      }

      // PERF-BE-04: Hitung seluruh ringkasan KPI dalam 1 pass loop O(n) (menggantikan 10x .filter() terpisah)
      const total = list.length;
      const summary = {
        total,
        open: 0,
        critical: 0,
        criticalOpen: 0,
        overspeed: 0,
        overspeedOpen: 0,
        acknowledged: 0,
        resolved: 0,
        trueAlarms: 0,
        falseAlarms: 0,
        unvalidatedAlarms: 0,
      };
      for (const a of list) {
        const isOpen = a.status === 'open';
        const isCritical = a.severity === 'critical';
        const isOverspeed = a.category === 'OVERSPEED' || a.eventCode === 19;
        if (isOpen) summary.open += 1;
        else if (a.status === 'acknowledged') summary.acknowledged += 1;
        else if (a.status === 'resolved') summary.resolved += 1;
        if (isCritical) {
          summary.critical += 1;
          if (isOpen) summary.criticalOpen += 1;
        }
        if (isOverspeed) {
          summary.overspeed += 1;
          if (isOpen) summary.overspeedOpen += 1;
        }
        if (a.validation === 'true_alarm') summary.trueAlarms += 1;
        else if (a.validation === 'false_alarm') summary.falseAlarms += 1;
        else summary.unvalidatedAlarms += 1;
      }

      const offset = (page - 1) * limit;
      const paged = list.slice(offset, offset + limit);

      sendJson(
        res,
        200,
        {
          count: paged.length,
          data: paged,
          summary,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
        {},
        req
      );
      return true;
    }

    // --- BULK ACK ---
    if (req.method === 'POST' && pathname === '/api/alarms/bulk-acknowledge') {
      const body = await readJsonBody(req);
      if (body.imei && !bridge.trackerMap.has(body.imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      let target = body.imei
        ? bridge.recentAlarms.filter((a) => a.imei === body.imei)
        : bridge.recentAlarms;
      if (body.owner) {
        const ownerImeis = bridge.getImeisForOwner(body.owner);
        target = ownerImeis ? target.filter((a) => ownerImeis.has(a.imei)) : [];
      }
      const resAck = scopedDb
        ? scopedDb.bulkAcknowledgeAlarms(target, {
            acknowledgedBy: body.acknowledgedBy || session.userId,
            notes: body.notes || '',
          })
        : bridge.workflowDb.bulkAcknowledge(target, {
            acknowledgedBy: body.acknowledgedBy || session.userId,
            notes: body.notes || '',
          });
      refreshBridgeWorkflow();
      bridge.emit('alarm_updated', { bulk: true, ...resAck });
      sendJson(res, 200, { data: resAck }, {}, req);
      return true;
    }

    // --- BULK VALIDATE (TRUE / FALSE ALARM -> SYNC KE MS06 PRODUCTION) ---
    if (req.method === 'POST' && pathname === '/api/alarms/bulk-validate') {
      if (sessionActionRateLimiter) {
        const limitCheck = sessionActionRateLimiter.check(session.userId, 'bulk_validate', Date.now(), 6);
        if (!limitCheck.allowed) {
          sendJson(
            res,
            429,
            {
              error: 'RATE_LIMITED',
              message: `Terlalu banyak permintaan validasi massal. Coba lagi dalam ${limitCheck.retryAfterSec} detik.`,
              retryAfterSec: limitCheck.retryAfterSec,
            },
            { 'Retry-After': String(limitCheck.retryAfterSec) },
            req
          );
          return true;
        }
      }
      if (typeof req.setTimeout === 'function') req.setTimeout(0);
      if (typeof res.setTimeout === 'function') res.setTimeout(0);

      const body = await readJsonBody(req, 512 * 1024);
      if (typeof body.isTrueAlarm !== 'boolean') {
        sendJson(res, 400, { error: 'Parameter isTrueAlarm (boolean) wajib diisi.' }, {}, req);
        return true;
      }
      if (body.imei && !bridge.trackerMap.has(body.imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }

      const keySet =
        Array.isArray(body.alarmKeys) && body.alarmKeys.length > 0
          ? new Set(body.alarmKeys.map((k) => String(k)))
          : null;

      let candidates = bridge.recentAlarms.filter((a) => !a.validation);
      if (keySet) candidates = candidates.filter((a) => keySet.has(a.alarmKey));
      if (body.imei) candidates = candidates.filter((a) => a.imei === body.imei);
      if (body.owner) {
        const ownerImeis = bridge.getImeisForOwner(body.owner);
        candidates = ownerImeis ? candidates.filter((a) => ownerImeis.has(a.imei)) : [];
      }
      if (body.category && body.category !== 'all') {
        candidates = candidates.filter((a) => a.category === body.category);
      }
      if (body.severity && body.severity !== 'all') {
        candidates = candidates.filter((a) => a.severity === body.severity);
      }
      if (body.status && body.status !== 'all') {
        candidates = candidates.filter((a) => a.status === body.status);
      }

      const targets = candidates.filter(
        (a) => a.ms06Id !== null && a.ms06Id !== undefined && String(a.ms06Id).trim() !== ''
      );
      const skippedCount = candidates.length - targets.length;

      if (targets.length === 0) {
        sendJson(
          res,
          200,
          {
            data: {
              totalTargeted: 0,
              validatedCount: 0,
              failedCount: 0,
              skippedCount,
              errors: [],
            },
          },
          {},
          req
        );
        return true;
      }

      const remark = String(body.remark ?? body.notes ?? '').trim();
      const operator = String(body.acknowledgedBy || session.userId || 'Dispatcher').trim();

      // Pastikan JWT web MS06 siap sebelum menjalankan worker paralel
      try {
        await bridge.client.ensureWebAuth();
      } catch (err) {
        logger.warn('Bulk validate web auth failed', { requestId: req.requestId, err });
        sendJson(
          res,
          502,
          { error: 'Gagal autentikasi sesi untuk validasi massal. Silakan login ulang.' },
          {},
          req
        );
        return true;
      }

      let validatedCount = 0;
      let failedCount = 0;
      const errors = [];
      let cursor = 0;
      const concurrency = Math.min(8, targets.length);

      const worker = async () => {
        while (cursor < targets.length) {
          const idx = cursor++;
          const alarm = targets[idx];
          try {
            await bridge.client.validateAlarm({
              alarmInfoAutoId: alarm.ms06Id,
              isTrueAlarm: body.isTrueAlarm,
              remark,
            });
            bridge.workflowDb.updateValidation(alarm.alarmKey, {
              imei: alarm.imei,
              isTrueAlarm: body.isTrueAlarm,
              remark,
              acknowledgedBy: operator,
              ms06SyncedAt: new Date().toISOString(),
            });
            validatedCount++;
          } catch (err) {
            failedCount++;
            if (errors.length < 5) {
              errors.push(`${alarm.trackerName} (#${alarm.ms06Id}): ${err.message}`);
            }
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      refreshBridgeWorkflow();
      const result = {
        totalTargeted: targets.length,
        validatedCount,
        failedCount,
        skippedCount,
        errors,
      };
      bridge.emit('alarm_updated', { bulk: true, ...result });
      sendJson(res, 200, { data: result }, {}, req);
      return true;
    }

    // --- SINGLE ALARM GET / PATCH WORKFLOW / POST VALIDATE (SYNC TO MS06) ---
    if (pathname.startsWith('/api/alarms/item/')) {
      const subPath = pathname.slice('/api/alarms/item/'.length);

      const resolveAndAuthorizeAlarmImei = (alarmKey, existing, body) => {
        const keyPrefixImei = String(alarmKey || '').includes(':')
          ? String(alarmKey).split(':')[0].trim()
          : '';
        const targetImei = String(existing?.imei || body?.imei || keyPrefixImei || '').trim();
        if (!targetImei) {
          return {
            ok: false,
            statusCode: 400,
            error: 'BAD_REQUEST',
            message: 'IMEI unit wajib tercantum pada alarmKey atau payload.',
          };
        }
        // SEC-02: Pastikan alarmKey terikat langsung ke IMEI unit dan IMEI milik akun aktif
        if (!String(alarmKey).startsWith(`${targetImei}:`) || !bridge.trackerMap.has(targetImei)) {
          return {
            ok: false,
            statusCode: 403,
            error: 'FORBIDDEN',
            message: 'Alarm bukan milik akun Anda.',
          };
        }
        return { ok: true, targetImei };
      };

      // POST /api/alarms/item/:alarmKey/validate -> Validasi True/False langsung ke MS06 Production!
      if (req.method === 'POST' && subPath.endsWith('/validate')) {
        const alarmKey = safeDecodeURIComponent(subPath.slice(0, -'/validate'.length), 'alarmKey');
        const body = await readJsonBody(req);
        const existing = bridge.findAlarmByKey(alarmKey);
        const authz = resolveAndAuthorizeAlarmImei(alarmKey, existing, body);
        if (!authz.ok) {
          sendJson(res, authz.statusCode, { error: authz.error, message: authz.message }, {}, req);
          return true;
        }
        const { targetImei } = authz;

        const alarmInfoAutoId = existing?.ms06Id ?? body.ms06Id ?? null;
        if (
          alarmInfoAutoId === null ||
          alarmInfoAutoId === undefined ||
          String(alarmInfoAutoId).trim() === ''
        ) {
          sendJson(
            res,
            400,
            { error: 'Alarm tidak memiliki ID validasi yang dapat diproses.' },
            {},
            req
          );
          return true;
        }

        if (typeof body.isTrueAlarm !== 'boolean') {
          sendJson(res, 400, { error: 'Parameter isTrueAlarm (boolean) wajib diisi.' }, {}, req);
          return true;
        }

        const remark = String(body.remark ?? body.notes ?? '').trim();
        const operator = String(body.acknowledgedBy || session.userId || 'Dispatcher').trim();

        try {
          const ms06Res = await bridge.client.validateAlarm({
            alarmInfoAutoId,
            isTrueAlarm: body.isTrueAlarm,
            remark,
          });
          const syncedAt = new Date().toISOString();
          const wf = scopedDb
            ? scopedDb.updateAlarmValidation(alarmKey, {
                imei: targetImei,
                isTrueAlarm: body.isTrueAlarm,
                remark,
                acknowledgedBy: operator,
                ms06SyncedAt: syncedAt,
              })
            : bridge.workflowDb.updateValidation(alarmKey, {
                imei: targetImei,
                isTrueAlarm: body.isTrueAlarm,
                remark,
                acknowledgedBy: operator,
                ms06SyncedAt: syncedAt,
                allowedImeis: bridge.trackerMap,
              });
          refreshBridgeWorkflow();
          const updated = existing
            ? { ...existing, ...wf, ms06Completed: true }
            : { ...wf, ms06Completed: true };
          bridge.emit('alarm_updated', updated);
          sendJson(res, 200, { data: updated, ms06: ms06Res }, {}, req);
          return true;
        } catch (err) {
          logger.error('Alarm validation upstream error', { requestId: req.requestId, err });
          sendJson(
            res,
            502,
            { error: 'Gagal mengirim validasi ke server. Silakan coba lagi.' },
            {},
            req
          );
          return true;
        }
      }

      const alarmKey = safeDecodeURIComponent(subPath, 'alarmKey');
      if (req.method === 'GET') {
        const found = bridge.findAlarmByKey(alarmKey);
        if (!found) {
          sendJson(res, 404, { error: 'Alarm not found in current range' }, {}, req);
          return true;
        }
        sendJson(res, 200, { data: found }, {}, req);
        return true;
      }
      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const existing = bridge.findAlarmByKey(alarmKey);
        const authz = resolveAndAuthorizeAlarmImei(alarmKey, existing, body);
        if (!authz.ok) {
          sendJson(res, authz.statusCode, { error: authz.error, message: authz.message }, {}, req);
          return true;
        }
        const { targetImei } = authz;
        const wf = scopedDb
          ? scopedDb.updateAlarmWorkflow(alarmKey, {
              imei: targetImei,
              status: body.status,
              acknowledgedBy: body.acknowledgedBy || session.userId,
              notes: body.notes,
            })
          : bridge.workflowDb.updateWorkflow(alarmKey, {
              imei: targetImei,
              status: body.status,
              acknowledgedBy: body.acknowledgedBy || session.userId,
              notes: body.notes,
              allowedImeis: bridge.trackerMap,
            });
        refreshBridgeWorkflow();
        const updated = existing ? { ...existing, ...wf } : wf;
        bridge.emit('alarm_updated', updated);
        sendJson(res, 200, { data: updated }, {}, req);
        return true;
      }
    }

    return false;
  };
}

module.exports = { createAlarmRoutes };
