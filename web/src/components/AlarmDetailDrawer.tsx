import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { safeStorage } from '../utils/storage';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FastForward,
  Film,
  Gauge,
  MapPin,
  RotateCcw,
  Satellite,
  ShieldCheck,
  User,
  Video,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AlarmRecord, AlarmStatus } from '../types';
import {
  formatDateTime,
  formatEventLabel,
  formatNetworkType,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../utils/format';
import { FullScreenLoader, InlineButtonLoader } from './AppLoader';
import { SignalBars } from './SignalBars';
import { SnapshotThumbnail } from './SnapshotThumbnail';

interface AlarmDetailDrawerProps {
  alarm: AlarmRecord | null;
  queueIndex?: number;
  queueTotal?: number;
  hasPrev?: boolean;
  hasNext?: boolean;
  unvalidatedRemaining?: number;
  onPrev?: () => void;
  onNext?: () => void;
  onNextUnvalidated?: () => void;
  onOpenLiveVideo?: () => void;
  onClose: () => void;
  onUpdateStatus: (
    alarmKey: string,
    payload: { imei: string; status: AlarmStatus; acknowledgedBy: string; notes: string }
  ) => Promise<void>;
  onValidateAlarm: (
    alarmKey: string,
    payload: {
      imei: string;
      ms06Id: number | null;
      isTrueAlarm: boolean;
      remark: string;
      acknowledgedBy: string;
    }
  ) => Promise<void>;
}

export function AlarmDetailDrawer({
  alarm,
  queueIndex = -1,
  queueTotal = 0,
  hasPrev = false,
  hasNext = false,
  unvalidatedRemaining = 0,
  onPrev,
  onNext,
  onNextUnvalidated,
  onOpenLiveVideo,
  onClose,
  onUpdateStatus,
  onValidateAlarm,
}: AlarmDetailDrawerProps) {
  const [operatorName, setOperatorName] = useState(
    () => safeStorage.getItem('ms06_operator_name') || 'Dispatcher'
  );
  const [autoNext, setAutoNext] = useState(
    () => (safeStorage.getItem('ms06_review_autonext') || 'true') === 'true'
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [downloadingMedia, setDownloadingMedia] = useState(false);
  const [validatingType, setValidatingType] = useState<'true' | 'false' | null>(null);
  const [validateFeedback, setValidateFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const autoNextTimerRef = useRef<number | null>(null);

  const handleDownloadMedia = useCallback(async (url: string, fallbackName: string) => {
    if (downloadingMedia || !url) return;
    setDownloadingMedia(true);
    try {
      await api.downloadFile(url, fallbackName);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengunduh file media.');
    } finally {
      setDownloadingMedia(false);
    }
  }, [downloadingMedia]);

  useEffect(() => {
    safeStorage.setItem('ms06_review_autonext', String(autoNext));
  }, [autoNext]);

  useEffect(() => {
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
    if (alarm) {
      setNotes(alarm.notes || '');
      setVideoError(false);
      setValidateFeedback(null);
      setOperatorName((curr) => curr.trim() || safeStorage.getItem('ms06_operator_name') || 'Dispatcher');
    }
    return () => {
      if (autoNextTimerRef.current) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, [alarm?.alarmKey]);

  const handleValidate = useCallback(
    async (isTrueAlarm: boolean) => {
      if (!alarm || alarm.ms06Id === null || validatingType !== null || saving) return;
      setValidatingType(isTrueAlarm ? 'true' : 'false');
      setValidateFeedback(null);
      try {
        const cleanOp = operatorName.trim() || 'Dispatcher';
        safeStorage.setItem('ms06_operator_name', cleanOp);
        await onValidateAlarm(alarm.alarmKey, {
          imei: alarm.imei,
          ms06Id: alarm.ms06Id,
          isTrueAlarm,
          remark: notes.trim(),
          acknowledgedBy: cleanOp,
        });
        const label = isTrueAlarm ? 'True Alarm' : 'False Alarm';
        const willAdvance = autoNext && Boolean(onNextUnvalidated || (hasNext && onNext));
        toast.success(`${alarm.trackerName}: tersimpan sebagai ${label}.`);
        setValidateFeedback({
          ok: true,
          msg: willAdvance
            ? `Tersimpan (${label}). Lanjut ke alarm berikutnya...`
            : `Tersimpan sebagai ${label}.`,
        });
        if (willAdvance) {
          autoNextTimerRef.current = window.setTimeout(() => {
            if (onNextUnvalidated) onNextUnvalidated();
            else if (hasNext && onNext) onNext();
          }, 420);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mengirim validasi ke server.';
        toast.error(msg);
        setValidateFeedback({ ok: false, msg });
      } finally {
        setValidatingType(null);
      }
    },
    [alarm, validatingType, saving, operatorName, notes, onValidateAlarm, autoNext, onNextUnvalidated, hasNext, onNext]
  );

  // Keyboard shortcuts: Esc tutup, Alt+←/→ pindah alarm, T = True Alarm, F = False Alarm (saat tidak mengetik)
  useEffect(() => {
    if (!alarm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxUrl) setLightboxUrl(null);
        else onClose();
        return;
      }
      if (validatingType !== null || saving) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.altKey && e.key === 'ArrowLeft' && hasPrev && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.altKey && e.key === 'ArrowRight' && hasNext && onNext) {
        e.preventDefault();
        onNext();
      } else if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && !lightboxUrl) {
        if (e.key.toLowerCase() === 't' && alarm.ms06Id !== null) {
          e.preventDefault();
          handleValidate(true);
        } else if (e.key.toLowerCase() === 'f' && alarm.ms06Id !== null) {
          e.preventDefault();
          handleValidate(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alarm, lightboxUrl, validatingType, saving, hasPrev, hasNext, onPrev, onNext, onClose, handleValidate]);

  if (!alarm) return null;

  const handleAction = async (nextStatus: AlarmStatus) => {
    setSaving(true);
    try {
      const cleanOp = operatorName.trim() || 'Dispatcher';
      safeStorage.setItem('ms06_operator_name', cleanOp);
      await onUpdateStatus(alarm.alarmKey, {
        imei: alarm.imei,
        status: nextStatus,
        acknowledgedBy: cleanOp,
        notes,
      });
      toast.success(`Status alarm diperbarui ke ${statusLabel(nextStatus)}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui status alarm.');
    } finally {
      setSaving(false);
    }
  };

  const hasGps = alarm.latitude !== null && alarm.longitude !== null;
  const mapsUrl = hasGps ? `https://www.google.com/maps?q=${alarm.latitude},${alarm.longitude}` : null;
  const ownerList =
    alarm.ownerAccounts && alarm.ownerAccounts.length > 0
      ? alarm.ownerAccounts
      : alarm.primaryOwner
        ? [alarm.primaryOwner]
        : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Detail Alarm ${alarm.trackerName}`}
      className="fixed inset-0 z-50 flex justify-end bg-scrim backdrop-blur-xs"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="animate-drawer-in relative z-10 w-full max-w-xl bg-surface border-l border-line h-full flex flex-col shadow-modal">
        {/* Header */}
        <div className="px-5 py-4 border-b border-line flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span
                className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${severityBadgeClass(alarm.severity)}`}
              >
                {alarm.severity}
              </span>
              <span
                className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded-md border ${statusBadgeClass(alarm.status)}`}
              >
                {statusLabel(alarm.status)}
              </span>
              {alarm.validation && (
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${validationBadgeClass(alarm.validation)}`}
                >
                  {validationLabel(alarm.validation)}
                </span>
              )}
              <span className="text-[11px] font-mono text-ink-muted">
                #{alarm.eventCode} · {alarm.category}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-ink flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-critical shrink-0" aria-hidden="true" />
              <span className="truncate">{formatEventLabel(alarm.eventName)}</span>
            </h3>
            <p className="text-[11px] text-ink-muted font-mono mt-0.5 truncate">
              {alarm.trackerName} · IMEI {alarm.imei} {alarm.ms06Id !== null ? `· ID #${alarm.ms06Id}` : ''}
            </p>
            <div className="mt-1.5 flex items-center gap-x-2.5 gap-y-1 flex-wrap">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-surface-subtle text-ink border border-line max-w-full"
                title={
                  alarm.driverName
                    ? `${alarm.driverName}${alarm.driverCode ? ` (${alarm.driverCode})` : ''}`
                    : 'Driver tidak tersedia'
                }
              >
                <User className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                <span className="text-ink-muted font-medium shrink-0">Driver:</span>
                <span className="truncate">{alarm.driverName || '-'}</span>
                {alarm.driverCode ? (
                  <span className="font-mono text-[10px] text-ink-muted shrink-0">({alarm.driverCode})</span>
                ) : null}
              </span>
              {ownerList.length > 0 && (
                <>
                  <span className="hidden sm:inline-block h-3.5 w-px bg-line shrink-0" aria-hidden="true" />
                  <div className="inline-flex items-center gap-1 flex-wrap min-w-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary shrink-0">
                      <Building2 className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                      Pemilik:
                    </span>
                    {ownerList.map((acc) => (
                      <span
                        key={acc}
                        className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-accent-soft text-accent border border-accent-line"
                      >
                        {acc}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenLiveVideo && (
              <button
                type="button"
                onClick={onOpenLiveVideo}
                title="Buka Live Kamera unit ini"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border border-critical-line transition-colors cursor-pointer"
              >
                <Video className="w-3.5 h-3.5" aria-hidden="true" />
                Live
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel detail alarm"
              title="Tutup (Esc)"
              className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Review Mode Bar: Prev / Next + Auto-Next Toggle */}
        {queueTotal > 1 && (
          <div className="px-5 py-2 bg-surface-subtle border-b border-line flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPrev || validatingType !== null || saving}
                onClick={onPrev}
                title="Alarm sebelumnya (Alt + ←)"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-semibold bg-surface border border-line text-ink hover:border-accent-line disabled:opacity-40 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Prev
              </button>
              <span className="px-2 py-1 rounded-md text-[11px] font-mono tabular-nums font-semibold text-ink-secondary bg-surface-elevated border border-line">
                {queueIndex >= 0 ? queueIndex + 1 : '-'} / {queueTotal}
              </span>
              <button
                type="button"
                disabled={!hasNext || validatingType !== null || saving}
                onClick={onNext}
                title="Alarm berikutnya (Alt + →)"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-semibold bg-surface border border-line text-ink hover:border-accent-line disabled:opacity-40 transition-colors cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              {alarm.validation && unvalidatedRemaining > 0 && onNextUnvalidated && (
                <button
                  type="button"
                  onClick={onNextUnvalidated}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-warning-soft hover:opacity-90 text-warning border border-warning-line transition-opacity cursor-pointer"
                >
                  <FastForward className="w-3 h-3" aria-hidden="true" />
                  Belum Validasi ({unvalidatedRemaining})
                </button>
              )}
              <label
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink-secondary cursor-pointer select-none"
                title="Otomatis lanjut ke alarm belum divalidasi berikutnya setelah klik True/False"
              >
                <input
                  type="checkbox"
                  checked={autoNext}
                  onChange={(e) => setAutoNext(e.target.checked)}
                  className="rounded accent-sky-600"
                />
                Auto-Next
              </label>
            </div>
          </div>
        )}

        {/* Scrollable Evidence & Telemetry Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Media Evidence First — langsung terlihat saat drawer terbuka */}
          {alarm.media && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Bukti Media {alarm.media.channel ? `(CH ${alarm.media.channel})` : ''}
                </h4>
                {alarm.ms06SyncedAt && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-live font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Sync · {formatDateTime(alarm.ms06SyncedAt)}
                  </span>
                )}
              </div>

              {alarm.media.snapshotUrl && (
                <div className="rounded-control overflow-hidden border border-line bg-black">
                  <SnapshotThumbnail
                    variant="detail"
                    src={alarm.media.snapshotUrl}
                    alt={alarm.media.snapshotFile || 'Snapshot'}
                    occurredAt={alarm.occurredAt}
                    readyAt={alarm.media.readyAt}
                    fileName={alarm.media.snapshotFile}
                    onClick={(url) => setLightboxUrl(url)}
                  />
                  <div className="px-3 py-1.5 bg-surface-subtle text-[11px] font-mono text-ink-muted truncate border-t border-line">
                    {alarm.media.snapshotFile}
                  </div>
                </div>
              )}

              {alarm.media.videoUrl && (
                <div className="rounded-control overflow-hidden border border-line bg-surface-subtle">
                  {!videoError ? (
                    <video
                      controls
                      preload="none"
                      src={alarm.media.videoUrl}
                      onError={() => setVideoError(true)}
                      className="w-full max-h-60 bg-black"
                    />
                  ) : (
                    <div className="p-4 text-center space-y-2">
                      <div className="text-xs text-ink-secondary">
                        File video <code>.avmsg</code> (format proprietary) tidak dapat diputar langsung di browser.
                      </div>
                      {alarm.media.videoDownloadUrl && (
                        <button
                          type="button"
                          disabled={downloadingMedia}
                          onClick={() =>
                            handleDownloadMedia(
                              alarm.media!.videoDownloadUrl!,
                              alarm.media!.videoFile || 'alarm-video.mp4'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-60 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" /> Unduh Video ({alarm.media.videoFile})
                        </button>
                      )}
                    </div>
                  )}
                  <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] border-t border-line">
                    <span className="font-mono text-ink-muted truncate flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-violet-500 shrink-0" aria-hidden="true" />
                      {alarm.media.videoFile}
                    </span>
                    {alarm.media.videoDownloadUrl && (
                      <button
                        type="button"
                        disabled={downloadingMedia}
                        onClick={() =>
                          handleDownloadMedia(
                            alarm.media!.videoDownloadUrl!,
                            alarm.media!.videoFile || 'alarm-video.mp4'
                          )
                        }
                        className="text-accent hover:underline shrink-0 inline-flex items-center gap-1 font-medium disabled:opacity-60 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" /> Unduh
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Compact Telemetry Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-control bg-surface-subtle border border-line">
              <div className="text-[11px] text-ink-muted flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-warning" aria-hidden="true" /> Waktu Kejadian
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-ink mt-1">
                {formatDateTime(alarm.occurredAt)}
              </div>
            </div>
            <div className="p-3 rounded-control bg-surface-subtle border border-line">
              <div className="text-[11px] text-ink-muted flex items-center gap-1">
                <Satellite className="w-3.5 h-3.5 text-accent" aria-hidden="true" /> Diterima
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-ink mt-1">
                {formatDateTime(alarm.receivedAt)}
              </div>
            </div>
            <div className="p-3 rounded-control bg-surface-subtle border border-line">
              <div className="text-[11px] text-ink-muted flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-accent" aria-hidden="true" /> Kecepatan
              </div>
              <div className="text-base font-mono font-extrabold tabular-nums text-ink mt-0.5">
                {alarm.speedKmh} <span className="text-xs font-sans font-normal text-ink-muted">km/h</span>
              </div>
            </div>
            <div className="p-3 rounded-control bg-surface-subtle border border-line">
              <div className="text-[11px] text-ink-muted flex items-center gap-1">
                <Wifi className="w-3.5 h-3.5 text-live" aria-hidden="true" /> Jaringan / Signal
              </div>
              <div className="text-xs font-semibold text-ink mt-1 flex items-center gap-2">
                <span className="truncate">{formatNetworkType(alarm.networkType)}</span>
                <SignalBars signal={alarm.gsmSignal} />
              </div>
            </div>
          </div>

          {hasGps && (
            <div className="p-3 rounded-control bg-surface-subtle border border-line flex items-center justify-between gap-2">
              <div className="text-xs">
                <div className="text-ink-muted flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-critical" aria-hidden="true" /> Lokasi GPS
                </div>
                <div className="font-mono tabular-nums font-semibold text-ink mt-0.5">
                  {alarm.latitude}, {alarm.longitude}
                </div>
              </div>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-soft text-accent hover:bg-accent-solid hover:text-white border border-accent-line transition-colors"
                >
                  Google Maps <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          )}

          {/* Operator Local Workflow */}
          <div className="rounded-control bg-surface-subtle border border-line p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                Tindak Lanjut Lokal
              </h4>
              {alarm.acknowledgedAt && (
                <span className="text-[11px] text-live">
                  Oleh <b>{alarm.acknowledgedBy}</b> · {formatDateTime(alarm.acknowledgedAt)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder="Nama Operator"
                aria-label="Nama Operator"
                className="flex-1 min-w-[130px] px-2.5 py-1.5 text-xs rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
              />
              {alarm.status === 'open' && (
                <button
                  disabled={saving}
                  onClick={() => handleAction('acknowledged')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <InlineButtonLoader color="#ffffff" size="xs" /> : <Check className="w-3.5 h-3.5" />} ACK
                </button>
              )}
              {alarm.status !== 'resolved' && (
                <button
                  disabled={saving}
                  onClick={() => handleAction('resolved')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <InlineButtonLoader color="#ffffff" size="xs" /> : <CheckCircle2 className="w-3.5 h-3.5" />} Resolve
                </button>
              )}
              {alarm.status !== 'open' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleAction('open')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-elevated border border-line text-ink hover:border-line-strong transition-colors cursor-pointer"
                >
                  {saving ? <InlineButtonLoader color="#94a3b8" size="xs" /> : <RotateCcw className="w-3 h-3" aria-hidden="true" />} Reopen
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Validation Footer — Selalu Terlihat Saat Review Foto/Video! */}
        <div className="px-5 py-3.5 border-t border-line bg-surface-glass backdrop-blur-md space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-accent flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Validasi Alarm
            </span>
            <span className="hidden sm:inline text-[10px] text-ink-muted font-mono">
              Shortcut: <kbd className="px-1 py-0.5 rounded bg-surface-subtle border border-line text-ink">T</kbd> True ·{' '}
              <kbd className="px-1 py-0.5 rounded bg-surface-subtle border border-line text-ink">F</kbd> False
            </span>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan / Handler Remark ..."
            aria-label="Catatan atau Handler Remark"
            className="w-full px-3 py-1.5 text-xs rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
          />

          {validateFeedback && (
            <div
              className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                validateFeedback.ok
                  ? 'bg-live-soft border-live-line text-live'
                  : 'bg-critical-soft border-critical-line text-critical'
              }`}
            >
              {validateFeedback.msg}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={validatingType !== null || saving || alarm.ms06Id === null}
              onClick={() => handleValidate(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-control text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-card disabled:opacity-50 transition-colors cursor-pointer"
            >
              {validatingType === 'true' ? (
                <InlineButtonLoader color="#ffffff" size="sm" />
              ) : (
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              )}
              <span>True Alarm</span>
              <kbd className="hidden sm:inline ml-1 px-1.5 py-0.2 rounded bg-white/20 text-[10px] font-mono">
                T
              </kbd>
            </button>
            <button
              type="button"
              disabled={validatingType !== null || saving || alarm.ms06Id === null}
              onClick={() => handleValidate(false)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-control text-xs font-bold bg-critical-solid hover:opacity-90 text-white shadow-card disabled:opacity-50 transition-opacity cursor-pointer"
            >
              {validatingType === 'false' ? (
                <InlineButtonLoader color="#ffffff" size="sm" />
              ) : (
                <XCircle className="w-4 h-4" aria-hidden="true" />
              )}
              <span>False Alarm</span>
              <kbd className="hidden sm:inline ml-1 px-1.5 py-0.2 rounded bg-white/20 text-[10px] font-mono">
                F
              </kbd>
            </button>
          </div>
        </div>
      </aside>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-60 bg-black/92 backdrop-blur-xs flex flex-col items-center justify-center p-4 gap-3"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="w-full max-w-5xl flex items-center justify-between text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-xs font-mono text-slate-300 truncate">
              {alarm.trackerName} · {alarm.media?.snapshotFile || 'Snapshot'}
            </span>
            <div className="flex items-center gap-2">
              {alarm.media?.snapshotUrl && (
                <button
                  type="button"
                  disabled={downloadingMedia}
                  onClick={() =>
                    handleDownloadMedia(
                      `${alarm.media!.snapshotUrl!}&download=1`,
                      alarm.media!.snapshotFile || 'snapshot.jpg'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh
                </button>
              )}
              <button
                onClick={() => setLightboxUrl(null)}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title="Tutup (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <img
            src={lightboxUrl}
            alt="Zoom snapshot"
            className="max-w-full max-h-[85vh] object-contain rounded-xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      <FullScreenLoader
        open={validatingType !== null || saving}
        label={
          validatingType === 'true'
            ? 'Mengirim Validasi True Alarm...'
            : validatingType === 'false'
            ? 'Mengirim Validasi False Alarm...'
            : 'Memperbarui status alarm...'
        }
        sublabel={
          validatingType !== null
            ? 'Menyinkronkan hasil validasi'
            : 'Menyimpan perubahan status penanganan alarm'
        }
      />
    </div>
  );
}
