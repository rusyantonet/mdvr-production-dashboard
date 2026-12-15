import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  Gauge,
  MapPin,
  Navigation,
  ParkingCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Route,
  Satellite,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Truck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AlarmRecord,
  CustomMapLayer,
  FleetDevice,
  HistoryTrackAlarmPin,
  HistoryTrackData,
} from '../../types';
import {
  formatDateTime,
  formatEventLabel,
  formatTimeOnly,
  severityAccentClass,
} from '../../utils/format';
import { HistoryPlaybackMap } from './HistoryPlaybackMap';
import { type ChartTheme, MAX_HISTORY_TRACK_HOURS } from './reportUtils';

interface TrackingHistoryCardProps {
  trackData: HistoryTrackData | null;
  error: string | null;
  selectedImei: string;
  devices: FleetDevice[];
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  customMaps?: CustomMapLayer[];
  chartTheme: ChartTheme;
  needsLoad: boolean;
  periodLabel: string;
  blockingLoading: boolean;
  onLoadTrack: () => void;
  onSelectImei: (imei: string) => void;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
}

const PLAYBACK_SPEEDS = [1, 2, 4, 8, 16] as const;

function categoryBadgeClass(category: string): string {
  switch (category) {
    case 'DMS':
      return 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/35';
    case 'ADAS':
      return 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35';
    case 'BSD':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35';
    case 'OVERSPEED':
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35';
    default:
      return 'bg-surface-subtle text-ink-secondary border-line';
  }
}

