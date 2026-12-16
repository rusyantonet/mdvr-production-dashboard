import { useMemo } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  Gauge,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AlarmRecord, AlarmSeverity, AlarmStatus } from '../../types';
import {
  ALARM_CATEGORIES,
  formatEventLabel,
  formatRelativeTime,
  formatTimeOnly,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../../utils/format';
import { InlineButtonLoader } from '../AppLoader';
import { SelectDropdown, type SelectOption } from '../SelectDropdown';
import { SnapshotThumbnail } from '../SnapshotThumbnail';

const CATEGORY_DOT_CLASS: Record<string, string> = {
  DMS: 'bg-violet-500',
  ADAS: 'bg-sky-500',
  BSD: 'bg-amber-500',
  OVERSPEED: 'bg-rose-500',
};

const SEVERITY_OPTIONS: SelectOption[] = [
  { value: 'all', label: 'Semua Severity' },
  { value: 'critical', label: 'Critical', dotClass: 'bg-rose-500' },
  { value: 'high', label: 'High', dotClass: 'bg-orange-500' },
  { value: 'medium', label: 'Medium', dotClass: 'bg-amber-400' },
  { value: 'low', label: 'Low', dotClass: 'bg-sky-500' },
];

const CATEGORY_OPTIONS: SelectOption[] = [
  { value: 'all', label: 'Semua Kategori' },
  ...ALARM_CATEGORIES.map((c) => ({
    value: c.value,
    label: c.label,
    dotClass: CATEGORY_DOT_CLASS[c.value] ?? 'bg-slate-400',
  })),
];

interface LiveAlarmFeedPanelProps {
  filteredAlarms: AlarmRecord[];
  recentAlarmKeys: Set<string>;
  visibleLimit: number;
  selectedImei: string | null;
  selectedDeviceName: string | null;
  selectedOwnerLabel: string | null;
  scopedOpenCount: number;
  scopedUnvalidatedCount: number;
  unvalidatedCount: number;
  trueCount: number;
  falseCount: number;
  statusFilter: 'all' | AlarmStatus;
  validationFilter: 'all' | 'unvalidated' | 'true_alarm' | 'false_alarm';
  categoryFilter: string;
  severityFilter: 'all' | AlarmSeverity;
  search: string;
  hasActiveFeedFilter: boolean;
  bulkBusy: boolean;
  onStatusFilterChange: (next: 'all' | AlarmStatus) => void;
  onValidationFilterChange: (next: 'all' | 'unvalidated' | 'true_alarm' | 'false_alarm') => void;
  onCategoryFilterChange: (next: string) => void;
  onSeverityFilterChange: (next: 'all' | AlarmSeverity) => void;
  onSearchChange: (next: string) => void;
  onResetAllFilters: () => void;
  onClearSelectedDevice: () => void;
  onClearSelectedOwner: () => void;
  onOpenBulkValidate: () => void;
  onBulkAck: () => Promise<void>;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
  onFocusAlarm: (alarm: AlarmRecord) => void;
  onQuickStatus: (alarm: AlarmRecord, status: AlarmStatus) => Promise<void>;
  onLoadMore: () => void;
  onShowAll: () => void;
}

export function LiveAlarmFeedPanel({
  filteredAlarms,
  recentAlarmKeys,
  visibleLimit,
  selectedImei,
  selectedDeviceName,
  selectedOwnerLabel,
  scopedOpenCount,
  scopedUnvalidatedCount,
  unvalidatedCount,
  trueCount,
  falseCount,
  statusFilter,
  validationFilter,
  categoryFilter,
  severityFilter,
  search,
  hasActiveFeedFilter,
  bulkBusy,
  onStatusFilterChange,
  onValidationFilterChange,
  onCategoryFilterChange,
  onSeverityFilterChange,
  onSearchChange,
  onResetAllFilters,
  onClearSelectedDevice,
  onClearSelectedOwner,
  onOpenBulkValidate,
  onBulkAck,
  onInspectAlarm,
  onFocusAlarm,
  onQuickStatus,
  onLoadMore,
  onShowAll,
}: LiveAlarmFeedPanelProps) {
  const validationOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: 'Semua Validasi' },
      {
        value: 'unvalidated',
        label: 'Belum Divalidasi',
        dotClass: 'bg-amber-400',
        badge: String(unvalidatedCount),
      },
      {
        value: 'true_alarm',
        label: 'True Alarm',
        dotClass: 'bg-emerald-500',
        badge: String(trueCount),
      },
      {
        value: 'false_alarm',
        label: 'False Alarm',
        dotClass: 'bg-slate-400',
        badge: String(falseCount),
      },
    ],
    [unvalidatedCount, trueCount, falseCount]
  );

  return (
    <section className="xl:col-span-7 rounded-card bg-surface border border-line overflow-hidden shadow-card flex flex-col xl:h-[calc(100vh-225px)] xl:min-h-[760px]">
      <div className="p-4 border-b border-line space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-base font-bold text-ink flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-critical" aria-hidden="true" />
              Production Alarm Feed (24 Jam Terakhir)
              <span className="text-xs font-mono font-semibold tabular-nums px-2 py-0.5 rounded-full bg-surface-subtle border border-line text-ink-secondary">
                {filteredAlarms.length}
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              {selectedOwnerLabel && (
                <button
                  type="button"
                  onClick={onClearSelectedOwner}
                  className="text-xs text-accent hover:underline mt-0.5 cursor-pointer"
                >
                  Akun: {selectedOwnerLabel} · Klik untuk semua akun
                </button>
              )}
              {selectedImei && (
                <button
                  type="button"
                  onClick={onClearSelectedDevice}
                  className="text-xs text-accent hover:underline mt-0.5 cursor-pointer"
                >
                  Unit terpilih ({selectedImei}) · Klik untuk semua unit
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {scopedUnvalidatedCount > 0 && (
              <button
                type="button"
                onClick={onOpenBulkValidate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-soft hover:bg-accent-solid hover:text-white text-accent border border-accent-line transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                {selectedDeviceName
                  ? `Validasi Unit (${scopedUnvalidatedCount})`
                  : `Validasi Semua (${scopedUnvalidatedCount})`}
              </button>
            )}
            {scopedOpenCount > 0 && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={onBulkAck}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-warning-soft hover:opacity-90 text-warning border border-warning-line disabled:opacity-50 transition-opacity cursor-pointer"
              >
                {bulkBusy ? (
                  <InlineButtonLoader color="#f59e0b" size="xs" />
                ) : (
                  <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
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
          <div className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line text-xs">
            {(['all', 'open', 'acknowledged', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={statusFilter === st}
                onClick={() => onStatusFilterChange(st)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-surface-elevated text-ink shadow-card border border-line/70'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                {st === 'all' ? 'Semua' : statusLabel(st)}
              </button>
            ))}
          </div>

          <SelectDropdown
            value={validationFilter}
            onChange={(val) =>
              onValidationFilterChange(
                val as 'all' | 'unvalidated' | 'true_alarm' | 'false_alarm'
              )
            }
            options={validationOptions}
            defaultValue="all"
            clearable
            searchable={false}
            ariaLabel="Filter Validasi Alarm"
            menuMinWidth={205}
          />

          <SelectDropdown
            value={categoryFilter}
            onChange={onCategoryFilterChange}
            options={CATEGORY_OPTIONS}
            defaultValue="all"
            clearable
            searchable={false}
            ariaLabel="Filter Kategori Alarm"
            menuMinWidth={185}
          />

          <SelectDropdown
            value={severityFilter}
            onChange={(val) => onSeverityFilterChange(val as 'all' | AlarmSeverity)}
            options={SEVERITY_OPTIONS}
            defaultValue="all"
            clearable
            searchable={false}
            ariaLabel="Filter Severity Alarm"
            menuMinWidth={165}
          />

          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cari unit, driver, IMEI, jenis alarm..."
              aria-label="Cari alarm berdasarkan unit, nama driver, IMEI, atau jenis alarm"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-surface-subtle border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
            />
          </div>

          {(hasActiveFeedFilter || Boolean(selectedImei)) && (
            <button
              type="button"
              onClick={onResetAllFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border border-critical-line transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset Filter
            </button>
          )}
        </div>
      </div>

      <div className="divide-y divide-line/80 flex-1 min-h-0 max-h-[640px] xl:max-h-none overflow-y-auto">
        {filteredAlarms.length === 0 ? (
          <div className="p-12 text-center text-sm text-ink-secondary">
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
                  onClick={() =>
                    onInspectAlarm(alarm, filteredAlarms.slice(0, Math.max(visibleLimit, 200)))
                  }
                  className={`p-3.5 border-l-4 ${borderLeft} hover:bg-surface-subtle transition-colors cursor-pointer ${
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
                        <span className="font-semibold text-sm text-ink">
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
                          <span className="px-1.5 py-0.5 text-[10px] font-medium uppercase rounded border bg-surface-subtle text-ink-secondary border-line">
                            BELUM VALIDASI
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center gap-3 flex-wrap text-xs text-ink-secondary">
                        <span className="font-semibold text-ink">
                          {alarm.trackerName}
                        </span>
                        {alarm.driverName && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-subtle border border-line text-[11px] font-medium text-ink"
                            title={`Driver: ${alarm.driverName}`}
                          >
                            <User className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                            <span className="truncate max-w-[160px]">{alarm.driverName}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Gauge className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                          {alarm.speedKmh} km/h
                        </span>
                        {alarm.media?.snapshotFile && (
                          <span className="inline-flex items-center gap-1 text-live">
                            <Camera className="w-3.5 h-3.5" aria-hidden="true" /> Foto
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-ink-muted">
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
                          type="button"
                          onClick={() => onFocusAlarm(alarm)}
                          title="Fokus di peta"
                          aria-label={`Fokus ${alarm.trackerName} di peta`}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-accent hover:bg-accent-soft transition-colors cursor-pointer"
                        >
                          <MapPin className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                      {alarm.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => onQuickStatus(alarm, 'acknowledged')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium bg-warning-soft hover:opacity-90 text-warning border border-warning-line transition-opacity cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" /> ACK
                        </button>
                      )}
                      {alarm.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => onQuickStatus(alarm, 'resolved')}
                          title="Tandai selesai"
                          aria-label={`Tandai selesai alarm ${alarm.trackerName}`}
                          className="p-1.5 rounded-lg bg-live-soft hover:opacity-90 text-live border border-live-line transition-opacity cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredAlarms.length > visibleLimit && (
              <div className="p-3.5 bg-surface-subtle flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="text-ink-secondary">
                  Menampilkan <b className="font-mono tabular-nums text-ink">{visibleLimit}</b>{' '}
                  dari <b className="font-mono tabular-nums text-ink">{filteredAlarms.length}</b>{' '}
                  alarm
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onLoadMore}
                    className="px-3 py-1.5 rounded-lg font-semibold bg-accent-soft hover:bg-accent-solid hover:text-white text-accent border border-accent-line transition-colors cursor-pointer"
                  >
                    Muat +100 Lagi
                  </button>
                  <button
                    type="button"
                    onClick={onShowAll}
                    className="px-3 py-1.5 rounded-lg font-semibold bg-surface-elevated hover:border-line-strong text-ink border border-line transition-colors cursor-pointer"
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
  );
}
