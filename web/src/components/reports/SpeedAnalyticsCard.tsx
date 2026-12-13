import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Gauge } from 'lucide-react';
import type { SpeedAnalytics } from '../../types';
import type { ChartTheme } from './reportUtils';

interface DailySpeedChartRow {
  date: string;
  label: string;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  overspeedCount: number;
  overspeedPeakKmh: number | null;
}

interface SpeedAnalyticsCardProps {
  speedAnalytics: SpeedAnalytics;
  dailySpeedData: DailySpeedChartRow[];
  mode: 'unit' | 'daily';
  onModeChange: (mode: 'unit' | 'daily') => void;
  chartTheme: ChartTheme;
}

export function SpeedAnalyticsCard({
  speedAnalytics,
  dailySpeedData,
  mode,
  onModeChange,
  chartTheme,
}: SpeedAnalyticsCardProps) {
  const { axisColor, gridColor, cursorFill, legendStyle, tooltipLabelStyle, tooltipStyle } =
    chartTheme;
  const speedByUnitData = speedAnalytics.byUnit || [];
  const overspeedUnits = speedByUnitData.filter((u) => u.hasOverspeed);

  return (
    <div
      id="sec-speed"
      className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs"
    >
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Gauge className="w-4 h-4 text-sky-500" />
            Average Speed Armada &amp; Deteksi Overspeed
          </h3>
          <p className="text-xs text-slate-500">
            Rata-rata &amp; puncak kecepatan seluruh unit dalam rentang periode terpilih; titik/bar
            merah menandai kejadian Overspeed
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-[11px] flex-wrap">
            <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-700 dark:text-sky-300">
              Avg Armada: <b className="font-mono">{speedAnalytics.fleetAvgSpeedKmh} km/h</b>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300">
              Max: <b className="font-mono">{speedAnalytics.fleetMaxSpeedKmh} km/h</b>
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg border font-semibold ${
                speedAnalytics.totalOverspeedEvents > 0
                  ? 'bg-red-500/15 border-red-500/35 text-red-600 dark:text-red-300'
                  : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {speedAnalytics.totalOverspeedEvents > 0
                ? `Overspeed: ${speedAnalytics.totalOverspeedEvents}x (${speedAnalytics.overspeedUnitsCount} unit)`
                : 'Tidak ada Overspeed'}
            </span>
          </div>

          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => onModeChange('unit')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                mode === 'unit'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Per Unit
            </button>
            <button
              type="button"
              onClick={() => onModeChange('daily')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                mode === 'daily'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Tren Harian
            </button>
          </div>
        </div>
      </div>

      <div className="h-72">
        {mode === 'unit' ? (
          speedByUnitData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Belum ada data kecepatan pada rentang periode ini.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={speedByUnitData}
                margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis dataKey="trackerName" tick={{ fill: axisColor, fontSize: 11 }} />
                <YAxis
                  unit=" km/h"
                  allowDecimals={false}
                  tick={{ fill: axisColor, fontSize: 10 }}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  cursor={{ fill: cursorFill }}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload;
                    if (!row) return String(label);
                    return row.hasOverspeed
                      ? `${row.trackerName} · OVERSPEED ${row.overspeedCount}x`
                      : `${row.trackerName} (${row.sampleCount} sampel)`;
                  }}
                />
                <Legend wrapperStyle={legendStyle} />
                <Bar
                  dataKey="avgSpeedKmh"
                  name="Avg Speed (km/h)"
                  fill="#0ea5e9"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                >
                  {speedByUnitData.map((entry) => (
                    <Cell
                      key={entry.imei}
                      fill={entry.hasOverspeed ? '#f59e0b' : '#0ea5e9'}
                    />
                  ))}
                </Bar>
                <Line
                  type="monotone"
                  dataKey="maxSpeedKmh"
                  name="Max Speed (km/h)"
                  stroke="#f97316"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  dot={{ r: 3.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="overspeedPeakKmh"
                  name="Puncak Overspeed (km/h)"
                  stroke="#ef4444"
                  strokeWidth={0}
                  connectNulls={false}
                  dot={{ r: 7, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                  activeDot={{ r: 9, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )
        ) : dailySpeedData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            Belum ada data kecepatan harian pada rentang periode ini.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={dailySpeedData}
              margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
              <YAxis
                yAxisId="left"
                unit=" km/h"
                allowDecimals={false}
                tick={{ fill: axisColor, fontSize: 10 }}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                allowDecimals={false}
                tick={{ fill: '#ef4444', fontSize: 10 }}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelStyle={tooltipLabelStyle}
                cursor={{ fill: cursorFill }}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload;
                  return row ? `${row.date} (${label})` : String(label);
                }}
              />
              <Legend wrapperStyle={legendStyle} />
              <Bar
                yAxisId="right"
                dataKey="overspeedCount"
                name="Kejadian Overspeed"
                fill="#ef4444"
                fillOpacity={0.32}
                stroke="#ef4444"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              />
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="avgSpeedKmh"
                name="Avg Speed Armada (km/h)"
                stroke="#0ea5e9"
                strokeWidth={3}
                dot={{ r: 4, fill: '#0ea5e9' }}
                activeDot={{ r: 6 }}
              />
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="maxSpeedKmh"
                name="Max Speed (km/h)"
                stroke="#f97316"
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={{ r: 3 }}
              />
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="overspeedPeakKmh"
                name="Puncak Overspeed (km/h)"
                stroke="#ef4444"
                strokeWidth={0}
                connectNulls={false}
                dot={{ r: 7, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 2 }}
                activeDot={{ r: 9 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      {overspeedUnits.length > 0 && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 flex items-center gap-2 flex-wrap text-xs">
          <span className="font-bold text-red-600 dark:text-red-300 inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> Unit Terdeteksi Overspeed:
          </span>
          {overspeedUnits.map((u) => (
            <span
              key={u.imei}
              className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-red-500/30 text-[11px] font-semibold text-red-700 dark:text-red-300"
            >
              {u.trackerName}: {u.overspeedCount}x (maks {u.overspeedPeakKmh ?? u.maxSpeedKmh} km/h)
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
