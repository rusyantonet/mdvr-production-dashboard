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
      className="scroll-mt-20 rounded-card bg-surface border border-line p-5 space-y-4 shadow-card"
    >
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-bold text-ink flex items-center gap-2">
            <Gauge className="w-4 h-4 text-accent" aria-hidden="true" />
            Average Speed Armada &amp; Deteksi Overspeed
          </h3>
          <p className="text-xs text-ink-secondary">
            Rata-rata &amp; puncak kecepatan seluruh unit dalam rentang periode terpilih; titik/bar
            merah menandai kejadian Overspeed
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-[11px] flex-wrap">
            <span className="px-2.5 py-1 rounded-lg bg-accent-soft border border-accent-line text-accent">
              Avg Armada: <b className="font-mono tabular-nums">{speedAnalytics.fleetAvgSpeedKmh} km/h</b>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-warning-soft border border-warning-line text-warning">
              Max: <b className="font-mono tabular-nums">{speedAnalytics.fleetMaxSpeedKmh} km/h</b>
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg border font-semibold ${
                speedAnalytics.totalOverspeedEvents > 0
                  ? 'bg-critical-soft border-critical-line text-critical'
                  : 'bg-live-soft border-live-line text-live'
              }`}
            >
              {speedAnalytics.totalOverspeedEvents > 0
                ? `Overspeed: ${speedAnalytics.totalOverspeedEvents}x (${speedAnalytics.overspeedUnitsCount} unit)`
                : 'Tidak ada Overspeed'}
            </span>
          </div>

          <div className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line text-xs">
            <button
              type="button"
              aria-pressed={mode === 'unit'}
              onClick={() => onModeChange('unit')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'unit'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              Per Unit
            </button>
            <button
              type="button"
              aria-pressed={mode === 'daily'}
              onClick={() => onModeChange('daily')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'daily'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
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
            <div className="h-full flex items-center justify-center text-xs text-ink-muted">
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
          <div className="h-full flex items-center justify-center text-xs text-ink-muted">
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
        <div className="rounded-control bg-critical-soft border border-critical-line px-3.5 py-2.5 flex items-center gap-2 flex-wrap text-xs">
          <span className="font-bold text-critical inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Unit Terdeteksi Overspeed:
          </span>
          {overspeedUnits.map((u) => (
            <span
              key={u.imei}
              className="px-2 py-0.5 rounded-md bg-surface border border-critical-line text-[11px] font-semibold text-critical"
            >
              {u.trackerName}: {u.overspeedCount}x (maks {u.overspeedPeakKmh ?? u.maxSpeedKmh} km/h)
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
