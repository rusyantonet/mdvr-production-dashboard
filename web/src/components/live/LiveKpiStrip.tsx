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
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs flex flex-col justify-between h-full">
        <div className="flex items-center justify-between text-xs font-medium text-slate-500">
          <span>Armada Online</span>
          <span className="p-1.5 rounded-lg bg-emerald-500/10">
            <Radio
              className={`w-3.5 h-3.5 ${onlineDevices > 0 ? 'text-emerald-500' : 'text-slate-400'}`}
            />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {onlineDevices}
          </span>
          <span className="text-xs tabular-nums text-slate-400">/ {devices.length} unit</span>
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
          <span>{devices.filter((d) => d.online && d.speedKmh > 0).length} bergerak</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-500">
            {devices.filter((d) => d.online && d.speedKmh === 0).length} parkir
          </span>
        </div>
      </div>

      <button
        onClick={onToggleOpenFilter}
        className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
          alarmSummary.open > 0
            ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-500/40'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
          <span>Alarm Open (24j)</span>
          <BellRing
            className={`w-4 h-4 ${
              alarmSummary.open > 0 ? 'text-rose-500 animate-pulse' : 'text-slate-400'
            }`}
          />
        </div>
        <div className="mt-2 text-2xl font-bold text-rose-600 dark:text-rose-400">
          {alarmSummary.open}
        </div>
        <div className="mt-1 text-[11px] text-slate-500">Total {alarmSummary.total} alarm (24j)</div>
      </button>

      <button
        onClick={onToggleCriticalFilter}
        className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
          severityFilter === 'critical'
            ? 'bg-red-50 dark:bg-red-950/30 border-red-400 dark:border-red-500/50'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-red-500/40'
        }`}
      >
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Critical Alarm</span>
          <AlertOctagon
            className={`w-4 h-4 ${criticalCount > 0 ? 'text-red-500' : 'text-slate-400'}`}
          />
        </div>
        <div className="mt-2 text-2xl font-extrabold tabular-nums text-red-600 dark:text-red-400">
          {criticalCount}
        </div>
        <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
          {criticalCount > 0
            ? `${criticalOpenCount} open · ${Math.max(0, criticalCount - criticalOpenCount)} ditangani`
            : 'Tidak ada pelanggaran'}
        </div>
      </button>

      <button
        onClick={onToggleOverspeedFilter}
        className={`text-left rounded-2xl p-4 border shadow-xs transition cursor-pointer flex flex-col justify-between h-full ${
          categoryFilter === 'OVERSPEED'
            ? 'bg-violet-50 dark:bg-violet-950/30 border-violet-400 dark:border-violet-500/50'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-violet-500/40'
        }`}
      >
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Overspeed</span>
          <Gauge
            className={`w-4 h-4 ${overspeedCount > 0 ? 'text-violet-500' : 'text-slate-400'}`}
          />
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
        onClick={onCycleTrueFalseFilter}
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
          <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {trueCount}
          </span>
          <span className="text-xs text-slate-400">/</span>
          <span className="text-lg font-bold text-slate-500 dark:text-slate-400">{falseCount}</span>
        </div>
        <div className="mt-1 text-[11px] text-slate-500">
          {accuracyPct !== null ? `Akurasi AI ${accuracyPct}%` : 'Belum ada validasi'}
        </div>
      </button>

      <button
        onClick={onToggleUnvalidatedFilter}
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
        <div className="mt-1 text-[11px] text-slate-500">Segera validasi alarm</div>
      </button>
    </div>
  );
}
