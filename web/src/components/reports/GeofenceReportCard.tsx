import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Layers,
  LogIn,
  MapPin,
  MapPinned,
  RefreshCw,
  Truck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { GeofenceDeviceAreaRow, GeofenceReportData } from '../../types';
import { formatDateTime } from '../../utils/format';
import type { ChartTheme } from './reportUtils';

type SummarySortKey = 'trackerName' | 'areaName' | 'entryExitCount' | 'stopDurationSec';

interface GeofenceReportCardProps {
  report: GeofenceReportData | null;
  error: string | null;
  exportUrl: string;
  selectedImei: string;
  selectedAreaName: string;
  chartTheme: ChartTheme;
  onRetry: () => void;
  onSelectImei: (imei: string) => void;
  onSelectAreaName: (areaName: string) => void;
}

const EVENTS_PER_PAGE = 50;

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

export function GeofenceReportCard({
  report,
  error,
  exportUrl,
  selectedImei,
  selectedAreaName,
  chartTheme,
  onRetry,
  onSelectImei,
  onSelectAreaName,
}: GeofenceReportCardProps) {
  const [sortKey, setSortKey] = useState<SummarySortKey>('entryExitCount');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [eventPage, setEventPage] = useState(1);

  const summary = report?.summary;
  const byArea = report?.byArea || [];
  const byDeviceArea = report?.byDeviceArea || [];
  const events = report?.events || [];

  useEffect(() => {
    setEventPage(1);
  }, [report, selectedAreaName, selectedImei]);

  const handleSort = (nextKey: SummarySortKey) => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'trackerName' || nextKey === 'areaName' ? 'asc' : 'desc');
    }
  };

  const sortedSummaryRows = useMemo<GeofenceDeviceAreaRow[]>(() => {
    const arr = [...byDeviceArea];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'trackerName') cmp = a.trackerName.localeCompare(b.trackerName);
      else if (sortKey === 'areaName') cmp = a.areaName.localeCompare(b.areaName);
      else cmp = (a[sortKey] ?? 0) - (b[sortKey] ?? 0);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [byDeviceArea, sortKey, sortDir]);

  const areaChartData = useMemo(
    () =>
      byArea.slice(0, 12).map((a) => ({
        areaName: a.areaName,
        areaType: a.areaType,
        entryExitCount: a.entryExitCount,
        deviceCount: a.deviceCount,
        stopDuration: a.stopDuration,
      })),
    [byArea]
  );

  const totalEventPages = Math.max(1, Math.ceil(events.length / EVENTS_PER_PAGE));
  const safePage = Math.min(eventPage, totalEventPages);
  const pagedEvents = useMemo(() => {
    const start = (safePage - 1) * EVENTS_PER_PAGE;
    return events.slice(start, start + EVENTS_PER_PAGE);
  }, [events, safePage]);

  const renderSortIcon = (key: SummarySortKey) => {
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
            <div className="font-bold">Gagal memuat GeoFence Report</div>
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
      {report && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-2">
          <div className="text-lg font-extrabold text-slate-900">
            MineSafeDrive — GeoFence In/Out Area Report
          </div>
          <div className="text-xs text-slate-600 font-mono mt-0.5">
            Periode: {formatDateTime(report.range.from)} — {formatDateTime(report.range.to)}
            {selectedAreaName ? ` · Area: ${selectedAreaName}` : ''}
          </div>
        </div>
      )}

      {/* 4 Kartu KPI Ringkasan GeoFence */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Masuk / Keluar</span>
            <LogIn className="w-4 h-4 text-violet-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {(summary?.totalEntriesExits ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Total kejadian GeoFence tercatat</div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Unit Terdeteksi</span>
            <Truck className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-sky-600 dark:text-sky-400 mt-1.5">
            {(summary?.activeDeviceCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Armada keluar/masuk zona</div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Area GeoFence Aktif</span>
            <MapPinned className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1.5">
            {(summary?.areaCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Zona/area yang dikunjungi</div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Durasi di Area</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {summary?.totalStopDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {formatHumanDuration(summary?.totalStopDurationSec ?? 0)} akumulasi durasi zona
          </div>
        </div>
      </div>

      {/* Grafik Aktivitas per Area GeoFence */}
      {areaChartData.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-violet-500" />
                Aktivitas Masuk / Keluar per Area GeoFence
              </h3>
              <p className="text-xs text-slate-500">
                Klik nama/batang area untuk memfilter laporan pada area tersebut (hingga 12 area
                terbanyak)
              </p>
            </div>
            {selectedAreaName && (
              <button
                type="button"
                onClick={() => onSelectAreaName('')}
                className="no-print text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Reset Filter Area ({selectedAreaName})
              </button>
            )}
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={areaChartData}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 16, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: chartTheme.axisColor, fontSize: 11 }}
                />
                <YAxis
                  type="category"
                  dataKey="areaName"
                  width={155}
                  tick={{ fill: chartTheme.axisColor, fontSize: 11 }}
                />
                <Tooltip
                  contentStyle={chartTheme.tooltipStyle}
                  labelStyle={chartTheme.tooltipLabelStyle}
                  itemStyle={chartTheme.tooltipItemStyle}
                  cursor={{ fill: chartTheme.cursorFill }}
                  formatter={(value: number, _name: string, item: { payload?: { deviceCount: number; stopDuration: string; areaType: string } }) => {
                    const p = item?.payload;
                    return [
                      `${value} kali${p ? ` · ${p.deviceCount} unit · Durasi ${p.stopDuration} (${p.areaType})` : ''}`,
                      'Masuk / Keluar',
                    ];
                  }}
                />
                <Bar
                  dataKey="entryExitCount"
                  name="Masuk / Keluar"
                  fill="#8b5cf6"
                  radius={[0, 6, 6, 0]}
                  maxBarSize={32}
                  className="cursor-pointer"
                  onClick={(entry: { areaName?: string }) => {
                    if (entry?.areaName) {
                      onSelectAreaName(selectedAreaName === entry.areaName ? '' : entry.areaName);
                    }
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tabel 1: Ringkasan Unit x Area GeoFence (InOutArea.SumDetail) */}
      <div
        id="sec-geofence-summary"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MapPinned className="w-4 h-4 text-violet-500" />
              Ringkasan per Unit &amp; Area GeoFence ({sortedSummaryRows.length} Baris)
            </h3>
            <p className="text-xs text-slate-500">
              Akumulasi frekuensi masuk/keluar dan total durasi di dalam area per unit.
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export GeoFence CSV
          </a>
        </div>

        <div className="overflow-x-auto max-h-88 overflow-y-auto print:max-h-none print:overflow-visible">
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
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('areaName')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Area GeoFence {renderSortIcon('areaName')}
                  </button>
                </th>
                <th className="px-4 py-3">Tipe Area</th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('entryExitCount')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Masuk / Keluar {renderSortIcon('entryExitCount')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('stopDurationSec')}
                    className="font-bold uppercase hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Total Durasi di Area {renderSortIcon('stopDurationSec')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedSummaryRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada aktivitas masuk/keluar GeoFence tercatat pada periode dan filter ini.
                  </td>
                </tr>
              ) : (
                sortedSummaryRows.map((row) => {
                  const key = `${row.imei || row.trackerName}|${row.areaName}`;
                  const isFilteredUnit = Boolean(row.imei && selectedImei === row.imei);
                  return (
                    <tr
                      key={key}
                      className={`transition ${
                        isFilteredUnit
                          ? 'bg-sky-500/10 dark:bg-sky-500/15'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              row.imei && onSelectImei(isFilteredUnit ? '' : row.imei)
                            }
                            className="hover:text-sky-500 cursor-pointer text-left"
                            title={row.imei ? 'Klik untuk filter unit ini' : undefined}
                          >
                            {row.trackerName}
                          </button>
                          {row.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                              {row.primaryOwner}
                            </span>
                          )}
                        </div>
                        {row.imei && (
                          <div className="text-[10px] font-mono text-slate-400">
                            IMEI {row.imei}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() =>
                            onSelectAreaName(
                              selectedAreaName === row.areaName ? '' : row.areaName
                            )
                          }
                          className="font-semibold text-violet-600 dark:text-violet-300 hover:underline cursor-pointer text-left"
                          title="Klik untuk filter area ini"
                        >
                          {row.areaName}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {row.areaType}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {row.entryExitCount.toLocaleString('id-ID')}x
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        <div>{row.stopDuration}</div>
                        <div className="text-[10px] text-slate-400 font-sans">
                          {formatHumanDuration(row.stopDurationSec)}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tabel 2: Log Kronologis Masuk & Keluar GeoFence (InOutArea.Detail) */}
      <div
        id="sec-geofence-events"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <LogIn className="w-4 h-4 text-sky-500" />
              Log Masuk &amp; Keluar GeoFence ({events.length.toLocaleString('id-ID')} Kejadian)
            </h3>
            <p className="text-xs text-slate-500">
              Riwayat kronologis waktu masuk, waktu keluar, durasi di dalam area, dan titik koordinat
              GPS.
            </p>
          </div>
          {totalEventPages > 1 && (
            <div className="no-print flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="font-mono text-slate-500">
                Hal {safePage} / {totalEventPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalEventPages}
                onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto max-h-[520px] overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 text-slate-500 uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3">Unit</th>
                <th className="px-4 py-3">Area GeoFence</th>
                <th className="px-4 py-3">Waktu Masuk</th>
                <th className="px-4 py-3">Waktu Keluar</th>
                <th className="px-4 py-3 text-right">Durasi di Area</th>
                <th className="px-4 py-3 no-print">Lokasi GPS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pagedEvents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Belum ada log masuk/keluar GeoFence pada rentang waktu ini.
                  </td>
                </tr>
              ) : (
                pagedEvents.map((ev, idx) => {
                  const inUrl = toMapsLink(ev.startAddress);
                  const outUrl = toMapsLink(ev.stopAddress);
                  return (
                    <tr
                      key={`${ev.imei || ev.trackerName}-${ev.areaName}-${ev.inTime}-${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>{ev.trackerName}</span>
                          {ev.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                              {ev.primaryOwner}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-violet-600 dark:text-violet-300">
                          {ev.areaName}
                        </div>
                        <div className="text-[10px] text-slate-400">{ev.areaType}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-300 font-medium">
                        {ev.inTime || '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-300 font-medium">
                        {ev.outTime || '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                        {ev.stopDuration}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-2 text-[11px]">
                          {inUrl ? (
                            <a
                              href={inUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                            >
                              <MapPin className="w-3 h-3" /> Masuk
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                          <span className="text-slate-400">·</span>
                          {outUrl ? (
                            <a
                              href={outUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 hover:underline font-medium"
                            >
                              <MapPin className="w-3 h-3" /> Keluar
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
