import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Code2,
  History,
  KeyRound,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { WebhookDeliveryLog, WebhookSettings, WebhookTestResult } from '../types';
import { formatDateTime } from '../utils/format';
import { AppLoader, InlineButtonLoader } from './AppLoader';

interface WebhookSettingsModalProps {
  open: boolean;
  userId: string;
  onClose: () => void;
  onStatusChanged?: (enabled: boolean) => void;
}

interface HeaderRow {
  key: string;
  value: string;
}

const SAMPLE_PAYLOAD_PREVIEW = `{
  "event": "alarm.triggered",
  "deliveryId": "whd_a1b2c3d4e5f6",
  "source": "MineSafeDrive",
  "triggerReasons": ["critical"],
  "alarm": {
    "eventCode": 657,
    "eventName": "Fatigue Driving",
    "category": "DMS",
    "severity": "critical",
    "trackerName": "DT-042",
    "imei": "867934089103115",
    "speedKmh": 48,
    "googleMapsUrl": "https://www.google.com/maps?q=-2.2083,115.4628",
    "fatigueEscalation": { "active": true, "count": 2, "windowMinutes": 30 }
  },
  "media": {
    "hasSnapshot": true,
    "fileName": "snapshot.jpg",
    "mimeType": "image/jpeg",
    "snapshotBase64": "<base64 JPEG siap kirim ke WAHA /api/sendImage>"
  },
  "message": {
    "title": "[CRITICAL] MineSafeDrive Alert — DT-042",
    "text": "*[CRITICAL] MineSafeDrive Alert — DT-042*\\n• *Event:* Fatigue Driving..."
  }
}`;

