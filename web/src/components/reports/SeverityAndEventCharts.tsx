import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ReportSummary } from '../../types';
import { BAR_COLORS, type ChartTheme } from './reportUtils';

interface TimelineChartPoint {
  bucket: string;
  label: string;
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
}

interface EventChartPoint {
  eventCode: number;
  eventName: string;
  shortName: string;
  severity: ReportSummary['byEvent'][number]['severity'];
  count: number;
  trueAlarms: number;
  falseAlarms: number;
  unvalidatedAlarms: number;
}

interface SeverityAndEventChartsProps {
  granularity: 'hour' | 'day' | undefined;
  timelineData: TimelineChartPoint[];
  eventData: EventChartPoint[];
  chartTheme: ChartTheme;
}

export function SeverityAndEventCharts({
  granularity,
  timelineData,
  eventData,
  chartTheme,
}: SeverityAndEventChartsProps) {
  const {
    axisColor,
    gridColor,
    cursorFill,
    legendStyle,
    tooltipLabelStyle,
    tooltipItemStyle,
    tooltipStyle,
  } = chartTheme;

  return (
    <>
      {/* Charts */}
      <div id="sec-charts" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            Tren Alarm Production (Severity)
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Distribusi per {granularity === 'day' ? 'hari' : 'jam'}
          </p>
          <div className="h-64">
            {timelineData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada alarm pada periode ini.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timelineData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelStyle={tooltipLabelStyle}
                    cursor={{ fill: cursorFill }}
                  />
                  <Legend wrapperStyle={legendStyle} />
                  <Bar dataKey="critical" name="Critical" stackId="a" fill="#ef4444" />
                  <Bar dataKey="high" name="High" stackId="a" fill="#f97316" />
                  <Bar dataKey="medium" name="Medium" stackId="a" fill="#eab308" />
                  <Bar dataKey="low" name="Low" stackId="a" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
            Distribusi Jenis Alarm
          </h3>
          <p className="text-xs text-slate-500 mb-4">Urutan kejadian terbanyak seluruh armada</p>
          <div className="h-64">
            {eventData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Belum ada data pelanggaran.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={eventData} layout="vertical" margin={{ left: 20, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={165}
                    tick={{ fill: axisColor, fontSize: 11 }}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelStyle={tooltipLabelStyle}
                    itemStyle={tooltipItemStyle}
                    cursor={{ fill: cursorFill }}
                  />
                  <Bar dataKey="count" name="Jumlah" fill="#38bdf8" radius={[0, 6, 6, 0]}>
                    {eventData.map((entry) => (
                      <Cell key={entry.eventCode} fill={BAR_COLORS[entry.severity] || '#38bdf8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* True vs False Validation Breakdown Chart */}
      <div
        id="sec-validation-chart"
        className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs"
      >
        <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Perbandingan Validasi True vs False per Jenis Alarm
            </h3>
            <p className="text-xs text-slate-500">
              Identifikasi fitur AI yang akurat vs false positive
            </p>
          </div>
        </div>
        <div className="h-64">
          {eventData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Belum ada data validasi pada periode ini.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={eventData} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} />
                <YAxis
                  type="category"
                  dataKey="shortName"
                  width={165}
                  tick={{ fill: axisColor, fontSize: 11 }}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  cursor={{ fill: cursorFill }}
                />
                <Legend wrapperStyle={legendStyle} />
                <Bar dataKey="trueAlarms" name="True Alarm" stackId="v" fill="#10b981" />
                <Bar dataKey="falseAlarms" name="False Alarm" stackId="v" fill="#f43f5e" />
                <Bar
                  dataKey="unvalidatedAlarms"
                  name="Belum Divalidasi"
                  stackId="v"
                  fill="#94a3b8"
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </>
  );
}
