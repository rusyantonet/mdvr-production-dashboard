'use strict';

const fs = require('fs');
const tls = require('tls');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const {
  EVENT_NAMES,
  getEventName,
  ALLOWED_ALARM_CATEGORIES,
  getAlarmCategory,
  isAllowedAlarmCategory,
  ALLOWED_ALARM_CODES,
  FATIGUE_ESCALATION_CODES,
  SEVERE_FATIGUE_CODES,
  isFatigueAlarmCode,
  isSevereFatigueCode,
  getAlarmSeverity,
  MS06_ACC_BIT_MASK,
  parseAccStatus,
  NETWORK_CODE_LABELS,
  normalizeNetworkType,
} = require('./ms06/eventCatalog');

// SEC-05: Ephemeral in-process AES-256-GCM key untuk menyamarkan kredensial transien di heap RAM
const EPHEMERAL_CRED_KEY = crypto.randomBytes(32);

function encryptTransientSecret(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', EPHEMERAL_CRED_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv, tag, data: encrypted };
}

function decryptTransientSecret(box) {
  if (!box || !box.iv || !box.tag || !box.data) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', EPHEMERAL_CRED_KEY, box.iv);
  decipher.setAuthTag(box.tag);
  return Buffer.concat([decipher.update(box.data), decipher.final()]).toString('utf8');
}

function hasInvalidCredentialControlChars(value) {
  return /[\r\n\0]/.test(String(value ?? ''));
}

// AUTH-02: Parse klaim `exp` (detik Unix epoch) dari payload JWT Base64URL
function parseJwtExpMs(jwtToken) {
  if (!jwtToken || typeof jwtToken !== 'string') return null;
  const parts = jwtToken.split('.');
  if (parts.length < 2) return null;
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const payload = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    if (typeof payload?.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

// AUTH-01: Deteksi konsisten untuk token Web MS06 kedaluwarsa (HTTP 401 maupun HTTP 200 state:false)
function isWebAuthExpiredResponse(status, json) {
  if (status === 401) return true;
  if (!json || typeof json !== 'object') return false;
  if (json.state === false) {
    const code = Number(json.code);
    if (code === 401 || code === 403) return true;
    const msg = String(json.message || json.errorMessage || '').toLowerCase();
    if (/token|auth|login|unauthoriz|expired|session|jwt/i.test(msg)) {
      return true;
    }
  }
  return false;
}

function formatMs06LocalPlus8(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  // MS06 web login menggunakan timezone=480 (UTC+8 / WITA)
  const local = new Date(d.getTime() + 8 * 3600 * 1000);
  return (
    `${local.getUTCFullYear()}-${pad2(local.getUTCMonth() + 1)}-${pad2(local.getUTCDate())}` +
    `+${pad2(local.getUTCHours())}:${pad2(local.getUTCMinutes())}:${pad2(local.getUTCSeconds())}`
  );
}

function formatMs06LocalPlus8Space(dateInput) {
  return formatMs06LocalPlus8(dateInput).replace('+', ' ');
}

function normalizeDriverName(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === '-' || lower === '--' || lower === 'null' || lower === 'undefined' || lower === 'n/a' || lower === 'none') {
    return null;
  }
  return s;
}

function normalizeDriverText(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '--' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return null;
  }
  return s;
}

function extractDriverMeta(...sources) {
  let driverName = null;
  let driverCode = null;
  let driverPhone = null;
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    if (!driverName) {
      driverName = normalizeDriverName(
        src.driverName ??
          src.driver_name ??
          src.DriverName ??
          src.driver?.driverName ??
          src.driver?.driver_name ??
          src.driverInfo?.driverName ??
          src.driverInfo?.driver_name
      );
    }
    if (!driverCode) {
      driverCode = normalizeDriverText(
        src.driverCode ??
          src.driver_code ??
          src.icCard ??
          src.ic_card ??
          src.driver?.driver_code ??
          src.driver?.icCard
      );
    }
    if (!driverPhone) {
      driverPhone = normalizeDriverText(
        src.driverPhone ??
          src.driver_phone ??
          src.driverCellphone ??
          src.driver_cellphone ??
          src.driver?.driver_cellphone ??
          src.driver?.driver_phone
      );
    }
    if (driverName && driverCode && driverPhone) break;
  }
  return { driverName, driverCode, driverPhone };
}

