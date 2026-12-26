import { useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  FileSpreadsheet,
  Film,
  Filter,
  MapPinned,
  Navigation,
  Printer,
  RefreshCw,
  RotateCcw,
  Route,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../api';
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
import {
  MAX_HISTORY_TRACK_HOURS,
  MAX_MULTIMEDIA_HOURS,
  MAX_REPORT_RANGE_DAYS,
  type RangePreset,
} from './reportUtils';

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

export type ReportSubTab = 'safety' | 'trip' | 'geofence' | 'history' | 'multimedia';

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
  historyHasLoaded?: boolean;
  historyNeedsLoad?: boolean;
  multimediaHasLoaded?: boolean;
  multimediaNeedsLoad?: boolean;
  shiftDayStartHour?: number;
  shiftNightStartHour?: number;
  onSelectPreset: (next: RangePreset) => void;
  onApplyCustomRange: (nextFrom: string, nextTo: string) => void;
  onRefresh: () => void;
  onLoadHistoryTrack?: () => void;
  onLoadMultimedia?: () => void;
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
  historyHasLoaded = false,
  historyNeedsLoad = false,
  multimediaHasLoaded = false,
  multimediaNeedsLoad = false,
  shiftDayStartHour = 6,
  shiftNightStartHour = 18,
  onSelectPreset,
  onApplyCustomRange,
  onRefresh,
  onLoadHistoryTrack,
  onLoadMultimedia,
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
  const [exportingCsv, setExportingCsv] = useState(false);

  const handleExportCsv = async () => {
    if (exportingCsv || !exportUrl) return;
    setExportingCsv(true);
    try {
      const tag = new Date().toISOString().slice(0, 10);
      const fallbackName = `minesafedrive-${reportTab}-report-${tag}.csv`;
      await api.downloadFile(exportUrl, fallbackName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengekspor file CSV.';
      toast.error(msg);
    } finally {
      setExportingCsv(false);
    }
  };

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
      {
        value: '',
        label:
          reportTab === 'history' || reportTab === 'multimedia'
            ? `Pilih Unit (${devices.length})`
            : `Semua Unit (${devices.length})`,
      },
      ...devices.map((d) => ({
        value: d.imei,
        label: d.trackerName,
        description: `IMEI ···${d.imei.slice(-6)}`,
        dotClass: d.online ? 'bg-emerald-500' : 'bg-slate-400',
        keywords: d.imei,
      })),
    ],
    [devices, reportTab]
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
    <div className="no-print rounded-card bg-surface border border-line p-4 space-y-3 shadow-card">
      {/* Baris 0: Sub-Tab Laporan (Safety & Alarm vs Trip Report vs GeoFence Report) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-line">
        <div
          role="tablist"
          aria-label="Jenis laporan"
          className="inline-flex flex-wrap items-center gap-1 rounded-control bg-surface-subtle p-1 border border-line text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'safety'}
            onClick={() => onReportTabChange('safety')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'safety'
                ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                : 'text-ink-secondary hover:text-ink border border-transparent'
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
                ? 'bg-surface-elevated text-live shadow-card border border-line/70'
                : 'text-ink-secondary hover:text-ink border border-transparent'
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
                ? 'bg-surface-elevated text-violet-600 dark:text-violet-400 shadow-card border border-line/70'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            <MapPinned className="w-3.5 h-3.5" aria-hidden="true" />
            GeoFence Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'history'}
            onClick={() => onReportTabChange('history')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'history'
                ? 'bg-surface-elevated text-sky-600 dark:text-sky-400 shadow-card border border-line/70'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
            Tracking History
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportTab === 'multimedia'}
            onClick={() => onReportTabChange('multimedia')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              reportTab === 'multimedia'
                ? 'bg-surface-elevated text-amber-600 dark:text-amber-400 shadow-card border border-line/70'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            <Film className="w-3.5 h-3.5" aria-hidden="true" />
            Multimedia
          </button>
        </div>

        <div className="text-[11px] text-ink-secondary">
          {reportTab === 'safety'
            ? 'Analitik alarm keselamatan, validasi AI, kecepatan & safety scorecard'
            : reportTab === 'trip'
              ? 'Ringkasan perjalanan armada: trip count, mileage (km), durasi & kecepatan'
              : reportTab === 'geofence'
                ? 'Riwayat armada masuk & keluar area GeoFence beserta durasi tinggal (dwell time)'
                : reportTab === 'multimedia'
                  ? `Galeri & laporan DVR Files (Video & Image) per unit (maks. 1 hari / ${MAX_MULTIMEDIA_HOURS} jam)`
                  : `Pemutaran ulang rute GPS unit (playback), titik berhenti & alarm safety (maks. ${MAX_HISTORY_TRACK_HOURS} jam)`}
        </div>
      </div>

      {/* Baris 1: Preset Periode & Aksi */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-control bg-surface-subtle p-1 border border-line text-xs">
          <Calendar className="w-3.5 h-3.5 text-ink-muted ml-1.5 mr-0.5" aria-hidden="true" />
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
                  ? 'bg-accent-solid text-white shadow-card'
                  : 'text-ink-secondary hover:bg-surface hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {reportTab === 'history' ? (
            <button
              type="button"
              onClick={onLoadHistoryTrack}
              disabled={!imei || blockingLoading}
              aria-busy={blockingLoading}
              title={!imei ? 'Pilih satu unit terlebih dahulu' : 'Muat rute GPS Tracking History'}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                !historyHasLoaded || historyNeedsLoad
                  ? 'bg-accent-solid hover:bg-accent-hover text-white shadow-card'
                  : 'bg-surface-subtle hover:border-line-strong text-ink border border-line'
              }`}
            >
              {blockingLoading ? (
                <AppLoader variant="orbit" size="xs" color="#ffffff" />
              ) : (
                <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {!historyHasLoaded || historyNeedsLoad ? 'Tampilkan Tracking' : 'Muat Ulang Tracking'}
            </button>
          ) : reportTab === 'multimedia' ? (
            <button
              type="button"
              onClick={onLoadMultimedia}
              disabled={!imei || blockingLoading}
              aria-busy={blockingLoading}
              title={!imei ? 'Pilih satu unit terlebih dahulu' : 'Muat daftar DVR Video & Image'}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                !multimediaHasLoaded || multimediaNeedsLoad
                  ? 'bg-accent-solid hover:bg-accent-hover text-white shadow-card'
                  : 'bg-surface-subtle hover:border-line-strong text-ink border border-line'
              }`}
            >
              {blockingLoading ? (
                <AppLoader variant="orbit" size="xs" color="#ffffff" />
              ) : (
                <Film className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {!multimediaHasLoaded || multimediaNeedsLoad
                ? 'Tampilkan Multimedia'
                : 'Muat Ulang Multimedia'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefresh}
              disabled={blockingLoading}
              aria-busy={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface-subtle hover:border-line-strong text-ink border border-line transition-colors disabled:opacity-70 cursor-pointer"
            >
              {loading ? (
                <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Refresh
            </button>
          )}
          {(reportTab === 'history' && !historyHasLoaded) ||
          (reportTab === 'multimedia' && !multimediaHasLoaded) ? (
            <button
              type="button"
              disabled
              title={
                reportTab === 'multimedia'
                  ? 'Muat Multimedia terlebih dahulu untuk mengekspor CSV'
                  : 'Muat Tracking History terlebih dahulu untuk mengekspor CSV'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/40 text-white/80 cursor-not-allowed"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Export CSV
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv}
              aria-busy={exportingCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-card transition-colors disabled:opacity-60 cursor-pointer"
            >
              {exportingCsv ? (
                <AppLoader variant="orbit" size="xs" color="#ffffff" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {exportingCsv ? 'Mengunduh...' : 'Export CSV'}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white shadow-card transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" /> Print / PDF
          </button>
        </div>
      </div>

      {/* Baris 2: Filter Dimensi + Reset */}
      <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-line">
        <Filter className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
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
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border border-critical-line transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset Filter
          </button>
        )}
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line text-xs">
          <span className="text-ink-secondary font-medium">
            Rentang Custom{' '}
            <span className="text-[11px] text-ink-muted">
              (maks.{' '}
              {reportTab === 'history'
                ? `${MAX_HISTORY_TRACK_HOURS} jam`
                : reportTab === 'multimedia'
                  ? `1 hari / ${MAX_MULTIMEDIA_HOURS} jam`
                  : `${MAX_REPORT_RANGE_DAYS} hari`}
              )
            </span>
            :
          </span>
          <DateTimeRangePicker
            fromValue={customFrom}
            toValue={customTo}
            defaultOpen
            maxRangeDays={MAX_REPORT_RANGE_DAYS}
            maxRangeHours={
              reportTab === 'history'
                ? MAX_HISTORY_TRACK_HOURS
                : reportTab === 'multimedia'
                  ? MAX_MULTIMEDIA_HOURS
                  : undefined
            }
            shiftDayStartHour={shiftDayStartHour}
            shiftNightStartHour={shiftNightStartHour}
            onApply={onApplyCustomRange}
          />
          {rangeError && <span className="text-xs font-medium text-critical">{rangeError}</span>}
        </div>
      )}

      {/* Section Quick-Jump Bar */}
      {reportTab === 'safety' && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-line text-[11px]">
          <span className="text-ink-muted font-semibold shrink-0 mr-1">Lompat ke:</span>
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
              className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line hover:bg-accent-soft hover:text-accent hover:border-accent-line text-ink-secondary font-medium whitespace-nowrap transition-colors"
            >
              {label}
            </a>
          ))}
        </div>
      )}

      {reportTab === 'geofence' && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-line text-[11px]">
          <span className="text-ink-muted font-semibold shrink-0 mr-1">Lompat ke:</span>
          {[
            ['#sec-geofence-summary', 'Ringkasan Area & Unit'],
            ['#sec-geofence-events', 'Riwayat Masuk / Keluar'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line hover:bg-violet-500/15 hover:text-violet-600 dark:hover:text-violet-300 text-ink-secondary font-medium whitespace-nowrap transition-colors"
            >
              {label}
            </a>
          ))}
        </div>
      )}

      {reportTab === 'history' && historyHasLoaded && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-line text-[11px]">
          <span className="text-ink-muted font-semibold shrink-0 mr-1">Lompat ke:</span>
          {[
            ['#sec-history-kpi', 'Ringkasan Rute'],
            ['#sec-history-map', 'Peta Playback'],
            ['#sec-history-speed', 'Profil Kecepatan'],
            ['#sec-history-events', 'Stop & Alarm Safety'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line hover:bg-accent-soft hover:text-accent hover:border-accent-line text-ink-secondary font-medium whitespace-nowrap transition-colors"
            >
              {label}
            </a>
          ))}
        </div>
      )}

      {reportTab === 'multimedia' && multimediaHasLoaded && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-line text-[11px]">
          <span className="text-ink-muted font-semibold shrink-0 mr-1">Lompat ke:</span>
          {[
            ['#sec-media-kpi', 'Ringkasan DVR'],
            ['#sec-media-gallery', 'Galeri & Daftar File'],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line hover:bg-accent-soft hover:text-accent hover:border-accent-line text-ink-secondary font-medium whitespace-nowrap transition-colors"
            >
              {label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
