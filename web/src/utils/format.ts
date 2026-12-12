import type { AlarmSeverity, AlarmStatus, AlarmValidation } from '../types';

export const ALARM_CATEGORIES = [
  { value: 'DMS', label: 'DMS (Driver)' },
  { value: 'ADAS', label: 'ADAS (Jalan)' },
  { value: 'BSD', label: 'BSD (Blind Spot)' },
  { value: 'OVERSPEED', label: 'Overspeed' },
] as const;

export const EVENT_LABELS: Record<string, string> = {
  // ADAS Events (Meitrack MDVR)
  FORWARD_COLLISION: 'ADAS Tabrakan Depan (FCW)',
  PEDESTRIAN_COLLISION: 'ADAS Pejalan Kaki (PCW)',
  LANE_DEPARTURE_LEFT: 'ADAS Keluar Jalur Kiri (LDW)',
  LANE_DEPARTURE_RIGHT: 'ADAS Keluar Jalur Kanan (LDW)',
  TOO_CLOSE_VEHICLE_AHEAD: 'ADAS Jarak Terlalu Dekat (HMW)',

  // DMS Events (Meitrack MDVR)
  FACE_ID_ALARM: 'DMS Face ID Tidak Dikenali',
  PHONE_CALL: 'DMS Menggunakan Telepon',
  SMOKING: 'DMS Merokok',
  FATIGUE_LEVEL1: 'DMS Fatigue Level 1',
  FATIGUE_LEVEL2: 'DMS Fatigue Level 2 (Kritis)',
  YAWNING: 'DMS Menguap (Yawning)',
  DISTRACTED_DRIVING: 'DMS Tidak Fokus / Distraksi',
  DRIVER_OFF_POSITION: 'DMS Pengemudi Tidak di Posisi',
  CAMERA_COVERED: 'DMS Kamera Tertutup',
  IR_BLOCK: 'DMS Kamera IR Terhalang',
  SEATBELT_NOT_BUCKLED: 'DMS Sabuk Pengaman Tidak Dipakai',

  // BSD Events (Meitrack MDVR)
  BSD_FRONT: 'BSD Blind Spot Depan',
  BSD_BEHIND: 'BSD Blind Spot Belakang',
  BSD_LEFT: 'BSD Blind Spot Kiri',
  BSD_RIGHT: 'BSD Blind Spot Kanan',

  // SOS & Driving Behavior
  SOS_PRESSED: 'Tombol SOS Darurat',
  SPEEDING: 'Batas Kecepatan Terlampaui',
  SPEED_RECOVERY: 'Kecepatan Kembali Normal',
  IMPACT: 'Benturan / Tabrakan (Impact)',
  ROLLOVER: 'Kendaraan Terguling (Rollover)',
  HARSH_BRAKING: 'Pengereman Mendadak',
  HARSH_ACCELERATION: 'Akselerasi Mendadak',
  CORNERING: 'Tikungan Tajam (Cornering)',
  SHARP_TURN_LEFT: 'Belok Kiri Tajam',
  SHARP_TURN_RIGHT: 'Belok Kanan Tajam',
  IDLE_OVERTIME: 'Idle Terlalu Lama',
  IDLE_RECOVERY: 'Idle Selesai',
  FATIGUE_DRIVING: 'Mengemudi Lelah (Fatigue)',
  NOT_ENOUGH_REST: 'Waktu Istirahat Kurang',

  // Video & Storage
  CH_1_VIDEO_LOSS: 'Video Loss CH 1',
  CH2_VIDEO_LOSS: 'Video Loss CH 2',
  CH3_VIDEO_LOSS: 'Video Loss CH 3',
  CH4_VIDEO_LOSS: 'Video Loss CH 4',
  CH5_VIDEO_LOSS: 'Video Loss CH 5',
  CH_6_VIDEO_LOSS: 'Video Loss CH 6',
  CH1_VIDEO_RECOVERY: 'Video Recovery CH 1',
  CH2_VIDEO_RECOVERY: 'Video Recovery CH 2',
  CH3_VIDEO_RECOVERY: 'Video Recovery CH 3',
  CH4_VIDEO_RECOVERY: 'Video Recovery CH 4',
  CH5_VIDEO_RECOVERY: 'Video Recovery CH 5',
  CH6_VIDEO_RECOVERY: 'Video Recovery CH 6',
  STORAGE_FAILURE: 'Kerusakan Penyimpanan (Storage)',
  STORAGE_FULL: 'Penyimpanan Penuh (Storage Full)',
  SD_STATE: 'Status SD Card',

  // Power, GPS, GSM & Device Alerts
  LOW_BATTERY: 'Baterai Internal Lemah',
  LOW_EXTERNAL_POWER: 'Daya Eksternal Lemah',
  EXTERNAL_POWER_ON: 'Daya Eksternal Terhubung',
  EXTERNAL_POWER_OFF: 'Daya Eksternal Terputus',
  IGNITION_ON: 'Kontak / ACC ON',
  IGNITION_OFF: 'Kontak / ACC OFF',
  ENTER_GEOFENCE: 'Masuk Geofence',
  EXIT_GEOFENCE: 'Keluar Geofence',
  NO_GPS_SIGNAL: 'Sinyal GPS Hilang',
  GPS_SIGNAL_RECOVERY: 'Sinyal GPS Pulih',
  GPS_ANTENNA_CUT: 'Antena GPS Terputus',
  GSM_JAMMED: 'Sinyal GSM Ter-jamming',
  NO_GSM_JAMMED: 'GSM Jamming Berakhir',
  DEVICE_REBOOT: 'Perangkat Reboot',
  TOW: 'Indikasi Derek (Tow)',
  ENTER_SLEEP: 'Masuk Mode Sleep',
  EXIT_SLEEP: 'Keluar Mode Sleep',
  STOP_MOVING: 'Kendaraan Berhenti',
  START_MOVING: 'Kendaraan Mulai Bergerak',
  MAINTENANCE_NOTICE: 'Pengingat Perawatan',

  // Fuel, Temp, TPMS & Sensors
  TEMP_HIGH: 'Suhu Terlalu Tinggi',
  TEMP_LOW: 'Suhu Terlalu Rendah',
  FULL_FUEL: 'Bahan Bakar Penuh',
  LOW_FUEL: 'Bahan Bakar Rendah',
  FUEL_THEFT: 'Indikasi Pencurian BBM',
  FUEL_FILLING: 'Pengisian BBM',
  ULTRASONIC_DROP: 'Penurunan Sensor Ultrasonik',
  TPMS_ALARM: 'Alarm Tekanan Ban (TPMS)',
  BLUETOOTH_ALARM: 'Alarm Bluetooth',
  PEOPLE_COUNTER: 'Penghitung Penumpang',
  RFID: 'Tap Kartu RFID',
  PHOTO: 'Pengambilan Foto',
  HEARTBEAT: 'Heartbeat Perangkat',
  TRACK_BY_DISTANCE: 'Tracking Jarak',
  REPLY_CURRENT: 'Balasan Lokasi Terkini',
  TRACK_BY_TIME_INTERVAL: 'Tracking Berkala',
};

