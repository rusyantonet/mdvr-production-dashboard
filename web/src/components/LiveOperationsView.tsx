import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  Gauge,
  Layers,
  MapPin,
  Radio,
  RotateCcw,
  Search,
  ShieldCheck,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type {
  AlarmRecord,
  AlarmSeverity,
  AlarmStatus,
  CustomMapBounds,
  CustomMapLayer,
  FatigueEscalation,
  FleetDevice,
} from '../types';
import {
  ALARM_CATEGORIES,
  formatEventLabel,
  formatNetworkType,
  formatRelativeTime,
  formatTimeOnly,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../utils/format';
import { FullScreenLoader, InlineButtonLoader } from './AppLoader';
import { CustomMapManagerModal } from './CustomMapManagerModal';
import { FleetMap } from './FleetMap';
import { SignalBars } from './SignalBars';
import { SnapshotThumbnail } from './SnapshotThumbnail';

interface LiveOperationsViewProps {
  userId: string;
  devices: FleetDevice[];
  escalations: FatigueEscalation[];
  alarms: AlarmRecord[];
  recentAlarmKeys: Set<string>;
  alarmSummary: {
    total: number;
    open: number;
    criticalOpen?: number;
    overspeed?: number;
    overspeedOpen?: number;
    acknowledged: number;
    resolved: number;
    trueAlarms?: number;
    falseAlarms?: number;
    unvalidatedAlarms?: number;
  };
  selectedImei: string | null;
  darkMode: boolean;
  customMaps: CustomMapLayer[];
  onCustomMapsChange: (next: CustomMapLayer[]) => void;
  onSelectDevice: (imei: string | null) => void;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
  onQuickStatus: (alarm: AlarmRecord, status: AlarmStatus) => Promise<void>;
  onBulkAck: () => Promise<void>;
  onBulkValidate: (payload: {
    imei?: string;
    category?: string;
    severity?: string;
    status?: string;
    alarmKeys?: string[];
    isTrueAlarm: boolean;
    remark: string;
  }) => Promise<{
    totalTargeted: number;
    validatedCount: number;
    failedCount: number;
    skippedCount: number;
    errors: string[];
  }>;
}

export function LiveOperationsView({
  userId,
  devices,
  escalations,
  alarms,
  recentAlarmKeys,
  alarmSummary,
  selectedImei,
  darkMode,
  customMaps,
  onCustomMapsChange,
  onSelectDevice,
  onInspectAlarm,
  onQuickStatus,
  onBulkAck,
  onBulkValidate,
}: LiveOperationsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | AlarmStatus>('all');
  const [validationFilter, setValidationFilter] = useState<'all' | 'unvalidated' | 'true_alarm' | 'false_alarm'>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | AlarmSeverity>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [focusedAlarm, setFocusedAlarm] = useState<AlarmRecord | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [unitSearch, setUnitSearch] = useState('');
  const [unitStatusTab, setUnitStatusTab] = useState<'all' | 'online' | 'offline'>('all');

  const resetAllFeedFilters = () => {
    setStatusFilter('all');
    setValidationFilter('all');
    setSeverityFilter('all');
    setCategoryFilter('all');
    setSearch('');
    onSelectDevice(null);
  };

  // Reset visibleLimit setiap kali filter feed berubah
  useEffect(() => {
    setVisibleLimit(100);
  }, [selectedImei, statusFilter, validationFilter, severityFilter, categoryFilter, search]);

  // State Custom GeoTIFF Maps (per user, multi-layer)
  const [mapManagerOpen, setMapManagerOpen] = useState(false);
  const [focusLayerBounds, setFocusLayerBounds] = useState<{
    bounds: CustomMapBounds;
    ts: number;
  } | null>(null);
  const [togglingMapId, setTogglingMapId] = useState<string | null>(null);

  const activeCustomMapsCount = useMemo(
    () => customMaps.filter((m) => m.enabled).length,
    [customMaps]
  );

  const handleQuickToggleCustomMap = async (layer: CustomMapLayer) => {
    setTogglingMapId(layer.id);
    try {
      const res = await api.updateCustomMap(layer.id, { enabled: !layer.enabled });
      onCustomMapsChange(customMaps.map((m) => (m.id === layer.id ? res.data : m)));
      toast.success(`Layer "${layer.name}" ${res.data.enabled ? 'diaktifkan' : 'dinonaktifkan'}.`);
    } catch {
      toast.error(`Gagal mengubah status layer "${layer.name}".`);
    } finally {
      setTogglingMapId(null);
    }
  };

  const handleFocusCustomMap = (layer: CustomMapLayer) => {
    if (!layer.bounds) return;
    setFocusedAlarm(null);
    setFocusLayerBounds({ bounds: layer.bounds, ts: Date.now() });
  };

  // State modal Validasi Massal (True / False Alarm -> MS06)
  const [bulkValOpen, setBulkValOpen] = useState(false);
  const [bulkValScope, setBulkValScope] = useState<'filtered' | 'all'>('all');
  const [bulkValIsTrue, setBulkValIsTrue] = useState<boolean>(true);
  const [bulkValRemark, setBulkValRemark] = useState('');
  const [bulkValBusy, setBulkValBusy] = useState(false);
  const [bulkValResult, setBulkValResult] = useState<{
    ok: boolean;
    msg: string;
  } | null>(null);

  const onlineDevices = devices.filter((d) => d.online).length;
  const criticalOpen =
    alarmSummary.criticalOpen ??
    alarms.filter((a) => a.severity === 'critical' && a.status === 'open').length;
  const overspeedAlarms = useMemo(
    () => alarms.filter((a) => a.category === 'OVERSPEED' || a.eventCode === 19),
    [alarms]
  );
  const overspeedCount = alarmSummary.overspeed ?? overspeedAlarms.length;
  const overspeedOpenCount =
    alarmSummary.overspeedOpen ?? overspeedAlarms.filter((a) => a.status === 'open').length;
  const overspeedMaxKmh = useMemo(
    () => overspeedAlarms.reduce((mx, a) => Math.max(mx, a.speedKmh || 0), 0),
    [overspeedAlarms]
  );
  const trueCount = alarmSummary.trueAlarms ?? alarms.filter((a) => a.validation === 'true_alarm').length;
  const falseCount = alarmSummary.falseAlarms ?? alarms.filter((a) => a.validation === 'false_alarm').length;
  const unvalidatedCount = alarmSummary.unvalidatedAlarms ?? alarms.filter((a) => !a.validation).length;
  const validatedTotal = trueCount + falseCount;
  const accuracyPct = validatedTotal > 0 ? Math.round((trueCount / validatedTotal) * 100) : null;

  // Hitungan akurat mengikuti scope unit terpilih (selectedImei) agar tombol & modal bulk action 100% konsisten
  const scopedAlarms = useMemo(
    () => (selectedImei ? alarms.filter((a) => a.imei === selectedImei) : alarms),
    [alarms, selectedImei]
  );
  const scopedOpenCount = selectedImei
    ? scopedAlarms.filter((a) => a.status === 'open').length
    : alarmSummary.open;
  const scopedUnvalidatedCount = selectedImei
    ? scopedAlarms.filter((a) => !a.validation).length
    : unvalidatedCount;
  const selectedDeviceName = useMemo(
    () => (selectedImei ? devices.find((d) => d.imei === selectedImei)?.trackerName || selectedImei : null),
    [devices, selectedImei]
  );

  const filteredAlarms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alarms.filter((a) => {
      if (selectedImei && a.imei !== selectedImei) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (validationFilter === 'unvalidated' && a.validation) return false;
      if (validationFilter === 'true_alarm' && a.validation !== 'true_alarm') return false;
      if (validationFilter === 'false_alarm' && a.validation !== 'false_alarm') return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && a.category !== categoryFilter) return false;
      if (q) {
        const hay = `${a.trackerName} ${a.imei} ${a.eventName} ${formatEventLabel(a.eventName)} ${a.category} ${a.severity} ${a.validation || 'pending'} ${a.notes || ''} ${a.media?.snapshotFile || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alarms, selectedImei, statusFilter, validationFilter, severityFilter, categoryFilter, search]);

  const filteredUnvalidated = useMemo(
    () => filteredAlarms.filter((a) => !a.validation),
    [filteredAlarms]
  );

  const hasActiveFeedFilter =
    statusFilter !== 'all' ||
    validationFilter !== 'all' ||
    severityFilter !== 'all' ||
    categoryFilter !== 'all' ||
    search.trim().length > 0;

  const openBulkValidateModal = () => {
    setBulkValResult(null);
    setBulkValScope(hasActiveFeedFilter ? 'filtered' : 'all');
    setBulkValOpen(true);
  };

  const handleConfirmBulkValidate = async () => {
    setBulkValBusy(true);
    setBulkValResult(null);
    try {
      const payload =
        bulkValScope === 'filtered'
          ? {
              imei: selectedImei || undefined,
              alarmKeys: filteredUnvalidated.map((a) => a.alarmKey),
              isTrueAlarm: bulkValIsTrue,
              remark: bulkValRemark.trim(),
            }
          : {
              imei: selectedImei || undefined,
              isTrueAlarm: bulkValIsTrue,
              remark: bulkValRemark.trim(),
            };

      const res = await onBulkValidate(payload);
      setBulkValResult({
        ok: res.failedCount === 0,
        msg:
          res.failedCount === 0
            ? `Berhasil memvalidasi ${res.validatedCount} alarm sebagai ${bulkValIsTrue ? 'True Alarm' : 'False Alarm'} & tersinkron ke MS06.`
            : `Selesai: ${res.validatedCount} berhasil, ${res.failedCount} gagal.${res.errors[0] ? ` (${res.errors[0]})` : ''}`,
      });
      if (res.failedCount === 0) {
        setBulkValRemark('');
      }
    } catch (err) {
      setBulkValResult({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal menjalankan validasi massal ke MS06.',
      });
    } finally {
      setBulkValBusy(false);
    }
  };

  const filteredDevices = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    return devices.filter((d) => {
      if (unitStatusTab === 'online' && !d.online) return false;
      if (unitStatusTab === 'offline' && d.online) return false;
      if (q && !`${d.trackerName} ${d.imei} ${formatNetworkType(d.networkType)}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [devices, unitSearch, unitStatusTab]);

  const escalatedImeiSet = useMemo(
    () => new Set(escalations.map((e) => e.imei)),
    [escalations]
  );

  return (
    <div className="space-y-5">
      {/* High-Risk Fatigue Escalation Banner (Muncul otomatis saat ada pelanggaran fatigue berulang) */}
      {escalations.length > 0 && (
        <div className="rounded-2xl bg-gradient-to-r from-red-600/15 via-rose-500/10 to-orange-500/10 dark:from-red-950/60 dark:via-rose-950/50 dark:to-orange-950/40 border border-red-500/50 p-4 space-y-3 shadow-lg shadow-red-500/10">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-red-600 text-white shadow-md shadow-red-600/30 animate-pulse">
                <Flame className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-sm font-extrabold tracking-tight text-red-700 dark:text-red-300 uppercase">
                  High Risk Fatigue — Escalation Aktif ({escalations.length} Unit)
                </h2>
                <p className="text-[11px] text-red-700/80 dark:text-red-300/80">
                  Terdeteksi ≥ {escalations[0].threshold} kejadian Fatigue Level 1/2 (#657 / #673) dalam {escalations[0].windowMin} menit terakhir (tidak termasuk False Alarm)
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {escalations.map((esc) => (
              <div
                key={esc.imei}
                className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-red-400/40 dark:border-red-500/40 p-3 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{esc.trackerName}</span>
                      <span className="text-[11px] font-mono font-normal text-slate-500">
                        · {esc.speedKmh} km/h
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                        esc.riskLevel === 'critical'
                          ? 'bg-red-600 text-white'
                          : 'bg-orange-500 text-white'
                      }`}
                    >
                      {esc.riskLevel === 'critical' ? 'CRITICAL RISK' : 'HIGH RISK'}
                    </span>
                  </div>

                  <div className="text-xs font-semibold text-red-600 dark:text-red-400">
                    {esc.countInWindow}x kejadian dalam {esc.windowMin} menit terakhir
                    <span className="text-slate-400 font-normal">
                      {' '}· terakhir {formatRelativeTime(esc.latestAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {esc.breakdown.slice(0, 3).map((b) => (
                      <span
                        key={b.eventName}
                        className="px-1.5 py-0.5 rounded bg-rose-500/10 border border-rose-500/25 text-[10px] font-medium text-rose-700 dark:text-rose-300"
                      >
                        {formatEventLabel(b.eventName)} ×{b.count}
                      </span>
                    ))}
                  </div>

                  <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-1">
                    {esc.recommendation}
                  </div>
                </div>

                <div className="flex items-center justify-end pt-1">
                  <button
                    onClick={() => {
                      setStatusFilter('all');
                      setSeverityFilter('all');
                      setValidationFilter('all');
                      setSearch('');
                      onSelectDevice(esc.imei);
                      setCategoryFilter('DMS');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                  >
                    Periksa Alarm Unit →
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Strip (6 Card Sejajar) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 items-stretch">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs flex flex-col justify-between h-full">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Armada Online</span>
            <span className="p-1.5 rounded-lg bg-emerald-500/10">
              <Radio className={`w-3.5 h-3.5 ${onlineDevices > 0 ? 'text-emerald-500' : 'text-slate-400'}`} />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">{onlineDevices}</span>
            <span className="text-xs tabular-nums text-slate-400">/ {devices.length} unit</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            <span>{devices.filter((d) => d.online && d.speedKmh > 0).length} bergerak</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500">{devices.filter((d) => d.online && d.speedKmh === 0).length} parkir</span>
          </div>
        </div>

        <button
          onClick={() => {
            if (statusFilter === 'open' && severityFilter === 'all') {
              setStatusFilter('all');
            } else {
              setStatusFilter('open');
              setSeverityFilter('all');
              setCategoryFilter('all');
              setValidationFilter('all');
              setSearch('');
              onSelectDevice(null);
            }
          }}
          className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
            alarmSummary.open > 0
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-500/40'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
            <span>Alarm Open (24j)</span>
            <BellRing className={`w-4 h-4 ${alarmSummary.open > 0 ? 'text-rose-500 animate-pulse' : 'text-slate-400'}`} />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-600 dark:text-rose-400">
            {alarmSummary.open}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Total {alarmSummary.total} alarm (24j)</div>
        </button>

        <button
          onClick={() => {
            if (severityFilter === 'critical' && statusFilter === 'open') {
              setSeverityFilter('all');
              setStatusFilter('all');
            } else {
              setSeverityFilter('critical');
              setStatusFilter('open');
              setCategoryFilter('all');
              setValidationFilter('all');
              setSearch('');
              onSelectDevice(null);
            }
          }}
          className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
            severityFilter === 'critical' && statusFilter === 'open'
              ? 'bg-red-50 dark:bg-red-950/30 border-red-400 dark:border-red-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-red-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Kritis Open</span>
            <AlertOctagon className="w-4 h-4 text-red-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {criticalOpen}
          </div>
          <div className="mt-1 text-[11px] text-red-500">Fatigue / PCW / Cam Block</div>
        </button>

        <button
          onClick={() => {
            if (
              categoryFilter === 'OVERSPEED' &&
              statusFilter === 'all' &&
              severityFilter === 'all' &&
              validationFilter === 'all'
            ) {
              setCategoryFilter('all');
            } else {
              setCategoryFilter('OVERSPEED');
              setStatusFilter('all');
              setSeverityFilter('all');
              setValidationFilter('all');
              setSearch('');
              onSelectDevice(null);
            }
          }}
          className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
            categoryFilter === 'OVERSPEED'
              ? 'bg-violet-50 dark:bg-violet-950/30 border-violet-400 dark:border-violet-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-violet-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Overspeed (24j)</span>
            <Gauge className={`w-4 h-4 ${overspeedCount > 0 ? 'text-violet-500' : 'text-slate-400'}`} />
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-violet-600 dark:text-violet-400">
            {overspeedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {overspeedCount > 0
              ? `${overspeedOpenCount} open · maks ${overspeedMaxKmh} km/h`
              : 'Tidak ada pelanggaran'}
          </div>
        </button>

        <button
          onClick={() => {
            const nextVal =
              validationFilter === 'true_alarm'
                ? 'false_alarm'
                : validationFilter === 'false_alarm'
                ? 'all'
                : 'true_alarm';
            setValidationFilter(nextVal);
            if (nextVal !== 'all') {
              setStatusFilter('all');
              setSeverityFilter('all');
              setCategoryFilter('all');
              setSearch('');
              onSelectDevice(null);
            }
          }}
          className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
            validationFilter === 'true_alarm' || validationFilter === 'false_alarm'
              ? 'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-400 dark:border-emerald-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>True / False Alarm</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{trueCount}</span>
            <span className="text-xs text-slate-400">/</span>
            <span className="text-lg font-bold text-slate-500 dark:text-slate-400">{falseCount}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {accuracyPct !== null ? `Akurasi AI ${accuracyPct}%` : 'Belum ada validasi'}
          </div>
        </button>

        <button
          onClick={() => {
            if (validationFilter === 'unvalidated') {
              setValidationFilter('all');
            } else {
              setValidationFilter('unvalidated');
              setStatusFilter('all');
              setSeverityFilter('all');
              setCategoryFilter('all');
              setSearch('');
              onSelectDevice(null);
            }
          }}
          className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
            validationFilter === 'unvalidated'
              ? 'bg-amber-50 dark:bg-amber-950/25 border-amber-400 dark:border-amber-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Belum Divalidasi</span>
            <ClipboardCheck className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-600 dark:text-amber-400">
            {unvalidatedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Klik untuk filter antrean
          </div>
        </button>
      </div>

      {/* Main Split Command View (sejajar penuh antara kolom kiri & kanan di desktop) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Live Alarm Feed */}
        <section className="xl:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs flex flex-col xl:h-[820px]">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-500" />
                  Production Alarm Feed (24 Jam Terakhir)
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
                    {filteredAlarms.length}
                  </span>
                </h2>
                {selectedImei && (
                  <button
                    onClick={() => onSelectDevice(null)}
                    className="text-xs text-sky-500 hover:underline mt-0.5 cursor-pointer"
                  >
                    Menampilkan unit terpilih ({selectedImei}) · Klik untuk lihat semua unit
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {scopedUnvalidatedCount > 0 && (
                  <button
                    onClick={openBulkValidateModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 border border-sky-500/30 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {selectedDeviceName
                      ? `Validasi Unit (${scopedUnvalidatedCount})`
                      : `Validasi Semua (${scopedUnvalidatedCount})`}
                  </button>
                )}
                {scopedOpenCount > 0 && (
                  <button
                    disabled={bulkBusy}
                    onClick={async () => {
                      setBulkBusy(true);
                      try {
                        await onBulkAck();
                      } finally {
                        setBulkBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 border border-amber-500/30 disabled:opacity-50 cursor-pointer"
                  >
                    {bulkBusy ? (
                      <InlineButtonLoader color="#f59e0b" size="xs" />
                    ) : (
                      <CheckCheck className="w-3.5 h-3.5" />
                    )}
                    {bulkBusy
                      ? 'Memproses...'
                      : selectedDeviceName
                      ? `Ack Open Unit (${scopedOpenCount})`
                      : `Ack Semua Open (${scopedOpenCount})`}
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
                {(['all', 'open', 'acknowledged', 'resolved'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                      statusFilter === st
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    {st === 'all' ? 'Semua' : statusLabel(st)}
                  </button>
                ))}
              </div>

              <select
                value={validationFilter}
                onChange={(e) =>
                  setValidationFilter(
                    e.target.value as 'all' | 'unvalidated' | 'true_alarm' | 'false_alarm'
                  )
                }
                className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="all">Semua Validasi</option>
                <option value="unvalidated">Belum Divalidasi ({unvalidatedCount})</option>
                <option value="true_alarm">True Alarm ({trueCount})</option>
                <option value="false_alarm">False Alarm ({falseCount})</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="all">Semua Kategori</option>
                {ALARM_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value as 'all' | AlarmSeverity)}
                className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="all">Semua Severity</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari unit, IMEI, jenis alarm..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>

              {(hasActiveFeedFilter || Boolean(selectedImei)) && (
                <button
                  type="button"
                  onClick={resetAllFeedFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Filter
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 flex-1 min-h-0 max-h-[640px] xl:max-h-none overflow-y-auto">
            {filteredAlarms.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                Tidak ada alarm sesuai filter saat ini.
              </div>
            ) : (
              <>
              {filteredAlarms.slice(0, visibleLimit).map((alarm) => {
                const isNew = recentAlarmKeys.has(alarm.alarmKey);
                const borderLeft =
                  alarm.severity === 'critical'
                    ? 'border-l-red-500'
                    : alarm.severity === 'high'
                    ? 'border-l-orange-500'
                    : alarm.severity === 'medium'
                    ? 'border-l-amber-400'
                    : 'border-l-sky-500';

                return (
                  <div
                    key={alarm.alarmKey}
                    onClick={() => onInspectAlarm(alarm, filteredAlarms.slice(0, Math.max(visibleLimit, 200)))}
                    className={`p-3.5 border-l-4 ${borderLeft} hover:bg-slate-50 dark:hover:bg-slate-800/50 transition cursor-pointer ${
                      isNew ? 'animate-alarm-in' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      {alarm.media?.snapshotUrl && (
                        <SnapshotThumbnail
                          src={alarm.media.snapshotUrl}
                          alt="Snapshot"
                          occurredAt={alarm.occurredAt}
                          readyAt={alarm.media.readyAt}
                          className="w-16 h-12"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded border ${severityBadgeClass(alarm.severity)}`}
                          >
                            {alarm.severity}
                          </span>
                          <span className="font-semibold text-sm text-slate-900 dark:text-white">
                            {formatEventLabel(alarm.eventName)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${statusBadgeClass(alarm.status)}`}
                          >
                            {statusLabel(alarm.status)}
                          </span>
                          {alarm.validation ? (
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded border ${validationBadgeClass(alarm.validation)}`}
                            >
                              {validationLabel(alarm.validation)}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 text-[10px] font-medium uppercase rounded border bg-slate-100 dark:bg-slate-800/80 text-slate-500 border-slate-200 dark:border-slate-700">
                              BELUM VALIDASI
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {alarm.trackerName}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Gauge className="w-3.5 h-3.5 text-sky-500" />
                            {alarm.speedKmh} km/h
                          </span>
                          {alarm.media?.snapshotFile && (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <Camera className="w-3.5 h-3.5" /> Foto
                            </span>
                          )}
                          <span>
                            {formatTimeOnly(alarm.occurredAt)} ({formatRelativeTime(alarm.occurredAt)})
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {alarm.latitude !== null && (
                          <button
                            onClick={() => setFocusedAlarm(alarm)}
                            title="Fokus di peta"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-sky-500 hover:bg-sky-500/10 cursor-pointer"
                          >
                            <MapPin className="w-4 h-4" />
                          </button>
                        )}
                        {alarm.status === 'open' && (
                          <button
                            onClick={() => onQuickStatus(alarm, 'acknowledged')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" /> ACK
                          </button>
                        )}
                        {alarm.status !== 'resolved' && (
                          <button
                            onClick={() => onQuickStatus(alarm, 'resolved')}
                            title="Tandai selesai"
                            className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-300 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredAlarms.length > visibleLimit && (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <span className="text-slate-500">
                    Menampilkan <b className="text-slate-700 dark:text-slate-200">{visibleLimit}</b> dari{' '}
                    <b className="text-slate-700 dark:text-slate-200">{filteredAlarms.length}</b> alarm
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((n) => n + 100)}
                      className="px-3 py-1.5 rounded-lg font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 border border-sky-500/30 cursor-pointer"
                    >
                      Muat +100 Lagi
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(filteredAlarms.length)}
                      className="px-3 py-1.5 rounded-lg font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Tampilkan Semua ({filteredAlarms.length})
                    </button>
                  </div>
                </div>
              )}
              </>
            )}
          </div>
        </section>

        {/* Right: Live Map + Fleet Panel */}
        <section className="xl:col-span-5 flex flex-col gap-4 xl:h-[820px]">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs shrink-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-sky-500" />
                Live Production Fleet Map ({devices.length} Unit)
              </h2>
              <div className="flex items-center gap-2">
                {focusedAlarm && (
                  <button
                    onClick={() => setFocusedAlarm(null)}
                    className="text-xs text-sky-500 hover:underline cursor-pointer"
                  >
                    Reset Pin Alarm
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapManagerOpen(true)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    activeCustomMapsCount > 0
                      ? 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 border-sky-500/35'
                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  Custom Map
                  {customMaps.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-sky-500 text-white text-[10px] font-bold">
                      {activeCustomMapsCount}/{customMaps.length}
                    </span>
                  )}
                </button>
              </div>
            </div>
            <FleetMap
              devices={devices}
              focusedAlarm={focusedAlarm}
              selectedImei={selectedImei}
              darkMode={darkMode}
              heightClass="h-80"
              customMaps={customMaps}
              focusBounds={focusLayerBounds}
            />

            {/* Quick Multi-Layer Toggle Bar untuk Custom GeoTIFF Maps milik user aktif */}
            {customMaps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mr-0.5">
                  Layer GeoTIFF:
                </span>
                {customMaps.map((layer) => (
                  <div
                    key={layer.id}
                    className={`inline-flex items-center rounded-lg border text-[11px] overflow-hidden transition ${
                      layer.enabled
                        ? 'bg-sky-500/12 border-sky-500/35 text-sky-700 dark:text-sky-300'
                        : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={togglingMapId === layer.id}
                      onClick={() => handleQuickToggleCustomMap(layer)}
                      title={layer.enabled ? 'Matikan layer ini' : 'Aktifkan layer ini'}
                      className="inline-flex items-center gap-1 px-2 py-1 font-semibold hover:bg-sky-500/10 cursor-pointer disabled:opacity-50"
                    >
                      {layer.enabled ? (
                        <Eye className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <EyeOff className="w-3 h-3" />
                      )}
                      <span className="max-w-[130px] truncate">{layer.name}</span>
                    </button>
                    {layer.bounds && (
                      <button
                        type="button"
                        onClick={() => handleFocusCustomMap(layer)}
                        title={`Zoom ke area ${layer.name}`}
                        className="px-1.5 py-1 border-l border-current/15 hover:bg-sky-500/15 cursor-pointer"
                      >
                        <Crosshair className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Truck className="w-4 h-4 text-emerald-500" />
                Status Unit Production
                <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                  {onlineDevices}/{devices.length} Online
                </span>
              </h2>
              {selectedImei && (
                <button
                  onClick={() => onSelectDevice(null)}
                  className="text-xs font-semibold text-sky-500 hover:underline cursor-pointer"
                >
                  Semua Unit
                </button>
              )}
            </div>

            {/* Quick Unit Search + Online/Offline Filter Tabs */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-[11px]">
                {(
                  [
                    ['all', `Semua (${devices.length})`],
                    ['online', `Online (${onlineDevices})`],
                    ['offline', `Offline (${devices.length - onlineDevices})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setUnitStatusTab(k)}
                    className={`px-2 py-1 rounded-md font-semibold transition cursor-pointer ${
                      unitStatusTab === k
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 min-w-[120px]">
                <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={unitSearch}
                  onChange={(e) => setUnitSearch(e.target.value)}
                  placeholder="Cari unit..."
                  className="w-full pl-7 pr-2.5 py-1 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="space-y-2 flex-1 min-h-0 max-h-88 xl:max-h-none overflow-y-auto pr-1">
              {filteredDevices.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Tidak ada unit sesuai filter.
                </div>
              ) : (
                filteredDevices.map((dev) => {
                  const isSelected = dev.imei === selectedImei;
                  const isDriving = dev.online && dev.speedKmh > 0;
                  return (
                    <div
                      key={dev.imei}
                      onClick={() => onSelectDevice(isSelected ? null : dev.imei)}
                      className={`p-3 rounded-xl border transition cursor-pointer ${
                        isSelected
                          ? 'bg-sky-50/70 dark:bg-sky-950/25 border-sky-400 dark:border-sky-500/50 shadow-xs'
                          : 'bg-slate-50/80 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              dev.online
                                ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                                : 'bg-slate-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                              <span className="truncate">{dev.trackerName}</span>
                              {dev.online && (
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase shrink-0 ${
                                    isDriving
                                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {isDriving ? 'DRIVING' : 'PARKIR'}
                                </span>
                              )}
                              {escalatedImeiSet.has(dev.imei) && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-red-600 text-white animate-pulse shrink-0">
                                  FATIGUE RISK
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2 mt-0.5">
                              <span className="truncate">{formatNetworkType(dev.networkType)}</span>
                              <SignalBars signal={dev.gsmSignal} showValue={false} />
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs font-bold tabular-nums text-slate-800 dark:text-slate-200">
                            {dev.speedKmh} km/h
                          </div>
                          {dev.openAlarms24h > 0 ? (
                            <span className="text-[10px] font-bold tabular-nums text-rose-500">
                              {dev.openAlarms24h} open alarm
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              {formatRelativeTime(dev.lastSeenAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Modal Validasi Massal (True / False Alarm -> MS06 Production) */}
      {bulkValOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
          <div
            className="fixed inset-0"
            onClick={() => !bulkValBusy && setBulkValOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-sky-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Validasi Massal Alarm (Sync MS06)
                </h3>
              </div>
              <button
                disabled={bulkValBusy}
                onClick={() => setBulkValOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Pilihan cakupan alarm */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Cakupan Alarm Belum Divalidasi
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={bulkValBusy || filteredUnvalidated.length === 0}
                    onClick={() => setBulkValScope('filtered')}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer disabled:opacity-40 ${
                      bulkValScope === 'filtered'
                        ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div className="text-xs font-bold">Sesuai Filter Feed</div>
                    <div className="text-[11px] opacity-80">{filteredUnvalidated.length} alarm tampil</div>
                  </button>
                  <button
                    type="button"
                    disabled={bulkValBusy}
                    onClick={() => setBulkValScope('all')}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer disabled:opacity-40 ${
                      bulkValScope === 'all'
                        ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div className="text-xs font-bold">
                      {selectedDeviceName ? `Semua Unit ${selectedDeviceName}` : 'Semua (24 Jam)'}
                    </div>
                    <div className="text-[11px] opacity-80">
                      {scopedUnvalidatedCount} alarm
                    </div>
                  </button>
                </div>
              </div>

              {/* Pilihan True / False Alarm */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Status Validasi yang Dikirim ke MS06
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={bulkValBusy}
                    onClick={() => setBulkValIsTrue(true)}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      bulkValIsTrue
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    True Alarm
                  </button>
                  <button
                    type="button"
                    disabled={bulkValBusy}
                    onClick={() => setBulkValIsTrue(false)}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      !bulkValIsTrue
                        ? 'bg-rose-600 text-white border-rose-500 shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <XCircle className="w-4 h-4" />
                    False Alarm
                  </button>
                </div>
              </div>

              {/* Remark */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Handler Remark / Catatan (terkirim ke MS06)
                </label>
                <textarea
                  rows={2}
                  disabled={bulkValBusy}
                  value={bulkValRemark}
                  onChange={(e) => setBulkValRemark(e.target.value)}
                  placeholder="Contoh: Validasi massal akhir shift / False alarm uji coba..."
                  className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 resize-none"
                />
              </div>

              {bulkValResult && (
                <div
                  className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                    bulkValResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {bulkValResult.msg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={bulkValBusy}
                  onClick={() => setBulkValOpen(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {bulkValResult?.ok ? 'Tutup' : 'Batal'}
                </button>
                <button
                  type="button"
                  disabled={
                    bulkValBusy ||
                    (bulkValScope === 'filtered'
                      ? filteredUnvalidated.length === 0
                      : scopedUnvalidatedCount === 0)
                  }
                  onClick={handleConfirmBulkValidate}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white shadow-sm cursor-pointer disabled:opacity-50 ${
                    bulkValIsTrue
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {bulkValBusy ? (
                    <>
                      <InlineButtonLoader color="#ffffff" size="sm" />
                      Menyinkronkan ke MS06...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Validasi{' '}
                      {bulkValScope === 'filtered' ? filteredUnvalidated.length : scopedUnvalidatedCount}{' '}
                      Alarm
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Manajemen Custom GeoTIFF Map (Multi-Layer per User) */}
      <CustomMapManagerModal
        open={mapManagerOpen}
        userId={userId}
        layers={customMaps}
        onClose={() => setMapManagerOpen(false)}
        onChangeLayers={onCustomMapsChange}
        onFocusLayer={handleFocusCustomMap}
      />

      <FullScreenLoader
        open={bulkBusy || bulkValBusy}
        label={
          bulkValBusy
            ? 'Menyinkronkan validasi massal ke MS06...'
            : 'Memproses ACK massal...'
        }
        sublabel={
          bulkValBusy
            ? 'Mengirim status True/False alarm ke server produksi MS06'
            : 'Memperbarui status alarm open di dashboard'
        }
      />
    </div>
  );
}
