import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Film,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MapPin,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../api';
import type { FleetDevice, MultimediaFileItem, MultimediaReportData } from '../../types';
import { AppLoader } from '../AppLoader';
import { MAX_MULTIMEDIA_HOURS } from './reportUtils';

interface MultimediaReportCardProps {
  data: MultimediaReportData | null;
  selectedDevice: FleetDevice | null;
  periodLabel: string;
  loading: boolean;
  error: string | null;
  needsLoad: boolean;
  onLoad: () => void;
}

type MediaFilterType = 'all' | 'video' | 'image';
type CategoryFilterType = 'all' | 'safety' | 'face' | 'normal';

const PAGE_SIZE = 24;

function categoryBadgeClass(cat: string): string {
  if (cat === 'DMS') return 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30';
  if (cat === 'ADAS') return 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30';
  if (cat === 'BSD') return 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30';
  if (cat === 'OVERSPEED') return 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30';
  if (cat === 'FACE') return 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30';
  if (cat === 'NORMAL') return 'bg-surface-subtle text-ink-secondary border-line';
  return 'bg-surface-subtle text-ink-secondary border-line';
}

function ImageThumb({
  file,
  className = '',
}: {
  file: MultimediaFileItem;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [file.mediaUrl]);

  if (failed) {
    return (
      <div className={`flex flex-col items-center justify-center bg-surface-subtle text-ink-muted ${className}`}>
        <ImageIcon className="w-7 h-7 opacity-40" aria-hidden="true" />
        <span className="mt-1 text-[10px]">Pratinjau tidak tersedia</span>
      </div>
    );
  }

  return (
    <img
      src={file.mediaUrl}
      alt={`${file.trackerName} ${file.channelLabel} ${file.eventLabel}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

export function MultimediaReportCard({
  data,
  selectedDevice,
  periodLabel,
  loading,
  error,
  needsLoad,
  onLoad,
}: MultimediaReportCardProps) {
  const [mediaType, setMediaType] = useState<MediaFilterType>('all');
  const [channelFilter, setChannelFilter] = useState<number | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterType>('all');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [page, setPage] = useState(1);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [mediaPreviewError, setMediaPreviewError] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Reset filter lokal & lightbox saat data baru dimuat
  useEffect(() => {
    setPage(1);
    setActiveFileId(null);
    setChannelFilter('all');
  }, [data?.device?.imei, data?.range?.from, data?.range?.to]);

  const filteredFiles = useMemo(() => {
    const list = data?.files || [];
    const q = search.trim().toLowerCase();
    return list.filter((f) => {
      if (mediaType !== 'all' && f.mediaType !== mediaType) return false;
      if (channelFilter !== 'all' && f.channel !== channelFilter) return false;
      if (categoryFilter === 'safety' && !f.isSafetyAlarm) return false;
      if (categoryFilter === 'face' && f.category !== 'FACE') return false;
      if (categoryFilter === 'normal' && f.recordType !== 'normal') return false;
      if (q) {
        const hay = `${f.fileName} ${f.eventLabel} ${f.channelLabel} ${f.category} ${f.startTime}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.files, mediaType, channelFilter, categoryFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredFiles.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageFiles = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredFiles.slice(start, start + PAGE_SIZE);
  }, [filteredFiles, safePage]);

  const activeIndex = useMemo(() => {
    if (!activeFileId) return -1;
    return filteredFiles.findIndex((f) => f.id === activeFileId);
  }, [filteredFiles, activeFileId]);

  const activeFile = activeIndex >= 0 ? filteredFiles[activeIndex] : null;

  // Reset status video/image setiap pindah item di lightbox
  useEffect(() => {
    setVideoReady(false);
    setMediaPreviewError(false);
  }, [activeFile?.id]);

  // Keyboard navigation di lightbox (Escape, ArrowLeft, ArrowRight)
  useEffect(() => {
    if (!activeFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveFileId(null);
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        setActiveFileId(filteredFiles[activeIndex - 1].id);
      } else if (e.key === 'ArrowRight' && activeIndex >= 0 && activeIndex < filteredFiles.length - 1) {
        setActiveFileId(filteredFiles[activeIndex + 1].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFile, activeIndex, filteredFiles]);

  const handleDownload = async (file: MultimediaFileItem) => {
    if (downloadingId) return;
    setDownloadingId(file.id);
    try {
      await api.downloadFile(file.downloadUrl, file.fileName);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengunduh file media.');
    } finally {
      setDownloadingId(null);
    }
  };

  // State 1: Belum memilih unit
  if (!selectedDevice && !data) {
    return (
      <div className="rounded-card bg-surface border border-line p-8 sm:p-10 text-center space-y-4 shadow-card">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-accent-soft border border-accent-line text-accent flex items-center justify-center">
          <Film className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-base font-bold text-ink">Multimedia Report (DVR Files)</h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Pilih <b className="text-ink">1 unit armada</b> dan rentang waktu (maks.{' '}
            <b className="text-ink">1 hari / {MAX_MULTIMEDIA_HOURS} jam</b>) pada toolbar filter di atas,
            lalu klik <b className="text-accent">Tampilkan Multimedia</b> untuk melihat seluruh rekaman{' '}
            <b className="text-ink">Video</b> dan <b className="text-ink">Image</b> dari server DVR.
          </p>
        </div>
      </div>
    );
  }

  // State 2: Sudah pilih unit tapi belum klik "Tampilkan Multimedia"
  if (!data && !error) {
    return (
      <div className="rounded-card bg-surface border border-line p-8 sm:p-10 text-center space-y-4 shadow-card">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-accent-soft border border-accent-line text-accent flex items-center justify-center">
          <Film className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-base font-bold text-ink">
            Siap Memuat Multimedia · {selectedDevice?.trackerName}
          </h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Periode aktif: <b className="text-ink">{periodLabel}</b> (maks. 1 hari /{' '}
            {MAX_MULTIMEDIA_HOURS} jam per unit). Klik tombol di bawah untuk menarik daftar Video &amp;
            Image DVR.
          </p>
        </div>
        <button
          type="button"
          onClick={onLoad}
          disabled={loading}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-control bg-accent-solid hover:bg-accent-hover text-white text-xs font-bold shadow-card transition-colors cursor-pointer disabled:opacity-60"
        >
          {loading ? (
            <AppLoader variant="orbit" size="xs" color="#ffffff" />
          ) : (
            <Film className="w-4 h-4" aria-hidden="true" />
          )}
          Tampilkan Multimedia
        </button>
      </div>
    );
  }

  // State 3: Error
  if (error && !data) {
    return (
      <div className="rounded-card bg-critical-soft border border-critical-line p-6 text-center space-y-3 shadow-card">
        <AlertCircle className="w-7 h-7 text-critical mx-auto" aria-hidden="true" />
        <div className="text-sm font-bold text-critical">Gagal Memuat Multimedia Report</div>
        <p className="text-xs text-ink-secondary max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={onLoad}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-control bg-surface border border-critical-line text-critical text-xs font-bold hover:brightness-105 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Coba Lagi
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { summary, device } = data;

  return (
    <div className="space-y-5">
      {/* Banner bila unit/periode berubah setelah load terakhir */}
      {needsLoad && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-card bg-warning-soft border border-warning-line text-xs text-warning">
          <span>
            Filter unit atau periode telah berubah. Klik <b>Tampilkan Multimedia</b> untuk memuat data
            terbaru.
          </span>
          <button
            type="button"
            onClick={onLoad}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface border border-warning-line text-warning font-bold cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Muat Sekarang
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 rounded-card bg-critical-soft border border-critical-line text-xs text-critical font-medium">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div id="sec-media-kpi" className="scroll-mt-20 grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-card bg-surface border border-line p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-xs font-medium text-ink-secondary">
            <span>Total File DVR</span>
            <span className="p-1.5 rounded-lg bg-accent-soft text-accent">
              <Film className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink">
            {summary.totalFiles}
          </div>
          <div className="text-[11px] text-ink-muted tabular-nums">
            {device.trackerName} · {summary.alarmCount} alarm · {summary.normalCount} normal
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-xs font-medium text-ink-secondary">
            <span>Video Rekaman</span>
            <span className="p-1.5 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400">
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {summary.videoCount}
          </div>
          <div className="text-[11px] text-ink-muted tabular-nums">
            {summary.videoSizeLabel} · durasi {summary.totalVideoDuration}
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-xs font-medium text-ink-secondary">
            <span>Images / Snapshot</span>
            <span className="p-1.5 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.imageCount}
          </div>
          <div className="text-[11px] text-ink-muted tabular-nums">
            {summary.imageSizeLabel} · foto &amp; tangkapan event
          </div>
        </div>

        <div className="rounded-card bg-surface border border-line p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-xs font-medium text-ink-secondary">
            <span>Total Ukuran &amp; Channel</span>
            <span className="p-1.5 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400">
              <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-ink">
            {summary.totalSizeLabel}
          </div>
          <div className="text-[11px] text-ink-muted truncate tabular-nums">
            {summary.channels.length > 0
              ? summary.channels.map((c) => `${c.channelLabel}: ${c.total}`).join(' · ')
              : 'Belum ada file pada periode ini'}
          </div>
        </div>
      </div>

      {/* Filter Bar Lokal + Toggle Galeri / Tabel */}
      <div
        id="sec-media-gallery"
        className="scroll-mt-20 rounded-card bg-surface border border-line p-4 shadow-card space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line">
          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Tipe Media */}
            <div className="inline-flex items-center gap-1 p-1 rounded-control bg-surface-subtle border border-line text-xs">
              {(
                [
                  ['all', `Semua (${summary.totalFiles})`],
                  ['video', `Video (${summary.videoCount})`],
                  ['image', `Image (${summary.imageCount})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={mediaType === k}
                  onClick={() => {
                    setMediaType(k);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                    mediaType === k
                      ? 'bg-accent-solid text-white shadow-card'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Filter Channel */}
            {summary.channels.length > 0 && (
              <div className="inline-flex items-center gap-1 p-1 rounded-control bg-surface-subtle border border-line text-xs">
                <button
                  type="button"
                  aria-pressed={channelFilter === 'all'}
                  onClick={() => {
                    setChannelFilter('all');
                    setPage(1);
                  }}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                    channelFilter === 'all'
                      ? 'bg-surface-elevated text-ink border border-line shadow-card'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Semua CH
                </button>
                {summary.channels.map((c) => (
                  <button
                    key={c.channel}
                    type="button"
                    aria-pressed={channelFilter === c.channel}
                    onClick={() => {
                      setChannelFilter(c.channel);
                      setPage(1);
                    }}
                    className={`px-2 py-1 rounded-lg font-mono font-semibold transition-colors cursor-pointer ${
                      channelFilter === c.channel
                        ? 'bg-surface-elevated text-accent border border-accent-line shadow-card'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {c.channelLabel}
                  </button>
                ))}
              </div>
            )}

            {/* Filter Kategori Cepat */}
            <div className="inline-flex items-center gap-1 p-1 rounded-control bg-surface-subtle border border-line text-xs">
              {(
                [
                  ['all', 'Semua Event'],
                  ['safety', 'Safety Alarm'],
                  ['face', 'Face'],
                  ['normal', 'Normal'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={categoryFilter === k}
                  onClick={() => {
                    setCategoryFilter(k);
                    setPage(1);
                  }}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                    categoryFilter === k
                      ? 'bg-surface-elevated text-ink border border-line shadow-card'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Search */}
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari event / nama file..."
                className="w-48 sm:w-56 pl-8 pr-3 py-1.5 rounded-lg text-xs bg-surface-subtle border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent-line"
              />
            </div>

            {/* Toggle Galeri vs Tabel */}
            <div className="no-print inline-flex items-center gap-1 p-1 rounded-control bg-surface-subtle border border-line text-xs">
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                title="Tampilan Galeri Grid"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-surface-elevated text-accent border border-line shadow-card'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" /> Galeri
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                title="Tampilan Tabel Daftar"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-surface-elevated text-accent border border-line shadow-card'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" /> Tabel
              </button>
            </div>
          </div>
        </div>

        {/* Konten Kosong */}
        {filteredFiles.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Camera className="w-8 h-8 text-ink-muted/50 mx-auto" aria-hidden="true" />
            <div className="text-sm font-semibold text-ink">Tidak ada file DVR yang cocok</div>
            <p className="text-xs text-ink-muted">
              {summary.totalFiles === 0
                ? `Unit ${device.trackerName} belum memiliki rekaman Video atau Image pada periode ${periodLabel}.`
                : 'Coba ubah filter Tipe Media, Channel, atau kata kunci pencarian.'}
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          /* Mode Galeri Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {pageFiles.map((file) => {
              const isVideo = file.mediaType === 'video';
              return (
                <div
                  key={file.id}
                  className="group rounded-control bg-surface-subtle border border-line hover:border-accent-line overflow-hidden flex flex-col transition-all shadow-xs hover:shadow-card"
                >
                  {/* Preview Thumbnail Area */}
                  <button
                    type="button"
                    onClick={() => setActiveFileId(file.id)}
                    className="relative aspect-video w-full bg-slate-950 overflow-hidden text-left cursor-pointer"
                  >
                    {isVideo ? (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-950 to-sky-950/70">
                        <div className="w-11 h-11 rounded-full bg-accent-solid/90 group-hover:scale-105 text-white flex items-center justify-center shadow-lg transition-transform">
                          <Play className="w-5 h-5 ml-0.5 fill-current" aria-hidden="true" />
                        </div>
                        <span className="mt-2 text-[10px] font-mono text-slate-300">
                          Klik untuk putar video
                        </span>
                      </div>
                    ) : (
                      <ImageThumb
                        file={file}
                        className="w-full h-full group-hover:scale-[1.03] transition-transform duration-200"
                      />
                    )}

                    {/* Top Left Badges */}
                    <div className="absolute top-2 left-2 flex items-center gap-1">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wide shadow-xs ${
                          isVideo
                            ? 'bg-sky-600/90 text-white'
                            : 'bg-emerald-600/90 text-white'
                        }`}
                      >
                        {isVideo ? (
                          <Video className="w-2.5 h-2.5" aria-hidden="true" />
                        ) : (
                          <ImageIcon className="w-2.5 h-2.5" aria-hidden="true" />
                        )}
                        {isVideo ? 'VIDEO' : 'IMAGE'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-950/80 text-white border border-white/15">
                        {file.channelLabel}
                      </span>
                    </div>

                    {/* Bottom Right Duration / Size */}
                    <div className="absolute bottom-2 right-2 flex items-center gap-1">
                      {isVideo && file.duration && file.duration !== '00:00:00' && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-950/85 text-white tabular-nums">
                          {file.duration}
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-950/75 text-slate-200 tabular-nums">
                        {file.fileSizeLabel}
                      </span>
                    </div>
                  </button>

                  {/* Card Footer */}
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border truncate ${categoryBadgeClass(file.category)}`}
                        >
                          {file.isSafetyAlarm && <Sparkles className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />}
                          {file.category}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                          {file.startTime.slice(11, 19) || file.startTime}
                        </span>
                      </div>
                      <div
                        className="text-xs font-bold text-ink truncate"
                        title={file.eventLabel}
                      >
                        {file.eventLabel}
                      </div>
                      <div
                        className="text-[10px] font-mono text-ink-muted truncate"
                        title={file.fileName}
                      >
                        {file.startTime.slice(0, 10)} · {file.fileName}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-line/70 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveFileId(file.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-accent hover:underline cursor-pointer"
                      >
                        {isVideo ? (
                          <>
                            <Play className="w-3 h-3" aria-hidden="true" /> Putar
                          </>
                        ) : (
                          <>
                            <ImageIcon className="w-3 h-3" aria-hidden="true" /> Lihat Foto
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(file)}
                        disabled={downloadingId === file.id}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-surface border border-line hover:border-accent-line text-ink-secondary hover:text-accent transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        Unduh
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Mode Tabel Daftar */
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-ink-secondary bg-surface-subtle">
                  <th className="py-2.5 px-3 font-bold">Waktu (WITA)</th>
                  <th className="py-2.5 px-3 font-bold">Tipe</th>
                  <th className="py-2.5 px-3 font-bold">Channel</th>
                  <th className="py-2.5 px-3 font-bold">Event / Kategori</th>
                  <th className="py-2.5 px-3 font-bold">Durasi</th>
                  <th className="py-2.5 px-3 font-bold">Ukuran</th>
                  <th className="py-2.5 px-3 font-bold">Nama File</th>
                  <th className="py-2.5 px-3 font-bold text-right no-print">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pageFiles.map((file) => {
                  const isVideo = file.mediaType === 'video';
                  return (
                    <tr
                      key={file.id}
                      className="hover:bg-surface-subtle/70 transition-colors"
                    >
                      <td className="py-2.5 px-3 font-mono tabular-nums text-ink whitespace-nowrap">
                        {file.startTime}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                            isVideo
                              ? 'bg-sky-500/12 text-sky-600 dark:text-sky-300 border-sky-500/30'
                              : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                          }`}
                        >
                          {isVideo ? 'VIDEO' : 'IMAGE'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-ink whitespace-nowrap">
                        {file.channelLabel}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${categoryBadgeClass(file.category)}`}
                          >
                            {file.category}
                          </span>
                          <span className="font-semibold text-ink">{file.eventLabel}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                        {isVideo ? file.duration : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                        {file.fileSizeLabel}
                      </td>
                      <td
                        className="py-2.5 px-3 font-mono text-[11px] text-ink-muted max-w-[240px] truncate"
                        title={file.fileName}
                      >
                        {file.fileName}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveFileId(file.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-accent-soft border border-accent-line text-accent hover:brightness-110 cursor-pointer"
                          >
                            {isVideo ? (
                              <>
                                <Play className="w-3 h-3" aria-hidden="true" /> Putar
                              </>
                            ) : (
                              <>
                                <ImageIcon className="w-3 h-3" aria-hidden="true" /> Lihat
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownload(file)}
                            disabled={downloadingId === file.id}
                            aria-label={`Unduh ${file.fileName}`}
                            className="p-1.5 rounded-md bg-surface-subtle border border-line hover:border-accent-line text-ink-secondary hover:text-accent cursor-pointer disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {filteredFiles.length > PAGE_SIZE && (
          <div className="no-print pt-3 border-t border-line flex items-center justify-between gap-3 text-xs">
            <span className="text-ink-secondary tabular-nums">
              Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredFiles.length)} dari {filteredFiles.length} file
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-subtle border border-line text-ink font-semibold disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Prev
              </button>
              <span className="px-2 font-mono font-bold tabular-nums text-ink">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-subtle border border-line text-ink font-semibold disabled:opacity-40 cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Media Lightbox / Video Player Modal */}
      {activeFile &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${activeFile.fileName}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setActiveFileId(null);
            }}
          >
            <div className="w-full max-w-4xl max-h-[92vh] rounded-modal bg-surface-elevated border border-line shadow-modal overflow-hidden flex flex-col">
              {/* Modal Header */}
              <div className="px-4 py-3 bg-surface-subtle border-b border-line flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shrink-0 ${
                      activeFile.mediaType === 'video'
                        ? 'bg-sky-600 text-white'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {activeFile.mediaType === 'video' ? 'VIDEO' : 'IMAGE'}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-extrabold text-ink truncate">
                      {activeFile.trackerName} · {activeFile.channelLabel} · {activeFile.eventLabel}
                    </div>
                    <div className="text-[11px] font-mono text-ink-muted truncate">
                      {activeFile.fileName}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="hidden sm:inline text-[11px] font-mono text-ink-muted mr-1 tabular-nums">
                    {activeIndex + 1} / {filteredFiles.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeIndex <= 0}
                    onClick={() => activeIndex > 0 && setActiveFileId(filteredFiles[activeIndex - 1].id)}
                    aria-label="Media sebelumnya"
                    className="p-1.5 rounded-lg bg-surface border border-line text-ink hover:border-accent-line disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={activeIndex >= filteredFiles.length - 1}
                    onClick={() =>
                      activeIndex < filteredFiles.length - 1 &&
                      setActiveFileId(filteredFiles[activeIndex + 1].id)
                    }
                    aria-label="Media berikutnya"
                    className="p-1.5 rounded-lg bg-surface border border-line text-ink hover:border-accent-line disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveFileId(null)}
                    aria-label="Tutup preview"
                    className="p-1.5 rounded-lg bg-surface border border-line text-ink-secondary hover:text-ink cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Media Viewport */}
              <div className="relative flex-1 min-h-[280px] bg-black flex items-center justify-center overflow-hidden">
                {activeFile.mediaType === 'video' ? (
                  <>
                    {!videoReady && !mediaPreviewError && (
                      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-slate-950/75 text-white text-xs">
                        <AppLoader variant="orbit" size="sm" color="#38bdf8" />
                        <span>Menyiapkan video DVR agar kompatibel browser...</span>
                      </div>
                    )}
                    {mediaPreviewError ? (
                      <div className="p-6 text-center space-y-2 text-slate-300 text-xs">
                        <AlertCircle className="w-7 h-7 text-rose-400 mx-auto" aria-hidden="true" />
                        <div className="font-bold text-white">Video tidak dapat diputar di browser</div>
                        <p>Anda tetap dapat mengunduh file asli menggunakan tombol Unduh di bawah.</p>
                      </div>
                    ) : (
                      <video
                        key={activeFile.playableUrl}
                        src={activeFile.playableUrl}
                        controls
                        autoPlay
                        playsInline
                        onCanPlay={() => setVideoReady(true)}
                        onError={() => setMediaPreviewError(true)}
                        className="w-full max-h-[65vh] object-contain"
                      />
                    )}
                  </>
                ) : mediaPreviewError ? (
                  <div className="p-6 text-center space-y-2 text-slate-300 text-xs">
                    <ImageIcon className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
                    <div className="font-bold text-white">Gambar tidak tersedia atau gagal dimuat</div>
                  </div>
                ) : (
                  <img
                    key={activeFile.mediaUrl}
                    src={activeFile.mediaUrl}
                    alt={activeFile.fileName}
                    onError={() => setMediaPreviewError(true)}
                    className="max-w-full max-h-[65vh] object-contain"
                  />
                )}
              </div>

              {/* Footer Metadata & Download */}
              <div className="px-4 py-3 bg-surface-subtle border-t border-line flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-secondary">
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    {activeFile.startTime}
                    {activeFile.mediaType === 'video' && activeFile.duration !== '00:00:00'
                      ? ` (${activeFile.duration})`
                      : ''}
                  </span>
                  <span className="font-mono tabular-nums">{activeFile.fileSizeLabel}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${categoryBadgeClass(activeFile.category)}`}
                  >
                    {activeFile.category}
                  </span>
                  {activeFile.latitude !== null && activeFile.longitude !== null && (
                    <a
                      href={`https://www.google.com/maps?q=${activeFile.latitude},${activeFile.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
                    >
                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                      Buka Maps
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleDownload(activeFile)}
                  disabled={downloadingId === activeFile.id}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-control bg-accent-solid hover:bg-accent-hover text-white font-bold shadow-card transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  {downloadingId === activeFile.id ? 'Mengunduh...' : 'Unduh File'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
