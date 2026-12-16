import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import type {
  AccountGroup,
  AlarmRecord,
  AlarmSeverity,
  AlarmStatus,
  CustomMapBounds,
  CustomMapLayer,
  FatigueEscalation,
  FleetDevice,
} from '../types';
import { formatEventLabel, formatNetworkType } from '../utils/format';
import { FullScreenLoader } from './AppLoader';
import { CustomMapManagerModal } from './CustomMapManagerModal';
import { BulkValidateModal } from './live/BulkValidateModal';
import { FatigueEscalationBanner } from './live/FatigueEscalationBanner';
import { FleetStatusPanel } from './live/FleetStatusPanel';
import { LiveAlarmFeedPanel } from './live/LiveAlarmFeedPanel';
import { LiveKpiStrip } from './live/LiveKpiStrip';
import { LiveMapCard } from './live/LiveMapCard';

interface LiveOperationsViewProps {
  userId: string;
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
  escalations: FatigueEscalation[];
  alarms: AlarmRecord[];
  recentAlarmKeys: Set<string>;
  alarmSummary: {
    total: number;
    open: number;
    critical?: number;
    criticalOpen?: number;
    overspeed?: number;
    overspeedOpen?: number;
    acknowledged: number;
    resolved: number;
    trueAlarms?: number;
    falseAlarms?: number;
    unvalidatedAlarms?: number;
  };
  selectedImei: string | null;
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  customMaps: CustomMapLayer[];
  onCustomMapsChange: (next: CustomMapLayer[]) => void;
  onSelectDevice: (imei: string | null) => void;
  onOpenLiveVideo?: (device: FleetDevice) => void;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
  onQuickStatus: (alarm: AlarmRecord, status: AlarmStatus) => Promise<void>;
  onBulkAck: (owner?: string) => Promise<void>;
  onBulkValidate: (payload: {
    imei?: string;
    owner?: string;
    category?: string;
    severity?: string;
    status?: string;
    alarmKeys?: string[];
    isTrueAlarm: boolean;
    remark: string;
  }) => Promise<{
    totalTargeted: number;
    validatedCount: number;
    failedCount: number;
    skippedCount: number;
    errors: string[];
  }>;
}

