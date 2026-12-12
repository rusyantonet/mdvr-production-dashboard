import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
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
  Loader2,
  MapPin,
  RotateCcw,
  Satellite,
  ShieldCheck,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type { AlarmRecord, AlarmStatus } from '../types';
import {
  formatDateTime,
  formatEventLabel,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../utils/format';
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
      if (alarm.acknowledgedBy) setOperatorName(alarm.acknowledgedBy);
    }
    return () => {
      if (autoNextTimerRef.current) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, [alarm?.alarmKey]);

  // Shortcut keyboard: Esc tutup drawer, Alt+Left / Alt+Right pindah alarm
  useEffect(() => {
    if (!alarm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxUrl) setLightboxUrl(null);
        else onClose();
        return;
      }
      if (validatingType !== null || saving) return;
      if (e.altKey && e.key === 'ArrowLeft' && hasPrev && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.altKey && e.key === 'ArrowRight' && hasNext && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alarm, lightboxUrl, validatingType, saving, hasPrev, hasNext, onPrev, onNext, onClose]);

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
    } finally {
      setSaving(false);
    }
  };

  const handleValidate = async (isTrueAlarm: boolean) => {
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
      const willAdvance = autoNext && Boolean(onNextUnvalidated || (hasNext && onNext));
      setValidateFeedback({
        ok: true,
        msg: willAdvance
          ? `Tersimpan (${isTrueAlarm ? 'True Alarm' : 'False Alarm'}) & sinkron MS06. Lanjut ke alarm berikutnya...`
          : `Berhasil disimpan sebagai ${isTrueAlarm ? 'True Alarm' : 'False Alarm'} & tersinkron ke server MS06.`,
      });
      if (willAdvance) {
        autoNextTimerRef.current = window.setTimeout(() => {
          if (onNextUnvalidated) onNextUnvalidated();
          else if (hasNext && onNext) onNext();
        }, 450);
      }
    } catch (err) {
      setValidateFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Gagal mengirim validasi ke server MS06.',
      });
    } finally {
      setValidatingType(null);
    }
  };

  const hasGps = alarm.latitude !== null && alarm.longitude !== null;
  const mapsUrl = hasGps ? `https://www.google.com/maps?q=${alarm.latitude},${alarm.longitude}` : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold uppercase rounded-md border ${severityBadgeClass(alarm.severity)}`}
              >
                {alarm.severity}
              </span>
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold uppercase rounded-md border ${statusBadgeClass(alarm.status)}`}
              >
                {statusLabel(alarm.status)}
              </span>
              <span className="text-xs font-mono text-slate-500">
                Event #{alarm.eventCode} · {alarm.category}
              </span>
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
              {formatEventLabel(alarm.eventName)}
            </h3>
            <p className="text-xs text-slate-500 font-mono mt-0.5">{alarm.eventName}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Review Mode Bar: Prev / Next + Auto-Next Toggle */}
        {queueTotal > 1 && (
          <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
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
              <span className="px-2 py-1 rounded-md text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-800">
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Unit & Time */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Unit Production ({alarm.trackerType})</span>
              <span className="font-mono">IMEI {alarm.imei}</span>
            </div>
            <div className="text-base font-bold text-slate-900 dark:text-white">
              {alarm.trackerName}
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> Waktu Kejadian
                </div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatDateTime(alarm.occurredAt)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 flex items-center gap-1">
                  <Satellite className="w-3.5 h-3.5" /> Diterima MS06
                </div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatDateTime(alarm.receivedAt)}
                </div>
              </div>
            </div>
          </div>

          {/* Media Evidence from Production MS06 */}
          {alarm.media && (
            <div className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Bukti Media Production MS06 {alarm.media.channel ? `(CH ${alarm.media.channel})` : ''}
              </h4>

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
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono text-slate-500 truncate border-t border-slate-200 dark:border-slate-800">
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
                      className="w-full max-h-64 bg-black"
                    />
                  ) : (
                    <div className="p-4 text-center space-y-2">
                      <div className="text-xs text-slate-500">
                        File video <code>.avmsg</code> (format proprietary MS06) tidak dapat diputar langsung di browser.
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
                  <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] border-t border-slate-200 dark:border-slate-800">
                    <span className="font-mono text-slate-500 truncate flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      {alarm.media.videoFile}
                    </span>
                    {alarm.media.videoDownloadUrl && (
                      <a
                        href={alarm.media.videoDownloadUrl}
                        download
                        className="text-sky-500 hover:underline shrink-0 inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Unduh
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Telemetry */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500 flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-sky-500" /> Kecepatan
              </div>
              <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {alarm.speedKmh} <span className="text-xs font-normal text-slate-400">km/h</span>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500 flex items-center gap-1">
                <Wifi className="w-3.5 h-3.5 text-emerald-500" /> Jaringan / GSM
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                {alarm.networkType} · Sig {alarm.gsmSignal ?? '-'}
              </div>
            </div>
          </div>

          {hasGps && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="text-xs">
                <div className="text-slate-500 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-rose-500" /> Lokasi GPS
                </div>
                <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {alarm.latitude}, {alarm.longitude}
                </div>
              </div>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 border border-sky-500/30"
                >
                  Google Maps <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {/* Validasi Alarm langsung ke Server Production MS06 (True / False Alarm) */}
          <div className="rounded-xl bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-500/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Validasi Alarm (Sync MS06 Production)
              </h4>
              {alarm.ms06Id !== null && (
                <span className="text-[11px] font-mono text-slate-500">ID #{alarm.ms06Id}</span>
              )}
            </div>

            {alarm.validation && (
              <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs">
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${validationBadgeClass(alarm.validation)}`}
                >
                  {validationLabel(alarm.validation)}
                </span>
                {alarm.ms06SyncedAt && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Tersinkron MS06 · {formatDateTime(alarm.ms06SyncedAt)}
                  </span>
                )}
              </div>
            )}

            {!alarm.validation && alarm.ms06Completed && (
              <div className="text-xs text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded-lg px-3 py-2">
                Alarm ini sudah ditandai selesai di server MS06. Anda tetap dapat memperbarui validasi True/False di bawah.
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Handler Remark / Catatan Validasi (terkirim ke MS06)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Driver terkonfirmasi mengantuk / False alarm karena cahaya..."
                className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 resize-none"
              />
            </div>

            {validateFeedback && (
              <div
                className={`text-xs rounded-lg px-3 py-2 border ${
                  validateFeedback.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                }`}
              >
                {validateFeedback.msg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              <button
                disabled={validatingType !== null || saving || alarm.ms06Id === null}
                onClick={() => handleValidate(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {validatingType === 'true' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                True Alarm
              </button>
              <button
                disabled={validatingType !== null || saving || alarm.ms06Id === null}
                onClick={() => handleValidate(false)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {validatingType === 'false' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4" />
                )}
                False Alarm
              </button>
            </div>
          </div>

          {/* Operator Workflow */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Tindak Lanjut Operator (Lokal)
            </h4>
            {alarm.acknowledgedAt && (
              <div className="text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                Ditangani oleh <b>{alarm.acknowledgedBy}</b> pada {formatDateTime(alarm.acknowledgedAt)}
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-500 mb-1">Nama Operator</label>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
            </div>
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              {alarm.status === 'open' && (
                <button
                  disabled={saving}
                  onClick={() => handleAction('acknowledged')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-4 h-4" /> Acknowledge
                </button>
              )}
              {alarm.status !== 'resolved' && (
                <button
                  disabled={saving}
                  onClick={() => handleAction('resolved')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" /> Mark Resolved
                </button>
              )}
              {alarm.status !== 'open' && (
                <button
                  disabled={saving}
                  onClick={() => handleAction('open')}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-slate-200 dark:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reopen
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-60 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="Zoom snapshot"
            className="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
