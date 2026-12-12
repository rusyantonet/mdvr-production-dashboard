import { ChevronLeft, ChevronRight, Download, ExternalLink } from 'lucide-react';
import type { AlarmListResponse, AlarmRecord } from '../../types';
import {
  formatDateTime,
  formatEventLabel,
  severityBadgeClass,
  statusBadgeClass,
  statusLabel,
  validationBadgeClass,
  validationLabel,
} from '../../utils/format';

interface AlarmDetailTableCardProps {
  tableData: AlarmListResponse | null;
  page: number;
  exportUrl: string;
  onInspectAlarm: (alarm: AlarmRecord, queue?: AlarmRecord[]) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
}

export function AlarmDetailTableCard({
  tableData,
  page,
  exportUrl,
  onInspectAlarm,
  onPrevPage,
  onNextPage,
}: AlarmDetailTableCardProps) {
  return (
    <div
      id="sec-table"
      className="no-print scroll-mt-20 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
    >
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Tabel Laporan Alarm Detail
          </h3>
          <p className="text-xs text-slate-500">
            Total {tableData?.pagination.total ?? 0} alarm · Klik baris untuk melihat foto/video
            &amp; tindak lanjut
          </p>
        </div>
        <a
          href={exportUrl}
          download
          className="no-print inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
        >
          <Download className="w-3.5 h-3.5" /> Unduh CSV Sesuai Filter
        </a>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">Waktu</th>
              <th className="px-4 py-3">Unit</th>
              <th className="px-4 py-3">Pelanggaran</th>
              <th className="px-4 py-3">Severity</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Speed</th>
              <th className="px-4 py-3">GPS</th>
              <th className="px-4 py-3">Media</th>
              <th className="px-4 py-3">Operator</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {(tableData?.data || []).length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                  Tidak ada alarm pada periode/filter ini.
                </td>
              </tr>
            ) : (
              (tableData?.data || []).map((a) => (
                <tr
                  key={a.alarmKey}
                  onClick={() => onInspectAlarm(a, tableData?.data || [])}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                    {formatDateTime(a.occurredAt)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {a.trackerName}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">{a.imei}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {formatEventLabel(a.eventName)}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {a.eventName} (#{a.eventCode})
                    </div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${severityBadgeClass(a.severity)}`}
                    >
                      {a.severity}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${statusBadgeClass(a.status)}`}
                      >
                        {statusLabel(a.status)}
                      </span>
                      {a.validation && (
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${validationBadgeClass(a.validation)}`}
                        >
                          {validationLabel(a.validation)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{a.speedKmh} km/h</td>
                  <td
                    className="px-4 py-2.5 whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {a.latitude !== null && a.longitude !== null ? (
                      <a
                        href={`https://www.google.com/maps?q=${a.latitude},${a.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {a.media?.snapshotFile || a.media?.videoFile ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                        {a.media.snapshotFile && a.media.videoFile
                          ? 'Foto + Video'
                          : a.media.snapshotFile
                          ? 'Foto'
                          : 'Video'}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="px-4 py-2.5 max-w-[180px] truncate text-slate-500">
                    {a.acknowledgedBy || '-'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {tableData && tableData.pagination.totalPages > 1 && (
        <div className="no-print px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span>
            Halaman {tableData.pagination.page} dari {tableData.pagination.totalPages} (
            {tableData.pagination.total} data)
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={onPrevPage}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              disabled={page >= tableData.pagination.totalPages}
              onClick={onNextPage}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
