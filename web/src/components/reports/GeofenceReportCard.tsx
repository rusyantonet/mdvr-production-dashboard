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
      <div className="rounded-card bg-critical-soft border border-critical-line p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 text-sm text-critical">
          <AlertTriangle className="w-5 h-5 text-critical shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-bold">Gagal memuat GeoFence Report</div>
            <div className="text-xs opacity-90 mt-0.5">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-critical-solid hover:opacity-90 text-white transition-opacity cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Coba Lagi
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
        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Total Masuk / Keluar</span>
            <LogIn className="w-4 h-4 text-violet-500" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink mt-1.5">
            {(summary?.totalEntriesExits ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Total kejadian GeoFence tercatat</div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Unit Terdeteksi</span>
            <Truck className="w-4 h-4 text-accent" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-accent mt-1.5">
            {(summary?.activeDeviceCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Armada keluar/masuk zona</div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Area GeoFence Aktif</span>
            <MapPinned className="w-4 h-4 text-live" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-live mt-1.5">
            {(summary?.areaCount ?? 0).toLocaleString('id-ID')}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">Zona/area yang dikunjungi</div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="flex items-center justify-between text-xs text-ink-secondary">
            <span>Total Durasi di Area</span>
            <Clock className="w-4 h-4 text-warning" aria-hidden="true" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink mt-1.5">
            {summary?.totalStopDuration ?? '00:00:00'}
          </div>
          <div className="text-[11px] text-ink-secondary mt-1">
            {formatHumanDuration(summary?.totalStopDurationSec ?? 0)} akumulasi durasi zona
          </div>
        </div>
      </div>

      {/* Grafik Aktivitas per Area GeoFence */}
      {areaChartData.length > 0 && (
        <div className="rounded-card bg-surface border border-line p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <Layers className="w-4 h-4 text-violet-500" aria-hidden="true" />
                Aktivitas Masuk / Keluar per Area GeoFence
              </h3>
              <p className="text-xs text-ink-secondary">
                Klik nama/batang area untuk memfilter laporan pada area tersebut (hingga 12 area
                terbanyak)
              </p>
            </div>
            {selectedAreaName && (
              <button
                type="button"
                onClick={() => onSelectAreaName('')}
                className="no-print text-xs font-semibold text-accent hover:underline cursor-pointer"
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
        className="rounded-card bg-surface border border-line overflow-hidden shadow-card"
      >
        <div className="p-4 border-b border-line flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <MapPinned className="w-4 h-4 text-violet-500" aria-hidden="true" />
              Ringkasan per Unit &amp; Area GeoFence ({sortedSummaryRows.length} Baris)
            </h3>
            <p className="text-xs text-ink-secondary">
              Akumulasi frekuensi masuk/keluar dan total durasi di dalam area per unit.
            </p>
          </div>
          <a
            href={exportUrl}
            download
            className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-card transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Export GeoFence CSV
          </a>
        </div>

        <div className="overflow-x-auto max-h-88 overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-surface-subtle text-ink-muted uppercase text-[10px] border-b border-line">
              <tr>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('trackerName')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Unit {renderSortIcon('trackerName')}
                  </button>
                </th>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('areaName')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Area GeoFence {renderSortIcon('areaName')}
                  </button>
                </th>
                <th className="px-4 py-3">Tipe Area</th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('entryExitCount')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Masuk / Keluar {renderSortIcon('entryExitCount')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('stopDurationSec')}
                    className="font-bold uppercase hover:text-ink cursor-pointer"
                  >
                    Total Durasi di Area {renderSortIcon('stopDurationSec')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/80">
              {sortedSummaryRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-ink-muted">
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
                      className={`transition-colors ${
                        isFilteredUnit
                          ? 'bg-accent-soft'
                          : 'hover:bg-surface-subtle'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-ink flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              row.imei && onSelectImei(isFilteredUnit ? '' : row.imei)
                            }
                            className="hover:text-accent cursor-pointer text-left"
                            title={row.imei ? 'Klik untuk filter unit ini' : undefined}
                          >
                            {row.trackerName}
                          </button>
                          {row.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-accent-soft text-accent border border-accent-line">
                              {row.primaryOwner}
                            </span>
                          )}
                        </div>
                        {row.imei && (
                          <div className="text-[10px] font-mono text-ink-muted">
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
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-surface-subtle border border-line text-ink-secondary">
                          {row.areaType}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-ink">
                        {row.entryExitCount.toLocaleString('id-ID')}x
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-secondary">
                        <div>{row.stopDuration}</div>
                        <div className="text-[10px] text-ink-muted font-sans">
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
        className="rounded-card bg-surface border border-line overflow-hidden shadow-card"
      >
        <div className="p-4 border-b border-line flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              <LogIn className="w-4 h-4 text-accent" aria-hidden="true" />
              Log Masuk &amp; Keluar GeoFence ({events.length.toLocaleString('id-ID')} Kejadian)
            </h3>
            <p className="text-xs text-ink-secondary">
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
                className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
              >
                Prev
              </button>
              <span className="font-mono text-ink-secondary">
                Hal {safePage} / {totalEventPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalEventPages}
                onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
                className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto max-h-[520px] overflow-y-auto print:max-h-none print:overflow-visible">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 z-10 bg-surface-subtle text-ink-muted uppercase text-[10px] border-b border-line">
              <tr>
                <th className="px-4 py-3">Unit</th>
                <th className="px-4 py-3">Area GeoFence</th>
                <th className="px-4 py-3">Waktu Masuk</th>
                <th className="px-4 py-3">Waktu Keluar</th>
                <th className="px-4 py-3 text-right">Durasi di Area</th>
                <th className="px-4 py-3 no-print">Lokasi GPS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/80">
              {pagedEvents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-ink-muted">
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
                      className="hover:bg-surface-subtle transition-colors"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-ink flex items-center gap-1.5 flex-wrap">
                          <span>{ev.trackerName}</span>
                          {ev.primaryOwner && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-accent-soft text-accent border border-accent-line">
                              {ev.primaryOwner}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-violet-600 dark:text-violet-300">
                          {ev.areaName}
                        </div>
                        <div className="text-[10px] text-ink-muted">{ev.areaType}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-live font-medium">
                        {ev.inTime || '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-warning font-medium">
                        {ev.outTime || '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-ink">
                        {ev.stopDuration}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-2 text-[11px]">
                          {inUrl ? (
                            <a
                              href={inUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-live hover:underline font-medium"
                            >
                              <MapPin className="w-3 h-3" aria-hidden="true" /> Masuk
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-ink-muted">-</span>
                          )}
                          <span className="text-ink-muted">·</span>
                          {outUrl ? (
                            <a
                              href={outUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-warning hover:underline font-medium"
                            >
                              <MapPin className="w-3 h-3" aria-hidden="true" /> Keluar
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-ink-muted">-</span>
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
