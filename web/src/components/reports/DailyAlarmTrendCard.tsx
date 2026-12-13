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
      className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs"
    >
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-sky-500" />
            Tren Agregat Alarm Harian ({hasSelectedUnit ? 'Unit Terpilih' : 'Semua Unit'})
          </h3>
          <p className="text-xs text-slate-500">
            Agregasi total kejadian per hari ({timezoneLabel}) sepanjang rentang periode terpilih
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {dailyTrendData.length > 0 && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                Rata-rata: <b className="font-mono text-slate-900 dark:text-white">{dailyAvg}</b> /
                hari
              </span>
              {dailyPeak && dailyPeak.total > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300">
                  Puncak: <b className="font-mono">{dailyPeak.label}</b> ({dailyPeak.total})
                </span>
              )}
            </div>
          )}

          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => onModeChange('overview')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                mode === 'overview'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Total &amp; Validasi
            </button>
            <button
              type="button"
              onClick={() => onModeChange('category')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                mode === 'category'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Per Kategori
            </button>
          </div>
        </div>
      </div>

      <div className="h-72">
        {dailyTrendData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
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
