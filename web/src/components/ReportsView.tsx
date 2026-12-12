import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Flame,
  Gauge,
  Moon,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Target,
  TrendingUp,
  Truck,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import { AppLoader, FullScreenLoader } from './AppLoader';
import { DateTimeRangePicker } from './DateTimeRangePicker';
import type {
  AlarmListResponse,
  AlarmRecord,
  AlarmSeverity,
  AlarmStatus,
  AlarmValidationFilter,
  FleetDevice,
  ReportSummary,
} from '../types';
import {
  ALARM_CATEGORIES,
  formatDateTime,
  formatEventLabel,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../utils/format';

interface ReportsViewProps {
  devices: FleetDevice[];
  darkMode: boolean;
  refreshToken: number;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
}

type RangePreset = 'today' | '24h' | '3d' | '7d' | '14d' | '30d' | 'custom';

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function computeRange(preset: RangePreset, customFrom: string, customTo: string) {
  const now = new Date();
  if (preset === 'custom') {
    const fDate = customFrom ? new Date(customFrom) : null;
    const tDate = customTo ? new Date(customTo) : null;
    const fromValid = fDate && !Number.isNaN(fDate.getTime()) ? fDate : null;
    const toValid = tDate && !Number.isNaN(tDate.getTime()) ? tDate : null;
    const invalidOrder = Boolean(fromValid && toValid && fromValid.getTime() > toValid.getTime());
    return {
      from: fromValid ? fromValid.toISOString() : undefined,
      to: toValid ? toValid.toISOString() : undefined,
      invalidOrder,
    };
  }
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.toISOString(), to: now.toISOString(), invalidOrder: false };
  }
  const hoursMap = { '24h': 24, '3d': 72, '7d': 168, '14d': 336, '30d': 720 };
  const start = new Date(now.getTime() - hoursMap[preset] * 3600 * 1000);
  return { from: start.toISOString(), to: now.toISOString(), invalidOrder: false };
}

function formatDayShort(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}

function formatBucketLabel(bucket: string, granularity: 'hour' | 'day'): string {
  if (granularity === 'hour') {
    const d = new Date(bucket);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
  }
  return bucket;
}

const BAR_COLORS: Record<string, string> = {
  critical: '#ef4444',
  high: '#f97316',
  medium: '#eab308',
  low: '#38bdf8',
};

function heatmapCellClass(intensity: number, count: number): string {
  if (count === 0) {
    return 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 border-slate-200 dark:border-slate-800';
  }
  if (intensity >= 0.75) {
    return 'bg-red-600 text-white border-red-500 shadow-sm shadow-red-600/30';
  }
  if (intensity >= 0.5) {
    return 'bg-orange-500 text-white border-orange-400';
  }
  if (intensity >= 0.25) {
    return 'bg-amber-400/90 text-slate-950 border-amber-400';
  }
  return 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/35';
}

