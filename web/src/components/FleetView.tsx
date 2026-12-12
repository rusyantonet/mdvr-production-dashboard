import { useMemo, useState } from 'react';
import { Camera, Clock, Cpu, Gauge, MapPin, Satellite, Search, Wifi } from 'lucide-react';
import type { FleetDevice } from '../types';
import { formatDuration, formatRelativeTime } from '../utils/format';

interface FleetViewProps {
  devices: FleetDevice[];
}

export function FleetView({ devices }: FleetViewProps) {
  const [search, setSearch] = useState('');
  const [onlyOnline, setOnlyOnline] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (onlyOnline && !d.online) return false;
      if (q && !`${d.trackerName} ${d.imei} ${d.firmware} ${d.networkType}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [devices, search, onlyOnline]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Direktori Armada Production ({filtered.length} / {devices.length} Unit)
          </h2>
          <p className="text-xs text-slate-500">
            Data live dari Meitrack MS06 (`/openapi/api/Tracker` + `/LastLocation`)
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyOnline}
              onChange={(e) => setOnlyOnline(e.target.checked)}
              className="rounded"
            />
            Hanya Online
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari unit / IMEI / firmware..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((d) => (
          <div
            key={d.imei}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      d.online ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {d.trackerName}
                </div>
                <div className="text-xs font-mono text-slate-500 mt-0.5">
                  {d.imei} · {d.trackerType}
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  d.online
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-500/15 text-slate-500'
                }`}
              >
                {d.online ? 'ONLINE' : 'OFFLINE'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-sky-500" />
                {d.speedKmh} km/h
              </div>
              <div className="flex items-center gap-1.5">
                <Satellite className="w-3.5 h-3.5 text-emerald-500" />
                Sat {d.satellites ?? '-'} · GSM {d.gsmSignal ?? '-'}
              </div>
              <div className="flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-indigo-500" />
                {d.networkType}
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-500" />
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
              <span className="inline-flex items-center gap-1 font-mono">
                <MapPin className="w-3 h-3" />
                {d.latitude !== null && d.longitude !== null
                  ? `${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}`
                  : 'No GPS'}
              </span>
              <span>Update {formatRelativeTime(d.lastSeenAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
