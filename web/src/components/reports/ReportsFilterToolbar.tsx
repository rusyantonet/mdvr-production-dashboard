import {
  Calendar,
  FileSpreadsheet,
  Filter,
  Printer,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type {
  AccountGroup,
  AlarmSeverity,
  AlarmStatus,
  AlarmValidationFilter,
  FleetDevice,
  ReportSummary,
} from '../../types';
import { ALARM_CATEGORIES, formatEventLabel } from '../../utils/format';
import { AppLoader } from '../AppLoader';
import { DateTimeRangePicker } from '../DateTimeRangePicker';
import { MAX_REPORT_RANGE_DAYS, type RangePreset } from './reportUtils';

interface ReportsFilterToolbarProps {
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
  owner: string;
  preset: RangePreset;
  customFrom: string;
  customTo: string;
  rangeError: string | null;
  imei: string;
  category: string;
  severity: '' | AlarmSeverity;
  eventCode: string;
  validation: AlarmValidationFilter;
  status: '' | AlarmStatus;
  eventOptions: ReportSummary['byEvent'];
  hasDimensionFilters: boolean;
  loading: boolean;
  blockingLoading: boolean;
  exportUrl: string;
  onSelectPreset: (next: RangePreset) => void;
  onApplyCustomRange: (nextFrom: string, nextTo: string) => void;
  onRefresh: () => void;
  onOwnerChange: (next: string) => void;
  onImeiChange: (next: string) => void;
  onCategoryChange: (next: string) => void;
  onSeverityChange: (next: '' | AlarmSeverity) => void;
  onEventCodeChange: (next: string) => void;
  onValidationChange: (next: AlarmValidationFilter) => void;
  onStatusChange: (next: '' | AlarmStatus) => void;
  onResetDimensionFilters: () => void;
}

export function ReportsFilterToolbar({
  devices,
  accountGroups,
  owner,
  preset,
  customFrom,
  customTo,
  rangeError,
  imei,
  category,
  severity,
  eventCode,
  validation,
  status,
  eventOptions,
  hasDimensionFilters,
  loading,
  blockingLoading,
  exportUrl,
  onSelectPreset,
  onApplyCustomRange,
  onRefresh,
  onOwnerChange,
  onImeiChange,
  onCategoryChange,
  onSeverityChange,
  onEventCodeChange,
  onValidationChange,
  onStatusChange,
  onResetDimensionFilters,
}: ReportsFilterToolbarProps) {
  return (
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
              onClick={() => onSelectPreset(k)}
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
            onClick={onRefresh}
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
        {accountGroups.length > 0 && (
          <select
            value={owner}
            onChange={(e) => onOwnerChange(e.target.value)}
            aria-label="Filter Akun Pemilik"
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">Semua Akun Pemilik</option>
            {accountGroups.map((g) => (
              <option key={g.account} value={g.account}>
                {g.depth >= 2 ? '└ ' : ''}
                {g.displayLabel} ({g.deviceCount} unit)
              </option>
            ))}
          </select>
        )}

        <select
          value={imei}
          onChange={(e) => onImeiChange(e.target.value)}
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
          onChange={(e) => onCategoryChange(e.target.value)}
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
          onChange={(e) => onSeverityChange(e.target.value as '' | AlarmSeverity)}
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
          onChange={(e) => onEventCodeChange(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        >
          <option value="">Semua Jenis Alarm</option>
          {eventOptions.map((e) => (
            <option key={e.eventCode} value={e.eventCode}>
              {formatEventLabel(e.eventName)} ({e.count})
            </option>
          ))}
        </select>

        <select
          value={validation}
          onChange={(e) => onValidationChange(e.target.value as AlarmValidationFilter)}
          className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        >
          <option value="">Semua Validasi</option>
          <option value="true_alarm">True Alarm (Valid)</option>
          <option value="false_alarm">False Alarm</option>
          <option value="unvalidated">Belum Divalidasi</option>
        </select>

        <select
          value={status}
          onChange={(e) => onStatusChange(e.target.value as '' | AlarmStatus)}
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
            onClick={onResetDimensionFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> Reset Filter
          </button>
        )}
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
          <span className="text-slate-500 font-medium">
            Rentang Custom <span className="text-[11px] text-slate-400">(maks. {MAX_REPORT_RANGE_DAYS} hari)</span>:
          </span>
          <DateTimeRangePicker
            fromValue={customFrom}
            toValue={customTo}
            defaultOpen
            maxRangeDays={MAX_REPORT_RANGE_DAYS}
            onApply={onApplyCustomRange}
          />
          {rangeError && <span className="text-xs font-medium text-rose-500">{rangeError}</span>}
        </div>
      )}

      {/* Section Quick-Jump Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
        <span className="text-slate-400 font-semibold shrink-0 mr-1">Lompat ke:</span>
        {[
          ['#sec-dms-shift', 'Jam Rawan DMS'],
          ['#sec-charts', 'Severity & Distribusi'],
          ['#sec-validation-chart', 'True vs False'],
          ['#sec-daily-trend', 'Tren Harian'],
          ['#sec-speed', 'Speed & Overspeed'],
          ['#sec-scorecard', 'Safety Scorecard'],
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
  );
}
