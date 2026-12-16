'use strict';

// ARCH-02: Modul terpisah untuk katalog event Meitrack MS06, aturan bisnis kategori safety,
// eskalasi fatigue, status ACC bitmask (0x0200), dan pemetaan jaringan resmi MS06.

const EVENT_NAMES = {
  1: 'SOS_PRESSED',
  2: 'INPUT_2_ACTIVE',
  3: 'INPUT_3_ACTIVE',
  4: 'INPUT_4_ACTIVE',
  5: 'INPUT_5_ACTIVE',
  6: 'INPUT_6_ACTIVE',
  7: 'INPUT_7_ACTIVE',
  8: 'INPUT_8_ACTIVE',
  118: 'INPUT_9_ACTIVE',
  9: 'INPUT_1_INACTIVE',
  10: 'INPUT_2_INACTIVE',
  11: 'INPUT_3_INACTIVE',
  12: 'INPUT_4_INACTIVE',
  13: 'INPUT_5_INACTIVE',
  14: 'INPUT_6_INACTIVE',
  15: 'INPUT_7_INACTIVE',
  16: 'INPUT_8_INACTIVE',
  119: 'INPUT_9_INACTIVE',
  17: 'LOW_BATTERY',
  18: 'LOW_EXTERNAL_POWER',
  19: 'SPEEDING',
  20: 'ENTER_GEOFENCE',
  21: 'EXIT_GEOFENCE',
  22: 'EXTERNAL_POWER_ON',
  23: 'EXTERNAL_POWER_OFF',
  24: 'NO_GPS_SIGNAL',
  25: 'GPS_SIGNAL_RECOVERY',
  26: 'ENTER_SLEEP',
  27: 'EXIT_SLEEP',
  28: 'GPS_ANTENNA_CUT',
  29: 'DEVICE_REBOOT',
  31: 'HEARTBEAT',
  32: 'CORNERING',
  33: 'TRACK_BY_DISTANCE',
  34: 'REPLY_CURRENT',
  35: 'TRACK_BY_TIME_INTERVAL',
  36: 'TOW',
  37: 'RFID',
  39: 'PHOTO',
  41: 'STOP_MOVING',
  42: 'START_MOVING',
  44: 'GSM_JAMMED',
  50: 'TEMP_HIGH',
  51: 'TEMP_LOW',
  52: 'FULL_FUEL',
  53: 'LOW_FUEL',
  54: 'FUEL_THEFT',
  63: 'NO_GSM_JAMMED',
  70: 'REJECT_INCOMING_CALL',
  71: 'GET_LOCATION_BY_CALL',
  72: 'AUTO_ANSWER_INCOMING_CALL',
  78: 'IMPACT',
  82: 'FUEL_FILLING',
  83: 'ULTRASONIC_DROP',
  87: 'TPMS_ALARM',
  90: 'SHARP_TURN_LEFT',
  91: 'SHARP_TURN_RIGHT',
  94: 'OUTPUT_1_ACTIVE',
  95: 'OUTPUT_2_ACTIVE',
  96: 'OUTPUT_3_ACTIVE',
  97: 'OUTPUT_4_ACTIVE',
  98: 'OUTPUT_5_ACTIVE',
  159: 'OUTPUT_6_ACTIVE',
  160: 'OUTPUT_7_ACTIVE',
  161: 'OUTPUT_8_ACTIVE',
  99: 'OUTPUT_1_INACTIVE',
  100: 'OUTPUT_2_INACTIVE',
  101: 'OUTPUT_3_INACTIVE',
  102: 'OUTPUT_4_INACTIVE',
  103: 'OUTPUT_5_INACTIVE',
  162: 'OUTPUT_6_INACTIVE',
  163: 'OUTPUT_7_INACTIVE',
  164: 'OUTPUT_8_INACTIVE',
  117: 'PEOPLE_COUNTER',
  122: 'SD_STATE',
  128: 'ROLLOVER',
  129: 'HARSH_BRAKING',
  130: 'HARSH_ACCELERATION',
  133: 'IDLE_OVERTIME',
  134: 'IDLE_RECOVERY',
  135: 'FATIGUE_DRIVING',
  136: 'NOT_ENOUGH_REST',
  138: 'SPEED_RECOVERY',
  139: 'MAINTENANCE_NOTICE',
  144: 'IGNITION_ON',
  145: 'IGNITION_OFF',
  165: 'BLUETOOTH_ALARM',
  192: 'EXT_INPUT',
  576: 'CH_1_VIDEO_LOSS',
  577: 'CH2_VIDEO_LOSS',
  578: 'CH3_VIDEO_LOSS',
  579: 'CH4_VIDEO_LOSS',
  580: 'CH5_VIDEO_LOSS',
  581: 'CH_6_VIDEO_LOSS',
  608: 'STORAGE_FAILURE',
  609: 'STORAGE_FULL',
  610: 'CH1_VIDEO_RECOVERY',
  611: 'CH2_VIDEO_RECOVERY',
  612: 'CH3_VIDEO_RECOVERY',
  613: 'CH4_VIDEO_RECOVERY',
  614: 'CH5_VIDEO_RECOVERY',
  615: 'CH6_VIDEO_RECOVERY',
  647: 'FACE_ID_ALARM',
  // ADAS Events (Meitrack MDVR)
  648: 'FORWARD_COLLISION',
  650: 'PEDESTRIAN_COLLISION',
  651: 'LANE_DEPARTURE_LEFT',
  652: 'LANE_DEPARTURE_RIGHT',
  653: 'TOO_CLOSE_VEHICLE_AHEAD',
  // DMS Events (Meitrack MDVR)
  655: 'PHONE_CALL',
  656: 'SMOKING',
  657: 'FATIGUE_LEVEL1',
  658: 'YAWNING',
  659: 'DISTRACTED_DRIVING',
  660: 'DRIVER_OFF_POSITION',
  661: 'CAMERA_COVERED',
  662: 'IR_BLOCK',
  663: 'SEATBELT_NOT_BUCKLED',
  673: 'FATIGUE_LEVEL2',
  // BSD Events (Meitrack MDVR)
  669: 'BSD_FRONT',
  670: 'BSD_BEHIND',
  671: 'BSD_LEFT',
  672: 'BSD_RIGHT',
};