function parseFlexibleMs06TimestampMs(raw) {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (s.includes('T') && (s.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(s))) {
    const ms = new Date(s).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const plus8 = parseMs06Plus8ToMs(s);
  if (plus8 !== null) return plus8;
  const utcIso = parseMs06UtcToIso(s);
  if (utcIso) {
    const ms = new Date(utcIso).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function parseAlarmDriverRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const nestedLoc = raw.tracker_location || raw.lastLoc || raw.location || null;
  const nestedTracker = raw.tracker || null;
  const driverMeta = extractDriverMeta(raw, nestedLoc, nestedTracker);
  if (!driverMeta.driverName) return null;

  const rawId =
    raw.alarm_info_auto_id ??
    raw.alarmInfoAutoId ??
    raw.alarmId ??
    raw.id ??
    nestedLoc?.id ??
    null;
  const ms06Id =
    rawId !== null && rawId !== undefined && String(rawId).trim() !== ''
      ? String(rawId).trim()
      : null;

  const imei = String(
    raw.imei ??
      raw.sn_imei_id ??
      raw.IMEI ??
      nestedLoc?.sn_imei_id ??
      nestedTracker?.imei ??
      ''
  ).trim();
  const trackerName = String(
    raw.trackerName ??
      raw.tracker_name ??
      raw.monitor_object ??
      raw.carName ??
      nestedLoc?.tracker_name ??
      nestedTracker?.name ??
      ''
  ).trim();
  const eventCodeRaw =
    raw.eventId ??
    raw.event_id ??
    raw.alarm_id ??
    raw.alarmIdType ??
    raw.meitrackeventid ??
    nestedLoc?.alarm_id ??
    null;
  const eventCode =
    eventCodeRaw !== null && eventCodeRaw !== undefined && Number.isFinite(Number(eventCodeRaw))
      ? Number(eventCodeRaw)
      : null;
  const occurredMs =
    parseFlexibleMs06TimestampMs(
      raw.gpsTime ??
        raw.timestamp ??
        raw.start_time ??
        raw.alarmTime ??
        raw.l_datetime ??
        nestedLoc?.gps_info?.l_datetime ??
        raw.receivedTime ??
        raw.r_datetime
    ) ?? null;

  return {
    ms06Id,
    imei,
    trackerName,
    eventCode,
    occurredMs,
    driverName: driverMeta.driverName,
    driverCode: driverMeta.driverCode,
    driverPhone: driverMeta.driverPhone,
  };
}

function buildAlarmDriverIndex(records = []) {
  const byMs06Id = new Map();
  const byImeiEvent = new Map();
  const byNameEvent = new Map();
  for (const rec of records) {
    if (!rec || !rec.driverName) continue;
    if (rec.ms06Id && !byMs06Id.has(rec.ms06Id)) {
      byMs06Id.set(rec.ms06Id, rec);
    }
    if (rec.imei && rec.eventCode !== null && rec.occurredMs !== null) {
      const k = `${rec.imei}|${rec.eventCode}`;
      let arr = byImeiEvent.get(k);
      if (!arr) {
        arr = [];
        byImeiEvent.set(k, arr);
      }
      arr.push(rec);
    }
    if (rec.trackerName && rec.eventCode !== null && rec.occurredMs !== null) {
      const k = `${rec.trackerName.toLowerCase()}|${rec.eventCode}`;
      let arr = byNameEvent.get(k);
      if (!arr) {
        arr = [];
        byNameEvent.set(k, arr);
      }
      arr.push(rec);
    }
  }
  return { byMs06Id, byImeiEvent, byNameEvent };
}

function matchAlarmDriver(alarm, driverIndex, toleranceMs = 60 * 1000) {
  if (!alarm || !driverIndex) return null;
  if (alarm.ms06Id !== null && alarm.ms06Id !== undefined) {
    const exact = driverIndex.byMs06Id.get(String(alarm.ms06Id));
    if (exact) return exact;
  }
  const alarmMs = new Date(alarm.occurredAt).getTime();
  if (Number.isNaN(alarmMs)) return null;

  const findClosest = (candidates) => {
    if (!candidates || candidates.length === 0) return null;
    let best = null;
    let bestDiff = Infinity;
    for (const c of candidates) {
      const diff = Math.abs(c.occurredMs - alarmMs);
      if (diff <= toleranceMs && diff < bestDiff) {
        best = c;
        bestDiff = diff;
      }
    }
    return best;
  };

  if (alarm.imei) {
    const byImei = findClosest(driverIndex.byImeiEvent.get(`${alarm.imei}|${alarm.eventCode}`));
    if (byImei) return byImei;
  }
  if (alarm.trackerName) {
    const byName = findClosest(
      driverIndex.byNameEvent.get(`${String(alarm.trackerName).toLowerCase()}|${alarm.eventCode}`)
    );
    if (byName) return byName;
  }
  return null;
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function buildMultipartFormData(fields) {
  const boundary = `----MineSafeDriveBoundary${crypto.randomBytes(8).toString('hex')}`;
  const chunks = [];
  for (const [name, value] of fields) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value ?? '')}\r\n`,
        'utf8'
      )
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    boundary,
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

function extractHistoryItemMedia(item, imei) {
  let snapshotFile = null;
  let videoFile = null;
  let channel = null;

  // Catatan: MS06 menggunakan typo "meidaInfo" di respons /Location/GetHistories
  const mediaInfo = item?.meidaInfo || item?.mediaInfo || null;
  if (mediaInfo && typeof mediaInfo === 'object') {
    const picList = Array.isArray(mediaInfo.picList) ? mediaInfo.picList : [];
    for (const pic of picList) {
      const candidate =
        (pic?.path && /\.(jpg|jpeg|png)$/i.test(String(pic.path)) ? String(pic.path) : null) ||
        (pic?.path1 ? String(pic.path1).split(/[\\/]/).pop() : null);
      if (candidate && /\.(jpg|jpeg|png)$/i.test(candidate)) {
        snapshotFile = candidate.trim();
        if (channel === null && Number.isFinite(Number(pic?.chno))) {
          channel = Number(pic.chno);
        }
        break;
      }
    }
    const videoList = Array.isArray(mediaInfo.videoList) ? mediaInfo.videoList : [];
    for (const vid of videoList) {
      const candidate =
        (vid?.path1 ? String(vid.path1).split(/[\\/]/).pop() : null) ||
        (vid?.path && /\.(mp4|avmsg|avi)$/i.test(String(vid.path)) ? String(vid.path) : null);
      if (candidate && /\.(mp4|avmsg|avi)$/i.test(candidate)) {
        videoFile = candidate.trim();
        if (channel === null && Number.isFinite(Number(vid?.chno))) {
          channel = Number(vid.chno);
        }
        break;
      }
    }
  }

  // Fallback ke extendAlarmInfo (format: "xxx.jpg,2,1,2,xxx.mp4")
  const extInfo = String(item?.extendAlarmInfo || '').trim();
  if (extInfo && (!snapshotFile || !videoFile)) {
    for (const token of extInfo.split(',')) {
      const t = token.trim();
      if (!snapshotFile && /\.(jpg|jpeg|png)$/i.test(t)) snapshotFile = t;
      if (!videoFile && /\.(avmsg|mp4|avi)$/i.test(t)) videoFile = t;
    }
  }

  if (!snapshotFile && !videoFile) return null;
  const cleanImei = String(imei || '').trim();
  return {
    channel,
    snapshotFile,
    snapshotUrl: snapshotFile
      ? `/api/media/download?imei=${encodeURIComponent(cleanImei)}&file=${encodeURIComponent(snapshotFile)}`
      : null,
    videoFile,
    videoUrl: videoFile
      ? `/api/media/download?imei=${encodeURIComponent(cleanImei)}&file=${encodeURIComponent(videoFile)}&playable=1`
      : null,
    videoDownloadUrl: videoFile
      ? `/api/media/download?imei=${encodeURIComponent(cleanImei)}&file=${encodeURIComponent(videoFile)}&download=1`
      : null,
  };
}

function angularDiffDeg(a, b) {
  const diff = Math.abs(((Number(a) || 0) - (Number(b) || 0) + 540) % 360 - 180);
  return diff;
}

function speedZoneBand(speedKmh) {
  if (speedKmh > 50) return 2;
  if (speedKmh > 35) return 1;
  return 0;
}

/**
 * Meringkas titik rute padat (mis. interval 1 detik / 40.000+ titik dalam 24 jam) ke maks. `maxRenderPoints`
 * agar Leaflet & playback tetap mulus 60 FPS sambil mempertahankan 100% titik awal/akhir, semua Stop,
 * semua Alarm Safety, transisi ACC, belokan tajam, perubahan zona kecepatan, dan pemetaan pointIndex.
 */
function simplifyHistoryTrackPoints(points, stops, alarmPins, maxRenderPoints = 3000) {
  const cap = Math.max(0, Number(maxRenderPoints) || 0);
  if (cap <= 0 || points.length <= cap) {
    return {
      points,
      stops,
      alarmPins,
      simplified: false,
      originalValidPoints: points.length,
    };
  }

  const n = points.length;
  const keep = new Set([0, n - 1]);

  // 1. Wajib simpan 100% titik Stop, Alarm Safety, dan perubahan ACC ON/OFF
  for (let i = 1; i < n - 1; i += 1) {
    const p = points[i];
    if (p.isStop || p.isSafetyAlarm || p.accOn !== points[i - 1].accOn) {
      keep.add(i);
    }
  }

  // 2. Kumpulkan kandidat titik penting (belokan >= 18°, pindah zona kecepatan, lonjakan speed >= 10 km/h)
  const important = [];
  for (let i = 1; i < n - 1; i += 1) {
    if (keep.has(i)) continue;
    const prev = points[i - 1];
    const cur = points[i];
    const headingJump = angularDiffDeg(cur.headingDeg, prev.headingDeg);
    const speedJump = Math.abs(cur.speedKmh - prev.speedKmh);
    const bandChanged = speedZoneBand(cur.speedKmh) !== speedZoneBand(prev.speedKmh);
    if (bandChanged || headingJump >= 18 || speedJump >= 10) {
      important.push(i);
    }
  }

  const remainingAfterMandatory = Math.max(0, cap - keep.size);
  if (remainingAfterMandatory > 0 && important.length > 0) {
    // Sisakan minimal 30% slot untuk distribusi merata sepanjang timeline bila kandidat penting sangat banyak
    const importantBudget = Math.max(
      Math.floor(remainingAfterMandatory * 0.7),
      remainingAfterMandatory - Math.floor(cap * 0.3)
    );
    if (important.length <= importantBudget) {
      for (const idx of important) keep.add(idx);
    } else if (importantBudget > 0) {
      const stride = important.length / importantBudget;
      for (let k = 0; k < importantBudget; k += 1) {
        keep.add(important[Math.min(important.length - 1, Math.floor(k * stride))]);
      }
    }
  }

  // 3. Isi sisa kuota secara merata sepanjang timeline agar scrubbing halus dari awal sampai akhir
  const remainingUniform = Math.max(0, cap - keep.size);
  if (remainingUniform > 0) {
    const step = (n - 1) / (remainingUniform + 1);
    for (let k = 1; k <= remainingUniform; k += 1) {
      const idx = Math.min(n - 2, Math.max(1, Math.round(k * step)));
      keep.add(idx);
    }
  }

  const sortedIndices = Array.from(keep).sort((a, b) => a - b);
  const oldToNew = new Map();
  const simplifiedPoints = sortedIndices.map((oldIdx, newIdx) => {
    oldToNew.set(oldIdx, newIdx);
    return {
      ...points[oldIdx],
      index: newIdx,
    };
  });

  const remappedStops = stops.map((st) => ({
    ...st,
    pointIndex: oldToNew.get(st.pointIndex) ?? 0,
  }));
  const remappedAlarms = alarmPins.map((pin) => ({
    ...pin,
    pointIndex: oldToNew.get(pin.pointIndex) ?? 0,
  }));

  return {
    points: simplifiedPoints,
    stops: remappedStops,
    alarmPins: remappedAlarms,
    simplified: true,
    originalValidPoints: n,
  };
}

function parseHistoryTrackPayload(rawItems, options = {}) {
  const imei = String(options.imei || '').trim();
  const trackerName = String(options.trackerName || '').trim();
  const totalRawRecords = Number(options.totalRawRecords) || (Array.isArray(rawItems) ? rawItems.length : 0);
  const pageCount = Math.max(0, Number(options.pageCount) || 0);
  const truncated = Boolean(options.truncated);
  const maxRenderPoints =
    options.maxRenderPoints !== undefined ? Number(options.maxRenderPoints) : 3000;

  const list = Array.isArray(rawItems) ? rawItems : [];
  const seenKeys = new Set();
  const normalized = [];
  let filteredInvalidPoints = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const lat = Number(item.latitude);
    const lng = Number(item.longitude);
    const gpsValid =
      item.gpsAvailable !== false &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0);

    if (!gpsValid) {
      filteredInvalidPoints += 1;
      continue;
    }

    const rawTimeStr = String(item.gpsTime || item.timestamp || '').trim();
    const occurredMs = parseMs06Plus8ToMs(rawTimeStr);
    if (occurredMs === null) {
      filteredInvalidPoints += 1;
      continue;
    }

    const dedupKey =
      item.id !== undefined && item.id !== null
        ? `id:${item.id}`
        : `pt:${occurredMs}|${lat.toFixed(6)}|${lng.toFixed(6)}|${item.eventId || 0}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const occurredAt = new Date(occurredMs).toISOString();
    const speedKmh = Number.isFinite(Number(item.speed)) ? Math.max(0, toFixedNum(item.speed, 1)) : 0;
    const headingDeg = Number.isFinite(Number(item.direction)) ? Math.round(Number(item.direction)) : 0;
    const altitudeM =
      item.altitude !== null && item.altitude !== undefined && Number.isFinite(Number(item.altitude))
        ? Math.round(Number(item.altitude))
        : null;
    const satellites =
      item.satellites !== null && item.satellites !== undefined && Number.isFinite(Number(item.satellites))
        ? Math.round(Number(item.satellites))
        : null;
    const hdop =
      item.hdop !== null && item.hdop !== undefined && Number.isFinite(Number(item.hdop))
        ? toFixedNum(item.hdop, 1)
        : null;
    const gsmSignal =
      item.gsmsignal !== null && item.gsmsignal !== undefined && Number.isFinite(Number(item.gsmsignal))
        ? Math.round(Number(item.gsmsignal))
        : null;
    const mileageM =
      item.journey !== null && item.journey !== undefined && Number.isFinite(Number(item.journey))
        ? Number(item.journey)
        : null;
    const accOn = parseAccStatus(item.trackerState);

    const isStop = Boolean(item.isStop || item.isParking);
    let stopStartTime = null;
    let stopEndTime = null;
    let stopStartMs = null;
    let stopEndMs = null;
    let stopDurationSec = 0;
    let stopDuration = '';
    if (isStop) {
      const startRaw = String(item.parkingStartTime || item.timestamp || item.gpsTime || '').trim();
      const endRaw = String(item.parkingEndTime || item.gpsTime || item.timestamp || '').trim();
      stopStartMs = parseMs06Plus8ToMs(startRaw);
      stopEndMs = parseMs06Plus8ToMs(endRaw);
      stopStartTime = stopStartMs !== null ? new Date(stopStartMs).toISOString() : occurredAt;
      stopEndTime = stopEndMs !== null ? new Date(stopEndMs).toISOString() : occurredAt;
      // Catatan: MS06 menggunakan typo "parkingDurtion"
      const parsedDur = parseHmsToSeconds(item.parkingDurtion ?? item.parkingDuration ?? '');
      if (parsedDur > 0) {
        stopDurationSec = parsedDur;
      } else if (stopStartMs !== null && stopEndMs !== null && stopEndMs >= stopStartMs) {
        stopDurationSec = Math.round((stopEndMs - stopStartMs) / 1000);
      }
      stopDuration = formatSecondsToHms(stopDurationSec);
    }

    // Aturan ketat AGENTS.md: hanya 4 kategori safety (DMS, ADAS, BSD [669-672 sebelum DMS], OVERSPEED [19])
    const eventCode = Number(item.eventId) || 0;
    const alarmCat = getAlarmCategory(eventCode);
    const isSafetyAlarm = isAllowedAlarmCategory(alarmCat);
    const eventName = eventCode ? getEventName(eventCode) : '';
    const alarmSeverity = isSafetyAlarm ? getAlarmSeverity(eventCode) : null;
    const media = isSafetyAlarm ? extractHistoryItemMedia(item, imei) : null;
    const driverMeta = extractDriverMeta(item);

    normalized.push({
      id: item.id ?? null,
      occurredMs,
      occurredAt,
      localTime: rawTimeStr,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      speedKmh,
      headingDeg,
      altitudeM,
      satellites,
      hdop,
      gsmSignal,
      accOn,
      mileageM,
      isStop,
      stopStartMs,
      stopEndMs,
      stopStartTime,
      stopEndTime,
      stopDurationSec,
      stopDuration,
      address: String(item.address || '').trim() || `${lat.toFixed(6)},${lng.toFixed(6)}`,
      driverName: driverMeta.driverName,
      driverCode: driverMeta.driverCode,
      eventCode,
      eventName,
      isSafetyAlarm,
      alarmCategory: isSafetyAlarm ? alarmCat : null,
      alarmSeverity,
      media,
    });
  }

  normalized.sort((a, b) => {
    if (a.occurredMs !== b.occurredMs) return a.occurredMs - b.occurredMs;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });

  // Hitung jarak akumulasi (prioritaskan odometer jika valid & monoton, fallback ke Haversine)
  let firstValidMileageM = null;
  let lastValidMileageM = null;
  for (const p of normalized) {
    if (p.mileageM !== null && p.mileageM > 0) {
      if (firstValidMileageM === null) firstValidMileageM = p.mileageM;
      lastValidMileageM = p.mileageM;
    }
  }
  const odometerDeltaKm =
    firstValidMileageM !== null &&
    lastValidMileageM !== null &&
    lastValidMileageM >= firstValidMileageM &&
    (lastValidMileageM - firstValidMileageM) / 1000 <= 3000
      ? (lastValidMileageM - firstValidMileageM) / 1000
      : null;

  let haversineCumKm = 0;
  let maxSpeedKmh = 0;
  let movingSpeedSum = 0;
  let movingSpeedCount = 0;
  let stoppedDurationSec = 0;
  const stops = [];
  const alarmPins = [];
  const points = [];

  for (let i = 0; i < normalized.length; i += 1) {
    const p = normalized[i];
    if (i > 0) {
      const prev = normalized[i - 1];
      const segKm = haversineDistanceKm(prev.lat, prev.lng, p.lat, p.lng);
      const dtSec = Math.max(1, (p.occurredMs - prev.occurredMs) / 1000);
      // Abaikan lonjakan GPS ekstrem (> 200 km/h dan > 2 km dalam satu lompatan)
      if (segKm <= 2 || segKm / (dtSec / 3600) <= 200) {
        haversineCumKm += segKm;
      }
    }

    let cumDistanceKm = toFixedNum(haversineCumKm, 2);
    if (
      odometerDeltaKm !== null &&
      p.mileageM !== null &&
      firstValidMileageM !== null &&
      p.mileageM >= firstValidMileageM
    ) {
      cumDistanceKm = toFixedNum((p.mileageM - firstValidMileageM) / 1000, 2);
    }

    if (p.speedKmh > maxSpeedKmh) maxSpeedKmh = p.speedKmh;
    if (p.speedKmh > 0) {
      movingSpeedSum += p.speedKmh;
      movingSpeedCount += 1;
    }

    const cleanPoint = {
      index: i,
      id: p.id,
      occurredAt: p.occurredAt,
      localTime: p.localTime,
      lat: p.lat,
      lng: p.lng,
      speedKmh: p.speedKmh,
      headingDeg: p.headingDeg,
      altitudeM: p.altitudeM,
      satellites: p.satellites,
      hdop: p.hdop,
      gsmSignal: p.gsmSignal,
      accOn: p.accOn,
      cumDistanceKm,
      driverName: p.driverName || null,
      driverCode: p.driverCode || null,
      isStop: p.isStop,
      stopStartTime: p.stopStartTime,
      stopEndTime: p.stopEndTime,
      stopDurationSec: p.stopDurationSec,
      stopDuration: p.stopDuration,
      eventCode: p.eventCode,
      eventName: p.eventName,
      isSafetyAlarm: p.isSafetyAlarm,
      alarmCategory: p.alarmCategory,
      alarmSeverity: p.alarmSeverity,
    };
    points.push(cleanPoint);

    if (p.isStop) {
      stoppedDurationSec += p.stopDurationSec;
      stops.push({
        pointIndex: i,
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        startTime: p.stopStartTime || p.occurredAt,
        endTime: p.stopEndTime || p.occurredAt,
        durationSec: p.stopDurationSec,
        duration: p.stopDuration || '00:00:00',
        accOn: p.accOn,
        address: p.address,
      });
    }

    if (p.isSafetyAlarm) {
      const alarmKey = `${imei}:${p.id || p.occurredAt}:${p.eventCode}`;
      alarmPins.push({
        pointIndex: i,
        id: p.id,
        alarmKey,
        imei,
        trackerName,
        driverName: p.driverName || null,
        driverCode: p.driverCode || null,
        occurredAt: p.occurredAt,
        localTime: p.localTime,
        lat: p.lat,
        lng: p.lng,
        speedKmh: p.speedKmh,
        headingDeg: p.headingDeg,
        satellites: p.satellites,
        gsmSignal: p.gsmSignal,
        eventCode: p.eventCode,
        eventName: p.eventName,
        category: p.alarmCategory,
        severity: p.alarmSeverity,
        media: p.media,
      });
    }
  }

  let drivingDurationSec = 0;
  let startTime = null;
  let endTime = null;
  if (normalized.length > 0) {
    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    const firstSpanMs =
      first.isStop && first.stopStartMs !== null ? Math.min(first.stopStartMs, first.occurredMs) : first.occurredMs;
    const lastSpanMs =
      last.isStop && last.stopEndMs !== null ? Math.max(last.stopEndMs, last.occurredMs) : last.occurredMs;
    const totalSpanSec = Math.max(0, Math.round((lastSpanMs - firstSpanMs) / 1000));
    drivingDurationSec = Math.max(0, totalSpanSec - stoppedDurationSec);
    startTime = new Date(firstSpanMs).toISOString();
    endTime = new Date(lastSpanMs).toISOString();
  }

  const totalDistanceKm =
    odometerDeltaKm !== null ? toFixedNum(odometerDeltaKm, 2) : toFixedNum(haversineCumKm, 2);
  const avgMovingSpeedKmh =
    movingSpeedCount > 0 ? toFixedNum(movingSpeedSum / movingSpeedCount, 1) : 0;

  // Semua KPI, Stop, dan Alarm Safety sudah dihitung dari 100% data valid;
  // sederhanakan hanya array titik visual bila terlalu padat (> maxRenderPoints)
  const thinned = simplifyHistoryTrackPoints(points, stops, alarmPins, maxRenderPoints);

  return {
    summary: {
      totalPoints: thinned.points.length,
      originalValidPoints: thinned.originalValidPoints,
      simplified: thinned.simplified,
      rawRecords: totalRawRecords,
      filteredInvalidPoints,
      stopCount: thinned.stops.length,
      alarmCount: thinned.alarmPins.length,
      totalDistanceKm,
      maxSpeedKmh: toFixedNum(maxSpeedKmh, 1),
      avgMovingSpeedKmh,
      drivingDurationSec,
      drivingDuration: formatSecondsToHms(drivingDurationSec),
      stoppedDurationSec,
      stoppedDuration: formatSecondsToHms(stoppedDurationSec),
      startTime,
      endTime,
      pageCount,
      truncated,
    },
    points: thinned.points,
    stops: thinned.stops,
    alarmPins: thinned.alarmPins,
  };
}

function parseMs06Plus8ToMs(str) {
  if (!str || str === '-') return null;
  const iso = String(str).trim().replace(' ', 'T') + '+08:00';
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function parseMs06HandleState(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (!s || s === '-' || /^unconfirmed$/i.test(s) || /unhandle/i.test(s)) return null;
  const m = s.match(/^Confirmed\s*\(([^)]+)\)(?:\((.*)\))?$/i);
  if (!m) return null;
  const typeStr = m[1].trim().toLowerCase();
  const isTrueAlarm = !typeStr.includes('false') && !typeStr.includes('misinform');
  const remark = (m[2] || '').trim();
  return { isTrueAlarm, remark };
}

function parseHmsToSeconds(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.max(0, Math.round(input));
  }
  const s = String(input || '').trim();
  if (!s || s === '-') return 0;
  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  if (parts.length === 1) return Math.round(parts[0]);
  return 0;
}

