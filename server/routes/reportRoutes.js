'use strict';

const { config } = require('../config');
const { corsHeaders, readJsonBody, securityHeaders, sendJson } = require('../httpUtils');
const {
  buildAlarmsCsv,
  buildTripReportCsv,
  buildGeofenceReportCsv,
  buildHistoryTrackCsv,
  buildMultimediaReportCsv,
  buildReportSummary,
  matchesValidationFilter,
} = require('../reportsEngine');

function createReportRoutes() {
  return async function handleReportRoutes({ req, res, urlObj, pathname, session, scopedDb, bridge }) {
    // --- PER-ACCOUNT SHIFT CONFIGURATION SETTINGS ---
    if (pathname === '/api/settings/shift') {
      const defaults = {
        timezoneOffsetHours: config.TIMEZONE_OFFSET_HOURS,
        shiftDayStartHour: config.SHIFT_DAY_START_HOUR,
        shiftNightStartHour: config.SHIFT_NIGHT_START_HOUR,
      };
      if (req.method === 'GET') {
        const data = scopedDb?.getShiftSettings
          ? scopedDb.getShiftSettings(defaults)
          : { userId: session.userId.toLowerCase(), ...defaults, isCustom: false, updatedAt: null };
        sendJson(res, 200, { data }, {}, req);
        return true;
      }
      if (req.method === 'PUT') {
        if (!scopedDb?.upsertShiftSettings) {
          sendJson(res, 503, { error: 'UNAVAILABLE', message: 'Database pengaturan tidak tersedia.' }, {}, req);
          return true;
        }
        const body = await readJsonBody(req, 4096);
        const data = scopedDb.upsertShiftSettings({
          timezoneOffsetHours: body?.timezoneOffsetHours,
          shiftDayStartHour: body?.shiftDayStartHour,
          shiftNightStartHour: body?.shiftNightStartHour,
        });
        sendJson(res, 200, { data }, {}, req);
        return true;
      }
      if (req.method === 'DELETE') {
        if (!scopedDb?.resetShiftSettings) {
          sendJson(res, 503, { error: 'UNAVAILABLE', message: 'Database pengaturan tidak tersedia.' }, {}, req);
          return true;
        }
        const data = scopedDb.resetShiftSettings(defaults);
        sendJson(res, 200, { data }, {}, req);
        return true;
      }
    }

    // --- REPORTS SUMMARY ---
    if (req.method === 'GET' && pathname === '/api/reports/summary') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const eventCode = urlObj.searchParams.get('eventCode');
      const category = urlObj.searchParams.get('category') || null;
      const severity = urlObj.searchParams.get('severity') || null;
      const validation = urlObj.searchParams.get('validation') || null;
      const status = urlObj.searchParams.get('status') || null;

      const ownerImeis = owner ? bridge.getImeisForOwner(owner) : null;
      const scopedDevices = ownerImeis
        ? bridge.devices.filter((d) => ownerImeis.has(d.imei))
        : bridge.devices;

      let alarms = await bridge.fetchAlarmsForRange({ from, to, imei });
      if (ownerImeis) {
        alarms = alarms.filter((a) => ownerImeis.has(a.imei));
      }
      if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
        alarms = alarms.filter((a) => a.eventCode === Number(eventCode));
      }
      if (category) alarms = alarms.filter((a) => a.category === category);
      if (severity) alarms = alarms.filter((a) => a.severity === severity);
      if (status) alarms = alarms.filter((a) => a.status === status);

      // Hitung distribusi validasi & Akurasi AI sebelum filter `validation` diterapkan,
      // agar saat user klik card True/False/Belum Divalidasi di Reports angka KPI validasi tidak berubah menipu jadi 100%/0%
      const baseTrue = alarms.filter((a) => a.validation === 'true_alarm').length;
      const baseFalse = alarms.filter((a) => a.validation === 'false_alarm').length;
      const baseUnval = alarms.filter((a) => !a.validation).length;
      const baseValidatedTotal = baseTrue + baseFalse;
      const baseAiAccuracyPct =
        baseValidatedTotal > 0 ? Number(((baseTrue / baseValidatedTotal) * 100).toFixed(1)) : null;

      if (validation) alarms = alarms.filter((a) => matchesValidationFilter(a, validation));
      const shiftCfg = scopedDb?.getShiftSettings ? scopedDb.getShiftSettings() : null;
      const summary = buildReportSummary(
        alarms,
        scopedDevices,
        { from, to, imei },
        shiftCfg
          ? {
              timezoneOffsetHours: shiftCfg.timezoneOffsetHours,
              shiftDayStartHour: shiftCfg.shiftDayStartHour,
              shiftNightStartHour: shiftCfg.shiftNightStartHour,
            }
          : {}
      );
      summary.kpis.trueAlarms = baseTrue;
      summary.kpis.falseAlarms = baseFalse;
      summary.kpis.unvalidatedAlarms = baseUnval;
      summary.kpis.aiAccuracyPct = baseAiAccuracyPct;
      summary.byValidation = {
        trueAlarms: baseTrue,
        falseAlarms: baseFalse,
        unvalidatedAlarms: baseUnval,
        aiAccuracyPct: baseAiAccuracyPct,
      };
      sendJson(res, 200, { data: summary }, {}, req);
      return true;
    }

    // --- REPORTS CSV EXPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/export.csv') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const eventCode = urlObj.searchParams.get('eventCode');
      const category = urlObj.searchParams.get('category') || null;
      const severity = urlObj.searchParams.get('severity') || null;
      const validation = urlObj.searchParams.get('validation') || null;
      const status = urlObj.searchParams.get('status') || null;

      const ownerImeis = owner ? bridge.getImeisForOwner(owner) : null;
      let list = await bridge.fetchAlarmsForRange({ from, to, imei });
      if (ownerImeis) {
        list = list.filter((a) => ownerImeis.has(a.imei));
      }
      if (eventCode !== null && eventCode !== '' && !Number.isNaN(Number(eventCode))) {
        list = list.filter((a) => a.eventCode === Number(eventCode));
      }
      if (category) list = list.filter((a) => a.category === category);
      if (severity) list = list.filter((a) => a.severity === severity);
      if (validation) list = list.filter((a) => matchesValidationFilter(a, validation));
      if (status) list = list.filter((a) => a.status === status);

      const csv = buildAlarmsCsv(list);
      const tag = new Date().toISOString().slice(0, 10);
      const safeUser = session.userId.replace(/[^0-9A-Za-z_-]/g, '_');
      res.writeHead(
        200,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="minesafedrive-alarm-report-${safeUser}-${tag}.csv"`,
            'Cache-Control': 'no-store',
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          }),
        }
      );
      res.end(csv);
      return true;
    }

    // --- TRIP REPORT SUMMARY & PER-DEVICE ---
    if (req.method === 'GET' && pathname === '/api/reports/trips') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const data = await bridge.fetchTripReportForRange({ from, to, imei, owner });
      sendJson(res, 200, { data }, {}, req);
      return true;
    }

    // --- TRIP REPORT CSV EXPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/trips/export.csv') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const tripReport = await bridge.fetchTripReportForRange({ from, to, imei, owner });
      const csv = buildTripReportCsv(tripReport);
      const tag = new Date().toISOString().slice(0, 10);
      const safeUser = session.userId.replace(/[^0-9A-Za-z_-]/g, '_');
      res.writeHead(
        200,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="minesafedrive-trip-report-${safeUser}-${tag}.csv"`,
            'Cache-Control': 'no-store',
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          }),
        }
      );
      res.end(csv);
      return true;
    }

    // --- GEOFENCE IN/OUT AREA REPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/geofence') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      const areaName = urlObj.searchParams.get('areaName') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const data = await bridge.fetchGeofenceReportForRange({ from, to, imei, owner, areaName });
      sendJson(res, 200, { data }, {}, req);
      return true;
    }

    // --- GEOFENCE REPORT CSV EXPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/geofence/export.csv') {
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const imei = urlObj.searchParams.get('imei') || null;
      const owner = urlObj.searchParams.get('owner') || null;
      const areaName = urlObj.searchParams.get('areaName') || null;
      if (imei && !bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const geofenceReport = await bridge.fetchGeofenceReportForRange({
        from,
        to,
        imei,
        owner,
        areaName,
      });
      const csv = buildGeofenceReportCsv(geofenceReport);
      const tag = new Date().toISOString().slice(0, 10);
      const safeUser = session.userId.replace(/[^0-9A-Za-z_-]/g, '_');
      res.writeHead(
        200,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="minesafedrive-geofence-report-${safeUser}-${tag}.csv"`,
            'Cache-Control': 'no-store',
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          }),
        }
      );
      res.end(csv);
      return true;
    }

    // --- TRACKING HISTORY (ROUTE PLAYBACK, MAX 24 JAM) ---
    if (req.method === 'GET' && pathname === '/api/reports/history-track') {
      const imei = urlObj.searchParams.get('imei') || '';
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      if (!imei) {
        sendJson(
          res,
          400,
          { error: 'BAD_REQUEST', message: 'Pilih satu unit terlebih dahulu untuk memuat Tracking History.' },
          {},
          req
        );
        return true;
      }
      if (!bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const data = await bridge.fetchHistoryTrack({ imei, from, to });
      sendJson(res, 200, { data }, {}, req);
      return true;
    }

    // --- TRACKING HISTORY CSV EXPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/history-track/export.csv') {
      const imei = urlObj.searchParams.get('imei') || '';
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      if (!imei) {
        sendJson(
          res,
          400,
          { error: 'BAD_REQUEST', message: 'Pilih satu unit terlebih dahulu untuk mengekspor Tracking History.' },
          {},
          req
        );
        return true;
      }
      if (!bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const trackData = await bridge.fetchHistoryTrack({ imei, from, to });
      const csv = buildHistoryTrackCsv(trackData);
      const tag = new Date().toISOString().slice(0, 10);
      const safeUnit = String(trackData?.device?.trackerName || imei).replace(/[^0-9A-Za-z_-]/g, '_');
      res.writeHead(
        200,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="minesafedrive-tracking-history-${safeUnit}-${tag}.csv"`,
            'Cache-Control': 'no-store',
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          }),
        }
      );
      res.end(csv);
      return true;
    }

    // --- MULTIMEDIA REPORT (DVR FILES: VIDEO & IMAGE, MAX 1 HARI / 24 JAM PER UNIT) ---
    if (req.method === 'GET' && pathname === '/api/reports/multimedia') {
      const imei = urlObj.searchParams.get('imei') || '';
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      if (!imei) {
        sendJson(
          res,
          400,
          { error: 'BAD_REQUEST', message: 'Pilih satu unit terlebih dahulu untuk memuat Multimedia Report.' },
          {},
          req
        );
        return true;
      }
      if (!bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const data = await bridge.fetchDvrFiles({ imei, from, to });
      sendJson(res, 200, { data }, {}, req);
      return true;
    }

    // --- MULTIMEDIA REPORT CSV EXPORT ---
    if (req.method === 'GET' && pathname === '/api/reports/multimedia/export.csv') {
      const imei = urlObj.searchParams.get('imei') || '';
      const from = urlObj.searchParams.get('from') || null;
      const to = urlObj.searchParams.get('to') || null;
      const mediaType = urlObj.searchParams.get('mediaType') || '';
      const channel = urlObj.searchParams.get('channel') || '';
      const recordType = urlObj.searchParams.get('recordType') || '';
      if (!imei) {
        sendJson(
          res,
          400,
          { error: 'BAD_REQUEST', message: 'Pilih satu unit terlebih dahulu untuk mengekspor Multimedia Report.' },
          {},
          req
        );
        return true;
      }
      if (!bridge.trackerMap.has(imei)) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Unit tidak terdaftar pada akun Anda.' }, {}, req);
        return true;
      }
      const report = await bridge.fetchDvrFiles({ imei, from, to });
      const csv = buildMultimediaReportCsv(report, { mediaType, channel, recordType });
      const tag = new Date().toISOString().slice(0, 10);
      const safeUnit = String(report?.device?.trackerName || imei).replace(/[^0-9A-Za-z_-]/g, '_');
      res.writeHead(
        200,
        {
          ...securityHeaders(req, { isHtml: false }),
          ...corsHeaders(req, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="minesafedrive-multimedia-${safeUnit}-${tag}.csv"`,
            'Cache-Control': 'no-store',
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          }),
        }
      );
      res.end(csv);
      return true;
    }

    return false;
  };
}

module.exports = { createReportRoutes };