function headingToCompass(deg: number): string {
  const dirs = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'];
  const norm = ((Number(deg) || 0) % 360 + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

function pinToAlarmRecord(pin: HistoryTrackAlarmPin, data: HistoryTrackData): AlarmRecord {
  return {
    alarmKey: pin.alarmKey,
    ms06Id: typeof pin.id === 'number' ? pin.id : null,
    ms06Completed: false,
    imei: pin.imei || data.device.imei,
    trackerName: pin.trackerName || data.device.trackerName,
    trackerType: data.device.trackerType || 'MD600',
    ownerAccounts: data.device.ownerAccounts,
    primaryOwner: data.device.primaryOwner,
    eventCode: pin.eventCode,
    eventName: pin.eventName,
    category: pin.category,
    severity: pin.severity,
    occurredAt: pin.occurredAt,
    receivedAt: pin.occurredAt,
    latitude: pin.lat,
    longitude: pin.lng,
    speedKmh: pin.speedKmh,
    altitudeM: null,
    headingDeg: pin.headingDeg,
    satellites: pin.satellites,
    gpsValid: true,
    gsmSignal: pin.gsmSignal,
    mileageM: null,
    runTimeSec: null,
    networkType: '',
    connectedChannels: [],
    media: pin.media,
    status: 'open',
    validation: null,
    ms06SyncedAt: null,
    acknowledgedBy: null,
    acknowledgedAt: null,
    notes: '',
  };
}

export function TrackingHistoryCard({
  trackData,
  error,
  selectedImei,
  devices,
  darkMode,
  cartoDarkUrl,
  customMaps = [],
  chartTheme,
  needsLoad,
  periodLabel,
  blockingLoading,
  onLoadTrack,
  onSelectImei,
  onInspectAlarm,
}: TrackingHistoryCardProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<(typeof PLAYBACK_SPEEDS)[number]>(2);
  const [followVehicle, setFollowVehicle] = useState(true);
  const [colorBySpeed, setColorBySpeed] = useState(true);
  const [showStops, setShowStops] = useState(true);
  const [showAlarms, setShowAlarms] = useState(true);
  const [focusSignal, setFocusSignal] = useState<{ index: number; ts: number } | null>(null);

  const points = trackData?.points || [];
  const stops = trackData?.stops || [];
  const alarmPins = trackData?.alarmPins || [];

  // Reset playback state whenever a new track payload loads
  useEffect(() => {
    setCurrentIndex(0);
    setPlaying(false);
    setFocusSignal(null);
  }, [trackData?.device.imei, trackData?.range.from, trackData?.range.to, points.length]);

  // Playback timer
  useEffect(() => {
    if (!playing || points.length <= 1) return;
    // 1x = 350ms/titik, 2x = 175ms, 4x = 90ms, 8x = 45ms, 16x = 25ms (+ step size jika titik sangat banyak)
    const step = points.length > 2500 && playbackSpeed >= 8 ? 3 : points.length > 1000 && playbackSpeed >= 16 ? 2 : 1;
    const intervalMs = Math.max(25, Math.round(350 / playbackSpeed));

    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev + step >= points.length - 1) {
          setPlaying(false);
          return points.length - 1;
        }
        return prev + step;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [playing, playbackSpeed, points.length]);

  // Downsample data grafik profil kecepatan agar rendering chart selalu mulus (maks 280 titik)
  const speedChartData = useMemo(() => {
    if (points.length === 0) return [];
    const maxSamples = 280;
    const stride = Math.max(1, Math.ceil(points.length / maxSamples));
    const sampled: Array<{
      pointIndex: number;
      timeLabel: string;
      speedKmh: number;
      cumDistanceKm: number;
    }> = [];
    for (let i = 0; i < points.length; i += stride) {
      const p = points[i];
      sampled.push({
        pointIndex: p.index,
        timeLabel: formatTimeOnly(p.occurredAt),
        speedKmh: p.speedKmh,
        cumDistanceKm: p.cumDistanceKm,
      });
    }
    const lastPt = points[points.length - 1];
    if (sampled[sampled.length - 1]?.pointIndex !== lastPt.index) {
      sampled.push({
        pointIndex: lastPt.index,
        timeLabel: formatTimeOnly(lastPt.occurredAt),
        speedKmh: lastPt.speedKmh,
        cumDistanceKm: lastPt.cumDistanceKm,
      });
    }
    return sampled;
  }, [points]);

  const activeChartX = useMemo(() => {
    if (speedChartData.length === 0) return undefined;
    let best = speedChartData[0];
    let bestDiff = Math.abs(best.pointIndex - currentIndex);
    for (let i = 1; i < speedChartData.length; i += 1) {
      const diff = Math.abs(speedChartData[i].pointIndex - currentIndex);
      if (diff < bestDiff) {
        best = speedChartData[i];
        bestDiff = diff;
      }
    }
    return best.pointIndex;
  }, [speedChartData, currentIndex]);

  const alarmQueue = useMemo(() => {
    if (!trackData) return [];
    return alarmPins.map((pin) => pinToAlarmRecord(pin, trackData));
  }, [alarmPins, trackData]);

  const categoryBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const pin of alarmPins) {
      counts[pin.category] = (counts[pin.category] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([cat, n]) => `${cat} ${n}`)
      .join(' · ');
  }, [alarmPins]);

  const quickPickDevices = useMemo(() => {
    return [...devices]
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return a.trackerName.localeCompare(b.trackerName);
      })
      .slice(0, 12);
  }, [devices]);

  const jumpToPoint = (index: number, focusMap = true) => {
    const safeIdx = Math.max(0, Math.min(Math.max(0, points.length - 1), index));
    setPlaying(false);
    setCurrentIndex(safeIdx);
    if (focusMap) {
      setFocusSignal({ index: safeIdx, ts: Date.now() });
    }
  };

  const selectedDevice = useMemo(
    () => devices.find((d) => d.imei === selectedImei) || null,
    [devices, selectedImei]
  );

  // State 1: Error (tampilkan di atas agar user bisa langsung klik Coba Lagi)
  if (error) {
    return (
      <div className="rounded-card bg-critical-soft border border-critical-line p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-critical shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <div className="text-sm font-bold text-critical">Gagal Memuat Tracking History</div>
            <div className="text-xs text-ink-secondary mt-0.5">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onLoadTrack}
          disabled={!selectedImei || blockingLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line hover:border-line-strong text-ink transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Coba Lagi
        </button>
      </div>
    );
  }

  // State 2: Belum ada rute dimuat (unit belum dipilih ATAU unit sudah dipilih tapi user belum klik Tampilkan Tracking)
  if (!trackData) {
    return (
      <div className="rounded-card bg-surface border border-line p-6 sm:p-8 shadow-card">
        <div className="max-w-2xl mx-auto text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent-line text-accent mx-auto flex items-center justify-center">
            <Navigation className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-ink">
              {selectedDevice
                ? `Siap Memuat Tracking · ${selectedDevice.trackerName}`
                : 'Pilih Unit & Periode Tracking History'}
            </h3>
            <p className="text-xs text-ink-secondary">
              {selectedDevice ? (
                <>
                  Unit <span className="font-semibold text-ink">{selectedDevice.trackerName}</span> dipilih
                  untuk periode <span className="font-semibold text-ink">{periodLabel}</span> (maks.{' '}
                  <span className="font-mono font-semibold text-ink">{MAX_HISTORY_TRACK_HOURS} jam</span>).
                  Atur periode di atas bila perlu, lalu klik tombol di bawah untuk mulai memuat rute.
                </>
              ) : (
                <>
                  Pilih satu unit pada dropdown filter di atas atau klik salah satu unit di bawah, atur
                  rentang waktu (maks.{' '}
                  <span className="font-mono font-semibold text-ink">{MAX_HISTORY_TRACK_HOURS} jam</span>),
                  lalu klik <span className="font-semibold text-ink">Tampilkan Tracking</span>.
                </>
              )}
            </p>
          </div>

          {quickPickDevices.length > 0 && (
            <div className="pt-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-2.5">
                Pilih Unit ({devices.length} tersedia)
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {quickPickDevices.map((d) => {
                  const isActive = d.imei === selectedImei;
                  return (
                    <button
                      key={d.imei}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onSelectImei(d.imei)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-accent-soft text-accent border-accent-line ring-1 ring-accent-line'
                          : 'bg-surface-subtle hover:bg-accent-soft/60 hover:text-accent hover:border-accent-line border-line text-ink'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${d.online ? 'bg-emerald-500' : 'bg-slate-400'}`}
                      />
                      <Truck className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                      <span>{d.trackerName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={onLoadTrack}
              disabled={!selectedImei || blockingLoading}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-control text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Navigation className="w-4 h-4" aria-hidden="true" />
              {selectedDevice
                ? `Tampilkan Tracking · ${selectedDevice.trackerName}`
                : 'Tampilkan Tracking'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // State 3: Rute kosong
  if (points.length === 0) {
    return (
      <div className="space-y-3">
        {needsLoad && selectedDevice && (
          <div className="rounded-control bg-accent-soft border border-accent-line px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-ink">
              Filter berubah ke <span className="font-bold">{selectedDevice.trackerName}</span> ({periodLabel}).
            </span>
            <button
              type="button"
              onClick={onLoadTrack}
              disabled={blockingLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
              Tampilkan Tracking
            </button>
          </div>
        )}
        <div className="rounded-card bg-surface border border-line p-8 text-center space-y-2 shadow-card">
          <Route className="w-8 h-8 text-ink-muted mx-auto" aria-hidden="true" />
          <div className="text-sm font-bold text-ink">
            Tidak ada jejak GPS untuk {trackData.device.trackerName} pada periode ini
          </div>
          <div className="text-xs text-ink-secondary">
            Periode {formatDateTime(trackData.range.from)} – {formatDateTime(trackData.range.to)}. Coba pilih
            rentang waktu lain (maks. {MAX_HISTORY_TRACK_HOURS} jam) atau unit yang aktif beroperasi.
          </div>
        </div>
      </div>
    );
  }

  const activePoint = points[Math.min(currentIndex, points.length - 1)];
  const summary = trackData.summary;

  return (
    <div className="space-y-4">
      {/* Banner pengingat saat unit/periode diganti tanpa auto-fetch */}
      {needsLoad && selectedDevice && (
        <div className="rounded-control bg-accent-soft border border-accent-line px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-ink">
            Filter berubah ke <span className="font-bold">{selectedDevice.trackerName}</span> ({periodLabel}) —
            klik tombol di samping untuk memuat rute baru.
          </span>
          <button
            type="button"
            onClick={onLoadTrack}
            disabled={blockingLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card transition-colors cursor-pointer"
          >
            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
            Tampilkan Tracking
          </button>
        </div>
      )}
      {/* Truncation Warning */}
      {summary.truncated && (
        <div className="rounded-control bg-warning-soft border border-warning-line px-3.5 py-2.5 flex items-center gap-2 text-xs text-warning">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            Data GPS pada periode ini sangat padat ({summary.rawRecords.toLocaleString('id-ID')} rekaman) dan
            dibatasi agar browser tetap responsif. Perkecil rentang waktu untuk melihat detail penuh.
          </span>
        </div>
      )}

      {/* 5 KPI Ringkasan Rute */}
      <div id="sec-history-kpi" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <div className="rounded-card bg-surface border border-line p-3.5 shadow-card">
          <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
            <span>Jarak Tempuh</span>
            <Route className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-ink">
            {summary.totalDistanceKm.toFixed(2)}{' '}
            <span className="text-xs font-semibold text-ink-muted">km</span>
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted font-mono tabular-nums truncate">
            {summary.simplified && summary.originalValidPoints
              ? `${summary.totalPoints.toLocaleString('id-ID')} titik peta · ${summary.rawRecords.toLocaleString('id-ID')} rekaman`
              : `${summary.totalPoints.toLocaleString('id-ID')} titik valid`}
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-3.5 shadow-card">
          <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
            <span>Durasi Berkendara</span>
            <Clock className="w-3.5 h-3.5 text-live" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-ink">
            {summary.drivingDuration}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted truncate">
            {trackData.device.trackerName}
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-3.5 shadow-card">
          <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
            <span>Durasi Berhenti</span>
            <ParkingCircle className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-ink">
            {summary.stoppedDuration}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted font-mono tabular-nums">
            {summary.stopCount} titik berhenti
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-3.5 shadow-card">
          <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
            <span>Kecepatan Maks</span>
            <Gauge className="w-3.5 h-3.5 text-sky-500" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-ink">
            {summary.maxSpeedKmh}{' '}
            <span className="text-xs font-semibold text-ink-muted">km/h</span>
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted font-mono tabular-nums">
            Rata-rata jalan: {summary.avgMovingSpeedKmh} km/h
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-3.5 shadow-card col-span-2 md:col-span-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
            <span>Alarm Safety di Rute</span>
            <ShieldAlert className="w-3.5 h-3.5 text-critical" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-ink">
            {summary.alarmCount}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted truncate">
            {categoryBreakdown || 'Tidak ada pelanggaran safety'}
          </div>
        </div>
      </div>

      {/* Peta Playback + Kontrol Deck */}
      <div
        id="sec-history-map"
        className="rounded-card bg-surface border border-line p-3.5 sm:p-4 space-y-3 shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Navigation className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-bold text-ink truncate">
              Route Playback · {trackData.device.trackerName}
            </h3>
            {trackData.device.primaryOwner && (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-surface-subtle border border-line text-ink-secondary">
                {trackData.device.primaryOwner}
              </span>
            )}
          </div>

          {/* Layer & Visual Toggles */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setColorBySpeed((v) => !v)}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                colorBySpeed
                  ? 'bg-accent-soft text-accent border-accent-line'
                  : 'bg-surface-subtle text-ink-secondary border-line hover:text-ink'
              }`}
            >
              {colorBySpeed ? 'Warna: Zona Kecepatan' : 'Warna: Solid'}
            </button>
            <button
              type="button"
              onClick={() => setShowStops((v) => !v)}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                showStops
                  ? 'bg-warning-soft text-warning border-warning-line'
                  : 'bg-surface-subtle text-ink-secondary border-line hover:text-ink'
              }`}
            >
              Stop ({stops.length})
            </button>
            <button
              type="button"
              onClick={() => setShowAlarms((v) => !v)}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                showAlarms
                  ? 'bg-critical-soft text-critical border-critical-line'
                  : 'bg-surface-subtle text-ink-secondary border-line hover:text-ink'
              }`}
            >
              Alarm ({alarmPins.length})
            </button>
            <button
              type="button"
              onClick={() => setFollowVehicle((v) => !v)}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                followVehicle
                  ? 'bg-live-soft text-live border-live-line'
                  : 'bg-surface-subtle text-ink-secondary border-line hover:text-ink'
              }`}
            >
              Ikuti Unit
            </button>
          </div>
        </div>

        <HistoryPlaybackMap
          unitName={trackData.device.trackerName}
          points={points}
          stops={stops}
          alarmPins={alarmPins}
          currentIndex={currentIndex}
          followVehicle={followVehicle}
          colorBySpeed={colorBySpeed}
          showStops={showStops}
          showAlarms={showAlarms}
          darkMode={darkMode}
          cartoDarkUrl={cartoDarkUrl}
          customMaps={customMaps}
          focusPointSignal={focusSignal}
          onSelectPointIndex={(idx) => jumpToPoint(idx, false)}
        />

        {/* Playback Control Bar */}
        <div className="rounded-control bg-surface-subtle border border-line p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Tombol Play/Pause/Step/Reset */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (!playing && currentIndex >= points.length - 1) {
                    setCurrentIndex(0);
                  }
                  setPlaying((p) => !p);
                }}
                aria-label={playing ? 'Jeda playback' : 'Putar playback'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card transition-colors cursor-pointer"
              >
                {playing ? (
                  <>
                    <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                    Jeda
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    Putar
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => jumpToPoint(currentIndex - 1, false)}
                disabled={currentIndex <= 0}
                title="Titik sebelumnya"
                aria-label="Titik sebelumnya"
                className="p-1.5 rounded-lg bg-surface border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => jumpToPoint(currentIndex + 1, false)}
                disabled={currentIndex >= points.length - 1}
                title="Titik berikutnya"
                aria-label="Titik berikutnya"
                className="p-1.5 rounded-lg bg-surface border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => jumpToPoint(0, true)}
                title="Ulang dari awal"
                aria-label="Ulang dari awal"
                className="p-1.5 rounded-lg bg-surface border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Kecepatan Playback */}
            <div className="inline-flex items-center gap-1 rounded-lg bg-surface border border-line p-0.5 text-[11px]">
              <span className="px-1.5 text-ink-muted font-semibold">Speed:</span>
              {PLAYBACK_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackSpeed(spd)}
                  className={`px-2 py-0.5 rounded-md font-mono font-bold transition-colors cursor-pointer ${
                    playbackSpeed === spd
                      ? 'bg-accent-solid text-white'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>

            <div className="text-[11px] font-mono tabular-nums text-ink-secondary">
              Titik <span className="font-bold text-ink">{currentIndex + 1}</span> /{' '}
              {points.length.toLocaleString('id-ID')}
            </div>
          </div>

          {/* Scrubber Slider */}
          <div className="space-y-1">
            <input
              type="range"
              min={0}
              max={Math.max(0, points.length - 1)}
              value={currentIndex}
              onChange={(e) => {
                setPlaying(false);
                setCurrentIndex(Number(e.target.value));
              }}
              aria-label="Timeline playback rute"
              className="w-full accent-sky-500 cursor-pointer h-1.5"
            />
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-ink-muted">
              <span>{formatDateTime(points[0].stopStartTime || points[0].occurredAt)}</span>
              <span className="font-bold text-accent">
                {formatDateTime(activePoint.occurredAt)}
              </span>
              <span>
                {formatDateTime(
                  points[points.length - 1].stopEndTime || points[points.length - 1].occurredAt
                )}
              </span>
            </div>
          </div>

          {/* Live Telemetry Readout pada Titik Aktif */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-line text-[11px]">
            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted">Kecepatan</div>
              <div className="font-mono font-bold tabular-nums text-ink mt-0.5">
                {activePoint.speedKmh} km/h
              </div>
            </div>

            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted">Status ACC</div>
              <div className="mt-0.5">
                {activePoint.accOn === true ? (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-live">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    ACC ON
                  </span>
                ) : activePoint.accOn === false ? (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-ink-secondary">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                    ACC OFF
                  </span>
                ) : (
                  <span className="font-mono text-ink-muted">-</span>
                )}
              </div>
            </div>

            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted">Jarak Akumulasi</div>
              <div className="font-mono font-bold tabular-nums text-ink mt-0.5">
                {activePoint.cumDistanceKm.toFixed(2)} km
              </div>
            </div>

            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted flex items-center gap-1">
                <Compass className="w-3 h-3" aria-hidden="true" /> Arah
              </div>
              <div className="font-mono font-bold tabular-nums text-ink mt-0.5">
                {activePoint.headingDeg}° ({headingToCompass(activePoint.headingDeg)})
              </div>
            </div>

            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted flex items-center gap-1">
                <Satellite className="w-3 h-3" aria-hidden="true" /> Satelit / HDOP
              </div>
              <div className="font-mono font-bold tabular-nums text-ink mt-0.5">
                {activePoint.satellites ?? '-'} sat
                {activePoint.hdop !== null ? ` · ${activePoint.hdop}` : ''}
              </div>
            </div>

            <div className="rounded-lg bg-surface border border-line px-2.5 py-1.5">
              <div className="text-[10px] text-ink-muted flex items-center justify-between">
                <span>Koordinat</span>
                <a
                  href={`https://www.google.com/maps?q=${activePoint.lat},${activePoint.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent hover:underline inline-flex items-center gap-0.5"
                >
                  Maps <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
              </div>
              <div className="font-mono font-semibold tabular-nums text-ink truncate mt-0.5">
                {activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Grafik Profil Kecepatan (Sinkron dengan Scrubber) */}
      <div
        id="sec-history-speed"
        className="rounded-card bg-surface border border-line p-4 shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-ink">Profil Kecepatan Sepanjang Rute</h3>
            <p className="text-[11px] text-ink-secondary">
              Klik titik pada grafik untuk langsung melompatkan posisi kendaraan di peta.
            </p>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-ink-secondary">
            Saat ini:{' '}
            <span className="font-bold text-accent">{activePoint.speedKmh} km/h</span> (
            {formatTimeOnly(activePoint.occurredAt)})
          </div>
        </div>

        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={speedChartData}
              margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  | { pointIndex?: number }
                  | undefined;
                if (typeof payload?.pointIndex === 'number') {
                  jumpToPoint(payload.pointIndex, true);
                }
              }}
            >
              <defs>
                <linearGradient id="historySpeedFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} />
              <XAxis
                dataKey="pointIndex"
                tickFormatter={(idx) => {
                  const pt = points[Number(idx)];
                  return pt ? formatTimeOnly(pt.occurredAt) : '';
                }}
                stroke={chartTheme.axisColor}
                tick={{ fontSize: 10 }}
                minTickGap={36}
              />
              <YAxis
                stroke={chartTheme.axisColor}
                tick={{ fontSize: 10 }}
                unit=" km/h"
                width={58}
              />
              <Tooltip
                contentStyle={chartTheme.tooltipStyle}
                labelStyle={chartTheme.tooltipLabelStyle}
                itemStyle={chartTheme.tooltipItemStyle}
                labelFormatter={(idx) => {
                  const pt = points[Number(idx)];
                  return pt ? formatDateTime(pt.occurredAt) : '';
                }}
                formatter={(val) => [`${val} km/h`, 'Kecepatan']}
              />
              <Area
                type="monotone"
                dataKey="speedKmh"
                stroke="#0ea5e9"
                strokeWidth={2}
                fill="url(#historySpeedFill)"
                isAnimationActive={false}
              />
              {activeChartX !== undefined && (
                <ReferenceLine
                  x={activeChartX}
                  stroke="#f43f5e"
                  strokeWidth={2}
                  strokeDasharray="3 3"
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Daftar Interaktif Titik Berhenti & Alarm Safety */}
      <div id="sec-history-events" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Daftar Titik Berhenti */}
        <div className="rounded-card bg-surface border border-line p-4 shadow-card flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line">
            <div className="flex items-center gap-2">
              <ParkingCircle className="w-4 h-4 text-warning" aria-hidden="true" />
              <h3 className="text-sm font-bold text-ink">
                Titik Berhenti / Parkir ({stops.length})
              </h3>
            </div>
            <span className="text-[11px] font-mono text-ink-muted">
              Total {summary.stoppedDuration}
            </span>
          </div>

          {stops.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-muted">
              Tidak ada segmen berhenti/parkir pada periode ini.
            </div>
          ) : (
            <div className="divide-y divide-line max-h-80 overflow-y-auto mt-1">
              {stops.map((st, idx) => {
                const isSelected = currentIndex === st.pointIndex;
                return (
                  <button
                    key={`${st.pointIndex}-${st.id ?? idx}`}
                    type="button"
                    onClick={() => jumpToPoint(st.pointIndex, true)}
                    className={`w-full text-left py-2.5 px-2 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                      isSelected ? 'bg-warning-soft' : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded bg-amber-500 text-slate-950 text-[10px] font-bold font-mono inline-flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-semibold font-mono tabular-nums text-ink">
                          {formatTimeOnly(st.startTime)} – {formatTimeOnly(st.endTime)}
                        </span>
                        {st.accOn !== null && (
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                              st.accOn
                                ? 'bg-live-soft text-live'
                                : 'bg-surface-subtle text-ink-muted'
                            }`}
                          >
                            {st.accOn ? 'ACC ON' : 'ACC OFF'}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] font-mono text-ink-muted">
                        <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {st.lat.toFixed(5)}, {st.lng.toFixed(5)}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-warning-soft text-warning border border-warning-line shrink-0">
                      {st.duration}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Daftar Alarm Safety di Rute */}
        <div className="rounded-card bg-surface border border-line p-4 shadow-card flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-critical" aria-hidden="true" />
              <h3 className="text-sm font-bold text-ink">
                Alarm Safety di Rute ({alarmPins.length})
              </h3>
            </div>
            <span className="text-[11px] text-ink-muted">DMS · ADAS · BSD · Overspeed</span>
          </div>

          {alarmPins.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-muted">
              Tidak ada alarm safety tercatat sepanjang rute ini.
            </div>
          ) : (
            <div className="divide-y divide-line max-h-80 overflow-y-auto mt-1">
              {alarmPins.map((pin, idx) => {
                const isSelected = currentIndex === pin.pointIndex;
                return (
                  <div
                    key={`${pin.alarmKey}-${idx}`}
                    className={`py-2.5 px-2 rounded-lg transition-colors flex items-center justify-between gap-2 ${
                      isSelected ? 'bg-accent-soft' : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => jumpToPoint(pin.pointIndex, true)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${severityAccentClass(pin.severity).bar}`}
                        />
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${categoryBadgeClass(pin.category)}`}
                        >
                          {pin.category}
                        </span>
                        <span className="text-xs font-semibold text-ink truncate">
                          {formatEventLabel(pin.eventName)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] font-mono tabular-nums text-ink-muted">
                        <span>{formatTimeOnly(pin.occurredAt)}</span>
                        <span>·</span>
                        <span>{pin.speedKmh} km/h</span>
                        {pin.media?.snapshotUrl && (
                          <>
                            <span>·</span>
                            <span className="text-accent font-sans font-semibold">Ada Media</span>
                          </>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        jumpToPoint(pin.pointIndex, true);
                        onInspectAlarm(alarmQueue[idx], alarmQueue);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-line hover:border-accent-line hover:text-accent text-ink-secondary transition-colors shrink-0 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      Detail
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