export function ReportsView({ devices, darkMode, refreshToken, onInspectAlarm }: ReportsViewProps) {
  const [preset, setPreset] = useState<RangePreset>('24h');
  const [appliedPreset, setAppliedPreset] = useState<RangePreset>('24h');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedCustomFrom, setAppliedCustomFrom] = useState('');
  const [appliedCustomTo, setAppliedCustomTo] = useState('');
  const [manualFetchSeq, setManualFetchSeq] = useState(0);
  const [imei, setImei] = useState('');
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState<'' | AlarmSeverity>('');
  const [validation, setValidation] = useState<AlarmValidationFilter>('');
  const [eventCode, setEventCode] = useState('');
  const [status, setStatus] = useState<'' | AlarmStatus>('');
  const [page, setPage] = useState(1);

  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [eventOptions, setEventOptions] = useState<ReportSummary['byEvent']>([]);
  const [tableData, setTableData] = useState<AlarmListResponse | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [activeBlockingCount, setActiveBlockingCount] = useState(0);
  const [activeSilentCount, setActiveSilentCount] = useState(0);
  const [dailyLineMode, setDailyLineMode] = useState<'overview' | 'category'>('overview');
  const [speedChartMode, setSpeedChartMode] = useState<'unit' | 'daily'>('unit');
  const lastRefreshTokenRef = useRef(refreshToken);
  const blockingCountRef = useRef(0);
  const requestSeqRef = useRef(0);

  const blockingLoading = activeBlockingCount > 0;
  const loading = blockingLoading || activeSilentCount > 0;

  const loadReport = useCallback(
    async (silent = false) => {
      const r = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
      if (r.invalidOrder) {
        setRangeError('Tanggal "Dari" tidak boleh lebih besar dari tanggal "Sampai".');
        return;
      }
      setRangeError(null);
      const seq = ++requestSeqRef.current;

      if (silent) {
        setActiveSilentCount((c) => c + 1);
      } else {
        blockingCountRef.current += 1;
        setActiveBlockingCount(blockingCountRef.current);
      }

      try {
        const [sumRes, listRes] = await Promise.all([
          api.getReportSummary({
            from: r.from,
            to: r.to,
            imei: imei || undefined,
            eventCode: eventCode || undefined,
            category: category || undefined,
            severity: severity || undefined,
            validation: validation || undefined,
            status: status || undefined,
          }),
          api.getAlarms({
            from: r.from,
            to: r.to,
            imei: imei || undefined,
            category: category || undefined,
            severity: severity || undefined,
            validation: validation || undefined,
            eventCode: eventCode || undefined,
            status: status || undefined,
            page,
            limit: 20,
          }),
        ]);
        // Abaikan response lama jika ada request lebih baru yang sudah jalan
        if (seq !== requestSeqRef.current) return;
        setSummary(sumRes.data);
        if (!eventCode) {
          setEventOptions(sumRes.data.byEvent || []);
        }
        setTableData(listRes);
      } catch (err) {
        console.error('Report load failed:', err);
      } finally {
        if (silent) {
          setActiveSilentCount((c) => Math.max(0, c - 1));
        } else {
          blockingCountRef.current = Math.max(0, blockingCountRef.current - 1);
          setActiveBlockingCount(blockingCountRef.current);
        }
      }
    },
    [
      appliedPreset,
      appliedCustomFrom,
      appliedCustomTo,
      manualFetchSeq,
      imei,
      category,
      severity,
      validation,
      eventCode,
      status,
      page,
    ]
  );

  const loadReportRef = useRef(loadReport);
  loadReportRef.current = loadReport;

  // Fetch utama (dengan overlay layar penuh) saat user mengganti preset/filter/halaman, klik Refresh, atau menerapkan custom range
  useEffect(() => {
    loadReport(false);
  }, [loadReport]);

  // Refresh silent di latar belakang saat ada alarm baru / update SSE (tidak pernah mengganggu / membatalkan loading screen)
  useEffect(() => {
    if (refreshToken === lastRefreshTokenRef.current) return;
    lastRefreshTokenRef.current = refreshToken;
    // Jika user sedang menjalankan blocking load, jangan tumpuk request silent
    if (blockingCountRef.current > 0) return;
    loadReportRef.current(true);
  }, [refreshToken]);

  const range = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
  const exportUrl = api.getCsvExportUrl({
    from: range.from,
    to: range.to,
    imei: imei || undefined,
    category: category || undefined,
    severity: severity || undefined,
    validation: validation || undefined,
    eventCode: eventCode || undefined,
    status: status || undefined,
  });

  const axisColor = darkMode ? '#94a3b8' : '#475569';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tooltipStyle = {
    backgroundColor: darkMode ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.98)',
    borderColor: darkMode ? '#334155' : '#cbd5e1',
    color: darkMode ? '#f1f5f9' : '#0f172a',
    borderRadius: '12px',
    fontSize: '12px',
    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.35)',
  };

  const hasDimensionFilters = Boolean(imei || category || severity || eventCode || validation || status);
  const resetDimensionFilters = () => {
    setImei('');
    setCategory('');
    setSeverity('');
    setEventCode('');
    setValidation('');
    setStatus('');
    setPage(1);
  };

  const timelineData = (summary?.timeline || []).map((t) => ({
    ...t,
    label: formatBucketLabel(t.bucket, summary?.range.granularity || 'hour'),
  }));

  const rawDailyTrend =
    summary?.dailyTrend && summary.dailyTrend.length > 0
      ? summary.dailyTrend
      : (() => {
          const map = new Map<
            string,
            {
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
          >();
          for (const t of summary?.timeline || []) {
            const dKey = String(t.bucket || '').slice(0, 10);
            if (!dKey) continue;
            const prev = map.get(dKey) || {
              date: dKey,
              total: 0,
              dms: 0,
              adasBsd: 0,
              overspeed: 0,
              critical: 0,
              trueAlarms: 0,
              falseAlarms: 0,
              activeUnits: 0,
            };
            prev.total += t.total || 0;
            prev.critical += t.critical || 0;
            map.set(dKey, prev);
          }
          return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
        })();

  const dailyTrendData = rawDailyTrend.map((d) => ({
    ...d,
    label: formatDayShort(d.date),
  }));
  const dailyAvg =
    dailyTrendData.length > 0
      ? Number(
          (
            dailyTrendData.reduce((acc, d) => acc + d.total, 0) / dailyTrendData.length
          ).toFixed(1)
        )
      : 0;
  const dailyPeak = dailyTrendData.reduce<(typeof dailyTrendData)[number] | null>(
    (best, d) => (!best || d.total > best.total ? d : best),
    null
  );

  const speedByUnitData = summary?.speedAnalytics?.byUnit || [];
  const overspeedUnits = speedByUnitData.filter((u) => u.hasOverspeed);
  const dailySpeedData = (summary?.speedAnalytics?.daily || []).map((d) => ({
    ...d,
    label: formatDayShort(d.date),
  }));

  const eventData = (summary?.byEvent || []).slice(0, 10).map((e) => ({
    ...e,
    shortName: formatEventLabel(e.eventName),
  }));

  return (
    <div className="space-y-5">
      {/* Filter Toolbar (2 Baris Rapi + Quick Jump) */}
      <div className="no-print rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        {/* Baris 1: Preset Periode & Aksi */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-0.5" />
            {(
              [
                ['today', 'Hari Ini'],
                ['24h', '24 Jam'],
                ['3d', '3 Hari'],
                ['7d', '7 Hari'],
                ['14d', '14 Hari'],
                ['30d', '30 Hari'],
                ['custom', 'Custom'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => {
                  if (k === 'custom') {
                    if (!customFrom && !customTo) {
                      const now = new Date();
                      const start = new Date(now);
                      start.setHours(0, 0, 0, 0);
                      setCustomFrom(toLocalDateTimeInput(start));
                      setCustomTo(toLocalDateTimeInput(now));
                    }
                    setPreset('custom');
                    return;
                  }
                  setPreset(k);
                  setAppliedPreset(k);
                  setManualFetchSeq((n) => n + 1);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  preset === k
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setManualFetchSeq((n) => n + 1)}
              disabled={blockingLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-70 cursor-pointer"
            >
              {loading ? (
                <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Refresh
            </button>
            <a
              href={exportUrl}
              download
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
            </a>
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-xs cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print / PDF
            </button>
          </div>
        </div>

        {/* Baris 2: Filter Dimensi + Reset */}
        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <select
            value={imei}
            onChange={(e) => {
              setImei(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Unit ({devices.length})</option>
            {devices.map((d) => (
              <option key={d.imei} value={d.imei}>
                {d.trackerName} ({d.imei.slice(-6)})
              </option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setEventCode('');
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Kategori</option>
            {ALARM_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={severity}
            onChange={(e) => {
              setSeverity(e.target.value as '' | AlarmSeverity);
              setEventCode('');
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Severity</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={eventCode}
            onChange={(e) => {
              setEventCode(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Jenis Alarm</option>
            {(eventOptions.length > 0 ? eventOptions : summary?.byEvent || []).map((e) => (
              <option key={e.eventCode} value={e.eventCode}>
                {formatEventLabel(e.eventName)} ({e.count})
              </option>
            ))}
          </select>

          <select
            value={validation}
            onChange={(e) => {
              setValidation(e.target.value as AlarmValidationFilter);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Validasi</option>
            <option value="true_alarm">True Alarm (Valid)</option>
            <option value="false_alarm">False Alarm</option>
            <option value="unvalidated">Belum Divalidasi</option>
          </select>

          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as '' | AlarmStatus);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Status</option>
            <option value="open">OPEN</option>
            <option value="acknowledged">ACK</option>
            <option value="resolved">RESOLVED</option>
          </select>

          {hasDimensionFilters && (
            <button
              type="button"
              onClick={resetDimensionFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset Filter
            </button>
          )}
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            <span className="text-slate-500 font-medium">Rentang Custom:</span>
            <DateTimeRangePicker
              fromValue={customFrom}
              toValue={customTo}
              defaultOpen
              onApply={(nextFrom, nextTo) => {
                setCustomFrom(nextFrom);
                setCustomTo(nextTo);
                setAppliedCustomFrom(nextFrom);
                setAppliedCustomTo(nextTo);
                setAppliedPreset('custom');
                setManualFetchSeq((n) => n + 1);
                setPage(1);
              }}
            />
            {rangeError && (
              <span className="text-xs font-medium text-rose-500">{rangeError}</span>
            )}
          </div>
        )}

        {/* Section Quick-Jump Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
          <span className="text-slate-400 font-semibold shrink-0 mr-1">Lompat ke:</span>
          {[
            ['#sec-dms-shift', 'Jam Rawan DMS'],
            ['#sec-charts', 'Severity & Distribusi'],
            ['#sec-validation-chart', 'True vs False'],
            ['#sec-scorecard', 'Safety Scorecard'],
            ['#sec-daily-trend', 'Tren Harian'],
            ['#sec-speed', 'Speed & Overspeed'],
            ['#sec-table', 'Tabel Detail'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 hover:bg-sky-500/15 hover:text-sky-600 dark:hover:text-sky-300 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap transition"
            >
              {label}
            </a>
          ))}
        </div>
      </div>

      {/* Full-Screen Loading Overlay hanya untuk aksi user (bukan refresh silent dari SSE alarm) */}
      <FullScreenLoader
        open={blockingLoading}
        label={summary ? 'Memperbarui laporan & analitik...' : 'Memuat laporan & analitik periode...'}
        sublabel="Menghitung tren alarm harian, safety scorecard, dan analisis kecepatan armada"
      />

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Total Alarm Periode</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {summary?.kpis.totalAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-rose-500">
            {summary?.kpis.criticalAlarms ?? 0} Critical · {summary?.kpis.openAlarms ?? 0} Open
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>SLA Penanganan</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary?.kpis.handledRatePct !== null && summary?.kpis.handledRatePct !== undefined
              ? `${summary.kpis.handledRatePct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.acknowledgedAlarms ?? 0} ACK · {summary?.kpis.resolvedAlarms ?? 0} Resolved
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Pelanggaran Terbanyak</span>
            <TrendingUp className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-base font-bold text-slate-900 dark:text-white truncate">
            {summary?.kpis.topViolation ? formatEventLabel(summary.kpis.topViolation.eventName) : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.topViolation
              ? `${summary.kpis.topViolation.count} kejadian (${summary.kpis.topViolation.percentage}%)`
              : 'Tidak ada data'}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Armada &amp; Max Speed</span>
            <Truck className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {summary?.kpis.maxSpeedKmh ?? 0}{' '}
            <span className="text-xs font-normal text-slate-400">km/h</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.activeDevices ?? 0} / {summary?.kpis.totalDevices ?? 0} unit online
          </div>
        </div>
      </div>

      {/* Validation KPIs (True Alarm vs False Alarm vs AI Accuracy) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          onClick={() => {
            setValidation(validation === 'true_alarm' ? '' : 'true_alarm');
            setPage(1);
          }}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'true_alarm'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-400 dark:border-emerald-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>True Alarm (Valid)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary?.kpis.trueAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">Pelanggaran terkonfirmasi nyata</div>
        </button>

        <button
          onClick={() => {
            setValidation(validation === 'false_alarm' ? '' : 'false_alarm');
            setPage(1);
          }}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'false_alarm'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-400 dark:border-rose-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-rose-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>False Alarm</span>
            <XCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-700 dark:text-slate-200">
            {summary?.kpis.falseAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">False positive / perlu kalibrasi</div>
        </button>

        <button
          onClick={() => {
            setValidation(validation === 'unvalidated' ? '' : 'unvalidated');
            setPage(1);
          }}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'unvalidated'
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Belum Divalidasi</span>
            <ClipboardCheck className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-amber-600 dark:text-amber-400">
            {summary?.kpis.unvalidatedAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">Menunggu verifikasi operator</div>
        </button>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Akurasi Deteksi AI</span>
            <Target className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-sky-600 dark:text-sky-400">
            {summary?.kpis.aiAccuracyPct !== null && summary?.kpis.aiAccuracyPct !== undefined
              ? `${summary.kpis.aiAccuracyPct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Rasio True / (True + False)
          </div>
        </div>
      </div>

      {/* Analitik Jam Rawan DMS & Shift Siang vs Malam */}
      {summary?.shiftAnalytics && summary.hourlyProfile && (
        <div id="sec-dms-shift" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-rose-500" />
                Analitik Jam Rawan DMS &amp; Perbandingan Shift ({summary.shiftAnalytics.timezoneLabel})
              </h3>
              <p className="text-xs text-slate-500">
                Pola pelanggaran 24 jam berdasarkan waktu lokal operasional untuk evaluasi jadwal shift
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-300 font-medium">
                <Sun className="w-3 h-3" /> {summary.shiftAnalytics.dayShiftLabel}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-medium">
                <Moon className="w-3 h-3" /> {summary.shiftAnalytics.nightShiftLabel}
              </span>
            </div>
          </div>

          {/* 3 Shift & Peak Insight Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-500/25 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
                <span className="inline-flex items-center gap-1.5">
                  <Sun className="w-4 h-4" /> Shift Siang
                </span>
                <span className="font-mono">{summary.shiftAnalytics.day.percentage}%</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 dark:text-white">
                  {summary.shiftAnalytics.day.total}
                </span>
                <span className="text-xs text-slate-500">alarm</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-amber-200/70 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 rounded-full"
                  style={{ width: `${summary.shiftAnalytics.day.percentage}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                DMS: <b>{summary.shiftAnalytics.day.fatigueCount}</b> · True:{' '}
                <b className="text-emerald-600 dark:text-emerald-400">
                  {summary.shiftAnalytics.day.trueAlarms}
                </b>{' '}
                · Critical: <b className="text-red-500">{summary.shiftAnalytics.day.criticalAlarms}</b>
              </div>
            </div>

            <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-500/30 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                <span className="inline-flex items-center gap-1.5">
                  <Moon className="w-4 h-4" /> Shift Malam
                </span>
                <span className="font-mono">{summary.shiftAnalytics.night.percentage}%</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 dark:text-white">
                  {summary.shiftAnalytics.night.total}
                </span>
                <span className="text-xs text-slate-500">alarm</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-indigo-200/70 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-500 rounded-full"
                  style={{ width: `${summary.shiftAnalytics.night.percentage}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                DMS: <b>{summary.shiftAnalytics.night.fatigueCount}</b> · True:{' '}
                <b className="text-emerald-600 dark:text-emerald-400">
                  {summary.shiftAnalytics.night.trueAlarms}
                </b>{' '}
                · Critical: <b className="text-red-500">{summary.shiftAnalytics.night.criticalAlarms}</b>
              </div>
            </div>

            <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-500/30 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-rose-700 dark:text-rose-300">
                <span className="inline-flex items-center gap-1.5">
                  <Flame className="w-4 h-4" /> Jam Paling Rawan DMS
                </span>
                {summary.shiftAnalytics.peakFatigueHour && (
                  <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15">
                    {summary.shiftAnalytics.peakFatigueHour.shift === 'night' ? 'Shift Malam' : 'Shift Siang'}
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-rose-600 dark:text-rose-400 font-mono">
                  {summary.shiftAnalytics.peakFatigueHour
                    ? summary.shiftAnalytics.peakFatigueHour.label
                    : summary.shiftAnalytics.peakHour
                    ? summary.shiftAnalytics.peakHour.label
                    : '-'}
                </span>
                <span className="text-xs text-slate-500">
                  {summary.shiftAnalytics.peakFatigueHour
                    ? `${summary.shiftAnalytics.peakFatigueHour.fatigueCount} insiden DMS`
                    : summary.shiftAnalytics.peakHour
                    ? `${summary.shiftAnalytics.peakHour.total} alarm`
                    : 'Belum ada data'}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-rose-200/60 dark:border-rose-500/20">
                Zona Subuh (<b>{summary.shiftAnalytics.drowsyWindow.label}</b>):{' '}
                <b className="text-rose-600 dark:text-rose-400">
                  {summary.shiftAnalytics.drowsyWindow.fatigueCount}
                </b>{' '}
                DMS ({summary.shiftAnalytics.drowsyWindow.fatigueSharePct}% dari total DMS)
              </div>
            </div>
          </div>

          {/* 24-Hour Heatmap Strip */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Heatmap Intensitas 24 Jam (Arahkan kursor untuk detail per jam)
              </span>
              <div className="flex items-center gap-1.5">
                <span>Rendah</span>
                <span className="w-3 h-3 rounded bg-slate-200 dark:bg-slate-800 inline-block" />
                <span className="w-3 h-3 rounded bg-sky-500/30 inline-block" />
                <span className="w-3 h-3 rounded bg-amber-400 inline-block" />
                <span className="w-3 h-3 rounded bg-orange-500 inline-block" />
                <span className="w-3 h-3 rounded bg-red-600 inline-block" />
                <span>Sangat Rawan</span>
              </div>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-12 lg:grid-cols-24 gap-1">
              {summary.hourlyProfile.map((h) => (
                <div
                  key={h.hour}
                  title={`${h.label} (${h.shift === 'night' ? 'Shift Malam' : 'Shift Siang'})\nTotal: ${h.total} | DMS: ${h.fatigueCount} | ADAS/BSD: ${h.adasBsdCount} | Overspeed: ${h.overspeedCount} | True: ${h.trueAlarms}`}
                  className={`rounded-lg border px-1 py-2 text-center transition ${heatmapCellClass(h.intensity, h.total)}`}
                >
                  <div className="text-[10px] font-mono opacity-85">{String(h.hour).padStart(2, '0')}</div>
                  <div className="text-xs font-bold leading-tight mt-0.5">{h.total}</div>
                  <div className="text-[9px] opacity-75 leading-none mt-0.5">
                    {h.shift === 'night' ? '🌙' : '☀'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 24-Hour Category Stacked Bar Chart */}
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.hourlyProfile}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} interval={1} />
                <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="fatigueCount" name="DMS" stackId="h" fill="#ef4444" />
                <Bar dataKey="adasBsdCount" name="ADAS / BSD" stackId="h" fill="#f97316" />
                <Bar
                  dataKey="overspeedCount"
                  name="Overspeed"
                  stackId="h"
                  fill="#38bdf8"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Charts */}
      <div id="sec-charts" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            Tren Alarm Production (Severity)
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Distribusi per {summary?.range.granularity === 'day' ? 'hari' : 'jam'} dari MS06 OpenAPI
          </p>
          <div className="h-64">
            {timelineData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada alarm pada periode ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timelineData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="critical" name="Critical" stackId="a" fill="#ef4444" />
                  <Bar dataKey="high" name="High" stackId="a" fill="#f97316" />
                  <Bar dataKey="medium" name="Medium" stackId="a" fill="#eab308" />
                  <Bar dataKey="low" name="Low" stackId="a" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            Distribusi Jenis Pelanggaran &amp; Alarm
          </h3>
          <p className="text-xs text-slate-500 mb-4">Urutan kejadian terbanyak seluruh armada</p>
          <div className="h-64">
            {eventData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada data pelanggaran.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={eventData} layout="vertical" margin={{ left: 20, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                  <YAxis type="category" dataKey="shortName" width={165} tick={{ fill: axisColor, fontSize: 11 }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="count" name="Jumlah" radius={[0, 6, 6, 0]}>
                    {eventData.map((entry) => (
                      <Cell key={entry.eventCode} fill={BAR_COLORS[entry.severity] || '#38bdf8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* True vs False Validation Breakdown Chart */}
      <div id="sec-validation-chart" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Perbandingan Validasi True vs False per Jenis Alarm
            </h3>
            <p className="text-xs text-slate-500">
              Membantu identifikasi fitur ADAS / DMS / BSD yang akurat vs sering false positive
            </p>
          </div>
        </div>
        <div className="h-64">
          {eventData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Belum ada data validasi pada periode ini.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={eventData} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                <YAxis type="category" dataKey="shortName" width={165} tick={{ fill: axisColor, fontSize: 11 }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="trueAlarms" name="True Alarm" stackId="v" fill="#10b981" />
                <Bar dataKey="falseAlarms" name="False Alarm" stackId="v" fill="#f43f5e" />
                <Bar dataKey="unvalidatedAlarms" name="Belum Divalidasi" stackId="v" fill="#94a3b8" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Fleet Safety Scorecard (Interaktif + Risk Grade) */}
      <div id="sec-scorecard" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Safety Scorecard Armada ({summary?.byDevice.length ?? 0} Unit)
            </h3>
            <p className="text-[11px] text-slate-500">
              Klik baris unit untuk memfilter seluruh laporan ke unit tersebut
            </p>
          </div>
          {imei && (
            <button
              type="button"
              onClick={() => {
                setImei('');
                setPage(1);
              }}
              className="text-xs font-semibold text-sky-500 hover:underline cursor-pointer"
            >
              Tampilkan Semua Unit
            </button>
          )}
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase sticky top-0 z-10">
              <tr>
                <th className="px-4 py-3">Unit / IMEI</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Risiko</th>
                <th className="px-4 py-3">Total Alarm</th>
                <th className="px-4 py-3">True Alarm</th>
                <th className="px-4 py-3">False Alarm</th>
                <th className="px-4 py-3">Critical</th>
                <th className="px-4 py-3">Open</th>
                <th className="px-4 py-3">Pelanggaran Terbanyak</th>
                <th className="px-4 py-3">Max Speed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(summary?.byDevice || []).map((row) => {
                const isSelected = imei === row.imei;
                const risk =
                  row.criticalAlarms >= 5 || row.totalAlarms >= 50
                    ? { label: 'TINGGI', cls: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30' }
                    : row.criticalAlarms > 0 || row.totalAlarms >= 10
                    ? { label: 'WASPADA', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' }
                    : { label: 'AMAN', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' };
                return (
                  <tr
                    key={row.imei}
                    onClick={() => {
                      setImei(isSelected ? '' : row.imei);
                      setPage(1);
                    }}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? 'bg-sky-50/80 dark:bg-sky-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{row.trackerName}</div>
                      <div className="font-mono text-[10px] text-slate-500">{row.imei}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          row.online
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-slate-500/15 text-slate-500'
                        }`}
                      >
                        {row.online ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${risk.cls}`}>
                        {risk.label}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-bold tabular-nums">{row.totalAlarms}</td>
                    <td className="px-4 py-2.5 font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {row.trueAlarms ?? 0}
                    </td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      {row.falseAlarms ?? 0}
                    </td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums text-red-500">{row.criticalAlarms}</td>
                    <td className="px-4 py-2.5 font-semibold tabular-nums text-rose-500">{row.openAlarms}</td>
                    <td className="px-4 py-2.5">
                      {row.topEvent !== '-' ? formatEventLabel(row.topEvent) : '-'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{row.maxSpeedKmh} km/h</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Line Chart Agregat Tren Alarm Harian (Semua Unit) */}
      <div id="sec-daily-trend" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-sky-500" />
              Tren Agregat Alarm Harian ({imei ? 'Unit Terpilih' : 'Semua Unit'})
            </h3>
            <p className="text-xs text-slate-500">
              Agregasi total kejadian per hari ({summary?.shiftAnalytics?.timezoneLabel || 'UTC+8'}) sepanjang rentang periode terpilih
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {dailyTrendData.length > 0 && (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  Rata-rata: <b className="font-mono text-slate-900 dark:text-white">{dailyAvg}</b> / hari
                </span>
                {dailyPeak && dailyPeak.total > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300">
                    Puncak: <b className="font-mono">{dailyPeak.label}</b> ({dailyPeak.total})
                  </span>
                )}
              </div>
            )}

            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setDailyLineMode('overview')}
                className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                  dailyLineMode === 'overview'
                    ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                Total &amp; Validasi
              </button>
              <button
                type="button"
                onClick={() => setDailyLineMode('category')}
                className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                  dailyLineMode === 'category'
                    ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                Per Kategori
              </button>
            </div>
          </div>
        </div>

        <div className="h-72">
          {dailyTrendData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Belum ada data alarm pada rentang periode ini.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailyTrendData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload;
                    return row
                      ? `${row.date} (${label}) · ${row.activeUnits} unit aktif`
                      : String(label);
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  dataKey="total"
                  name="Total Alarm"
                  stroke="#0ea5e9"
                  strokeWidth={3}
                  dot={{ r: dailyTrendData.length <= 2 ? 6 : 4, strokeWidth: 2, fill: '#0ea5e9' }}
                  activeDot={{ r: 7 }}
                />
                {dailyLineMode === 'overview' && (
                  <Line
                    type="monotone"
                    dataKey="critical"
                    name="Critical"
                    stroke="#ef4444"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                )}
                {dailyLineMode === 'overview' && (
                  <Line
                    type="monotone"
                    dataKey="trueAlarms"
                    name="True Alarm"
                    stroke="#10b981"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                )}
                {dailyLineMode === 'overview' && (
                  <Line
                    type="monotone"
                    dataKey="falseAlarms"
                    name="False Alarm"
                    stroke="#94a3b8"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={{ r: 3.5 }}
                  />
                )}
                {dailyLineMode === 'category' && (
                  <Line
                    type="monotone"
                    dataKey="dms"
                    name="DMS"
                    stroke="#ef4444"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                )}
                {dailyLineMode === 'category' && (
                  <Line
                    type="monotone"
                    dataKey="adasBsd"
                    name="ADAS / BSD"
                    stroke="#f97316"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                )}
                {dailyLineMode === 'category' && (
                  <Line
                    type="monotone"
                    dataKey="overspeed"
                    name="Overspeed"
                    stroke="#8b5cf6"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Analitik Average Speed Semua Unit & Visualisasi Overspeed */}
      {summary?.speedAnalytics && (
        <div id="sec-speed" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Gauge className="w-4 h-4 text-sky-500" />
                Average Speed Armada &amp; Deteksi Overspeed
              </h3>
              <p className="text-xs text-slate-500">
                Rata-rata &amp; puncak kecepatan seluruh unit dalam rentang periode terpilih; titik/bar merah menandai kejadian Overspeed
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[11px] flex-wrap">
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-700 dark:text-sky-300">
                  Avg Armada: <b className="font-mono">{summary.speedAnalytics.fleetAvgSpeedKmh} km/h</b>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300">
                  Max: <b className="font-mono">{summary.speedAnalytics.fleetMaxSpeedKmh} km/h</b>
                </span>
                <span
                  className={`px-2.5 py-1 rounded-lg border font-semibold ${
                    summary.speedAnalytics.totalOverspeedEvents > 0
                      ? 'bg-red-500/15 border-red-500/35 text-red-600 dark:text-red-300'
                      : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {summary.speedAnalytics.totalOverspeedEvents > 0
                    ? `Overspeed: ${summary.speedAnalytics.totalOverspeedEvents}x (${summary.speedAnalytics.overspeedUnitsCount} unit)`
                    : 'Tidak ada Overspeed'}
                </span>
              </div>

              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setSpeedChartMode('unit')}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    speedChartMode === 'unit'
                      ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Per Unit
                </button>
                <button
                  type="button"
                  onClick={() => setSpeedChartMode('daily')}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                    speedChartMode === 'daily'
                      ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Tren Harian
                </button>
              </div>
            </div>
          </div>

          <div className="h-72">
            {speedChartMode === 'unit' ? (
              speedByUnitData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  Belum ada data kecepatan pada rentang periode ini.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={speedByUnitData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis dataKey="trackerName" tick={{ fill: axisColor, fontSize: 11 }} />
                    <YAxis
                      unit=" km/h"
                      allowDecimals={false}
                      tick={{ fill: axisColor, fontSize: 10 }}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(label, payload) => {
                        const row = payload?.[0]?.payload;
                        if (!row) return String(label);
                        return row.hasOverspeed
                          ? `${row.trackerName} · OVERSPEED ${row.overspeedCount}x`
                          : `${row.trackerName} (${row.sampleCount} sampel)`;
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="avgSpeedKmh" name="Avg Speed (km/h)" radius={[6, 6, 0, 0]} maxBarSize={44}>
                      {speedByUnitData.map((entry) => (
                        <Cell
                          key={entry.imei}
                          fill={entry.hasOverspeed ? '#f59e0b' : '#0ea5e9'}
                        />
                      ))}
                    </Bar>
                    <Line
                      type="monotone"
                      dataKey="maxSpeedKmh"
                      name="Max Speed (km/h)"
                      stroke="#f97316"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 3.5 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="overspeedPeakKmh"
                      name="Puncak Overspeed (km/h)"
                      stroke="#ef4444"
                      strokeWidth={0}
                      connectNulls={false}
                      dot={{ r: 7, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                      activeDot={{ r: 9, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              )
            ) : dailySpeedData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada data kecepatan harian pada rentang periode ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={dailySpeedData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
                  <YAxis
                    yAxisId="left"
                    unit=" km/h"
                    allowDecimals={false}
                    tick={{ fill: axisColor, fontSize: 10 }}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: '#ef4444', fontSize: 10 }}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(label, payload) => {
                      const row = payload?.[0]?.payload;
                      return row ? `${row.date} (${label})` : String(label);
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    yAxisId="right"
                    dataKey="overspeedCount"
                    name="Kejadian Overspeed"
                    fill="rgba(239, 68, 68, 0.30)"
                    stroke="#ef4444"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="avgSpeedKmh"
                    name="Avg Speed Armada (km/h)"
                    stroke="#0ea5e9"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#0ea5e9' }}
                    activeDot={{ r: 6 }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="maxSpeedKmh"
                    name="Max Speed (km/h)"
                    stroke="#f97316"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    dot={{ r: 3 }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="overspeedPeakKmh"
                    name="Puncak Overspeed (km/h)"
                    stroke="#ef4444"
                    strokeWidth={0}
                    connectNulls={false}
                    dot={{ r: 7, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                    activeDot={{ r: 9 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>

          {overspeedUnits.length > 0 && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 flex items-center gap-2 flex-wrap text-xs">
              <span className="font-bold text-red-600 dark:text-red-300 inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Unit Terdeteksi Overspeed:
              </span>
              {overspeedUnits.map((u) => (
                <span
                  key={u.imei}
                  className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-red-500/30 text-[11px] font-semibold text-red-700 dark:text-red-300"
                >
                  {u.trackerName}: {u.overspeedCount}x (maks {u.overspeedPeakKmh ?? u.maxSpeedKmh} km/h)
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Paginated Alarm Detail Table */}
      <div id="sec-table" className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Tabel Laporan Alarm Detail
            </h3>
            <p className="text-xs text-slate-500">
              Total {tableData?.pagination.total ?? 0} alarm · Klik baris untuk melihat foto/video &amp; tindak lanjut
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            <Download className="w-3.5 h-3.5" /> Unduh CSV Sesuai Filter
          </a>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3">Waktu</th>
                <th className="px-4 py-3">Unit</th>
                <th className="px-4 py-3">Pelanggaran</th>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Speed</th>
                <th className="px-4 py-3">GPS</th>
                <th className="px-4 py-3">Media</th>
                <th className="px-4 py-3">Operator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(tableData?.data || []).length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada alarm pada periode/filter ini.
                  </td>
                </tr>
              ) : (
                (tableData?.data || []).map((a) => (
                  <tr
                    key={a.alarmKey}
                    onClick={() => onInspectAlarm(a, tableData?.data || [])}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      {formatDateTime(a.occurredAt)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-white">{a.trackerName}</div>
                      <div className="text-[10px] font-mono text-slate-500">{a.imei}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {formatEventLabel(a.eventName)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {a.eventName} (#{a.eventCode})
                      </div>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${severityBadgeClass(a.severity)}`}
                      >
                        {a.severity}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${statusBadgeClass(a.status)}`}
                        >
                          {statusLabel(a.status)}
                        </span>
                        {a.validation && (
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${validationBadgeClass(a.validation)}`}
                          >
                            {validationLabel(a.validation)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{a.speedKmh} km/h</td>
                    <td className="px-4 py-2.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {a.latitude !== null && a.longitude !== null ? (
                        <a
                          href={`https://www.google.com/maps?q=${a.latitude},${a.longitude}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {a.media?.snapshotFile || a.media?.videoFile ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                          {a.media.snapshotFile && a.media.videoFile
                            ? 'Foto + Video'
                            : a.media.snapshotFile
                            ? 'Foto'
                            : 'Video'}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="px-4 py-2.5 max-w-[180px] truncate text-slate-500">
                      {a.acknowledgedBy || '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {tableData && tableData.pagination.totalPages > 1 && (
          <div className="no-print px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <span>
              Halaman {tableData.pagination.page} dari {tableData.pagination.totalPages} (
              {tableData.pagination.total} data)
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                disabled={page >= tableData.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
