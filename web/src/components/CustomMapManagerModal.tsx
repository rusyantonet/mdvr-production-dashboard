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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4">
      <div
        className="fixed inset-0"
        onClick={() => !uploading && onClose()}
        aria-hidden="true"
      />
      <div className="animate-modal-in relative z-10 w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-sky-500/15 text-sky-500 border border-sky-500/30 shrink-0">
              <Layers className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Custom GeoTIFF Map Layers · Akun <span className="text-sky-500">{userId}</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Layer yang diaktifkan otomatis terload setiap kali akun ini login ({activeCount}/{layers.length} aktif)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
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
            className={`rounded-xl border-2 border-dashed p-4 space-y-3 transition ${
              dragging
                ? 'border-sky-500 bg-sky-500/10'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-sky-500" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  {dragging ? 'Lepaskan file GeoTIFF di sini...' : 'Seret & Lepas atau Pilih File (.tif / .tiff / .geotiff)'}
                </span>
              </div>
              <span className="text-[10px] text-slate-500">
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
                  className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-sky-500/15 file:text-sky-600 dark:file:text-sky-300 hover:file:bg-sky-500/25 cursor-pointer"
                />
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={layerName}
                  disabled={uploading}
                  onChange={(e) => setLayerName(e.target.value)}
                  placeholder="Nama layer (mis. Pit Utara)"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  disabled={!selectedFile || uploading}
                  onClick={handleUpload}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-40 cursor-pointer"
                >
                  {uploading ? <InlineButtonLoader color="#ffffff" size="xs" /> : <Upload className="w-3.5 h-3.5" />}
                  Upload
                </button>
              </div>
            </div>

            {selectedFile && !uploading && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                File dipilih: <b className="text-slate-700 dark:text-slate-200">{selectedFile.name}</b> ({formatBytes(selectedFile.size)})
              </div>
            )}

            {uploadProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-sky-600 dark:text-sky-400 flex items-center gap-2">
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
                      className="text-[11px] text-rose-500 hover:underline font-semibold cursor-pointer"
                    >
                      Batalkan
                    </button>
                  )}
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-sky-500 transition-all duration-200"
                    style={{ width: `${uploadProgress.pct}%` }}
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                {errorMsg}
              </div>
            )}
            {successMsg && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}
          </div>

          {/* Layer List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Daftar Layer Akun Ini ({layers.length})
              </h4>
              <span className="text-[11px] text-slate-400">
                Layer bawah berada di urutan paling atas pada peta
              </span>
            </div>

            {layers.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-center space-y-1.5">
                <MapIcon className="w-7 h-7 text-slate-400 mx-auto" />
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Belum ada Custom Map untuk akun {userId}
                </div>
                <div className="text-[11px] text-slate-400">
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
                      className={`rounded-xl border p-3.5 transition ${
                        layer.enabled
                          ? 'bg-sky-50/50 dark:bg-sky-950/20 border-sky-300 dark:border-sky-500/40'
                          : 'bg-slate-50 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleLayer(layer)}
                            title={layer.enabled ? 'Nonaktifkan layer' : 'Aktifkan layer'}
                            className={`mt-0.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer shrink-0 ${
                              layer.enabled
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {layer.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            {layer.enabled ? 'ON' : 'OFF'}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {layer.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {layer.originalFilename}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono">
                                {formatBytes(layer.fileSize)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono">
                                {layer.width}×{layer.height} px
                              </span>
                              {layer.crs && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 font-mono">
                                  {layer.crs}
                                </span>
                              )}
                              {layer.isTiled && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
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
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 border border-sky-500/30 disabled:opacity-40 cursor-pointer"
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                            Zoom
                          </button>
                          <button
                            type="button"
                            disabled={busy || idx === 0}
                            onClick={() => handleMoveOrder(idx, -1)}
                            title="Turunkan urutan tumpukan"
                            className="p-1.5 rounded-lg bg-slate-200/60 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy || idx === layers.length - 1}
                            onClick={() => handleMoveOrder(idx, 1)}
                            title="Naikkan urutan tumpukan (tampil di atas)"
                            className="p-1.5 rounded-lg bg-slate-200/60 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteLayer(layer)}
                            title="Hapus layer"
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 border border-rose-500/20 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Opacity Slider */}
                      <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 flex items-center gap-3">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 w-16 shrink-0">
                          Opacity
                        </span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={layer.opacity}
                          onChange={(e) => handleOpacityChangeLocal(layer.id, Number(e.target.value))}
                          className="flex-1 accent-sky-500 cursor-pointer"
                        />
                        <span className="text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 w-10 text-right">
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
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            Tile peta di-cache otomatis di server sehingga akses berikutnya instan.
          </span>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white cursor-pointer disabled:opacity-40"
          >
            Selesai
          </button>
        </div>
      </div>

      {/* Custom Confirmation Modal (Pengganti window.confirm) */}
      {confirmDeleteLayer && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4">
          <div className="animate-modal-in w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <span className="p-2 rounded-xl bg-rose-500/15 text-rose-500 shrink-0">
                <Trash2 className="w-4 h-4" />
              </span>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Hapus Custom Map?
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Layer <b className="text-slate-800 dark:text-slate-200">{confirmDeleteLayer.name}</b> ({formatBytes(confirmDeleteLayer.fileSize)}) beserta cache tile-nya akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteLayer(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteLayerConfirmed}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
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