function formatSecondsToHms(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${pad2(m)}:${pad2(s)}`;
}

function toFixedNum(val, digits = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(digits));
}

function parseTripReportPayload(json) {
  const empty = { sum: null, byDevice: [] };
  if (!json || !Array.isArray(json.value)) return empty;

  const sumBlock = json.value.find((b) => b?.type === 'Trip.Sum');
  const sumRow = Array.isArray(sumBlock?.rows) && sumBlock.rows.length > 0 ? sumBlock.rows[0] : null;
  const sum = sumRow
    ? (() => {
        const durSec = parseHmsToSeconds(sumRow.trip_time);
        return {
          deviceCount: Math.max(0, Math.round(Number(sumRow.device_num) || 0)),
          timeInterval: String(sumRow.time_interval || '').trim(),
          tripCount: Math.max(0, Math.round(Number(sumRow.trip_num) || 0)),
          totalMileageKm: toFixedNum(sumRow.trip_mileage_sum, 2),
          drivingDurationSec: durSec,
          drivingDuration: formatSecondsToHms(durSec),
          avgSpeedKmh: toFixedNum(sumRow.ave_speed, 2),
          maxSpeedKmh: toFixedNum(sumRow.max_speed, 1),
        };
      })()
    : null;

  const sumDetailBlock = json.value.find((b) => b?.type === 'Trip.SumDetail');
  const byDevice = [];
  if (Array.isArray(sumDetailBlock?.rows)) {
    for (const row of sumDetailBlock.rows) {
      const monitorObject = String(row?.monitor_object || '').trim();
      if (!monitorObject) continue;
      const durSec = parseHmsToSeconds(row.trip_time);
      byDevice.push({
        monitorObject,
        tripCount: Math.max(0, Math.round(Number(row.trip_num) || 0)),
        totalMileageKm: toFixedNum(row.trip_mileage_sum, 2),
        drivingDurationSec: durSec,
        drivingDuration: formatSecondsToHms(durSec),
        avgSpeedKmh: toFixedNum(row.ave_speed, 2),
        maxSpeedKmh: toFixedNum(row.max_speed, 1),
      });
    }
  }

  return { sum, byDevice };
}

function mergeTripReportChunks(chunks) {
  const valid = (Array.isArray(chunks) ? chunks : []).filter(Boolean);
  if (valid.length === 0) {
    return {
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
      chunkCount: 0,
    };
  }

  // Untuk rentang tunggal, pertahankan persis angka agregasi resmi dari upstream
  if (valid.length === 1) {
    const single = valid[0];
    const byDevice = (single.byDevice || []).map((d) => ({ ...d }));
    const fallbackDurSec = byDevice.reduce((acc, d) => acc + d.drivingDurationSec, 0);
    const fallbackTrips = byDevice.reduce((acc, d) => acc + d.tripCount, 0);
    const fallbackMileage = toFixedNum(byDevice.reduce((acc, d) => acc + d.totalMileageKm, 0), 2);
    const fallbackMax = byDevice.reduce((m, d) => Math.max(m, d.maxSpeedKmh), 0);
    let fallbackSpeedNum = 0;
    let fallbackSpeedDen = 0;
    for (const d of byDevice) {
      if (d.drivingDurationSec > 0 && d.avgSpeedKmh > 0) {
        fallbackSpeedNum += d.avgSpeedKmh * d.drivingDurationSec;
        fallbackSpeedDen += d.drivingDurationSec;
      }
    }
    const fallbackAvgSpeed =
      fallbackSpeedDen > 0 ? toFixedNum(fallbackSpeedNum / fallbackSpeedDen, 2) : 0;
    const summary = single.sum
      ? {
          deviceCount: single.sum.deviceCount,
          tripCount: single.sum.tripCount,
          totalMileageKm: single.sum.totalMileageKm,
          drivingDurationSec: single.sum.drivingDurationSec,
          drivingDuration: single.sum.drivingDuration,
          avgSpeedKmh: single.sum.avgSpeedKmh,
          maxSpeedKmh: single.sum.maxSpeedKmh,
        }
      : {
          deviceCount: byDevice.filter((d) => d.tripCount > 0).length,
          tripCount: fallbackTrips,
          totalMileageKm: fallbackMileage,
          drivingDurationSec: fallbackDurSec,
          drivingDuration: formatSecondsToHms(fallbackDurSec),
          avgSpeedKmh: fallbackAvgSpeed,
          maxSpeedKmh: fallbackMax,
        };
    return { summary, byDevice, chunkCount: 1 };
  }

  // Multi-chunk: gabungkan 5 metrik ringkasan per unit secara akurat (tanpa overhead Trip.Detail)
  const mergedMap = new Map();
  for (const chunk of valid) {
    for (const dev of chunk.byDevice || []) {
      const key = dev.monitorObject.toLowerCase();
      let acc = mergedMap.get(key);
      if (!acc) {
        acc = {
          monitorObject: dev.monitorObject,
          tripCount: 0,
          totalMileageKm: 0,
          drivingDurationSec: 0,
          maxSpeedKmh: 0,
          weightedSpeedNum: 0,
          weightedSpeedDen: 0,
          tripWeightedSpeedNum: 0,
          tripWeightedSpeedDen: 0,
        };
        mergedMap.set(key, acc);
      }
      acc.tripCount += dev.tripCount;
      acc.totalMileageKm += dev.totalMileageKm;
      acc.drivingDurationSec += dev.drivingDurationSec;
      if (dev.maxSpeedKmh > acc.maxSpeedKmh) acc.maxSpeedKmh = dev.maxSpeedKmh;
      if (dev.drivingDurationSec > 0 && dev.avgSpeedKmh > 0) {
        acc.weightedSpeedNum += dev.avgSpeedKmh * dev.drivingDurationSec;
        acc.weightedSpeedDen += dev.drivingDurationSec;
      }
      if (dev.tripCount > 0 && dev.avgSpeedKmh > 0) {
        acc.tripWeightedSpeedNum += dev.avgSpeedKmh * dev.tripCount;
        acc.tripWeightedSpeedDen += dev.tripCount;
      }
    }
  }

  const byDevice = Array.from(mergedMap.values()).map((acc) => {
    const avgSpeedKmh =
      acc.weightedSpeedDen > 0
        ? toFixedNum(acc.weightedSpeedNum / acc.weightedSpeedDen, 2)
        : acc.tripWeightedSpeedDen > 0
        ? toFixedNum(acc.tripWeightedSpeedNum / acc.tripWeightedSpeedDen, 2)
        : 0;
    return {
      monitorObject: acc.monitorObject,
      tripCount: acc.tripCount,
      totalMileageKm: toFixedNum(acc.totalMileageKm, 2),
      drivingDurationSec: acc.drivingDurationSec,
      drivingDuration: formatSecondsToHms(acc.drivingDurationSec),
      avgSpeedKmh,
      maxSpeedKmh: toFixedNum(acc.maxSpeedKmh, 1),
    };
  });

  const totalTripCount = byDevice.reduce((s, d) => s + d.tripCount, 0);
  const totalMileageKm = toFixedNum(byDevice.reduce((s, d) => s + d.totalMileageKm, 0), 2);
  const totalDrivingDurationSec = byDevice.reduce((s, d) => s + d.drivingDurationSec, 0);
  const fleetMaxSpeedKmh = toFixedNum(byDevice.reduce((m, d) => Math.max(m, d.maxSpeedKmh), 0), 1);

  let fleetSpeedNum = 0;
  let fleetSpeedDen = 0;
  for (const d of byDevice) {
    if (d.drivingDurationSec > 0 && d.avgSpeedKmh > 0) {
      fleetSpeedNum += d.avgSpeedKmh * d.drivingDurationSec;
      fleetSpeedDen += d.drivingDurationSec;
    }
  }
  const fleetAvgSpeedKmh = fleetSpeedDen > 0 ? toFixedNum(fleetSpeedNum / fleetSpeedDen, 2) : 0;

  return {
    summary: {
      deviceCount: byDevice.filter((d) => d.tripCount > 0).length,
      tripCount: totalTripCount,
      totalMileageKm,
      drivingDurationSec: totalDrivingDurationSec,
      drivingDuration: formatSecondsToHms(totalDrivingDurationSec),
      avgSpeedKmh: fleetAvgSpeedKmh,
      maxSpeedKmh: fleetMaxSpeedKmh,
    },
    byDevice,
    chunkCount: valid.length,
  };
}

function parseGeofenceReportPayload(json) {
  const empty = { sum: null, byDeviceArea: [], events: [] };
  if (!json || !Array.isArray(json.value)) return empty;

  const sumBlock = json.value.find((b) => b?.type === 'InOutArea.Sum');
  const sumRow = Array.isArray(sumBlock?.rows) && sumBlock.rows.length > 0 ? sumBlock.rows[0] : null;
  const sum = sumRow
    ? (() => {
        const stopSec = parseHmsToSeconds(sumRow.stop_times);
        return {
          queriedDeviceCount: Math.max(0, Math.round(Number(sumRow.device_num) || 0)),
          timeInterval: String(sumRow.time_interval || '').trim(),
          totalEntriesExits: Math.max(0, Math.round(Number(sumRow.in_out_area_sum) || 0)),
          totalStopDurationSec: stopSec,
          totalStopDuration: formatSecondsToHms(stopSec),
        };
      })()
    : null;

  const sumDetailBlock = json.value.find((b) => b?.type === 'InOutArea.SumDetail');
  const byDeviceArea = [];
  if (Array.isArray(sumDetailBlock?.rows)) {
    for (const row of sumDetailBlock.rows) {
      const monitorObject = String(row?.monitor_object || '').trim();
      const areaName = String(row?.area_name || '').trim();
      if (!monitorObject || !areaName) continue;
      const stopSec = parseHmsToSeconds(row.stop_times);
      byDeviceArea.push({
        monitorObject,
        areaName,
        areaType: String(row?.area_type || '').trim() || 'Polygon',
        entryExitCount: Math.max(0, Math.round(Number(row.in_out_area_num) || 0)),
        stopDurationSec: stopSec,
        stopDuration: formatSecondsToHms(stopSec),
      });
    }
  }

  const detailBlock = json.value.find((b) => b?.type === 'InOutArea.Detail');
  const events = [];
  if (Array.isArray(detailBlock?.device)) {
    for (const dev of detailBlock.device) {
      const devName = String(dev?.monitor_object || '').trim();
      for (const r of Array.isArray(dev?.rows) ? dev.rows : []) {
        const monitorObject = String(r?.monitor_object || devName || '').trim();
        const areaName = String(r?.area_name || '').trim();
        if (!monitorObject || !areaName) continue;
        const stopSec = parseHmsToSeconds(r.stop_times);
        events.push({
          monitorObject,
          areaName,
          areaType: String(r?.area_type || '').trim() || 'Polygon',
          inTime: String(r?.in_time || '').trim(),
          outTime: String(r?.out_time || '').trim(),
          stopDurationSec: stopSec,
          stopDuration: formatSecondsToHms(stopSec),
          startAddress: String(r?.start_address || '').trim(),
          stopAddress: String(r?.stop_address || '').trim(),
        });
      }
    }
  }

  return { sum, byDeviceArea, events };
}

function mergeGeofenceReportChunks(chunks) {
  const valid = (Array.isArray(chunks) ? chunks : []).filter(Boolean);
  if (valid.length === 0) {
    return {
      summary: {
        activeDeviceCount: 0,
        areaCount: 0,
        totalEntriesExits: 0,
        totalStopDurationSec: 0,
        totalStopDuration: '00:00:00',
      },
      byArea: [],
      byDeviceArea: [],
      events: [],
      chunkCount: 0,
    };
  }

  const deviceAreaMap = new Map();
  const eventMap = new Map();

  for (const chunk of valid) {
    for (const row of chunk.byDeviceArea || []) {
      const key = `${row.monitorObject.toLowerCase()}|${row.areaName.toLowerCase()}`;
      let acc = deviceAreaMap.get(key);
      if (!acc) {
        acc = {
          monitorObject: row.monitorObject,
          areaName: row.areaName,
          areaType: row.areaType || 'Polygon',
          entryExitCount: 0,
          stopDurationSec: 0,
        };
        deviceAreaMap.set(key, acc);
      }
      acc.entryExitCount += row.entryExitCount;
      acc.stopDurationSec += row.stopDurationSec;
    }

    for (const ev of chunk.events || []) {
      const eKey = `${ev.monitorObject.toLowerCase()}|${ev.areaName.toLowerCase()}|${ev.inTime}|${ev.outTime}`;
      if (!eventMap.has(eKey)) {
        eventMap.set(eKey, ev);
      }
    }
  }

  const byDeviceArea = Array.from(deviceAreaMap.values())
    .map((acc) => ({
      ...acc,
      stopDuration: formatSecondsToHms(acc.stopDurationSec),
    }))
    .sort((a, b) => b.entryExitCount - a.entryExitCount || b.stopDurationSec - a.stopDurationSec);

  const events = Array.from(eventMap.values()).sort((a, b) => {
    const cmp = (b.inTime || b.outTime).localeCompare(a.inTime || a.outTime);
    if (cmp !== 0) return cmp;
    return (b.outTime || '').localeCompare(a.outTime || '');
  });

  const areaMap = new Map();
  const activeDevices = new Set();
  let totalEntriesExits = 0;
  let totalStopDurationSec = 0;

  for (const row of byDeviceArea) {
    if (row.entryExitCount > 0) {
      activeDevices.add(row.monitorObject.toLowerCase());
    }
    totalEntriesExits += row.entryExitCount;
    totalStopDurationSec += row.stopDurationSec;

    const aKey = row.areaName.toLowerCase();
    let area = areaMap.get(aKey);
    if (!area) {
      area = {
        areaName: row.areaName,
        areaType: row.areaType,
        entryExitCount: 0,
        stopDurationSec: 0,
        deviceSet: new Set(),
      };
      areaMap.set(aKey, area);
    }
    area.entryExitCount += row.entryExitCount;
    area.stopDurationSec += row.stopDurationSec;
    if (row.entryExitCount > 0) area.deviceSet.add(row.monitorObject.toLowerCase());
  }

  const byArea = Array.from(areaMap.values())
    .map((a) => ({
      areaName: a.areaName,
      areaType: a.areaType,
      entryExitCount: a.entryExitCount,
      deviceCount: a.deviceSet.size,
      stopDurationSec: a.stopDurationSec,
      stopDuration: formatSecondsToHms(a.stopDurationSec),
    }))
    .sort((a, b) => b.entryExitCount - a.entryExitCount || b.stopDurationSec - a.stopDurationSec);

  return {
    summary: {
      activeDeviceCount: activeDevices.size,
      areaCount: byArea.length,
      totalEntriesExits,
      totalStopDurationSec,
      totalStopDuration: formatSecondsToHms(totalStopDurationSec),
    },
    byArea,
    byDeviceArea,
    events,
    chunkCount: valid.length,
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatMs06Utc(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const yy = String(d.getUTCFullYear()).slice(-2);
  return `${yy}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}`;
}

function parseMs06UtcToIso(str) {
  if (!str) return null;
  const cleaned = String(str).trim().replace(' ', 'T');
  const iso = cleaned.endsWith('Z') ? cleaned : `${cleaned}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseObdStream(base64Str) {
  if (!base64Str) return { connectedChannels: [], networkDesc: '' };
  try {
    const decoded = Buffer.from(base64Str, 'base64').toString('utf8');
    // Contoh: "0XA049:111000|0XA04B:2,TDD LTE" atau "0XA04B:2,"
    let connectedChannels = [];
    let networkDesc = '';
    for (const part of decoded.split('|')) {
      const [key, val] = part.split(':');
      if (!key || !val) continue;
      if (key.toUpperCase() === '0XA049') {
        connectedChannels = [];
        for (let i = 0; i < val.length; i++) {
          if (val[i] === '1') connectedChannels.push(i + 1);
        }
      } else if (key.toUpperCase() === '0XA04B') {
        networkDesc = normalizeNetworkType(val);
      }
    }
    return { connectedChannels, networkDesc };
  } catch {
    return { connectedChannels: [], networkDesc: '' };
  }
}

function extractMediaFromAlarm(rawAlarm) {
  const loc = rawAlarm.tracker_location || {};
  const mediaInfos = loc.event_detail?.mediaInfos || [];
  let snapshotFile = null;
  let videoFile = null;
  let channel = null;

  for (const m of mediaInfos) {
    const name = m.showName || (m.name ? m.name.split(/[\\/]/).pop() : null);
    if (!name) continue;
    if (m.type === 0 || /\.(jpg|jpeg|png)$/i.test(name)) {
      snapshotFile = snapshotFile || name;
      channel = channel ?? m.chn ?? null;
    } else if (m.type === 1 || /\.(avmsg|mp4|avi|h264)$/i.test(name)) {
      videoFile = videoFile || name;
      channel = channel ?? m.chn ?? null;
    }
  }

  // Fallback ke extend_alarm_info jika mediaInfos kosong
  const extInfo = loc.extend_alarm_info || loc.event_detail?.extendStr || '';
  if (extInfo && (!snapshotFile || !videoFile)) {
    for (const token of extInfo.split(',')) {
      const t = token.trim();
      if (!snapshotFile && /\.(jpg|jpeg|png)$/i.test(t)) snapshotFile = t;
      if (!videoFile && /\.(avmsg|mp4|avi)$/i.test(t)) videoFile = t;
    }
  }

  const imei = loc.sn_imei_id || '';
  if (!snapshotFile && !videoFile) return null;

  return {
    channel,
    snapshotFile,
    snapshotUrl: snapshotFile
      ? `/api/media/download?imei=${encodeURIComponent(imei)}&file=${encodeURIComponent(snapshotFile)}`
      : null,
    videoFile,
    videoUrl: videoFile
      ? `/api/media/download?imei=${encodeURIComponent(imei)}&file=${encodeURIComponent(videoFile)}&playable=1`
      : null,
    videoDownloadUrl: videoFile
      ? `/api/media/download?imei=${encodeURIComponent(imei)}&file=${encodeURIComponent(videoFile)}&download=1`
      : null,
  };
}