export function LiveOperationsView({
  userId,
  devices,
  accountGroups,
  escalations,
  alarms,
  recentAlarmKeys,
  alarmSummary,
  selectedImei,
  darkMode,
  cartoDarkUrl,
  customMaps,
  onCustomMapsChange,
  onSelectDevice,
  onOpenLiveVideo,
  onInspectAlarm,
  onQuickStatus,
  onBulkAck,
  onBulkValidate,
}: LiveOperationsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | AlarmStatus>('all');
  const [validationFilter, setValidationFilter] = useState<
    'all' | 'unvalidated' | 'true_alarm' | 'false_alarm'
  >('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | AlarmSeverity>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [focusedAlarm, setFocusedAlarm] = useState<AlarmRecord | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [ownerFilter, setOwnerFilter] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitStatusTab, setUnitStatusTab] = useState<'all' | 'online' | 'offline'>('all');

  const ownerGroup = useMemo(
    () => (ownerFilter ? accountGroups.find((g) => g.account === ownerFilter) || null : null),
    [accountGroups, ownerFilter]
  );
  const ownerImeiSet = useMemo(() => {
    if (!ownerFilter) return null;
    if (ownerGroup) return new Set(ownerGroup.imeis);
    const low = ownerFilter.toLowerCase();
    return new Set(
      devices
        .filter((d) => d.ownerAccounts?.some((a) => a.toLowerCase() === low))
        .map((d) => d.imei)
    );
  }, [ownerFilter, ownerGroup, devices]);
  const selectedOwnerLabel = ownerGroup ? ownerGroup.displayLabel : ownerFilter || null;

  const ownerDevices = useMemo(
    () => (ownerImeiSet ? devices.filter((d) => ownerImeiSet.has(d.imei)) : devices),
    [devices, ownerImeiSet]
  );

  const handleOwnerFilterChange = (nextOwner: string) => {
    setOwnerFilter(nextOwner);
    if (nextOwner && selectedImei) {
      const grp = accountGroups.find((g) => g.account === nextOwner);
      if (grp && !grp.imeis.includes(selectedImei)) {
        onSelectDevice(null);
      }
    }
  };

  const resetAllFeedFilters = () => {
    setStatusFilter('all');
    setValidationFilter('all');
    setSeverityFilter('all');
    setCategoryFilter('all');
    setOwnerFilter('');
    setSearch('');
    onSelectDevice(null);
  };

  // Reset visibleLimit setiap kali filter feed berubah
  useEffect(() => {
    setVisibleLimit(100);
  }, [selectedImei, ownerFilter, statusFilter, validationFilter, severityFilter, categoryFilter, search]);

  // State Custom GeoTIFF Maps (per user, multi-layer)
  const [mapManagerOpen, setMapManagerOpen] = useState(false);
  const [focusLayerBounds, setFocusLayerBounds] = useState<{
    bounds: CustomMapBounds;
    ts: number;
  } | null>(null);
  const [togglingMapId, setTogglingMapId] = useState<string | null>(null);

  const activeCustomMapsCount = useMemo(
    () => customMaps.filter((m) => m.enabled).length,
    [customMaps]
  );

  const handleQuickToggleCustomMap = async (layer: CustomMapLayer) => {
    setTogglingMapId(layer.id);
    try {
      const res = await api.updateCustomMap(layer.id, { enabled: !layer.enabled });
      onCustomMapsChange(customMaps.map((m) => (m.id === layer.id ? res.data : m)));
      toast.success(`Layer "${layer.name}" ${res.data.enabled ? 'diaktifkan' : 'dinonaktifkan'}.`);
    } catch {
      toast.error(`Gagal mengubah status layer "${layer.name}".`);
    } finally {
      setTogglingMapId(null);
    }
  };

  const handleFocusCustomMap = (layer: CustomMapLayer) => {
    if (!layer.bounds) return;
    setFocusedAlarm(null);
    setFocusLayerBounds({ bounds: layer.bounds, ts: Date.now() });
  };

  // State modal Validasi Massal (True / False Alarm)
  const [bulkValOpen, setBulkValOpen] = useState(false);
  const [bulkValScope, setBulkValScope] = useState<'filtered' | 'all'>('all');
  const [bulkValIsTrue, setBulkValIsTrue] = useState<boolean>(true);
  const [bulkValRemark, setBulkValRemark] = useState('');
  const [bulkValBusy, setBulkValBusy] = useState(false);
  const [bulkValResult, setBulkValResult] = useState<{
    ok: boolean;
    msg: string;
  } | null>(null);

  const onlineDevices = devices.filter((d) => d.online).length;
  const criticalAlarms = useMemo(
    () => alarms.filter((a) => a.severity === 'critical'),
    [alarms]
  );
  const criticalCount = alarmSummary.critical ?? criticalAlarms.length;
  const criticalOpenCount =
    alarmSummary.criticalOpen ?? criticalAlarms.filter((a) => a.status === 'open').length;
  const overspeedAlarms = useMemo(
    () => alarms.filter((a) => a.category === 'OVERSPEED' || a.eventCode === 19),
    [alarms]
  );
  const overspeedCount = alarmSummary.overspeed ?? overspeedAlarms.length;
  const overspeedOpenCount =
    alarmSummary.overspeedOpen ?? overspeedAlarms.filter((a) => a.status === 'open').length;
  const overspeedMaxKmh = useMemo(
    () => overspeedAlarms.reduce((mx, a) => Math.max(mx, a.speedKmh || 0), 0),
    [overspeedAlarms]
  );
  const trueCount =
    alarmSummary.trueAlarms ?? alarms.filter((a) => a.validation === 'true_alarm').length;
  const falseCount =
    alarmSummary.falseAlarms ?? alarms.filter((a) => a.validation === 'false_alarm').length;
  const unvalidatedCount =
    alarmSummary.unvalidatedAlarms ?? alarms.filter((a) => !a.validation).length;
  const validatedTotal = trueCount + falseCount;
  const accuracyPct = validatedTotal > 0 ? Math.round((trueCount / validatedTotal) * 100) : null;

  // Hitungan akurat mengikuti scope unit/akun terpilih agar tombol & modal bulk action 100% konsisten
  const scopedAlarms = useMemo(() => {
    let list = alarms;
    if (ownerImeiSet) list = list.filter((a) => ownerImeiSet.has(a.imei));
    if (selectedImei) list = list.filter((a) => a.imei === selectedImei);
    return list;
  }, [alarms, ownerImeiSet, selectedImei]);
  const scopedOpenCount =
    selectedImei || ownerImeiSet
      ? scopedAlarms.filter((a) => a.status === 'open').length
      : alarmSummary.open;
  const scopedUnvalidatedCount =
    selectedImei || ownerImeiSet
      ? scopedAlarms.filter((a) => !a.validation).length
      : unvalidatedCount;
  const selectedDeviceName = useMemo(
    () =>
      selectedImei
        ? devices.find((d) => d.imei === selectedImei)?.trackerName || selectedImei
        : null,
    [devices, selectedImei]
  );

  // PERF-FE-04: Gunakan useDeferredValue agar pengetikan search pada 5.000 alarm tetap responsif
  const deferredSearch = useDeferredValue(search);
  const filteredAlarms = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return alarms.filter((a) => {
      if (ownerImeiSet && !ownerImeiSet.has(a.imei)) return false;
      if (selectedImei && a.imei !== selectedImei) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (validationFilter === 'unvalidated' && a.validation) return false;
      if (validationFilter === 'true_alarm' && a.validation !== 'true_alarm') return false;
      if (validationFilter === 'false_alarm' && a.validation !== 'false_alarm') return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && a.category !== categoryFilter) return false;
      if (q) {
        const hay =
          `${a.trackerName} ${a.driverName || ''} ${a.imei} ${a.primaryOwner || ''} ${a.eventName} ${formatEventLabel(a.eventName)} ${a.category} ${a.severity} ${a.validation || 'pending'} ${a.notes || ''} ${a.media?.snapshotFile || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alarms, ownerImeiSet, selectedImei, statusFilter, validationFilter, severityFilter, categoryFilter, deferredSearch]);

  const filteredUnvalidated = useMemo(
    () => filteredAlarms.filter((a) => !a.validation),
    [filteredAlarms]
  );

  const hasActiveFeedFilter =
    Boolean(ownerFilter) ||
    statusFilter !== 'all' ||
    validationFilter !== 'all' ||
    severityFilter !== 'all' ||
    categoryFilter !== 'all' ||
    search.trim().length > 0;

  const openBulkValidateModal = () => {
    setBulkValResult(null);
    setBulkValScope(hasActiveFeedFilter ? 'filtered' : 'all');
    setBulkValOpen(true);
  };

  const handleConfirmBulkValidate = async () => {
    setBulkValBusy(true);
    setBulkValResult(null);
    try {
      const payload =
        bulkValScope === 'filtered'
          ? {
              imei: selectedImei || undefined,
              owner: ownerFilter || undefined,
              alarmKeys: filteredUnvalidated.map((a) => a.alarmKey),
              isTrueAlarm: bulkValIsTrue,
              remark: bulkValRemark.trim(),
            }
          : {
              imei: selectedImei || undefined,
              owner: ownerFilter || undefined,
              isTrueAlarm: bulkValIsTrue,
              remark: bulkValRemark.trim(),
            };

      const res = await onBulkValidate(payload);
      setBulkValResult({
        ok: res.failedCount === 0,
        msg:
          res.failedCount === 0
            ? `Berhasil memvalidasi ${res.validatedCount} alarm sebagai ${bulkValIsTrue ? 'True Alarm' : 'False Alarm'}`
            : `Selesai: ${res.validatedCount} berhasil, ${res.failedCount} gagal.${res.errors[0] ? ` (${res.errors[0]})` : ''}`,
      });
      if (res.failedCount === 0) {
        setBulkValRemark('');
      }
    } catch (err) {
      setBulkValResult({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal menjalankan validasi massal.',
      });
    } finally {
      setBulkValBusy(false);
    }
  };

  const handleBulkAckClick = async () => {
    setBulkBusy(true);
    try {
      await onBulkAck(ownerFilter || undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const ownerOnlineDevices = useMemo(
    () => ownerDevices.filter((d) => d.online).length,
    [ownerDevices]
  );

  const filteredDevices = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    return ownerDevices.filter((d) => {
      if (unitStatusTab === 'online' && !d.online) return false;
      if (unitStatusTab === 'offline' && d.online) return false;
      if (
        q &&
        !`${d.trackerName} ${d.imei} ${d.primaryOwner || ''} ${formatNetworkType(d.networkType)}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ownerDevices, unitSearch, unitStatusTab]);

  const escalatedImeiSet = useMemo(
    () => new Set(escalations.map((e) => e.imei)),
    [escalations]
  );

  return (
    <div className="space-y-5">
      <FatigueEscalationBanner
        escalations={escalations}
        onInspectUnit={(escImei) => {
          setStatusFilter('all');
          setSeverityFilter('all');
          setValidationFilter('all');
          setSearch('');
          onSelectDevice(escImei);
          setCategoryFilter('DMS');
        }}
      />

      <LiveKpiStrip
        devices={devices}
        onlineDevices={onlineDevices}
        alarmSummary={alarmSummary}
        criticalCount={criticalCount}
        criticalOpenCount={criticalOpenCount}
        overspeedCount={overspeedCount}
        overspeedOpenCount={overspeedOpenCount}
        overspeedMaxKmh={overspeedMaxKmh}
        trueCount={trueCount}
        falseCount={falseCount}
        unvalidatedCount={unvalidatedCount}
        accuracyPct={accuracyPct}
        severityFilter={severityFilter}
        categoryFilter={categoryFilter}
        validationFilter={validationFilter}
        onToggleOpenFilter={() => {
          if (statusFilter === 'open' && severityFilter === 'all') {
            setStatusFilter('all');
          } else {
            setStatusFilter('open');
            setSeverityFilter('all');
            setCategoryFilter('all');
            setValidationFilter('all');
            setOwnerFilter('');
            setSearch('');
            onSelectDevice(null);
          }
        }}
        onToggleCriticalFilter={() => {
          if (
            severityFilter === 'critical' &&
            statusFilter === 'all' &&
            categoryFilter === 'all' &&
            validationFilter === 'all'
          ) {
            setSeverityFilter('all');
          } else {
            setSeverityFilter('critical');
            setStatusFilter('all');
            setCategoryFilter('all');
            setValidationFilter('all');
            setOwnerFilter('');
            setSearch('');
            onSelectDevice(null);
          }
        }}
        onToggleOverspeedFilter={() => {
          if (
            categoryFilter === 'OVERSPEED' &&
            statusFilter === 'all' &&
            severityFilter === 'all' &&
            validationFilter === 'all'
          ) {
            setCategoryFilter('all');
          } else {
            setCategoryFilter('OVERSPEED');
            setStatusFilter('all');
            setSeverityFilter('all');
            setValidationFilter('all');
            setOwnerFilter('');
            setSearch('');
            onSelectDevice(null);
          }
        }}
        onCycleTrueFalseFilter={() => {
          const nextVal =
            validationFilter === 'true_alarm'
              ? 'false_alarm'
              : validationFilter === 'false_alarm'
              ? 'all'
              : 'true_alarm';
          setValidationFilter(nextVal);
          if (nextVal !== 'all') {
            setStatusFilter('all');
            setSeverityFilter('all');
            setCategoryFilter('all');
            setOwnerFilter('');
            setSearch('');
            onSelectDevice(null);
          }
        }}
        onToggleUnvalidatedFilter={() => {
          if (validationFilter === 'unvalidated') {
            setValidationFilter('all');
          } else {
            setValidationFilter('unvalidated');
            setStatusFilter('all');
            setSeverityFilter('all');
            setCategoryFilter('all');
            setOwnerFilter('');
            setSearch('');
            onSelectDevice(null);
          }
        }}
      />

      {/* Main Split Command View (sejajar penuh antara kolom kiri & kanan di desktop) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <LiveAlarmFeedPanel
          filteredAlarms={filteredAlarms}
          recentAlarmKeys={recentAlarmKeys}
          visibleLimit={visibleLimit}
          selectedImei={selectedImei}
          selectedDeviceName={selectedDeviceName || selectedOwnerLabel}
          selectedOwnerLabel={selectedOwnerLabel}
          scopedOpenCount={scopedOpenCount}
          scopedUnvalidatedCount={scopedUnvalidatedCount}
          unvalidatedCount={unvalidatedCount}
          trueCount={trueCount}
          falseCount={falseCount}
          statusFilter={statusFilter}
          validationFilter={validationFilter}
          categoryFilter={categoryFilter}
          severityFilter={severityFilter}
          search={search}
          hasActiveFeedFilter={hasActiveFeedFilter}
          bulkBusy={bulkBusy}
          onStatusFilterChange={setStatusFilter}
          onValidationFilterChange={setValidationFilter}
          onCategoryFilterChange={setCategoryFilter}
          onSeverityFilterChange={setSeverityFilter}
          onSearchChange={setSearch}
          onResetAllFilters={resetAllFeedFilters}
          onClearSelectedDevice={() => onSelectDevice(null)}
          onClearSelectedOwner={() => setOwnerFilter('')}
          onOpenBulkValidate={openBulkValidateModal}
          onBulkAck={handleBulkAckClick}
          onInspectAlarm={onInspectAlarm}
          onFocusAlarm={setFocusedAlarm}
          onQuickStatus={onQuickStatus}
          onLoadMore={() => setVisibleLimit((n) => n + 100)}
          onShowAll={() => setVisibleLimit(filteredAlarms.length)}
        />

        {/* Right: Live Map + Fleet Panel */}
        <section className="xl:col-span-5 flex flex-col gap-4 xl:h-[calc(100vh-225px)] xl:min-h-[760px]">
          <LiveMapCard
            devices={ownerDevices}
            focusedAlarm={focusedAlarm}
            selectedImei={selectedImei}
            darkMode={darkMode}
            cartoDarkUrl={cartoDarkUrl}
            customMaps={customMaps}
            activeCustomMapsCount={activeCustomMapsCount}
            focusLayerBounds={focusLayerBounds}
            togglingMapId={togglingMapId}
            onResetFocusedAlarm={() => setFocusedAlarm(null)}
            onOpenMapManager={() => setMapManagerOpen(true)}
            onQuickToggleCustomMap={handleQuickToggleCustomMap}
            onFocusCustomMap={handleFocusCustomMap}
          />

          <FleetStatusPanel
            devicesCount={ownerDevices.length}
            onlineDevices={ownerOnlineDevices}
            filteredDevices={filteredDevices}
            accountGroups={accountGroups}
            ownerFilter={ownerFilter}
            onOwnerFilterChange={handleOwnerFilterChange}
            selectedImei={selectedImei}
            escalatedImeiSet={escalatedImeiSet}
            unitStatusTab={unitStatusTab}
            unitSearch={unitSearch}
            onUnitStatusTabChange={setUnitStatusTab}
            onUnitSearchChange={setUnitSearch}
            onSelectDevice={onSelectDevice}
            onOpenLiveVideo={onOpenLiveVideo}
          />
        </section>
      </div>

      <BulkValidateModal
        open={bulkValOpen}
        busy={bulkValBusy}
        scope={bulkValScope}
        isTrueAlarm={bulkValIsTrue}
        remark={bulkValRemark}
        result={bulkValResult}
        filteredUnvalidatedCount={filteredUnvalidated.length}
        scopedUnvalidatedCount={scopedUnvalidatedCount}
        selectedDeviceName={selectedDeviceName || selectedOwnerLabel}
        onScopeChange={setBulkValScope}
        onIsTrueChange={setBulkValIsTrue}
        onRemarkChange={setBulkValRemark}
        onClose={() => setBulkValOpen(false)}
        onConfirm={handleConfirmBulkValidate}
      />

      {/* Modal Manajemen Custom GeoTIFF Map (Multi-Layer per User) */}
      <CustomMapManagerModal
        open={mapManagerOpen}
        userId={userId}
        layers={customMaps}
        onClose={() => setMapManagerOpen(false)}
        onChangeLayers={onCustomMapsChange}
        onFocusLayer={handleFocusCustomMap}
      />

      <FullScreenLoader
        open={bulkBusy || bulkValBusy}
        label={
          bulkValBusy
            ? 'Menyinkronkan validasi massal ...'
            : 'Memproses ACK massal...'
        }
        sublabel={
          bulkValBusy
            ? 'Mengirim status True/False alarm'
            : 'Memperbarui status alarm open di dashboard'
        }
      />
    </div>
  );
}
