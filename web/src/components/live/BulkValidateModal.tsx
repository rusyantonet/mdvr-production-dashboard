import { CheckCircle2, ShieldCheck, X, XCircle } from 'lucide-react';
import { InlineButtonLoader } from '../AppLoader';

interface BulkValidateModalProps {
  open: boolean;
  busy: boolean;
  scope: 'filtered' | 'all';
  isTrueAlarm: boolean;
  remark: string;
  result: { ok: boolean; msg: string } | null;
  filteredUnvalidatedCount: number;
  scopedUnvalidatedCount: number;
  selectedDeviceName: string | null;
  onScopeChange: (scope: 'filtered' | 'all') => void;
  onIsTrueChange: (isTrue: boolean) => void;
  onRemarkChange: (remark: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function BulkValidateModal({
  open,
  busy,
  scope,
  isTrueAlarm,
  remark,
  result,
  filteredUnvalidatedCount,
  scopedUnvalidatedCount,
  selectedDeviceName,
  onScopeChange,
  onIsTrueChange,
  onRemarkChange,
  onClose,
  onConfirm,
}: BulkValidateModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Validasi Massal Alarm"
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-xs p-4"
    >
      <div
        className="fixed inset-0"
        onClick={() => !busy && onClose()}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-modal bg-surface border border-line shadow-modal overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-accent" aria-hidden="true" />
            <h3 className="text-sm font-bold text-ink">
              Validasi Massal Alarm
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup dialog validasi massal"
            className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Pilihan cakupan alarm */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-ink-secondary">
              Cakupan Alarm Belum Divalidasi
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy || filteredUnvalidatedCount === 0}
                onClick={() => onScopeChange('filtered')}
                className={`p-2.5 rounded-control border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                  scope === 'filtered'
                    ? 'border-accent-line bg-accent-soft text-accent'
                    : 'border-line bg-surface-subtle text-ink-secondary hover:border-line-strong'
                }`}
              >
                <div className="text-xs font-bold">Sesuai Filter Feed</div>
                <div className="text-[11px] font-mono tabular-nums opacity-85">
                  {filteredUnvalidatedCount} alarm tampil
                </div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onScopeChange('all')}
                className={`p-2.5 rounded-control border text-left transition-colors cursor-pointer disabled:opacity-40 ${
                  scope === 'all'
                    ? 'border-accent-line bg-accent-soft text-accent'
                    : 'border-line bg-surface-subtle text-ink-secondary hover:border-line-strong'
                }`}
              >
                <div className="text-xs font-bold">
                  {selectedDeviceName ? `Semua Unit ${selectedDeviceName}` : 'Semua (24 Jam)'}
                </div>
                <div className="text-[11px] font-mono tabular-nums opacity-85">
                  {scopedUnvalidatedCount} alarm
                </div>
              </button>
            </div>
          </div>

          {/* Pilihan True / False Alarm */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-ink-secondary">
              Status Validasi yang Dikirim
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onIsTrueChange(true)}
                className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-control text-xs font-bold border transition-colors cursor-pointer ${
                  isTrueAlarm
                    ? 'bg-emerald-600 text-white border-emerald-500 shadow-card'
                    : 'bg-surface-subtle text-ink-secondary border-line hover:border-line-strong'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                True Alarm
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onIsTrueChange(false)}
                className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-control text-xs font-bold border transition-colors cursor-pointer ${
                  !isTrueAlarm
                    ? 'bg-critical-solid text-white border-critical-line shadow-card'
                    : 'bg-surface-subtle text-ink-secondary border-line hover:border-line-strong'
                }`}
              >
                <XCircle className="w-4 h-4" aria-hidden="true" />
                False Alarm
              </button>
            </div>
          </div>

          {/* Remark */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-ink-secondary">
              Handler Remark / Catatan
            </label>
            <textarea
              rows={2}
              disabled={busy}
              value={remark}
              onChange={(e) => onRemarkChange(e.target.value)}
              placeholder="Contoh: Validasi massal akhir shift / False alarm uji coba..."
              className="w-full px-3 py-2 text-sm rounded-control bg-surface-subtle border border-line text-ink placeholder:text-ink-muted focus:border-accent-line resize-none"
            />
          </div>

          {result && (
            <div
              className={`text-xs rounded-control px-3.5 py-2.5 border ${
                result.ok
                  ? 'bg-live-soft border-live-line text-live'
                  : 'bg-critical-soft border-critical-line text-critical'
              }`}
            >
              {result.msg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 py-2 rounded-control text-xs font-semibold bg-surface-subtle border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer disabled:opacity-50"
            >
              {result?.ok ? 'Tutup' : 'Batal'}
            </button>
            <button
              type="button"
              disabled={
                busy ||
                (scope === 'filtered'
                  ? filteredUnvalidatedCount === 0
                  : scopedUnvalidatedCount === 0)
              }
              onClick={onConfirm}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-control text-xs font-bold text-white shadow-card transition-colors cursor-pointer disabled:opacity-50 ${
                isTrueAlarm
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-critical-solid hover:opacity-90'
              }`}
            >
              {busy ? (
                <>
                  <InlineButtonLoader color="#ffffff" size="sm" />
                  Menyinkronkan ...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Validasi{' '}
                  {scope === 'filtered' ? filteredUnvalidatedCount : scopedUnvalidatedCount} Alarm
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
