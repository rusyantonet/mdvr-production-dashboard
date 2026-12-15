import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Map as MapIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { CustomMapLayer } from '../types';
import { AppLoader, FullScreenLoader, InlineButtonLoader } from './AppLoader';

interface CustomMapManagerModalProps {
  open: boolean;
  userId: string;
  layers: CustomMapLayer[];
  onClose: () => void;
  onChangeLayers: (next: CustomMapLayer[]) => void;
  onFocusLayer: (layer: CustomMapLayer) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function CustomMapManagerModal({
  open,
  userId,
  layers,
  onClose,
  onChangeLayers,
  onFocusLayer,
}: CustomMapManagerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const opacityTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = opacityTimersRef.current;
    return () => {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [layerName, setLayerName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    phase: 'uploading' | 'processing';
    loaded: number;
    total: number;
    pct: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [busyLayerId, setBusyLayerId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirmDeleteLayer, setConfirmDeleteLayer] = useState<CustomMapLayer | null>(null);

  if (!open) return null;

  const handlePickFile = (file: File | null) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!/\.(tif|tiff|geotiff|gtiff)$/i.test(file.name)) {
      setErrorMsg('Format file harus .tif, .tiff, atau .geotiff (GeoTIFF).');
      return;
    }
    setSelectedFile(file);
    setLayerName(file.name.replace(/\.(geo)?tiff?$/i, ''));
  };

  const handleUpload = async () => {
    if (!selectedFile || uploading) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setUploading(true);
    setUploadProgress({ phase: 'uploading', loaded: 0, total: selectedFile.size, pct: 0 });

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const created = await api.uploadCustomMap(
        selectedFile,
        {
          name: layerName.trim() || selectedFile.name.replace(/\.(geo)?tiff?$/i, ''),
          opacity: 1,
          enabled: true,
        },
        (progress) => setUploadProgress(progress),
        ac.signal
      );
      const next = [...layers, created].sort((a, b) => a.zOrder - b.zOrder);
      onChangeLayers(next);
      onFocusLayer(created);
      setSelectedFile(null);
      setLayerName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSuccessMsg(
        `Layer "${created.name}" berhasil ditambahkan (${created.crs || 'GeoTIFF'}, ${created.width}×${created.height} px) dan otomatis aktif.`
      );
      toast.success(`Custom map "${created.name}" berhasil diupload & aktif.`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setErrorMsg('Upload dibatalkan.');
      } else {
        setErrorMsg((err as Error)?.message || 'Gagal mengupload GeoTIFF.');
      }
    } finally {
      abortRef.current = null;
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleCancelUpload = () => {
    abortRef.current?.abort();
  };

  const handleToggleLayer = async (layer: CustomMapLayer) => {
    setBusyLayerId(layer.id);
    setErrorMsg(null);
    try {
      const res = await api.updateCustomMap(layer.id, { enabled: !layer.enabled });
      onChangeLayers(layers.map((l) => (l.id === layer.id ? res.data : l)));
    } catch (err) {
      setErrorMsg((err as Error)?.message || 'Gagal mengubah status layer.');
    } finally {
      setBusyLayerId(null);
    }
  };

  const handleOpacityChangeLocal = (layerId: string, opacity: number) => {
    onChangeLayers(layers.map((l) => (l.id === layerId ? { ...l, opacity } : l)));
    const prev = opacityTimersRef.current.get(layerId);
    if (prev) window.clearTimeout(prev);
    const tid = window.setTimeout(async () => {
      opacityTimersRef.current.delete(layerId);
      try {
        await api.updateCustomMap(layerId, { opacity });
      } catch (err) {
        setErrorMsg((err as Error)?.message || 'Gagal menyimpan opacity layer.');
      }
    }, 250);
    opacityTimersRef.current.set(layerId, tid);
  };

  const handleMoveOrder = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= layers.length) return;
    const a = layers[index];
    const b = layers[targetIdx];
    setBusyLayerId(a.id);
    setErrorMsg(null);
    try {
      const orderA = a.zOrder;
      const orderB = b.zOrder === orderA ? orderA + direction : b.zOrder;
      const [resA, resB] = await Promise.all([
        api.updateCustomMap(a.id, { zOrder: orderB }),
        api.updateCustomMap(b.id, { zOrder: orderA }),
      ]);
      const next = layers
        .map((l) => (l.id === a.id ? resA.data : l.id === b.id ? resB.data : l))
        .sort((x, y) => x.zOrder - y.zOrder);
      onChangeLayers(next);
    } catch (err) {
      setErrorMsg((err as Error)?.message || 'Gagal mengubah urutan layer.');
    } finally {
      setBusyLayerId(null);
    }
  };

