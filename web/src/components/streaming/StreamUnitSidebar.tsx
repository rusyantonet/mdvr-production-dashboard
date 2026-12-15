import { useMemo, useState } from 'react';
import { Building2, Layers, Power, Search, Video, X } from 'lucide-react';
import type { AccountGroup, FleetDevice } from '../../types';
import { SelectDropdown } from '../SelectDropdown';
import { SignalBars } from '../SignalBars';
import { parseDeviceChannels } from './useLiveStreamPlayer';

export interface ActiveSlotKeyMap {
  /** Map key `${imei}:${channel}` -> slotId */
  [imeiChannelKey: string]: string;
}

interface StreamUnitSidebarProps {
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
  activeSlotKeys: ActiveSlotKeyMap;
  slotCount: number;
  maxSlots: number;
  onToggleChannel: (device: FleetDevice, channel: number) => void;
  onAddAllChannels: (device: FleetDevice, channels: number[]) => void;
  onCloseMobile?: () => void;
}

export function StreamUnitSidebar({
  devices,
  accountGroups,
  activeSlotKeys,
  slotCount,
  maxSlots,
  onToggleChannel,
  onAddAllChannels,
  onCloseMobile,
}: StreamUnitSidebarProps) {
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [onlyReady, setOnlyReady] = useState(false);

  const ownerOptions = useMemo(
    () => [
      { value: 'all', label: `Semua Pemilik (${devices.length})` },
      ...accountGroups.map((g) => ({
        value: g.account,
        label: `${g.displayLabel} (${g.deviceCount})`,
        indent: Math.min(2, g.depth),
      })),
    ],
    [accountGroups, devices.length]
  );

  const selectedOwnerImeiSet = useMemo(() => {
    if (ownerFilter === 'all') return null;
    const grp = accountGroups.find((g) => g.account === ownerFilter);
    return grp ? new Set(grp.imeis) : null;
  }, [accountGroups, ownerFilter]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = devices.filter((d) => {
      if (selectedOwnerImeiSet && !selectedOwnerImeiSet.has(d.imei)) {
        return false;
      }
      if (onlyReady && !(d.online && d.accOn === true)) return false;
      if (q) {
        const hay = `${d.trackerName} ${d.imei} ${d.primaryOwner || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Prioritaskan: Online + ACC ON -> Online ACC OFF -> Offline, lalu urut nama
    return list.sort((a, b) => {
      const score = (d: FleetDevice) => (d.online && d.accOn === true ? 0 : d.online ? 1 : 2);
      const diff = score(a) - score(b);
      if (diff !== 0) return diff;
      return a.trackerName.localeCompare(b.trackerName);
    });
  }, [devices, selectedOwnerImeiSet, onlyReady, search]);

  const readyCount = useMemo(
    () => devices.filter((d) => d.online && d.accOn === true).length,
    [devices]
  );
  const full = slotCount >= maxSlots;

  return (
    <aside className="flex flex-col h-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
      {/* Header Sidebar */}
      <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Video className="w-4 h-4 text-rose-500 shrink-0" />
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
              Pilih Kamera Armada
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            <span className="font-bold text-emerald-600 dark:text-emerald-400">{readyCount}</span> siap
            (Online &amp; ACC ON) ·{' '}
            <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
              {slotCount}/{maxSlots}
            </span>{' '}
            slot
          </p>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Tutup panel unit"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Filter Controls */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50/70 dark:bg-slate-950/50">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari unit / IMEI..."
            className="w-full pl-8 pr-7 py-1.5 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {accountGroups.length > 0 && (
          <SelectDropdown
            value={ownerFilter}
            onChange={setOwnerFilter}
            options={ownerOptions}
            placeholder="Filter Akun Pemilik"
            icon={<Building2 className="w-3.5 h-3.5" />}
            size="sm"
          />
        )}

        <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none pt-0.5">
          <span>Hanya tampilkan unit siap (ACC ON)</span>
          <input
            type="checkbox"
            checked={onlyReady}
            onChange={(e) => setOnlyReady(e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500 cursor-pointer"
          />
        </label>
      </div>

      {/* Device List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 max-h-[65vh] lg:max-h-[calc(100vh-270px)]">
        {filteredDevices.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-400">
            Tidak ada unit yang sesuai filter.
          </div>
        ) : (
          filteredDevices.map((dev) => {
            const isReady = dev.online && dev.accOn === true;
            const channels = parseDeviceChannels(dev.channels, dev.channelCount);
            const activeChs = channels.filter((ch) => Boolean(activeSlotKeys[`${dev.imei}:${ch}`]));
            const remainingChs = channels.filter((ch) => !activeSlotKeys[`${dev.imei}:${ch}`]);

            return (
              <div
                key={dev.imei}
                className={`rounded-xl border p-2.5 transition ${
                  activeChs.length > 0
                    ? 'bg-sky-500/5 dark:bg-sky-500/8 border-sky-500/35'
                    : isReady
                      ? 'bg-white dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200/70 dark:border-slate-800/70 opacity-65'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isReady
                            ? 'bg-emerald-500'
                            : dev.online
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                        {dev.trackerName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                      <span>{dev.speedKmh} km/h</span>
                      <span>·</span>
                      <SignalBars signal={dev.gsmSignal} showValue={false} />
                      {dev.primaryOwner && (
                        <>
                          <span>·</span>
                          <span className="font-sans truncate max-w-[110px] text-sky-600 dark:text-sky-400 font-semibold">
                            {dev.primaryOwner}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Status ACC / Offline Badge */}
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 border ${
                      isReady
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                        : dev.online
                          ? 'bg-amber-500/12 text-amber-600 dark:text-amber-300 border-amber-500/25'
                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 border-slate-300/60 dark:border-slate-700'
                    }`}
                  >
                    <Power className="w-2.5 h-2.5" />
                    {!dev.online ? 'Offline' : dev.accOn === true ? 'ACC ON' : 'ACC OFF'}
                  </span>
                </div>

                {/* Multi-Channel Picker Pills */}
                <div className="mt-2 flex items-center gap-1 flex-wrap">
                  {channels.map((ch) => {
                    const isActive = Boolean(activeSlotKeys[`${dev.imei}:${ch}`]);
                    const disabled = !isReady || (!isActive && full);
                    return (
                      <button
                        key={ch}
                        type="button"
                        disabled={disabled}
                        onClick={() => onToggleChannel(dev, ch)}
                        title={
                          !dev.online
                            ? 'Unit sedang offline'
                            : dev.accOn !== true
                              ? 'Live kamera hanya tersedia saat ACC ON'
                              : isActive
                                ? `Hentikan & lepas ${dev.trackerName} CH${ch} dari grid`
                                : full
                                  ? `Grid penuh (${maxSlots} kamera)`
                                  : `Tambahkan ${dev.trackerName} CH${ch} ke grid`
                        }
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                          isActive
                            ? 'bg-rose-600 text-white border-rose-500 hover:bg-rose-500 cursor-pointer shadow-xs'
                            : disabled
                              ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-600 border-slate-200 dark:border-slate-800 cursor-not-allowed'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-sky-600 hover:text-white hover:border-sky-500 cursor-pointer'
                        }`}
                      >
                        {isActive && <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />}
                        CH{ch}
                      </button>
                    );
                  })}

                  {isReady && channels.length > 1 && remainingChs.length > 0 && !full && (
                    <button
                      type="button"
                      onClick={() => onAddAllChannels(dev, remainingChs)}
                      title={`Tambahkan semua channel tersisa (${remainingChs.map((c) => `CH${c}`).join(', ')})`}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25 hover:bg-sky-500/20 transition cursor-pointer ml-auto"
                    >
                      <Layers className="w-3 h-3" /> +{remainingChs.length} CH
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
