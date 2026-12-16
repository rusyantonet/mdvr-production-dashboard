import { useEffect, useMemo, useState } from 'react';
import { Camera, Download, ImageOff, Maximize2, RefreshCw } from 'lucide-react';
import { AppLoader } from './AppLoader';

interface SnapshotThumbnailProps {
  src: string;
  alt: string;
  occurredAt?: string | null;
  readyAt?: number | null;
  fileName?: string | null;
  variant?: 'thumb' | 'detail';
  className?: string;
  onClick?: (resolvedUrl: string) => void;
}

const MAX_AUTO_RETRIES = 15;
const RECENT_WINDOW_MS = 5 * 60 * 1000;

function appendCacheParam(url: string, key: string, val: string | number): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${key}=${val}`;
}

export function SnapshotThumbnail({
  src,
  alt,
  occurredAt,
  readyAt,
  fileName,
  variant = 'thumb',
  className = '',
  onClick,
}: SnapshotThumbnailProps) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'retrying' | 'unavailable'>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const [nonce, setNonce] = useState<number>(() => readyAt || 0);

  // Reset saat URL sumber berubah
  useEffect(() => {
    setStatus('loading');
    setRetryCount(0);
    setNonce(readyAt || 0);
  }, [src]);

  // Jika backend memberi sinyal foto sudah siap (readyAt baru muncul/berubah) dan gambar belum ter-load, langsung muat ulang
  useEffect(() => {
    if (!readyAt) return;
    setStatus((curr) => {
      if (curr === 'loaded') return curr;
      setRetryCount(0);
      setNonce(readyAt);
      return 'loading';
    });
  }, [readyAt]);

  // Jadwalkan auto-retry untuk alarm baru (< 5 menit) ketika foto masih proses upload ke MS06
  useEffect(() => {
    if (status !== 'retrying') return;
    const delayMs = retryCount < 3 ? 3500 : retryCount < 7 ? 5000 : 8000;
    const timer = window.setTimeout(() => {
      setNonce(Date.now());
      setStatus('loading');
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [status, retryCount]);

  const resolvedUrl = useMemo(() => {
    if (!nonce) return src;
    return appendCacheParam(src, 'r', nonce);
  }, [src, nonce]);

  const handleLoad = () => {
    setStatus('loaded');
  };

  const handleError = () => {
    const occurredMs = occurredAt ? new Date(occurredAt).getTime() : NaN;
    const isRecent = Number.isNaN(occurredMs) ? true : Date.now() - occurredMs < RECENT_WINDOW_MS;

    if (isRecent && retryCount < MAX_AUTO_RETRIES) {
      setRetryCount((c) => c + 1);
      setStatus('retrying');
    } else {
      setStatus('unavailable');
    }
  };

  const handleManualRetry = (e: React.MouseEvent) => {
    e.stopPropagation();
    setRetryCount(0);
    setNonce(Date.now());
    setStatus('loading');
  };

  if (variant === 'detail') {
    return (
      <div className="relative bg-black min-h-[140px] flex items-center justify-center">
        {status === 'loading' || status === 'loaded' ? (
          <img
            src={resolvedUrl}
            alt={alt}
            onLoad={handleLoad}
            onError={handleError}
            onClick={() => status === 'loaded' && onClick?.(resolvedUrl)}
            className={`w-full max-h-64 object-contain transition-opacity duration-200 ${
              status === 'loaded' ? 'opacity-100 cursor-zoom-in' : 'opacity-0 absolute inset-0 pointer-events-none'
            }`}
          />
        ) : null}

        {status === 'loaded' && (
          <div className="absolute top-2 right-2 flex gap-1.5">
            {onClick && (
              <button
                onClick={() => onClick(resolvedUrl)}
                className="p-1.5 rounded-lg bg-slate-950/75 text-white hover:bg-sky-600 cursor-pointer"
                title="Perbesar"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
            <a
              href={appendCacheParam(src, 'download', 1)}
              download
              className="p-1.5 rounded-lg bg-slate-950/75 text-white hover:bg-emerald-600"
              title="Unduh foto"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {(status === 'loading' || status === 'retrying') && (
          <div className="p-6 text-center text-xs text-slate-300 space-y-2.5 flex flex-col items-center">
            <AppLoader variant="orbit" size="sm" color={['#38bdf8', '#0ea5e9', '#10b981', '#38bdf8']} />
            <div>
              {status === 'retrying'
                ? `Menunggu upload foto dari perangkat... (percobaan ${retryCount}/${MAX_AUTO_RETRIES})`
                : 'Memuat foto dari server...'}
            </div>
            <button
              onClick={handleManualRetry}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Coba Sekarang
            </button>
          </div>
        )}

        {status === 'unavailable' && (
          <div className="p-5 text-center text-xs text-slate-400 bg-slate-900 w-full space-y-2">
            <Camera className="w-5 h-5 mx-auto text-slate-500" />
            <div>Foto belum tersedia di server {fileName ? `(${fileName})` : ''}</div>
            <button
              onClick={handleManualRetry}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Muat Ulang Foto
            </button>
          </div>
        )}
      </div>
    );
  }

  // Variant: 'thumb' (untuk Toast Notifikasi & Production Alarm Feed)
  return (
    <div
      onClick={(e) => {
        if (onClick) {
          e.stopPropagation();
          onClick(resolvedUrl);
        }
      }}
      title={
        status === 'retrying'
          ? 'Menunggu upload foto (otomatis refresh)...'
          : status === 'unavailable'
          ? 'Foto belum tersedia'
          : alt
      }
      className={`relative overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-900 flex items-center justify-center ${className}`}
    >
      {status === 'loading' || status === 'loaded' ? (
        <img
          src={resolvedUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={handleLoad}
          onError={handleError}
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            status === 'loaded' ? 'opacity-100' : 'opacity-0 absolute inset-0 pointer-events-none'
          }`}
        />
      ) : null}

      {(status === 'loading' || status === 'retrying') && (
        <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
          <AppLoader variant="dots" size="xs" color="#38bdf8" />
          <span className="text-[8px] font-medium tracking-tight text-slate-400">
            {status === 'retrying' ? 'Upload...' : 'Load...'}
          </span>
        </div>
      )}

      {status === 'unavailable' && (
        <div className="flex flex-col items-center justify-center text-slate-500">
          <ImageOff className="w-3.5 h-3.5" />
        </div>
      )}
    </div>
  );
}