function normalizeAlarm(rawAlarm, trackerMap = new Map()) {
  const loc = rawAlarm.tracker_location || {};
  const gps = loc.gps_info || {};
  const imei = String(loc.sn_imei_id || '');
  const tracker = trackerMap.get(imei);
  const eventCode = Number(rawAlarm.meitrackeventid ?? loc.alarm_id ?? 0);
  const eventName = getEventName(eventCode);
  const occurredAt =
    parseMs06UtcToIso(gps.l_datetime) ||
    parseMs06UtcToIso(loc.r_datetime) ||
    new Date().toISOString();
  const receivedAt = parseMs06UtcToIso(loc.r_datetime) || occurredAt;
  const obd = parseObdStream(loc.obd_stream);
  const driverMeta = extractDriverMeta(rawAlarm, loc, tracker);

  const alarmKey = `${imei}:${loc.id || occurredAt}:${eventCode}`;

  return {
    alarmKey,
    ms06Id: loc.id ?? null,
    ms06Completed: Boolean(rawAlarm.completed),
    imei,
    trackerName: loc.tracker_name || tracker?.tracker_name || `MDVR-${imei.slice(-4)}`,
    trackerType: tracker?.tracker_type_name || 'MD600',
    driverName: driverMeta.driverName,
    driverCode: driverMeta.driverCode,
    driverPhone: driverMeta.driverPhone,
    eventCode,
    eventName,
    category: getAlarmCategory(eventCode),
    severity: getAlarmSeverity(eventCode),
    occurredAt,
    receivedAt,
    latitude: typeof gps.latitude === 'number' ? Number(gps.latitude.toFixed(6)) : null,
    longitude: typeof gps.longitude === 'number' ? Number(gps.longitude.toFixed(6)) : null,
    speedKmh: typeof gps.speed === 'number' ? gps.speed : 0,
    altitudeM: typeof gps.altitude === 'number' ? gps.altitude : null,
    headingDeg: typeof gps.azimuth === 'number' ? gps.azimuth : null,
    satellites: typeof gps.satellite_number === 'number' ? gps.satellite_number : null,
    gpsValid: Boolean(gps.gps_valid),
    gsmSignal: typeof loc.gsm_signal === 'number' ? loc.gsm_signal : null,
    mileageM: typeof loc.journey === 'number' ? loc.journey : null,
    runTimeSec: typeof loc.run_time === 'number' ? loc.run_time : null,
    networkType: obd.networkDesc || '-',
    connectedChannels: obd.connectedChannels,
    media: extractMediaFromAlarm(rawAlarm),
  };
}

function normalizeDevice(tracker, lastLoc, onlineThresholdMs = 300000, webLocItem = null) {
  const imei = String(tracker.sn_imei_id || webLocItem?.tracker?.imei || '');
  const gps = lastLoc?.gps_info || {};
  const wl = webLocItem?.lastLoc || null;
  const wt = webLocItem?.tracker || null;

  // Prioritaskan data realtime dari Web MS06 (/Location/GetAllLastLocations) agar 100% sama dengan server production
  const webReceivedMs = wl?.receivedTime ? parseMs06Plus8ToMs(wl.receivedTime) : null;
  const webGpsMs = wl?.gpsTime ? parseMs06Plus8ToMs(wl.gpsTime) : null;
  const webLastSeenAt =
    webReceivedMs !== null
      ? new Date(webReceivedMs).toISOString()
      : webGpsMs !== null
      ? new Date(webGpsMs).toISOString()
      : null;

  const openApiLastSeenAt =
    parseMs06UtcToIso(lastLoc?.r_datetime) ||
    parseMs06UtcToIso(gps.l_datetime) ||
    null;

  const lastSeenAt = webLastSeenAt || openApiLastSeenAt;

  // Status online 100% mengikuti field lastLoc.online dari server production MS06 (fallback ke threshold hanya jika webLoc kosong)
  const online =
    wl && typeof wl.online === 'boolean'
      ? Boolean(wl.online)
      : lastSeenAt
      ? Date.now() - new Date(lastSeenAt).getTime() <= onlineThresholdMs
      : false;

  const obd = parseObdStream(lastLoc?.obd_stream);

  const lat =
    typeof wl?.latitude === 'number' && wl.latitude !== 0
      ? Number(wl.latitude.toFixed(6))
      : typeof gps.latitude === 'number'
      ? Number(gps.latitude.toFixed(6))
      : null;
  const lng =
    typeof wl?.longitude === 'number' && wl.longitude !== 0
      ? Number(wl.longitude.toFixed(6))
      : typeof gps.longitude === 'number'
      ? Number(gps.longitude.toFixed(6))
      : null;

  const speedKmh =
    typeof wl?.speed === 'number'
      ? wl.speed
      : typeof gps.speed === 'number'
      ? gps.speed
      : 0;
  const headingDeg =
    typeof wl?.direction === 'number'
      ? wl.direction
      : typeof gps.azimuth === 'number'
      ? gps.azimuth
      : 0;
  const satellites =
    typeof wl?.satellites === 'number'
      ? wl.satellites
      : typeof gps.satellite_number === 'number'
      ? gps.satellite_number
      : null;
  const hdop =
    typeof wl?.hdop === 'number'
      ? Number(wl.hdop.toFixed(1))
      : typeof gps.hdop === 'number'
      ? Number(gps.hdop.toFixed(1))
      : null;
  const gsmSignal =
    typeof wl?.gsmsignal === 'number'
      ? wl.gsmsignal
      : typeof lastLoc?.gsm_signal === 'number'
      ? lastLoc.gsm_signal
      : null;
  const mileageM =
    typeof wl?.journey === 'number'
      ? wl.journey
      : typeof lastLoc?.journey === 'number'
      ? lastLoc.journey
      : null;
  const runTimeSec =
    typeof wl?.runtime === 'number'
      ? wl.runtime
      : typeof lastLoc?.run_time === 'number'
      ? lastLoc.run_time
      : null;
  const eventCode = wl?.eventId ?? lastLoc?.alarm_id ?? null;
  const networkType =
    normalizeNetworkType(wl?.currentNetwork) || obd.networkDesc || '-';
  const rawTrackerState = wl?.trackerState ?? lastLoc?.tracker_state ?? null;
  const accOn = parseAccStatus(rawTrackerState);
  const driverMeta = extractDriverMeta(wl, wt, lastLoc, tracker);

  return {
    imei,
    trackerName: tracker.tracker_name || wt?.name || lastLoc?.tracker_name || `MDVR-${imei.slice(-4)}`,
    trackerType: tracker.tracker_type_name || wt?.typeName || 'MD600',
    driverName: driverMeta.driverName,
    driverCode: driverMeta.driverCode,
    driverPhone: driverMeta.driverPhone,
    firmware: tracker.tracker_firmware_version || wt?.firmware || '-',
    channelCount: Number(tracker.chnum || wt?.channel_num || 6),
    channels: tracker.channels || '1,2,3,4,5,6',
    expiredAt: tracker.tracker_expired_time || wt?.expTime || null,
    online,
    accOn,
    trackerState: rawTrackerState !== null ? String(rawTrackerState) : null,
    lastSeenAt,
    latitude: lat,
    longitude: lng,
    speedKmh,
    headingDeg,
    altitudeM:
      typeof wl?.altitude === 'number'
        ? wl.altitude
        : typeof gps.altitude === 'number'
        ? gps.altitude
        : null,
    satellites,
    hdop,
    gpsValid: wl ? Boolean(wl.gpsAvailable) : Boolean(gps.gps_valid),
    gsmSignal,
    mileageM,
    runTimeSec,
    lastEventCode: eventCode,
    lastEventName: eventCode ? getEventName(eventCode) : null,
    networkType,
    connectedChannels: obd.connectedChannels,
    gsmStation: wl?.stationID || lastLoc?.gsm_station_id || null,
  };
}

function splitDateRange(beginDate, endDate, chunkDays = 6) {
  const startMs = new Date(beginDate).getTime();
  const endMs = new Date(endDate).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return [{ beginDate: new Date(beginDate), endDate: new Date(endDate) }];
  }
  const safeDays = Math.max(1, Math.min(7, Number(chunkDays) || 6));
  // Pastikan durasi tiap jendela selalu ketat < 7 hari agar aman terhadap batas MS06 <= 7 hari
  const stepMs =
    safeDays >= 7 ? 7 * 24 * 3600 * 1000 - 1000 : safeDays * 24 * 3600 * 1000;

  const chunks = [];
  let cur = startMs;
  while (cur <= endMs) {
    const next = Math.min(cur + stepMs, endMs);
    chunks.push({ beginDate: new Date(cur), endDate: new Date(next) });
    if (next >= endMs) break;
    cur = next + 1000;
  }
  return chunks;
}

function parseAccountHierarchy(treeRoot, options = {}) {
  const ownerByImei = new Map();
  const groups = [];
  const excludedImeis = new Set();
  if (!treeRoot || typeof treeRoot !== 'object') {
    return { rootAccount: '', groups, ownerByImei, excludedImeis };
  }

  const ignoredSet = new Set();
  if (options && options.ignoredAccounts) {
    for (const acc of options.ignoredAccounts) {
      const norm = String(acc || '').trim().toLowerCase();
      if (norm) ignoredSet.add(norm);
    }
  }

  const rootAccount = String(treeRoot.account || '').trim();
  const rootNick = String(treeRoot.nickName || rootAccount).trim();
  const collectUniqueImeis = (list) => {
    const set = new Set();
    if (!Array.isArray(list)) return [];
    for (const t of list) {
      const imei = String(t?.imei || t?.sn_imei_id || '').trim();
      if (imei) set.add(imei);
    }
    return Array.from(set);
  };

  const rootImeis = collectUniqueImeis(treeRoot.trackers);
  const subAccountImeiSet = new Set();
  const ignoredAccountImeiSet = new Set();
  const subOwnersByImei = new Map(); // imei -> Array<{ account, displayLabel }>
  const visited = new Set([treeRoot]);

  const walk = (nodes, parentAccount, depth) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      const account = String(node.account || '').trim();
      const nickName = String(node.nickName || account).trim();
      const isIgnored = Boolean(account && ignoredSet.has(account.toLowerCase()));
      const imeis = collectUniqueImeis(node.trackers);
      const displayLabel =
        nickName && nickName.toLowerCase() !== account.toLowerCase()
          ? `${nickName} (${account})`
          : account;

      if (isIgnored) {
        for (const imei of imeis) {
          ignoredAccountImeiSet.add(imei);
        }
      } else if (account && imeis.length > 0) {
        groups.push({
          account,
          nickName,
          displayLabel,
          parentAccount,
          depth,
          imeis,
          isRootOnly: false,
        });
        for (const imei of imeis) {
          subAccountImeiSet.add(imei);
          let arr = subOwnersByImei.get(imei);
          if (!arr) {
            arr = [];
            subOwnersByImei.set(imei, arr);
          }
          if (!arr.some((x) => x.account.toLowerCase() === account.toLowerCase())) {
            arr.push({ account, displayLabel });
          }
        }
      }

      if (Array.isArray(node.users) && node.users.length > 0) {
        walk(
          node.users,
          isIgnored ? parentAccount : account || parentAccount,
          isIgnored ? depth : depth + 1
        );
      }
    }
  };

  walk(treeRoot.users, rootAccount || null, 1);

  // Unit yang ada di sub-akun teknis/ignored (mis. ftpadmin) tetapi TIDAK terdaftar di sub-akun operasional lain
  // (mekanisme hapus unit di MS06) wajib disembunyikan sepenuhnya dari MineSafeDrive.
  for (const imei of ignoredAccountImeiSet) {
    if (!subAccountImeiSet.has(imei)) {
      excludedImeis.add(imei);
    }
  }

  const rootOnlyImeis = rootImeis.filter(
    (im) => !subAccountImeiSet.has(im) && !excludedImeis.has(im)
  );
  if (groups.length > 0 && rootAccount && rootOnlyImeis.length > 0) {
    groups.push({
      account: rootAccount,
      nickName: rootNick,
      displayLabel: `${rootAccount} (Langsung)`,
      parentAccount: null,
      depth: 0,
      imeis: rootOnlyImeis,
      isRootOnly: true,
    });
  }

  const allImeis = new Set(
    [...rootImeis, ...subAccountImeiSet].filter((im) => !excludedImeis.has(im))
  );
  for (const imei of allImeis) {
    const subList = subOwnersByImei.get(imei);
    if (subList && subList.length > 0) {
      ownerByImei.set(imei, {
        ownerAccounts: subList.map((x) => x.account),
        primaryOwner: subList[0].displayLabel,
      });
    } else if (rootAccount) {
      ownerByImei.set(imei, {
        ownerAccounts: [rootAccount],
        primaryOwner: rootAccount,
      });
    }
  }

  return { rootAccount, groups, ownerByImei, excludedImeis };
}

async function runWithConcurrency(items, concurrency, fn) {
  if (!items || items.length === 0) return [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 2, items.length));
  const results = new Array(items.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

const TRANSIENT_NET_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const PERMANENT_TLS_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function isTransientTransportError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  if (msg.includes('MS06_LOGIN_FAILED') || msg.includes('MS06_WEB_LOGIN_FAILED')) {
    return false;
  }
  if (PERMANENT_TLS_CODES.has(code)) {
    return false;
  }
  if (TRANSIENT_NET_CODES.has(code)) {
    return true;
  }
  if (
    msg.includes('MS06_TIMEOUT') ||
    msg.includes('MS06_NON_JSON') ||
    msg.includes('MS06_WEB_LOGIN_NON_JSON')
  ) {
    return true;
  }
  return /socket hang up|econnreset|etimedout|epipe|eai_again|tls handshake/i.test(msg);
}

