import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Gauge,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Zap,
} from 'lucide-react';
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
import type { TripDeviceRow, TripReportData } from '../../types';
import { formatDateTime } from '../../utils/format';
import type { ChartTheme } from './reportUtils';

type TripSortKey =
  | 'trackerName'
  | 'tripCount'
  | 'totalMileageKm'
  | 'drivingDurationSec'
  | 'avgSpeedKmh'
  | 'maxSpeedKmh';

interface TripReportCardProps {
  tripReport: TripReportData | null;
  error: string | null;
  exportUrl: string;
  selectedImei: string;
  chartTheme: ChartTheme;
  onRetry: () => void;
  onSelectImei: (imei: string) => void;
}

function formatMileage(km: number): string {
  return km.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatHumanDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s}d`;
}

function toMapsLink(coordStr: string): string | null {
  const parts = String(coordStr || '')
    .split(',')
    .map((p) => Number(p.trim()));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return null;
  }
  if (parts[0] === 0 && parts[1] === 0) return null;
  return `https://www.google.com/maps?q=${parts[0]},${parts[1]}`;
}

export function TripReportCard({
  tripReport,
  error,
  exportUrl,
  selectedImei,
  chartTheme,
  onRetry,
  onSelectImei,
}: TripReportCardProps) {
  const [sortKey, setSortKey] = useState<TripSortKey>('totalMileageKm');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [expandedUnit, setExpandedUnit] = useState<string | null>(null);

  const summary = tripReport?.summary;
  const devices = tripReport?.byDevice || [];

  const handleSort = (nextKey: TripSortKey) => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'trackerName' ? 'asc' : 'desc');
    }
  };

  const sortedDevices = useMemo<TripDeviceRow[]>(() => {
    const arr = [...devices];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'trackerName') {
        cmp = a.trackerName.localeCompare(b.trackerName);
      } else {
        cmp = (a[sortKey] ?? 0) - (b[sortKey] ?? 0);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [devices, sortKey, sortDir]);

  const chartData = useMemo(
    () =>
      [...devices]
        .sort((a, b) => b.totalMileageKm - a.totalMileageKm)
        .slice(0, 15)
        .map((d) => ({
          name: d.trackerName,
          totalMileageKm: d.totalMileageKm,
          tripCount: d.tripCount,
          drivingHours: Number((d.drivingDurationSec / 3600).toFixed(2)),
          avgSpeedKmh: d.avgSpeedKmh,
          maxSpeedKmh: d.maxSpeedKmh,
        })),
    [devices]
  );

  const renderSortIcon = (key: TripSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 opacity-40 inline ml-1" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 text-sky-500 inline ml-1" />
    ) : (
      <ArrowUp className="w-3 h-3 text-sky-500 inline ml-1" />
    );
  };

  if (error) {
    return (
      <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 text-sm text-rose-700 dark:text-rose-200">
          <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Gagal memuat Trip Report</div>
            <div className="text-xs opacity-90 mt-0.5">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header khusus saat Print / Export PDF */}
      {tripReport && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-2">
          <div className="text-lg font-extrabold text-slate-900">
            MineSafeDrive — Trip Report Armada
          </div>
          <div className="text-xs text-slate-600 font-mono mt-0.5">
            Periode: {formatDateTime(tripReport.range.from)} — {formatDateTime(tripReport.range.to)}
          </div>
        </div>
      )}

      {/* 5 Kartu KPI Ringkasan Trip Report */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Trip Count</span>
            <Route className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {(summary?.tripCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary?.deviceCount ?? 0} unit aktif berkendara
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Mileage</span>
            <Navigation className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatMileage(summary?.totalMileageKm ?? 0)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Akumulasi jarak tempuh</div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Driving Duration</span>
            <Clock className="w-4 h-4 text-violet-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {summary?.drivingDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {formatHumanDuration(summary?.drivingDurationSec ?? 0)} total operasional
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Average Speed</span>
            <Gauge className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {(summary?.avgSpeedKmh ?? 0).toFixed(2)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Rata-rata kecepatan armada</div>
        </div>

        <div className="col-span-2 md:col-span-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Max Speed</span>
            <Zap className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1.5">
            {(summary?.maxSpeedKmh ?? 0).toFixed(1)}
            <span className="text-xs font-semibold text-slate-400 ml-1">km/h</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Kecepatan puncak tercatat</div>
        </div>
      </div>

      {/* Grafik Perbandingan Total Mileage & Jam Berkendara per Unit */}
      {chartData.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Navigation className="w-4 h-4 text-emerald-500" />
                Perbandingan Jarak Tempuh (km) &amp; Trip Count per Unit
              </h3>
              <p className="text-xs text-slate-500">
                Menampilkan hingga 15 unit dengan total mileage tertinggi pada periode terpilih
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} />
                <XAxis dataKey="name" tick={{ fill: chartTheme.axisColor, fontSize: 11 }} />
                <YAxis
                  yAxisId="left"
                  unit=" km"
                  tick={{ fill: chartTheme.axisColor, fontSize: 10 }}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fill: '#38bdf8', fontSize: 10 }}
                />
                <Tooltip
                  contentStyle={chartTheme.tooltipStyle}
                  labelStyle={chartTheme.tooltipLabelStyle}
                  cursor={{ fill: chartTheme.cursorFill }}
                />
                <Legend wrapperStyle={chartTheme.legendStyle} />
                <Bar
                  yAxisId="left"
                  dataKey="totalMileageKm"
                  name="Total Mileage (km)"
                  fill="#10b981"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={42}
                />
                <Bar
                  yAxisId="right"
                  dataKey="tripCount"
                  name="Trip Count"
                  fill="#38bdf8"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={32}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tabel Trip Report per Unit (+ Expand Detail Perjalanan) */}
      <div
        id="sec-trip-table"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Route className="w-4 h-4 text-sky-500" />
              Trip Report per Unit ({sortedDevices.length} Unit)
            </h3>
            <p className="text-xs text-slate-500">
              Klik baris unit untuk melihat rincian tiap perjalanan (Start/End Time, Jarak, Durasi,
              &amp; Lokasi).
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Trip CSV
          </a>
        </div>

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 text-slate-500 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('trackerName')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Unit {renderSortIcon('trackerName')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('tripCount')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Trip Count {renderSortIcon('tripCount')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('totalMileageKm')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Total Mileage (km) {renderSortIcon('totalMileageKm')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('drivingDurationSec')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Driving Duration {renderSortIcon('drivingDurationSec')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('avgSpeedKmh')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Average Speed {renderSortIcon('avgSpeedKmh')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('maxSpeedKmh')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Max Speed {renderSortIcon('maxSpeedKmh')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedDevices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada aktivitas perjalanan (trip) tercatat pada periode dan filter ini.
                  </td>
                </tr>
              ) : (
                sortedDevices.map((row) => {
                  const rowKey = row.imei || row.trackerName;
                  const isExpanded = expandedUnit === rowKey;
                  const hasDetails = row.trips.length > 0;
                  const isFilteredUnit = Boolean(row.imei && selectedImei === row.imei);

                  return (
                    <Fragment key={rowKey}>
                      <tr
                        onClick={() => hasDetails && setExpandedUnit(isExpanded ? null : rowKey)}
                        className={`transition ${
                          hasDetails ? 'cursor-pointer' : ''
                        } ${
                          isExpanded
                            ? 'bg-sky-500/8 dark:bg-sky-500/12'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="no-print text-slate-400 shrink-0">
                              {hasDetails ? (
                                isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-sky-500" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )
                              ) : (
                                <span className="inline-block w-3.5" />
                              )}
                            </span>
                            <div>
                              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                <span>{row.trackerName}</span>
                                {row.primaryOwner && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                                    {row.primaryOwner}
                                  </span>
                                )}
                                {row.imei && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectImei(isFilteredUnit ? '' : row.imei);
                                    }}
                                    className="no-print text-[10px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                                    title={isFilteredUnit ? 'Tampilkan semua unit' : 'Filter hanya unit ini'}
                                  >
                                    {isFilteredUnit ? '(Reset filter)' : 'Filter'}
                                  </button>
                                )}
                              </div>
                              {row.imei && (
                                <div className="text-[10px] font-mono text-slate-400">
                                  IMEI {row.imei}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {row.tripCount.toLocaleString('id-ID')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                          {formatMileage(row.totalMileageKm)} km
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          <div>{row.drivingDuration}</div>
                          <div className="text-[10px] text-slate-400 font-sans">
                            {formatHumanDuration(row.drivingDurationSec)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {row.avgSpeedKmh.toFixed(2)} km/h
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                          {row.maxSpeedKmh.toFixed(1)} km/h
                        </td>
                      </tr>

                      {/* Rincian Perjalanan Individual (Trip.Detail) */}
                      {isExpanded && hasDetails && (
                        <tr className="no-print bg-slate-50/80 dark:bg-slate-950/60">
                          <td colSpan={6} className="px-6 py-3">
                            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                              Rincian Perjalanan — {row.trackerName} ({row.trips.length} trip)
                            </div>
                            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                              <table className="w-full text-[11px] text-left">
                                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
                                  <tr>
                                    <th className="px-3 py-2">#</th>
                                    <th className="px-3 py-2">Mulai</th>
                                    <th className="px-3 py-2">Selesai</th>
                                    <th className="px-3 py-2 text-right">Jarak (km)</th>
                                    <th className="px-3 py-2 text-right">Durasi</th>
                                    <th className="px-3 py-2 text-right">Avg Speed</th>
                                    <th className="px-3 py-2 text-right">Max Speed</th>
                                    <th className="px-3 py-2">Lokasi Awal / Akhir</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                  {row.trips.map((t, idx) => {
                                    const startUrl = toMapsLink(t.startAddress);
                                    const stopUrl = toMapsLink(t.stopAddress);
                                    return (
                                      <tr key={`${t.startTime}-${t.endTime}-${idx}`}>
                                        <td className="px-3 py-1.5 font-mono text-slate-400">
                                          {idx + 1}
                                        </td>
                                        <td className="px-3 py-1.5 font-mono tabular-nums whitespace-nowrap">
                                          {t.startTime || '-'}
                                        </td>
                                        <td className="px-3 py-1.5 font-mono tabular-nums whitespace-nowrap">
                                          {t.endTime || '-'}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                                          {formatMileage(t.tripMileageKm)}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                          {t.drivingDuration}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                          {t.avgSpeedKmh.toFixed(2)} km/h
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                                          {t.maxSpeedKmh.toFixed(1)} km/h
                                        </td>
                                        <td className="px-3 py-1.5 whitespace-nowrap">
                                          <div className="inline-flex items-center gap-2">
                                            {startUrl ? (
                                              <a
                                                href={startUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline"
                                              >
                                                <MapPin className="w-3 h-3" /> Start
                                                <ExternalLink className="w-2.5 h-2.5" />
                                              </a>
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                            <span className="text-slate-400">→</span>
                                            {stopUrl ? (
                                              <a
                                                href={stopUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 hover:underline"
                                              >
                                                <MapPin className="w-3 h-3" /> End
                                                <ExternalLink className="w-2.5 h-2.5" />
                                              </a>
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
            {sortedDevices.length > 0 && summary && (
              <tfoot className="bg-slate-50 dark:bg-slate-950 font-bold border-t-2 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
                <tr>
                  <td className="px-4 py-3">
                    Total Armada ({summary.deviceCount} unit aktif)
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.tripCount.toLocaleString('id-ID')}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatMileage(summary.totalMileageKm)} km
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.drivingDuration}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {summary.avgSpeedKmh.toFixed(2)} km/h
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                    {summary.maxSpeedKmh.toFixed(1)} km/h
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
