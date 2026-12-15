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
      <div className="rounded-card bg-surface border border-line p-4 shadow-card flex flex-col justify-between h-full">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>Armada Online</span>
          <span className="p-1.5 rounded-lg bg-live-soft shrink-0">
            <Radio
              className={`w-3.5 h-3.5 ${onlineDevices > 0 ? 'text-live' : 'text-ink-muted'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-2xl font-extrabold font-mono tabular-nums text-ink">
            {onlineDevices}
          </span>
          <span className="text-xs font-mono tabular-nums text-ink-secondary">
            / {devices.length} unit
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-live font-semibold tabular-nums">
          <span>{devices.filter((d) => d.online && d.speedKmh > 0).length} bergerak</span>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <span className="text-ink-secondary font-medium">
            {devices.filter((d) => d.online && d.speedKmh === 0).length} parkir
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={onToggleOpenFilter}
        className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer flex flex-col justify-between h-full ${
          alarmSummary.open > 0
            ? 'bg-critical-soft border-critical-line'
            : 'bg-surface border-line hover:border-critical-line'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>Alarm Open (24j)</span>
          <span className="p-1.5 rounded-lg bg-critical-soft shrink-0">
            <BellRing
              className={`w-3.5 h-3.5 ${
                alarmSummary.open > 0 ? 'text-critical animate-pulse' : 'text-ink-muted'
              }`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-critical">
          {alarmSummary.open}
        </div>
        <div className="mt-1 text-[11px] text-ink-secondary tabular-nums">
          Total {alarmSummary.total} alarm (24j)
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleCriticalFilter}
        aria-pressed={severityFilter === 'critical'}
        className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer flex flex-col justify-between h-full ${
          severityFilter === 'critical'
            ? 'bg-critical-soft border-critical-line ring-1 ring-critical/25'
            : 'bg-surface border-line hover:border-critical-line'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>Critical Alarm</span>
          <span className="p-1.5 rounded-lg bg-critical-soft shrink-0">
            <AlertOctagon
              className={`w-3.5 h-3.5 ${criticalCount > 0 ? 'text-critical' : 'text-ink-muted'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-critical">
          {criticalCount}
        </div>
        <div className="mt-1 text-[11px] text-ink-secondary tabular-nums">
          {criticalCount > 0
            ? `${criticalOpenCount} open · ${Math.max(0, criticalCount - criticalOpenCount)} ditangani`
            : 'Tidak ada pelanggaran'}
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleOverspeedFilter}
        aria-pressed={categoryFilter === 'OVERSPEED'}
        className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer flex flex-col justify-between h-full ${
          categoryFilter === 'OVERSPEED'
            ? 'bg-violet-500/12 border-violet-500/45 ring-1 ring-violet-500/20'
            : 'bg-surface border-line hover:border-violet-500/40'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>Overspeed</span>
          <span className="p-1.5 rounded-lg bg-violet-500/12 shrink-0">
            <Gauge
              className={`w-3.5 h-3.5 ${overspeedCount > 0 ? 'text-violet-500 dark:text-violet-400' : 'text-ink-muted'}`}
              aria-hidden="true"
            />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-violet-600 dark:text-violet-400">
          {overspeedCount}
        </div>
        <div className="mt-1 text-[11px] text-ink-secondary tabular-nums">
          {overspeedCount > 0
            ? `${overspeedOpenCount} open · maks ${overspeedMaxKmh} km/h`
            : 'Tidak ada pelanggaran'}
        </div>
      </button>

      <button
        type="button"
        onClick={onCycleTrueFalseFilter}
        aria-pressed={validationFilter === 'true_alarm' || validationFilter === 'false_alarm'}
        className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer flex flex-col justify-between h-full ${
          validationFilter === 'true_alarm' || validationFilter === 'false_alarm'
            ? 'bg-live-soft border-live-line ring-1 ring-live/20'
            : 'bg-surface border-line hover:border-live-line'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>True / False Alarm</span>
          <span className="p-1.5 rounded-lg bg-live-soft shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-live" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
          <span className="text-2xl font-extrabold text-live">
            {trueCount}
          </span>
          <span className="text-xs text-ink-muted" aria-hidden="true">/</span>
          <span className="text-lg font-bold text-ink-secondary">{falseCount}</span>
        </div>
        <div className="mt-1 text-[11px] text-ink-secondary tabular-nums">
          {accuracyPct !== null ? `Akurasi AI ${accuracyPct}%` : 'Belum ada validasi'}
        </div>
      </button>

      <button
        type="button"
        onClick={onToggleUnvalidatedFilter}
        aria-pressed={validationFilter === 'unvalidated'}
        className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer flex flex-col justify-between h-full ${
          validationFilter === 'unvalidated'
            ? 'bg-warning-soft border-warning-line ring-1 ring-warning/20'
            : 'bg-surface border-line hover:border-warning-line'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-secondary">
          <span>Belum Divalidasi</span>
          <span className="p-1.5 rounded-lg bg-warning-soft shrink-0">
            <ClipboardCheck className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-warning">
          {unvalidatedCount}
        </div>
        <div className="mt-1 text-[11px] text-ink-secondary">
          Segera validasi alarm
        </div>
      </button>
    </div>
  );
}
