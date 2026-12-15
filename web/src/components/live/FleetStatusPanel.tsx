import { useMemo } from 'react';
import { Building2, Search, Truck, Video } from 'lucide-react';
import type { AccountGroup, FleetDevice } from '../../types';
import { formatNetworkType, formatRelativeTime } from '../../utils/format';
import { SelectDropdown, type SelectOption } from '../SelectDropdown';
import { SignalBars } from '../SignalBars';

interface FleetStatusPanelProps {
  devicesCount: number;
  onlineDevices: number;
  filteredDevices: FleetDevice[];
  accountGroups: AccountGroup[];
  ownerFilter: string;
  onOwnerFilterChange: (nextOwner: string) => void;
  selectedImei: string | null;
  escalatedImeiSet: Set<string>;
  unitStatusTab: 'all' | 'online' | 'offline';
  unitSearch: string;
  onUnitStatusTabChange: (next: 'all' | 'online' | 'offline') => void;
  onUnitSearchChange: (next: string) => void;
  onSelectDevice: (imei: string | null) => void;
  onOpenLiveVideo?: (device: FleetDevice) => void;
}

export function FleetStatusPanel({
  devicesCount,
  onlineDevices,
  filteredDevices,
  accountGroups,
  ownerFilter,
  onOwnerFilterChange,
  selectedImei,
  escalatedImeiSet,
  unitStatusTab,
  unitSearch,
  onUnitStatusTabChange,
  onUnitSearchChange,
  onSelectDevice,
  onOpenLiveVideo,
}: FleetStatusPanelProps) {
  const ownerOptions = useMemo<SelectOption[]>(
    () => [
      {
        value: '',
        label: 'Semua Akun Pemilik',
        badge: `${onlineDevices}/${devicesCount}`,
      },
      ...accountGroups.map((g) => ({
        value: g.account,
        label: g.displayLabel,
        badge: `${g.onlineCount}/${g.deviceCount} online`,
        indent: g.depth >= 2 ? 1 : 0,
        dotClass: g.onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-400',
        keywords: g.account,
      })),
    ],
    [accountGroups, devicesCount, onlineDevices]
  );

  return (
    <div className="rounded-card bg-surface border border-line p-4 space-y-3 shadow-card flex-1 min-h-0 flex flex-col">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-ink flex items-center gap-2">
          <Truck className="w-4 h-4 text-live" aria-hidden="true" />
          Status Unit Production
          <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-live-soft text-live border border-live-line">
            {onlineDevices}/{devicesCount} Online
          </span>
        </h2>
        {selectedImei && (
          <button
            type="button"
            onClick={() => onSelectDevice(null)}
            className="text-xs font-semibold text-accent hover:underline cursor-pointer"
          >
            Semua Unit
          </button>
        )}
      </div>

      {/* Filter Akun Pemilik (tampil otomatis bila akun memiliki sub-akun ber-device) */}
      {accountGroups.length > 0 && (
        <SelectDropdown
          value={ownerFilter}
          onChange={onOwnerFilterChange}
          options={ownerOptions}
          icon={<Building2 className="w-3.5 h-3.5" />}
          ariaLabel="Filter Akun Pemilik"
          searchPlaceholder="Cari akun pemilik..."
          clearable
          menuMinWidth={240}
          className="w-full"
        />
      )}

      {/* Quick Unit Search + Online/Offline Filter Tabs */}
      <div className="flex items-center gap-2 flex-wrap">
        <div
          role="group"
          aria-label="Filter status koneksi unit"
          className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line text-[11px]"
        >
          {(
            [
              ['all', `Semua (${devicesCount})`],
              ['online', `Online (${onlineDevices})`],
              ['offline', `Offline (${devicesCount - onlineDevices})`],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              aria-pressed={unitStatusTab === k}
              onClick={() => onUnitStatusTabChange(k)}
              className={`px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                unitStatusTab === k
                  ? 'bg-surface-elevated text-ink shadow-card border border-line'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[120px]">
          <Search
            className="w-3 h-3 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={unitSearch}
            onChange={(e) => onUnitSearchChange(e.target.value)}
            aria-label="Cari unit armada"
            placeholder="Cari unit..."
            className="w-full pl-7 pr-2.5 py-1 rounded-lg text-xs bg-surface-subtle text-ink border border-line focus:border-accent transition-colors"
          />
        </div>
      </div>

      <div className="space-y-2 flex-1 min-h-0 max-h-88 xl:max-h-none overflow-y-auto pr-1">
        {filteredDevices.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-secondary">
            Tidak ada unit sesuai filter.
          </div>
        ) : (
          filteredDevices.map((dev) => {
            const isSelected = dev.imei === selectedImei;
            const isDriving = dev.online && dev.speedKmh > 0;
            return (
              <div
                key={dev.imei}
                onClick={() => onSelectDevice(isSelected ? null : dev.imei)}
                className={`p-3 rounded-control border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-accent-soft border-accent-line shadow-card'
                    : 'bg-surface-subtle border-line hover:border-line-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        dev.online ? 'bg-live msd-dot-live' : 'bg-ink-muted/60'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-ink truncate flex items-center gap-1.5">
                        <span className="truncate">{dev.trackerName}</span>
                        {accountGroups.length > 0 && !ownerFilter && dev.primaryOwner && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-accent-soft text-accent border border-accent-line truncate max-w-[95px] shrink-0">
                            {dev.primaryOwner}
                          </span>
                        )}
                        {dev.online && (
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase shrink-0 ${
                              isDriving
                                ? 'bg-live-soft text-live border border-live-line'
                                : 'bg-surface-elevated text-ink-secondary border border-line'
                            }`}
                          >
                            {isDriving ? 'DRIVING' : 'PARKIR'}
                          </span>
                        )}
                        {escalatedImeiSet.has(dev.imei) && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-critical-solid text-white msd-dot-critical animate-pulse shrink-0">
                            FATIGUE RISK
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-ink-muted flex items-center gap-2 mt-0.5">
                        <span className="truncate">{formatNetworkType(dev.networkType)}</span>
                        <SignalBars signal={dev.gsmSignal} showValue={false} />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {dev.online && onOpenLiveVideo && (
                      <button
                        type="button"
                        disabled={dev.accOn !== true}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (dev.accOn === true) onOpenLiveVideo(dev);
                        }}
                        title={
                          dev.accOn === true
                            ? `Buka Live Kamera ${dev.trackerName}`
                            : 'Live kamera tidak tersedia (ACC OFF)'
                        }
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                          dev.accOn === true
                            ? 'bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border-critical-line cursor-pointer'
                            : 'bg-surface-elevated text-ink-muted border-line opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <Video className="w-3 h-3" aria-hidden="true" />
                        Live
                      </button>
                    )}
                    <div className="text-right">
                      <div className="text-xs font-mono font-bold tabular-nums text-ink">
                        {dev.speedKmh} km/h
                      </div>
                      {dev.openAlarms24h > 0 ? (
                        <span className="text-[10px] font-mono font-bold tabular-nums text-critical">
                          {dev.openAlarms24h} open alarm
                        </span>
                      ) : (
                        <span className="text-[10px] text-ink-muted">
                          {formatRelativeTime(dev.lastSeenAt)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
