import { useMemo } from 'react';
import {
  Building2,
  Calendar,
  FileSpreadsheet,
  Filter,
  MapPinned,
  Printer,
  RefreshCw,
  RotateCcw,
  Route,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import type {
  AccountGroup,
  AlarmSeverity,
  AlarmStatus,
  AlarmValidationFilter,
  FleetDevice,
  GeofenceReportData,
  ReportSummary,
} from '../../types';
import { ALARM_CATEGORIES, formatEventLabel } from '../../utils/format';
import { AppLoader } from '../AppLoader';
import { DateTimeRangePicker } from '../DateTimeRangePicker';
import { SelectDropdown, type SelectOption } from '../SelectDropdown';
import { MAX_REPORT_RANGE_DAYS, type RangePreset } from './reportUtils';

const CATEGORY_DOT_CLASS: Record<string, string> = {
  DMS: 'bg-violet-500',
  ADAS: 'bg-sky-500',
  BSD: 'bg-amber-500',
  OVERSPEED: 'bg-rose-500',
};

const CATEGORY_OPTIONS: SelectOption[] = [
  { value: '', label: 'Semua Kategori' },
  ...ALARM_CATEGORIES.map((c) => ({
    value: c.value,
    label: c.label,
    dotClass: CATEGORY_DOT_CLASS[c.value] ?? 'bg-slate-400',
  })),
];

const SEVERITY_OPTIONS: SelectOption[] = [
  { value: '', label: 'Semua Severity' },
  { value: 'critical', label: 'Critical', dotClass: 'bg-rose-500' },
  { value: 'high', label: 'High', dotClass: 'bg-orange-500' },
  { value: 'medium', label: 'Medium', dotClass: 'bg-amber-400' },
  { value: 'low', label: 'Low', dotClass: 'bg-sky-500' },
];

const VALIDATION_OPTIONS: SelectOption[] = [
  { value: '', label: 'Semua Validasi' },
  { value: 'true_alarm', label: 'True Alarm (Valid)', dotClass: 'bg-emerald-500' },
  { value: 'false_alarm', label: 'False Alarm', dotClass: 'bg-slate-400' },
  { value: 'unvalidated', label: 'Belum Divalidasi', dotClass: 'bg-amber-400' },
];

const STATUS_OPTIONS: SelectOption[] = [
  { value: '', label: 'Semua Status' },
  { value: 'open', label: 'OPEN', dotClass: 'bg-rose-500' },
  { value: 'acknowledged', label: 'ACK', dotClass: 'bg-amber-400' },
  { value: 'resolved', label: 'RESOLVED', dotClass: 'bg-emerald-500' },
];

export type ReportSubTab = 'safety' | 'trip' | 'geofence';

interface ReportsFilterToolbarProps {
  reportTab: ReportSubTab;
  onReportTabChange: (next: ReportSubTab) => void;
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
  owner: string;
  preset: RangePreset;
  customFrom: string;
  customTo: string;
  rangeError: string | null;
  imei: string;
  areaName: string;
  areaOptions: GeofenceReportData['areaOptions'];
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
  onAreaNameChange: (next: string) => void;
  onCategoryChange: (next: string) => void;
  onSeverityChange: (next: '' | AlarmSeverity) => void;
  onEventCodeChange: (next: string) => void;
  onValidationChange: (next: AlarmValidationFilter) => void;
  onStatusChange: (next: '' | AlarmStatus) => void;
  onResetDimensionFilters: () => void;
}

export function ReportsFilterToolbar({
  reportTab,
  onReportTabChange,
  devices,
  accountGroups,
  owner,
  preset,
  customFrom,
  customTo,
  rangeError,
  imei,
  areaName,
  areaOptions,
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
  onAreaNameChange,
  onCategoryChange,
  onSeverityChange,
  onEventCodeChange,
  onValidationChange,
  onStatusChange,
  onResetDimensionFilters,
}: ReportsFilterToolbarProps) {
  const ownerOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Semua Akun Pemilik' },
      ...accountGroups.map((g) => ({
        value: g.account,
        label: g.displayLabel,
        badge: `${g.deviceCount} unit`,
        indent: g.depth >= 2 ? 1 : 0,
        dotClass: g.onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-400',
        keywords: g.account,
      })),
    ],
    [accountGroups]
  );

  const deviceOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: `Semua Unit (${devices.length})` },
      ...devices.map((d) => ({
        value: d.imei,
        label: d.trackerName,
        description: `IMEI ···${d.imei.slice(-6)}`,
        dotClass: d.online ? 'bg-emerald-500' : 'bg-slate-400',
        keywords: d.imei,
      })),
    ],
    [devices]
  );

  const eventSelectOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Semua Jenis Alarm' },
      ...eventOptions.map((e) => ({
        value: String(e.eventCode),
        label: formatEventLabel(e.eventName),
        badge: String(e.count),
        keywords: `${e.eventCode} ${e.eventName}`,
      })),
    ],
    [eventOptions]
  );

  const areaSelectOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: `Semua Area GeoFence (${areaOptions.length})` },
      ...areaOptions.map((a) => ({
        value: a.areaName,
        label: a.areaName,
        description: a.areaType || 'GeoFence',
        badge: `${a.entryExitCount}x`,
        dotClass: 'bg-violet-500',
        keywords: `${a.areaName} ${a.areaType}`,
      })),
    ],
    [areaOptions]
  );

  return (
    <div className="no-print rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
      {/* Baris 0: Sub-Tab Laporan (Safety & Alarm vs Trip Report vs GeoFence Report) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div
          role="tablist"
          aria-label="Jenis laporan"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'safety'}
            onClick={() => onReportTabChange('safety')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'safety'
                ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            Safety &amp; Alarm Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'trip'}
            onClick={() => onReportTabChange('trip')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'trip'
                ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Route className="w-3.5 h-3.5" aria-hidden="true" />
            Trip Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'geofence'}
            onClick={() => onReportTabChange('geofence')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'geofence'
                ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <MapPinned className="w-3.5 h-3.5" aria-hidden="true" />
            GeoFence Report
          </button>
        </div>

        <div className="text-[11px] text-slate-600 dark:text-slate-400">
          {reportTab === 'safety'
            ? 'Analitik alarm keselamatan, validasi AI, kecepatan & safety scorecard'
            : reportTab === 'trip'
              ? 'Ringkasan perjalanan armada: trip count, mileage (km), durasi & kecepatan'
              : 'Riwayat armada masuk & keluar area GeoFence beserta durasi tinggal (dwell time)'}
        </div>
      </div>

      {/* Baris 1: Preset Periode & Aksi */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800 text-xs">
          <Calendar className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 ml-1.5 mr-0.5" aria-hidden="true" />
          {(
            [
              ['today', 'Hari Ini'],
              ['24h', '24 Jam'],
              ['custom', 'Custom'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={preset === k}
              onClick={() => onSelectPreset(k)}
              className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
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
            type="button"
            onClick={onRefresh}
            disabled={blockingLoading}
            aria-busy={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors disabled:opacity-70 cursor-pointer"
          >
            {loading ? (
              <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Refresh
          </button>
          <a
            href={exportUrl}
            download
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Export CSV
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-xs transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" /> Print / PDF
          </button>
        </div>
      </div>

      {/* Baris 2: Filter Dimensi + Reset */}
      <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800/80">
        <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        {accountGroups.length > 0 && (
          <SelectDropdown
            value={owner}
            onChange={onOwnerChange}
            options={ownerOptions}
            icon={<Building2 className="w-3.5 h-3.5" />}
            ariaLabel="Filter Akun Pemilik"
            searchPlaceholder="Cari akun pemilik..."
            clearable
            menuMinWidth={240}
          />
        )}

        <SelectDropdown
          value={imei}
          onChange={onImeiChange}
          options={deviceOptions}
          icon={<Truck className="w-3.5 h-3.5" />}
          ariaLabel="Filter Unit"
          searchPlaceholder="Cari nama unit / IMEI..."
          clearable
          menuMinWidth={240}
        />

        {reportTab === 'geofence' && (
          <SelectDropdown
            value={areaName}
            onChange={onAreaNameChange}
            options={areaSelectOptions}
            icon={<MapPinned className="w-3.5 h-3.5" />}
            ariaLabel="Filter Area GeoFence"
            searchPlaceholder="Cari area GeoFence..."
            clearable
            menuMinWidth={250}
          />
        )}

        {reportTab === 'safety' && (
          <>
            <SelectDropdown
              value={category}
              onChange={onCategoryChange}
              options={CATEGORY_OPTIONS}
              ariaLabel="Filter Kategori Alarm"
              searchable={false}
              clearable
              menuMinWidth={185}
            />

            <SelectDropdown
              value={severity}
              onChange={(val) => onSeverityChange(val as '' | AlarmSeverity)}
              options={SEVERITY_OPTIONS}
              ariaLabel="Filter Severity Alarm"
              searchable={false}
              clearable
              menuMinWidth={165}
            />

            <SelectDropdown
              value={eventCode}
              onChange={onEventCodeChange}
              options={eventSelectOptions}
              ariaLabel="Filter Jenis Alarm"
              searchPlaceholder="Cari jenis alarm..."
              clearable
              menuMinWidth={260}
            />

            <SelectDropdown
              value={validation}
              onChange={(val) => onValidationChange(val as AlarmValidationFilter)}
              options={VALIDATION_OPTIONS}
              ariaLabel="Filter Validasi Alarm"
              searchable={false}
              clearable
              menuMinWidth={195}
            />

            <SelectDropdown
              value={status}
              onChange={(val) => onStatusChange(val as '' | AlarmStatus)}
              options={STATUS_OPTIONS}
              ariaLabel="Filter Status Alarm"
              searchable={false}
              clearable
              menuMinWidth={160}
            />
          </>
        )}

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
      {reportTab === 'safety' && (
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
      )}

      {reportTab === 'geofence' && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
          <span className="text-slate-400 font-semibold shrink-0 mr-1">Lompat ke:</span>
          {[
            ['#sec-geofence-summary', 'Ringkasan Area & Unit'],
            ['#sec-geofence-events', 'Riwayat Masuk / Keluar'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 hover:bg-violet-500/15 hover:text-violet-600 dark:hover:text-violet-300 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap transition"
            >
              {label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
