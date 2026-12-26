export type AlarmSeverity = 'critical' | 'high' | 'medium' | 'low';
export type AlarmCategory = 'DMS' | 'ADAS' | 'BSD' | 'OVERSPEED';
export type AlarmStatus = 'open' | 'acknowledged' | 'resolved';
export type AlarmValidation = 'true_alarm' | 'false_alarm';
export type AlarmValidationFilter = '' | 'true_alarm' | 'false_alarm' | 'unvalidated';

export interface AlarmMedia {
  channel: number | null;
  snapshotFile: string | null;
  snapshotUrl: string | null;
  readyAt?: number | null;
  videoFile: string | null;
  videoUrl: string | null;
  videoDownloadUrl: string | null;
}

export interface AccountGroup {
  account: string;
  nickName: string;
  displayLabel: string;
  parentAccount: string | null;
  depth: number;
  imeis: string[];
  deviceCount: number;
  onlineCount: number;
  isRootOnly?: boolean;
}

export interface AlarmRecord {
  alarmKey: string;
  ms06Id: number | null;
  ms06Completed?: boolean;
  imei: string;
  trackerName: string;
  trackerType: string;
  driverName?: string | null;
  driverCode?: string | null;
  driverPhone?: string | null;
  ownerAccounts?: string[];
  primaryOwner?: string;
  eventCode: number;
  eventName: string;
  category: string;
  severity: AlarmSeverity;
  occurredAt: string;
  receivedAt: string;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number;
  altitudeM: number | null;
  headingDeg: number | null;
  satellites: number | null;
  gpsValid: boolean;
  gsmSignal: number | null;
  mileageM: number | null;
  runTimeSec: number | null;
  networkType: string;
  connectedChannels: number[];
  media: AlarmMedia | null;
  status: AlarmStatus;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  notes: string;
  validation?: AlarmValidation | null;
  ms06SyncedAt?: string | null;
}

export interface FleetDevice {
  imei: string;
  trackerName: string;
  trackerType: string;
  driverName?: string | null;
  driverCode?: string | null;
  driverPhone?: string | null;
  ownerAccounts?: string[];
  primaryOwner?: string;
  firmware: string;
  channelCount: number;
  channels: string;
  expiredAt: string | null;
  online: boolean;
  accOn?: boolean | null;
  trackerState?: string | null;
  lastSeenAt: string | null;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number;
  headingDeg: number;
  altitudeM: number | null;
  satellites: number | null;
  hdop: number | null;
  gpsValid: boolean;
  gsmSignal: number | null;
  mileageM: number | null;
  runTimeSec: number | null;
  lastEventCode: number | null;
  lastEventName: string | null;
  networkType: string;
  connectedChannels: number[];
  gsmStation: string | null;
  alarms24h: number;
  openAlarms24h: number;
  latestAlarm: AlarmRecord | null;
}

export interface AuthUser {
  userId: string;
  serverUrl: string;
  loginAt: string;
  deviceCount: number;
}

export interface MapClientConfig {
  cartoDarkUrl?: string | null;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user?: AuthUser;
  csrfToken?: string;
  serverUrl?: string;
  mapConfig?: MapClientConfig;
}

export interface HealthResponse {
  status: string;
  source?: string;
  user?: AuthUser;
  uptimeSec: number;
  lastSyncAt: string | null;
  lastError: string | null;
  pollIntervalMs: number;
  sseSubscribers: number;
  stats: {
    totalDevices: number;
    onlineDevices: number;
    alarms24h: number;
    openAlarms24h: number;
  };
  localIps?: Array<{ interface: string; address: string }>;
}

