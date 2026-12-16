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
      className="no-print scroll-mt-20 rounded-card bg-surface border border-line overflow-hidden shadow-card"
    >
      <div className="px-5 py-4 border-b border-line flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">
            Tabel Laporan Alarm Detail
          </h3>
          <p className="text-xs text-ink-secondary">
            Total {tableData?.pagination.total ?? 0} alarm · Klik baris untuk melihat foto/video
            &amp; tindak lanjut
          </p>
        </div>
        <a
          href={exportUrl}
          download
          className="no-print inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> Unduh CSV Sesuai Filter
        </a>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface-subtle text-ink-muted uppercase border-b border-line">
            <tr>
              <th className="px-4 py-3">Waktu</th>
              <th className="px-4 py-3">Unit</th>
              <th className="px-4 py-3">Driver</th>
              <th className="px-4 py-3">Pelanggaran</th>
              <th className="px-4 py-3">Severity</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Speed</th>
              <th className="px-4 py-3">GPS</th>
              <th className="px-4 py-3">Media</th>
              <th className="px-4 py-3">Operator</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/80">
            {(tableData?.data || []).length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-ink-muted">
                  Tidak ada alarm pada periode/filter ini.
                </td>
              </tr>
            ) : (
              (tableData?.data || []).map((a) => (
                <tr
                  key={a.alarmKey}
                  onClick={() => onInspectAlarm(a, tableData?.data || [])}
                  className="hover:bg-surface-subtle transition-colors cursor-pointer"
                >
                  <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-ink-secondary">
                    {formatDateTime(a.occurredAt)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <div className="font-semibold text-ink">
                      {a.trackerName}
                    </div>
                    <div className="text-[10px] font-mono text-ink-muted">{a.imei}</div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap max-w-[160px] truncate text-ink">
                    {a.driverName ? (
                      <span className="font-medium">{a.driverName}</span>
                    ) : (
                      <span className="text-ink-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-ink">
                      {formatEventLabel(a.eventName)}
                    </div>
                    <div className="text-[10px] font-mono text-ink-muted">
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
                  <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-ink">{a.speedKmh} km/h</td>
                  <td
                    className="px-4 py-2.5 whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {a.latitude !== null && a.longitude !== null ? (
                      <a
                        href={`https://www.google.com/maps?q=${a.latitude},${a.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-accent hover:underline"
                      >
                        {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)}
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-ink-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {a.media?.snapshotFile || a.media?.videoFile ? (
                      <span className="px-2 py-0.5 rounded bg-live-soft text-live border border-live-line text-[10px] font-semibold">
                        {a.media.snapshotFile && a.media.videoFile
                          ? 'Foto + Video'
                          : a.media.snapshotFile
                          ? 'Foto'
                          : 'Video'}
                      </span>
                    ) : (
                      <span className="text-ink-muted">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 max-w-[180px] truncate text-ink-secondary">
                    {a.acknowledgedBy || '-'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {tableData && tableData.pagination.totalPages > 1 && (
        <div className="no-print px-5 py-3 border-t border-line bg-surface-subtle flex items-center justify-between text-xs text-ink-secondary">
          <span>
            Halaman <b className="font-mono text-ink">{tableData.pagination.page}</b> dari{' '}
            <b className="font-mono text-ink">{tableData.pagination.totalPages}</b> (
            {tableData.pagination.total} data)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={onPrevPage}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Prev
            </button>
            <button
              type="button"
              disabled={page >= tableData.pagination.totalPages}
              onClick={onNextPage}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-ink hover:border-line-strong disabled:opacity-40 transition-colors cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