class Ms06Client {
  constructor({
    baseUrl,
    userId,
    password,
    strictSsl = true,
    caCertPath = '',
    caCert = null,
    timeoutMs = 20000,
    loginTimeoutMs = 10000,
    loginMaxAttempts = 3,
    loginRetryBaseDelayMs = 400,
    logger = null,
  }) {
    if (hasInvalidCredentialControlChars(userId) || hasInvalidCredentialControlChars(password)) {
      const err = new Error('Kredensial mengandung karakter kontrol tidak valid.');
      err.statusCode = 400;
      throw err;
    }
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.userId = String(userId || '');
    // SEC-05: Jangan simpan password plaintext di properti object (terekspos heap/JSON/inspect)
    this._encryptedPassword = password ? encryptTransientSecret(password) : null;
    this.strictSsl = strictSsl !== false;
    this.caCertPath = String(caCertPath || '').trim();
    this.caCert = caCert || null;
    if (!this.caCert && this.caCertPath) {
      try {
        this.caCert = fs.readFileSync(this.caCertPath);
      } catch (err) {
        if (logger) {
          logger.error('Failed to read MS06_CA_CERT_PATH', { caCertPath: this.caCertPath, err });
        }
        throw new Error(`MS06_CA_CERT_READ_FAILED: ${this.caCertPath}`);
      }
    }
    this.timeoutMs = timeoutMs;
    this.loginTimeoutMs = Math.max(3000, Number(loginTimeoutMs) || 10000);
    this.loginMaxAttempts = Math.max(1, Math.min(5, Number(loginMaxAttempts) || 3));
    const parsedRetryDelay = Number(loginRetryBaseDelayMs);
    this.loginRetryBaseDelayMs =
      Number.isFinite(parsedRetryDelay) && parsedRetryDelay >= 0 ? parsedRetryDelay : 400;
    this.logger = logger;
    // Dedicated non-keepAlive agents mencegah reuse half-open socket yang sudah di-drop NAT/firewall
    this.httpAgent = new http.Agent({ keepAlive: false });
    const httpsAgentOpts = {
      keepAlive: false,
      rejectUnauthorized: this.strictSsl,
    };
    if (this.caCert) {
      // Gabungkan root CA bawaan Node.js dengan PEM custom/intermediate agar rantai publik maupun CA internal sama-sama terverifikasi
      httpsAgentOpts.ca = [...tls.rootCertificates, this.caCert];
    }
    this.httpsAgent = new https.Agent(httpsAgentOpts);
    this.token = null;
    this.tokenAcquiredAt = 0;
    this.loginPromise = null;
    // Web MS06 JWT + sssid (untuk endpoint validasi alarm, lokasi realtime, laporan & tracking)
    this.webToken = null;
    this.webSssid = null;
    this.webTokenAcquiredAt = 0;
    this.webTokenExpiresAt = null;
    this.webLoginPromise = null;
  }

  _getTransientPassword() {
    if (!this._encryptedPassword) {
      throw new Error('MS06_CREDENTIALS_CLEARED');
    }
    return decryptTransientSecret(this._encryptedPassword);
  }

  exportWebAuthState() {
    if (!this.webToken || !this.webSssid) return null;
    return {
      webToken: this.webToken,
      webSssid: this.webSssid,
      webTokenAcquiredAt: this.webTokenAcquiredAt,
      webTokenExpiresAt: this.webTokenExpiresAt,
    };
  }

  importWebAuthState(state) {
    if (!state || !state.webToken || !state.webSssid) return false;
    const now = Date.now();
    const validByExp =
      typeof state.webTokenExpiresAt === 'number' && state.webTokenExpiresAt - 60_000 > now;
    const validByAge =
      !state.webTokenExpiresAt &&
      typeof state.webTokenAcquiredAt === 'number' &&
      now - state.webTokenAcquiredAt < 20 * 60 * 1000;
    if (!validByExp && !validByAge) return false;
    this.webToken = state.webToken;
    this.webSssid = state.webSssid;
    this.webTokenAcquiredAt = state.webTokenAcquiredAt || now;
    this.webTokenExpiresAt = state.webTokenExpiresAt || null;
    return true;
  }

  clearCredentials() {
    if (this._encryptedPassword) {
      try {
        this._encryptedPassword.data.fill(0);
        this._encryptedPassword.iv.fill(0);
        this._encryptedPassword.tag.fill(0);
      } catch {}
      this._encryptedPassword = null;
    }
    this.token = null;
    this.tokenAcquiredAt = 0;
    this.webToken = null;
    this.webSssid = null;
    this.webTokenAcquiredAt = 0;
    this.webTokenExpiresAt = null;
  }

