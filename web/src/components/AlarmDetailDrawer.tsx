import { useCallback, useEffect, useRef, useState } from 'react';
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
    () => localStorage.getItem('ms06_operator_name') || 'Dispatcher'
  );
  const [autoNext, setAutoNext] = useState(
    () => (localStorage.getItem('ms06_review_autonext') || 'true') === 'true'
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [validatingType, setValidatingType] = useState<'true' | 'false' | null>(null);
  const [validateFeedback, setValidateFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const autoNextTimerRef = useRef<number | null>(null);

  useEffect(() => {
    localStorage.setItem('ms06_review_autonext', String(autoNext));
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
      setOperatorName((curr) => curr.trim() || localStorage.getItem('ms06_operator_name') || 'Dispatcher');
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
        localStorage.setItem('ms06_operator_name', cleanOp);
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
      localStorage.setItem('ms06_operator_name', cleanOp);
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
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/65 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="animate-drawer-in relative z-10 w-full max-w-xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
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
              <span className="text-[11px] font-mono text-slate-500">
                #{alarm.eventCode} · {alarm.category}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
              <span className="truncate">{formatEventLabel(alarm.eventName)}</span>
            </h3>
            <p className="text-[11px] text-slate-500 font-mono mt-0.5">
              {alarm.trackerName} · IMEI {alarm.imei} {alarm.ms06Id !== null ? `· ID #${alarm.ms06Id}` : ''}
            </p>
            {ownerList.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Building2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  Pemilik:
                </span>
                {ownerList.map((acc) => (
                  <span
                    key={acc}
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25"
                  >
                    {acc}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenLiveVideo && (
              <button
                type="button"
                onClick={onOpenLiveVideo}
                title="Buka Live Kamera unit ini"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/30 transition cursor-pointer"
              >
                <Video className="w-3.5 h-3.5" />
                Live
              </button>
            )}
            <button
              onClick={onClose}
              title="Tutup (Esc)"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Review Mode Bar: Prev / Next + Auto-Next Toggle */}
        {queueTotal > 1 && (
          <div className="px-5 py-2 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPrev || validatingType !== null || saving}
                onClick={onPrev}
                title="Alarm sebelumnya (Alt + ←)"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-sky-500/50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 py-1 rounded-md text-[11px] font-mono tabular-nums font-semibold text-slate-600 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-800">
                {queueIndex >= 0 ? queueIndex + 1 : '-'} / {queueTotal}
              </span>
              <button
                type="button"
                disabled={!hasNext || validatingType !== null || saving}
                onClick={onNext}
                title="Alarm berikutnya (Alt + →)"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-sky-500/50 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              {alarm.validation && unvalidatedRemaining > 0 && onNextUnvalidated && (
                <button
                  type="button"
                  onClick={onNextUnvalidated}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 cursor-pointer"
                >
                  <FastForward className="w-3 h-3" />
                  Belum Validasi ({unvalidatedRemaining})
                </button>
              )}
              <label
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none"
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
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Bukti Media {alarm.media.channel ? `(CH ${alarm.media.channel})` : ''}
                </h4>
                {alarm.ms06SyncedAt && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Sync · {formatDateTime(alarm.ms06SyncedAt)}
                  </span>
                )}
              </div>

              {alarm.media.snapshotUrl && (
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-black">
                  <SnapshotThumbnail
                    variant="detail"
                    src={alarm.media.snapshotUrl}
                    alt={alarm.media.snapshotFile || 'Snapshot'}
                    occurredAt={alarm.occurredAt}
                    readyAt={alarm.media.readyAt}
                    fileName={alarm.media.snapshotFile}
                    onClick={(url) => setLightboxUrl(url)}
                  />
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono text-slate-500 truncate border-t border-slate-200 dark:border-slate-800">
                    {alarm.media.snapshotFile}
                  </div>
                </div>
              )}

              {alarm.media.videoUrl && (
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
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
                      <div className="text-xs text-slate-500">
                        File video <code>.avmsg</code> (format proprietary) tidak dapat diputar langsung di browser.
                      </div>
                      {alarm.media.videoDownloadUrl && (
                        <a
                          href={alarm.media.videoDownloadUrl}
                          download
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white"
                        >
                          <Download className="w-3.5 h-3.5" /> Unduh Video ({alarm.media.videoFile})
                        </a>
                      )}
                    </div>
                  )}
                  <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] border-t border-slate-200 dark:border-slate-800">
                    <span className="font-mono text-slate-500 truncate flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      {alarm.media.videoFile}
                    </span>
                    {alarm.media.videoDownloadUrl && (
                      <a
                        href={alarm.media.videoDownloadUrl}
                        download
                        className="text-sky-500 hover:underline shrink-0 inline-flex items-center gap-1 font-medium"
                      >
                        <Download className="w-3.5 h-3.5" /> Unduh
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Compact Telemetry Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-500" /> Waktu Kejadian
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatDateTime(alarm.occurredAt)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <Satellite className="w-3.5 h-3.5 text-sky-500" /> Diterima
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {formatDateTime(alarm.receivedAt)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-sky-500" /> Kecepatan
              </div>
              <div className="text-base font-extrabold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {alarm.speedKmh} <span className="text-xs font-normal text-slate-400">km/h</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 flex items-center gap-1">
                <Wifi className="w-3.5 h-3.5 text-emerald-500" /> Jaringan / Signal
              </div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white mt-1 flex items-center gap-2">
                <span className="truncate">{formatNetworkType(alarm.networkType)}</span>
                <SignalBars signal={alarm.gsmSignal} />
              </div>
            </div>
          </div>

          {hasGps && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="text-xs">
                <div className="text-slate-500 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-rose-500" /> Lokasi GPS
                </div>
                <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {alarm.latitude}, {alarm.longitude}
                </div>
              </div>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 border border-sky-500/30"
                >
                  Google Maps <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {/* Operator Local Workflow */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Tindak Lanjut Lokal
              </h4>
              {alarm.acknowledgedAt && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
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
                className="flex-1 min-w-[130px] px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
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
                  disabled={saving}
                  onClick={() => handleAction('open')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {saving ? <InlineButtonLoader color="#94a3b8" size="xs" /> : <RotateCcw className="w-3 h-3" />} Reopen
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Validation Footer — Selalu Terlihat Saat Review Foto/Video! */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-md space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Validasi Alarm
            </span>
            <span className="hidden sm:inline text-[10px] text-slate-400 font-mono">
              Shortcut: <kbd className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800">T</kbd> True ·{' '}
              <kbd className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800">F</kbd> False
            </span>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan / Handler Remark ..."
            className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />

          {validateFeedback && (
            <div
              className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                validateFeedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
              }`}
            >
              {validateFeedback.msg}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              disabled={validatingType !== null || saving || alarm.ms06Id === null}
              onClick={() => handleValidate(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 disabled:opacity-50 transition cursor-pointer"
            >
              {validatingType === 'true' ? (
                <InlineButtonLoader color="#ffffff" size="sm" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>True Alarm</span>
              <kbd className="hidden sm:inline ml-1 px-1.5 py-0.2 rounded bg-white/20 text-[10px] font-mono">
                T
              </kbd>
            </button>
            <button
              disabled={validatingType !== null || saving || alarm.ms06Id === null}
              onClick={() => handleValidate(false)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-sm shadow-rose-600/20 disabled:opacity-50 transition cursor-pointer"
            >
              {validatingType === 'false' ? (
                <InlineButtonLoader color="#ffffff" size="sm" />
              ) : (
                <XCircle className="w-4 h-4" />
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
                <a
                  href={`${alarm.media.snapshotUrl}&download=1`}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh
                </a>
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
