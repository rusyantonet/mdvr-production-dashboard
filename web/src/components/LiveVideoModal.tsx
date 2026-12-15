import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { FleetDevice } from '../types';
import { formatNetworkType } from '../utils/format';
import { SignalBars } from './SignalBars';
import { LiveStreamViewport } from './streaming/LiveStreamViewport';
import {
  formatCodecBadge,
  parseDeviceChannels,
  useLiveStreamPlayer,
  type StreamQuality,
} from './streaming/useLiveStreamPlayer';

interface LiveVideoModalProps {
  device: FleetDevice | null;
  initialChannel?: number;
  onClose: () => void;
}

export function LiveVideoModal({ device, initialChannel = 1, onClose }: LiveVideoModalProps) {
  const deviceImei = device?.imei ?? null;
  const deviceChannelsRaw = device?.channels;
  const deviceChannelCount = device?.channelCount;
  const channels = useMemo(
    () => (deviceImei ? parseDeviceChannels(deviceChannelsRaw, deviceChannelCount) : [1]),
    [deviceImei, deviceChannelsRaw, deviceChannelCount]
  );
  const channelsRef = useRef<number[]>(channels);
  channelsRef.current = channels;

  const [channel, setChannel] = useState<number>(initialChannel);
  const [quality, setQuality] = useState<StreamQuality>('sub');
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [paused, setPaused] = useState<boolean>(false);
  const [pausedReason, setPausedReason] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Reset HANYA saat pindah unit (IMEI) atau initialChannel berubah
  useEffect(() => {
    if (!deviceImei) return;
    const chList = channelsRef.current;
    setChannel(chList.includes(initialChannel) ? initialChannel : chList[0] || 1);
    setQuality('sub');
    setAudioEnabled(true);
    setPaused(false);
    setPausedReason(null);
  }, [deviceImei, initialChannel]);

  // Tutup dengan tombol Escape
  useEffect(() => {
    if (!deviceImei) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deviceImei, onClose]);

  // Pantau status fullscreen
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const player = useLiveStreamPlayer({
    device,
    channel,
    quality,
    audioEnabled,
    paused,
    autoPauseOnHidden: true,
    onAutoPause: (reason) => {
      setPaused(true);
      setPausedReason(reason);
    },
  });

  if (!device) return null;

  const handleResume = () => {
    setPaused(false);
    setPausedReason(null);
    player.reconnect();
  };

  const handlePause = () => {
    setPaused(true);
    setPausedReason('Live stream dijeda oleh operator (kuota SIM dihentikan).');
  };

  const handleToggleFullscreen = () => {
    if (!stageRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stageRef.current.requestFullscreen().catch(() => {});
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div
        ref={stageRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Live Video ${device.trackerName} Channel ${channel}`}
        className="animate-modal-in relative z-10 w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-rose-600 text-white">
                <span
                  className={`w-1.5 h-1.5 rounded-full bg-white ${
                    player.status === 'live' ? 'animate-pulse' : ''
                  }`}
                />
                {player.status === 'live'
                  ? 'LIVE'
                  : player.status === 'paused'
                    ? 'PAUSED'
                    : player.status === 'error'
                      ? 'STOPPED'
                      : 'CONNECTING'}
              </span>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                {device.trackerName} · CH{channel}
              </h3>
              {device.primaryOwner && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                  {device.primaryOwner}
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-2.5 flex-wrap mt-0.5">
              <span>IMEI {device.imei}</span>
              <span>·</span>
              <span>{device.speedKmh} km/h</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1.5">
                {formatNetworkType(device.networkType)}
                <SignalBars signal={device.gsmSignal} showValue={false} />
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dan hentikan live stream"
            title="Tutup & hentikan live stream (Esc)"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Control Toolbar: Channel, Kualitas (SD / HD), Audio & Actions */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Channel pills */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-0.5 border border-slate-300/70 dark:border-slate-800">
              {channels.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setChannel(ch);
                    setPaused(false);
                    setPausedReason(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    channel === ch
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  CH{ch}
                </button>
              ))}
            </div>

            {/* Stream Quality (SD / HD) */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-0.5 border border-slate-300/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setQuality('sub');
                  setPaused(false);
                  setPausedReason(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  quality === 'sub'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
                title="Sub-Stream resolusi standar (hemat kuota SIM)"
              >
                SD
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuality('main');
                  setPaused(false);
                  setPausedReason(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  quality === 'main'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
                title="Main-Stream resolusi tinggi (konsumsi kuota lebih besar)"
              >
                HD
              </button>
            </div>
          </div>

          {/* Audio & Player Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            {player.mode === 'raw' && (
              <button
                type="button"
                onClick={() => {
                  if (player.audioSuspended) {
                    player.ensureAudioContext();
                    setAudioEnabled(true);
                  } else {
                    if (!audioEnabled) player.ensureAudioContext();
                    setAudioEnabled((prev) => !prev);
                  }
                }}
                title={
                  player.audioSuspended
                    ? 'Klik untuk mengaktifkan suara (diblokir autoplay browser)'
                    : audioEnabled
                      ? 'Bisukan suara (juga menghentikan audio MDVR bila semua viewer mute)'
                      : 'Aktifkan suara live kabin'
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  audioEnabled && !player.audioSuspended
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35'
                    : player.audioSuspended
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/40 animate-pulse'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {audioEnabled && !player.audioSuspended ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>
                  {player.audioSuspended ? 'Aktifkan Suara' : audioEnabled ? 'Suara ON' : 'Mute'}
                </span>
              </button>
            )}

            {player.status === 'paused' ? (
              <button
                type="button"
                onClick={handleResume}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> Lanjutkan
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePause}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" /> Jeda
              </button>
            )}

            <button
              type="button"
              onClick={() => player.takeSnapshot(device.trackerName)}
              disabled={player.status !== 'live'}
              aria-label="Simpan snapshot PNG"
              title="Simpan Snapshot PNG"
              className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Keluar dari fullscreen' : 'Masuk ke mode fullscreen'}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Keluar Fullscreen' : 'Fullscreen'}
              className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Video Viewport */}
        <LiveStreamViewport
          trackerName={device.trackerName}
          channel={channel}
          quality={quality}
          mode={player.mode}
          status={player.status}
          statusMessage={player.statusMessage}
          pausedReason={pausedReason}
          canStream={player.canStream}
          compatUrl={player.compatUrl}
          canvasRef={player.canvasRef}
          compatImgRef={player.compatImgRef}
          onCompatLoad={player.markCompatLoaded}
          onCompatError={player.markCompatError}
          onResume={handleResume}
          onSwitchCompat={player.switchToCompat}
        />

        {/* Bottom Telemetry & Efficiency Footer */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950/90 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3 flex-wrap font-mono tabular-nums">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold font-sans">
              <Radio className="w-3.5 h-3.5" />
              {player.mode === 'raw' ? 'Zero-Transcode WS' : 'Mode Kompatibilitas (10 FPS)'}
            </span>
            {player.mode === 'raw' && (
              <>
                <span>{formatCodecBadge(player.codecStr)}</span>
                {player.confirmedBitrate !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded font-sans font-bold text-[10px] ${
                      player.confirmedBitrate === 0
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    {player.confirmedBitrate === 0 ? 'HD' : 'SD'}
                  </span>
                )}
                {player.resolution && <span>{player.resolution}</span>}
                <span>{player.fps} fps</span>
                <span>{player.kbps} kbps</span>
                {audioEnabled && player.audioInfo && (
                  <span className="text-sky-600 dark:text-sky-400">{player.audioInfo}</span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold">
              <Users className="w-3.5 h-3.5" />
              {player.viewers} penonton {player.viewers > 1 ? '(1× kuota SIM · shared)' : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Auto-stop aktif
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
