import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type {
  AccountGroup,
  AlarmListResponse,
  AlarmRecord,
  AlarmSeverity,
  AlarmStatus,
  AlarmValidationFilter,
  CustomMapLayer,
  FleetDevice,
  GeofenceReportData,
  HistoryTrackData,
  MultimediaReportData,
  ReportSummary,
  ShiftSettings,
  TripReportData,
} from '../types';
import { formatEventLabel } from '../utils/format';
import { FullScreenLoader } from './AppLoader';
import { AlarmDetailTableCard } from './reports/AlarmDetailTableCard';
import { DailyAlarmTrendCard, type DailyTrendChartRow } from './reports/DailyAlarmTrendCard';
import { DmsShiftAnalyticsCard } from './reports/DmsShiftAnalyticsCard';
import { GeofenceReportCard } from './reports/GeofenceReportCard';
import { MultimediaReportCard } from './reports/MultimediaReportCard';
import { ReportsFilterToolbar, type ReportSubTab } from './reports/ReportsFilterToolbar';
import { ReportsKpiSection } from './reports/ReportsKpiSection';
import {
  buildChartTheme,
  computeRange,
  formatBucketLabel,
  formatDayShort,
  MAX_HISTORY_TRACK_HOURS,
  MAX_MULTIMEDIA_HOURS,
  MAX_REPORT_RANGE_DAYS,
  type RangePreset,
  toLocalDateTimeInput,
} from './reports/reportUtils';
import { SafetyScorecardTable } from './reports/SafetyScorecardTable';
import { SeverityAndEventCharts } from './reports/SeverityAndEventCharts';
import { SpeedAnalyticsCard } from './reports/SpeedAnalyticsCard';
import { TrackingHistoryCard } from './reports/TrackingHistoryCard';
import { TripReportCard } from './reports/TripReportCard';

interface ReportsViewProps {
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  customMaps?: CustomMapLayer[];
  shiftSettings?: ShiftSettings | null;
  refreshToken: number;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
}

