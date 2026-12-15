import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp } from 'lucide-react';
import type { ChartTheme } from './reportUtils';

export interface DailyTrendChartRow {
  date: string;
  label: string;
  total: number;
  dms: number;
  adasBsd: number;
  overspeed: number;
  critical: number;
  trueAlarms: number;
  falseAlarms: number;
  activeUnits: number;
}

interface DailyAlarmTrendCardProps {
  hasSelectedUnit: boolean;
  timezoneLabel: string;
  dailyTrendData: DailyTrendChartRow[];
  dailyAvg: number;
  dailyPeak: DailyTrendChartRow | null;
  mode: 'overview' | 'category';
  onModeChange: (mode: 'overview' | 'category') => void;
  chartTheme: ChartTheme;
}

export function DailyAlarmTrendCard({
  hasSelectedUnit,
  timezoneLabel,
  dailyTrendData,
  dailyAvg,
  dailyPeak,
  mode,
  onModeChange,
  chartTheme,
}: DailyAlarmTrendCardProps) {
  const { axisColor, gridColor, legendStyle, tooltipLabelStyle, tooltipStyle } = chartTheme;

  return (
    <div
      id="sec-daily-trend"
      className="scroll-mt-20 rounded-card bg-surface border border-line p-5 space-y-4 shadow-card"
    >
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-bold text-ink flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-accent" aria-hidden="true" />
            Tren Agregat Alarm Harian ({hasSelectedUnit ? 'Unit Terpilih' : 'Semua Unit'})
          </h3>
          <p className="text-xs text-ink-secondary">
            Agregasi total kejadian per hari ({timezoneLabel}) sepanjang rentang periode terpilih
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {dailyTrendData.length > 0 && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line text-ink-secondary">
                Rata-rata: <b className="font-mono tabular-nums text-ink">{dailyAvg}</b> /
                hari
              </span>
              {dailyPeak && dailyPeak.total > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-critical-soft border border-critical-line text-critical">
                  Puncak: <b className="font-mono">{dailyPeak.label}</b> ({dailyPeak.total})
                </span>
              )}
            </div>
          )}

          <div className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line text-xs">
            <button
              type="button"
              aria-pressed={mode === 'overview'}
              onClick={() => onModeChange('overview')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'overview'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              Total &amp; Validasi
            </button>
            <button
              type="button"
              aria-pressed={mode === 'category'}
              onClick={() => onModeChange('category')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'category'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              Per Kategori
            </button>
          </div>
        </div>
      </div>

      <div className="h-72">
        {dailyTrendData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-ink-muted">
            Belum ada data alarm pada rentang periode ini.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={dailyTrendData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelStyle={tooltipLabelStyle}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload;
                  return row
                    ? `${row.date} (${label}) · ${row.activeUnits} unit aktif`
                    : String(label);
                }}
              />
              <Legend wrapperStyle={legendStyle} />
              <Line
                type="monotone"
                dataKey="total"
                name="Total Alarm"
                stroke="#0ea5e9"
                strokeWidth={3}
                dot={{ r: dailyTrendData.length <= 2 ? 6 : 4, strokeWidth: 2, fill: '#0ea5e9' }}
                activeDot={{ r: 7 }}
              />
              {mode === 'overview' && (
                <Line
                  type="monotone"
                  dataKey="critical"
                  name="Critical"
                  stroke="#ef4444"
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              )}
              {mode === 'overview' && (
                <Line
                  type="monotone"
                  dataKey="trueAlarms"
                  name="True Alarm"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              )}
              {mode === 'overview' && (
                <Line
                  type="monotone"
                  dataKey="falseAlarms"
                  name="False Alarm"
                  stroke="#94a3b8"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={{ r: 3.5 }}
                />
              )}
              {mode === 'category' && (
                <Line
                  type="monotone"
                  dataKey="dms"
                  name="DMS"
                  stroke="#ef4444"
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              )}
              {mode === 'category' && (
                <Line
                  type="monotone"
                  dataKey="adasBsd"
                  name="ADAS / BSD"
                  stroke="#f97316"
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              )}
              {mode === 'category' && (
                <Line
                  type="monotone"
                  dataKey="overspeed"
                  name="Overspeed"
                  stroke="#8b5cf6"
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
