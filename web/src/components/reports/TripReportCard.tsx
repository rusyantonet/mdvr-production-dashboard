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

  const zoneCounts = useMemo(() => {
    let safe = 0;
    let normal = 0;
    let highSpeed = 0;
    for (const d of devices) {
      const z = classifySafetyZone(computeEffectiveSpeed(d));
      if (z === 'safe') safe += 1;
      else if (z === 'normal') normal += 1;
      else highSpeed += 1;
    }
    return { safe, normal, highSpeed };
  }, [devices]);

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
    return devices.filter((d) => classifySafetyZone(computeEffectiveSpeed(d)) === safetyZoneFilter);
  }, [devices, safetyZoneFilter]);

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
    // 1. Terapkan scope tampilan grafik (memudahkan keterbacaan pada skala 100+ unit)
    let scoped = zoneFilteredDevices;
    if (chartScope === 'high_speed') {
      scoped = devices.filter((d) => classifySafetyZone(computeEffectiveSpeed(d)) === 'high_speed');
    } else if (chartScope === 'top25') {
      scoped = [...zoneFilteredDevices]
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

    const hasOwnerGroups = devices.some((d) => Boolean(d.primaryOwner));
    const visiblePoints = scoped.length;
    const denseMode = visiblePoints > 30;

    return {
      groups,
      xMax,
      yMax,
      referenceLines,
      visiblePoints,
      totalPoints: devices.length,
      denseMode,
      hasExtremeOutlier,
      effectiveClamp,
      clampedCount,
      groupLegendTitle: hasOwnerGroups ? 'Akun Pemilik / Tim' : 'Jenis Armada',
    };
  }, [devices, zoneFilteredDevices, chartScope, clampOutliers]);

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
      <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 text-sm text-rose-700 dark:text-rose-200">
          <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Gagal memuat Trip Report</div>
            <div className="text-xs opacity-90 mt-0.5">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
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

      {/* 5 Kartu KPI Ringkasan Trip Report */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Trip Count</span>
            <Route className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {(summary?.tripCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary?.deviceCount ?? 0} unit aktif berkendara
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Mileage</span>
            <Navigation className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatMileage(summary?.totalMileageKm ?? 0)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Akumulasi jarak tempuh</div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Driving Duration</span>
            <Clock className="w-4 h-4 text-violet-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {summary?.drivingDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {formatHumanDuration(summary?.drivingDurationSec ?? 0)} total operasional
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Average Speed</span>
            <Gauge className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {(summary?.avgSpeedKmh ?? 0).toFixed(2)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Rata-rata kecepatan armada</div>
        </div>

        <div className="col-span-2 md:col-span-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Max Speed</span>
            <Zap className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1.5">
            {(summary?.maxSpeedKmh ?? 0).toFixed(1)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Kecepatan puncak tercatat</div>
        </div>
      </div>

      {/* Scatter Plot / Bubble Chart: Perbandingan Jarak Tempuh (km) & Durasi Mengemudi (jam) */}
      {scatterMeta.totalPoints > 0 && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Navigation className="w-4 h-4 text-emerald-500" />
                Perbandingan Jarak Tempuh (km) dan Durasi Mengemudi
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Bubble chart keselamatan kecepatan armada · Sumbu X: Durasi (jam), Sumbu Y: Jarak
                (km), Ukuran bubble: Jumlah Trip, Warna: {scatterMeta.groupLegendTitle}
              </p>
            </div>

            {/* Kontrol Skala 100+ Unit: Scope Grafik + Anti-Distorsi Outlier */}
            <div className="no-print flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-[11px]">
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
                    onClick={() => {
                      setChartScope(k);
                      if (k === 'high_speed') setSafetyZoneFilter('all');
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                      chartScope === k
                        ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {scatterMeta.hasExtremeOutlier && (
                <button
                  type="button"
                  onClick={() => setClampOutliers((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    scatterMeta.effectiveClamp
                      ? 'bg-sky-500/15 border-sky-500/45 text-sky-700 dark:text-sky-300'
                      : 'bg-slate-100 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500/40'
                  }`}
                  title="Potong skala Y pada persentil atas agar 1 anomali jarak ekstrem tidak menghimpit unit normal"
                >
                  <Focus className="w-3.5 h-3.5" />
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
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-mono"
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
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              <b className="text-emerald-600 dark:text-emerald-400">≤ 35 km/h:</b> Safe Driving ·{' '}
              <b className="text-sky-600 dark:text-sky-400">35–50 km/h:</b> Normal ·{' '}
              <b className="text-rose-600 dark:text-rose-400">≥ 50 km/h:</b> High Speed
              (batas kecepatan tambang)
              {scatterMeta.effectiveClamp && scatterMeta.clampedCount > 0
                ? ` · ${scatterMeta.clampedCount} outlier ekstrem ditandai di tepi atas`
                : ''}
            </span>
            <span className="text-[10px] opacity-80">
              Menampilkan {scatterMeta.visiblePoints} dari {scatterMeta.totalPoints} unit · klik
              titik untuk filter unit
            </span>
          </div>
        </div>
      )}

      {/* Tabel Trip Report per Unit */}
      <div
        id="sec-trip-table"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Route className="w-4 h-4 text-sky-500" />
              Trip Report per Unit ({sortedDevices.length}
              {safetyZoneFilter !== 'all' ? ` dari ${devices.length}` : ''} Unit)
            </h3>
            <p className="text-xs text-slate-500">
              Ringkasan perjalanan armada: Trip Count, Total Mileage (km), Driving Duration, Average
              Speed, dan Max Speed.
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Trip CSV
          </a>
        </div>

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 text-slate-500 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('trackerName')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Unit {renderSortIcon('trackerName')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('tripCount')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Trip Count {renderSortIcon('tripCount')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('totalMileageKm')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Total Mileage (km) {renderSortIcon('totalMileageKm')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('drivingDurationSec')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Driving Duration {renderSortIcon('drivingDurationSec')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('avgSpeedKmh')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Average Speed {renderSortIcon('avgSpeedKmh')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('maxSpeedKmh')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Max Speed {renderSortIcon('maxSpeedKmh')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedDevices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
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
                      className={`transition ${row.imei ? 'cursor-pointer' : ''} ${
                        isFilteredUnit
                          ? 'bg-sky-500/10 dark:bg-sky-500/15'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>{row.trackerName}</span>
                          {row.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                              {row.primaryOwner}
                            </span>
                          )}
                          {isFilteredUnit && (
                            <span className="no-print text-[10px] font-medium text-sky-600 dark:text-sky-400">
                              (Terpilih — klik untuk reset)
                            </span>
                          )}
                        </div>
                        {row.imei && (
                          <div className="text-[10px] font-mono text-slate-400">
                            IMEI {row.imei}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {row.tripCount.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                        {formatMileage(row.totalMileageKm)} km
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        <div>{row.drivingDuration}</div>
                        <div className="text-[10px] text-slate-400 font-sans">
                          {formatHumanDuration(row.drivingDurationSec)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {row.avgSpeedKmh.toFixed(2)} km/h
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                        {row.maxSpeedKmh.toFixed(1)} km/h
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {sortedDevices.length > 0 && summary && (
              <tfoot className="bg-slate-50 dark:bg-slate-950 font-bold border-t-2 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
                <tr>
                  <td className="px-4 py-3">
                    Total Armada ({summary.deviceCount} unit aktif)
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.tripCount.toLocaleString('id-ID')}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatMileage(summary.totalMileageKm)} km
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.drivingDuration}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.avgSpeedKmh.toFixed(2)} km/h
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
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
