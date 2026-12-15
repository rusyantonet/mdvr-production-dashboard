'use strict';

const { getLocalIPv4s, sendJson, readJsonBody } = require('../httpUtils');
const { computeFatigueEscalations, matchesValidationFilter } = require('../reportsEngine');

function createAlarmRoutes({
  config,
  sessionManager,
  mediaTranscoder,
  customMapEngine,
  loginRateLimiter,
  liveStreamManager,
  webhookNotifier,
  logger,
}) {
  return async function handleAlarmRoutes({ req, res, urlObj, pathname, session, bridge, sseClients }) {
    // --- HEALTH ---
    if (req.method === 'GET' && pathname === '/api/health') {
      const onlineCount = bridge.devices.filter((d) => d.online).length;
      const openAlarms = bridge.recentAlarms.filter((a) => a.status === 'open').length;
      const mem = process.memoryUsage();
      sendJson(
        res,
        200,
        {
          status: bridge.lastError ? 'degraded' : 'ok',
          source: session.serverUrl,
          user: sessionManager.getPublicUser(session),
          uptimeSec: Math.floor(process.uptime()),
          lastSyncAt: bridge.lastSyncAt ? new Date(bridge.lastSyncAt).toISOString() : null,
          lastError: bridge.lastError,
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
            sessions: sessionManager.getStats(),
            mediaTranscoder: mediaTranscoder ? mediaTranscoder.getStats() : null,
            customMaps: customMapEngine && typeof customMapEngine.getStats === 'function'
              ? customMapEngine.getStats()
              : null,
            loginShield:
              loginRateLimiter && typeof loginRateLimiter.getStats === 'function'
                ? loginRateLimiter.getStats()
                : null,
            liveStreams:
              liveStreamManager && typeof liveStreamManager.getStats === 'function'
                ? liveStreamManager.getStats()
                : null,
            webhook:
              webhookNotifier && typeof webhookNotifier.getStats === 'function'
                ? webhookNotifier.getStats()
                : null,
          },
          localIps: getLocalIPv4s(),
        },
        {},
        req
      );
      return true;
    }

    // --- FORCE SYNC ---
    if (req.method === 'POST' && pathname === '/api/sync') {
      await bridge.syncNow();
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
          const hay = `${a.trackerName} ${a.imei} ${a.eventName} ${a.category} ${a.media?.snapshotFile || ''} ${a.notes || ''}`.toLowerCase();
          return hay.includes(search);
        });
      }

      const total = list.length;
      const summary = {
        total,
        open: list.filter((a) => a.status === 'open').length,
        critical: list.filter((a) => a.severity === 'critical').length,
        criticalOpen: list.filter((a) => a.severity === 'critical' && a.status === 'open').length,
        overspeed: list.filter((a) => a.category === 'OVERSPEED' || a.eventCode === 19).length,
        overspeedOpen: list.filter(
          (a) => (a.category === 'OVERSPEED' || a.eventCode === 19) && a.status === 'open'
        ).length,
        acknowledged: list.filter((a) => a.status === 'acknowledged').length,
        resolved: list.filter((a) => a.status === 'resolved').length,
        trueAlarms: list.filter((a) => a.validation === 'true_alarm').length,
        falseAlarms: list.filter((a) => a.validation === 'false_alarm').length,
        unvalidatedAlarms: list.filter((a) => !a.validation).length,
      };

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
      const resAck = bridge.workflowDb.bulkAcknowledge(target, {
        acknowledgedBy: body.acknowledgedBy || session.userId,
        notes: body.notes || '',
      });
      bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
        bridge.attachMediaReadyMeta(a)
      );
      bridge.emit('alarm_updated', { bulk: true, ...resAck });
      sendJson(res, 200, { data: resAck }, {}, req);
      return true;
    }

    // --- BULK VALIDATE (TRUE / FALSE ALARM -> SYNC KE MS06 PRODUCTION) ---
    if (req.method === 'POST' && pathname === '/api/alarms/bulk-validate') {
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

      bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
        bridge.attachMediaReadyMeta(a)
      );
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

      // POST /api/alarms/item/:alarmKey/validate -> Validasi True/False langsung ke MS06 Production!
      if (req.method === 'POST' && subPath.endsWith('/validate')) {
        const alarmKey = decodeURIComponent(subPath.slice(0, -'/validate'.length));
        const body = await readJsonBody(req);
        const existing = bridge.findAlarmByKey(alarmKey);
        const targetImei = existing?.imei || String(body.imei || '');
        if (targetImei && !bridge.trackerMap.has(targetImei)) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Alarm bukan milik akun Anda.' }, {}, req);
          return true;
        }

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
          const wf = bridge.workflowDb.updateValidation(alarmKey, {
            imei: targetImei,
            isTrueAlarm: body.isTrueAlarm,
            remark,
            acknowledgedBy: operator,
            ms06SyncedAt: syncedAt,
          });
          bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
            bridge.attachMediaReadyMeta(a)
          );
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

      const alarmKey = decodeURIComponent(subPath);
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
        const targetImei = existing?.imei || String(body.imei || '');
        if (targetImei && !bridge.trackerMap.has(targetImei)) {
          sendJson(res, 403, { error: 'FORBIDDEN', message: 'Alarm bukan milik akun Anda.' }, {}, req);
          return true;
        }
        const wf = bridge.workflowDb.updateWorkflow(alarmKey, {
          imei: targetImei,
          status: body.status,
          acknowledgedBy: body.acknowledgedBy || session.userId,
          notes: body.notes,
        });
        bridge.recentAlarms = bridge.workflowDb.mergeAlarms(bridge.recentAlarms).map((a) =>
          bridge.attachMediaReadyMeta(a)
        );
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
