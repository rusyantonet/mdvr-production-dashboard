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
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs flex-1 min-h-0 flex flex-col">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Truck className="w-4 h-4 text-emerald-500" />
          Status Unit Production
          <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            {onlineDevices}/{devicesCount} Online
          </span>
        </h2>
        {selectedImei && (
          <button
            onClick={() => onSelectDevice(null)}
            className="text-xs font-semibold text-sky-500 hover:underline cursor-pointer"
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
        <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-0.5 border border-slate-200 dark:border-slate-800 text-[11px]">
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
              onClick={() => onUnitStatusTabChange(k)}
              className={`px-2 py-1 rounded-md font-semibold transition cursor-pointer ${
                unitStatusTab === k
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[120px]">
          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={unitSearch}
            onChange={(e) => onUnitSearchChange(e.target.value)}
            placeholder="Cari unit..."
            className="w-full pl-7 pr-2.5 py-1 rounded-lg text-xs bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />
        </div>
      </div>

      <div className="space-y-2 flex-1 min-h-0 max-h-88 xl:max-h-none overflow-y-auto pr-1">
        {filteredDevices.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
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
                className={`p-3 rounded-xl border transition cursor-pointer ${
                  isSelected
                    ? 'bg-sky-50/70 dark:bg-sky-950/25 border-sky-400 dark:border-sky-500/50 shadow-xs'
                    : 'bg-slate-50/80 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        dev.online
                          ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]'
                          : 'bg-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{dev.trackerName}</span>
                        {accountGroups.length > 0 && !ownerFilter && dev.primaryOwner && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20 truncate max-w-[95px] shrink-0">
                            {dev.primaryOwner}
                          </span>
                        )}
                        {dev.online && (
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase shrink-0 ${
                              isDriving
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {isDriving ? 'DRIVING' : 'PARKIR'}
                          </span>
                        )}
                        {escalatedImeiSet.has(dev.imei) && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-red-600 text-white animate-pulse shrink-0">
                            FATIGUE RISK
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2 mt-0.5">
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
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                          dev.accOn === true
                            ? 'bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border-rose-500/25 cursor-pointer'
                            : 'bg-slate-200/70 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 border-slate-300/60 dark:border-slate-700/60 opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <Video className="w-3 h-3" />
                        Live
                      </button>
                    )}
                    <div className="text-right">
                      <div className="text-xs font-bold tabular-nums text-slate-800 dark:text-slate-200">
                        {dev.speedKmh} km/h
                      </div>
                      {dev.openAlarms24h > 0 ? (
                        <span className="text-[10px] font-bold tabular-nums text-rose-500">
                          {dev.openAlarms24h} open alarm
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400">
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
