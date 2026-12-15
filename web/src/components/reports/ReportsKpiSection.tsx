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
        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>Total Alarm Periode</span>
            <AlertTriangle className="w-4 h-4 text-critical" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-ink">
            {summary?.kpis.totalAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-critical">
            {summary?.kpis.criticalAlarms ?? 0} Critical · {summary?.kpis.openAlarms ?? 0} Open
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>SLA Penanganan</span>
            <ShieldCheck className="w-4 h-4 text-live" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-live">
            {summary?.kpis.handledRatePct !== null && summary?.kpis.handledRatePct !== undefined
              ? `${summary.kpis.handledRatePct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            {summary?.kpis.acknowledgedAlarms ?? 0} ACK · {summary?.kpis.resolvedAlarms ?? 0} Resolved
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>Pelanggaran Terbanyak</span>
            <TrendingUp className="w-4 h-4 text-warning" aria-hidden="true" />
          </div>
          <div className="mt-2 text-base font-bold text-ink truncate">
            {summary?.kpis.topViolation
              ? formatEventLabel(summary.kpis.topViolation.eventName)
              : '-'}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            {summary?.kpis.topViolation
              ? `${summary.kpis.topViolation.count} kejadian (${summary.kpis.topViolation.percentage}%)`
              : 'Tidak ada data'}
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>Armada &amp; Max Speed</span>
            <Truck className="w-4 h-4 text-accent" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-ink">
            {summary?.kpis.maxSpeedKmh ?? 0}{' '}
            <span className="text-xs font-sans font-normal text-ink-muted">km/h</span>
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            {summary?.kpis.activeDevices ?? 0} / {summary?.kpis.totalDevices ?? 0} unit online
          </div>
        </div>
      </div>

      {/* Validation KPIs (True Alarm vs False Alarm vs AI Accuracy) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          aria-pressed={validation === 'true_alarm'}
          onClick={() => onToggleValidation('true_alarm')}
          className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer ${
            validation === 'true_alarm'
              ? 'bg-live-soft border-live-line'
              : 'bg-surface border-line hover:border-live-line'
          }`}
        >
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>True Alarm (Valid)</span>
            <CheckCircle2 className="w-4 h-4 text-live" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-live">
            {summary?.kpis.trueAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">Alarm terkonfirmasi nyata</div>
        </button>

        <button
          type="button"
          aria-pressed={validation === 'false_alarm'}
          onClick={() => onToggleValidation('false_alarm')}
          className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer ${
            validation === 'false_alarm'
              ? 'bg-critical-soft border-critical-line'
              : 'bg-surface border-line hover:border-critical-line'
          }`}
        >
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>False Alarm</span>
            <XCircle className="w-4 h-4 text-critical" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-ink">
            {summary?.kpis.falseAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">False positive</div>
        </button>

        <button
          type="button"
          aria-pressed={validation === 'unvalidated'}
          onClick={() => onToggleValidation('unvalidated')}
          className={`text-left rounded-card p-4 border shadow-card hover:shadow-elevated transition-all cursor-pointer ${
            validation === 'unvalidated'
              ? 'bg-warning-soft border-warning-line'
              : 'bg-surface border-line hover:border-warning-line'
          }`}
        >
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>Belum Divalidasi</span>
            <ClipboardCheck className="w-4 h-4 text-warning" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-warning">
            {summary?.kpis.unvalidatedAlarms ?? 0}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">Menunggu verifikasi</div>
        </button>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card">
          <div className="text-xs text-ink-secondary flex items-center justify-between">
            <span>Akurasi Deteksi AI</span>
            <Target className="w-4 h-4 text-accent" aria-hidden="true" />
          </div>
          <div className="mt-2 text-3xl font-mono font-bold tabular-nums text-accent">
            {summary?.kpis.aiAccuracyPct !== null && summary?.kpis.aiAccuracyPct !== undefined
              ? `${summary.kpis.aiAccuracyPct}%`
              : '-'}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">Rasio True / (True + False)</div>
        </div>
      </div>
    </>
  );
}