export function formatEventLabel(name: string): string {
  return EVENT_LABELS[name] || name.replace(/_/g, ' ');
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'Baru saja';
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.floor(h / 24)} hari lalu`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '-';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}j ${m}m`;
}

export function severityBadgeClass(severity: AlarmSeverity): string {
  switch (severity) {
    case 'critical':
      return 'bg-red-500/15 text-red-500 border-red-500/40 dark:bg-red-500/20 dark:text-red-300';
    case 'high':
      return 'bg-orange-500/15 text-orange-600 border-orange-500/40 dark:bg-orange-500/20 dark:text-orange-300';
    case 'medium':
      return 'bg-amber-500/15 text-amber-600 border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300';
    default:
      return 'bg-sky-500/15 text-sky-600 border-sky-500/40 dark:bg-sky-500/20 dark:text-sky-300';
  }
}

export function severityAccentClass(severity: AlarmSeverity): { border: string; bar: string; icon: string } {
  switch (severity) {
    case 'critical':
      return { border: 'border-red-500/60', bar: 'bg-red-500', icon: 'text-red-500' };
    case 'high':
      return { border: 'border-orange-500/55', bar: 'bg-orange-500', icon: 'text-orange-500' };
    case 'medium':
      return { border: 'border-amber-400/55', bar: 'bg-amber-400', icon: 'text-amber-500' };
    default:
      return { border: 'border-sky-500/50', bar: 'bg-sky-500', icon: 'text-sky-500' };
  }
}

export function statusBadgeClass(status: AlarmStatus): string {
  switch (status) {
    case 'open':
      return 'bg-rose-500/15 text-rose-600 border-rose-500/40 dark:text-rose-300';
    case 'acknowledged':
      return 'bg-amber-500/15 text-amber-600 border-amber-500/40 dark:text-amber-300';
    case 'resolved':
      return 'bg-emerald-500/15 text-emerald-600 border-emerald-500/40 dark:text-emerald-300';
  }
}

export function statusLabel(status: AlarmStatus): string {
  if (status === 'open') return 'OPEN';
  if (status === 'acknowledged') return 'ACK';
  return 'RESOLVED';
}

export function validationBadgeClass(validation: AlarmValidation): string {
  if (validation === 'true_alarm') {
    return 'bg-emerald-500/15 text-emerald-600 border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300';
  }
  return 'bg-slate-500/15 text-slate-600 border-slate-500/40 dark:bg-slate-700/50 dark:text-slate-300';
}

export function validationLabel(validation: AlarmValidation): string {
  return validation === 'true_alarm' ? 'TRUE ALARM' : 'FALSE ALARM';
}

// Definisi resmi MS06 Production: 0 = No network, 1 = Mobile network, 2 = WIFI, 3 = Ethernet
const NETWORK_CODE_LABELS: Record<string, string> = {
  '0': 'No network',
  '1': 'Mobile network',
  '2': 'WIFI',
  '3': 'Ethernet',
};

export function formatNetworkType(raw?: string | null): string {
  if (!raw) return '-';
  const text = String(raw).trim();
  if (!text) return '-';
  const match = text.match(/^([0123])(?:\s*,\s*(.*))?$/);
  if (match) {
    const base = NETWORK_CODE_LABELS[match[1]];
    const detail = (match[2] || '').replace(/,+$/g, '').trim();
    return detail ? `${base}(${detail})` : base;
  }
  const cleaned = text.replace(/,+$/g, '').trim();
  return cleaned || '-';
}
