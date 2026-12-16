import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Camera,
  Clock,
  Cpu,
  FolderTree,
  Gauge,
  LayoutGrid,
  List,
  MapPin,
  Navigation,
  ParkingCircle,
  Power,
  Radio,
  Satellite,
  Search,
  Truck,
  Video,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AccountGroup, FleetDevice } from '../types';
import { formatDuration, formatNetworkType, formatRelativeTime } from '../utils/format';
import { safeStorage } from '../utils/storage';
import { SelectDropdown, type SelectOption } from './SelectDropdown';
import { SignalBars } from './SignalBars';

interface FleetViewProps {
  devices: FleetDevice[];
  accountGroups?: AccountGroup[];
  onOpenLiveVideo?: (device: FleetDevice) => void;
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

function renderAccBadge(accOn: boolean | null | undefined, compact = false) {
  if (accOn === true) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full font-bold border bg-live-soft text-live border-live-line ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10px]'
        }`}
        title="Status Kontak / Ignition ACC ON"
      >
        <Power className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        ACC ON
      </span>
    );
  }
  if (accOn === false) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full font-bold border bg-surface-subtle text-ink-secondary border-line ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10px]'
        }`}
        title="Status Kontak / Ignition ACC OFF"
      >
        <Power className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        ACC OFF
      </span>
    );
  }
  return <span className="text-[11px] text-ink-muted">-</span>;
}

