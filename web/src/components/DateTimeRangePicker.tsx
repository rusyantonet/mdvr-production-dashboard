import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ChevronLeft, ChevronRight, Clock, Moon, Sun, X } from 'lucide-react';
import { SelectDropdown, type SelectOption } from './SelectDropdown';

interface DateTimeRangePickerProps {
  fromValue: string; // YYYY-MM-DDTHH:mm (local)
  toValue: string;   // YYYY-MM-DDTHH:mm (local)
  defaultOpen?: boolean;
  maxRangeDays?: number;
  maxRangeHours?: number;
  shiftDayStartHour?: number;
  shiftNightStartHour?: number;
  onApply: (from: string, to: string) => void;
}

const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_HEADERS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

const HOUR_OPTIONS: SelectOption[] = HOURS.map((h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')} jam`,
}));

const MINUTE_OPTIONS: SelectOption[] = MINUTES.map((m) => ({
  value: String(m),
  label: `${String(m).padStart(2, '0')} mnt`,
}));

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseLocalStr(str: string, fallback: Date): Date {
  if (!str) return new Date(fallback);
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? new Date(fallback) : d;
}

function toLocalStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatReadable(d: Date): string {
  return `${pad2(d.getDate())} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function DateTimeRangePicker({
  fromValue,
  toValue,
  defaultOpen = false,
  maxRangeDays = 31,
  maxRangeHours,
  shiftDayStartHour = 6,
  shiftNightStartHour = 18,
  onApply,
}: DateTimeRangePickerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(defaultOpen);

  const initialDates = useMemo(() => {
    const now = new Date();
    const todayStart = startOfDay(now);
    return {
      from: parseLocalStr(fromValue, todayStart),
      to: parseLocalStr(toValue, now),
    };
  }, [fromValue, toValue]);

  const [draftFrom, setDraftFrom] = useState<Date>(() => initialDates.from);
  const [draftTo, setDraftTo] = useState<Date>(() => initialDates.to);
  const [viewYear, setViewYear] = useState<number>(() => initialDates.to.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => initialDates.to.getMonth());
  const [picking, setPicking] = useState<'start' | 'end'>('start');

  // Sinkronkan draft saat popover dibuka
  useEffect(() => {
    if (open) {
      setDraftFrom(initialDates.from);
      setDraftTo(initialDates.to);
      setViewYear(initialDates.to.getFullYear());
      setViewMonth(initialDates.to.getMonth());
      setPicking('start');
    }
  }, [open, initialDates]);

  // Tutup saat klik di luar atau tekan Esc (abaikan klik/Esc saat SelectDropdown portal sedang aktif)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-select-dropdown-portal="true"]')) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-select-dropdown-portal="true"]')) return;
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Bangun grid 42 hari (Senin .. Minggu) untuk bulan aktif
  const calendarDays = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = (firstOfMonth.getDay() + 6) % 7; // Senin = 0, Minggu = 6
    const gridStart = new Date(viewYear, viewMonth, 1 - startWeekday);
    const days: Array<{ date: Date; inMonth: boolean; ymd: string }> = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      days.push({
        date: d,
        inMonth: d.getMonth() === viewMonth,
        ymd: toYmd(d),
      });
    }
    return days;
  }, [viewYear, viewMonth]);

  const todayYmd = toYmd(new Date());
  const fromYmd = toYmd(draftFrom);
  const toYmdStr = toYmd(draftTo);
  const isInvalidOrder = draftFrom.getTime() > draftTo.getTime();
  const maxSpanMs =
    typeof maxRangeHours === 'number' && maxRangeHours > 0
      ? maxRangeHours * 3600 * 1000 + 60 * 1000
      : maxRangeDays > 0
        ? maxRangeDays * 24 * 3600 * 1000 + 60 * 1000
        : 0;
  const isExceedingMaxRange =
    maxSpanMs > 0 && !isInvalidOrder && draftTo.getTime() - draftFrom.getTime() > maxSpanMs;

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleDayClick = (clickedDate: Date) => {
    if (picking === 'start') {
      const nextFrom = new Date(
        clickedDate.getFullYear(),
        clickedDate.getMonth(),
        clickedDate.getDate(),
        draftFrom.getHours(),
        draftFrom.getMinutes()
      );
      setDraftFrom(nextFrom);
      if (nextFrom.getTime() > draftTo.getTime()) {
        const nextTo = new Date(
          clickedDate.getFullYear(),
          clickedDate.getMonth(),
          clickedDate.getDate(),
          23,
          59
        );
        setDraftTo(nextTo);
      }
      setPicking('end');
    } else {
      const candidateEnd = new Date(
        clickedDate.getFullYear(),
        clickedDate.getMonth(),
        clickedDate.getDate(),
        draftTo.getHours(),
        draftTo.getMinutes()
      );
      // Jika klik tanggal lebih awal dari tanggal mulai, otomatis tukar rapi
      if (startOfDay(candidateEnd).getTime() < startOfDay(draftFrom).getTime()) {
        const swappedFrom = new Date(
          clickedDate.getFullYear(),
          clickedDate.getMonth(),
          clickedDate.getDate(),
          draftFrom.getHours(),
          draftFrom.getMinutes()
        );
        const swappedTo = new Date(
          draftFrom.getFullYear(),
          draftFrom.getMonth(),
          draftFrom.getDate(),
          draftTo.getHours(),
          draftTo.getMinutes()
        );
        setDraftFrom(swappedFrom);
        setDraftTo(swappedTo);
      } else {
        setDraftTo(candidateEnd);
      }
      setPicking('start');
    }
  };

  const setFromTime = (hour: number, minute: number) => {
    setDraftFrom(
      new Date(draftFrom.getFullYear(), draftFrom.getMonth(), draftFrom.getDate(), hour, minute)
    );
  };

  const setToTime = (hour: number, minute: number) => {
    setDraftTo(
      new Date(draftTo.getFullYear(), draftTo.getMonth(), draftTo.getDate(), hour, minute)
    );
  };

  const applyTimePreset = (mode: 'full_day' | 'day_shift' | 'night_shift' | 'until_now') => {
    if (mode === 'full_day') {
      setFromTime(0, 0);
      setToTime(23, 59);
      return;
    }
    if (mode === 'day_shift') {
      const start = new Date(
        draftFrom.getFullYear(),
        draftFrom.getMonth(),
        draftFrom.getDate(),
        shiftDayStartHour,
        0
      );
      const endDayOffset = shiftNightStartHour > shiftDayStartHour ? 0 : 1;
      const end = new Date(
        draftFrom.getFullYear(),
        draftFrom.getMonth(),
        draftFrom.getDate() + endDayOffset,
        shiftNightStartHour,
        0
      );
      setDraftFrom(start);
      setDraftTo(end);
      return;
    }
    if (mode === 'night_shift') {
      const start = new Date(
        draftFrom.getFullYear(),
        draftFrom.getMonth(),
        draftFrom.getDate(),
        shiftNightStartHour,
        0
      );
      const endDayOffset = shiftDayStartHour > shiftNightStartHour ? 0 : 1;
      const end = new Date(
        draftFrom.getFullYear(),
        draftFrom.getMonth(),
        draftFrom.getDate() + endDayOffset,
        shiftDayStartHour,
        0
      );
      setDraftFrom(start);
      setDraftTo(end);
      return;
    }
    if (mode === 'until_now') {
      setDraftTo(new Date());
    }
  };

  const handleConfirm = () => {
    if (isInvalidOrder) return;
    onApply(toLocalStr(draftFrom), toLocalStr(draftTo));
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      {/* Trigger Pill */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-control text-xs font-medium border transition-colors cursor-pointer ${
          open
            ? 'bg-accent-soft border-accent-line text-accent shadow-card'
            : 'bg-surface-subtle border-line-strong text-ink hover:border-accent-line'
        }`}
      >
        <Calendar className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
        <span className="font-mono tabular-nums">{formatReadable(initialDates.from)}</span>
        <span className="text-ink-muted">→</span>
        <span className="font-mono tabular-nums">{formatReadable(initialDates.to)}</span>
      </button>

      {/* Interactive Calendar & Time Popover */}
      {open && (
        <div className="absolute left-0 mt-2 z-50 w-[min(94vw,640px)] rounded-modal bg-surface-elevated border border-line-strong shadow-modal overflow-hidden">
          {/* Top Summary Bar */}
          <div className="px-4 py-3 bg-surface-subtle border-b border-line flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setPicking('start');
                  setViewYear(draftFrom.getFullYear());
                  setViewMonth(draftFrom.getMonth());
                }}
                className={`px-2.5 py-1 rounded-lg border text-left transition-colors cursor-pointer ${
                  picking === 'start'
                    ? 'bg-accent-soft border-accent-line text-accent'
                    : 'bg-surface border-line text-ink-secondary hover:text-ink'
                }`}
              >
                <div className="text-[10px] uppercase font-bold opacity-75">Dari (Mulai)</div>
                <div className="font-mono tabular-nums font-semibold text-[11px]">{formatReadable(draftFrom)}</div>
              </button>
              <span className="text-ink-muted font-bold">→</span>
              <button
                type="button"
                onClick={() => {
                  setPicking('end');
                  setViewYear(draftTo.getFullYear());
                  setViewMonth(draftTo.getMonth());
                }}
                className={`px-2.5 py-1 rounded-lg border text-left transition-colors cursor-pointer ${
                  picking === 'end'
                    ? 'bg-accent-soft border-accent-line text-accent'
                    : 'bg-surface border-line text-ink-secondary hover:text-ink'
                }`}
              >
                <div className="text-[10px] uppercase font-bold opacity-75">Sampai (Selesai)</div>
                <div className="font-mono tabular-nums font-semibold text-[11px]">{formatReadable(draftTo)}</div>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup pemilih rentang tanggal"
              className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-surface transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-line">
            {/* Left: Visual Month Calendar */}
            <div className="md:col-span-7 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Bulan sebelumnya"
                  className="p-1.5 rounded-lg hover:bg-surface-subtle text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  title="Bulan sebelumnya"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="text-sm font-bold text-ink">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </div>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  aria-label="Bulan berikutnya"
                  className="p-1.5 rounded-lg hover:bg-surface-subtle text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  title="Bulan berikutnya"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center">
                {DAY_HEADERS.map((d) => (
                  <div
                    key={d}
                    className="text-[10px] font-bold uppercase text-ink-muted py-1"
                  >
                    {d}
                  </div>
                ))}
                {calendarDays.map(({ date, inMonth, ymd }) => {
                  const isStart = ymd === fromYmd;
                  const isEnd = ymd === toYmdStr;
                  const isInRange = ymd > fromYmd && ymd < toYmdStr;
                  const isToday = ymd === todayYmd;

                  let cellClass = inMonth
                    ? 'text-ink hover:bg-surface-subtle'
                    : 'text-ink-muted/50 hover:bg-surface-subtle/60';

                  if (isInRange) {
                    cellClass =
                      'bg-accent-soft text-accent hover:opacity-90 rounded-md';
                  }
                  if (isStart || isEnd) {
                    cellClass =
                      'bg-accent-solid text-white font-bold shadow-card hover:bg-accent-hover rounded-lg';
                  }

                  return (
                    <button
                      key={ymd}
                      type="button"
                      onClick={() => handleDayClick(date)}
                      className={`relative h-8 w-full text-xs font-mono tabular-nums transition-colors flex items-center justify-center rounded-lg cursor-pointer ${cellClass}`}
                    >
                      <span>{date.getDate()}</span>
                      {isToday && !isStart && !isEnd && (
                        <span className="absolute bottom-1 w-1 h-1 rounded-full bg-accent" />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] text-ink-secondary">
                {picking === 'start'
                  ? 'Klik tanggal pada kalender untuk memilih tanggal mulai.'
                  : 'Sekarang klik tanggal selesai pada kalender.'}
              </div>
            </div>

            {/* Right: Time Selectors & Shift Shortcuts */}
            <div className="md:col-span-5 p-4 flex flex-col justify-between gap-4 bg-surface-subtle/60">
              <div className="space-y-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Clock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  Atur Waktu (Jam : Menit)
                </div>

                {/* Waktu Mulai */}
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-ink-secondary">
                    Waktu Mulai ({pad2(draftFrom.getDate())} {SHORT_MONTHS[draftFrom.getMonth()]})
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <SelectDropdown
                      value={String(draftFrom.getHours())}
                      onChange={(val) => setFromTime(Number(val), draftFrom.getMinutes())}
                      options={HOUR_OPTIONS}
                      highlightActive={false}
                      searchable={false}
                      variant="surface"
                      mono
                      menuMinWidth={112}
                      ariaLabel="Jam Mulai"
                      className="w-full"
                    />
                    <SelectDropdown
                      value={String(draftFrom.getMinutes())}
                      onChange={(val) => setFromTime(draftFrom.getHours(), Number(val))}
                      options={MINUTE_OPTIONS}
                      highlightActive={false}
                      searchable={false}
                      variant="surface"
                      mono
                      menuMinWidth={112}
                      ariaLabel="Menit Mulai"
                      className="w-full"
                    />
                  </div>
                </div>

                {/* Waktu Selesai */}
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-ink-secondary">
                    Waktu Selesai ({pad2(draftTo.getDate())} {SHORT_MONTHS[draftTo.getMonth()]})
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <SelectDropdown
                      value={String(draftTo.getHours())}
                      onChange={(val) => setToTime(Number(val), draftTo.getMinutes())}
                      options={HOUR_OPTIONS}
                      highlightActive={false}
                      searchable={false}
                      variant="surface"
                      mono
                      menuMinWidth={112}
                      ariaLabel="Jam Selesai"
                      className="w-full"
                    />
                    <SelectDropdown
                      value={String(draftTo.getMinutes())}
                      onChange={(val) => setToTime(draftTo.getHours(), Number(val))}
                      options={MINUTE_OPTIONS}
                      highlightActive={false}
                      searchable={false}
                      variant="surface"
                      mono
                      menuMinWidth={112}
                      ariaLabel="Menit Selesai"
                      className="w-full"
                    />
                  </div>
                </div>

                {/* Shortcut Shift & Waktu Cepat */}
                <div className="space-y-1.5 pt-1 border-t border-line">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Shortcut Waktu Cepat
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => applyTimePreset('full_day')}
                      className="px-2 py-1.5 rounded-lg bg-surface border border-line hover:border-accent-line text-ink font-medium transition-colors cursor-pointer"
                    >
                      00:00 – 23:59
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset('until_now')}
                      className="px-2 py-1.5 rounded-lg bg-surface border border-line hover:border-accent-line text-ink font-medium transition-colors cursor-pointer"
                    >
                      Sampai Sekarang
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset('day_shift')}
                      title={`Shift Siang (${pad2(shiftDayStartHour)}:00 – ${pad2(shiftNightStartHour)}:00)`}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-warning-soft border border-warning-line hover:opacity-90 text-warning font-medium transition-opacity cursor-pointer"
                    >
                      <Sun className="w-3 h-3" aria-hidden="true" /> Shift Siang
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset('night_shift')}
                      title={`Shift Malam (${pad2(shiftNightStartHour)}:00 – ${pad2(shiftDayStartHour)}:00)`}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/30 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-medium transition-colors cursor-pointer"
                    >
                      <Moon className="w-3 h-3" aria-hidden="true" /> Shift Malam
                    </button>
                  </div>
                </div>
              </div>

              {isInvalidOrder && (
                <div className="text-[11px] font-medium text-critical bg-critical-soft border border-critical-line rounded-lg px-2.5 py-1.5">
                  Waktu mulai harus lebih kecil atau sama dengan waktu selesai.
                </div>
              )}

              {isExceedingMaxRange && (
                <div className="text-[11px] font-medium text-critical bg-critical-soft border border-critical-line rounded-lg px-2.5 py-1.5">
                  {typeof maxRangeHours === 'number' && maxRangeHours > 0
                    ? `Rentang maksimal adalah ${maxRangeHours} jam. Perkecil rentang waktu untuk melanjutkan.`
                    : `Rentang maksimal adalah ${maxRangeDays} hari. Perkecil rentang tanggal untuk melanjutkan.`}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isInvalidOrder || isExceedingMaxRange}
                  onClick={handleConfirm}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Terapkan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
