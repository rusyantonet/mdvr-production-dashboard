import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Radio,
  Sparkles,
  Square,
  StopCircle,
  Video,
  VolumeX,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../api';
import type { AccountGroup, FleetDevice, LiveStreamStatusResponse } from '../../types';
import { ErrorBoundary } from '../ErrorBoundary';
import { StreamTileCard, type StreamSlot } from './StreamTileCard';
import { StreamUnitSidebar, type ActiveSlotKeyMap } from './StreamUnitSidebar';
import {
  hasWebCodecsSupport,
  parseDeviceChannels,
  type StreamQuality,
  type StreamStatus,
} from './useLiveStreamPlayer';

export type GridLayoutKey = '1x1' | '2x2' | '3x3' | '4x4';

const LAYOUT_OPTIONS: Array<{ key: GridLayoutKey; label: string; capacity: number; gridClass: string }> = [
  { key: '1x1', label: '1×1', capacity: 1, gridClass: 'grid-cols-1' },
  { key: '2x2', label: '2×2', capacity: 4, gridClass: 'grid-cols-1 md:grid-cols-2' },
  { key: '3x3', label: '3×3', capacity: 9, gridClass: 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3' },
  { key: '4x4', label: '4×4', capacity: 16, gridClass: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4' },
];

const HIDDEN_TAB_PAUSE_MS = 30 * 1000;
const HARD_MAX_SLOTS = 16;

let slotSeq = 1;
function nextSlotId(): string {
  slotSeq += 1;
  return `slot_${Date.now()}_${slotSeq}`;
}

interface StreamingViewProps {
  devices: FleetDevice[];
  accountGroups: AccountGroup[];
}

export function StreamingView({ devices, accountGroups }: StreamingViewProps) {
  const [layout, setLayout] = useState<GridLayoutKey>('2x2');
  const [slots, setSlots] = useState<StreamSlot[]>([]);
  const [activeAudioSlotId, setActiveAudioSlotId] = useState<string | null>(null);
  const [focusedSlotId, setFocusedSlotId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [serverStatus, setServerStatus] = useState<LiveStreamStatusResponse | null>(null);
  const [telemetryMap, setTelemetryMap] = useState<
    Record<string, { fps: number; kbps: number; status: StreamStatus }>
  >({});

  const hiddenTimerRef = useRef<number | null>(null);
  const webCodecsSupported = useMemo(() => hasWebCodecsSupport(), []);

  const maxSlots = useMemo(() => {
    const serverCap = serverStatus?.maxStreamsPerAccount;
    if (typeof serverCap === 'number' && serverCap >= 1) {
      return Math.min(HARD_MAX_SLOTS, serverCap);
    }
    return HARD_MAX_SLOTS;
  }, [serverStatus?.maxStreamsPerAccount]);

  const deviceByImei = useMemo(() => {
    const map = new Map<string, FleetDevice>();
    for (const d of devices) map.set(d.imei, d);
    return map;
  }, [devices]);

  const activeSlotKeys = useMemo<ActiveSlotKeyMap>(() => {
    const out: ActiveSlotKeyMap = {};
    for (const s of slots) {
      out[`${s.imei}:${s.channel}`] = s.id;
    }
    return out;
  }, [slots]);

  // Poll status kapasitas live-stream dari server setiap 10 detik & saat jumlah slot berubah
  useEffect(() => {
    let active = true;
    const loadStatus = () => {
      api
        .getLiveStreamStatus()
        .then((res) => {
          if (active) setServerStatus(res);
        })
        .catch(() => {});
    };
    loadStatus();
    const id = window.setInterval(loadStatus, 10000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [slots.length]);

  // Auto-pause terpusat untuk seluruh tile bila tab disembunyikan > 30 detik (hemat kuota SIM)
  useEffect(() => {
    if (slots.length === 0) return;
    const onVis = () => {
      if (document.hidden) {
        hiddenTimerRef.current = window.setTimeout(() => {
          setSlots((prev) =>
            prev.map((s) =>
              s.paused
                ? s
                : {
                    ...s,
                    paused: true,
                    pausedReason: 'Semua stream dijeda otomatis karena tab tidak aktif (> 30 detik).',
                  }
            )
          );
        }, HIDDEN_TAB_PAUSE_MS);
      } else if (hiddenTimerRef.current !== null) {
        window.clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (hiddenTimerRef.current !== null) {
        window.clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
  }, [slots.length]);

  // Auto-upgrade layout bila slot melebihi kapasitas visual layout saat ini
  const ensureLayoutFits = useCallback((count: number) => {
    setLayout((prev) => {
      if (count > 9) return '4x4';
      if (count > 4 && (prev === '1x1' || prev === '2x2')) return '3x3';
      if (count > 1 && prev === '1x1') return '2x2';
      return prev;
    });
  }, []);

  const handleToggleChannel = useCallback(
    (device: FleetDevice, channel: number) => {
      if (!device.online || device.accOn !== true) {
        toast.warning(
          !device.online
            ? `${device.trackerName} sedang offline.`
            : `ACC ${device.trackerName} OFF — live kamera hanya tersedia saat ACC ON.`
        );
        return;
      }

      const key = `${device.imei}:${channel}`;
      const existingId = activeSlotKeys[key];
      if (existingId) {
        setSlots((prev) => prev.filter((s) => s.id !== existingId));
        setActiveAudioSlotId((prev) => (prev === existingId ? null : prev));
        setFocusedSlotId((prev) => (prev === existingId ? null : prev));
        setTelemetryMap((prev) => {
          const next = { ...prev };
          delete next[existingId];
          return next;
        });
        return;
      }

      setSlots((prev) => {
        if (prev.length >= maxSlots) {
          toast.warning(`Batas maksimal ${maxSlots} kamera serentak per akun tercapai.`);
          return prev;
        }
        const next = [
          ...prev,
          {
            id: nextSlotId(),
            imei: device.imei,
            channel,
            quality: 'sub' as StreamQuality,
            paused: false,
            pausedReason: null,
          },
        ];
        ensureLayoutFits(next.length);
        return next;
      });
    },
    [activeSlotKeys, maxSlots, ensureLayoutFits]
  );

  const handleAddAllChannels = useCallback(
    (device: FleetDevice, channelsToAdd: number[]) => {
      if (!device.online || device.accOn !== true) {
        toast.warning(`ACC ${device.trackerName} OFF — live kamera hanya tersedia saat ACC ON.`);
        return;
      }
      setSlots((prev) => {
        const remaining = maxSlots - prev.length;
        if (remaining <= 0) {
          toast.warning(`Grid penuh (maks. ${maxSlots} kamera per akun).`);
          return prev;
        }
        const existingSet = new Set(prev.map((s) => `${s.imei}:${s.channel}`));
        const additions: StreamSlot[] = [];
        for (const ch of channelsToAdd) {
          if (additions.length >= remaining) break;
          if (existingSet.has(`${device.imei}:${ch}`)) continue;
          additions.push({
            id: nextSlotId(),
            imei: device.imei,
            channel: ch,
            quality: 'sub',
            paused: false,
            pausedReason: null,
          });
        }
        if (additions.length === 0) return prev;
        const next = [...prev, ...additions];
        ensureLayoutFits(next.length);
        if (additions.length < channelsToAdd.length) {
          toast.info(`Menambahkan ${additions.length} channel (mencapai batas ${maxSlots} slot).`);
        }
        return next;
      });
    },
    [maxSlots, ensureLayoutFits]
  );

  const handleQuickFillReady = useCallback(() => {
    const targetCap = Math.min(
      maxSlots,
      LAYOUT_OPTIONS.find((o) => o.key === layout)?.capacity || 4
    );
    const readyDevices = devices.filter((d) => d.online && d.accOn === true);
    if (readyDevices.length === 0) {
      toast.warning('Belum ada unit Online dengan status ACC ON saat ini.');
      return;
    }
    setSlots((prev) => {
      const remaining = targetCap - prev.length;
      if (remaining <= 0) {
        toast.info(`Slot layout ${layout.toUpperCase()} (${targetCap} kamera) sudah terisi.`);
        return prev;
      }
      const existingSet = new Set(prev.map((s) => `${s.imei}:${s.channel}`));
      const additions: StreamSlot[] = [];
      // Pass 1: ambil CH pertama dari tiap unit ACC ON terlebih dahulu (multi-device)
      for (const dev of readyDevices) {
        if (additions.length >= remaining) break;
        const chs = parseDeviceChannels(dev.channels, dev.channelCount);
        const firstFree = chs.find((ch) => !existingSet.has(`${dev.imei}:${ch}`));
        if (firstFree !== undefined) {
          existingSet.add(`${dev.imei}:${firstFree}`);
          additions.push({
            id: nextSlotId(),
            imei: dev.imei,
            channel: firstFree,
            quality: 'sub',
            paused: false,
            pausedReason: null,
          });
        }
      }
      if (additions.length === 0) {
        toast.info('Semua channel pertama unit ACC ON sudah aktif di grid.');
        return prev;
      }
      return [...prev, ...additions];
    });
  }, [devices, layout, maxSlots]);

  const handleChangeChannel = useCallback((slotId: string, channel: number) => {
    setSlots((prev) =>
      prev.map((s) => (s.id === slotId ? { ...s, channel, paused: false, pausedReason: null } : s))
    );
  }, []);

  const handleChangeQuality = useCallback((slotId: string, quality: StreamQuality) => {
    setSlots((prev) =>
      prev.map((s) => (s.id === slotId ? { ...s, quality, paused: false, pausedReason: null } : s))
    );
  }, []);

  const handleToggleAudio = useCallback((slotId: string) => {
    setActiveAudioSlotId((prev) => (prev === slotId ? null : slotId));
  }, []);

  const handleTogglePause = useCallback(
    (slotId: string, paused: boolean, reason?: string | null) => {
      setSlots((prev) =>
        prev.map((s) => (s.id === slotId ? { ...s, paused, pausedReason: reason ?? null } : s))
      );
    },
    []
  );

  const handleToggleFocus = useCallback((slotId: string) => {
    setFocusedSlotId((prev) => (prev === slotId ? null : slotId));
  }, []);

  const handleRemoveSlot = useCallback((slotId: string) => {
    setSlots((prev) => prev.filter((s) => s.id !== slotId));
    setActiveAudioSlotId((prev) => (prev === slotId ? null : prev));
    setFocusedSlotId((prev) => (prev === slotId ? null : prev));
    setTelemetryMap((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
  }, []);

  const handleTelemetry = useCallback(
    (slotId: string, stats: { fps: number; kbps: number; status: StreamStatus }) => {
      setTelemetryMap((prev) => {
        const cur = prev[slotId];
        if (cur && cur.fps === stats.fps && cur.kbps === stats.kbps && cur.status === stats.status) {
          return prev;
        }
        return { ...prev, [slotId]: stats };
      });
    },
    []
  );

  const handlePauseAll = () => {
    setSlots((prev) =>
      prev.map((s) => ({
        ...s,
        paused: true,
        pausedReason: 'Semua stream dijeda oleh operator.',
      }))
    );
  };

  const handleResumeAll = () => {
    setSlots((prev) => prev.map((s) => ({ ...s, paused: false, pausedReason: null })));
  };

  const handleStopAll = () => {
    setSlots([]);
    setActiveAudioSlotId(null);
    setFocusedSlotId(null);
    setTelemetryMap({});
  };

  const currentLayoutMeta = LAYOUT_OPTIONS.find((o) => o.key === layout) || LAYOUT_OPTIONS[1];
  const anyPaused = slots.some((s) => s.paused);
  const denseMode = layout === '3x3' || layout === '4x4';
  const totalKbps = useMemo(
    () => Object.values(telemetryMap).reduce((sum, t) => sum + (t.kbps || 0), 0),
    [telemetryMap]
  );
  const liveCount = useMemo(
    () => Object.values(telemetryMap).filter((t) => t.status === 'live').length,
    [telemetryMap]
  );
  const readyUnitsCount = useMemo(
    () => devices.filter((d) => d.online && d.accOn === true).length,
    [devices]
  );

  return (
    <div className="space-y-4">
      {/* Top Control Bar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Desktop Sidebar Toggle */}
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-pressed={sidebarOpen}
            title={sidebarOpen ? 'Sembunyikan panel unit (perluas grid)' : 'Tampilkan panel unit'}
            className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            )}
            <span>Daftar Unit</span>
          </button>

          {/* Mobile Sidebar Toggle */}
          <button
            type="button"
            onClick={() => setMobileSidebarOpen((v) => !v)}
            className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-sky-600 text-white cursor-pointer"
          >
            <Video className="w-3.5 h-3.5" />
            <span>Pilih Kamera ({readyUnitsCount} ACC ON)</span>
          </button>

          {/* Grid Layout Switcher */}
          <div
            role="group"
            aria-label="Tata letak grid kamera"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800"
          >
            {LAYOUT_OPTIONS.map((opt) => {
              const Icon =
                opt.key === '1x1'
                  ? Square
                  : opt.key === '2x2'
                    ? Grid2x2
                    : opt.key === '3x3'
                      ? Grid3x3
                      : LayoutGrid;
              const active = layout === opt.key && !focusedSlotId;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setFocusedSlotId(null);
                    setLayout(opt.key);
                  }}
                  title={`Tata letak grid ${opt.label} (hingga ${opt.capacity} kamera)`}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Live Telemetry & Server Quota Summary */}
          <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200">
              <Radio
                className={`w-3.5 h-3.5 ${
                  liveCount > 0 ? 'text-rose-500 animate-pulse' : 'text-slate-400'
                }`}
              />
              <span>
                Slot <strong className="text-slate-900 dark:text-white">{slots.length}</strong>/{maxSlots}
              </span>
              {liveCount > 0 && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    {liveCount} LIVE
                  </span>
                </>
              )}
            </span>

            {webCodecsSupported && totalKbps > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-700 dark:text-sky-300 font-bold">
                ∑ {totalKbps >= 1000 ? `${(totalKbps / 1000).toFixed(2)} Mbps` : `${totalKbps} kbps`}
              </span>
            )}

            {serverStatus && (
              <span
                className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400"
                title="Kuota stream aktif di server saat ini (termasuk stream yang dibagikan antar pengguna)"
              >
                Server: {serverStatus.accountActiveStreams}/{serverStatus.maxStreamsPerAccount} akun
              </span>
            )}
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {activeAudioSlotId && (
            <button
              type="button"
              onClick={() => setActiveAudioSlotId(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25 hover:bg-sky-500/20 cursor-pointer"
              title="Bisukan suara kamera yang sedang aktif"
            >
              <VolumeX className="w-3.5 h-3.5" /> Mute Audio
            </button>
          )}

          {slots.length < maxSlots && readyUnitsCount > 0 && (
            <button
              type="button"
              onClick={handleQuickFillReady}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer shadow-xs"
              title={`Isi otomatis slot kosong hingga kapasitas layout ${layout.toUpperCase()} dengan unit ACC ON`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Isi Otomatis</span>
            </button>
          )}

          {slots.length > 0 && (
            <>
              {anyPaused ? (
                <button
                  type="button"
                  onClick={handleResumeAll}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Lanjut Semua
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePauseAll}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" /> Jeda Semua
                </button>
              )}

              <button
                type="button"
                onClick={handleStopAll}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 cursor-pointer"
              >
                <StopCircle className="w-3.5 h-3.5" /> Hentikan Semua
              </button>
            </>
          )}
        </div>
      </div>

      {/* Compat Mode Info Banner (HTTP non-HTTPS) */}
      {!webCodecsSupported && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <strong>Mode Kompatibilitas MJPEG Aktif (Akses Non-HTTPS):</strong> Browser memerlukan{' '}
            <code className="font-mono">HTTPS</code> untuk menjalankan dekoder WebCodecs 0% CPU hingga 16
            kamera. Pada koneksi HTTP polos, jumlah stream paralel dibatasi kuota FFmpeg server (
            <strong>{serverStatus?.maxCompatTranscoders ?? 2}</strong> kamera serentak).
          </div>
        </div>
      )}

      {/* Main Content: Sidebar + Multi-Device Grid */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Sidebar Desktop / Toggle Mobile */}
        {(sidebarOpen || mobileSidebarOpen) && (
          <div
            className={`${
              mobileSidebarOpen ? 'block' : 'hidden'
            } ${sidebarOpen ? 'lg:block' : 'lg:hidden'} w-full lg:w-[300px] xl:w-[320px] shrink-0`}
          >
            <StreamUnitSidebar
              devices={devices}
              accountGroups={accountGroups}
              activeSlotKeys={activeSlotKeys}
              slotCount={slots.length}
              maxSlots={maxSlots}
              onToggleChannel={handleToggleChannel}
              onAddAllChannels={handleAddAllChannels}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />
          </div>
        )}

        {/* Video Wall Stage */}
        <div className="flex-1 min-w-0 w-full">
          {slots.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 p-8 sm:p-14 text-center flex flex-col items-center justify-center gap-3">
              <div className="w-14 h-14 rounded-2xl bg-rose-500/12 text-rose-500 border border-rose-500/25 flex items-center justify-center">
                <Video className="w-7 h-7" />
              </div>
              <div className="max-w-md space-y-1">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Multi-Device Live Streaming Wall
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Pilih hingga <strong>{maxSlots} kamera (4×4 grid)</strong> secara bersamaan — termasuk
                  beberapa channel dari unit yang sama — melalui panel daftar unit. Hanya unit berstatus{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">Online &amp; ACC ON</strong>{' '}
                  yang dapat diputar.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-center mt-1">
                {readyUnitsCount > 0 && (
                  <button
                    type="button"
                    onClick={handleQuickFillReady}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    Mulai Otomatis ({Math.min(readyUnitsCount, currentLayoutMeta.capacity)} Unit ACC ON)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(true)}
                  className="lg:hidden inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 text-white cursor-pointer"
                >
                  Pilih Unit Manual
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`grid gap-3 ${
                focusedSlotId ? 'grid-cols-1' : currentLayoutMeta.gridClass
              }`}
            >
              {slots.map((slot) => {
                const dev = deviceByImei.get(slot.imei) || null;
                const occupiedChs = slots
                  .filter((other) => other.imei === slot.imei && other.id !== slot.id)
                  .map((other) => other.channel);
                return (
                  <ErrorBoundary
                    key={slot.id}
                    sectionName={`Kamera ${dev?.trackerName || slot.imei} CH${slot.channel}`}
                    resetKey={`${slot.id}:${slot.channel}`}
                  >
                    <StreamTileCard
                      slot={slot}
                      device={dev}
                      audioEnabled={activeAudioSlotId === slot.id}
                      denseMode={denseMode}
                      isFocused={focusedSlotId === slot.id}
                      hiddenByFocus={Boolean(focusedSlotId && focusedSlotId !== slot.id)}
                      occupiedChannelsForUnit={occupiedChs}
                      onChangeChannel={handleChangeChannel}
                      onChangeQuality={handleChangeQuality}
                      onToggleAudio={handleToggleAudio}
                      onTogglePause={handleTogglePause}
                      onToggleFocus={handleToggleFocus}
                      onRemove={handleRemoveSlot}
                      onTelemetry={handleTelemetry}
                    />
                  </ErrorBoundary>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
