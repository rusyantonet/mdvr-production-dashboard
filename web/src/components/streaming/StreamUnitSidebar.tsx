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
    <aside className="flex flex-col h-full bg-surface border border-line rounded-card overflow-hidden shadow-card">
      {/* Header Sidebar */}
      <div className="px-3.5 py-3 border-b border-line flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Video className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-extrabold text-ink truncate">
              Pilih Kamera Armada
            </h2>
          </div>
          <p className="text-[11px] text-ink-secondary mt-0.5">
            <span className="font-mono font-bold text-live">{readyCount}</span> siap
            (Online &amp; ACC ON) ·{' '}
            <span className="font-mono tabular-nums font-bold text-ink">
              {slotCount}/{maxSlots}
            </span>{' '}
            slot
          </p>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup panel unit"
            className="lg:hidden p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
            title="Tutup panel unit"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Filter Controls */}
      <div className="p-3 border-b border-line space-y-2 bg-surface-subtle">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Cari unit atau IMEI untuk streaming"
            placeholder="Cari unit / IMEI..."
            className="w-full pl-8 pr-7 py-1.5 rounded-control text-xs bg-surface border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Hapus pencarian unit"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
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

        <label className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary cursor-pointer select-none pt-0.5">
          <span>Hanya tampilkan unit siap (ACC ON)</span>
          <input
            type="checkbox"
            checked={onlyReady}
            onChange={(e) => setOnlyReady(e.target.checked)}
            className="rounded border-line-strong text-accent focus:ring-accent cursor-pointer"
          />
        </label>
      </div>

      {/* Device List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 max-h-[65vh] lg:max-h-[calc(100vh-270px)]">
        {filteredDevices.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-ink-muted">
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
                className={`rounded-control border p-2.5 transition-colors ${
                  activeChs.length > 0
                    ? 'bg-accent-soft/60 border-accent-line'
                    : isReady
                      ? 'bg-surface border-line hover:border-line-strong'
                      : 'bg-surface-subtle border-line/70 opacity-65'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isReady
                            ? 'bg-live msd-dot-live'
                            : dev.online
                              ? 'bg-warning'
                              : 'bg-ink-muted/60'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-extrabold text-ink truncate">
                        {dev.trackerName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[10px] text-ink-muted font-mono tabular-nums">
                      <span>{dev.speedKmh} km/h</span>
                      <span>·</span>
                      <SignalBars signal={dev.gsmSignal} showValue={false} />
                      {dev.primaryOwner && (
                        <>
                          <span>·</span>
                          <span className="font-sans truncate max-w-[110px] text-accent font-semibold">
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
                        ? 'bg-live-soft text-live border-live-line'
                        : dev.online
                          ? 'bg-warning-soft text-warning border-warning-line'
                          : 'bg-surface-subtle text-ink-muted border-line'
                    }`}
                  >
                    <Power className="w-2.5 h-2.5" aria-hidden="true" />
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
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                          isActive
                            ? 'bg-critical-solid text-white border-critical-line hover:opacity-90 cursor-pointer shadow-card'
                            : disabled
                              ? 'bg-surface-subtle text-ink-muted/60 border-line cursor-not-allowed'
                              : 'bg-surface-subtle text-ink border-line hover:bg-accent-solid hover:text-white hover:border-accent-line cursor-pointer'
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
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-accent-soft text-accent border border-accent-line hover:bg-accent-solid hover:text-white transition-colors cursor-pointer ml-auto"
                    >
                      <Layers className="w-3 h-3" aria-hidden="true" /> +{remainingChs.length} CH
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