  _request(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = null } = {}) {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(urlStr);
      const isHttps = parsedUrl.protocol === 'https:';
      const transport = isHttps ? https : http;
      const bodyBuf =
        body === null || body === undefined
          ? null
          : Buffer.isBuffer(body)
          ? body
          : Buffer.from(String(body), 'utf8');

      const finalHeaders = { ...headers };
      if (finalHeaders.Connection === undefined && finalHeaders.connection === undefined) {
        finalHeaders.Connection = 'close';
      }
      if (bodyBuf !== null && finalHeaders['Content-Length'] === undefined && finalHeaders['content-length'] === undefined) {
        finalHeaders['Content-Length'] = bodyBuf.length;
      }

      const effectiveTimeout =
        typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : this.timeoutMs;

      let settled = false;
      let deadlineTimer = null;
      const done = (err, value) => {
        if (settled) return;
        settled = true;
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        if (err) reject(err);
        else resolve(value);
      };

      const reqOptions = {
        method,
        headers: finalHeaders,
        agent: isHttps ? this.httpsAgent : this.httpAgent,
        family: 4,
        rejectUnauthorized: this.strictSsl,
        timeout: effectiveTimeout,
      };
      if (isHttps && this.caCert) {
        reqOptions.ca = this.caCert;
      }
      const req = transport.request(
        parsedUrl,
        reqOptions,
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('error', (err) => done(err));
          res.on('end', () => {
            done(null, {
              status: res.statusCode || 500,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
          });
        }
      );

      // Hard overall deadline mencakup DNS + TLS handshake + transfer body agar request tidak pernah hang
      deadlineTimer = setTimeout(() => {
        const timeoutErr = new Error(`MS06_TIMEOUT: ${parsedUrl.pathname}`);
        timeoutErr.code = 'ETIMEDOUT';
        req.destroy();
        done(timeoutErr);
      }, effectiveTimeout);
      if (deadlineTimer.unref) deadlineTimer.unref();

      req.on('error', (err) => done(err));
      req.on('timeout', () => {
        const timeoutErr = new Error(`MS06_TIMEOUT: ${parsedUrl.pathname}`);
        timeoutErr.code = 'ETIMEDOUT';
        req.destroy();
        done(timeoutErr);
      });
      if (bodyBuf !== null) {
        req.write(bodyBuf);
      }
      req.end();
    });
  }

  async _runLoginWithRetry(endpointLabel, execAttempt) {
    const maxAttempts = this.loginMaxAttempts;
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Percobaan terakhir diberi batas timeout lebih longgar bila server upstream sedang melambat
      const attemptTimeoutMs =
        attempt === maxAttempts
          ? Math.max(this.loginTimeoutMs, 15000)
          : this.loginTimeoutMs;
      const startedAt = Date.now();
      try {
        const result = await execAttempt(attemptTimeoutMs, attempt);
        if (attempt > 1 && this.logger) {
          this.logger.info('MS06 login succeeded after retry', {
            endpoint: endpointLabel,
            attempt,
            maxAttempts,
            elapsedMs: Date.now() - startedAt,
          });
        }
        return result;
      } catch (err) {
        lastErr = err;
        const elapsedMs = Date.now() - startedAt;
        const canRetry = attempt < maxAttempts && isTransientTransportError(err);
        if (!canRetry) {
          throw err;
        }
        const delayMs = this.loginRetryBaseDelayMs * attempt;
        if (this.logger) {
          this.logger.warn('MS06 login transient error, retrying', {
            endpoint: endpointLabel,
            attempt,
            nextAttempt: attempt + 1,
            maxAttempts,
            attemptTimeoutMs,
            elapsedMs,
            delayMs,
            reason: err.code || err.message,
          });
        }
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
    throw lastErr;
  }

  _requestRaw(urlStr, opts = {}) {
    return this._request(urlStr, { method: 'GET', ...opts });
  }

  async _getJson(urlStr, opts = {}) {
    const res = await this._requestRaw(urlStr, opts);
    const text = res.body.toString('utf8');
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`MS06_NON_JSON (HTTP ${res.status}): ${text.slice(0, 160)}`);
    }
    return { status: res.status, json };
  }

  async ensureToken(forceRefresh = false) {
    // Refresh otomatis setiap 25 menit atau bila diminta paksa
    const ageMs = Date.now() - this.tokenAcquiredAt;
    if (!forceRefresh && this.token && ageMs < 25 * 60 * 1000) {
      return this.token;
    }
    if (this.loginPromise) return this.loginPromise;

    this.loginPromise = this._runLoginWithRetry('/openapi/api/Login', async (attemptTimeoutMs) => {
      const qs = new URLSearchParams({
        userid: this.userId,
        password: this._getTransientPassword(),
      });
      const url = `${this.baseUrl}/openapi/api/Login?${qs.toString()}`;
      const { json } = await this._getJson(url, { timeoutMs: attemptTimeoutMs });
      if (!json?.state || !json?.value) {
        throw new Error(`MS06_LOGIN_FAILED: ${json?.message || json?.errorMessage || 'Unknown'}`);
      }
      this.token = json.value;
      this.tokenAcquiredAt = Date.now();
      return this.token;
    });

    try {
      return await this.loginPromise;
    } finally {
      this.loginPromise = null;
    }
  }

  async _authedGetJson(pathStr, queryObj = {}, reqOpts = {}) {
    const rawCommaKeys = new Set(['Imeis', 'AlarmTypes']);
    const maxRetries = Number.isInteger(reqOpts.maxRetries) ? reqOpts.maxRetries : 2;
    const exec = async (forceRefresh) => {
      const token = await this.ensureToken(forceRefresh);
      const parts = [`Token=${encodeURIComponent(token)}`];
      for (const [k, v] of Object.entries(queryObj)) {
        if (v === undefined || v === null) continue;
        const valStr = String(v);
        // INVARIAN MS06: Pertahankan koma literal (jangan encode ke %2C) untuk Imeis & AlarmTypes
        const encodedVal = rawCommaKeys.has(k)
          ? encodeURIComponent(valStr).replace(/%2C/gi, ',')
          : encodeURIComponent(valStr);
        parts.push(`${encodeURIComponent(k)}=${encodedVal}`);
      }
      const url = `${this.baseUrl}${pathStr}?${parts.join('&')}`;
      let lastErr = null;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          return await this._getJson(url, reqOpts);
        } catch (err) {
          lastErr = err;
          if (attempt < maxRetries && isTransientTransportError(err)) {
            const delayMs = 350 * (attempt + 1);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    };

    const first = await exec(false);
    const msg = String(first.json?.message || first.json?.errorMessage || '').toLowerCase();
    if (first.json && first.json.state === false && (msg.includes('token') || msg.includes('auth'))) {
      return exec(true);
    }
    return first;
  }

  async getTrackers() {
    const { json } = await this._authedGetJson('/openapi/api/Tracker');
    if (!json?.state) {
      throw new Error(`MS06_TRACKERS_ERR: ${json?.message || json?.errorMessage}`);
    }
    return Array.isArray(json.value) ? json.value : [];
  }

  // API-02: Paralelkan batch LastLocation dengan runWithConcurrency agar latency turun signifikan
  async getLastLocations(imeis, concurrency = 3) {
    if (!imeis || imeis.length === 0) return [];
    const batchSize = 50;
    const batches = [];
    for (let i = 0; i < imeis.length; i += batchSize) {
      batches.push(imeis.slice(i, i + batchSize));
    }
    const outputs = await runWithConcurrency(batches, Math.max(1, concurrency), async (slice) => {
      const { json } = await this._authedGetJson('/openapi/api/LastLocation', {
        Imeis: slice.join(','),
      });
      return json?.state && Array.isArray(json.value) ? json.value : [];
    });
    const results = [];
    for (const arr of outputs) {
      if (Array.isArray(arr) && arr.length > 0) results.push(...arr);
    }
    return results;
  }

  async getHistoryAlarms({
    imeis,
    beginDate,
    endDate,
    alarmTypes = ALLOWED_ALARM_CODES.join(','),
    startIdx = 0,
    limit = 0,
    chunkDays = 6,
    concurrency = 2,
    timeoutMs = 45000,
  }) {
    if (!imeis || imeis.length === 0) return [];
    const windows = splitDateRange(beginDate, endDate, chunkDays);
    const batchSize = 25;
    const tasks = [];

    for (const win of windows) {
      const beginStr = formatMs06Utc(win.beginDate);
      const endStr = formatMs06Utc(win.endDate);
      for (let i = 0; i < imeis.length; i += batchSize) {
        tasks.push({
          slice: imeis.slice(i, i + batchSize),
          beginStr,
          endStr,
        });
      }
    }

    const reqOpts = windows.length > 1 ? { timeoutMs } : {};
    let lastError = null;
    let succeededCount = 0;

    const chunkOutputs = await runWithConcurrency(tasks, concurrency, async (task) => {
      try {
        const { json } = await this._authedGetJson(
          '/openapi/api/HistoryAlarm',
          {
            Imeis: task.slice.join(','),
            BeginGMT: task.beginStr,
            EndGMT: task.endStr,
            AlarmTypes: alarmTypes,
            StartIdx: startIdx,
            Limit: limit,
          },
          reqOpts
        );
        succeededCount += 1;
        return json?.state && Array.isArray(json.value) ? json.value : [];
      } catch (err) {
        lastError = err;
        return null;
      }
    });

    if (succeededCount === 0 && lastError) {
      throw lastError;
    }

    const results = [];
    const seen = new Set();
    for (const arr of chunkOutputs) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        const loc = item?.tracker_location || {};
        const gps = loc.gps_info || {};
        const evCode = item?.meitrackeventid ?? loc.alarm_id ?? '';
        const dedupKey = `${loc.sn_imei_id || ''}:${loc.id ?? ''}:${evCode}:${gps.l_datetime || loc.r_datetime || ''}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        results.push(item);
      }
    }
    return results;
  }

  async searchFtpFiles({ imei, channels = 0, startDate, endDate, fileType = 1 }) {
    const { json } = await this._authedGetJson('/openapi/api/Stream/SearchFTPFile', {
      imei,
      channels,
      startTime: formatMs06Utc(startDate),
      endTime: formatMs06Utc(endDate),
      filetype: fileType,
      alarmtype: '',
      adasalarmtype: '',
    });
    if (!json?.state) return [];
    return Array.isArray(json.value) ? json.value : [];
  }

  async downloadMedia(imei, filename) {
    const url = `${this.baseUrl}/openapi/api/Download?f=${encodeURIComponent(imei)},${encodeURIComponent(filename)}`;
    return this._requestRaw(url);
  }

  // PERF-BE-02: Streaming media langsung ke file disk sementara tanpa buffering seluruh video di RAM
  downloadMediaToFile(imei, filename, destPath, { timeoutMs = 45000 } = {}) {
    const urlStr = `${this.baseUrl}/openapi/api/Download?f=${encodeURIComponent(imei)},${encodeURIComponent(filename)}`;
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(urlStr);
      const isHttps = parsedUrl.protocol === 'https:';
      const transport = isHttps ? https : http;
      const effectiveTimeout = Math.max(5000, Number(timeoutMs) || 45000);

      let settled = false;
      let deadlineTimer = null;
      let ws = null;
      let writtenBytes = 0;

      const cleanupPartial = () => {
        if (ws) {
          try {
            ws.destroy();
          } catch {}
          ws = null;
        }
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        } catch {}
      };

      const done = (err, value) => {
        if (settled) return;
        settled = true;
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        if (err) {
          cleanupPartial();
          reject(err);
        } else {
          resolve(value);
        }
      };

      const reqOptions = {
        method: 'GET',
        headers: { Connection: 'close' },
        agent: isHttps ? this.httpsAgent : this.httpAgent,
        family: 4,
        rejectUnauthorized: this.strictSsl,
        timeout: effectiveTimeout,
      };
      if (isHttps && this.caCert) reqOptions.ca = this.caCert;

      const req = transport.request(parsedUrl, reqOptions, (res) => {
        const status = res.statusCode || 500;
        if (status !== 200) {
          res.resume();
          cleanupPartial();
          done(null, { status, bytes: 0, headers: res.headers });
          return;
        }
        ws = fs.createWriteStream(destPath);
        ws.on('error', (err) => {
          res.destroy();
          done(err);
        });
        res.on('data', (chunk) => {
          writtenBytes += chunk.length;
        });
        res.on('error', (err) => done(err));
        ws.on('finish', () => {
          done(null, { status, bytes: writtenBytes, headers: res.headers });
        });
        res.pipe(ws);
      });

      deadlineTimer = setTimeout(() => {
        const err = new Error(`MS06_MEDIA_TIMEOUT: ${filename}`);
        err.code = 'ETIMEDOUT';
        req.destroy();
        done(err);
      }, effectiveTimeout);
      if (deadlineTimer.unref) deadlineTimer.unref();

      req.on('error', (err) => done(err));
      req.on('timeout', () => {
        const err = new Error(`MS06_MEDIA_TIMEOUT: ${filename}`);
        err.code = 'ETIMEDOUT';
        req.destroy();
        done(err);
      });
      req.end();
    });
  }

  async ensureWebAuth(forceRefresh = false) {
    // AUTH-02: Baca klaim `exp` JWT dan refresh proaktif 60 detik sebelum expired (fallback 20 menit)
    const now = Date.now();
    if (!forceRefresh && this.webToken && this.webSssid) {
      const stillValid = this.webTokenExpiresAt
        ? now < this.webTokenExpiresAt - 60 * 1000
        : now - this.webTokenAcquiredAt < 20 * 60 * 1000;
      if (stillValid) {
        return { token: this.webToken, sssid: this.webSssid };
      }
    }
    if (this.webLoginPromise) return this.webLoginPromise;

    this.webLoginPromise = this._runLoginWithRetry(
      '/Login/UserLoginWithCaptcha',
      async (attemptTimeoutMs) => {
        const boundary = `----Ms06FormBoundary${crypto.randomBytes(8).toString('hex')}`;
        const fields = {
          language: 'en-us',
          timezone: '480',
          useraccount: this.userId,
          password: this._getTransientPassword(),
          domain: 'localhost',
          platform: 'web',
        };
        const parts = [];
        for (const [key, val] of Object.entries(fields)) {
          parts.push(
            `--${boundary}\r\n` +
              `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
              `${val}\r\n`
          );
        }
        parts.push(`--${boundary}--\r\n`);
        const formBody = Buffer.from(parts.join(''), 'utf8');

        const res = await this._request(`${this.baseUrl}/Login/UserLoginWithCaptcha`, {
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            Accept: 'application/json, text/plain, */*',
            language: 'en-us',
            'x-account': '',
          },
          body: formBody,
          timeoutMs: attemptTimeoutMs,
        });

        const text = res.body.toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          throw new Error(`MS06_WEB_LOGIN_NON_JSON (HTTP ${res.status}): ${text.slice(0, 160)}`);
        }
        if (!json?.state || !json?.value?.userToken || !json?.value?.sssid) {
          throw new Error(
            `MS06_WEB_LOGIN_FAILED: ${json?.message || json?.errorMessage || 'Gagal mendapatkan token Web MS06'}`
          );
        }

        this.webToken = json.value.userToken;
        this.webSssid = json.value.sssid;
        this.webTokenAcquiredAt = Date.now();
        this.webTokenExpiresAt = parseJwtExpMs(this.webToken);
        return { token: this.webToken, sssid: this.webSssid };
      }
    );

    try {
      return await this.webLoginPromise;
    } finally {
      this.webLoginPromise = null;
    }
  }

  // AUTH-01: Helper terpusat untuk semua request Web MS06 dengan auto-refresh JWT pada HTTP 401 maupun HTTP 200 state:false
  async _authedWebRequest(
    buildRequest,
    { nonJsonTag = 'MS06_WEB_NON_JSON', retryTransient = false } = {}
  ) {
    const maxRetries = retryTransient ? 2 : 0;
    const exec = async (forceRefresh) => {
      const { token, sssid } = await this.ensureWebAuth(forceRefresh);
      const reqSpec = buildRequest({ token, sssid });
      let lastErr = null;
      let res = null;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          res = await this._request(reqSpec.url, {
            method: reqSpec.method || 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              'x-account': sssid,
              Accept: 'application/json, text/plain, */*',
              language: 'en-us',
              ...(reqSpec.headers || {}),
            },
            body: reqSpec.body !== undefined ? reqSpec.body : null,
            timeoutMs: reqSpec.timeoutMs ?? null,
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < maxRetries && isTransientTransportError(err)) {
            const delayMs = 350 * (attempt + 1);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          throw err;
        }
      }
      if (lastErr) throw lastErr;
      const text = res.body.toString('utf8');
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`${nonJsonTag} (HTTP ${res.status}): ${text.slice(0, 160)}`);
      }
      return { status: res.status, json };
    };

    let result = await exec(false);
    if (isWebAuthExpiredResponse(result.status, result.json)) {
      result = await exec(true);
    }
    return result;
  }

  async validateAlarm({ alarmInfoAutoId, isTrueAlarm, remark = '' }) {
    const cleanId = String(alarmInfoAutoId || '').trim();
    if (!cleanId) {
      throw new Error('MS06_INVALID_ALARM_ID: alarm_info_auto_id kosong');
    }

    const handlerObj = {
      handler_remark: String(remark || '').trim(),
      is_misinformation: !Boolean(isTrueAlarm),
      alarm_info_auto_id: cleanId,
    };
    const payload = JSON.stringify({
      ...handlerObj,
      alarmHandler: handlerObj,
    });

    const result = await this._authedWebRequest(
      ({ sssid }) => ({
        url: `${this.baseUrl}/Alarm/AddAndUpdateAlarmHandlerModle?sAccount=${encodeURIComponent(sssid)}`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }),
      { nonJsonTag: 'MS06_VALIDATE_NON_JSON' }
    );

    if (result.status !== 200 || result.json?.state === false) {
      throw new Error(
        `MS06_VALIDATE_FAILED (HTTP ${result.status}): ${result.json?.message || result.json?.errorMessage || 'Unknown error'}`
      );
    }

    return {
      state: true,
      message: result.json?.message || 'success',
      alarmInfoAutoId: cleanId,
      isMisinformation: !Boolean(isTrueAlarm),
      raw: result.json,
    };
  }

  async getValidatedAlarmsFromReport({
    imeis,
    beginDate,
    endDate,
    chunkDays = 6,
    concurrency = 2,
    timeoutMs = 45000,
    imeiBatchSize = 30,
    pageLimit = 5000,
    maxPages = 5,
  }) {
    if (!imeis || imeis.length === 0) return [];
    const windows = splitDateRange(beginDate, endDate, chunkDays);
    const alarmIds = ALLOWED_ALARM_CODES.join(',');
    const safeBatchSize = Math.max(5, Math.min(100, Number(imeiBatchSize) || 30));
    const safeLimit = Math.max(100, Math.min(5000, Number(pageLimit) || 5000));
    const safeMaxPages = Math.max(1, Math.min(20, Number(maxPages) || 5));

    // API-03: Batch IMEI per 30 unit agar header X-Imeis aman pada skala 100+ unit
    const imeiBatches = [];
    for (let i = 0; i < imeis.length; i += safeBatchSize) {
      imeiBatches.push(imeis.slice(i, i + safeBatchSize));
    }

    const tasks = [];
    for (const win of windows) {
      for (const batchImeis of imeiBatches) {
        tasks.push({ win, batchImeis });
      }
    }

    const fetchWindowBatch = async (win, batchImeis) => {
      const startStr = formatMs06LocalPlus8(win.beginDate);
      const endStr = formatMs06LocalPlus8(win.endDate);
      const rows = [];

      // API-03: Pagination otomatis jika 1 halaman menyentuh batas limit=5000
      for (let page = 0; page < safeMaxPages; page += 1) {
        const offset = page * safeLimit;
        const url =
          `${this.baseUrl}/Report/Alarm/Total` +
          `?startTime=${startStr}&endTime=${endStr}&offset=${offset}&limit=${safeLimit}&total=true&alarmIds=${alarmIds}`;

        const result = await this._authedWebRequest(
          () => ({
            url,
            method: 'GET',
            headers: { 'X-Imeis': batchImeis.join(',') },
            timeoutMs,
          }),
          { nonJsonTag: 'MS06_REPORT_NON_JSON' }
        );
        if (result.status !== 200 || !Array.isArray(result.json?.value)) {
          break;
        }

        const detailBlock = result.json.value.find((b) => b.type === 'Total.Detail');
        if (!detailBlock || !Array.isArray(detailBlock.device)) break;

        let rawRowCount = 0;
        for (const dev of detailBlock.device) {
          for (const row of dev.rows || []) {
            rawRowCount += 1;
            const parsed = parseMs06HandleState(row.handle_state);
            if (!parsed) continue;
            const occurredMs = parseMs06Plus8ToMs(row.start_time);
            const eventCode = Number(row.event_id);
            if (!occurredMs || !Number.isFinite(eventCode)) continue;
            const handleTimeMs = parseMs06Plus8ToMs(row.handle_time);
            rows.push({
              monitorObject: String(row.monitor_object || dev.monitor_object || '').trim(),
              eventCode,
              occurredMs,
              isTrueAlarm: parsed.isTrueAlarm,
              remark: parsed.remark,
              handlerUser: row.handle && row.handle !== '-' ? String(row.handle).trim() : 'MS06',
              handlerTime: handleTimeMs ? new Date(handleTimeMs).toISOString() : null,
            });
          }
        }
        if (rawRowCount < safeLimit) break;
      }
      return rows;
    };

    const windowOutputs = await runWithConcurrency(tasks, concurrency, async (t) => {
      try {
        return await fetchWindowBatch(t.win, t.batchImeis);
      } catch {
        return [];
      }
    });

    const validated = [];
    const seen = new Set();
    for (const rows of windowOutputs) {
      for (const v of rows) {
        const key = `${v.monitorObject.toLowerCase()}|${v.eventCode}|${v.occurredMs}`;
        if (seen.has(key)) continue;
        seen.add(key);
        validated.push(v);
      }
    }
    return validated;
  }

  /**
   * Mengambil informasi driverName per alarm secara bertingkat dari Web API MS06:
   * 1) Primer: GET /Alarm/GetAlarmListByImeis (endpoint Notification Center MS06, koma literal pada alarmIds & X-Imeis batch)
   * 2) Fallback: GET /Statistics/GetAlarms (PLocation[] yang membawa driverName, driverCode, icCard) bila primer kosong/gagal
   */
  async getAlarmDriverRecords({
    imeis,
    beginDate,
    endDate,
    chunkDays = 6,
    concurrency = 2,
    timeoutMs = 30000,
    imeiBatchSize = 30,
    pageSize = 1000,
    maxPages = 5,
  }) {
    if (!imeis || imeis.length === 0) return [];
    const windows = splitDateRange(beginDate, endDate, chunkDays);
    const alarmIds = ALLOWED_ALARM_CODES.join(',');
    const safeBatchSize = Math.max(5, Math.min(100, Number(imeiBatchSize) || 30));
    const safePageSize = Math.max(100, Math.min(5000, Number(pageSize) || 1000));
    const safeMaxPages = Math.max(1, Math.min(20, Number(maxPages) || 5));

    const imeiBatches = [];
    for (let i = 0; i < imeis.length; i += safeBatchSize) {
      imeiBatches.push(imeis.slice(i, i + safeBatchSize));
    }

    const extractItems = (val) => {
      if (!Array.isArray(val)) return [];
      const out = [];
      for (const item of val) {
        if (item && Array.isArray(item.rows)) {
          for (const r of item.rows) out.push(r);
        } else if (item && Array.isArray(item.device)) {
          for (const d of item.device) {
            if (Array.isArray(d?.rows)) {
              for (const r of d.rows) out.push({ ...r, monitor_object: r.monitor_object || d.monitor_object });
            }
          }
        } else if (item && typeof item === 'object') {
          out.push(item);
        }
      }
      return out;
    };

    const fetchPrimaryWindow = async (win) => {
      const startStr = formatMs06LocalPlus8(win.beginDate);
      const endStr = formatMs06LocalPlus8(win.endDate);
      const nowStr = formatMs06LocalPlus8(new Date());
      const records = [];

      const batchResults = await runWithConcurrency(imeiBatches, concurrency, async (batchImeis) => {
        const localRows = [];
        for (let page = 0; page < safeMaxPages; page += 1) {
          const beginIndex = page * safePageSize;
          const result = await this._authedWebRequest(
            ({ sssid }) => ({
              url:
                `${this.baseUrl}/Alarm/GetAlarmListByImeis` +
                `?currentTime=${nowStr}&startTime=${startStr}&endTime=${endStr}` +
                `&sAccount=${encodeURIComponent(sssid)}&alarmIds=${alarmIds}` +
                `&isFilterCompleted=false&isQueryByTime=true&beginIndex=${beginIndex}&pageSize=${safePageSize}`,
              method: 'GET',
              headers: { 'X-Imeis': batchImeis.join(',') },
              timeoutMs,
            }),
            { nonJsonTag: 'MS06_ALARM_DRIVER_NON_JSON' }
          );
          if (result.status !== 200 || !result.json) break;
          const items = extractItems(result.json.value);
          for (const it of items) {
            const parsed = parseAlarmDriverRecord(it);
            if (parsed) localRows.push(parsed);
          }
          if (items.length < safePageSize) break;
        }
        return localRows;
      });

      for (const arr of batchResults) {
        for (const r of arr) records.push(r);
      }
      return records;
    };

    const fetchFallbackWindow = async (win) => {
      const fromStr = formatMs06LocalPlus8(win.beginDate);
      const toStr = formatMs06LocalPlus8(win.endDate);
      const records = [];
      for (let page = 0; page < safeMaxPages; page += 1) {
        const fromIndex = page * safePageSize;
        const result = await this._authedWebRequest(
          ({ sssid }) => ({
            url:
              `${this.baseUrl}/Statistics/GetAlarms` +
              `?fromTime=${fromStr}&toTime=${toStr}&fromIndex=${fromIndex}&pageSize=${safePageSize}`,
            method: 'GET',
            headers: { 'X-Account': sssid },
            timeoutMs,
          }),
          { nonJsonTag: 'MS06_STAT_ALARM_DRIVER_NON_JSON' }
        );
        if (result.status !== 200 || !Array.isArray(result.json?.value)) break;
        const items = result.json.value;
        for (const it of items) {
          const parsed = parseAlarmDriverRecord(it);
          if (parsed) records.push(parsed);
        }
        if (items.length < safePageSize) break;
      }
      return records;
    };

    const windowOutputs = await runWithConcurrency(windows, concurrency, async (win) => {
      try {
        const primary = await fetchPrimaryWindow(win);
        if (primary.length > 0) return primary;
      } catch {
        // Fallback ke /Statistics/GetAlarms bila endpoint Notification Center gagal
      }
      try {
        return await fetchFallbackWindow(win);
      } catch {
        return [];
      }
    });

    const dedup = [];
    const seen = new Set();
    for (const arr of windowOutputs) {
      for (const r of arr) {
        const key = r.ms06Id
          ? `id:${r.ms06Id}`
          : `${r.imei || r.trackerName.toLowerCase()}|${r.eventCode}|${r.occurredMs}`;
        if (seen.has(key)) continue;
        seen.add(key);
        dedup.push(r);
      }
    }
    return dedup;
  }

  async getAllWebLastLocations({ onlyOnline = false } = {}) {
    const payload = JSON.stringify({
      onlinePlanPar: {
        type: 1,
        onlineType: 1,
        onlineInterval: 1,
        isOfflineWhenSleep: false,
        positioningSpeedOffline: false,
        offlineSpeedCondition: 15,
        offlineTimeCondition: 15,
      },
      vehicleParkingPar: { isEnable: false, speed: 15 },
      onlyOnline: Boolean(onlyOnline),
      compress: false,
      fields: [
        'tracker.sssid',
        'tracker.name',
        'tracker.imei',
        'tracker.typeName',
        'lastLoc.latitude',
        'lastLoc.longitude',
        'lastLoc.gpsTime',
        'lastLoc.speed',
        'lastLoc.direction',
        'lastLoc.gpsAvailable',
        'lastLoc.stationID',
        'lastLoc.online',
        'lastLoc.receivedTime',
        'lastLoc.gsmsignal',
        'lastLoc.eventId',
        'lastLoc.trackerState',
        'lastLoc.satellites',
        'lastLoc.hdop',
        'lastLoc.runtime',
        'lastLoc.journey',
        'lastLoc.currentNetwork',
        'lastLoc.altitude',
        'lastLoc.driverName',
        'lastLoc.driverCode',
        'lastLoc.icCard',
        'lastLoc.driverPhone',
      ],
    });

    const result = await this._authedWebRequest(
      () => ({
        url: `${this.baseUrl}/Location/GetAllLastLocations`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }),
      { nonJsonTag: 'MS06_WEBLOC_NON_JSON', retryTransient: true }
    );
    if (result.status !== 200 || !Array.isArray(result.json?.value)) {
      return [];
    }
    return result.json.value;
  }

  async getSimpleUserTree() {
    const result = await this._authedWebRequest(
      ({ sssid }) => ({
        // Catatan: parameter resmi server production MS06 menggunakan ejaan "sAccouont"
        url: `${this.baseUrl}/User/GetSimpleUser?sAccouont=${encodeURIComponent(sssid)}`,
        method: 'GET',
      }),
      { nonJsonTag: 'MS06_USERTREE_NON_JSON', retryTransient: true }
    );
    if (result.status !== 200 || !result.json?.state || !result.json?.value) {
      return null;
    }
    return result.json.value;
  }

  // Ambil Trip Report ringkasan (Trip.Sum & Trip.SumDetail) dari MS06 Web API (/Report/Base/Trip)
  // Mendukung IMEI batching (skala 100+ unit), chunk ringan, dan adaptive split saat timeout
  async getTripReport({
    imeis,
    beginDate,
    endDate,
    chunkDays = 2,
    concurrency = 2,
    timeoutMs = 60000,
    detailLimit = 1,
    imeiBatchSize = 30,
  }) {
    if (!imeis || imeis.length === 0) {
      return mergeTripReportChunks([]);
    }
    const safeLimit = Math.max(1, Math.min(100, Number(detailLimit) || 1));
    const safeBatchSize = Math.max(5, Math.min(100, Number(imeiBatchSize) || 30));
    const imeiBatches = [];
    for (let i = 0; i < imeis.length; i += safeBatchSize) {
      imeiBatches.push(imeis.slice(i, i + safeBatchSize));
    }
    const windows = splitDateRange(beginDate, endDate, chunkDays);
    const MIN_ADAPTIVE_SPAN_MS = 12 * 3600 * 1000;
    const MAX_ADAPTIVE_DEPTH = 3;

    const tasks = [];
    for (const win of windows) {
      for (const batchImeis of imeiBatches) {
        tasks.push({ win, batchImeis });
      }
    }

    const fetchSingleWindow = async (win, batchImeis) => {
      const startStr = formatMs06LocalPlus8(win.beginDate);
      const endStr = formatMs06LocalPlus8(win.endDate);
      const url =
        `${this.baseUrl}/Report/Base/Trip` +
        `?startTime=${startStr}&endTime=${endStr}&offset=0&limit=${safeLimit}&total=true`;

      const result = await this._authedWebRequest(
        () => ({
          url,
          method: 'GET',
          headers: { 'X-Imeis': batchImeis.join(',') },
          timeoutMs,
        }),
        { nonJsonTag: 'MS06_TRIP_REPORT_NON_JSON' }
      );
      if (result.status !== 200 || !Array.isArray(result.json?.value)) {
        throw new Error(`MS06_TRIP_REPORT_FAILED (HTTP ${result.status})`);
      }
      return parseTripReportPayload(result.json);
    };

    const fetchWindowAdaptive = async (win, batchImeis, depth = 0) => {
      try {
        return [await fetchSingleWindow(win, batchImeis)];
      } catch (err) {
        const isTimeout = /MS06_TIMEOUT|ETIMEDOUT|timeout/i.test(String(err?.message || ''));
        const spanMs = win.endDate.getTime() - win.beginDate.getTime();
        if (isTimeout && depth < MAX_ADAPTIVE_DEPTH && spanMs > MIN_ADAPTIVE_SPAN_MS) {
          const midMs = Math.floor((win.beginDate.getTime() + win.endDate.getTime()) / 2);
          const firstHalf = { beginDate: win.beginDate, endDate: new Date(midMs) };
          const secondHalf = { beginDate: new Date(midMs + 1000), endDate: win.endDate };
          const leftChunks = await fetchWindowAdaptive(firstHalf, batchImeis, depth + 1);
          const rightChunks = await fetchWindowAdaptive(secondHalf, batchImeis, depth + 1);
          return [...leftChunks, ...rightChunks];
        }
        throw err;
      }
    };

    const nestedChunks = await runWithConcurrency(tasks, concurrency, (t) =>
      fetchWindowAdaptive(t.win, t.batchImeis, 0)
    );
    const flatChunks = nestedChunks.flat();
    return mergeTripReportChunks(flatChunks);
  }

  // Ambil GeoFence In/Out Area Report resmi dari MS06 Web API (/Report/Geofence/InOutArea)
  // Mendukung IMEI batching (skala 100+ unit), auto-chunking <= 6 hari, & adaptive split saat timeout
  async getGeofenceReport({
    imeis,
    beginDate,
    endDate,
    account,
    chunkDays = 6,
    concurrency = 2,
    timeoutMs = 45000,
    detailLimit = 500,
    imeiBatchSize = 30,
  }) {
    if (!imeis || imeis.length === 0) {
      return mergeGeofenceReportChunks([]);
    }
    const safeLimit = Math.max(20, Math.min(5000, Number(detailLimit) || 500));
    const safeBatchSize = Math.max(5, Math.min(100, Number(imeiBatchSize) || 30));
    const effectiveAccount = String(account || this.userId || '').trim();
    const imeiBatches = [];
    for (let i = 0; i < imeis.length; i += safeBatchSize) {
      imeiBatches.push(imeis.slice(i, i + safeBatchSize));
    }
    const windows = splitDateRange(beginDate, endDate, chunkDays);
    const MIN_ADAPTIVE_SPAN_MS = 12 * 3600 * 1000;
    const MAX_ADAPTIVE_DEPTH = 3;

    const tasks = [];
    for (const win of windows) {
      for (const batchImeis of imeiBatches) {
        tasks.push({ win, batchImeis });
      }
    }

    const fetchSingleWindow = async (win, batchImeis) => {
      const startStr = formatMs06LocalPlus8(win.beginDate);
      const endStr = formatMs06LocalPlus8(win.endDate);
      const url =
        `${this.baseUrl}/Report/Geofence/InOutArea` +
        `?startTime=${startStr}&endTime=${endStr}&offset=0&limit=${safeLimit}&total=true` +
        `&account=${encodeURIComponent(effectiveAccount)}`;

      const result = await this._authedWebRequest(
        () => ({
          url,
          method: 'GET',
          headers: { 'X-Imeis': batchImeis.join(',') },
          timeoutMs,
        }),
        { nonJsonTag: 'MS06_GEOFENCE_REPORT_NON_JSON' }
      );
      if (result.status !== 200 || !Array.isArray(result.json?.value)) {
        throw new Error(`MS06_GEOFENCE_REPORT_FAILED (HTTP ${result.status})`);
      }
      return parseGeofenceReportPayload(result.json);
    };

    const fetchWindowAdaptive = async (win, batchImeis, depth = 0) => {
      try {
        return [await fetchSingleWindow(win, batchImeis)];
      } catch (err) {
        const isTimeout = /MS06_TIMEOUT|ETIMEDOUT|timeout/i.test(String(err?.message || ''));
        const spanMs = win.endDate.getTime() - win.beginDate.getTime();
        if (isTimeout && depth < MAX_ADAPTIVE_DEPTH && spanMs > MIN_ADAPTIVE_SPAN_MS) {
          const midMs = Math.floor((win.beginDate.getTime() + win.endDate.getTime()) / 2);
          const firstHalf = { beginDate: win.beginDate, endDate: new Date(midMs) };
          const secondHalf = { beginDate: new Date(midMs + 1000), endDate: win.endDate };
          const leftChunks = await fetchWindowAdaptive(firstHalf, batchImeis, depth + 1);
          const rightChunks = await fetchWindowAdaptive(secondHalf, batchImeis, depth + 1);
          return [...leftChunks, ...rightChunks];
        }
        throw err;
      }
    };

    const nestedChunks = await runWithConcurrency(tasks, concurrency, (t) =>
      fetchWindowAdaptive(t.win, t.batchImeis, 0)
    );
    const flatChunks = nestedChunks.flat();
    return mergeGeofenceReportChunks(flatChunks);
  }

  // Ambil History Tracking (GPS Route Playback) resmi dari MS06 Web API (POST /Location/GetHistories)
  // Catatan: halaman 1 mendeteksi totalCount & ukuran step aktual (endIndex - beginIndex + 1),
  // lalu halaman sisanya ditarik paralel terbatas (runWithConcurrency) agar 24 jam penuh (60.000+ record)
  // selesai dalam beberapa detik tanpa terpotong.
  async getHistoryTrack({
    trackerSssid,
    beginDate,
    endDate,
    pageSize = 5000,
    maxPages = 120,
    concurrency = 2,
    timeoutMs = 45000,
    maxRetries = 2,
  }) {
    const cleanSssid = String(trackerSssid || '').trim();
    if (!cleanSssid) {
      throw new Error('MS06_HISTORY_TRACK_MISSING_SSSID');
    }
    const safePageSize = Math.max(100, Math.min(10000, Number(pageSize) || 5000));
    const safeMaxPages = Math.max(1, Math.min(200, Number(maxPages) || 120));
    const safeConcurrency = Math.max(1, Math.min(6, Number(concurrency) || 2));
    const safeMaxRetries = Math.max(0, Math.min(4, Number(maxRetries) ?? 2));
    const fromTimeStr = formatMs06LocalPlus8Space(beginDate);
    const toTimeStr = formatMs06LocalPlus8Space(endDate);

    const fetchPage = async (fromIndex) => {
      const form = buildMultipartFormData([
        ['sssidArray[]', cleanSssid],
        ['fromTime', fromTimeStr],
        ['toTime', toTimeStr],
        ['sssid', cleanSssid],
        ['pageSize', String(safePageSize)],
        ['fromIndex', String(fromIndex)],
        ['alarmIds', '0'],
        ['platFormFuel', '0'],
        ['selectMode', '1'],
        ['speedCompare', '>=0'],
      ]);

      let lastErr = null;
      for (let attempt = 0; attempt <= safeMaxRetries; attempt += 1) {
        try {
          const result = await this._authedWebRequest(
            () => ({
              url: `${this.baseUrl}/Location/GetHistories`,
              method: 'POST',
              headers: {
                'Content-Type': form.contentType,
                'Content-Length': String(form.body.length),
              },
              body: form.body,
              timeoutMs,
            }),
            { nonJsonTag: 'MS06_HISTORY_TRACK_NON_JSON' }
          );
          if (result.status !== 200 || !Array.isArray(result.json?.value)) {
            const httpErr = new Error(`MS06_HISTORY_TRACK_FAILED (HTTP ${result.status})`);
            if (result.status === 429 || result.status >= 500) {
              httpErr.code = 'ETIMEDOUT';
            }
            throw httpErr;
          }
          return result.json;
        } catch (err) {
          lastErr = err;
          if (attempt < safeMaxRetries && isTransientTransportError(err)) {
            const delayMs = 400 * (attempt + 1) + Math.floor(Math.random() * 150);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          break;
        }
      }

      if (isTransientTransportError(lastErr)) {
        const gwErr = new Error(
          'Koneksi ke server data rute sedang timeout (ETIMEDOUT). Silakan klik Tampilkan Tracking lagi atau perkecil rentang waktu.'
        );
        gwErr.statusCode = 504;
        gwErr.code = lastErr?.code || 'UPSTREAM_TIMEOUT';
        gwErr.cause = lastErr;
        throw gwErr;
      }
      throw lastErr;
    };

    // Halaman 1: tentukan totalCount & ukuran step aktual yang dikembalikan server
    const firstJson = await fetchPage(0);
    const firstItems = firstJson.value;
    const pag = firstJson.pagination || null;
    const totalCount = Number(pag?.totalCount ?? firstJson.total ?? firstItems.length);
    const beginIndex = pag && Number.isFinite(Number(pag.beginIndex)) ? Number(pag.beginIndex) : 0;
    const endIndex = pag && Number.isFinite(Number(pag.endIndex)) ? Number(pag.endIndex) : -1;

    if (endIndex < 0 || endIndex < beginIndex || endIndex + 1 >= totalCount || firstItems.length === 0) {
      return {
        rawItems: firstItems,
        totalRawRecords: totalCount || firstItems.length,
        pageCount: 1,
        truncated: false,
      };
    }

    const actualStep = Math.max(1, endIndex - beginIndex + 1);
    const remainingOffsets = [];
    for (let nextIdx = endIndex + 1; nextIdx < totalCount; nextIdx += actualStep) {
      remainingOffsets.push(nextIdx);
    }

    let truncated = false;
    const maxRemainingPages = Math.max(0, safeMaxPages - 1);
    let targetOffsets = remainingOffsets;
    if (remainingOffsets.length > maxRemainingPages) {
      truncated = true;
      targetOffsets = remainingOffsets.slice(0, maxRemainingPages);
    }

    const restPages =
      targetOffsets.length > 0
        ? await runWithConcurrency(targetOffsets, safeConcurrency, (offset) => fetchPage(offset))
        : [];

    const allItems = [...firstItems];
    for (const pageJson of restPages) {
      if (Array.isArray(pageJson?.value)) {
        allItems.push(...pageJson.value);
      }
    }

    return {
      rawItems: allItems,
      totalRawRecords: totalCount || allItems.length,
      pageCount: 1 + restPages.length,
      truncated,
    };
  }

  // Ambil daftar file DVR Multimedia (Video streamType=0 & Image streamType=4) dari MS06 Web API (POST /Movie/GetMovieList)
  async getDvrFiles({
    trackerSssid,
    beginDate,
    endDate,
    channels = [1, 2, 3, 4],
    timeoutMs = 45000,
    maxRetries = 2,
  }) {
    const cleanSssid = String(trackerSssid || '').trim();
    if (!cleanSssid) {
      throw new Error('MS06_DVR_FILES_MISSING_SSSID');
    }
    const safeChannels =
      Array.isArray(channels) && channels.length > 0
        ? channels.map((c) => Number(c)).filter((c) => Number.isInteger(c) && c >= 1 && c <= 16)
        : [1, 2, 3, 4];
    const safeMaxRetries = Math.max(0, Math.min(4, Number(maxRetries) ?? 2));
    const startTimeStr = formatMs06LocalPlus8Space(beginDate);
    const endTimeStr = formatMs06LocalPlus8Space(endDate);

    // Pecah rentang lintas tengah malam (mis. preset "24 Jam") menjadi maksimal 2 jendela satu-hari lokal (+8)
    // karena folder FTP MS06 terindeks per tanggal kalender (YYYY-MM-DD)
    const startDay = startTimeStr.slice(0, 10);
    const endDay = endTimeStr.slice(0, 10);
    const dayWindows =
      startDay === endDay
        ? [{ startStr: startTimeStr, endStr: endTimeStr }]
        : [
            { startStr: startTimeStr, endStr: `${startDay} 23:59:59` },
            { startStr: `${endDay} 00:00:00`, endStr: endTimeStr },
          ];

    const fetchWindowStream = async (win, streamType) => {
      const fields = [
        ['sssid', cleanSssid],
        ['isFtp', 'true'],
        ['startTime', win.startStr],
        ['endTime', win.endStr],
        ...safeChannels.map((ch) => ['ch', String(ch)]),
        ['beginIndex', '0'],
        ['pageSize', '-1'],
        ['streamType', String(streamType)],
        ['bitStream', '0'],
        ['recordType', '0'],
        ['getPageCount', 'true'],
        ['waittime', '60'],
      ];
      const form = buildMultipartFormData(fields);

      let lastErr = null;
      for (let attempt = 0; attempt <= safeMaxRetries; attempt += 1) {
        try {
          const result = await this._authedWebRequest(
            () => ({
              url: `${this.baseUrl}/Movie/GetMovieList`,
              method: 'POST',
              headers: {
                'X-Sssid': cleanSssid,
                'Content-Type': form.contentType,
                'Content-Length': String(form.body.length),
              },
              body: form.body,
              timeoutMs,
            }),
            { nonJsonTag: 'MS06_DVR_FILES_NON_JSON' }
          );
          if (result.status !== 200) {
            const detail =
              result.json?.errorMessage ||
              result.json?.message ||
              result.json?.title ||
              (result.json?.errors ? JSON.stringify(result.json.errors) : '');
            const httpErr = new Error(
              `MS06_DVR_FILES_FAILED (HTTP ${result.status}, streamType=${streamType}${detail ? `: ${detail}` : ''})`
            );
            if (result.status === 429 || result.status >= 500) {
              httpErr.code = 'ETIMEDOUT';
            }
            throw httpErr;
          }
          // Pada HTTP 200 dengan state:false & value kosong/null (tidak ada file pada tanggal tsb), kembalikan []
          return Array.isArray(result.json?.value) ? result.json.value : [];
        } catch (err) {
          lastErr = err;
          if (attempt < safeMaxRetries && isTransientTransportError(err)) {
            const delayMs = 400 * (attempt + 1) + Math.floor(Math.random() * 150);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          break;
        }
      }

      if (isTransientTransportError(lastErr)) {
        const gwErr = new Error(
          'Koneksi ke server data multimedia sedang timeout (ETIMEDOUT). Silakan coba muat ulang beberapa saat lagi.'
        );
        gwErr.statusCode = 504;
        gwErr.code = lastErr?.code || 'UPSTREAM_TIMEOUT';
        gwErr.cause = lastErr;
        throw gwErr;
      }
      throw lastErr;
    };

    const tasks = [];
    for (const win of dayWindows) {
      tasks.push({ win, streamType: 0 });
      tasks.push({ win, streamType: 4 });
    }
    const results = await runWithConcurrency(tasks, 2, (t) =>
      fetchWindowStream(t.win, t.streamType).then((items) => ({
        streamType: t.streamType,
        items,
      }))
    );

    const videoItems = [];
    const imageItems = [];
    for (const r of results) {
      if (r.streamType === 0) videoItems.push(...r.items);
      else imageItems.push(...r.items);
    }

    return { videoItems, imageItems };
  }
}

function parseFileSizeToBytes(sizeStr, fileLen = 0) {
  const numericLen = Number(fileLen);
  if (Number.isFinite(numericLen) && numericLen > 0) {
    return Math.round(numericLen);
  }
  const raw = String(sizeStr || '').trim();
  if (!raw) return 0;
  const m = raw.match(/^([\d.,]+)\s*(B|KB|K|MB|M|GB|G)?$/i);
  if (!m) return 0;
  const val = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(val) || val < 0) return 0;
  const unit = (m[2] || 'B').toUpperCase();
  if (unit === 'GB' || unit === 'G') return Math.round(val * 1024 * 1024 * 1024);
  if (unit === 'MB' || unit === 'M') return Math.round(val * 1024 * 1024);
  if (unit === 'KB' || unit === 'K') return Math.round(val * 1024);
  return Math.round(val);
}

