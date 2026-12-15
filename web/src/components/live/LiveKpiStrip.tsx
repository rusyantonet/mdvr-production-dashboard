import {
  AlertOctagon,
  BellRing,
  ClipboardCheck,
  Gauge,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { AlarmSeverity, FleetDevice } from '../../types';

interface LiveKpiStripProps {
  devices: FleetDevice[];
  onlineDevices: number;
  alarmSummary: {
    total: number;
    open: number;
  };
  criticalCount: number;
  criticalOpenCount: number;
  overspeedCount: number;
  overspeedOpenCount: number;
  overspeedMaxKmh: number;
  trueCount: number;
  falseCount: number;
  unvalidatedCount: number;
  accuracyPct: number | null;
  severityFilter: 'all' | AlarmSeverity;
  categoryFilter: string;
  validationFilter: 'all' | 'unvalidated' | 'true_alarm' | 'false_alarm';
  onToggleOpenFilter: () => void;
  onToggleCriticalFilter: () => void;
  onToggleOverspeedFilter: () => void;
  onCycleTrueFalseFilter: () => void;
  onToggleUnvalidatedFilter: () => void;
}

export function LiveKpiStrip({
  devices,
  onlineDevices,
  alarmSummary,
  criticalCount,
  criticalOpenCount,
  overspeedCount,
  overspeedOpenCount,
  overspeedMaxKmh,
  trueCount,
  falseCount,
  unvalidatedCount,
  accuracyPct,
  severityFilter,
  categoryFilter,
  validationFilter,
  onToggleOpenFilter,
  onToggleCriticalFilter,
  onToggleOverspeedFilter,
  onCycleTrueFalseFilter,
  onToggleUnvalidatedFilter,
}: LiveKpiStripProps) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 items-stretch">
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800/90 p-4 shadow-xs flex flex-col justify-between h-full">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <span>Armada Online</span>
          <span className="p-1.5 rounded-lg bg-emerald-500/12 shrink-0">
            <Radio
              className={`w-3.5 h-3.5 ${onlineDevices > 0 ? 'text-emerald-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {onlineDevices}
          </span>
          <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
            / {devices.length} unit
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium tabular-nums">
          <span>{devices.filter((d) => d.online && d.speedKmh > 0).length} bergerak</span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="text-slate-600 dark:text-slate-400">
            {devices.filter((d) => d.online && d.speedKmh === 0).length} parkir
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={onToggleOpenFilter}
        className={`text-left rounded-2xl p-4 border shadow-xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between h-full ${
          alarmSummary.open > 0
            ? 'bg-rose-50/90 dark:bg-rose-950/30 border-rose-300 dark:border-rose-500/40 hover:border-rose-400 dark:hover:border-rose-400/60'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800/90 hover:border-rose-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
          <span>Alarm Open (24j)</span>
          <span className="p-1.5 rounded-lg bg-rose-500/12 shrink-0">
            <BellRing
              className={`w-3.5 h-3.5 ${
                alarmSummary.open > 0 ? 'text-rose-500 animate-pulse' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
          {alarmSummary.open}
        </div>
        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          Total {alarmSummary.total} alarm (24j)
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleCriticalFilter}
        aria-pressed={severityFilter === 'critical'}
        className={`text-left rounded-2xl p-4 border shadow-xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between h-full ${
          severityFilter === 'critical'
            ? 'bg-red-50/90 dark:bg-red-950/30 border-red-400 dark:border-red-500/60 ring-1 ring-red-500/20'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800/90 hover:border-red-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <span>Critical Alarm</span>
          <span className="p-1.5 rounded-lg bg-red-500/12 shrink-0">
            <AlertOctagon
              className={`w-3.5 h-3.5 ${criticalCount > 0 ? 'text-red-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold tabular-nums text-red-600 dark:text-red-400">
          {criticalCount}
        </div>
        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          {criticalCount > 0
            ? `${criticalOpenCount} open · ${Math.max(0, criticalCount - criticalOpenCount)} ditangani`
            : 'Tidak ada pelanggaran'}
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleOverspeedFilter}
        aria-pressed={categoryFilter === 'OVERSPEED'}
        className={`text-left rounded-2xl p-4 border shadow-xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between h-full ${
          categoryFilter === 'OVERSPEED'
            ? 'bg-violet-50/90 dark:bg-violet-950/30 border-violet-400 dark:border-violet-500/60 ring-1 ring-violet-500/20'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800/90 hover:border-violet-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <span>Overspeed</span>
          <span className="p-1.5 rounded-lg bg-violet-500/12 shrink-0">
            <Gauge
              className={`w-3.5 h-3.5 ${overspeedCount > 0 ? 'text-violet-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold tabular-nums text-violet-600 dark:text-violet-400">
          {overspeedCount}
        </div>
        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          {overspeedCount > 0
            ? `${overspeedOpenCount} open · maks ${overspeedMaxKmh} km/h`
            : 'Tidak ada pelanggaran'}
        </div>
      </button>

      <button
        type="button"
        onClick={onCycleTrueFalseFilter}
        aria-pressed={validationFilter === 'true_alarm' || validationFilter === 'false_alarm'}
        className={`text-left rounded-2xl p-4 border shadow-xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between h-full ${
          validationFilter === 'true_alarm' || validationFilter === 'false_alarm'
            ? 'bg-emerald-50/90 dark:bg-emerald-950/25 border-emerald-400 dark:border-emerald-500/60 ring-1 ring-emerald-500/20'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800/90 hover:border-emerald-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <span>True / False Alarm</span>
          <span className="p-1.5 rounded-lg bg-emerald-500/12 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-2 tabular-nums">
          <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {trueCount}
          </span>
          <span className="text-xs text-slate-400" aria-hidden="true">/</span>
          <span className="text-lg font-bold text-slate-600 dark:text-slate-400">{falseCount}</span>
        </div>
        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          {accuracyPct !== null ? `Akurasi AI ${accuracyPct}%` : 'Belum ada validasi'}
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleUnvalidatedFilter}
        aria-pressed={validationFilter === 'unvalidated'}
        className={`text-left rounded-2xl p-4 border shadow-xs hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between h-full ${
          validationFilter === 'unvalidated'
            ? 'bg-amber-50/90 dark:bg-amber-950/25 border-amber-400 dark:border-amber-500/60 ring-1 ring-amber-500/20'
            : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800/90 hover:border-amber-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <span>Belum Divalidasi</span>
          <span className="p-1.5 rounded-lg bg-amber-500/12 shrink-0">
            <ClipboardCheck className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
          {unvalidatedCount}
        </div>
        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
          Segera validasi alarm
        </div>
      </button>
    </div>
  );
}
