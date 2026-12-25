import { useState } from 'react';
import { ChevronDown, ChevronUp, Flame } from 'lucide-react';
import type { FatigueEscalation } from '../../types';
import { formatEventLabel, formatRelativeTime } from '../../utils/format';

const DEFAULT_VISIBLE_CARDS = 3;

interface FatigueEscalationBannerProps {
  escalations: FatigueEscalation[];
  onInspectUnit: (imei: string) => void;
}

export function FatigueEscalationBanner({
  escalations,
  onInspectUnit,
}: FatigueEscalationBannerProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [expandedAll, setExpandedAll] = useState(false);

  if (escalations.length === 0) return null;

  const hasOverflow = escalations.length > DEFAULT_VISIBLE_CARDS;
  const showAll = expandedAll && hasOverflow;
  const visibleEscalations = showAll ? escalations : escalations.slice(0, DEFAULT_VISIBLE_CARDS);
  const hiddenCount = Math.max(0, escalations.length - visibleEscalations.length);
  const isDense = showAll;

  if (collapsed) {
    const previewUnits = escalations.slice(0, 3);
    const moreCount = Math.max(0, escalations.length - previewUnits.length);
    return (
      <div
        role="alert"
        className="rounded-card bg-critical-soft border border-critical-line px-4 py-2.5 shadow-elevated flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-control bg-critical-solid text-white msd-dot-critical animate-pulse shrink-0">
            <Flame className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <span className="text-xs sm:text-sm font-extrabold tracking-tight text-critical uppercase">
            High Risk Fatigue — {escalations.length} Unit Aktif
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {previewUnits.map((esc) => (
              <button
                key={esc.imei}
                type="button"
                onClick={() => onInspectUnit(esc.imei)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-critical-line text-[11px] font-bold text-ink hover:border-critical transition-colors cursor-pointer"
                title={`Periksa alarm fatigue unit ${esc.trackerName}`}
              >
                <span className="max-w-[120px] truncate">{esc.trackerName}</span>
                <span className="text-critical font-mono tabular-nums">{esc.countInWindow}×</span>
              </button>
            ))}
            {moreCount > 0 && (
              <span className="text-[11px] font-semibold text-ink-secondary">
                +{moreCount} lainnya
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-surface border border-critical-line text-critical hover:bg-critical-solid hover:text-white transition-colors cursor-pointer shrink-0"
        >
          <span>Perluas</span>
          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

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

        <div className="flex items-center gap-2 shrink-0">
          {hasOverflow && (
            <button
              type="button"
              onClick={() => setExpandedAll((v) => !v)}
              aria-expanded={showAll}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-surface border border-critical-line text-ink hover:border-critical transition-colors cursor-pointer"
            >
              {showAll
                ? `Tampilkan Top ${DEFAULT_VISIBLE_CARDS}`
                : `Lihat Semua (${escalations.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-expanded={true}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-surface border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
            title="Perkecil banner menjadi 1 baris ringkas"
          >
            <span>Perkecil</span>
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 ${
          showAll ? 'max-h-80 overflow-y-auto pr-1' : ''
        }`}
      >
        {visibleEscalations.map((esc) => (
          <div
            key={esc.imei}
            className={`rounded-control bg-surface border border-critical-line shadow-card flex flex-col justify-between ${
              isDense ? 'p-2.5 gap-1.5' : 'p-3 gap-2'
            }`}
          >
            <div className={isDense ? 'space-y-1' : 'space-y-1.5'}>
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

              {!isDense && (
                <div className="text-[10px] font-bold text-warning bg-warning-soft border border-warning-line rounded-md px-2 py-1">
                  {esc.recommendation}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end pt-0.5">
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

      {hiddenCount > 0 && (
        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            onClick={() => setExpandedAll(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-surface border border-critical-line text-critical hover:bg-critical-solid hover:text-white transition-colors cursor-pointer"
          >
            <span>
              +{hiddenCount} unit eskalasi lainnya — Lihat Semua ({escalations.length} Unit)
            </span>
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