export function ReportsView({
  devices,
  accountGroups,
  darkMode,
  cartoDarkUrl = null,
  customMaps = [],
  shiftSettings = null,
  refreshToken,
  onInspectAlarm,
}: ReportsViewProps) {
  const [reportTab, setReportTab] = useState<ReportSubTab>('safety');
  const [preset, setPreset] = useState<RangePreset>('24h');
  const [appliedPreset, setAppliedPreset] = useState<RangePreset>('24h');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedCustomFrom, setAppliedCustomFrom] = useState('');
  const [appliedCustomTo, setAppliedCustomTo] = useState('');
  const [manualFetchSeq, setManualFetchSeq] = useState(0);
  const [owner, setOwner] = useState('');
  const [imei, setImei] = useState('');
  const [geofenceAreaName, setGeofenceAreaName] = useState('');
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState<'' | AlarmSeverity>('');
  const [validation, setValidation] = useState<AlarmValidationFilter>('');
  const [eventCode, setEventCode] = useState('');
  const [status, setStatus] = useState<'' | AlarmStatus>('');
  const [page, setPage] = useState(1);

  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [eventOptions, setEventOptions] = useState<ReportSummary['byEvent']>([]);
  const [tableData, setTableData] = useState<AlarmListResponse | null>(null);
  const [tripReport, setTripReport] = useState<TripReportData | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);
  const [geofenceReport, setGeofenceReport] = useState<GeofenceReportData | null>(null);
  const [geofenceError, setGeofenceError] = useState<string | null>(null);
  const [historyTrack, setHistoryTrack] = useState<HistoryTrackData | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoadedSig, setHistoryLoadedSig] = useState<string | null>(null);
  const [multimediaReport, setMultimediaReport] = useState<MultimediaReportData | null>(null);
  const [multimediaError, setMultimediaError] = useState<string | null>(null);
  const [multimediaLoadedSig, setMultimediaLoadedSig] = useState<string | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [activeBlockingCount, setActiveBlockingCount] = useState(0);
  const [activeSilentCount, setActiveSilentCount] = useState(0);
  const [dailyLineMode, setDailyLineMode] = useState<'overview' | 'category'>('overview');
  const [speedChartMode, setSpeedChartMode] = useState<'unit' | 'daily'>('daily');
  const lastRefreshTokenRef = useRef(refreshToken);
  const blockingCountRef = useRef(0);
  const requestSeqRef = useRef(0);
  const tripRequestSeqRef = useRef(0);
  const geofenceRequestSeqRef = useRef(0);
  const historyRequestSeqRef = useRef(0);
  const multimediaRequestSeqRef = useRef(0);

  const blockingLoading = activeBlockingCount > 0;
  const loading = blockingLoading || activeSilentCount > 0;

  const reportAbortRef = useRef<AbortController | null>(null);
  const tripAbortRef = useRef<AbortController | null>(null);
  const geofenceAbortRef = useRef<AbortController | null>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const multimediaAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      reportAbortRef.current?.abort();
      tripAbortRef.current?.abort();
      geofenceAbortRef.current?.abort();
      historyAbortRef.current?.abort();
      multimediaAbortRef.current?.abort();
    };
  }, []);

  const loadReport = useCallback(
    async (silent = false) => {
      const r = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
      if (r.invalidOrder) {
        setRangeError('Tanggal "Dari" tidak boleh lebih besar dari tanggal "Sampai".');
        return;
      }
      if (r.exceedsMaxRange) {
        setRangeError(
          `Rentang laporan maksimal adalah ${MAX_REPORT_RANGE_DAYS} hari. Silakan perkecil rentang tanggal.`
        );
        return;
      }
      setRangeError(null);
      const seq = ++requestSeqRef.current;
      // PERF-FE-04: Batalkan HTTP request laporan sebelumnya jika user mengganti filter cepat
      reportAbortRef.current?.abort();
      const ac = new AbortController();
      reportAbortRef.current = ac;

      if (silent) {
        setActiveSilentCount((c) => c + 1);
      } else {
        blockingCountRef.current += 1;
        setActiveBlockingCount(blockingCountRef.current);
      }

      try {
        const [sumRes, listRes] = await Promise.all([
          api.getReportSummary(
            {
              from: r.from,
              to: r.to,
              imei: imei || undefined,
              owner: owner || undefined,
              eventCode: eventCode || undefined,
              category: category || undefined,
              severity: severity || undefined,
              validation: validation || undefined,
              status: status || undefined,
            },
            ac.signal
          ),
          api.getAlarms(
            {
              from: r.from,
              to: r.to,
              imei: imei || undefined,
              owner: owner || undefined,
              category: category || undefined,
              severity: severity || undefined,
              validation: validation || undefined,
              eventCode: eventCode || undefined,
              status: status || undefined,
              page,
              limit: 20,
            },
            ac.signal
          ),
        ]);
        // Abaikan response lama jika ada request lebih baru yang sudah jalan
        if (seq !== requestSeqRef.current || ac.signal.aborted) return;
        setSummary(sumRes.data);
        if (!eventCode) {
          setEventOptions(sumRes.data.byEvent || []);
        }
        setTableData(listRes);
      } catch (err) {
        if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        console.error('Report load failed:', err);
        if (!silent && err instanceof Error && err.message) {
          setRangeError(err.message);
        }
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
      owner,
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

  const loadTripReport = useCallback(async () => {
    const r = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
    if (r.invalidOrder) {
      setRangeError('Tanggal "Dari" tidak boleh lebih besar dari tanggal "Sampai".');
      return;
    }
    if (r.exceedsMaxRange) {
      setRangeError(
        `Rentang laporan maksimal adalah ${MAX_REPORT_RANGE_DAYS} hari. Silakan perkecil rentang tanggal.`
      );
      return;
    }
    setRangeError(null);
    setTripError(null);
    const seq = ++tripRequestSeqRef.current;
    tripAbortRef.current?.abort();
    const ac = new AbortController();
    tripAbortRef.current = ac;

    blockingCountRef.current += 1;
    setActiveBlockingCount(blockingCountRef.current);
    try {
      const res = await api.getTripReport(
        {
          from: r.from,
          to: r.to,
          owner: owner || undefined,
          imei: imei || undefined,
        },
        ac.signal
      );
      if (seq !== tripRequestSeqRef.current || ac.signal.aborted) return;
      setTripReport(res.data);
    } catch (err) {
      if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      console.error('Trip report load failed:', err);
      if (seq === tripRequestSeqRef.current) {
        setTripError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat data Trip Report dari server.'
        );
      }
    } finally {
      blockingCountRef.current = Math.max(0, blockingCountRef.current - 1);
      setActiveBlockingCount(blockingCountRef.current);
    }
  }, [appliedPreset, appliedCustomFrom, appliedCustomTo, manualFetchSeq, owner, imei]);

  const loadGeofenceReport = useCallback(async () => {
    const r = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
    if (r.invalidOrder) {
      setRangeError('Tanggal "Dari" tidak boleh lebih besar dari tanggal "Sampai".');
      return;
    }
    if (r.exceedsMaxRange) {
      setRangeError(
        `Rentang laporan maksimal adalah ${MAX_REPORT_RANGE_DAYS} hari. Silakan perkecil rentang tanggal.`
      );
      return;
    }
    setRangeError(null);
    setGeofenceError(null);
    const seq = ++geofenceRequestSeqRef.current;
    geofenceAbortRef.current?.abort();
    const ac = new AbortController();
    geofenceAbortRef.current = ac;

    blockingCountRef.current += 1;
    setActiveBlockingCount(blockingCountRef.current);
    try {
      const res = await api.getGeofenceReport(
        {
          from: r.from,
          to: r.to,
          owner: owner || undefined,
          imei: imei || undefined,
          areaName: geofenceAreaName || undefined,
        },
        ac.signal
      );
      if (seq !== geofenceRequestSeqRef.current || ac.signal.aborted) return;
      setGeofenceReport(res.data);
    } catch (err) {
      if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      console.error('GeoFence report load failed:', err);
      if (seq === geofenceRequestSeqRef.current) {
        setGeofenceError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat data GeoFence Report dari server.'
        );
      }
    } finally {
      blockingCountRef.current = Math.max(0, blockingCountRef.current - 1);
      setActiveBlockingCount(blockingCountRef.current);
    }
  }, [
    appliedPreset,
    appliedCustomFrom,
    appliedCustomTo,
    manualFetchSeq,
    owner,
    imei,
    geofenceAreaName,
  ]);

  const currentHistorySig = `${imei}|${appliedPreset}|${appliedCustomFrom}|${appliedCustomTo}`;
  const historyHasLoaded = Boolean(historyTrack && historyLoadedSig);
  const historyNeedsLoad = Boolean(imei && historyLoadedSig !== currentHistorySig);
  const multimediaHasLoaded = Boolean(multimediaReport && multimediaLoadedSig);
  const multimediaNeedsLoad = Boolean(imei && multimediaLoadedSig !== currentHistorySig);

  const loadHistoryTrack = useCallback(async () => {
    if (!imei) {
      setHistoryTrack(null);
      setHistoryError(null);
      setHistoryLoadedSig(null);
      setRangeError(null);
      return;
    }
    const r = computeRange(
      appliedPreset,
      appliedCustomFrom,
      appliedCustomTo,
      MAX_HISTORY_TRACK_HOURS
    );
    if (r.invalidOrder) {
      const msg = 'Waktu mulai "Dari" tidak boleh lebih besar dari waktu selesai "Sampai".';
      setRangeError(msg);
      setHistoryError(msg);
      return;
    }
    if (r.exceedsMaxRange) {
      const msg = `Rentang Tracking History maksimal adalah ${MAX_HISTORY_TRACK_HOURS} jam. Silakan perkecil rentang waktu.`;
      setRangeError(msg);
      setHistoryError(msg);
      return;
    }
    setRangeError(null);
    setHistoryError(null);
    const seq = ++historyRequestSeqRef.current;
    const reqSig = `${imei}|${appliedPreset}|${appliedCustomFrom}|${appliedCustomTo}`;
    historyAbortRef.current?.abort();
    const ac = new AbortController();
    historyAbortRef.current = ac;

    blockingCountRef.current += 1;
    setActiveBlockingCount(blockingCountRef.current);
    try {
      const res = await api.getHistoryTrack(
        {
          imei,
          from: r.from,
          to: r.to,
        },
        ac.signal
      );
      if (seq !== historyRequestSeqRef.current || ac.signal.aborted) return;
      setHistoryTrack(res.data);
      setHistoryLoadedSig(reqSig);
    } catch (err) {
      if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      console.error('History track load failed:', err);
      if (seq === historyRequestSeqRef.current) {
        setHistoryError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat data Tracking History dari server.'
        );
      }
    } finally {
      blockingCountRef.current = Math.max(0, blockingCountRef.current - 1);
      setActiveBlockingCount(blockingCountRef.current);
    }
  }, [appliedPreset, appliedCustomFrom, appliedCustomTo, imei]);

  const loadMultimediaReport = useCallback(async () => {
    if (!imei) {
      setMultimediaReport(null);
      setMultimediaError(null);
      setMultimediaLoadedSig(null);
      setRangeError(null);
      return;
    }
    const r = computeRange(
      appliedPreset,
      appliedCustomFrom,
      appliedCustomTo,
      MAX_MULTIMEDIA_HOURS
    );
    if (r.invalidOrder) {
      const msg = 'Waktu mulai "Dari" tidak boleh lebih besar dari waktu selesai "Sampai".';
      setRangeError(msg);
      setMultimediaError(msg);
      return;
    }
    if (r.exceedsMaxRange) {
      const msg = `Rentang Multimedia Report maksimal adalah 1 hari (${MAX_MULTIMEDIA_HOURS} jam) per unit. Silakan perkecil rentang waktu.`;
      setRangeError(msg);
      setMultimediaError(msg);
      return;
    }
    setRangeError(null);
    setMultimediaError(null);
    const seq = ++multimediaRequestSeqRef.current;
    const reqSig = `${imei}|${appliedPreset}|${appliedCustomFrom}|${appliedCustomTo}`;
    multimediaAbortRef.current?.abort();
    const ac = new AbortController();
    multimediaAbortRef.current = ac;

    blockingCountRef.current += 1;
    setActiveBlockingCount(blockingCountRef.current);
    try {
      const res = await api.getMultimediaReport(
        {
          imei,
          from: r.from,
          to: r.to,
        },
        ac.signal
      );
      if (seq !== multimediaRequestSeqRef.current || ac.signal.aborted) return;
      setMultimediaReport(res.data);
      setMultimediaLoadedSig(reqSig);
    } catch (err) {
      if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      console.error('Multimedia report load failed:', err);
      if (seq === multimediaRequestSeqRef.current) {
        setMultimediaError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memuat data Multimedia DVR dari server.'
        );
      }
    } finally {
      blockingCountRef.current = Math.max(0, blockingCountRef.current - 1);
      setActiveBlockingCount(blockingCountRef.current);
    }
  }, [appliedPreset, appliedCustomFrom, appliedCustomTo, imei]);

  // Fetch utama (dengan overlay layar penuh) untuk Safety, Trip, & GeoFence.
  // Khusus Tracking History: sengaja TIDAK auto-fetch saat klik unit/periode — menunggu tombol "Tampilkan Tracking".
  useEffect(() => {
    if (reportTab === 'safety') {
      loadReport(false);
    }
  }, [reportTab, loadReport]);

  useEffect(() => {
    if (reportTab === 'trip') {
      loadTripReport();
    }
  }, [reportTab, loadTripReport]);

  useEffect(() => {
    if (reportTab === 'geofence') {
      loadGeofenceReport();
    }
  }, [reportTab, loadGeofenceReport]);

  // Bersihkan hasil Tracking History & Multimedia bila unit dikosongkan
  useEffect(() => {
    if (!imei) {
      setHistoryTrack(null);
      setHistoryError(null);
      setHistoryLoadedSig(null);
      setMultimediaReport(null);
      setMultimediaError(null);
      setMultimediaLoadedSig(null);
    }
  }, [imei]);

  // Refresh silent di latar belakang saat ada alarm baru / update SSE (khusus Safety & Alarm Report)
  useEffect(() => {
    if (refreshToken === lastRefreshTokenRef.current) return;
    lastRefreshTokenRef.current = refreshToken;
    if (reportTab !== 'safety') return;
    // Jika user sedang menjalankan blocking load, jangan tumpuk request silent
    if (blockingCountRef.current > 0) return;
    loadReportRef.current(true);
  }, [refreshToken, reportTab]);

  const range = computeRange(appliedPreset, appliedCustomFrom, appliedCustomTo);
  const exportUrl = api.getCsvExportUrl({
    from: range.from,
    to: range.to,
    imei: imei || undefined,
    owner: owner || undefined,
    category: category || undefined,
    severity: severity || undefined,
    validation: validation || undefined,
    eventCode: eventCode || undefined,
    status: status || undefined,
  });
  const tripExportUrl = api.getTripCsvExportUrl({
    from: range.from,
    to: range.to,
    owner: owner || undefined,
    imei: imei || undefined,
  });
  const geofenceExportUrl = api.getGeofenceCsvExportUrl({
    from: range.from,
    to: range.to,
    owner: owner || undefined,
    imei: imei || undefined,
    areaName: geofenceAreaName || undefined,
  });
  const historyExportUrl = api.getHistoryTrackCsvUrl({
    imei: historyTrack?.device.imei || imei || undefined,
    from: historyTrack?.range.from || range.from,
    to: historyTrack?.range.to || range.to,
  });
  const multimediaExportUrl = api.getMultimediaCsvUrl({
    imei: multimediaReport?.device.imei || imei || undefined,
    from: multimediaReport?.range.from || range.from,
    to: multimediaReport?.range.to || range.to,
  });
  const historyPeriodLabel =
    appliedPreset === 'today'
      ? 'Hari Ini'
      : appliedPreset === '24h'
        ? '24 Jam Terakhir'
        : appliedCustomFrom && appliedCustomTo
          ? `${appliedCustomFrom.replace('T', ' ')} – ${appliedCustomTo.replace('T', ' ')}`
          : 'Custom';

  const ownerScopedDevices = useMemo(() => {
    if (!owner) return devices;
    const grp = accountGroups.find((g) => g.account === owner);
    if (grp) {
      const set = new Set(grp.imeis);
      return devices.filter((d) => set.has(d.imei));
    }
    const low = owner.toLowerCase();
    return devices.filter((d) => d.ownerAccounts?.some((a) => a.toLowerCase() === low));
  }, [devices, accountGroups, owner]);

  // PERF-FE-02: Memoize seluruh transformasi data chart & theme agar Recharts tidak re-render sia-sia
  const chartTheme = useMemo(() => buildChartTheme(darkMode), [darkMode]);
  const hasDimensionFilters =
    reportTab === 'trip' || reportTab === 'history' || reportTab === 'multimedia'
      ? Boolean(owner || imei)
      : reportTab === 'geofence'
        ? Boolean(owner || imei || geofenceAreaName)
        : Boolean(owner || imei || category || severity || eventCode || validation || status);
  const resetDimensionFilters = () => {
    setOwner('');
    setImei('');
    setGeofenceAreaName('');
    setCategory('');
    setSeverity('');
    setEventCode('');
    setValidation('');
    setStatus('');
    setPage(1);
  };

  const timelineData = useMemo(
    () =>
      (summary?.timeline || []).map((t) => ({
        ...t,
        label: formatBucketLabel(t.bucket, summary?.range.granularity || 'hour'),
      })),
    [summary?.timeline, summary?.range.granularity]
  );

  const rawDailyTrend = useMemo(() => {
    if (summary?.dailyTrend && summary.dailyTrend.length > 0) {
      return summary.dailyTrend;
    }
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
  }, [summary?.dailyTrend, summary?.timeline]);

  const dailyTrendData = useMemo<DailyTrendChartRow[]>(
    () =>
      rawDailyTrend.map((d) => ({
        ...d,
        label: formatDayShort(d.date),
      })),
    [rawDailyTrend]
  );

  const dailyAvg = useMemo(
    () =>
      dailyTrendData.length > 0
        ? Number(
            (
              dailyTrendData.reduce((acc, d) => acc + d.total, 0) / dailyTrendData.length
            ).toFixed(1)
          )
        : 0,
    [dailyTrendData]
  );

  const dailyPeak = useMemo(
    () =>
      dailyTrendData.reduce<DailyTrendChartRow | null>(
        (best, d) => (!best || d.total > best.total ? d : best),
        null
      ),
    [dailyTrendData]
  );

  const dailySpeedData = useMemo(
    () =>
      (summary?.speedAnalytics?.daily || []).map((d) => ({
        ...d,
        label: formatDayShort(d.date),
      })),
    [summary?.speedAnalytics?.daily]
  );

  const eventData = (summary?.byEvent || []).slice(0, 10).map((e) => ({
    ...e,
    shortName: formatEventLabel(e.eventName),
  }));

  return (
    <div className="space-y-5">
      <ReportsFilterToolbar
        reportTab={reportTab}
        onReportTabChange={setReportTab}
        devices={ownerScopedDevices}
        accountGroups={accountGroups}
        owner={owner}
        preset={preset}
        customFrom={customFrom}
        customTo={customTo}
        rangeError={rangeError}
        imei={imei}
        areaName={geofenceAreaName}
        areaOptions={geofenceReport?.areaOptions || []}
        category={category}
        severity={severity}
        eventCode={eventCode}
        validation={validation}
        status={status}
        eventOptions={eventOptions.length > 0 ? eventOptions : summary?.byEvent || []}
        hasDimensionFilters={hasDimensionFilters}
        loading={loading}
        blockingLoading={blockingLoading}
        historyHasLoaded={historyHasLoaded}
        historyNeedsLoad={historyNeedsLoad}
        multimediaHasLoaded={multimediaHasLoaded}
        multimediaNeedsLoad={multimediaNeedsLoad}
        shiftDayStartHour={shiftSettings?.shiftDayStartHour ?? 6}
        shiftNightStartHour={shiftSettings?.shiftNightStartHour ?? 18}
        exportUrl={
          reportTab === 'trip'
            ? tripExportUrl
            : reportTab === 'geofence'
              ? geofenceExportUrl
              : reportTab === 'history'
                ? historyExportUrl
                : reportTab === 'multimedia'
                  ? multimediaExportUrl
                  : exportUrl
        }
        onSelectPreset={(k) => {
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
        onApplyCustomRange={(nextFrom, nextTo) => {
          setCustomFrom(nextFrom);
          setCustomTo(nextTo);
          setAppliedCustomFrom(nextFrom);
          setAppliedCustomTo(nextTo);
          setAppliedPreset('custom');
          setManualFetchSeq((n) => n + 1);
          setPage(1);
        }}
        onRefresh={() => setManualFetchSeq((n) => n + 1)}
        onLoadHistoryTrack={loadHistoryTrack}
        onLoadMultimedia={loadMultimediaReport}
        onOwnerChange={(val) => {
          setOwner(val);
          setImei('');
          setGeofenceAreaName('');
          setEventCode('');
          setPage(1);
        }}
        onImeiChange={(val) => {
          setImei(val);
          setPage(1);
        }}
        onAreaNameChange={(val) => {
          setGeofenceAreaName(val);
        }}
        onCategoryChange={(val) => {
          setCategory(val);
          setEventCode('');
          setPage(1);
        }}
        onSeverityChange={(val) => {
          setSeverity(val);
          setEventCode('');
          setPage(1);
        }}
        onEventCodeChange={(val) => {
          setEventCode(val);
          setPage(1);
        }}
        onValidationChange={(val) => {
          setValidation(val);
          setPage(1);
        }}
        onStatusChange={(val) => {
          setStatus(val);
          setPage(1);
        }}
        onResetDimensionFilters={resetDimensionFilters}
      />

      {/* Full-Screen Loading Overlay hanya untuk aksi user (bukan refresh silent dari SSE alarm) */}
      <FullScreenLoader
        open={blockingLoading}
        label={
          reportTab === 'trip'
            ? tripReport
              ? 'Memperbarui Trip Report armada...'
              : 'Memuat Trip Report armada...'
            : reportTab === 'geofence'
              ? geofenceReport
                ? 'Memperbarui GeoFence Report armada...'
                : 'Memuat GeoFence Report armada...'
              : reportTab === 'history'
                ? historyTrack
                  ? 'Memperbarui Tracking History rute unit...'
                  : 'Memuat Tracking History rute unit...'
                : reportTab === 'multimedia'
                  ? multimediaReport
                    ? 'Memperbarui daftar DVR Multimedia...'
                    : 'Memuat daftar DVR Video & Image...'
                  : summary
                    ? 'Memperbarui laporan & analitik...'
                    : 'Memuat laporan & analitik periode...'
        }
        sublabel={
          reportTab === 'trip'
            ? 'Menghitung trip count, total mileage (km), durasi berkendara, dan kecepatan armada'
            : reportTab === 'geofence'
              ? 'Mengumpulkan aktivitas masuk/keluar area GeoFence & durasi tinggal (dwell time) armada'
              : reportTab === 'history'
                ? 'Mengunduh titik GPS, segmen berhenti, profil kecepatan, dan pin alarm safety sepanjang rute'
                : reportTab === 'multimedia'
                  ? 'Mengambil daftar rekaman Video & Image DVR dari server produksi'
                  : 'Menghitung tren alarm harian, safety scorecard, dan analisis kecepatan armada'
        }
      />

      {reportTab === 'trip' ? (
        <TripReportCard
          tripReport={tripReport}
          error={tripError}
          exportUrl={tripExportUrl}
          selectedImei={imei}
          chartTheme={chartTheme}
          onRetry={() => setManualFetchSeq((n) => n + 1)}
          onSelectImei={(nextImei) => setImei(nextImei)}
        />
      ) : reportTab === 'geofence' ? (
        <GeofenceReportCard
          report={geofenceReport}
          error={geofenceError}
          exportUrl={geofenceExportUrl}
          selectedImei={imei}
          selectedAreaName={geofenceAreaName}
          chartTheme={chartTheme}
          onRetry={() => setManualFetchSeq((n) => n + 1)}
          onSelectImei={(nextImei) => setImei(nextImei)}
          onSelectAreaName={(nextArea) => setGeofenceAreaName(nextArea)}
        />
      ) : reportTab === 'history' ? (
        <TrackingHistoryCard
          trackData={historyTrack}
          error={historyError}
          selectedImei={imei}
          devices={ownerScopedDevices}
          darkMode={darkMode}
          cartoDarkUrl={cartoDarkUrl}
          customMaps={customMaps}
          chartTheme={chartTheme}
          needsLoad={historyNeedsLoad}
          periodLabel={historyPeriodLabel}
          blockingLoading={blockingLoading}
          onLoadTrack={loadHistoryTrack}
          onSelectImei={(nextImei) => setImei(nextImei)}
          onInspectAlarm={onInspectAlarm}
        />
      ) : reportTab === 'multimedia' ? (
        <MultimediaReportCard
          data={multimediaReport}
          selectedDevice={ownerScopedDevices.find((d) => d.imei === imei) || null}
          periodLabel={historyPeriodLabel}
          loading={blockingLoading}
          error={multimediaError}
          needsLoad={multimediaNeedsLoad}
          onLoad={loadMultimediaReport}
        />
      ) : (
        <>
          <ReportsKpiSection
            summary={summary}
            validation={validation}
            onToggleValidation={(target) => {
              setValidation(validation === target ? '' : target);
              setPage(1);
            }}
          />

          {/* Analitik Jam Rawan DMS & Shift Siang vs Malam */}
          {summary?.shiftAnalytics && summary.hourlyProfile && (
            <DmsShiftAnalyticsCard
              shiftAnalytics={summary.shiftAnalytics}
              hourlyProfile={summary.hourlyProfile}
              chartTheme={chartTheme}
            />
          )}

          <SeverityAndEventCharts
            granularity={summary?.range.granularity}
            timelineData={timelineData}
            eventData={eventData}
            chartTheme={chartTheme}
          />

          <DailyAlarmTrendCard
            hasSelectedUnit={Boolean(imei)}
            timezoneLabel={summary?.shiftAnalytics?.timezoneLabel || 'UTC+8'}
            dailyTrendData={dailyTrendData}
            dailyAvg={dailyAvg}
            dailyPeak={dailyPeak}
            mode={dailyLineMode}
            onModeChange={setDailyLineMode}
            chartTheme={chartTheme}
          />

          {summary?.speedAnalytics && (
            <SpeedAnalyticsCard
              speedAnalytics={summary.speedAnalytics}
              dailySpeedData={dailySpeedData}
              mode={speedChartMode}
              onModeChange={setSpeedChartMode}
              chartTheme={chartTheme}
            />
          )}

          <SafetyScorecardTable
            devices={summary?.byDevice || []}
            selectedImei={imei}
            onSelectImei={(nextImei) => {
              setImei(nextImei);
              setPage(1);
            }}
          />

          <AlarmDetailTableCard
            tableData={tableData}
            page={page}
            exportUrl={exportUrl}
            onInspectAlarm={onInspectAlarm}
            onPrevPage={() => setPage((p) => Math.max(1, p - 1))}
            onNextPage={() => setPage((p) => p + 1)}
          />
        </>
      )}
    </div>
  );
}