export interface AlarmListResponse {
  count: number;
  data: AlarmRecord[];
  summary: {
    total: number;
    open: number;
    critical?: number;
    criticalOpen?: number;
    overspeed?: number;
    overspeedOpen?: number;
    acknowledged: number;
    resolved: number;
    trueAlarms?: number;
    falseAlarms?: number;
    unvalidatedAlarms?: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface FatigueEscalation {
  imei: string;
  trackerName: string;
  riskLevel: 'critical' | 'high';
  countInWindow: number;
  severeCount: number;
  trueCount: number;
  windowMin: number;
  threshold: number;
  latestAt: string;
  latestEventName: string;
  speedKmh: number;
  breakdown: Array<{ eventName: string; count: number }>;
  recommendation: string;
}

export interface HourlyProfileBucket {
  hour: number;
  label: string;
  shift: 'day' | 'night';
  total: number;
  fatigueCount: number;
  adasBsdCount: number;
  overspeedCount: number;
  trueAlarms: number;
  falseAlarms: number;
  criticalAlarms: number;
  intensity: number;
}

export interface ShiftBucketSummary {
  total: number;
  fatigueCount: number;
  trueAlarms: number;
  falseAlarms: number;
  criticalAlarms: number;
  percentage: number;
}

export interface ShiftAnalytics {
  timezoneOffsetHours: number;
  timezoneLabel: string;
  dayShiftLabel: string;
  nightShiftLabel: string;
  day: ShiftBucketSummary;
  night: ShiftBucketSummary;
  peakHour: HourlyProfileBucket | null;
  peakFatigueHour: HourlyProfileBucket | null;
  drowsyWindow: {
    label: string;
    total: number;
    fatigueCount: number;
    fatigueSharePct: number;
  };
}

export interface DailyTrendPoint {
  date: string;
  total: number;
  dms: number;
  adasBsd: number;
  overspeed: number;
  critical: number;
  trueAlarms: number;
  falseAlarms: number;
  activeUnits: number;
}

export interface SpeedUnitStat {
  imei: string;
  trackerName: string;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  overspeedCount: number;
  overspeedPeakKmh: number | null;
  hasOverspeed: boolean;
  sampleCount: number;
}

export interface DailySpeedPoint {
  date: string;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  overspeedCount: number;
  overspeedPeakKmh: number | null;
}

export interface SpeedAnalytics {
  fleetAvgSpeedKmh: number;
  fleetMaxSpeedKmh: number;
  totalOverspeedEvents: number;
  overspeedUnitsCount: number;
  byUnit: SpeedUnitStat[];
  daily: DailySpeedPoint[];
}

export interface ReportSummary {
  range: {
    from: string | null;
    to: string | null;
    imei: string | null;
    granularity: 'hour' | 'day';
  };
  kpis: {
    totalAlarms: number;
    openAlarms: number;
    acknowledgedAlarms: number;
    resolvedAlarms: number;
    trueAlarms: number;
    falseAlarms: number;
    unvalidatedAlarms: number;
    aiAccuracyPct: number | null;
    criticalAlarms: number;
    handledRatePct: number | null;
    activeDevices: number;
    totalDevices: number;
    maxSpeedKmh: number;
    topViolation: {
      eventCode: number;
      eventName: string;
      category: string;
      severity: AlarmSeverity;
      count: number;
      percentage: number;
    } | null;
  };
  bySeverity: Array<{ severity: AlarmSeverity; count: number }>;
  byStatus: { open: number; acknowledged: number; resolved: number };
  byValidation: {
    trueAlarms: number;
    falseAlarms: number;
    unvalidatedAlarms: number;
    aiAccuracyPct: number | null;
  };
  shiftAnalytics?: ShiftAnalytics;
  hourlyProfile?: HourlyProfileBucket[];
  dailyTrend?: DailyTrendPoint[];
  speedAnalytics?: SpeedAnalytics;
  byEvent: Array<{
    eventCode: number;
    eventName: string;
    category: string;
    severity: AlarmSeverity;
    count: number;
    trueAlarms: number;
    falseAlarms: number;
    unvalidatedAlarms: number;
    percentage: number;
  }>;
  timeline: Array<{
    bucket: string;
    total: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  }>;
  byDevice: Array<{
    imei: string;
    trackerName: string;
    trackerType: string;
    ownerAccounts?: string[];
    primaryOwner?: string;
    online: boolean;
    totalAlarms: number;
    openAlarms: number;
    criticalAlarms: number;
    trueAlarms: number;
    falseAlarms: number;
    unvalidatedAlarms: number;
    topEvent: string;
    maxSpeedKmh: number;
  }>;
}

export interface TripDeviceRow {
  imei: string;
  trackerName: string;
  trackerType: string;
  online: boolean;
  ownerAccounts: string[];
  primaryOwner: string;
  tripCount: number;
  totalMileageKm: number;
  drivingDurationSec: number;
  drivingDuration: string;
  parkingDurationSec: number;
  parkingDuration: string;
  utilizationPct: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
}

export interface TripReportData {
  range: {
    from: string;
    to: string;
    chunkCount: number;
  };
  summary: {
    deviceCount: number;
    parkedOnlyCount?: number;
    tripCount: number;
    totalMileageKm: number;
    periodDurationSec?: number;
    drivingDurationSec: number;
    drivingDuration: string;
    parkingDurationSec: number;
    parkingDuration: string;
    utilizationPct: number;
    avgSpeedKmh: number;
    maxSpeedKmh: number;
  };
  byDevice: TripDeviceRow[];
}

export interface GeofenceAreaSummary {
  areaName: string;
  areaType: string;
  entryExitCount: number;
  deviceCount: number;
  stopDurationSec: number;
  stopDuration: string;
}

export interface GeofenceDeviceAreaRow {
  imei: string;
  trackerName: string;
  online: boolean;
  ownerAccounts: string[];
  primaryOwner: string;
  areaName: string;
  areaType: string;
  entryExitCount: number;
  stopDurationSec: number;
  stopDuration: string;
}

export interface GeofenceEventItem {
  imei: string;
  trackerName: string;
  online: boolean;
  ownerAccounts: string[];
  primaryOwner: string;
  areaName: string;
  areaType: string;
  inTime: string;
  outTime: string;
  stopDurationSec: number;
  stopDuration: string;
  startAddress: string;
  stopAddress: string;
}

export interface GeofenceReportData {
  range: {
    from: string;
    to: string;
    chunkCount: number;
  };
  summary: {
    activeDeviceCount: number;
    areaCount: number;
    totalEntriesExits: number;
    totalStopDurationSec: number;
    totalStopDuration: string;
  };
  areaOptions: Array<{
    areaName: string;
    areaType: string;
    entryExitCount: number;
  }>;
  byArea: GeofenceAreaSummary[];
  byDeviceArea: GeofenceDeviceAreaRow[];
  events: GeofenceEventItem[];
}

export interface HistoryTrackPoint {
  index: number;
  id: number | string | null;
  occurredAt: string;
  localTime: string;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  altitudeM: number | null;
  satellites: number | null;
  hdop: number | null;
  gsmSignal: number | null;
  accOn: boolean | null;
  cumDistanceKm: number;
  driverName?: string | null;
  driverCode?: string | null;
  isStop: boolean;
  stopStartTime: string | null;
  stopEndTime: string | null;
  stopDurationSec: number;
  stopDuration: string;
  eventCode: number;
  eventName: string;
  isSafetyAlarm: boolean;
  alarmCategory: AlarmCategory | null;
  alarmSeverity: AlarmSeverity | null;
}

export interface HistoryTrackStop {
  pointIndex: number;
  id: number | string | null;
  lat: number;
  lng: number;
  startTime: string;
  endTime: string;
  durationSec: number;
  duration: string;
  accOn: boolean | null;
  address: string;
}

export interface HistoryTrackAlarmPin {
  pointIndex: number;
  id: number | string | null;
  alarmKey: string;
  imei: string;
  trackerName: string;
  driverName?: string | null;
  driverCode?: string | null;
  occurredAt: string;
  localTime: string;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  satellites: number | null;
  gsmSignal: number | null;
  eventCode: number;
  eventName: string;
  category: AlarmCategory;
  severity: AlarmSeverity;
  media: AlarmMedia | null;
}

export interface HistoryTrackData {
  range: {
    from: string;
    to: string;
    maxRangeHours: number;
  };
  device: {
    imei: string;
    trackerName: string;
    trackerType: string;
    online: boolean;
    ownerAccounts: string[];
    primaryOwner: string;
  };
  summary: {
    totalPoints: number;
    originalValidPoints?: number;
    simplified?: boolean;
    rawRecords: number;
    filteredInvalidPoints: number;
    stopCount: number;
    alarmCount: number;
    totalDistanceKm: number;
    maxSpeedKmh: number;
    avgMovingSpeedKmh: number;
    drivingDurationSec: number;
    drivingDuration: string;
    stoppedDurationSec: number;
    stoppedDuration: string;
    startTime: string | null;
    endTime: string | null;
    pageCount: number;
    truncated: boolean;
  };
  points: HistoryTrackPoint[];
  stops: HistoryTrackStop[];
  alarmPins: HistoryTrackAlarmPin[];
}

export interface CustomMapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface CustomMapLayer {
  id: string;
  userId: string;
  name: string;
  originalFilename: string;
  fileSize: number;
  width: number;
  height: number;
  crs: string;
  bounds: CustomMapBounds | null;
  center: { lat: number; lng: number } | null;
  minZoom: number;
  maxZoom: number;
  overviewCount: number;
  isTiled: boolean;
  enabled: boolean;
  opacity: number;
  zOrder: number;
  tileUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface LiveStreamStatusItem {
  imei: string;
  channel: number;
  streamType: 'main' | 'sub';
  activeBitrate: number;
  audioActive: boolean;
  state: 'connecting' | 'live' | 'closed';
  codec: string;
  viewers: number;
  audioViewers: number;
  compatViewers: number;
  uptimeSec: number;
  bytesInKb: number;
  framesIn: number;
}

export interface LiveStreamStatusResponse {
  activeStreams: number;
  accountActiveStreams: number;
  maxStreamsPerAccount: number;
  globalActiveStreams: number;
  maxConcurrentStreams: number;
  activeCompatTranscoders: number;
  maxCompatTranscoders: number;
  streams: LiveStreamStatusItem[];
}

export interface WebhookSettings {
  enabled: boolean;
  url: string;
  hasSecret: boolean;
  notifyCritical: boolean;
  notifyOverspeed: boolean;
  notifyFatigueEscalation: boolean;
  includeSnapshot: boolean;
  cooldownSec: number;
  customHeaders: Record<string, string>;
  customHeaderCount: number;
  updatedAt: string | null;
  serverEnabled: boolean;
  allowPrivateUrls: boolean;
}

export interface WebhookStats {
  enabled: boolean;
  queueSize: number;
  processing: boolean;
  maxQueue: number;
  allowPrivateUrls: boolean;
  enqueued: number;
  sent: number;
  failed: number;
  skippedCooldown: number;
  droppedQueueFull: number;
}

export interface WebhookDeliveryLog {
  id: string;
  userId: string;
  alarmKey: string;
  eventType: 'alarm.triggered' | 'webhook.test' | string;
  imei: string;
  trackerName: string;
  severity: string;
  category: string;
  eventName: string;
  targetUrl: string;
  status: 'sent' | 'failed' | 'skipped_cooldown' | string;
  httpStatus: number | null;
  durationMs: number;
  attempts: number;
  errorMessage: string;
  createdAt: string;
}

export interface WebhookTestResult {
  deliveryId: string;
  targetUrl: string;
  ok: boolean;
  httpStatus: number | null;
  durationMs: number;
  attempts: number;
  errorMessage: string;
  responseSnippet: string;
}

export interface ShiftSettings {
  userId: string;
  timezoneOffsetHours: number;
  shiftDayStartHour: number;
  shiftNightStartHour: number;
  isCustom: boolean;
  updatedAt: string | null;
}

export interface MultimediaFileItem {
  id: string;
  imei: string;
  trackerName: string;
  mediaType: 'video' | 'image';
  fileName: string;
  channel: number;
  channelLabel: string;
  startTime: string;
  endTime: string;
  occurredAt: string;
  duration: string;
  durationSec: number;
  fileSizeBytes: number;
  fileSizeLabel: string;
  eventCode: number | null;
  eventLabel: string;
  category: 'DMS' | 'ADAS' | 'BSD' | 'OVERSPEED' | 'FACE' | 'NORMAL' | 'OTHER' | string;
  isSafetyAlarm: boolean;
  recordType: 'alarm' | 'normal';
  bitStream: number;
  latitude: number | null;
  longitude: number | null;
  mediaUrl: string;
  playableUrl: string;
  downloadUrl: string;
}

export interface MultimediaChannelStat {
  channel: number;
  channelLabel: string;
  total: number;
  videoCount: number;
  imageCount: number;
  sizeBytes: number;
}

export interface MultimediaReportData {
  range: {
    from: string;
    to: string;
    maxRangeHours: number;
  };
  device: {
    imei: string;
    trackerName: string;
    trackerType: string;
    online: boolean;
    ownerAccounts: string[];
    primaryOwner: string;
  };
  summary: {
    totalFiles: number;
    videoCount: number;
    imageCount: number;
    alarmCount: number;
    normalCount: number;
    safetyAlarmCount: number;
    totalSizeBytes: number;
    totalSizeLabel: string;
    videoSizeBytes: number;
    videoSizeLabel: string;
    imageSizeBytes: number;
    imageSizeLabel: string;
    totalVideoDurationSec: number;
    totalVideoDuration: string;
    channels: MultimediaChannelStat[];
  };
  files: MultimediaFileItem[];
}