export function WebhookSettingsModal({
  open,
  userId,
  onClose,
  onStatusChanged,
}: WebhookSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'config' | 'logs'>('config');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [settings, setSettings] = useState<WebhookSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [url, setUrl] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [notifyCritical, setNotifyCritical] = useState(true);
  const [notifyOverspeed, setNotifyOverspeed] = useState(true);
  const [notifyFatigueEscalation, setNotifyFatigueEscalation] = useState(true);
  const [includeSnapshot, setIncludeSnapshot] = useState(true);
  const [cooldownSec, setCooldownSec] = useState(300);
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>([]);
  const [showSample, setShowSample] = useState(false);

  const [testResult, setTestResult] = useState<WebhookTestResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<WebhookDeliveryLog[]>([]);

  const hydrateFromSettings = useCallback((s: WebhookSettings) => {
    setSettings(s);
    setEnabled(s.enabled);
    setUrl(s.url);
    setSecretInput('');
    setClearSecret(false);
    setNotifyCritical(s.notifyCritical);
    setNotifyOverspeed(s.notifyOverspeed);
    setNotifyFatigueEscalation(s.notifyFatigueEscalation);
    setIncludeSnapshot(s.includeSnapshot);
    setCooldownSec(s.cooldownSec);
    const rows = Object.entries(s.customHeaders || {}).map(([key, value]) => ({ key, value }));
    setHeaderRows(rows);
  }, []);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getWebhookSettings();
      hydrateFromSettings(res.data);
      onStatusChanged?.(res.data.enabled && Boolean(res.data.url));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat pengaturan webhook.');
    } finally {
      setLoading(false);
    }
  }, [hydrateFromSettings, onStatusChanged]);

  const fetchLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await api.getWebhookLogs(80);
      setLogs(res.data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memuat riwayat pengiriman webhook.');
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setErrorMsg(null);
    fetchSettings();
    fetchLogs();
  }, [open, fetchSettings, fetchLogs]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !testing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, testing, onClose]);

  if (!open) return null;

  const buildCustomHeadersMap = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const row of headerRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (k && v) out[k] = v;
    }
    return out;
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await api.saveWebhookSettings({
        enabled,
        url: url.trim(),
        secret: secretInput.trim() || undefined,
        clearSecret,
        notifyCritical,
        notifyOverspeed,
        notifyFatigueEscalation,
        includeSnapshot,
        cooldownSec,
        customHeaders: buildCustomHeadersMap(),
      });
      hydrateFromSettings(res.data);
      onStatusChanged?.(res.data.enabled && Boolean(res.data.url));
      toast.success('Pengaturan Outbound Webhook tersimpan.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan webhook.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (!url.trim()) {
      setErrorMsg('Isi URL Webhook terlebih dahulu sebelum mengirim tes.');
      return;
    }
    setTesting(true);
    setErrorMsg(null);
    setTestResult(null);
    try {
      const res = await api.testWebhook({
        url: url.trim(),
        secret: secretInput.trim() || undefined,
        clearSecret,
        customHeaders: buildCustomHeadersMap(),
      });
      setTestResult(res.data);
      toast.success(`Tes webhook berhasil (HTTP ${res.data.httpStatus} · ${res.data.durationMs}ms).`);
      fetchLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pengiriman tes webhook gagal.';
      setErrorMsg(msg);
      toast.error(msg);
      fetchLogs();
    } finally {
      setTesting(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await api.clearWebhookLogs();
      setLogs([]);
      toast.success('Riwayat log webhook dibersihkan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus log.');
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pengaturan Outbound Webhook"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-scrim backdrop-blur-xs p-3 sm:p-5"
    >
      <div
        className="fixed inset-0"
        onClick={() => !saving && !testing && onClose()}
        aria-hidden="true"
      />
      <div className="animate-modal-in relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col rounded-modal bg-surface border border-line shadow-modal overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-control bg-accent-soft text-accent border border-accent-line shrink-0">
              <Webhook className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink truncate">
                Outbound Webhook Alert · Akun <span className="text-accent">{userId}</span>
              </h3>
              <p className="text-[11px] text-ink-secondary">
                Kirim JSON alarm real-time ke n8n / Make / Webhook Custom (lalu teruskan ke WAHA / WhatsApp)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving || testing}
            onClick={onClose}
            aria-label="Tutup pengaturan webhook"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="px-5 py-2.5 bg-surface-subtle border-b border-line flex items-center justify-between gap-2 flex-wrap">
          <div
            role="tablist"
            aria-label="Bagian pengaturan webhook"
            className="inline-flex items-center gap-1 rounded-lg bg-surface p-0.5 border border-line text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'config'}
              onClick={() => setActiveTab('config')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                activeTab === 'config'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              Konfigurasi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'logs'}
              onClick={() => {
                setActiveTab('logs');
                fetchLogs();
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                activeTab === 'logs'
                  ? 'bg-surface-elevated text-accent shadow-card border border-line/70'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Log Pengiriman
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-surface-subtle border border-line text-ink-secondary">
                {logs.length}
              </span>
            </button>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
              enabled && url.trim()
                ? 'bg-live-soft text-live border-live-line'
                : 'bg-surface text-ink-muted border-line'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                enabled && url.trim() ? 'bg-live msd-dot-live' : 'bg-ink-muted/60'
              }`}
              aria-hidden="true"
            />
            {enabled && url.trim() ? 'WEBHOOK AKTIF' : 'NONAKTIF'}
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-12 flex justify-center">
              <AppLoader variant="orbit" size="sm" label="Memuat konfigurasi webhook..." />
            </div>
          ) : activeTab === 'config' ? (
            <>
              {/* Master Toggle */}
              <label className="flex items-center justify-between gap-3 p-3.5 rounded-control bg-surface-subtle border border-line cursor-pointer">
                <div>
                  <div className="text-xs font-bold text-ink">
                    Aktifkan Pengiriman Outbound Webhook
                  </div>
                  <div className="text-[11px] text-ink-secondary mt-0.5">
                    Otomatis mengirim HTTP POST JSON ke URL tujuan setiap alarm baru yang lolos filter di bawah ini.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 rounded accent-sky-600 cursor-pointer shrink-0"
                />
              </label>

              {/* Target URL */}
              <div className="space-y-1.5">
                <label
                  htmlFor="msd-webhook-url"
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  Target Webhook URL (n8n / Make / Custom Endpoint)
                </label>
                <input
                  id="msd-webhook-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://n8n.domain-anda.com/webhook/minesafedrive-alert"
                  className="w-full px-3 py-2 rounded-control text-xs font-mono bg-surface-subtle border border-line text-ink placeholder:text-ink-muted focus:border-accent-line"
                />
                <p className="text-[11px] text-ink-muted">
                  Mendukung HTTPS publik maupun URL n8n lokal (mis. <code className="font-mono">http://127.0.0.1:5678/webhook/...</code>).
                </p>
              </div>

              {/* Trigger Filters */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-ink-secondary">
                  Event Pemicu Webhook
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="flex items-start gap-2.5 p-3 rounded-control bg-surface-subtle border border-line cursor-pointer hover:border-line-strong transition-colors">
                    <input
                      type="checkbox"
                      checked={notifyCritical}
                      onChange={(e) => setNotifyCritical(e.target.checked)}
                      className="mt-0.5 rounded accent-rose-600 cursor-pointer"
                    />
                    <div>
                      <div className="text-xs font-bold text-critical">Critical Alarm</div>
                      <div className="text-[10px] text-ink-muted">Fatigue, microsleep, collision, dsb.</div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-control bg-surface-subtle border border-line cursor-pointer hover:border-line-strong transition-colors">
                    <input
                      type="checkbox"
                      checked={notifyOverspeed}
                      onChange={(e) => setNotifyOverspeed(e.target.checked)}
                      className="mt-0.5 rounded accent-sky-600 cursor-pointer"
                    />
                    <div>
                      <div className="text-xs font-bold text-accent">Overspeed (#19)</div>
                      <div className="text-[10px] text-ink-muted">Semua pelanggaran batas kecepatan</div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-control bg-surface-subtle border border-line cursor-pointer hover:border-line-strong transition-colors">
                    <input
                      type="checkbox"
                      checked={notifyFatigueEscalation}
                      onChange={(e) => setNotifyFatigueEscalation(e.target.checked)}
                      className="mt-0.5 rounded accent-amber-600 cursor-pointer"
                    />
                    <div>
                      <div className="text-xs font-bold text-warning">Fatigue Escalation</div>
                      <div className="text-[10px] text-ink-muted">#657/#673 ≥ 2x dalam 30 menit</div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Snapshot & Cooldown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-control bg-surface-subtle border border-line cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSnapshot}
                    onChange={(e) => setIncludeSnapshot(e.target.checked)}
                    className="mt-0.5 rounded accent-emerald-600 cursor-pointer"
                  />
                  <div>
                    <div className="text-xs font-bold text-ink">Sertakan Foto Snapshot (Base64)</div>
                    <div className="text-[10px] text-ink-muted mt-0.5">
                      Menunggu maks. 8 detik agar foto siap, lalu melampirkan <code className="font-mono">media.snapshotBase64</code> siap pakai untuk WAHA <code className="font-mono">/api/sendImage</code>.
                    </div>
                  </div>
                </label>

                <div className="p-3 rounded-control bg-surface-subtle border border-line space-y-1.5">
                  <label
                    htmlFor="msd-webhook-cooldown"
                    className="flex items-center gap-1.5 text-xs font-bold text-ink"
                  >
                    <Clock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    Cooldown Anti-Spam (detik)
                  </label>
                  <input
                    id="msd-webhook-cooldown"
                    type="number"
                    min={0}
                    max={86400}
                    step={30}
                    value={cooldownSec}
                    onChange={(e) => setCooldownSec(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums bg-surface border border-line text-ink"
                  />
                  <div className="text-[10px] text-ink-muted">
                    Jeda per (unit + jenis alarm). Default 300 dtk (5 menit). Isi 0 tanpa jeda.
                  </div>
                </div>
              </div>

              {/* HMAC Secret */}
              <div className="p-3.5 rounded-control bg-surface-subtle border border-line space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="msd-webhook-secret"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-ink"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    Signing Secret HMAC-SHA256 (Opsional)
                  </label>
                  {settings?.hasSecret && !clearSecret && (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-live">
                      <ShieldCheck className="w-3 h-3" aria-hidden="true" /> Secret tersimpan
                      <button
                        type="button"
                        onClick={() => setClearSecret(true)}
                        className="text-critical hover:underline ml-1 cursor-pointer"
                      >
                        Hapus Secret
                      </button>
                    </span>
                  )}
                  {clearSecret && (
                    <span className="text-[10px] font-semibold text-warning">
                      Secret akan dihapus saat disimpan
                    </span>
                  )}
                </div>
                <input
                  id="msd-webhook-secret"
                  type="password"
                  value={secretInput}
                  onChange={(e) => {
                    setSecretInput(e.target.value);
                    if (e.target.value) setClearSecret(false);
                  }}
                  placeholder={
                    settings?.hasSecret && !clearSecret
                      ? '•••••••• (kosongkan jika tidak ingin mengubah)'
                      : 'Opsional: isi rahasia untuk header X-MineSafeDrive-Signature'
                  }
                  className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-surface border border-line text-ink placeholder:text-ink-muted"
                />
              </div>

              {/* Optional Custom Headers (e.g., n8n Header Auth) */}
              <div className="p-3.5 rounded-control bg-surface-subtle border border-line space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-ink">
                      Custom HTTP Headers (Opsional)
                    </div>
                    <div className="text-[10px] text-ink-muted">
                      Cocok untuk Header Auth di n8n / Make (mis. <code className="font-mono">X-Webhook-Token</code> atau <code className="font-mono">Authorization</code>).
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHeaderRows((prev) => [...prev, { key: '', value: '' }])}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-accent-soft text-accent border border-accent-line hover:bg-accent-solid hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" /> Header
                  </button>
                </div>
                {headerRows.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {headerRows.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) =>
                            setHeaderRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                            )
                          }
                          placeholder="Nama Header"
                          className="w-2/5 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-surface border border-line text-ink"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) =>
                            setHeaderRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                            )
                          }
                          placeholder="Nilai Header"
                          className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-surface border border-line text-ink"
                        />
                        <button
                          type="button"
                          onClick={() => setHeaderRows((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="Hapus header"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-critical hover:bg-critical-soft transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sample JSON Payload Reference */}
              <div className="rounded-control bg-surface-subtle border border-line overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSample((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-ink hover:bg-surface transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    Lihat Contoh Payload JSON (n8n → WAHA)
                  </span>
                  <span className="text-[11px] text-accent">
                    {showSample ? 'Sembunyikan' : 'Tampilkan'}
                  </span>
                </button>
                {showSample && (
                  <pre className="px-3.5 py-3 border-t border-line text-[10px] font-mono text-ink-secondary overflow-x-auto leading-relaxed bg-canvas">
                    {SAMPLE_PAYLOAD_PREVIEW}
                  </pre>
                )}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-control bg-critical-soft border border-critical-line px-3.5 py-2.5 text-xs text-critical flex items-start gap-2"
                >
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {testResult && (
                <div
                  className={`rounded-control px-3.5 py-2.5 text-xs border flex items-start gap-2 ${
                    testResult.ok
                      ? 'bg-live-soft border-live-line text-live'
                      : 'bg-critical-soft border-critical-line text-critical'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold">
                      {testResult.ok
                        ? `Tes Webhook Terkirim (HTTP ${testResult.httpStatus} · ${testResult.durationMs}ms)`
                        : `Tes Webhook Gagal (${testResult.errorMessage})`}
                    </div>
                    <div className="text-[11px] font-mono opacity-85 truncate">
                      ID: {testResult.deliveryId} · Target: {testResult.targetUrl}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Tab Riwayat Log Pengiriman */
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-ink-secondary">
                  Menampilkan riwayat pengiriman webhook terbaru (maks. 200 log per akun).
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loadingLogs}
                    onClick={fetchLogs}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-subtle border border-line text-ink hover:border-line-strong cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Muat Ulang
                  </button>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearLogs}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-critical-soft text-critical border border-critical-line hover:bg-critical-solid hover:text-white transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Bersihkan
                    </button>
                  )}
                </div>
              </div>

              {logs.length === 0 ? (
                <div className="rounded-control border border-line bg-surface-subtle p-10 text-center text-xs text-ink-muted">
                  Belum ada riwayat pengiriman webhook untuk akun ini.
                </div>
              ) : (
                <div className="rounded-control border border-line overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-subtle text-ink-muted uppercase text-[10px] border-b border-line">
                        <tr>
                          <th className="px-3 py-2.5">Waktu</th>
                          <th className="px-3 py-2.5">Event / Unit</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5 text-right">HTTP / Durasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/80">
                        {logs.map((log) => (
                          <tr key={log.id} className="hover:bg-surface-subtle transition-colors">
                            <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap text-[11px] text-ink-secondary">
                              {formatDateTime(log.createdAt)}
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-semibold text-ink">
                                {log.trackerName || '-'}{' '}
                                <span className="font-normal text-ink-secondary">· {log.eventName}</span>
                              </div>
                              <div className="text-[10px] font-mono text-ink-muted truncate max-w-[260px]">
                                {log.id} · {log.eventType}
                              </div>
                              {log.errorMessage && (
                                <div className="text-[10px] text-critical mt-0.5 break-words">
                                  {log.errorMessage}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border ${
                                  log.status === 'sent'
                                    ? 'bg-live-soft text-live border-live-line'
                                    : log.status === 'skipped_cooldown'
                                      ? 'bg-warning-soft text-warning border-warning-line'
                                      : 'bg-critical-soft text-critical border-critical-line'
                                }`}
                              >
                                {log.status === 'sent'
                                  ? 'TERKIRIM'
                                  : log.status === 'skipped_cooldown'
                                    ? 'COOLDOWN'
                                    : 'GAGAL'}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[11px] text-ink-secondary">
                              <div>{log.httpStatus !== null ? `HTTP ${log.httpStatus}` : '-'}</div>
                              <div className="text-[10px] text-ink-muted">
                                {log.durationMs}ms ({log.attempts}x)
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-line bg-surface-subtle flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            disabled={loading || saving || testing || !url.trim()}
            onClick={handleSendTest}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line hover:border-accent-line text-accent disabled:opacity-40 transition-colors cursor-pointer"
          >
            {testing ? (
              <InlineButtonLoader color="#0ea5e9" size="xs" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {testing ? 'Mengirim Tes...' : 'Kirim Tes Webhook'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || testing}
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line text-ink-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer disabled:opacity-40"
            >
              Tutup
            </button>
            {activeTab === 'config' && (
              <button
                type="button"
                disabled={loading || saving || testing}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card disabled:opacity-40 transition-colors cursor-pointer"
              >
                {saving && <InlineButtonLoader color="#ffffff" size="xs" />}
                {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
