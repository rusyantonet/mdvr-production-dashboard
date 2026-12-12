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
      className="scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden print:overflow-visible shadow-xs"
    >
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Safety Scorecard Armada ({devices.length} Unit)
          </h3>
          <p className="no-print text-[11px] text-slate-500">
            Klik baris unit untuk memfilter seluruh laporan ke unit tersebut
          </p>
        </div>
        {selectedImei && (
          <button
            type="button"
            onClick={() => onSelectImei('')}
            className="no-print text-xs font-semibold text-sky-500 hover:underline cursor-pointer"
          >
            Tampilkan Semua Unit
          </button>
        )}
      </div>
      <div className="overflow-x-auto max-h-80 print:max-h-none print:overflow-visible">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase sticky top-0 z-10 print:static">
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
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {devices.map((row) => {
              const isSelected = selectedImei === row.imei;
              const risk =
                row.criticalAlarms >= 5 || row.totalAlarms >= 50
                  ? {
                      label: 'TINGGI',
                      cls: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30',
                    }
                  : row.criticalAlarms > 0 || row.totalAlarms >= 10
                  ? {
                      label: 'WASPADA',
                      cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
                    }
                  : {
                      label: 'AMAN',
                      cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
                    };
              return (
                <tr
                  key={row.imei}
                  onClick={() => onSelectImei(isSelected ? '' : row.imei)}
                  className={`cursor-pointer transition print:break-inside-avoid ${
                    isSelected
                      ? 'bg-sky-50/80 dark:bg-sky-950/35'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                      <span>{row.trackerName}</span>
                      {row.primaryOwner && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                          {row.primaryOwner}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">{row.imei}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        row.online
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-500/15 text-slate-500'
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
                  <td className="px-4 py-2.5 font-bold tabular-nums">{row.totalAlarms}</td>
                  <td className="px-4 py-2.5 font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {row.trueAlarms ?? 0}
                  </td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                    {row.falseAlarms ?? 0}
                  </td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums text-red-500">
                    {row.criticalAlarms}
                  </td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums text-rose-500">
                    {row.openAlarms}
                  </td>
                  <td className="px-4 py-2.5">
                    {row.topEvent !== '-' ? formatEventLabel(row.topEvent) : '-'}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{row.maxSpeedKmh} km/h</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
