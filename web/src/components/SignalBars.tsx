interface SignalBarsProps {
  signal: number | null | undefined;
  showValue?: boolean;
}

/**
 * Visual 4-bar cellular/network signal indicator (CSQ 0..31 standard).
 */
export function SignalBars({ signal, showValue = true }: SignalBarsProps) {
  const val = typeof signal === 'number' && Number.isFinite(signal) ? signal : null;
  const level =
    val === null || val <= 0 ? 0 : val < 8 ? 1 : val < 15 ? 2 : val < 22 ? 3 : 4;
  const activeColor =
    level >= 3
      ? 'bg-emerald-500'
      : level === 2
      ? 'bg-amber-400'
      : level === 1
      ? 'bg-rose-500'
      : 'bg-slate-400';

  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={val !== null ? `Signal: ${val} (CSQ)` : 'Signal tidak tersedia'}
    >
      <span className="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            style={{ height: `${bar * 25}%` }}
            className={`w-[3px] rounded-xs transition-colors ${
              bar <= level ? activeColor : 'bg-slate-300 dark:bg-slate-700'
            }`}
          />
        ))}
      </span>
      {showValue && (
        <span className="font-mono tabular-nums text-[11px]">{val !== null ? val : '-'}</span>
      )}
    </span>
  );
}
