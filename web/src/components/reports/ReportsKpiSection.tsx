import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ShieldCheck,
  Target,
  TrendingUp,
  Truck,
  XCircle,
} from 'lucide-react';
import type { AlarmValidationFilter, ReportSummary } from '../../types';
import { formatEventLabel } from '../../utils/format';

interface ReportsKpiSectionProps {
  summary: ReportSummary | null;
  validation: AlarmValidationFilter;
  onToggleValidation: (target: 'true_alarm' | 'false_alarm' | 'unvalidated') => void;
}

export function ReportsKpiSection({
  summary,
  validation,
  onToggleValidation,
}: ReportsKpiSectionProps) {
  return (
    <>
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Total Alarm Periode</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {summary?.kpis.totalAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-rose-500">
            {summary?.kpis.criticalAlarms ?? 0} Critical · {summary?.kpis.openAlarms ?? 0} Open
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>SLA Penanganan</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary?.kpis.handledRatePct !== null && summary?.kpis.handledRatePct !== undefined
              ? `${summary.kpis.handledRatePct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.acknowledgedAlarms ?? 0} ACK · {summary?.kpis.resolvedAlarms ?? 0} Resolved
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Pelanggaran Terbanyak</span>
            <TrendingUp className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-base font-bold text-slate-900 dark:text-white truncate">
            {summary?.kpis.topViolation
              ? formatEventLabel(summary.kpis.topViolation.eventName)
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.topViolation
              ? `${summary.kpis.topViolation.count} kejadian (${summary.kpis.topViolation.percentage}%)`
              : 'Tidak ada data'}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Armada &amp; Max Speed</span>
            <Truck className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {summary?.kpis.maxSpeedKmh ?? 0}{' '}
            <span className="text-xs font-normal text-slate-400">km/h</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary?.kpis.activeDevices ?? 0} / {summary?.kpis.totalDevices ?? 0} unit online
          </div>
        </div>
      </div>

      {/* Validation KPIs (True Alarm vs False Alarm vs AI Accuracy) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          onClick={() => onToggleValidation('true_alarm')}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'true_alarm'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-400 dark:border-emerald-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>True Alarm (Valid)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary?.kpis.trueAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">Alarm terkonfirmasi nyata</div>
        </button>

        <button
          onClick={() => onToggleValidation('false_alarm')}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'false_alarm'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-400 dark:border-rose-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-rose-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>False Alarm</span>
            <XCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-700 dark:text-slate-200">
            {summary?.kpis.falseAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">False positive</div>
        </button>

        <button
          onClick={() => onToggleValidation('unvalidated')}
          className={`text-left rounded-2xl p-4 border transition cursor-pointer ${
            validation === 'unvalidated'
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-500/40'
          }`}
        >
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Belum Divalidasi</span>
            <ClipboardCheck className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-amber-600 dark:text-amber-400">
            {summary?.kpis.unvalidatedAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">Menunggu verifikasi</div>
        </button>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Akurasi Deteksi AI</span>
            <Target className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-sky-600 dark:text-sky-400">
            {summary?.kpis.aiAccuracyPct !== null && summary?.kpis.aiAccuracyPct !== undefined
              ? `${summary.kpis.aiAccuracyPct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-slate-500">Rasio True / (True + False)</div>
        </div>
      </div>
    </>
  );
}
