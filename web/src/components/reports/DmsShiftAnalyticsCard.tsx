import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Clock, Flame, Moon, Sun } from 'lucide-react';
import type { HourlyProfileBucket, ShiftAnalytics } from '../../types';
import { type ChartTheme, heatmapCellClass } from './reportUtils';

interface DmsShiftAnalyticsCardProps {
  shiftAnalytics: ShiftAnalytics;
  hourlyProfile: HourlyProfileBucket[];
  chartTheme: ChartTheme;
}

export function DmsShiftAnalyticsCard({
  shiftAnalytics,
  hourlyProfile,
  chartTheme,
}: DmsShiftAnalyticsCardProps) {
  const { axisColor, gridColor, cursorFill, legendStyle, tooltipLabelStyle, tooltipStyle } =
    chartTheme;

  return (
    <div
      id="sec-dms-shift"
      className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5 shadow-xs"
    >
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-rose-500" />
            Analitik Jam Rawan DMS &amp; Perbandingan Shift ({shiftAnalytics.timezoneLabel})
          </h3>
          <p className="text-xs text-slate-500">
            Pola pelanggaran 24 jam berdasarkan waktu lokal operasional untuk evaluasi jadwal shift
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-300 font-medium">
            <Sun className="w-3 h-3" /> {shiftAnalytics.dayShiftLabel}
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-medium">
            <Moon className="w-3 h-3" /> {shiftAnalytics.nightShiftLabel}
          </span>
        </div>
      </div>

      {/* 3 Shift & Peak Insight Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-500/25 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
            <span className="inline-flex items-center gap-1.5">
              <Sun className="w-4 h-4" /> Shift Siang
            </span>
            <span className="font-mono">{shiftAnalytics.day.percentage}%</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {shiftAnalytics.day.total}
            </span>
            <span className="text-xs text-slate-500">alarm</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-amber-200/70 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-amber-500 rounded-full"
              style={{ width: `${shiftAnalytics.day.percentage}%` }}
            />
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            DMS: <b>{shiftAnalytics.day.fatigueCount}</b> · True:{' '}
            <b className="text-emerald-600 dark:text-emerald-400">
              {shiftAnalytics.day.trueAlarms}
            </b>{' '}
            · Critical: <b className="text-red-500">{shiftAnalytics.day.criticalAlarms}</b>
          </div>
        </div>

        <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-500/30 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <span className="inline-flex items-center gap-1.5">
              <Moon className="w-4 h-4" /> Shift Malam
            </span>
            <span className="font-mono">{shiftAnalytics.night.percentage}%</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {shiftAnalytics.night.total}
            </span>
            <span className="text-xs text-slate-500">alarm</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-indigo-200/70 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-indigo-500 rounded-full"
              style={{ width: `${shiftAnalytics.night.percentage}%` }}
            />
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            DMS: <b>{shiftAnalytics.night.fatigueCount}</b> · True:{' '}
            <b className="text-emerald-600 dark:text-emerald-400">
              {shiftAnalytics.night.trueAlarms}
            </b>{' '}
            · Critical: <b className="text-red-500">{shiftAnalytics.night.criticalAlarms}</b>
          </div>
        </div>

        <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-500/30 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700 dark:text-rose-300">
            <span className="inline-flex items-center gap-1.5">
              <Flame className="w-4 h-4" /> Jam Paling Rawan
            </span>
            {shiftAnalytics.peakFatigueHour && (
              <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15">
                {shiftAnalytics.peakFatigueHour.shift === 'night' ? 'Shift Malam' : 'Shift Siang'}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-rose-600 dark:text-rose-400 font-mono">
              {shiftAnalytics.peakFatigueHour
                ? shiftAnalytics.peakFatigueHour.label
                : shiftAnalytics.peakHour
                ? shiftAnalytics.peakHour.label
                : '-'}
            </span>
            <span className="text-xs text-slate-500">
              {shiftAnalytics.peakFatigueHour
                ? `${shiftAnalytics.peakFatigueHour.fatigueCount} insiden DMS`
                : shiftAnalytics.peakHour
                ? `${shiftAnalytics.peakHour.total} alarm`
                : 'Belum ada data'}
            </span>
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-rose-200/60 dark:border-rose-500/20">
            Zona Subuh (<b>{shiftAnalytics.drowsyWindow.label}</b>):{' '}
            <b className="text-rose-600 dark:text-rose-400">
              {shiftAnalytics.drowsyWindow.fatigueCount}
            </b>{' '}
            DMS ({shiftAnalytics.drowsyWindow.fatigueSharePct}% dari total DMS)
          </div>
        </div>
      </div>

      {/* 24-Hour Heatmap Strip */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] text-slate-500 flex-wrap gap-2">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Heatmap Intensitas 24 Jam (Arahkan kursor untuk detail per jam)
          </span>
          <div className="flex items-center gap-1.5">
            <span>Rendah</span>
            <span className="w-3 h-3 rounded bg-slate-200 dark:bg-slate-800 inline-block" />
            <span className="w-3 h-3 rounded bg-sky-500/30 inline-block" />
            <span className="w-3 h-3 rounded bg-amber-400 inline-block" />
            <span className="w-3 h-3 rounded bg-orange-500 inline-block" />
            <span className="w-3 h-3 rounded bg-red-600 inline-block" />
            <span>Sangat Rawan</span>
          </div>
        </div>
        <div className="grid grid-cols-6 sm:grid-cols-12 lg:grid-cols-24 gap-1">
          {hourlyProfile.map((h) => (
            <div
              key={h.hour}
              title={`${h.label} (${h.shift === 'night' ? 'Shift Malam' : 'Shift Siang'})\nTotal: ${h.total} | DMS: ${h.fatigueCount} | ADAS/BSD: ${h.adasBsdCount} | Overspeed: ${h.overspeedCount} | True: ${h.trueAlarms}`}
              className={`rounded-lg border px-1 py-2 text-center transition ${heatmapCellClass(h.intensity, h.total)}`}
            >
              <div className="text-[10px] font-mono opacity-85">
                {String(h.hour).padStart(2, '0')}
              </div>
              <div className="text-xs font-bold leading-tight mt-0.5">{h.total}</div>
              <div className="text-[9px] opacity-75 leading-none mt-0.5">
                {h.shift === 'night' ? '🌙' : '☀'}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 24-Hour Category Stacked Bar Chart */}
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={hourlyProfile}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} interval={1} />
            <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
            <Tooltip
              contentStyle={tooltipStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ fill: cursorFill }}
            />
            <Legend wrapperStyle={legendStyle} />
            <Bar dataKey="fatigueCount" name="DMS" stackId="h" fill="#ef4444" />
            <Bar dataKey="adasBsdCount" name="ADAS / BSD" stackId="h" fill="#f97316" />
            <Bar
              dataKey="overspeedCount"
              name="Overspeed"
              stackId="h"
              fill="#38bdf8"
              radius={[4, 4, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
