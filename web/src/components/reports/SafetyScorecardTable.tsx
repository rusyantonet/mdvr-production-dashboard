import type { ReportSummary } from '../../types';
import { formatEventLabel } from '../../utils/format';

interface SafetyScorecardTableProps {
  devices: ReportSummary['byDevice'];
  selectedImei: string;
  onSelectImei: (nextImei: string) => void;
}

export function SafetyScorecardTable({
  devices,
  selectedImei,
  onSelectImei,
}: SafetyScorecardTableProps) {
  return (
    <div
      id="sec-scorecard"
      className="scroll-mt-20 rounded-card bg-surface border border-line overflow-hidden print:overflow-visible shadow-card"
    >
      <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-ink">
            Safety Scorecard Armada ({devices.length} Unit)
          </h3>
          <p className="no-print text-[11px] text-ink-secondary">
            Klik baris unit untuk memfilter seluruh laporan ke unit tersebut
          </p>
        </div>
        {selectedImei && (
          <button
            type="button"
            onClick={() => onSelectImei('')}
            className="no-print text-xs font-semibold text-accent hover:underline cursor-pointer"
          >
            Tampilkan Semua Unit
          </button>
        )}
      </div>
      <div className="overflow-x-auto max-h-80 print:max-h-none print:overflow-visible">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface-subtle text-ink-muted uppercase sticky top-0 z-10 print:static border-b border-line">
            <tr>
              <th className="px-4 py-3">Unit / IMEI</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Risiko</th>
              <th className="px-4 py-3">Total Alarm</th>
              <th className="px-4 py-3">True Alarm</th>
              <th className="px-4 py-3">False Alarm</th>
              <th className="px-4 py-3">Critical</th>
              <th className="px-4 py-3">Open</th>
              <th className="px-4 py-3">Alarm Terbanyak</th>
              <th className="px-4 py-3">Max Speed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/80">
            {devices.map((row) => {
              const isSelected = selectedImei === row.imei;
              const risk =
                row.criticalAlarms >= 5 || row.totalAlarms >= 50
                  ? {
                      label: 'TINGGI',
                      cls: 'bg-critical-soft text-critical border-critical-line',
                    }
                  : row.criticalAlarms > 0 || row.totalAlarms >= 10
                  ? {
                      label: 'WASPADA',
                      cls: 'bg-warning-soft text-warning border-warning-line',
                    }
                  : {
                      label: 'AMAN',
                      cls: 'bg-live-soft text-live border-live-line',
                    };
              return (
                <tr
                  key={row.imei}
                  onClick={() => onSelectImei(isSelected ? '' : row.imei)}
                  className={`cursor-pointer transition-colors print:break-inside-avoid ${
                    isSelected
                      ? 'bg-accent-soft'
                      : 'hover:bg-surface-subtle'
                  }`}
                >
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-ink flex items-center gap-1.5 flex-wrap">
                      <span>{row.trackerName}</span>
                      {row.primaryOwner && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-accent-soft text-accent border border-accent-line">
                          {row.primaryOwner}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted">{row.imei}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        row.online
                          ? 'bg-live-soft text-live border-live-line'
                          : 'bg-surface-subtle text-ink-muted border-line'
                      }`}
                    >
                      {row.online ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${risk.cls}`}>
                      {risk.label}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-bold tabular-nums text-ink">{row.totalAlarms}</td>
                  <td className="px-4 py-2.5 font-mono font-bold tabular-nums text-live">
                    {row.trueAlarms ?? 0}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-ink-secondary">
                    {row.falseAlarms ?? 0}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-critical">
                    {row.criticalAlarms}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-critical">
                    {row.openAlarms}
                  </td>
                  <td className="px-4 py-2.5 text-ink-secondary">
                    {row.topEvent !== '-' ? formatEventLabel(row.topEvent) : '-'}
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-ink">{row.maxSpeedKmh} km/h</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
