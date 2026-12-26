'use strict';

const { config } = require('./config');
const { isFatigueAlarmCode, isSevereFatigueCode } = require('./ms06Client');

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '';
  }
  let s = String(val);
  // SEC-11: Mitigasi CSV Formula Injection (Excel/LibreOffice/Sheets) tanpa merusak koordinat negatif valid
  const isFormulaRisk =
    /^[\t\r]*[=+@]/.test(s) ||
    /^[\t\r]/.test(s) ||
    /^[\t\r]*-(?!\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?)?$)/.test(s);
  if (isFormulaRisk) {
    s = `'${s}`;
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildAlarmsCsv(alarms) {
  const header = [
    'Alarm Key',
    'Occurred Time (UTC)',
    'Received Time (UTC)',
    'Unit Name',
    'Nama Driver',
    'IMEI',
    'Akun Pemilik',
    'Event Code',
    'Event Name',
    'Category',
    'Severity',
    'Status',
    'Validation',
    'Synced At',
    'Latitude',
    'Longitude',
    'Google Maps',
    'Speed (km/h)',
    'Signal',
    'Network',
    'Snapshot File',
    'Video File',
    'Acknowledged By',
    'Acknowledged At',
    'Notes',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const a of alarms) {
    const maps =
      a.latitude !== null && a.longitude !== null
        ? `https://www.google.com/maps?q=${a.latitude},${a.longitude}`
        : '';
    lines.push(
      [
        a.alarmKey,
        a.occurredAt,
        a.receivedAt,
        a.trackerName,
        a.driverName || '-',
        a.imei,
        a.primaryOwner || (Array.isArray(a.ownerAccounts) ? a.ownerAccounts.join('; ') : ''),
        a.eventCode,
        a.eventName,
        a.category,
        a.severity,
        a.status,
        a.validation === 'true_alarm'
          ? 'TRUE_ALARM'
          : a.validation === 'false_alarm'
          ? 'FALSE_ALARM'
          : 'UNVALIDATED',
        a.ms06SyncedAt || '',
        a.latitude ?? '',
        a.longitude ?? '',
        maps,
        a.speedKmh ?? '',
        a.gsmSignal ?? '',
        a.networkType || '',
        a.media?.snapshotFile || '',
        a.media?.videoFile || '',
        a.acknowledgedBy || '',
        a.acknowledgedAt || '',
        a.notes || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function buildTripReportCsv(tripReport) {
  const header = [
    'Unit',
    'Akun Pemilik',
    'IMEI',
    'Trip Count',
    'Total Mileage (km)',
    'Driving Duration',
    'Parking Time',
    'Utilization (%)',
    'Average Speed (km/h)',
    'Max Speed (km/h)',
  ];
  const devices = Array.isArray(tripReport?.byDevice) ? tripReport.byDevice : [];
  const lines = [header.map(csvEscape).join(',')];
  for (const d of devices) {
    lines.push(
      [
        d.trackerName || '',
        Array.isArray(d.ownerAccounts) && d.ownerAccounts.length > 0
          ? d.ownerAccounts.join('; ')
          : d.primaryOwner || '',
        d.imei || '',
        d.tripCount ?? 0,
        d.totalMileageKm ?? 0,
        d.drivingDuration || '00:00:00',
        d.parkingDuration || '00:00:00',
        d.utilizationPct ?? 0,
        d.avgSpeedKmh ?? 0,
        d.maxSpeedKmh ?? 0,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function buildGeofenceReportCsv(geofenceReport) {
  const toMaps = (coordStr) => {
    const parts = String(coordStr || '')
      .split(',')
      .map((p) => Number(p.trim()));
    if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return '';
    if (parts[0] === 0 && parts[1] === 0) return '';
    return `https://www.google.com/maps?q=${parts[0]},${parts[1]}`;
  };

  const events = Array.isArray(geofenceReport?.events) ? geofenceReport.events : [];
  if (events.length > 0) {
    const header = [
      'Unit',
      'Akun Pemilik',
      'IMEI',
      'Area GeoFence',
      'Tipe Area',
      'Waktu Masuk',
      'Waktu Keluar',
      'Durasi di Area',
      'Koordinat Masuk',
      'Koordinat Keluar',
      'Google Maps Masuk',
      'Google Maps Keluar',
    ];
    const lines = [header.map(csvEscape).join(',')];
    for (const ev of events) {
      lines.push(
        [
          ev.trackerName || '',
          Array.isArray(ev.ownerAccounts) && ev.ownerAccounts.length > 0
            ? ev.ownerAccounts.join('; ')
            : ev.primaryOwner || '',
          ev.imei || '',
          ev.areaName || '',
          ev.areaType || '',
          ev.inTime || '',
          ev.outTime || '',
          ev.stopDuration || '00:00:00',
          ev.startAddress || '',
          ev.stopAddress || '',
          toMaps(ev.startAddress),
          toMaps(ev.stopAddress),
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  // Fallback jika tidak ada log detail: ekspor ringkasan per Unit x Area
  const header = [
    'Unit',
    'Akun Pemilik',
    'IMEI',
    'Area GeoFence',
    'Tipe Area',
    'Jumlah Masuk/Keluar',
    'Total Durasi di Area',
  ];
  const rows = Array.isArray(geofenceReport?.byDeviceArea) ? geofenceReport.byDeviceArea : [];
  const lines = [header.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.trackerName || '',
        Array.isArray(r.ownerAccounts) && r.ownerAccounts.length > 0
          ? r.ownerAccounts.join('; ')
          : r.primaryOwner || '',
        r.imei || '',
        r.areaName || '',
        r.areaType || '',
        r.entryExitCount ?? 0,
        r.stopDuration || '00:00:00',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function buildHistoryTrackCsv(trackData) {
  const header = [
    'Unit',
    'IMEI',
    'Akun Pemilik',
    'Waktu (WITA)',
    'Status Titik',
    'Kecepatan (km/h)',
    'ACC',
    'Arah (deg)',
    'Jarak Akumulasi (km)',
    'Latitude',
    'Longitude',
    'Google Maps',
    'Satelit',
    'Durasi Berhenti',
    'Alarm Safety',
    'Kategori Safety',
  ];
  const dev = trackData?.device || {};
  const ownerLabel =
    Array.isArray(dev.ownerAccounts) && dev.ownerAccounts.length > 0
      ? dev.ownerAccounts.join('; ')
      : dev.primaryOwner || '';
  const points = Array.isArray(trackData?.points) ? trackData.points : [];
  const lines = [header.map(csvEscape).join(',')];

  for (const p of points) {
    const maps =
      typeof p.lat === 'number' && typeof p.lng === 'number'
        ? `https://www.google.com/maps?q=${p.lat},${p.lng}`
        : '';
    const statusLabel = p.isStop
      ? 'BERHENTI'
      : p.isSafetyAlarm
        ? 'ALARM'
        : p.speedKmh > 0
          ? 'BERGERAK'
          : 'DIAM';
    const accLabel = p.accOn === true ? 'ON' : p.accOn === false ? 'OFF' : '-';
    lines.push(
      [
        dev.trackerName || '',
        dev.imei || '',
        ownerLabel,
        p.localTime || p.occurredAt || '',
        statusLabel,
        p.speedKmh ?? 0,
        accLabel,
        p.headingDeg ?? 0,
        p.cumDistanceKm ?? 0,
        p.lat ?? '',
        p.lng ?? '',
        maps,
        p.satellites ?? '',
        p.isStop ? p.stopDuration || '00:00:00' : '',
        p.isSafetyAlarm ? p.eventName || '' : '',
        p.isSafetyAlarm ? p.alarmCategory || '' : '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function buildMultimediaReportCsv(report, filters = {}) {
  const header = [
    'Unit',
    'IMEI',
    'Akun Pemilik',
    'Waktu Mulai (WITA)',
    'Waktu Selesai (WITA)',
    'Tipe Media',
    'Channel',
    'Jenis Rekaman',
    'Kategori',
    'Event',
    'Durasi',
    'Ukuran File',
    'Nama File',
  ];
  const dev = report?.device || {};
  const ownerLabel =
    Array.isArray(dev.ownerAccounts) && dev.ownerAccounts.length > 0
      ? dev.ownerAccounts.join('; ')
      : dev.primaryOwner || '';
  let files = Array.isArray(report?.files) ? report.files : [];
  if (filters.mediaType === 'video' || filters.mediaType === 'image') {
    files = files.filter((f) => f.mediaType === filters.mediaType);
  }
  if (filters.channel) {
    const chNum = Number(filters.channel);
    if (Number.isFinite(chNum) && chNum > 0) {
      files = files.filter((f) => f.channel === chNum);
    }
  }
  if (filters.recordType === 'alarm' || filters.recordType === 'normal') {
    files = files.filter((f) => f.recordType === filters.recordType);
  }

  const lines = [header.map(csvEscape).join(',')];
  for (const f of files) {
    lines.push(
      [
        dev.trackerName || f.trackerName || '',
        dev.imei || f.imei || '',
        ownerLabel,
        f.startTime || '',
        f.endTime || '',
        f.mediaType === 'video' ? 'VIDEO' : 'IMAGE',
        f.channelLabel || `CH${f.channel}`,
        f.recordType === 'alarm' ? 'ALARM' : 'NORMAL',
        f.category || '',
        f.eventLabel || '',
        f.duration || '00:00:00',
        f.fileSizeLabel || '',
        f.fileName || '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function getLocalHour(isoStr, offsetHours = config.TIMEZONE_OFFSET_HOURS) {
  if (!isoStr) return null;
  const ms = new Date(isoStr).getTime();
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + offsetHours * 3600 * 1000);
  return local.getUTCHours();
}

function getLocalDateKey(dateInput, offsetHours = config.TIMEZONE_OFFSET_HOURS) {
  if (!dateInput) return null;
  const ms = dateInput instanceof Date ? dateInput.getTime() : new Date(dateInput).getTime();
  if (Number.isNaN(ms)) return null;
  const local = new Date(ms + offsetHours * 3600 * 1000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getShiftForHour(
  hour,
  dayStart = config.SHIFT_DAY_START_HOUR,
  nightStart = config.SHIFT_NIGHT_START_HOUR
) {
  if (dayStart < nightStart) {
    return hour >= dayStart && hour < nightStart ? 'day' : 'night';
  }
  return hour >= dayStart || hour < nightStart ? 'day' : 'night';
}

function formatTimezoneLabel(offsetHours) {
  if (offsetHours === 7) return 'WIB · UTC+7';
  if (offsetHours === 8) return 'WITA · UTC+8';
  if (offsetHours === 9) return 'WIT · UTC+9';
  return offsetHours >= 0 ? `UTC+${offsetHours}` : `UTC${offsetHours}`;
}

function padHourLabel(h) {
  return `${String(h).padStart(2, '0')}:00`;
}

function computeFatigueEscalations(alarms, devices = [], nowMs = Date.now(), opts = {}) {
  const windowMin = opts.windowMin ?? config.FATIGUE_ESCALATION_WINDOW_MIN;
  const threshold = opts.threshold ?? config.FATIGUE_ESCALATION_THRESHOLD;
  const windowMs = windowMin * 60 * 1000;
  const cutoff = nowMs - windowMs;
  const deviceByImei = new Map(devices.map((d) => [d.imei, d]));
  const grouped = new Map();

  for (const a of alarms) {
    if (a.validation === 'false_alarm') continue;
    if (!isFatigueAlarmCode(a.eventCode)) continue;
    const occurredMs = new Date(a.occurredAt).getTime();
    if (Number.isNaN(occurredMs) || occurredMs < cutoff) continue;

    let g = grouped.get(a.imei);
    if (!g) {
      const dev = deviceByImei.get(a.imei);
      g = {
        imei: a.imei,
        trackerName: a.trackerName || dev?.trackerName || `MDVR-${String(a.imei).slice(-4)}`,
        countInWindow: 0,
        severeCount: 0,
        trueCount: 0,
        latestMs: 0,
        latestAt: a.occurredAt,
        latestEventName: a.eventName,
        speedKmh: dev?.speedKmh ?? a.speedKmh ?? 0,
        events: new Map(),
      };
      grouped.set(a.imei, g);
    }
    g.countInWindow++;
    if (isSevereFatigueCode(a.eventCode)) g.severeCount++;
    if (a.validation === 'true_alarm') g.trueCount++;
    if (occurredMs >= g.latestMs) {
      g.latestMs = occurredMs;
      g.latestAt = a.occurredAt;
      g.latestEventName = a.eventName;
      if (typeof a.speedKmh === 'number') g.speedKmh = a.speedKmh;
    }
    g.events.set(a.eventName, (g.events.get(a.eventName) || 0) + 1);
  }

  const escalations = [];
  for (const g of grouped.values()) {
    // Escalation aktif jika 1 unit mengalami >= 2 kejadian Fatigue (#657 / #673) dalam 30 menit
    if (g.countInWindow < threshold) continue;

    const riskLevel = 'critical';
    const breakdown = Array.from(g.events.entries())
      .map(([eventName, count]) => ({ eventName, count }))
      .sort((a, b) => b.count - a.count);

    escalations.push({
      imei: g.imei,
      trackerName: g.trackerName,
      riskLevel,
      countInWindow: g.countInWindow,
      severeCount: g.severeCount,
      trueCount: g.trueCount,
      windowMin,
      threshold,
      latestAt: g.latestAt,
      latestEventName: g.latestEventName,
      speedKmh: g.speedKmh,
      breakdown,
      recommendation: 'SEGERA HUBUNGI DRIVER & INSTRUKSIKAN BERHENTI ISTIRAHAT',
    });
  }

  return escalations.sort((a, b) => {
    if (a.riskLevel !== b.riskLevel) return a.riskLevel === 'critical' ? -1 : 1;
    if (b.countInWindow !== a.countInWindow) return b.countInWindow - a.countInWindow;
    return (b.latestAt || '').localeCompare(a.latestAt || '');
  });
}

function matchesValidationFilter(alarm, validation) {
  if (!validation) return true;
  if (validation === 'true_alarm') return alarm.validation === 'true_alarm';
  if (validation === 'false_alarm') return alarm.validation === 'false_alarm';
  if (validation === 'unvalidated') return !alarm.validation;
  return true;
}

function buildReportSummary(alarms, devices, { from, to, imei } = {}, opts = {}) {
  const tzOffset = opts.timezoneOffsetHours ?? config.TIMEZONE_OFFSET_HOURS;
  const shiftDayStart = opts.shiftDayStartHour ?? config.SHIFT_DAY_START_HOUR;
  const shiftNightStart = opts.shiftNightStartHour ?? config.SHIFT_NIGHT_START_HOUR;

  const totalAlarms = alarms.length;
  let openAlarms = 0;
  let acknowledgedAlarms = 0;
  let resolvedAlarms = 0;
  let trueAlarms = 0;
  let falseAlarms = 0;
  let unvalidatedAlarms = 0;
  let criticalAlarms = 0;
  let highAlarms = 0;
  let mediumAlarms = 0;
  let lowAlarms = 0;
  let maxSpeedKmh = 0;

  const eventMap = new Map();
  const deviceMap = new Map();
  const bucketMap = new Map();
  const dailyMap = new Map();

  const createDailyBucket = (dateKey) => ({
    date: dateKey,
    total: 0,
    dms: 0,
    adasBsd: 0,
    overspeed: 0,
    critical: 0,
    trueAlarms: 0,
    falseAlarms: 0,
    unitSet: new Set(),
    speedSum: 0,
    speedCount: 0,
    movingSpeedSum: 0,
    movingSpeedCount: 0,
    maxSpeedKmh: 0,
    overspeedPeakKmh: 0,
  });

  // Pre-seed semua hari kalender (waktu lokal) dalam rentang [from..to] agar garis tren kontinu tanpa bolong
  const seedStartMs = from ? new Date(from).getTime() : Date.now() - 24 * 3600 * 1000;
  const seedEndMs = to ? new Date(to).getTime() : Date.now();
  if (!Number.isNaN(seedStartMs) && !Number.isNaN(seedEndMs) && seedEndMs >= seedStartMs) {
    const startKey = getLocalDateKey(seedStartMs, tzOffset);
    const endKey = getLocalDateKey(seedEndMs, tzOffset);
    if (startKey && endKey) {
      let cur = new Date(`${startKey}T00:00:00Z`).getTime();
      const endDayMs = new Date(`${endKey}T00:00:00Z`).getTime();
      let guard = 0;
      while (cur <= endDayMs && guard < 366) {
        const dKey = new Date(cur).toISOString().slice(0, 10);
        dailyMap.set(dKey, createDailyBucket(dKey));
        cur += 24 * 3600 * 1000;
        guard++;
      }
    }
  }

  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: padHourLabel(hour),
    shift: getShiftForHour(hour, shiftDayStart, shiftNightStart),
    total: 0,
    fatigueCount: 0,
    adasBsdCount: 0,
    overspeedCount: 0,
    trueAlarms: 0,
    falseAlarms: 0,
    criticalAlarms: 0,
  }));
  const shiftStats = {
    day: { total: 0, fatigueCount: 0, trueAlarms: 0, falseAlarms: 0, criticalAlarms: 0 },
    night: { total: 0, fatigueCount: 0, trueAlarms: 0, falseAlarms: 0, criticalAlarms: 0 },
  };
  let drowsyWindowTotal = 0;
  let drowsyWindowFatigue = 0;
  let fleetMovingSpeedSum = 0;
  let fleetMovingSpeedCount = 0;
  let fleetAllSpeedSum = 0;
  let fleetAllSpeedCount = 0;
  let totalOverspeedEvents = 0;

  for (const d of devices) {
    if (imei && d.imei !== imei) continue;
    deviceMap.set(d.imei, {
      imei: d.imei,
      trackerName: d.trackerName,
      trackerType: d.trackerType,
      ownerAccounts: Array.isArray(d.ownerAccounts) ? d.ownerAccounts : [],
      primaryOwner: d.primaryOwner || '',
      online: d.online,
      totalAlarms: 0,
      openAlarms: 0,
      criticalAlarms: 0,
      trueAlarms: 0,
      falseAlarms: 0,
      unvalidatedAlarms: 0,
      maxSpeedKmh: 0,
      speedSum: 0,
      speedCount: 0,
      movingSpeedSum: 0,
      movingSpeedCount: 0,
      overspeedCount: 0,
      maxOverspeedKmh: 0,
      eventCounts: new Map(),
    });
  }

  const fromMs = from ? new Date(from).getTime() : 0;
  const toMs = to ? new Date(to).getTime() : Date.now();
  const useHourly = fromMs > 0 ? (toMs - fromMs) / 3600000 <= 48 : true;
  const substrLen = useHourly ? 13 : 10;

  for (const a of alarms) {
    if (a.status === 'open') openAlarms++;
    else if (a.status === 'acknowledged') acknowledgedAlarms++;
    else if (a.status === 'resolved') resolvedAlarms++;

    if (a.validation === 'true_alarm') trueAlarms++;
    else if (a.validation === 'false_alarm') falseAlarms++;
    else unvalidatedAlarms++;

    if (a.severity === 'critical') criticalAlarms++;
    else if (a.severity === 'high') highAlarms++;
    else if (a.severity === 'medium') mediumAlarms++;
    else lowAlarms++;

    const spd = typeof a.speedKmh === 'number' && Number.isFinite(a.speedKmh) ? a.speedKmh : null;
    const isOverspeed = a.eventCode === 19 || a.category === 'OVERSPEED';
    if (spd !== null) {
      if (spd > maxSpeedKmh) maxSpeedKmh = spd;
      fleetAllSpeedSum += spd;
      fleetAllSpeedCount++;
      if (spd > 0) {
        fleetMovingSpeedSum += spd;
        fleetMovingSpeedCount++;
      }
    }
    if (isOverspeed) totalOverspeedEvents++;

    // Shift & 24-Hour DMS Profile (WITA / UTC+offset)
    const localHour = getLocalHour(a.occurredAt, tzOffset);
    if (localHour !== null && hourly[localHour]) {
      const slot = hourly[localHour];
      const sh = shiftStats[slot.shift];
      const isDms = isFatigueAlarmCode(a.eventCode) || a.category === 'DMS';

      slot.total++;
      sh.total++;
      if (isDms) {
        slot.fatigueCount++;
        sh.fatigueCount++;
      } else if (a.category === 'ADAS' || a.category === 'BSD') {
        slot.adasBsdCount++;
      } else if (a.category === 'OVERSPEED') {
        slot.overspeedCount++;
      }
      if (a.validation === 'true_alarm') {
        slot.trueAlarms++;
        sh.trueAlarms++;
      } else if (a.validation === 'false_alarm') {
        slot.falseAlarms++;
        sh.falseAlarms++;
      }
      if (a.severity === 'critical') {
        slot.criticalAlarms++;
        sh.criticalAlarms++;
      }
      if (localHour >= 0 && localHour <= 5) {
        drowsyWindowTotal++;
        if (isDms) drowsyWindowFatigue++;
      }
    }

    // By Event
    let ev = eventMap.get(a.eventCode);
    if (!ev) {
      ev = {
        eventCode: a.eventCode,
        eventName: a.eventName,
        category: a.category,
        severity: a.severity,
        count: 0,
        trueAlarms: 0,
        falseAlarms: 0,
        unvalidatedAlarms: 0,
      };
      eventMap.set(a.eventCode, ev);
    }
    ev.count++;
    if (a.validation === 'true_alarm') ev.trueAlarms++;
    else if (a.validation === 'false_alarm') ev.falseAlarms++;
    else ev.unvalidatedAlarms++;

    // Daily aggregate bucket
    const dayKey = getLocalDateKey(a.occurredAt, tzOffset);
    if (dayKey) {
      let dBucket = dailyMap.get(dayKey);
      if (!dBucket) {
        dBucket = createDailyBucket(dayKey);
        dailyMap.set(dayKey, dBucket);
      }
      dBucket.total++;
      if (a.category === 'DMS') dBucket.dms++;
      else if (a.category === 'ADAS' || a.category === 'BSD') dBucket.adasBsd++;
      else if (a.category === 'OVERSPEED') dBucket.overspeed++;
      if (a.severity === 'critical') dBucket.critical++;
      if (a.validation === 'true_alarm') dBucket.trueAlarms++;
      else if (a.validation === 'false_alarm') dBucket.falseAlarms++;
      if (a.imei) dBucket.unitSet.add(a.imei);
      if (spd !== null) {
        dBucket.speedSum += spd;
        dBucket.speedCount++;
        if (spd > 0) {
          dBucket.movingSpeedSum += spd;
          dBucket.movingSpeedCount++;
        }
        if (spd > dBucket.maxSpeedKmh) dBucket.maxSpeedKmh = spd;
        if (isOverspeed && spd > dBucket.overspeedPeakKmh) dBucket.overspeedPeakKmh = spd;
      }
    }

    // Timeline bucket
    const rawKey = (a.occurredAt || '').slice(0, substrLen);
    if (rawKey) {
      const bucketKey = useHourly ? `${rawKey}:00Z` : rawKey;
      let b = bucketMap.get(bucketKey);
      if (!b) {
        b = { bucket: bucketKey, total: 0, critical: 0, high: 0, medium: 0, low: 0 };
        bucketMap.set(bucketKey, b);
      }
      b.total++;
      if (b[a.severity] !== undefined) b[a.severity]++;
    }

    // By Device
    let dv = deviceMap.get(a.imei);
    if (!dv) {
      dv = {
        imei: a.imei,
        trackerName: a.trackerName,
        trackerType: a.trackerType || 'MD600',
        ownerAccounts: Array.isArray(a.ownerAccounts) ? a.ownerAccounts : [],
        primaryOwner: a.primaryOwner || '',
        online: false,
        totalAlarms: 0,
        openAlarms: 0,
        criticalAlarms: 0,
        trueAlarms: 0,
        falseAlarms: 0,
        unvalidatedAlarms: 0,
        maxSpeedKmh: 0,
        speedSum: 0,
        speedCount: 0,
        movingSpeedSum: 0,
        movingSpeedCount: 0,
        overspeedCount: 0,
        maxOverspeedKmh: 0,
        eventCounts: new Map(),
      };
      deviceMap.set(a.imei, dv);
    }
    dv.totalAlarms++;
    if (a.status === 'open') dv.openAlarms++;
    if (a.severity === 'critical') dv.criticalAlarms++;
    if (a.validation === 'true_alarm') dv.trueAlarms++;
    else if (a.validation === 'false_alarm') dv.falseAlarms++;
    else dv.unvalidatedAlarms++;
    if (spd !== null) {
      if (spd > dv.maxSpeedKmh) dv.maxSpeedKmh = spd;
      dv.speedSum += spd;
      dv.speedCount++;
      if (spd > 0) {
        dv.movingSpeedSum += spd;
        dv.movingSpeedCount++;
      }
      if (isOverspeed && spd > dv.maxOverspeedKmh) dv.maxOverspeedKmh = spd;
    }
    if (isOverspeed) dv.overspeedCount++;
    dv.eventCounts.set(a.eventName, (dv.eventCounts.get(a.eventName) || 0) + 1);
  }

  const byEvent = Array.from(eventMap.values())
    .sort((a, b) => b.count - a.count)
    .map((e) => ({
      ...e,
      percentage: totalAlarms > 0 ? Number(((e.count / totalAlarms) * 100).toFixed(1)) : 0,
    }));

  const timeline = Array.from(bucketMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));

  const dailyTrend = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      total: d.total,
      dms: d.dms,
      adasBsd: d.adasBsd,
      overspeed: d.overspeed,
      critical: d.critical,
      trueAlarms: d.trueAlarms,
      falseAlarms: d.falseAlarms,
      activeUnits: d.unitSet.size,
      avgSpeedKmh:
        d.movingSpeedCount > 0
          ? Number((d.movingSpeedSum / d.movingSpeedCount).toFixed(1))
          : d.speedCount > 0
          ? Number((d.speedSum / d.speedCount).toFixed(1))
          : 0,
      maxSpeedKmh: d.maxSpeedKmh,
      overspeedPeakKmh: d.overspeed > 0 ? d.overspeedPeakKmh || d.maxSpeedKmh : null,
    }));

  const speedByUnit = Array.from(deviceMap.values())
    .filter((d) => d.speedCount > 0 || d.maxSpeedKmh > 0 || d.overspeedCount > 0)
    .map((d) => {
      const avgSpeedKmh =
        d.movingSpeedCount > 0
          ? Number((d.movingSpeedSum / d.movingSpeedCount).toFixed(1))
          : d.speedCount > 0
          ? Number((d.speedSum / d.speedCount).toFixed(1))
          : d.maxSpeedKmh;
      return {
        imei: d.imei,
        trackerName: d.trackerName,
        avgSpeedKmh,
        maxSpeedKmh: d.maxSpeedKmh,
        overspeedCount: d.overspeedCount,
        overspeedPeakKmh: d.overspeedCount > 0 ? d.maxOverspeedKmh || d.maxSpeedKmh : null,
        hasOverspeed: d.overspeedCount > 0,
        sampleCount: d.speedCount,
      };
    })
    .sort((a, b) => {
      if (a.hasOverspeed !== b.hasOverspeed) return a.hasOverspeed ? -1 : 1;
      return b.avgSpeedKmh - a.avgSpeedKmh;
    });

  const fleetAvgSpeedKmh =
    fleetMovingSpeedCount > 0
      ? Number((fleetMovingSpeedSum / fleetMovingSpeedCount).toFixed(1))
      : fleetAllSpeedCount > 0
      ? Number((fleetAllSpeedSum / fleetAllSpeedCount).toFixed(1))
      : 0;

  const overspeedUnitsCount = speedByUnit.filter((u) => u.hasOverspeed).length;

  const byDevice = Array.from(deviceMap.values())
    .map((d) => {
      let topEvent = '-';
      let topCount = 0;
      for (const [name, cnt] of d.eventCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topEvent = name;
        }
      }
      return {
        imei: d.imei,
        trackerName: d.trackerName,
        trackerType: d.trackerType,
        ownerAccounts: d.ownerAccounts || [],
        primaryOwner: d.primaryOwner || '',
        online: d.online,
        totalAlarms: d.totalAlarms,
        openAlarms: d.openAlarms,
        criticalAlarms: d.criticalAlarms,
        trueAlarms: d.trueAlarms,
        falseAlarms: d.falseAlarms,
        unvalidatedAlarms: d.unvalidatedAlarms,
        topEvent,
        maxSpeedKmh: d.maxSpeedKmh,
      };
    })
    .sort((a, b) => b.totalAlarms - a.totalAlarms);

  const handled = acknowledgedAlarms + resolvedAlarms;
  const validatedTotal = trueAlarms + falseAlarms;
  const aiAccuracyPct =
    validatedTotal > 0 ? Number(((trueAlarms / validatedTotal) * 100).toFixed(1)) : null;
  const activeDevices = devices.filter((d) => d.online && (!imei || d.imei === imei)).length;

  const maxHourlyTotal = hourly.reduce((mx, h) => Math.max(mx, h.total), 0);
  const hourlyProfile = hourly.map((h) => ({
    ...h,
    intensity: maxHourlyTotal > 0 ? Number((h.total / maxHourlyTotal).toFixed(2)) : 0,
  }));

  let peakHour = null;
  let peakFatigueHour = null;
  for (const h of hourlyProfile) {
    if (h.total > 0 && (!peakHour || h.total > peakHour.total)) peakHour = h;
    if (h.fatigueCount > 0 && (!peakFatigueHour || h.fatigueCount > peakFatigueHour.fatigueCount)) {
      peakFatigueHour = h;
    }
  }

  const dayPct = totalAlarms > 0 ? Number(((shiftStats.day.total / totalAlarms) * 100).toFixed(1)) : 0;
  const nightPct = totalAlarms > 0 ? Number(((shiftStats.night.total / totalAlarms) * 100).toFixed(1)) : 0;
  const totalFatigueAll = shiftStats.day.fatigueCount + shiftStats.night.fatigueCount;

  return {
    range: { from, to, imei, granularity: useHourly ? 'hour' : 'day' },
    kpis: {
      totalAlarms,
      openAlarms,
      acknowledgedAlarms,
      resolvedAlarms,
      trueAlarms,
      falseAlarms,
      unvalidatedAlarms,
      aiAccuracyPct,
      criticalAlarms,
      handledRatePct: totalAlarms > 0 ? Number(((handled / totalAlarms) * 100).toFixed(1)) : null,
      activeDevices,
      totalDevices: imei ? 1 : devices.length,
      maxSpeedKmh,
      topViolation: byEvent[0] || null,
    },
    bySeverity: [
      { severity: 'critical', count: criticalAlarms },
      { severity: 'high', count: highAlarms },
      { severity: 'medium', count: mediumAlarms },
      { severity: 'low', count: lowAlarms },
    ],
    byStatus: { open: openAlarms, acknowledged: acknowledgedAlarms, resolved: resolvedAlarms },
    byValidation: {
      trueAlarms,
      falseAlarms,
      unvalidatedAlarms,
      aiAccuracyPct,
    },
    shiftAnalytics: {
      timezoneOffsetHours: tzOffset,
      timezoneLabel: formatTimezoneLabel(tzOffset),
      dayShiftLabel: `Shift Siang (${padHourLabel(shiftDayStart)}–${padHourLabel(shiftNightStart)})`,
      nightShiftLabel: `Shift Malam (${padHourLabel(shiftNightStart)}–${padHourLabel(shiftDayStart)})`,
      day: { ...shiftStats.day, percentage: dayPct },
      night: { ...shiftStats.night, percentage: nightPct },
      peakHour,
      peakFatigueHour,
      drowsyWindow: {
        label: '00:00–05:59',
        total: drowsyWindowTotal,
        fatigueCount: drowsyWindowFatigue,
        fatigueSharePct:
          totalFatigueAll > 0 ? Number(((drowsyWindowFatigue / totalFatigueAll) * 100).toFixed(1)) : 0,
      },
    },
    hourlyProfile,
    dailyTrend,
    speedAnalytics: {
      fleetAvgSpeedKmh,
      fleetMaxSpeedKmh: maxSpeedKmh,
      totalOverspeedEvents,
      overspeedUnitsCount,
      byUnit: speedByUnit,
      daily: dailyTrend.map((d) => ({
        date: d.date,
        avgSpeedKmh: d.avgSpeedKmh,
        maxSpeedKmh: d.maxSpeedKmh,
        overspeedCount: d.overspeed,
        overspeedPeakKmh: d.overspeedPeakKmh,
      })),
    },
    byEvent,
    timeline,
    byDevice,
  };
}

module.exports = {
  csvEscape,
  buildAlarmsCsv,
  buildTripReportCsv,
  buildGeofenceReportCsv,
  buildHistoryTrackCsv,
  buildMultimediaReportCsv,
  getLocalHour,
  getLocalDateKey,
  getShiftForHour,
  padHourLabel,
  computeFatigueEscalations,
  matchesValidationFilter,
  buildReportSummary,
};
