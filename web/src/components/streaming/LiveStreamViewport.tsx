import type { RefObject } from 'react';
import { AlertTriangle, Play, RefreshCw, Video } from 'lucide-react';
import { AppLoader } from '../AppLoader';
import type { PlayerMode, StreamQuality, StreamStatus } from './useLiveStreamPlayer';

interface LiveStreamViewportProps {
  trackerName: string;
  channel: number;
  quality: StreamQuality;
  streamResetKey?: string;
  mode: PlayerMode;
  status: StreamStatus;
  statusMessage: string;
  pausedReason?: string | null;
  canStream: boolean;
  compatUrl: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  compatImgRef: RefObject<HTMLImageElement | null>;
  compact?: boolean;
  onCompatLoad: () => void;
  onCompatError: () => void;
  onResume: () => void;
  onSwitchCompat: () => void;
}

export function LiveStreamViewport({
  trackerName,
  channel,
  quality,
  streamResetKey,
  mode,
  status,
  statusMessage,
  pausedReason,
  canStream,
  compatUrl,
  canvasRef,
  compatImgRef,
  compact = false,
  onCompatLoad,
  onCompatError,
  onResume,
  onSwitchCompat,
}: LiveStreamViewportProps) {
  const canvasKey = streamResetKey || `${trackerName}-${channel}-${quality}`;
  return (
    <div className="relative bg-black aspect-video w-full overflow-hidden">
      {mode === 'raw' && status !== 'paused' && (
        <canvas
          key={canvasKey}
          ref={canvasRef}
          className="absolute inset-0 w-full h-full object-contain block bg-black"
        />
      )}

      {mode === 'compat' && status !== 'paused' && compatUrl && (
        <img
          ref={compatImgRef}
          src={compatUrl}
          alt={`Live CH${channel} ${trackerName}`}
          onLoad={onCompatLoad}
          onError={onCompatError}
          className="absolute inset-0 w-full h-full object-contain block bg-black"
        />
      )}

      {/* Overlay Connecting */}
      {status === 'connecting' && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 text-white text-center ${
            compact ? 'gap-1.5 p-2.5' : 'gap-3 p-6'
          }`}
        >
          <AppLoader variant="orbit" size={compact ? 'xs' : 'md'} color="#38bdf8" />
          <div className={`${compact ? 'text-[11px]' : 'text-sm'} font-bold line-clamp-2`}>
            {statusMessage}
          </div>
          {!compact && (
            <div className="text-[11px] text-slate-400">
              Unit {trackerName} · CH{channel} ({quality === 'sub' ? 'SD' : 'HD'})
            </div>
          )}
        </div>
      )}

      {/* Overlay Paused */}
      {status === 'paused' && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-white text-center ${
            compact ? 'gap-2 p-3' : 'gap-3 p-6'
          }`}
        >
          {!compact && (
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30">
              <Video className="w-6 h-6" />
            </div>
          )}
          <div className={`${compact ? 'text-[11px]' : 'text-sm'} font-bold max-w-md line-clamp-2`}>
            {pausedReason || 'Live stream dijeda.'}
          </div>
          {canStream && (
            <button
              type="button"
              onClick={onResume}
              className={`inline-flex items-center gap-1.5 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg cursor-pointer ${
                compact ? 'px-2.5 py-1 text-[11px]' : 'px-4 py-2 text-xs'
              }`}
            >
              <Play className={compact ? 'w-3 h-3' : 'w-4 h-4'} /> Lanjutkan
            </button>
          )}
        </div>
      )}

      {/* Overlay Error / ACC OFF / Offline */}
      {status === 'error' && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-white text-center ${
            compact ? 'gap-2 p-2.5' : 'gap-3 p-6'
          }`}
        >
          <div
            className={`${
              compact ? 'w-8 h-8 rounded-xl' : 'w-12 h-12 rounded-2xl'
            } bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-500/30`}
          >
            <AlertTriangle className={compact ? 'w-4 h-4' : 'w-6 h-6'} />
          </div>
          <div className={`${compact ? 'text-[11px]' : 'text-sm'} font-bold max-w-md line-clamp-3`}>
            {statusMessage}
          </div>
          {canStream && (
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              <button
                type="button"
                onClick={onResume}
                className={`inline-flex items-center gap-1 rounded-xl font-bold bg-sky-600 hover:bg-sky-500 text-white cursor-pointer ${
                  compact ? 'px-2.5 py-1 text-[10px]' : 'px-4 py-2 text-xs'
                }`}
              >
                <RefreshCw className="w-3 h-3" /> Coba Lagi
              </button>
              {mode === 'raw' && !compact && (
                <button
                  type="button"
                  onClick={onSwitchCompat}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Coba Mode Kompatibilitas
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