function formatBytesLabel(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.max(0, Math.round(n))} B`;
}

function extractDvrFileName(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s) return '';
  // Tangani path Windows (D:\MS06\Upload\...) maupun POSIX (/)
  const parts = s.split(/[\\/]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function normalizeDvrEvent(alarmId, alarmType, fileName = '', color = '') {
  const rawType = String(alarmType || '').trim();
  let code = Number(alarmId);
  if (!Number.isFinite(code) || code <= 0) {
    code = null;
    const eMatch = rawType.match(/^E(\d+)$/i);
    if (eMatch) {
      code = Number(eMatch[1]);
    } else {
      const fMatch =
        String(fileName).match(/_E(\d+)[_.-]/i) ||
        String(fileName).match(/_(\d+)_\d+_\d+_\d+_ALARM\./i);
      if (fMatch) {
        const parsed = Number(fMatch[1]);
        if (Number.isFinite(parsed) && parsed > 0) code = parsed;
      }
    }
  }

  const isFaceFile =
    code === 647 || /^face/i.test(rawType) || /_face[_.-]/i.test(String(fileName));

  let category = 'OTHER';
  let isSafetyAlarm = false;
  if (isFaceFile) {
    category = 'FACE';
  } else if (code !== null) {
    const safetyCat = getAlarmCategory(code);
    if (isAllowedAlarmCategory(safetyCat)) {
      category = safetyCat;
      isSafetyAlarm = true;
    }
  }

  let eventLabel = '';
  if (code === 647) {
    eventLabel = 'Face Recognition';
  } else if (code !== null && EVENT_NAMES[code]) {
    eventLabel = EVENT_NAMES[code]
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  } else if (/^face$/i.test(rawType) || /_face_error\./i.test(String(fileName))) {
    eventLabel = /_face_error\./i.test(String(fileName))
      ? 'Face Check (Unmatched)'
      : 'Face Recognition';
  } else if (rawType && !/^(-1|0|normal|e\d+)$/i.test(rawType)) {
    eventLabel = rawType;
  } else if (code !== null) {
    eventLabel = `Event #${code}`;
  } else {
    eventLabel = 'Normal Recording';
  }

  const isAlarm =
    code !== null ||
    isFaceFile ||
    /_ALARM\./i.test(String(fileName)) ||
    String(color || '').toLowerCase() === 'red' ||
    (rawType !== '' && !/^(-1|0|normal)$/i.test(rawType));

  if (!isAlarm && category === 'OTHER') {
    category = 'NORMAL';
  }

  return {
    eventCode: code,
    eventLabel,
    category,
    isSafetyAlarm,
    recordType: isAlarm ? 'alarm' : 'normal',
  };
}

