import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Expand,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Shrink,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { FleetDevice } from '../../types';
import { LiveStreamViewport } from './LiveStreamViewport';
import {
  formatCodecBadge,
  parseDeviceChannels,
  useLiveStreamPlayer,
  type StreamQuality,
  type StreamStatus,
} from './useLiveStreamPlayer';

export interface StreamSlot {
  id: string;
  imei: string;
  channel: number;
  quality: StreamQuality;
  paused: boolean;
  pausedReason?: string | null;
}

interface StreamTileCardProps {
  slot: StreamSlot;
  device: FleetDevice | null;
  audioEnabled: boolean;
  denseMode: boolean;
  isFocused: boolean;
  hiddenByFocus: boolean;
  occupiedChannelsForUnit: number[];
  onChangeChannel: (slotId: string, channel: number) => void;
  onChangeQuality: (slotId: string, quality: StreamQuality) => void;
  onToggleAudio: (slotId: string) => void;
  onTogglePause: (slotId: string, paused: boolean, reason?: string | null) => void;
  onToggleFocus: (slotId: string) => void;
  onRemove: (slotId: string) => void;
  onTelemetry: (slotId: string, stats: { fps: number; kbps: number; status: StreamStatus }) => void;
}

export function StreamTileCard({
  slot,
  device,
  audioEnabled,
  denseMode,
  isFocused,
  hiddenByFocus,
  occupiedChannelsForUnit,
  onChangeChannel,
  onChangeQuality,
  onToggleAudio,
  onTogglePause,
  onToggleFocus,
  onRemove,
  onTelemetry,
}: StreamTileCardProps) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const channels = useMemo(
    () => (device ? parseDeviceChannels(device.channels, device.channelCount) : [slot.channel]),
    [device?.imei, device?.channels, device?.channelCount, slot.channel]
  );

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === tileRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const handleTelemetry = useCallback(
    (stats: { fps: number; kbps: number; status: StreamStatus }) => {
      onTelemetry(slot.id, stats);
    },
    [slot.id, onTelemetry]
  );

  const player = useLiveStreamPlayer({
    device,
    channel: slot.channel,
    quality: slot.quality,
    audioEnabled,
    paused: slot.paused,
    denseMode: denseMode && !isFocused,
    autoPauseOnHidden: false, // Dikelola terpusat oleh StreamingView
    onTelemetry: handleTelemetry,
  });

  const handleResume = () => {
    onTogglePause(slot.id, false, null);
    player.reconnect();
  };

  const handleToggleFs = () => {
    if (!tileRef.current) return;
    if (document.fullscreenElement === tileRef.current) {
      document.exitFullscreen().catch(() => {});
    } else {
      tileRef.current.requestFullscreen().catch(() => {});
    }
  };

  const compact = denseMode && !isFocused && !isFullscreen;
  const trackerName = device?.trackerName || slot.imei;

  return (
    <div
      ref={tileRef}
      className={`rounded-xl bg-white dark:bg-slate-900 border overflow-hidden flex flex-col shadow-xs transition ${
        audioEnabled
          ? 'border-sky-500/70 ring-1 ring-sky-500/30'
          : 'border-slate-200 dark:border-slate-800'
      } ${hiddenByFocus ? 'hidden' : ''}`}
    >
      {/* Tile Header */}
      <div
        className={`border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1.5 bg-slate-50/90 dark:bg-slate-950/80 ${
          compact ? 'px-2 py-1.5' : 'px-3 py-2'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              player.status === 'live'
                ? 'bg-rose-500 animate-pulse'
                : player.status === 'paused'
                  ? 'bg-amber-500'
                  : player.status === 'error'
                    ? 'bg-slate-400'
                    : 'bg-sky-500 animate-pulse'
            }`}
          />
          <span
            className={`font-extrabold text-slate-900 dark:text-white truncate ${
              compact ? 'text-[11px]' : 'text-xs'
            }`}
            title={`${trackerName} (${slot.imei})`}
          >
            {trackerName}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-bold shrink-0">
            CH{slot.channel}
          </span>
          {!compact && device?.primaryOwner && (
            <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-600 dark:text-sky-300 text-[10px] font-semibold truncate max-w-[110px]">
              {device.primaryOwner}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Quick SD/HD Toggle */}
          <button
            type="button"
            onClick={() => onChangeQuality(slot.id, slot.quality === 'sub' ? 'main' : 'sub')}
            title={
              slot.quality === 'sub'
                ? 'Saat ini SD — klik untuk beralih ke HD'
                : 'Saat ini HD — klik untuk kembali ke SD'
            }
            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold transition cursor-pointer ${
              slot.quality === 'main'
                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/35'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
            }`}
          >
            {slot.quality === 'main' ? 'HD' : 'SD'}
          </button>

          {/* Exclusive Audio Button */}
          {player.mode === 'raw' && (
            <button
              type="button"
              onClick={() => {
                if (audioEnabled && player.audioSuspended) {
                  player.ensureAudioContext();
                  return;
                }
                if (!audioEnabled) player.ensureAudioContext();
                onToggleAudio(slot.id);
              }}
              title={
                audioEnabled && player.audioSuspended
                  ? 'Klik untuk mengaktifkan suara (diblokir autoplay browser)'
                  : audioEnabled
                    ? 'Bisukan suara tile ini'
                    : 'Aktifkan suara tile ini (otomatis membisukan tile lain)'
              }
              className={`p-1 rounded-md border transition cursor-pointer ${
                audioEnabled && !player.audioSuspended
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/40'
                  : audioEnabled && player.audioSuspended
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/40 animate-pulse'
                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              {audioEnabled && !player.audioSuspended ? (
                <Volume2 className="w-3 h-3" />
              ) : (
                <VolumeX className="w-3 h-3" />
              )}
            </button>
          )}

          {/* Pause / Play */}
          <button
            type="button"
            onClick={() =>
              slot.paused
                ? handleResume()
                : onTogglePause(slot.id, true, 'Live stream dijeda oleh operator.')
            }
            title={slot.paused ? 'Lanjutkan stream' : 'Jeda stream'}
            className="p-1 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {slot.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          </button>

          {/* Snapshot */}
          {!compact && (
            <button
              type="button"
              disabled={player.status !== 'live'}
              onClick={() => player.takeSnapshot(trackerName)}
              title="Simpan Snapshot PNG"
              className="p-1 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Camera className="w-3 h-3" />
            </button>
          )}

          {/* Focus 1x1 */}
          <button
            type="button"
            onClick={() => onToggleFocus(slot.id)}
            title={isFocused ? 'Kembali ke tampilan grid' : 'Fokus perbesar tile ini (1×1)'}
            className={`p-1 rounded-md cursor-pointer ${
              isFocused
                ? 'bg-sky-600 text-white'
                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {isFocused ? <Shrink className="w-3 h-3" /> : <Expand className="w-3 h-3" />}
          </button>

          {/* Fullscreen */}
          {!compact && (
            <button
              type="button"
              onClick={handleToggleFs}
              title={isFullscreen ? 'Keluar Fullscreen' : 'Fullscreen'}
              className="p-1 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          )}

          {/* Remove Slot */}
          <button
            type="button"
            onClick={() => onRemove(slot.id)}
            title="Hentikan & tutup slot kamera"
            className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Video Viewport */}
      <LiveStreamViewport
        trackerName={trackerName}
        channel={slot.channel}
        quality={slot.quality}
        mode={player.mode}
        status={player.status}
        statusMessage={player.statusMessage}
        pausedReason={slot.pausedReason}
        canStream={player.canStream}
        compatUrl={player.compatUrl}
        canvasRef={player.canvasRef}
        compatImgRef={player.compatImgRef}
        compact={compact}
        onCompatLoad={player.markCompatLoaded}
        onCompatError={player.markCompatError}
        onResume={handleResume}
        onSwitchCompat={player.switchToCompat}
      />

      {/* Tile Footer: Channel switcher (non-compact / focused) + Live Telemetry */}
      <div
        className={`border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/90 flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400 ${
          compact ? 'px-2 py-1 text-[10px]' : 'px-3 py-1.5 text-[11px]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 font-mono tabular-nums">
          {channels.length > 1 && (!compact || isFocused) ? (
            <div className="inline-flex items-center gap-0.5">
              {channels.map((ch) => {
                const isCurrent = ch === slot.channel;
                const usedElsewhere = !isCurrent && occupiedChannelsForUnit.includes(ch);
                return (
                  <button
                    key={ch}
                    type="button"
                    disabled={usedElsewhere}
                    onClick={() => onChangeChannel(slot.id, ch)}
                    title={
                      usedElsewhere
                        ? `CH${ch} sudah tampil di slot lain`
                        : `Pindah ke CH${ch}`
                    }
                    className={`px-1.5 py-0.5 rounded font-sans text-[10px] font-bold transition ${
                      isCurrent
                        ? 'bg-sky-600 text-white'
                        : usedElsewhere
                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer'
                    }`}
                  >
                    {ch}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="truncate font-sans text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              {player.mode === 'raw' ? formatCodecBadge(player.codecStr) : 'Compat 10fps'}
            </span>
          )}

          {player.mode === 'raw' && (
            <>
              <span>{player.fps}fps</span>
              <span>{player.kbps}kbps</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
          {device && <span>{device.speedKmh} km/h</span>}
          {player.viewers > 1 && (
            <span
              className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 font-semibold"
              title="Stream ini dibagikan (1× kuota SIM)"
            >
              <Users className="w-3 h-3" />
              {player.viewers}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
