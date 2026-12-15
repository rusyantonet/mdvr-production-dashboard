import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  FileSpreadsheet,
  Focus,
  Gauge,
  Navigation,
  ParkingCircle,
  RefreshCw,
  Route,
  Zap,
} from 'lucide-react';
import {
  CartesianGrid,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { TripDeviceRow, TripReportData } from '../../types';
import { formatDateTime } from '../../utils/format';
import type { ChartTheme } from './reportUtils';

type TripSortKey =
  | 'trackerName'
  | 'tripCount'
  | 'totalMileageKm'
  | 'drivingDurationSec'
  | 'parkingDurationSec'
  | 'avgSpeedKmh'
  | 'maxSpeedKmh';

type SafetySpeedZone = 'all' | 'safe' | 'normal' | 'high_speed';
type ChartScope = 'all' | 'high_speed' | 'top25';

interface TripReportCardProps {
  tripReport: TripReportData | null;
  error: string | null;
  exportUrl: string;
  selectedImei: string;
  chartTheme: ChartTheme;
  onRetry: () => void;
  onSelectImei: (imei: string) => void;
}

interface ScatterPoint {
  imei: string;
  name: string;
  groupName: string;
  color: string;
  drivingHours: number;
  drivingDuration: string;
  drivingDurationSec: number;
  totalMileageKm: number;
  displayMileageKm: number;
  isClamped: boolean;
  tripCount: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  effectiveSpeedKmh: number;
  zone: Exclude<SafetySpeedZone, 'all'>;
}

const GROUP_PALETTE = [
  '#10b981', // emerald
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a855f7', // purple
  '#f43f5e', // rose
  '#14b8a6', // teal
  '#fb923c', // orange
  '#6366f1', // indigo
];

const SPEED_REF_LINES = [
  { speed: 35, color: '#10b981', label: '35 km/h (Safe)' },
  { speed: 50, color: '#f43f5e', label: '50 km/h (High Speed)' },
] as const;

function formatMileage(km: number): string {
  return km.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatHumanDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s}d`;
}

function computeEffectiveSpeed(d: TripDeviceRow): number {
  if (d.drivingDurationSec > 0) {
    return Number((d.totalMileageKm / (d.drivingDurationSec / 3600)).toFixed(1));
  }
  return d.avgSpeedKmh;
}

function classifySafetyZone(speedKmh: number): Exclude<SafetySpeedZone, 'all'> {
  if (speedKmh >= 50) return 'high_speed';
  if (speedKmh > 35) return 'normal';
  return 'safe';
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.floor((sortedAsc.length - 1) * p))
  );
  return sortedAsc[idx];
}

function niceUpperBound(rawMax: number, minFloor: number): number {
  const target = Math.max(minFloor, rawMax * 1.15);
  const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
  const normalized = target / magnitude;
  let step = 1;
  if (normalized <= 1) step = 1;
  else if (normalized <= 2) step = 2;
  else if (normalized <= 2.5) step = 2.5;
  else if (normalized <= 5) step = 5;
  else step = 10;
  return Number((step * magnitude).toFixed(2));
}

function buildSpeedReferenceSegment(speedKmh: number, xMax: number, yMax: number) {
  if (xMax <= 0 || yMax <= 0) return null;
  const yAtXMax = speedKmh * xMax;
  if (yAtXMax <= yMax) {
    return [
      { x: 0, y: 0 },
      { x: Number(xMax.toFixed(2)), y: Number(yAtXMax.toFixed(2)) },
    ] as [{ x: number; y: number }, { x: number; y: number }];
  }
  const xAtYMax = yMax / speedKmh;
  if (xAtYMax < xMax * 0.03) return null;
  return [
    { x: 0, y: 0 },
    { x: Number(xAtYMax.toFixed(2)), y: Number(yMax.toFixed(2)) },
  ] as [{ x: number; y: number }, { x: number; y: number }];
}

function getSafetyZoneMeta(zone: Exclude<SafetySpeedZone, 'all'>): {
  label: string;
  badgeClass: string;
} {
  if (zone === 'safe') {
    return {
      label: 'Safe Driving (≤ 35 km/h)',
      badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    };
  }
  if (zone === 'normal') {
    return {
      label: 'Normal (35–50 km/h)',
      badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    };
  }
  return {
    label: 'High Speed (≥ 50 km/h — melebihi batas kecepatan)',
    badgeClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  };
}

export function TripReportCard({
  tripReport,
  error,
  exportUrl,
  selectedImei,
  chartTheme,
  onRetry,
  onSelectImei,
}: TripReportCardProps) {
  const [sortKey, setSortKey] = useState<TripSortKey>('totalMileageKm');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [safetyZoneFilter, setSafetyZoneFilter] = useState<SafetySpeedZone>('all');
  const [chartScope, setChartScope] = useState<ChartScope>('all');
  const [clampOutliers, setClampOutliers] = useState(false);

  const summary = tripReport?.summary;
  const devices = tripReport?.byDevice || [];
  const drivingDevices = useMemo(
    () => devices.filter((d) => d.tripCount > 0 || d.drivingDurationSec > 0),
    [devices]
  );

  const zoneCounts = useMemo(() => {
    let safe = 0;
    let normal = 0;
    let highSpeed = 0;
    for (const d of drivingDevices) {
      const z = classifySafetyZone(computeEffectiveSpeed(d));
      if (z === 'safe') safe += 1;
      else if (z === 'normal') normal += 1;
      else highSpeed += 1;
    }
    return { safe, normal, highSpeed };
  }, [drivingDevices]);

  const handleSort = (nextKey: TripSortKey) => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'trackerName' ? 'asc' : 'desc');
    }
  };

  const zoneFilteredDevices = useMemo<TripDeviceRow[]>(() => {
    if (safetyZoneFilter === 'all') return devices;
    return drivingDevices.filter(
      (d) => classifySafetyZone(computeEffectiveSpeed(d)) === safetyZoneFilter
    );
  }, [devices, drivingDevices, safetyZoneFilter]);

  const sortedDevices = useMemo<TripDeviceRow[]>(() => {
    const arr = [...zoneFilteredDevices];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'trackerName') {
        cmp = a.trackerName.localeCompare(b.trackerName);
      } else {
        cmp = (a[sortKey] ?? 0) - (b[sortKey] ?? 0);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [zoneFilteredDevices, sortKey, sortDir]);

  const scatterMeta = useMemo(() => {
    // 1. Terapkan scope tampilan grafik (hanya unit yang berkendara agar unit 0-trip tidak menumpuk di 0,0)
    const chartBase =
      safetyZoneFilter === 'all' ? drivingDevices : zoneFilteredDevices;
    let scoped = chartBase;
    if (chartScope === 'high_speed') {
      scoped = drivingDevices.filter(
        (d) => classifySafetyZone(computeEffectiveSpeed(d)) === 'high_speed'
      );
    } else if (chartScope === 'top25') {
      scoped = [...chartBase]
        .sort((a, b) => b.totalMileageKm - a.totalMileageKm)
        .slice(0, 25);
    }

    // 2. Deteksi outlier ekstrem pada sumbu Y agar 1 anomali GPS tidak menghimpit 99 unit normal
    const sortedMileages = scoped.map((d) => d.totalMileageKm).sort((a, b) => a - b);
    const maxMileageRaw = sortedMileages.length > 0 ? sortedMileages[sortedMileages.length - 1] : 0;
    const refPercentile =
      sortedMileages.length >= 10
        ? percentile(sortedMileages, 0.9)
        : percentile(sortedMileages, 0.75);
    const hasExtremeOutlier =
      sortedMileages.length >= 4 && refPercentile > 0 && maxMileageRaw > refPercentile * 2.5;

    const effectiveClamp = clampOutliers && hasExtremeOutlier;
    let maxHours = 0;
    for (const d of scoped) {
      const h = Number((d.drivingDurationSec / 3600).toFixed(2));
      if (h > maxHours) maxHours = h;
    }

    const xMax = niceUpperBound(maxHours, 1);
    const yMax = effectiveClamp
      ? niceUpperBound(refPercentile * 1.25, 50)
      : niceUpperBound(maxMileageRaw, 50);

    // 3. Kelompokkan berdasarkan warna (Akun Pemilik / Jenis Armada)
    // Urutkan dari tripCount terbesar ke terkecil agar bubble besar digambar di belakang (anti-overlap)
    const groupColorMap = new Map<string, string>();
    const groupPointsMap = new Map<string, ScatterPoint[]>();
    let clampedCount = 0;

    for (const d of devices) {
      const g = d.primaryOwner || d.trackerType || 'Armada';
      if (!groupColorMap.has(g)) {
        groupColorMap.set(g, GROUP_PALETTE[groupColorMap.size % GROUP_PALETTE.length]);
      }
    }

    for (const d of scoped) {
      const groupName = d.primaryOwner || d.trackerType || 'Armada';
      const color = groupColorMap.get(groupName) || GROUP_PALETTE[0];
      const drivingHours = Number((d.drivingDurationSec / 3600).toFixed(2));
      const effectiveSpeedKmh = computeEffectiveSpeed(d);
      const zone = classifySafetyZone(effectiveSpeedKmh);
      const isClamped = effectiveClamp && d.totalMileageKm > yMax;
      if (isClamped) clampedCount += 1;

      const pt: ScatterPoint = {
        imei: d.imei,
        name: d.trackerName,
        groupName,
        color,
        drivingHours,
        drivingDuration: d.drivingDuration,
        drivingDurationSec: d.drivingDurationSec,
        totalMileageKm: d.totalMileageKm,
        displayMileageKm: isClamped ? yMax : d.totalMileageKm,
        isClamped,
        tripCount: d.tripCount,
        avgSpeedKmh: d.avgSpeedKmh,
        maxSpeedKmh: d.maxSpeedKmh,
        effectiveSpeedKmh,
        zone,
      };
      const arr = groupPointsMap.get(groupName) || [];
      arr.push(pt);
      groupPointsMap.set(groupName, arr);
    }

    const groups = Array.from(groupPointsMap.entries()).map(([groupName, points]) => ({
      groupName,
      color: groupColorMap.get(groupName) || GROUP_PALETTE[0],
      // Render bubble besar lebih dulu (belakang), bubble kecil di depan agar selalu bisa diklik/hover
      points: points.sort((a, b) => b.tripCount - a.tripCount),
    }));

    const referenceLines = SPEED_REF_LINES.map((ref) => ({
      ...ref,
      segment: buildSpeedReferenceSegment(ref.speed, xMax, yMax),
    })).filter(
      (r): r is typeof r & { segment: [{ x: number; y: number }, { x: number; y: number }] } =>
        Boolean(r.segment)
    );

    const hasOwnerGroups = drivingDevices.some((d) => Boolean(d.primaryOwner));
    const visiblePoints = scoped.length;
    const denseMode = visiblePoints > 30;

    return {
      groups,
      xMax,
      yMax,
      referenceLines,
      visiblePoints,
      totalPoints: drivingDevices.length,
      denseMode,
      hasExtremeOutlier,
      effectiveClamp,
      clampedCount,
      groupLegendTitle: hasOwnerGroups ? 'Akun Pemilik / Tim' : 'Jenis Armada',
    };
  }, [drivingDevices, zoneFilteredDevices, safetyZoneFilter, chartScope, clampOutliers]);

  const renderSortIcon = (key: TripSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 opacity-40 inline ml-1" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-sky-500 inline ml-1" />
    ) : (
      <ArrowUp className="w-3 h-3 text-sky-500 inline ml-1" />
    );
  };

  if (error) {
    return (
      <div className="rounded-card bg-critical-soft border border-critical-line p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 text-sm text-critical">
          <AlertTriangle className="w-5 h-5 text-critical shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-bold">Gagal memuat Trip Report</div>
            <div className="text-xs opacity-90 mt-0.5">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-critical-solid hover:opacity-90 text-white transition-opacity cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Coba Lagi
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header khusus saat Print / Export PDF */}
      {tripReport && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-2">
          <div className="text-lg font-extrabold text-slate-900">
            MineSafeDrive — Trip Report Armada
          </div>
          <div className="text-xs text-slate-600 font-mono mt-0.5">
            Periode: {formatDateTime(tripReport.range.from)} — {formatDateTime(tripReport.range.to)}
          </div>
        </div>
      )}

      {/* 6 Kartu KPI Ringkasan Trip Report */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Trip Count</span>
            <Route className="w-4 h-4 text-accent" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink mt-1.5">
            {(summary?.tripCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">
            {summary?.deviceCount ?? 0} unit berkendara
            {(summary?.parkedOnlyCount ?? 0) > 0
              ? ` · ${summary?.parkedOnlyCount} parkir (0 trip)`
              : ''}
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Total Mileage</span>
            <Navigation className="w-4 h-4 text-live" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-live mt-1.5">
            {formatMileage(summary?.totalMileageKm ?? 0)}
            <span className="text-xs font-sans font-semibold text-ink-muted ml-1">km</span>
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Akumulasi jarak tempuh</div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Driving Duration</span>
            <Clock className="w-4 h-4 text-violet-500" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink mt-1.5">
            {summary?.drivingDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">
            {formatHumanDuration(summary?.drivingDurationSec ?? 0)} total operasional
          </div>
        </div>

        <div
          title="Estimasi waktu parkir / non-driving (Durasi Periode − Driving Duration) mencakup unit berkendara & unit aktif (online / sempat terlihat di periode) dengan 0 trip"
          className="rounded-card bg-surface border border-line p-4 shadow-card"
        >
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Parking Time</span>
            <ParkingCircle className="w-4 h-4 text-warning" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-warning mt-1.5">
            {summary?.parkingDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">
            {formatHumanDuration(summary?.parkingDurationSec ?? 0)} · Utilisasi{' '}
            <span className="font-mono font-semibold text-ink">
              {(summary?.utilizationPct ?? 0).toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Average Speed</span>
            <Gauge className="w-4 h-4 text-sky-500" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink mt-1.5">
            {(summary?.avgSpeedKmh ?? 0).toFixed(2)}
            <span className="text-xs font-sans font-semibold text-ink-muted ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Rata-rata kecepatan armada</div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Max Speed</span>
            <Zap className="w-4 h-4 text-critical" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-critical mt-1.5">
            {(summary?.maxSpeedKmh ?? 0).toFixed(1)}
            <span className="text-xs font-sans font-semibold text-ink-muted ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Kecepatan puncak tercatat</div>
        </div>
      </div>

      {/* Scatter Plot / Bubble Chart: Perbandingan Jarak Tempuh (km) & Durasi Mengemudi (jam) */}
      {scatterMeta.totalPoints > 0 && (
        <div className="rounded-card bg-surface border border-line p-5 space-y-3 shadow-card">
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div>
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <Navigation className="w-4 h-4 text-live" aria-hidden="true" />
                Perbandingan Jarak Tempuh (km) dan Durasi Mengemudi
              </h3>
              <p className="text-xs text-ink-secondary mt-0.5">
                Bubble chart keselamatan kecepatan armada · Sumbu X: Durasi (jam), Sumbu Y: Jarak
                (km), Ukuran bubble: Jumlah Trip, Warna: {scatterMeta.groupLegendTitle}
              </p>
            </div>

            {/* Kontrol Skala 100+ Unit: Scope Grafik + Anti-Distorsi Outlier */}
            <div className="no-print flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line text-[11px]">
                {(
                  [
                    ['all', `Semua (${zoneFilteredDevices.length})`],
                    ['high_speed', `High Speed ≥50 (${zoneCounts.highSpeed})`],
                    ['top25', 'Top 25'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={chartScope === k}
                    onClick={() => {
                      setChartScope(k);
                      if (k === 'high_speed') setSafetyZoneFilter('all');
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                      chartScope === k
                        ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                        : 'text-ink-secondary hover:text-ink border border-transparent'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {scatterMeta.hasExtremeOutlier && (
                <button
                  type="button"
                  aria-pressed={scatterMeta.effectiveClamp}
                  onClick={() => setClampOutliers((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    scatterMeta.effectiveClamp
                      ? 'bg-accent-soft border-accent-line text-accent'
                      : 'bg-surface-subtle border-line text-ink-secondary hover:border-accent-line hover:text-ink'
                  }`}
                  title="Potong skala Y pada persentil atas agar 1 anomali jarak ekstrem tidak menghimpit unit normal"
                >
                  <Focus className="w-3.5 h-3.5" aria-hidden="true" />
                  {scatterMeta.effectiveClamp ? 'Skala: Fokus Normal' : 'Fokus Armada Normal'}
                </button>
              )}
            </div>
          </div>

          {/* 3 Pill Zona Kecepatan Keselamatan Tambang + Legenda Garis Batas */}
          <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setChartScope('all');
                  setSafetyZoneFilter((f) => (f === 'safe' ? 'all' : 'safe'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer ${
                  safetyZoneFilter === 'safe'
                    ? 'bg-emerald-500/20 border-emerald-500 text-emerald-700 dark:text-emerald-200 ring-1 ring-emerald-500/40'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Safe Driving (≤35 km/h): <b className="font-mono">{zoneCounts.safe}</b>
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartScope('all');
                  setSafetyZoneFilter((f) => (f === 'normal' ? 'all' : 'normal'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer ${
                  safetyZoneFilter === 'normal'
                    ? 'bg-sky-500/20 border-sky-500 text-sky-700 dark:text-sky-200 ring-1 ring-sky-500/40'
                    : 'bg-sky-500/10 border-sky-500/25 text-sky-700 dark:text-sky-300 hover:bg-sky-500/15'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-sky-500" />
                Normal (35–50 km/h): <b className="font-mono">{zoneCounts.normal}</b>
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartScope('all');
                  setSafetyZoneFilter((f) => (f === 'high_speed' ? 'all' : 'high_speed'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer ${
                  safetyZoneFilter === 'high_speed'
                    ? 'bg-rose-500/20 border-rose-500 text-rose-700 dark:text-rose-200 ring-1 ring-rose-500/40'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                High Speed (≥50 km/h): <b className="font-mono">{zoneCounts.highSpeed}</b>
              </button>
              {safetyZoneFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSafetyZoneFilter('all')}
                  className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline px-1 cursor-pointer"
                >
                  Tampilkan Semua
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              {SPEED_REF_LINES.map((ref) => (
                <span
                  key={ref.speed}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-ink-secondary font-mono"
                >
                  <span
                    className="inline-block w-3.5 border-t-2 border-dashed"
                    style={{ borderColor: ref.color }}
                  />
                  {ref.label}
                </span>
              ))}
            </div>
          </div>

          <div className="h-80">
            {scatterMeta.visiblePoints === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-ink-muted">
                Tidak ada unit pada zona kecepatan / cakupan grafik ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 18, right: 26, bottom: 20, left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} />
                  <XAxis
                    type="number"
                    dataKey="drivingHours"
                    name="Durasi Mengemudi"
                    unit=" jam"
                    domain={[0, scatterMeta.xMax]}
                    tick={{ fill: chartTheme.axisColor, fontSize: 11 }}
                    label={{
                      value: 'Durasi Mengemudi (jam)',
                      position: 'insideBottom',
                      offset: -12,
                      fill: chartTheme.axisColor,
                      fontSize: 11,
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="displayMileageKm"
                    name="Total Jarak"
                    unit=" km"
                    domain={[0, scatterMeta.yMax]}
                    tick={{ fill: chartTheme.axisColor, fontSize: 11 }}
                    width={68}
                  />
                  <ZAxis
                    type="number"
                    dataKey="tripCount"
                    range={scatterMeta.denseMode ? [55, 280] : [110, 540]}
                    name="Jumlah Trip"
                  />

                  {/* Garis Diagonal Referensi Batas Kecepatan Tambang (35 & 50 km/h) */}
                  {scatterMeta.referenceLines.map((ref) => (
                    <ReferenceLine
                      key={ref.speed}
                      segment={ref.segment}
                      stroke={ref.color}
                      strokeWidth={1.5}
                      strokeDasharray="5 4"
                      strokeOpacity={0.75}
                      ifOverflow="extendDomain"
                      label={{
                        value: ref.label,
                        position: 'insideTopRight',
                        fill: ref.color,
                        fontSize: 10,
                        fontWeight: 700,
                      }}
                    />
                  ))}

                  <Tooltip
                    cursor={{ strokeDasharray: '3 3', stroke: chartTheme.axisColor }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0]?.payload as ScatterPoint | undefined;
                      if (!pt) return null;
                      const zoneMeta = getSafetyZoneMeta(pt.zone);
                      return (
                        <div
                          style={chartTheme.tooltipStyle}
                          className="p-3 border space-y-1.5 min-w-[235px]"
                        >
                          <div className="flex items-center justify-between gap-2 border-b border-slate-200/30 dark:border-slate-700/80 pb-1.5">
                            <span className="font-extrabold text-xs flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: pt.color }}
                              />
                              {pt.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 text-sky-400">
                              {pt.groupName}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
                            <span className="opacity-75 font-sans">Total Jarak:</span>
                            <span className="text-right font-bold text-emerald-400">
                              {formatMileage(pt.totalMileageKm)} km
                            </span>
                            <span className="opacity-75 font-sans">Durasi Mengemudi:</span>
                            <span className="text-right font-semibold">
                              {pt.drivingDuration} ({pt.drivingHours} jam)
                            </span>
                            <span className="opacity-75 font-sans">Jumlah Trip:</span>
                            <span className="text-right font-bold">
                              {pt.tripCount.toLocaleString('id-ID')} trip
                            </span>
                            <span className="opacity-75 font-sans">Avg Speed:</span>
                            <span className="text-right">{pt.avgSpeedKmh.toFixed(2)} km/h</span>
                            <span className="opacity-75 font-sans">Max Speed:</span>
                            <span className="text-right text-rose-400 font-semibold">
                              {pt.maxSpeedKmh.toFixed(1)} km/h
                            </span>
                          </div>
                          {pt.isClamped && (
                            <div className="text-[10px] text-sky-400 font-medium">
                              *Posisi Y dipotong di batas atas grafik (jarak asli:{' '}
                              {formatMileage(pt.totalMileageKm)} km)
                            </div>
                          )}
                          <div
                            className={`mt-1 px-2 py-1 rounded-md border text-[10px] font-semibold ${zoneMeta.badgeClass}`}
                          >
                            {zoneMeta.label}
                          </div>
                        </div>
                      );
                    }}
                  />

                  <Legend wrapperStyle={{ ...chartTheme.legendStyle, paddingTop: 10 }} />

                  {scatterMeta.groups.map((grp) => (
                    <Scatter
                      key={grp.groupName}
                      name={grp.groupName}
                      data={grp.points}
                      fill={grp.color}
                      fillOpacity={scatterMeta.denseMode ? 0.62 : 0.78}
                      stroke={grp.color}
                      strokeWidth={1.5}
                      onClick={(point: ScatterPoint) => {
                        if (point?.imei) {
                          onSelectImei(selectedImei === point.imei ? '' : point.imei);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      {scatterMeta.visiblePoints <= 25 && (
                        <LabelList
                          dataKey="name"
                          position="top"
                          offset={6}
                          style={{
                            fill: chartTheme.axisColor,
                            fontSize: 10,
                            fontWeight: 600,
                            pointerEvents: 'none',
                          }}
                        />
                      )}
                    </Scatter>
                  ))}
                </ScatterChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line text-[11px] text-ink-secondary">
            <span>
              <b className="text-live">≤ 35 km/h:</b> Safe Driving ·{' '}
              <b className="text-accent">35–50 km/h:</b> Normal ·{' '}
              <b className="text-critical">≥ 50 km/h:</b> High Speed
              (batas kecepatan tambang)
              {scatterMeta.effectiveClamp && scatterMeta.clampedCount > 0
                ? ` · ${scatterMeta.clampedCount} outlier ekstrem ditandai di tepi atas`
                : ''}
            </span>
            <span className="text-[10px] text-ink-muted">
              Menampilkan {scatterMeta.visiblePoints} dari {scatterMeta.totalPoints} unit · klik
              titik untuk filter unit
            </span>
          </div>
        </div>
      )}

      {/* Tabel Trip Report per Unit */}
      <div
        id="sec-trip-table"
        className="rounded-card bg-surface border border-line overflow-hidden shadow-card"
      >
        <div className="p-4 border-b border-line flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <Route className="w-4 h-4 text-accent" aria-hidden="true" />
              Trip Report per Unit ({sortedDevices.length}
              {safetyZoneFilter !== 'all' ? ` dari ${devices.length}` : ''} Unit)
            </h3>
            <p className="text-xs text-ink-secondary">
              Ringkasan perjalanan armada: Trip Count, Total Mileage (km), Driving Duration,
              Parking Time, Average Speed, dan Max Speed.
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-card transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Export Trip CSV
          </a>
        </div>

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-surface-subtle text-ink-muted uppercase text-[10px] border-b border-line">
              <tr>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('trackerName')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Unit {renderSortIcon('trackerName')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('tripCount')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Trip Count {renderSortIcon('tripCount')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('totalMileageKm')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Total Mileage (km) {renderSortIcon('totalMileageKm')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('drivingDurationSec')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Driving Duration {renderSortIcon('drivingDurationSec')}
                  </button>
                </th>
                <th
                  className="px-4 py-3 text-right"
                  title="Estimasi waktu parkir / non-driving (Durasi Periode − Driving Duration)"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('parkingDurationSec')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Parking Time {renderSortIcon('parkingDurationSec')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('avgSpeedKmh')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Average Speed {renderSortIcon('avgSpeedKmh')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('maxSpeedKmh')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Max Speed {renderSortIcon('maxSpeedKmh')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/80">
              {sortedDevices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-muted">
                    Tidak ada aktivitas perjalanan (trip) tercatat pada periode dan filter ini.
                  </td>
                </tr>
              ) : (
                sortedDevices.map((row) => {
                  const rowKey = row.imei || row.trackerName;
                  const isFilteredUnit = Boolean(row.imei && selectedImei === row.imei);

                  return (
                    <tr
                      key={rowKey}
                      onClick={() => row.imei && onSelectImei(isFilteredUnit ? '' : row.imei)}
                      className={`transition-colors ${row.imei ? 'cursor-pointer' : ''} ${
                        isFilteredUnit
                          ? 'bg-accent-soft'
                          : 'hover:bg-surface-subtle'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-ink flex items-center gap-1.5 flex-wrap">
                          <span>{row.trackerName}</span>
                          {row.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-accent-soft text-accent border border-accent-line">
                              {row.primaryOwner}
                            </span>
                          )}
                          {row.tripCount === 0 && row.drivingDurationSec === 0 && (
                            row.online ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-warning-soft text-warning border border-warning-line">
                                Online · Parkir
                              </span>
                            ) : (
                              <span
                                title="Unit sempat aktif/terlihat pada periode laporan, saat ini offline (blank spot)"
                                className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-surface-subtle text-ink-secondary border border-line"
                              >
                                Parkir · Blank Spot
                              </span>
                            )
                          )}
                          {isFilteredUnit && (
                            <span className="no-print text-[10px] font-medium text-accent">
                              (Terpilih — klik untuk reset)
                            </span>
                          )}
                        </div>
                        {row.imei && (
                          <div className="text-[10px] font-mono text-ink-muted">
                            IMEI {row.imei}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-ink">
                        {row.tripCount.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-live">
                        {formatMileage(row.totalMileageKm)} km
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                        <div>{row.drivingDuration}</div>
                        <div className="text-[10px] text-ink-muted font-sans">
                          {formatHumanDuration(row.drivingDurationSec)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-warning">
                        <div>{row.parkingDuration ?? '00:00:00'}</div>
                        <div className="text-[10px] text-ink-muted font-sans">
                          {formatHumanDuration(row.parkingDurationSec ?? 0)} ·{' '}
                          {(row.utilizationPct ?? 0).toFixed(1)}% aktif
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                        {row.avgSpeedKmh.toFixed(2)} km/h
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-critical">
                        {row.maxSpeedKmh.toFixed(1)} km/h
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {sortedDevices.length > 0 && summary && (
              <tfoot className="bg-surface-subtle font-bold border-t-2 border-line text-ink">
                <tr>
                  <td className="px-4 py-3">
                    Total Armada ({devices.length} unit
                    {(summary.parkedOnlyCount ?? 0) > 0
                      ? ` · ${summary.deviceCount} bergerak, ${summary.parkedOnlyCount} parkir`
                      : ' aktif'}
                    )
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.tripCount.toLocaleString('id-ID')}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-live">
                    {formatMileage(summary.totalMileageKm)} km
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.drivingDuration}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-warning">
                    {summary.parkingDuration ?? '00:00:00'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.avgSpeedKmh.toFixed(2)} km/h
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-critical">
                    {summary.maxSpeedKmh.toFixed(1)} km/h
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
