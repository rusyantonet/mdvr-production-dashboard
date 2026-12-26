export type RangePreset = 'today' | '24h' | 'custom';

export const MAX_REPORT_RANGE_DAYS = 31;
export const MAX_HISTORY_TRACK_HOURS = 24;
export const MAX_MULTIMEDIA_HOURS = 24;
const MAX_REPORT_RANGE_MS = MAX_REPORT_RANGE_DAYS * 24 * 3600 * 1000 + 60 * 1000;

export interface ChartTheme {
  axisColor: string;
  gridColor: string;
  cursorFill: string;
  legendStyle: {
    fontSize: number;
    color: string;
  };
  tooltipLabelStyle: {
    color: string;
    fontWeight: number;
  };
  tooltipItemStyle: {
    color: string;
  };
  tooltipStyle: {
    backgroundColor: string;
    borderColor: string;
    color: string;
    borderRadius: string;
    fontSize: string;
    boxShadow: string;
  };
}

export function buildChartTheme(darkMode: boolean): ChartTheme {
  return {
    axisColor: darkMode ? '#94a3b8' : '#475569',
    gridColor: darkMode ? '#1b2840' : '#dbe3ee',
    cursorFill: darkMode ? 'rgba(56, 189, 248, 0.1)' : 'rgba(2, 132, 199, 0.1)',
    legendStyle: {
      fontSize: 12,
      color: darkMode ? '#cbd5e1' : '#334155',
    },
    tooltipLabelStyle: {
      color: darkMode ? '#f1f5f9' : '#0b1220',
      fontWeight: 600,
    },
    tooltipItemStyle: {
      color: darkMode ? '#e2e8f0' : '#1e293b',
    },
    tooltipStyle: {
      backgroundColor: darkMode ? 'rgba(18, 28, 49, 0.96)' : 'rgba(255, 255, 255, 0.98)',
      borderColor: darkMode ? '#2c4063' : '#bcc9db',
      color: darkMode ? '#f1f5f9' : '#0b1220',
      borderRadius: '12px',
      fontSize: '12px',
      boxShadow: darkMode
        ? '0 14px 32px rgba(0, 0, 0, 0.55)'
        : '0 10px 25px -5px rgba(15, 23, 42, 0.14)',
    },
  };
}

export function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function computeRange(
  preset: RangePreset,
  customFrom: string,
  customTo: string,
  maxRangeHours?: number
) {
  const now = new Date();
  if (preset === 'custom') {
    const fDate = customFrom ? new Date(customFrom) : null;
    const tDate = customTo ? new Date(customTo) : null;
    const fromValid = fDate && !Number.isNaN(fDate.getTime()) ? fDate : null;
    const toValid = tDate && !Number.isNaN(tDate.getTime()) ? tDate : null;
    const invalidOrder = Boolean(fromValid && toValid && fromValid.getTime() > toValid.getTime());
    const limitMs =
      typeof maxRangeHours === 'number' && maxRangeHours > 0
        ? maxRangeHours * 3600 * 1000 + 60 * 1000
        : MAX_REPORT_RANGE_MS;
    const exceedsMaxRange = Boolean(
      fromValid &&
        toValid &&
        !invalidOrder &&
        toValid.getTime() - fromValid.getTime() > limitMs
    );
    return {
      from: fromValid ? fromValid.toISOString() : undefined,
      to: toValid ? toValid.toISOString() : undefined,
      invalidOrder,
      exceedsMaxRange,
    };
  }
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.toISOString(), to: now.toISOString(), invalidOrder: false, exceedsMaxRange: false };
  }
  const start = new Date(now.getTime() - 24 * 3600 * 1000);
  return { from: start.toISOString(), to: now.toISOString(), invalidOrder: false, exceedsMaxRange: false };
}

export function formatDayShort(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}

export function formatBucketLabel(bucket: string, granularity: 'hour' | 'day'): string {
  if (granularity === 'hour') {
    const d = new Date(bucket);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
  }
  return bucket;
}

export const BAR_COLORS: Record<string, string> = {
  critical: '#ef4444',
  high: '#f97316',
  medium: '#eab308',
  low: '#38bdf8',
};

export function heatmapCellClass(intensity: number, count: number): string {
  if (count === 0) {
    return 'bg-surface-subtle text-ink-muted border-line';
  }
  if (intensity >= 0.75) {
    return 'bg-red-600 text-white border-red-500 shadow-sm shadow-red-600/30';
  }
  if (intensity >= 0.5) {
    return 'bg-orange-500 text-white border-orange-400';
  }
  if (intensity >= 0.25) {
    return 'bg-amber-400/90 text-slate-950 border-amber-400';
  }
  return 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/35';
}
