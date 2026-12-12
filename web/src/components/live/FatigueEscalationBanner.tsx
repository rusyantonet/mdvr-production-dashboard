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
    <div className="rounded-2xl bg-gradient-to-r from-red-600/15 via-rose-500/10 to-orange-500/10 dark:from-red-950/60 dark:via-rose-950/50 dark:to-orange-950/40 border border-red-500/50 p-4 space-y-3 shadow-lg shadow-red-500/10">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-red-600 text-white shadow-md shadow-red-600/30 animate-pulse">
            <Flame className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-sm font-extrabold tracking-tight text-red-700 dark:text-red-300 uppercase">
              High Risk Fatigue — Escalation Aktif ({escalations.length} Unit)
            </h2>
            <p className="text-[11px] text-red-700/80 dark:text-red-300/80">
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
            className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-red-400/40 dark:border-red-500/40 p-3 flex flex-col justify-between gap-2"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>{esc.trackerName}</span>
                  <span className="text-[11px] font-mono font-normal text-slate-500">
                    · {esc.speedKmh} km/h
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                    esc.riskLevel === 'critical'
                      ? 'bg-red-600 text-white'
                      : 'bg-orange-500 text-white'
                  }`}
                >
                  {esc.riskLevel === 'critical' ? 'CRITICAL RISK' : 'HIGH RISK'}
                </span>
              </div>

              <div className="text-xs font-semibold text-red-600 dark:text-red-400">
                {esc.countInWindow}x kejadian dalam {esc.windowMin} menit terakhir
                <span className="text-slate-400 font-normal">
                  {' '}· terakhir {formatRelativeTime(esc.latestAt)}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {esc.breakdown.slice(0, 3).map((b) => (
                  <span
                    key={b.eventName}
                    className="px-1.5 py-0.5 rounded bg-rose-500/10 border border-rose-500/25 text-[10px] font-medium text-rose-700 dark:text-rose-300"
                  >
                    {formatEventLabel(b.eventName)} ×{b.count}
                  </span>
                ))}
              </div>

              <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-1">
                {esc.recommendation}
              </div>
            </div>

            <div className="flex items-center justify-end pt-1">
              <button
                onClick={() => onInspectUnit(esc.imei)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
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