  const handleDeleteLayerConfirmed = async () => {
    const layer = confirmDeleteLayer;
    if (!layer) return;
    setConfirmDeleteLayer(null);
    setBusyLayerId(layer.id);
    setErrorMsg(null);
    try {
      await api.deleteCustomMap(layer.id);
      onChangeLayers(layers.filter((l) => l.id !== layer.id));
      toast.success(`Custom map "${layer.name}" telah dihapus.`);
    } catch (err) {
      const msg = (err as Error)?.message || 'Gagal menghapus custom map.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setBusyLayerId(null);
    }
  };

  const activeCount = layers.filter((l) => l.enabled).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kelola Custom GeoTIFF Map Layers"
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-xs p-4"
    >
      <div
        className="fixed inset-0"
        onClick={() => !uploading && onClose()}
        aria-hidden="true"
      />
      <div className="animate-modal-in relative z-10 w-full max-w-2xl max-h-[88vh] flex flex-col rounded-modal bg-surface border border-line shadow-modal overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-control bg-accent-soft text-accent border border-accent-line shrink-0">
              <Layers className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink truncate">
                Custom GeoTIFF Map Layers · Akun <span className="text-accent">{userId}</span>
              </h3>
              <p className="text-[11px] text-ink-secondary">
                Layer yang diaktifkan otomatis terload setiap kali akun ini login ({activeCount}/{layers.length} aktif)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Tutup pengelola custom map"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Drag & Drop GeoTIFF Upload Card */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!uploading) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (uploading) return;
              const f = e.dataTransfer.files?.[0] || null;
              if (f) handlePickFile(f);
            }}
            className={`rounded-control border-2 border-dashed p-4 space-y-3 transition-colors ${
              dragging
                ? 'border-accent-line bg-accent-soft'
                : 'border-line-strong bg-surface-subtle'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-accent" aria-hidden="true" />
                <span className="text-xs font-bold text-ink">
                  {dragging ? 'Lepaskan file GeoTIFF di sini...' : 'Seret & Lepas atau Pilih File (.tif / .tiff / .geotiff)'}
                </span>
              </div>
              <span className="text-[10px] text-ink-muted">
                Chunked upload 8 MB · Mendukung Optimized GeoTIFF / COG hingga 2 GB
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-6">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".tif,.tiff,.geotiff,.gtiff,image/tiff"
                  disabled={uploading}
                  onChange={(e) => handlePickFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-ink-secondary file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-accent-soft file:text-accent hover:file:opacity-90 cursor-pointer"
                />
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={layerName}
                  disabled={uploading}
                  onChange={(e) => setLayerName(e.target.value)}
                  placeholder="Nama layer (mis. Pit Utara)"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-surface border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  disabled={!selectedFile || uploading}
                  onClick={handleUpload}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {uploading ? <InlineButtonLoader color="#ffffff" size="xs" /> : <Upload className="w-3.5 h-3.5" aria-hidden="true" />}
                  Upload
                </button>
              </div>
            </div>

            {selectedFile && !uploading && (
              <div className="text-[11px] text-ink-secondary">
                File dipilih: <b className="text-ink">{selectedFile.name}</b> ({formatBytes(selectedFile.size)})
              </div>
            )}

            {uploadProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-accent flex items-center gap-2">
                    {uploadProgress.phase === 'processing' ? (
                      <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
                    ) : (
                      <AppLoader variant="dots" size="xs" color="#0ea5e9" />
                    )}
                    {uploadProgress.phase === 'processing'
                      ? 'Memvalidasi koordinat & overview GeoTIFF...'
                      : `Mengupload ${uploadProgress.pct}% (${formatBytes(uploadProgress.loaded)} / ${formatBytes(uploadProgress.total)})`}
                  </span>
                  {uploadProgress.phase === 'uploading' && (
                    <button
                      type="button"
                      onClick={handleCancelUpload}
                      className="text-[11px] text-critical hover:underline font-semibold cursor-pointer"
                    >
                      Batalkan
                    </button>
                  )}
                </div>
                <div className="w-full h-2 rounded-full bg-surface-elevated border border-line overflow-hidden">
                  <div
                    className="h-full bg-accent-solid transition-all duration-200"
                    style={{ width: `${uploadProgress.pct}%` }}
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg bg-critical-soft border border-critical-line px-3 py-2 text-xs text-critical">
                {errorMsg}
              </div>
            )}
            {successMsg && (
              <div className="rounded-lg bg-live-soft border border-live-line px-3 py-2 text-xs text-live flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{successMsg}</span>
              </div>
            )}
          </div>

          {/* Layer List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                Daftar Layer Akun Ini ({layers.length})
              </h4>
              <span className="text-[11px] text-ink-muted">
                Layer bawah berada di urutan paling atas pada peta
              </span>
            </div>

            {layers.length === 0 ? (
              <div className="rounded-control border border-line bg-surface-subtle p-6 text-center space-y-1.5">
                <MapIcon className="w-7 h-7 text-ink-muted mx-auto" aria-hidden="true" />
                <div className="text-xs font-semibold text-ink">
                  Belum ada Custom Map untuk akun {userId}
                </div>
                <div className="text-[11px] text-ink-muted">
                  Upload file GeoTIFF (.tif / .geotiff) di atas — bisa menambahkan beberapa layer sekaligus.
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {layers.map((layer, idx) => {
                  const busy = busyLayerId === layer.id;
                  return (
                    <div
                      key={layer.id}
                      className={`rounded-control border p-3.5 transition-colors ${
                        layer.enabled
                          ? 'bg-accent-soft/60 border-accent-line'
                          : 'bg-surface-subtle border-line opacity-80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleLayer(layer)}
                            title={layer.enabled ? 'Nonaktifkan layer' : 'Aktifkan layer'}
                            className={`mt-0.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer shrink-0 ${
                              layer.enabled
                                ? 'bg-live-soft text-live border-live-line'
                                : 'bg-surface text-ink-muted border-line'
                            }`}
                          >
                            {layer.enabled ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
                            {layer.enabled ? 'ON' : 'OFF'}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-ink truncate">
                              {layer.name}
                            </div>
                            <div className="text-[11px] text-ink-secondary truncate">
                              {layer.originalFilename}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="px-1.5 py-0.5 rounded bg-surface border border-line text-ink-secondary font-mono">
                                {formatBytes(layer.fileSize)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-surface border border-line text-ink-secondary font-mono">
                                {layer.width}×{layer.height} px
                              </span>
                              {layer.crs && (
                                <span className="px-1.5 py-0.5 rounded bg-accent-soft text-accent border border-accent-line font-mono">
                                  {layer.crs}
                                </span>
                              )}
                              {layer.isTiled && (
                                <span className="px-1.5 py-0.5 rounded bg-live-soft text-live border border-live-line">
                                  COG/Tiled · {layer.overviewCount} overviews
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={!layer.bounds}
                            onClick={() => {
                              onFocusLayer(layer);
                              onClose();
                            }}
                            title="Zoom peta ke area layer ini"
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-accent-soft hover:bg-accent-solid hover:text-white text-accent border border-accent-line disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                            Zoom
                          </button>
                          <button
                            type="button"
                            disabled={busy || idx === 0}
                            onClick={() => handleMoveOrder(idx, -1)}
                            aria-label="Turunkan urutan tumpukan"
                            title="Turunkan urutan tumpukan"
                            className="p-1.5 rounded-lg bg-surface border border-line hover:border-line-strong text-ink-secondary hover:text-ink disabled:opacity-30 transition-colors cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || idx === layers.length - 1}
                            onClick={() => handleMoveOrder(idx, 1)}
                            aria-label="Naikkan urutan tumpukan"
                            title="Naikkan urutan tumpukan (tampil di atas)"
                            className="p-1.5 rounded-lg bg-surface border border-line hover:border-line-strong text-ink-secondary hover:text-ink disabled:opacity-30 transition-colors cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteLayer(layer)}
                            aria-label={`Hapus layer ${layer.name}`}
                            title="Hapus layer"
                            className="p-1.5 rounded-lg bg-critical-soft hover:bg-critical-solid hover:text-white text-critical border border-critical-line disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {/* Opacity Slider */}
                      <div className="mt-3 pt-2.5 border-t border-line flex items-center gap-3">
                        <span className="text-[11px] font-medium text-ink-secondary w-16 shrink-0">
                          Opacity
                        </span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={layer.opacity}
                          aria-label={`Opacity layer ${layer.name}`}
                          onChange={(e) => handleOpacityChangeLocal(layer.id, Number(e.target.value))}
                          className="flex-1 accent-sky-500 cursor-pointer"
                        />
                        <span className="text-[11px] font-mono tabular-nums font-semibold text-ink w-10 text-right">
                          {Math.round(layer.opacity * 100)}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-line bg-surface-subtle flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-secondary">
            Tile peta di-cache otomatis di server sehingga akses berikutnya instan.
          </span>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer disabled:opacity-40"
          >
            Selesai
          </button>
        </div>
      </div>

      {/* Custom Confirmation Modal (Pengganti window.confirm) */}
      {confirmDeleteLayer && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-scrim backdrop-blur-xs p-4">
          <div className="animate-modal-in w-full max-w-sm rounded-modal bg-surface border border-line shadow-modal p-5 space-y-4">
            <div className="flex items-start gap-3">
              <span className="p-2 rounded-control bg-critical-soft text-critical border border-critical-line shrink-0">
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-ink">
                  Hapus Custom Map?
                </h4>
                <p className="text-xs text-ink-secondary">
                  Layer <b className="text-ink">{confirmDeleteLayer.name}</b> ({formatBytes(confirmDeleteLayer.fileSize)}) beserta cache tile-nya akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteLayer(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-surface-subtle border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteLayerConfirmed}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-critical-solid hover:opacity-90 text-white transition-opacity cursor-pointer"
              >
                Ya, Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
      <FullScreenLoader
        open={uploading}
        label={
          uploadProgress?.phase === 'processing'
            ? 'Memvalidasi koordinat & overview GeoTIFF...'
            : 'Mengupload Custom Map GeoTIFF...'
        }
        sublabel={
          uploadProgress?.phase === 'processing'
            ? 'Membaca proyeksi koordinat & menyiapkan tile layer untuk peta armada'
            : uploadProgress
            ? `${formatBytes(uploadProgress.loaded)} / ${formatBytes(uploadProgress.total)}`
            : 'Menyiapkan chunk upload ke server...'
        }
        progressPct={uploadProgress ? uploadProgress.pct : null}
        actionLabel={uploadProgress?.phase === 'uploading' ? 'Batalkan Upload' : undefined}
        onAction={uploadProgress?.phase === 'uploading' ? handleCancelUpload : undefined}
      />
    </div>
  );
}