function getEventName(code) {
  return EVENT_NAMES[code] || `EVENT_${code}`;
}

const ALLOWED_ALARM_CATEGORIES = new Set(['DMS', 'ADAS', 'BSD', 'OVERSPEED']);

// INVARIAN BISNIS: BSD (669-672) WAJIB dievaluasi sebelum rentang DMS (655-673)
function getAlarmCategory(code) {
  if (code >= 669 && code <= 672) return 'BSD';
  if (code === 647 || (code >= 655 && code <= 673)) return 'DMS';
  if (code >= 648 && code <= 653) return 'ADAS';
  if (code === 1) return 'SOS';
  if (code === 19) return 'OVERSPEED';
  return 'DEVICE_ALERT';
}

function isAllowedAlarmCategory(category) {
  return ALLOWED_ALARM_CATEGORIES.has(category);
}

const ALLOWED_ALARM_CODES = Object.keys(EVENT_NAMES)
  .map((k) => Number(k))
  .filter((code) => isAllowedAlarmCategory(getAlarmCategory(code)));

// Kode event fatigue untuk Escalation Fatigue Berulang (strict: #657 Fatigue L1 & #673 Fatigue L2)
const FATIGUE_ESCALATION_CODES = new Set([657, 673]);
const SEVERE_FATIGUE_CODES = new Set([657, 673]);

function isFatigueAlarmCode(code) {
  return FATIGUE_ESCALATION_CODES.has(Number(code));
}

function isSevereFatigueCode(code) {
  return SEVERE_FATIGUE_CODES.has(Number(code));
}

function getAlarmSeverity(code) {
  if ([1, 657, 661, 662, 673].includes(code)) return 'critical';
  if ([19, 648, 650, 653, 655, 663, 670, 671, 672].includes(code)) {
    return 'high';
  }
  if ([651, 652, 658, 659, 660].includes(code)) return 'medium';
  return 'low';
}

// Definisi resmi Meitrack MD600 / MS06: 16-bit hex bitmask I/O Bit 9 (0x0200) = ACC ON/OFF
const MS06_ACC_BIT_MASK = 0x0200;

function parseAccStatus(rawState) {
  if (rawState === null || rawState === undefined) return null;
  if (typeof rawState === 'boolean') return rawState;
  if (typeof rawState === 'number' && Number.isFinite(rawState)) {
    return (Math.trunc(rawState) & MS06_ACC_BIT_MASK) !== 0;
  }
  const text = String(rawState).trim();
  if (!text || text === '-') return null;
  const cleanHex = text.replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]+$/.test(cleanHex)) return null;
  const mask = parseInt(cleanHex, 16);
  if (!Number.isFinite(mask)) return null;
  return (mask & MS06_ACC_BIT_MASK) !== 0;
}

// Definisi resmi MS06 Production: 0 = No network, 1 = Mobile network, 2 = WIFI, 3 = Ethernet
const NETWORK_CODE_LABELS = {
  '0': 'No network',
  '1': 'Mobile network',
  '2': 'WIFI',
  '3': 'Ethernet',
};

function normalizeNetworkType(raw) {
  if (raw === null || raw === undefined) return '';
  const text = String(raw).trim();
  if (!text) return '';
  const match = text.match(/^([0123])(?:\s*,\s*(.*))?$/);
  if (match) {
    const base = NETWORK_CODE_LABELS[match[1]];
    const detail = (match[2] || '').replace(/,+$/g, '').trim();
    return detail ? `${base}(${detail})` : base;
  }
  return text.replace(/,+$/g, '').trim();
}

module.exports = {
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
};