function parseDvrFilesPayload(videoItems = [], imageItems = [], { imei = '', trackerName = '' } = {}) {
  const seen = new Set();
  const files = [];

  const pushItem = (raw, forcedMediaType) => {
    if (!raw || typeof raw !== 'object') return;
    const fileName = extractDvrFileName(raw.file_path || raw.fileName || raw.movieName || '');
    if (!fileName) return;
    const dedupKey = fileName.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    const dotIdx = fileName.lastIndexOf('.');
    const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
    const isImage =
      forcedMediaType === 'image' ||
      Number(raw.stream_type) === 4 ||
      ext === '.jpg' ||
      ext === '.jpeg' ||
      ext === '.png';
    const mediaType = isImage ? 'image' : 'video';

    const itemImei = String(raw.imei || imei || '').trim();
    const itemName = String(raw.tracker_name || trackerName || '').trim() || `MDVR-${itemImei.slice(-4)}`;
    let channel = Number(raw.ch);
    if (!Number.isFinite(channel) || channel <= 0) {
      const chMatch =
        String(raw.channel || '').match(/(\d+)/) || fileName.match(/(?:^|_)CH(\d+)/i);
      channel = chMatch ? Number(chMatch[1]) : 1;
    }
    const channelLabel = String(raw.channel || `CH${channel}`).trim() || `CH${channel}`;
    const startTime = String(raw.start_time || '').trim();
    const endTime = String(raw.end_time || startTime).trim();
    const occurredMs = parseMs06Plus8ToMs(startTime);
    const occurredAt = occurredMs ? new Date(occurredMs).toISOString() : '';
    const duration = isImage ? '00:00:00' : String(raw.duration || '00:00:00').trim() || '00:00:00';
    const durationSec = isImage ? 0 : parseHmsToSeconds(duration);
    const fileSizeBytes = parseFileSizeToBytes(raw.file_size, raw.file_len);
    const fileSizeLabel = String(raw.file_size || '').trim() || formatBytesLabel(fileSizeBytes);
    const ev = normalizeDvrEvent(raw.alarm_id, raw.alarm_type, fileName, raw.color);

    const latNum = raw.latitude !== null && raw.latitude !== undefined ? Number(raw.latitude) : null;
    const lngNum = raw.longitude !== null && raw.longitude !== undefined ? Number(raw.longitude) : null;
    const hasCoords =
      latNum !== null &&
      lngNum !== null &&
      Number.isFinite(latNum) &&
      Number.isFinite(lngNum) &&
      (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);

    const encImei = encodeURIComponent(itemImei);
    const encFile = encodeURIComponent(fileName);
    const mediaUrl = `/api/media/download?imei=${encImei}&file=${encFile}`;
    const playableUrl = isImage ? mediaUrl : `${mediaUrl}&playable=1`;
    const downloadUrl = `${mediaUrl}&download=1`;

    files.push({
      id: `${mediaType}_${fileName}`,
      imei: itemImei,
      trackerName: itemName,
      mediaType,
      fileName,
      channel,
      channelLabel,
      startTime,
      endTime,
      occurredAt,
      duration,
      durationSec,
      fileSizeBytes,
      fileSizeLabel,
      eventCode: ev.eventCode,
      eventLabel: ev.eventLabel,
      category: ev.category,
      isSafetyAlarm: ev.isSafetyAlarm,
      recordType: ev.recordType,
      bitStream: Number(raw.bit_stream ?? 0),
      latitude: hasCoords ? latNum : null,
      longitude: hasCoords ? lngNum : null,
      mediaUrl,
      playableUrl,
      downloadUrl,
    });
  };

  for (const item of Array.isArray(videoItems) ? videoItems : []) {
    pushItem(item, 'video');
  }
  for (const item of Array.isArray(imageItems) ? imageItems : []) {
    pushItem(item, 'image');
  }

  files.sort((a, b) => {
    const cmp = b.startTime.localeCompare(a.startTime);
    if (cmp !== 0) return cmp;
    if (a.mediaType !== b.mediaType) return a.mediaType === 'video' ? -1 : 1;
    return a.fileName.localeCompare(b.fileName);
  });

  let videoCount = 0;
  let imageCount = 0;
  let alarmCount = 0;
  let normalCount = 0;
  let safetyAlarmCount = 0;
  let totalSizeBytes = 0;
  let videoSizeBytes = 0;
  let imageSizeBytes = 0;
  let totalVideoDurationSec = 0;
  const channelMap = new Map();

  for (const f of files) {
    totalSizeBytes += f.fileSizeBytes;
    if (f.mediaType === 'video') {
      videoCount += 1;
      videoSizeBytes += f.fileSizeBytes;
      totalVideoDurationSec += f.durationSec;
    } else {
      imageCount += 1;
      imageSizeBytes += f.fileSizeBytes;
    }
    if (f.recordType === 'alarm') alarmCount += 1;
    else normalCount += 1;
    if (f.isSafetyAlarm) safetyAlarmCount += 1;

    let chStat = channelMap.get(f.channel);
    if (!chStat) {
      chStat = {
        channel: f.channel,
        channelLabel: f.channelLabel,
        total: 0,
        videoCount: 0,
        imageCount: 0,
        sizeBytes: 0,
      };
      channelMap.set(f.channel, chStat);
    }
    chStat.total += 1;
    if (f.mediaType === 'video') chStat.videoCount += 1;
    else chStat.imageCount += 1;
    chStat.sizeBytes += f.fileSizeBytes;
  }

  const channels = Array.from(channelMap.values()).sort((a, b) => a.channel - b.channel);

  return {
    summary: {
      totalFiles: files.length,
      videoCount,
      imageCount,
      alarmCount,
      normalCount,
      safetyAlarmCount,
      totalSizeBytes,
      totalSizeLabel: formatBytesLabel(totalSizeBytes),
      videoSizeBytes,
      videoSizeLabel: formatBytesLabel(videoSizeBytes),
      imageSizeBytes,
      imageSizeLabel: formatBytesLabel(imageSizeBytes),
      totalVideoDurationSec,
      totalVideoDuration: formatSecondsToHms(totalVideoDurationSec),
      channels,
    },
    files,
  };
}

module.exports = {
  Ms06Client,
  normalizeAlarm,
  normalizeDevice,
  getEventName,
  getAlarmCategory,
  isAllowedAlarmCategory,
  ALLOWED_ALARM_CATEGORIES,
  ALLOWED_ALARM_CODES,
  FATIGUE_ESCALATION_CODES,
  SEVERE_FATIGUE_CODES,
  isFatigueAlarmCode,
  isSevereFatigueCode,
  parseMs06HandleState,
  parseAccStatus,
  MS06_ACC_BIT_MASK,
  parseAccountHierarchy,
  parseHmsToSeconds,
  formatSecondsToHms,
  parseTripReportPayload,
  mergeTripReportChunks,
  parseGeofenceReportPayload,
  mergeGeofenceReportChunks,
  formatMs06LocalPlus8Space,
  haversineDistanceKm,
  buildMultipartFormData,
  simplifyHistoryTrackPoints,
  parseHistoryTrackPayload,
  parseFileSizeToBytes,
  formatBytesLabel,
  extractDvrFileName,
  normalizeDvrEvent,
  parseDvrFilesPayload,
  normalizeDriverName,
  extractDriverMeta,
  parseAlarmDriverRecord,
  buildAlarmDriverIndex,
  matchAlarmDriver,
  getAlarmSeverity,
  formatMs06Utc,
  splitDateRange,
  runWithConcurrency,
  isTransientTransportError,
  parseJwtExpMs,
  isWebAuthExpiredResponse,
  EVENT_NAMES,
};
