import { Flame } from 'lucide-react';
import type { FatigueEscalation } from '../../types';
import { formatEventLabel, formatRelativeTime } from '../../utils/format';

interface FatigueEscalationBannerProps {
  escalations: FatigueEscalation[];
  onInspectUnit: (imei: string) => void;
}

export function FatigueEscalationBanner({
  escalations,
  onInspectUnit,
}: FatigueEscalationBannerProps) {
  if (escalations.length === 0) return null;

  return (
    <div
      role="alert"
      className="rounded-card bg-critical-soft border border-critical-line p-4 space-y-3 shadow-elevated"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-control bg-critical-solid text-white msd-dot-critical animate-pulse shrink-0">
            <Flame className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-extrabold tracking-tight text-critical uppercase">
              High Risk Fatigue — Escalation Aktif ({escalations.length} Unit)
            </h2>
            <p className="text-[11px] text-ink-secondary">
              Terdeteksi ≥ {escalations[0].threshold} kejadian Fatigue Level 1/2 (#657 / #673) dalam{' '}
              {escalations[0].windowMin} menit terakhir (tidak termasuk False Alarm)
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {escalations.map((esc) => (
          <div
            key={esc.imei}
            className="rounded-control bg-surface border border-critical-line p-3 shadow-card flex flex-col justify-between gap-2"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-ink flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{esc.trackerName}</span>
                  <span className="text-[11px] font-mono tabular-nums font-normal text-ink-secondary shrink-0">
                    · {esc.speedKmh} km/h
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shrink-0 ${
                    esc.riskLevel === 'critical'
                      ? 'bg-critical-solid text-white'
                      : 'bg-orange-600 text-white'
                  }`}
                >
                  {esc.riskLevel === 'critical' ? 'CRITICAL RISK' : 'HIGH RISK'}
                </span>
              </div>

              <div className="text-xs font-semibold text-critical tabular-nums">
                {esc.countInWindow}x kejadian dalam {esc.windowMin} menit terakhir
                <span className="text-ink-secondary font-normal">
                  {' '}· terakhir {formatRelativeTime(esc.latestAt)}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {esc.breakdown.slice(0, 3).map((b) => (
                  <span
                    key={b.eventName}
                    className="px-1.5 py-0.5 rounded bg-critical-soft border border-critical-line text-[10px] font-medium text-critical"
                  >
                    {formatEventLabel(b.eventName)} ×{b.count}
                  </span>
                ))}
              </div>

              <div className="text-[10px] font-bold text-warning bg-warning-soft border border-warning-line rounded-md px-2 py-1">
                {esc.recommendation}
              </div>
            </div>

            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                onClick={() => onInspectUnit(esc.imei)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-critical-solid hover:brightness-110 text-white transition cursor-pointer"
              >
                Periksa Alarm Unit →
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
