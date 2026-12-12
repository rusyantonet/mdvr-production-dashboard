import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Clock,
  Cpu,
  Gauge,
  LayoutGrid,
  List,
  MapPin,
  Navigation,
  ParkingCircle,
  Radio,
  Satellite,
  Search,
  Truck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { FleetDevice } from '../types';
import { formatDuration, formatNetworkType, formatRelativeTime } from '../utils/format';
import { SignalBars } from './SignalBars';

interface FleetViewProps {
  devices: FleetDevice[];
}

type FleetFilterKey = 'all' | 'online' | 'offline' | 'driving' | 'parking' | 'expiring';

function getExpiryInfo(expiredAt: string | null): { status: 'ok' | 'soon' | 'expired'; daysLeft: number | null } {
  if (!expiredAt) return { status: 'ok', daysLeft: null };
  const ms = new Date(expiredAt).getTime();
  if (Number.isNaN(ms)) return { status: 'ok', daysLeft: null };
  const daysLeft = Math.ceil((ms - Date.now()) / (24 * 3600 * 1000));
  if (daysLeft <= 0) return { status: 'expired', daysLeft };
  if (daysLeft <= 30) return { status: 'soon', daysLeft };
  return { status: 'ok', daysLeft };
}

export function FleetView({ devices }: FleetViewProps) {
  const [search, setSearch] = useState('');
  const [filterKey, setFilterKey] = useState<FleetFilterKey>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>(
    () => (localStorage.getItem('ms06_fleet_view') === 'table' ? 'table' : 'grid')
  );

  const handleSetView = (mode: 'grid' | 'table') => {
    setViewMode(mode);
    try {
      localStorage.setItem('ms06_fleet_view', mode);
    } catch {}
  };

  const stats = useMemo(() => {
    let online = 0;
    let offline = 0;
    let driving = 0;
    let parking = 0;
    let expiring = 0;
    for (const d of devices) {
      if (d.online) {
        online++;
        if (d.speedKmh > 0) driving++;
        else parking++;
      } else {
        offline++;
      }
      const exp = getExpiryInfo(d.expiredAt);
      if (exp.status !== 'ok') expiring++;
    }
    return { total: devices.length, online, offline, driving, parking, expiring };
  }, [devices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (filterKey === 'online' && !d.online) return false;
      if (filterKey === 'offline' && d.online) return false;
      if (filterKey === 'driving' && !(d.online && d.speedKmh > 0)) return false;
      if (filterKey === 'parking' && !(d.online && d.speedKmh === 0)) return false;
      if (filterKey === 'expiring' && getExpiryInfo(d.expiredAt).status === 'ok') return false;
      if (
        q &&
        !`${d.trackerName} ${d.imei} ${d.firmware} ${formatNetworkType(d.networkType)}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [devices, search, filterKey]);

  const kpiCards: Array<{
    key: FleetFilterKey;
    label: string;
    value: number;
    icon: typeof Truck;
    color: string;
    activeClass: string;
  }> = [
    {
      key: 'all',
      label: 'Total Unit',
      value: stats.total,
      icon: Truck,
      color: 'text-sky-500',
      activeClass: 'border-sky-400 bg-sky-50/70 dark:bg-sky-950/30',
    },
    {
      key: 'online',
      label: 'Online',
      value: stats.online,
      icon: Radio,
      color: 'text-emerald-500',
      activeClass: 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30',
    },
    {
      key: 'offline',
      label: 'Offline',
      value: stats.offline,
      icon: WifiOff,
      color: 'text-slate-400',
      activeClass: 'border-slate-400 bg-slate-100 dark:bg-slate-800/70',
    },
    {
      key: 'driving',
      label: 'Driving',
      value: stats.driving,
      icon: Navigation,
      color: 'text-teal-500',
      activeClass: 'border-teal-400 bg-teal-50/70 dark:bg-teal-950/30',
    },
    {
      key: 'parking',
      label: 'Parkir (0 km/h)',
      value: stats.parking,
      icon: ParkingCircle,
      color: 'text-indigo-500',
      activeClass: 'border-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/30',
    },
    {
      key: 'expiring',
      label: 'Exp ≤ 30 Hari',
      value: stats.expiring,
      icon: AlertTriangle,
      color: stats.expiring > 0 ? 'text-amber-500' : 'text-slate-400',
      activeClass: 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Fleet KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {kpiCards.map((c) => {
          const Icon = c.icon;
          const active = filterKey === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setFilterKey(active && c.key !== 'all' ? 'all' : c.key)}
              className={`text-left rounded-2xl p-3.5 border transition cursor-pointer shadow-xs ${
                active
                  ? c.activeClass
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>{c.label}</span>
                <Icon className={`w-3.5 h-3.5 ${c.color}`} />
              </div>
              <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                {c.value}
              </div>
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Direktori Armada Production{' '}
            <span className="font-mono tabular-nums text-sm text-sky-500">
              ({filtered.length}/{devices.length})
            </span>
          </h2>
          <p className="text-xs text-slate-500">
            Status online/offline realtime 100% tersinkron dari Meitrack MS06 Production
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari unit, IMEI, firmware, jaringan..."
              className="pl-8 pr-3 py-1.5 w-60 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>

          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => handleSetView('grid')}
              title="Tampilan Kartu Grid"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Grid
            </button>
            <button
              type="button"
              onClick={() => handleSetView('table')}
              title="Tampilan Tabel Kompak"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              <List className="w-3.5 h-3.5" /> Tabel
            </button>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          Tidak ada unit armada yang cocok dengan filter saat ini.
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((d) => {
            const exp = getExpiryInfo(d.expiredAt);
            const isDriving = d.online && d.speedKmh > 0;
            return (
              <div
                key={d.imei}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500/40 p-4 space-y-3 shadow-xs transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          d.online
                            ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]'
                            : 'bg-slate-400'
                        }`}
                      />
                      <span className="truncate">{d.trackerName}</span>
                    </div>
                    <div className="text-xs font-mono text-slate-500 mt-0.5">
                      {d.imei} · {d.trackerType}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        d.online
                          ? isDriving
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                          : 'bg-slate-500/15 text-slate-500'
                      }`}
                    >
                      {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                    </span>
                    {exp.status !== 'ok' && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                          exp.status === 'expired'
                            ? 'bg-rose-500/15 text-rose-500'
                            : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {exp.status === 'expired' ? 'EXPIRED' : `EXP ${exp.daysLeft} HARI`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-1.5 tabular-nums">
                    <Gauge className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <b>{d.speedKmh}</b> km/h
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Satellite className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="tabular-nums">Sat {d.satellites ?? '-'}</span>
                    <span className="text-slate-400">·</span>
                    <SignalBars signal={d.gsmSignal} />
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Wifi className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span className="truncate">{formatNetworkType(d.networkType)}</span>
                  </div>
                  <div className="flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    {d.mileageM ? `${(d.mileageM / 1000).toFixed(1)} km` : '-'} · {formatDuration(d.runTimeSec)}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <Camera className="w-3.5 h-3.5 text-violet-500" />
                    {d.connectedChannels.length > 0
                      ? `CH ${d.connectedChannels.join(', ')}`
                      : `${d.channelCount} CH`}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                    <Cpu className="w-3 h-3" /> {d.firmware}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <MapPin className="w-3 h-3" />
                    {d.latitude !== null && d.longitude !== null
                      ? `${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}`
                      : 'No GPS'}
                  </span>
                  <span>Update {formatRelativeTime(d.lastSeenAt)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Compact Table View */
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Unit / IMEI</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Speed</th>
                  <th className="px-4 py-3">Jaringan / Signal</th>
                  <th className="px-4 py-3">Sat</th>
                  <th className="px-4 py-3">Open (24j)</th>
                  <th className="px-4 py-3">Firmware</th>
                  <th className="px-4 py-3">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((d) => {
                  const exp = getExpiryInfo(d.expiredAt);
                  const isDriving = d.online && d.speedKmh > 0;
                  return (
                    <tr key={d.imei} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{d.trackerName}</span>
                          {exp.status !== 'ok' && (
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                exp.status === 'expired'
                                  ? 'bg-rose-500/15 text-rose-500'
                                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {exp.status === 'expired' ? 'EXP' : `${exp.daysLeft}h`}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {d.imei} · {d.trackerType}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.online
                              ? isDriving
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                              : 'bg-slate-500/15 text-slate-500'
                          }`}
                        >
                          {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums font-bold">
                        {d.speedKmh} km/h
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span>{formatNetworkType(d.networkType)}</span>
                          <SignalBars signal={d.gsmSignal} />
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{d.satellites ?? '-'}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        {d.openAlarms24h > 0 ? (
                          <span className="font-bold text-rose-500">{d.openAlarms24h}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">{d.firmware}</td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {formatRelativeTime(d.lastSeenAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
