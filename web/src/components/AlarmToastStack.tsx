import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, User, X } from 'lucide-react';
import type { AlarmRecord, AlarmStatus } from '../types';
import {
  formatEventLabel,
  formatTimeOnly,
  severityAccentClass,
  severityBadgeClass,
} from '../utils/format';
import { SnapshotThumbnail } from './SnapshotThumbnail';

export const TOAST_TTL_MS = 60_000;

export interface AlarmToastItem {
  key: string;
  alarm: AlarmRecord;
  addedAt: number;
}

interface AlarmToastStackProps {
  toasts: AlarmToastItem[];
  /** Saat AlarmDetailDrawer terbuka di sisi kanan, geser stack popup desktop ke kiri bawah agar tidak menutupi drawer */
  drawerOpen?: boolean;
  /** Jumlah alarm tambahan yang tergeser dari antrean 3 slot saat terjadi burst */
  overflowCount?: number;
  onDismiss: (key: string) => void;
  onDismissAll?: () => void;
  onViewFeed?: () => void;
  onInspect: (alarm: AlarmRecord) => void;
  onQuickAck: (alarm: AlarmRecord, status: AlarmStatus) => void;
}

// PERF-FE-02 & ARCH-02: Komponen toast mandiri dengan timer 1 detik terisolasi
// sehingga countdown popup alarm tidak pernah memicu re-render root App / ReportsView / Recharts.
export function AlarmToastStack({
  toasts,
  drawerOpen = false,
  overflowCount = 0,
  onDismiss,
  onDismissAll,
  onViewFeed,
  onInspect,
  onQuickAck,
}: AlarmToastStackProps) {
  const [remainingMap, setRemainingMap] = useState<Record<string, number>>({});
  const remainingMapRef = useRef<Record<string, number>>({});
  const toastsRef = useRef<AlarmToastItem[]>(toasts);
  toastsRef.current = toasts;
  const [pausedKey, setPausedKey] = useState<string | null>(null);
  const pausedKeyRef = useRef<string | null>(null);
  pausedKeyRef.current = pausedKey;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  // Sinkronkan entri baru / hapus entri yang sudah ditutup secara deterministik di ref & state
  useEffect(() => {
    const prev = remainingMapRef.current;
    const next: Record<string, number> = {};
    for (const t of toasts) {
      next[t.key] = prev[t.key] !== undefined ? prev[t.key] : TOAST_TTL_MS;
    }
    remainingMapRef.current = next;
    setRemainingMap(next);
  }, [toasts]);

  // Timer 1 detik HANYA aktif bila ada toast tampil.
  // Hitung countdown & daftar expired secara sinkron di luar React state updater
  // agar React 19 automatic batching tidak pernah melewatkan onDismiss().
  const hasToasts = toasts.length > 0;
  useEffect(() => {
    if (!hasToasts) return;
    const timer = window.setInterval(() => {
      const prev = remainingMapRef.current;
      const next: Record<string, number> = {};
      const expired: string[] = [];
      const paused = pausedKeyRef.current;

      for (const t of toastsRef.current) {
        const cur = prev[t.key] !== undefined ? prev[t.key] : TOAST_TTL_MS;
        if (t.key === paused) {
          next[t.key] = cur;
        } else {
          const rem = cur - 1000;
          if (rem <= 0) {
            expired.push(t.key);
          } else {
            next[t.key] = rem;
          }
        }
      }

      remainingMapRef.current = next;
      setRemainingMap(next);
      for (const k of expired) {
        onDismissRef.current(k);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasToasts]);

  if (toasts.length === 0) return null;

  const desktopPositionClass = drawerOpen
    ? 'md:top-auto md:bottom-5 md:left-5 md:right-auto md:w-80 lg:w-96'
    : 'md:top-auto md:left-auto md:bottom-5 md:right-5 md:w-96';

  return (
    <div
      className={`no-print fixed top-18 inset-x-3 ${desktopPositionClass} z-[60] flex flex-col gap-2.5 max-h-[75vh] overflow-y-auto`}
    >
      {(toasts.length >= 2 || overflowCount > 0) && (
        <div className={`flex items-center gap-2 flex-wrap ${drawerOpen ? 'justify-start' : 'justify-end'}`}>
          {overflowCount > 0 && (
            <button
              type="button"
              onClick={onViewFeed}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-accent-soft border border-accent-line text-accent hover:brightness-110 shadow-card transition-colors cursor-pointer"
              title="Lihat seluruh alarm terbaru di Live Operations Feed"
            >
              +{overflowCount} alarm lainnya di feed
            </button>
          )}
          {toasts.length >= 2 && onDismissAll && (
            <button
              type="button"
              onClick={onDismissAll}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface-elevated/95 backdrop-blur-md border border-line text-ink-secondary hover:text-ink hover:border-line-strong shadow-card transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" aria-hidden="true" />
              Tutup Semua ({toasts.length})
            </button>
          )}
        </div>
      )}
      {toasts.map(({ key, alarm }) => {
        const remainingMs = remainingMap[key] ?? TOAST_TTL_MS;
        const remainSec = Math.ceil(Math.max(0, remainingMs) / 1000);
        const pct = Math.max(0, Math.min(100, (remainingMs / TOAST_TTL_MS) * 100));
        const isPaused = pausedKey === key;
        const accent = severityAccentClass(alarm.severity);
        return (
          <div
            key={key}
            onMouseEnter={() => setPausedKey(key)}
            onMouseLeave={() => setPausedKey((curr) => (curr === key ? null : curr))}
            className={`animate-alarm-in rounded-card bg-surface-elevated/95 backdrop-blur-md border ${accent.border} shadow-modal overflow-hidden`}
          >
            <div className="p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className={`w-4 h-4 ${accent.icon} shrink-0`} />
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded border ${severityBadgeClass(alarm.severity)}`}
                  >
                    {alarm.severity}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-ink-muted">
                    {formatTimeOnly(alarm.occurredAt)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-semibold ${
                      isPaused
                        ? 'bg-accent-soft text-accent'
                        : 'bg-surface-subtle border border-line text-ink-secondary'
                    }`}
                    title={isPaused ? 'Timer dijeda saat cursor di atas notifikasi' : 'Auto-close countdown'}
                  >
                    {isPaused ? 'PAUSE' : `${remainSec}s`}
                  </span>
                  <button
                    type="button"
                    aria-label="Tutup notifikasi alarm"
                    onClick={() => onDismiss(key)}
                    className="p-0.5 rounded text-ink-muted hover:text-ink transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="mt-2 flex items-start gap-2.5">
                {alarm.media?.snapshotUrl && (
                  <SnapshotThumbnail
                    src={alarm.media.snapshotUrl}
                    alt="Snapshot"
                    occurredAt={alarm.occurredAt}
                    readyAt={alarm.media.readyAt}
                    className="w-16 h-12 cursor-pointer"
                    onClick={() => {
                      onInspect(alarm);
                      onDismiss(key);
                    }}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-sm text-ink">
                    {formatEventLabel(alarm.eventName)}
                  </div>
                  <div className="text-xs text-ink-secondary mt-0.5">
                    {alarm.trackerName} · {alarm.speedKmh} km/h
                  </div>
                  {alarm.driverName && (
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-ink">
                      <User className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                      <span className="truncate">{alarm.driverName}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onInspect(alarm);
                    onDismiss(key);
                  }}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer"
                >
                  Detail
                </button>
                <button
                  type="button"
                  onClick={() => onQuickAck(alarm, 'acknowledged')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-warning-soft hover:opacity-90 text-warning border border-warning-line transition-opacity cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" /> ACK
                </button>
              </div>
            </div>
            <div className="h-1 w-full bg-surface-subtle">
              <div
                className={`h-full ${accent.bar} transition-all duration-1000 ease-linear`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