export function FleetView({ devices, accountGroups = [], onOpenLiveVideo }: FleetViewProps) {
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [filterKey, setFilterKey] = useState<FleetFilterKey>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>(
    () => (safeStorage.getItem('ms06_fleet_view') === 'table' ? 'table' : 'grid')
  );
  const [groupByOwner, setGroupByOwner] = useState<boolean>(
    () => safeStorage.getItem('msd_fleet_group_owner') !== 'flat'
  );

  const handleSetView = (mode: 'grid' | 'table') => {
    setViewMode(mode);
    safeStorage.setItem('ms06_fleet_view', mode);
  };

  const handleToggleGroupByOwner = () => {
    setGroupByOwner((prev) => {
      const next = !prev;
      safeStorage.setItem('msd_fleet_group_owner', next ? 'grouped' : 'flat');
      return next;
    });
  };

  const ownerScopedDevices = useMemo(() => {
    if (!ownerFilter) return devices;
    const grp = accountGroups.find((g) => g.account === ownerFilter);
    if (grp) {
      const set = new Set(grp.imeis);
      return devices.filter((d) => set.has(d.imei));
    }
    const low = ownerFilter.toLowerCase();
    return devices.filter((d) => d.ownerAccounts?.some((a) => a.toLowerCase() === low));
  }, [devices, accountGroups, ownerFilter]);

  const stats = useMemo(() => {
    let online = 0;
    let offline = 0;
    let driving = 0;
    let parking = 0;
    let expiring = 0;
    for (const d of ownerScopedDevices) {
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
    return { total: ownerScopedDevices.length, online, offline, driving, parking, expiring };
  }, [ownerScopedDevices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ownerScopedDevices.filter((d) => {
      if (filterKey === 'online' && !d.online) return false;
      if (filterKey === 'offline' && d.online) return false;
      if (filterKey === 'driving' && !(d.online && d.speedKmh > 0)) return false;
      if (filterKey === 'parking' && !(d.online && d.speedKmh === 0)) return false;
      if (filterKey === 'expiring' && getExpiryInfo(d.expiredAt).status === 'ok') return false;
      if (
        q &&
        !`${d.trackerName} ${d.driverName || ''} ${d.imei} ${d.primaryOwner || ''} ${(d.ownerAccounts || []).join(' ')} ${d.firmware} ${formatNetworkType(d.networkType)}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ownerScopedDevices, search, filterKey]);

  const groupedSections = useMemo(() => {
    if (!groupByOwner || ownerFilter || accountGroups.length === 0) return null;
    const byImei = new Map(filtered.map((d) => [d.imei, d]));
    const sections: Array<{
      key: string;
      title: string;
      parentAccount: string | null;
      depth: number;
      devices: FleetDevice[];
      onlineCount: number;
    }> = [];
    const placedImeis = new Set<string>();

    for (const g of accountGroups) {
      const list = g.imeis
        .map((im) => byImei.get(im))
        .filter((d): d is FleetDevice => Boolean(d));
      if (list.length === 0) continue;
      for (const d of list) placedImeis.add(d.imei);
      sections.push({
        key: g.account,
        title: g.displayLabel,
        parentAccount: g.parentAccount,
        depth: g.depth,
        devices: list,
        onlineCount: list.filter((d) => d.online).length,
      });
    }

    const ungrouped = filtered.filter((d) => !placedImeis.has(d.imei));
    if (ungrouped.length > 0) {
      sections.push({
        key: '__ungrouped__',
        title: 'Unit Lainnya',
        parentAccount: null,
        depth: 0,
        devices: ungrouped,
        onlineCount: ungrouped.filter((d) => d.online).length,
      });
    }
    return sections;
  }, [groupByOwner, ownerFilter, accountGroups, filtered]);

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
      color: 'text-accent',
      activeClass: 'border-accent-line bg-accent-soft',
    },
    {
      key: 'online',
      label: 'Online',
      value: stats.online,
      icon: Radio,
      color: 'text-live',
      activeClass: 'border-live-line bg-live-soft',
    },
    {
      key: 'offline',
      label: 'Offline',
      value: stats.offline,
      icon: WifiOff,
      color: 'text-ink-muted',
      activeClass: 'border-line-strong bg-surface-elevated',
    },
    {
      key: 'driving',
      label: 'Driving',
      value: stats.driving,
      icon: Navigation,
      color: 'text-teal-500',
      activeClass: 'border-teal-500/40 bg-teal-500/10',
    },
    {
      key: 'parking',
      label: 'Parking',
      value: stats.parking,
      icon: ParkingCircle,
      color: 'text-indigo-500',
      activeClass: 'border-indigo-500/40 bg-indigo-500/10',
    },
    {
      key: 'expiring',
      label: 'Exp ≤ 30 Hari',
      value: stats.expiring,
      icon: AlertTriangle,
      color: stats.expiring > 0 ? 'text-warning' : 'text-ink-muted',
      activeClass: 'border-warning-line bg-warning-soft',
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
              aria-pressed={active}
              onClick={() => setFilterKey(active && c.key !== 'all' ? 'all' : c.key)}
              className={`text-left rounded-card p-3.5 border transition-all cursor-pointer shadow-card hover:shadow-elevated ${
                active
                  ? `${c.activeClass}`
                  : 'bg-surface border-line hover:border-line-strong'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-ink-secondary">
                <span>{c.label}</span>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${c.color}`} aria-hidden="true" />
              </div>
              <div className="mt-1.5 text-2xl font-mono font-extrabold tabular-nums text-ink">
                {c.value}
              </div>
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="rounded-card bg-surface border border-line p-4 flex flex-wrap items-center justify-between gap-3 shadow-card">
        <div>
          <h2 className="text-base font-bold text-ink">
            Direktori Armada Production{' '}
            <span className="font-mono tabular-nums text-sm text-accent">
              ({filtered.length}/{ownerScopedDevices.length})
            </span>
          </h2>
          <p className="text-xs text-ink-secondary">
            Status online/offline realtime
            {accountGroups.length > 0 ? ' · mendukung pengelompokan per akun pemilik' : ''}.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {accountGroups.length > 0 && (
            <SelectDropdown
              value={ownerFilter}
              onChange={setOwnerFilter}
              options={[
                {
                  value: '',
                  label: 'Semua Akun Pemilik',
                  badge: `${devices.length} unit`,
                },
                ...accountGroups.map<SelectOption>((g) => ({
                  value: g.account,
                  label: g.displayLabel,
                  badge: `${g.onlineCount}/${g.deviceCount}`,
                  indent: g.depth >= 2 ? 1 : 0,
                  dotClass: g.onlineCount > 0 ? 'bg-emerald-500' : 'bg-slate-400',
                  keywords: g.account,
                })),
              ]}
              icon={<Building2 className="w-3.5 h-3.5" />}
              ariaLabel="Filter Akun Pemilik"
              searchPlaceholder="Cari akun pemilik..."
              clearable
              menuMinWidth={240}
              className="min-w-[180px]"
            />
          )}

          {accountGroups.length > 0 && !ownerFilter && (
            <button
              type="button"
              onClick={handleToggleGroupByOwner}
              aria-pressed={groupByOwner}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                groupByOwner
                  ? 'bg-accent-soft text-accent border-accent-line'
                  : 'bg-surface-subtle text-ink-secondary border-line hover:border-line-strong hover:text-ink'
              }`}
              title="Kelompokkan daftar unit berdasarkan akun pemilik"
            >
              <FolderTree className="w-3.5 h-3.5" aria-hidden="true" />
              Grup Akun
            </button>
          )}

          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Cari unit, IMEI, atau pemilik armada"
              placeholder="Cari unit, IMEI, pemilik..."
              className="pl-8 pr-3 py-1.5 w-56 rounded-lg text-xs bg-surface-subtle border border-line text-ink placeholder:text-ink-muted focus:border-accent-line transition-colors"
            />
          </div>

          <div
            role="group"
            aria-label="Mode tampilan daftar armada"
            className="inline-flex rounded-lg bg-surface-subtle p-0.5 border border-line"
          >
            <button
              type="button"
              onClick={() => handleSetView('grid')}
              aria-pressed={viewMode === 'grid'}
              title="Tampilan Kartu Grid"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" /> Grid
            </button>
            <button
              type="button"
              onClick={() => handleSetView('table')}
              aria-pressed={viewMode === 'table'}
              title="Tampilan Tabel Kompak"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <List className="w-3.5 h-3.5" aria-hidden="true" /> Tabel
            </button>
          </div>
        </div>
      </div>

      {/* Empty State / Grouped / Flat View */}
      {filtered.length === 0 ? (
        <div className="rounded-card bg-surface border border-line p-12 text-center text-sm text-ink-secondary shadow-card">
          Tidak ada unit armada yang cocok dengan filter saat ini.
        </div>
      ) : groupedSections ? (
        <div className="space-y-5">
          {groupedSections.map((section) => (
            <div key={section.key} className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-accent-soft text-accent border border-accent-line">
                    <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                      <span>{section.title}</span>
                      {section.depth >= 2 && section.parentAccount && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-surface-subtle border border-line text-ink-secondary">
                          sub-akun {section.parentAccount}
                        </span>
                      )}
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono tabular-nums px-2 py-0.5 rounded-full bg-live-soft text-live border border-live-line font-semibold">
                    {section.onlineCount}/{section.devices.length} Online
                  </span>
                  {section.key !== '__ungrouped__' && (
                    <button
                      type="button"
                      onClick={() => setOwnerFilter(section.key)}
                      className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                    >
                      Fokus Akun →
                    </button>
                  )}
                </div>
              </div>

              {viewMode === 'grid' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {section.devices.map((d) => {
                    const exp = getExpiryInfo(d.expiredAt);
                    const isDriving = d.online && d.speedKmh > 0;
                    return (
                      <div
                        key={`${section.key}-${d.imei}`}
                        className="rounded-card bg-surface border border-line hover:border-accent-line p-4 space-y-3 shadow-card transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-base text-ink flex items-center gap-2">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                  d.online ? 'bg-live msd-dot-live' : 'bg-ink-muted/60'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{d.trackerName}</span>
                            </div>
                            <div className="text-xs font-mono text-ink-muted mt-0.5">
                              {d.imei} · {d.trackerType}
                            </div>
                            {d.driverName && (
                              <div className="text-[11px] text-ink-secondary mt-0.5 truncate">
                                Driver: <span className="font-semibold text-ink">{d.driverName}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  d.online
                                    ? isDriving
                                      ? 'bg-live-soft text-live border-live-line'
                                      : 'bg-accent-soft text-accent border-accent-line'
                                    : 'bg-surface-subtle text-ink-muted border-line'
                                }`}
                              >
                                {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                              </span>
                              {d.accOn !== null && d.accOn !== undefined && renderAccBadge(d.accOn, true)}
                            </div>
                            {exp.status !== 'ok' && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                  exp.status === 'expired'
                                    ? 'bg-critical-soft text-critical border-critical-line'
                                    : 'bg-warning-soft text-warning border-warning-line'
                                }`}
                              >
                                {exp.status === 'expired' ? 'EXPIRED' : `EXP ${exp.daysLeft} HARI`}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs text-ink-secondary">
                          <div className="flex items-center gap-1.5 font-mono tabular-nums text-ink">
                            <Gauge className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                            <b>{d.speedKmh}</b> km/h
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Satellite className="w-3.5 h-3.5 text-live shrink-0" aria-hidden="true" />
                            <span className="font-mono tabular-nums">Sat {d.satellites ?? '-'}</span>
                            <span className="text-ink-muted">·</span>
                            <SignalBars signal={d.gsmSignal} />
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Wifi className="w-3.5 h-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                            <span className="truncate">{formatNetworkType(d.networkType)}</span>
                          </div>
                          <div className="flex items-center gap-1.5 font-mono tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
                            {d.mileageM ? `${(d.mileageM / 1000).toFixed(1)} km` : '-'} ·{' '}
                            {formatDuration(d.runTimeSec)}
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs pt-2 border-t border-line">
                          <span className="inline-flex items-center gap-1 text-ink-secondary">
                            <Camera className="w-3.5 h-3.5 text-violet-500" aria-hidden="true" />
                            {d.connectedChannels.length > 0
                              ? `CH ${d.connectedChannels.join(', ')}`
                              : `${d.channelCount} CH`}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted">
                            <Cpu className="w-3 h-3" aria-hidden="true" /> {d.firmware}
                          </span>
                          {d.online && onOpenLiveVideo && (
                            <button
                              type="button"
                              disabled={d.accOn !== true}
                              onClick={() => d.accOn === true && onOpenLiveVideo(d)}
                              title={
                                d.accOn === true
                                  ? `Buka Live Kamera ${d.trackerName}`
                                  : 'Live kamera tidak tersedia (ACC OFF)'
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors ${
                                d.accOn === true
                                  ? 'bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border-critical-line cursor-pointer'
                                  : 'bg-surface-subtle text-ink-muted border-line opacity-60 cursor-not-allowed'
                              }`}
                            >
                              <Video className="w-3 h-3" aria-hidden="true" /> Live
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-ink-muted">
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <MapPin className="w-3 h-3" aria-hidden="true" />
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
                <div className="rounded-card bg-surface border border-line overflow-hidden shadow-card">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-subtle text-ink-muted uppercase border-b border-line">
                        <tr>
                          <th className="px-4 py-3">Unit / IMEI</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">ACC</th>
                          <th className="px-4 py-3">Speed</th>
                          <th className="px-4 py-3">Jaringan / Signal</th>
                          <th className="px-4 py-3">Sat</th>
                          <th className="px-4 py-3">Open (24j)</th>
                          <th className="px-4 py-3">Firmware</th>
                          <th className="px-4 py-3">Update</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/80">
                        {section.devices.map((d) => {
                          const exp = getExpiryInfo(d.expiredAt);
                          const isDriving = d.online && d.speedKmh > 0;
                          return (
                            <tr
                              key={`${section.key}-${d.imei}`}
                              className="hover:bg-surface-subtle transition-colors"
                            >
                              <td className="px-4 py-2.5">
                                <div className="font-bold text-ink flex items-center gap-1.5">
                                  <span>{d.trackerName}</span>
                                  {exp.status !== 'ok' && (
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                                        exp.status === 'expired'
                                          ? 'bg-critical-soft text-critical border-critical-line'
                                          : 'bg-warning-soft text-warning border-warning-line'
                                      }`}
                                    >
                                      {exp.status === 'expired' ? 'EXP' : `${exp.daysLeft}h`}
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[10px] text-ink-muted">
                                  {d.imei} · {d.trackerType}
                                </div>
                                {d.driverName && (
                                  <div className="text-[10px] text-ink-secondary mt-0.5">
                                    Driver: <span className="font-semibold text-ink">{d.driverName}</span>
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                      d.online
                                        ? isDriving
                                          ? 'bg-live-soft text-live border-live-line'
                                          : 'bg-accent-soft text-accent border-accent-line'
                                        : 'bg-surface-subtle text-ink-muted border-line'
                                    }`}
                                  >
                                    {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                                  </span>
                                  {d.online && onOpenLiveVideo && (
                                    <button
                                      type="button"
                                      disabled={d.accOn !== true}
                                      onClick={() => d.accOn === true && onOpenLiveVideo(d)}
                                      title={
                                        d.accOn === true
                                          ? `Buka Live Kamera ${d.trackerName}`
                                          : 'Live kamera tidak tersedia (ACC OFF)'
                                      }
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                                        d.accOn === true
                                          ? 'bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border-critical-line cursor-pointer'
                                          : 'bg-surface-subtle text-ink-muted border-line opacity-60 cursor-not-allowed'
                                      }`}
                                    >
                                      <Video className="w-3 h-3" aria-hidden="true" /> Live
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap">
                                {renderAccBadge(d.accOn)}
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums font-bold text-ink">
                                {d.speedKmh} km/h
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap text-ink-secondary">
                                <div className="flex items-center gap-2">
                                  <span>{formatNetworkType(d.networkType)}</span>
                                  <SignalBars signal={d.gsmSignal} />
                                </div>
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums text-ink-secondary">
                                {d.satellites ?? '-'}
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums">
                                {d.openAlarms24h > 0 ? (
                                  <span className="font-bold text-critical">{d.openAlarms24h}</span>
                                ) : (
                                  <span className="text-ink-muted">0</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-[11px] text-ink-muted">
                                {d.firmware}
                              </td>
                              <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">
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
          ))}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((d) => {
            const exp = getExpiryInfo(d.expiredAt);
            const isDriving = d.online && d.speedKmh > 0;
            return (
              <div
                key={d.imei}
                className="rounded-card bg-surface border border-line hover:border-accent-line p-4 space-y-3 shadow-card transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-base text-ink flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          d.online ? 'bg-live msd-dot-live' : 'bg-ink-muted/60'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{d.trackerName}</span>
                      {d.primaryOwner && (
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-accent-soft text-accent border border-accent-line shrink-0">
                          {d.primaryOwner}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-ink-muted mt-0.5">
                      {d.imei} · {d.trackerType}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <div className="flex items-center gap-1 flex-wrap justify-end">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          d.online
                            ? isDriving
                              ? 'bg-live-soft text-live border-live-line'
                              : 'bg-accent-soft text-accent border-accent-line'
                            : 'bg-surface-subtle text-ink-muted border-line'
                        }`}
                      >
                        {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                      </span>
                      {d.accOn !== null && d.accOn !== undefined && renderAccBadge(d.accOn, true)}
                    </div>
                    {exp.status !== 'ok' && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                          exp.status === 'expired'
                            ? 'bg-critical-soft text-critical border-critical-line'
                            : 'bg-warning-soft text-warning border-warning-line'
                        }`}
                      >
                        {exp.status === 'expired' ? 'EXPIRED' : `EXP ${exp.daysLeft} HARI`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-ink-secondary">
                  <div className="flex items-center gap-1.5 font-mono tabular-nums text-ink">
                    <Gauge className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                    <b>{d.speedKmh}</b> km/h
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Satellite className="w-3.5 h-3.5 text-live shrink-0" aria-hidden="true" />
                    <span className="font-mono tabular-nums">Sat {d.satellites ?? '-'}</span>
                    <span className="text-ink-muted">·</span>
                    <SignalBars signal={d.gsmSignal} />
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Wifi className="w-3.5 h-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                    <span className="truncate">{formatNetworkType(d.networkType)}</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
                    {d.mileageM ? `${(d.mileageM / 1000).toFixed(1)} km` : '-'} · {formatDuration(d.runTimeSec)}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-line">
                  <span className="inline-flex items-center gap-1 text-ink-secondary">
                    <Camera className="w-3.5 h-3.5 text-violet-500" aria-hidden="true" />
                    {d.connectedChannels.length > 0
                      ? `CH ${d.connectedChannels.join(', ')}`
                      : `${d.channelCount} CH`}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted">
                    <Cpu className="w-3 h-3" aria-hidden="true" /> {d.firmware}
                  </span>
                  {d.online && onOpenLiveVideo && (
                    <button
                      type="button"
                      disabled={d.accOn !== true}
                      onClick={() => d.accOn === true && onOpenLiveVideo(d)}
                      title={
                        d.accOn === true
                          ? `Buka Live Kamera ${d.trackerName}`
                          : 'Live kamera tidak tersedia (ACC OFF)'
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors ${
                        d.accOn === true
                          ? 'bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border-critical-line cursor-pointer'
                          : 'bg-surface-subtle text-ink-muted border-line opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Video className="w-3 h-3" aria-hidden="true" /> Live
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-ink-muted">
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <MapPin className="w-3 h-3" aria-hidden="true" />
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
        <div className="rounded-card bg-surface border border-line overflow-hidden shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-subtle text-ink-muted uppercase border-b border-line">
                <tr>
                  <th className="px-4 py-3">Unit / IMEI</th>
                  {accountGroups.length > 0 && <th className="px-4 py-3">Akun Pemilik</th>}
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">ACC</th>
                  <th className="px-4 py-3">Speed</th>
                  <th className="px-4 py-3">Jaringan / Signal</th>
                  <th className="px-4 py-3">Sat</th>
                  <th className="px-4 py-3">Open (24j)</th>
                  <th className="px-4 py-3">Firmware</th>
                  <th className="px-4 py-3">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/80">
                {filtered.map((d) => {
                  const exp = getExpiryInfo(d.expiredAt);
                  const isDriving = d.online && d.speedKmh > 0;
                  return (
                    <tr key={d.imei} className="hover:bg-surface-subtle transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="font-bold text-ink flex items-center gap-1.5">
                          <span>{d.trackerName}</span>
                          {exp.status !== 'ok' && (
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                                exp.status === 'expired'
                                  ? 'bg-critical-soft text-critical border-critical-line'
                                  : 'bg-warning-soft text-warning border-warning-line'
                              }`}
                            >
                              {exp.status === 'expired' ? 'EXP' : `${exp.daysLeft}h`}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-ink-muted">
                          {d.imei} · {d.trackerType}
                        </div>
                      </td>
                      {accountGroups.length > 0 && (
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {d.ownerAccounts && d.ownerAccounts.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {d.ownerAccounts.map((acc) => (
                                <span
                                  key={acc}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent-soft text-accent border border-accent-line"
                                >
                                  {acc}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-ink-muted">-</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              d.online
                                ? isDriving
                                  ? 'bg-live-soft text-live border-live-line'
                                  : 'bg-accent-soft text-accent border-accent-line'
                                : 'bg-surface-subtle text-ink-muted border-line'
                            }`}
                          >
                            {d.online ? (isDriving ? 'DRIVING' : 'PARKIR') : 'OFFLINE'}
                          </span>
                          {d.online && onOpenLiveVideo && (
                            <button
                              type="button"
                              disabled={d.accOn !== true}
                              onClick={() => d.accOn === true && onOpenLiveVideo(d)}
                              title={
                                d.accOn === true
                                  ? `Buka Live Kamera ${d.trackerName}`
                                  : 'Live kamera tidak tersedia (ACC OFF)'
                              }
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                                d.accOn === true
                                  ? 'bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border-critical-line cursor-pointer'
                                  : 'bg-surface-subtle text-ink-muted border-line opacity-60 cursor-not-allowed'
                              }`}
                            >
                              <Video className="w-3 h-3" aria-hidden="true" /> Live
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {renderAccBadge(d.accOn)}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums font-bold text-ink">
                        {d.speedKmh} km/h
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-ink-secondary">
                        <div className="flex items-center gap-2">
                          <span>{formatNetworkType(d.networkType)}</span>
                          <SignalBars signal={d.gsmSignal} />
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-ink-secondary">{d.satellites ?? '-'}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        {d.openAlarms24h > 0 ? (
                          <span className="font-bold text-critical">{d.openAlarms24h}</span>
                        ) : (
                          <span className="text-ink-muted">0</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-ink-muted">{d.firmware}</td>
                      <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">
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
