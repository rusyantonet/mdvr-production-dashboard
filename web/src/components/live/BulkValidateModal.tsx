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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
      <div
        className="fixed inset-0"
        onClick={() => !busy && onClose()}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Validasi Massal Alarm
            </h3>
          </div>
          <button
            disabled={busy}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Pilihan cakupan alarm */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Cakupan Alarm Belum Divalidasi
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy || filteredUnvalidatedCount === 0}
                onClick={() => onScopeChange('filtered')}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer disabled:opacity-40 ${
                  scope === 'filtered'
                    ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="text-xs font-bold">Sesuai Filter Feed</div>
                <div className="text-[11px] opacity-80">
                  {filteredUnvalidatedCount} alarm tampil
                </div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onScopeChange('all')}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer disabled:opacity-40 ${
                  scope === 'all'
                    ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="text-xs font-bold">
                  {selectedDeviceName ? `Semua Unit ${selectedDeviceName}` : 'Semua (24 Jam)'}
                </div>
                <div className="text-[11px] opacity-80">{scopedUnvalidatedCount} alarm</div>
              </button>
            </div>
          </div>

          {/* Pilihan True / False Alarm */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Status Validasi yang Dikirim
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onIsTrueChange(true)}
                className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  isTrueAlarm
                    ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                True Alarm
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onIsTrueChange(false)}
                className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  !isTrueAlarm
                    ? 'bg-rose-600 text-white border-rose-500 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
              >
                <XCircle className="w-4 h-4" />
                False Alarm
              </button>
            </div>
          </div>

          {/* Remark */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Handler Remark / Catatan
            </label>
            <textarea
              rows={2}
              disabled={busy}
              value={remark}
              onChange={(e) => onRemarkChange(e.target.value)}
              placeholder="Contoh: Validasi massal akhir shift / False alarm uji coba..."
              className="w-full px-3 py-2 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 resize-none"
            />
          </div>

          {result && (
            <div
              className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                result.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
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
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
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
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white shadow-sm cursor-pointer disabled:opacity-50 ${
                isTrueAlarm
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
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
