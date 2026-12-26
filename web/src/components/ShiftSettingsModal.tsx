import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Clock, Moon, RotateCcw, Save, Sun, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { ShiftSettings } from '../types';
import { InlineButtonLoader } from './AppLoader';
import { SelectDropdown, type SelectOption } from './SelectDropdown';

interface ShiftSettingsModalProps {
  open: boolean;
  userId: string;
  initialSettings: ShiftSettings | null;
  onClose: () => void;
  onSaved: (settings: ShiftSettings) => void;
}

const TIMEZONE_PRESETS = [
  { offset: 7, code: 'WIB', utc: 'UTC+7', desc: 'Sumatra, Jawa, Kalbar, Kalteng' },
  { offset: 8, code: 'WITA', utc: 'UTC+8', desc: 'Kalsel, Kaltim, Kaltara, Sulawesi, Bali, NTB' },
  { offset: 9, code: 'WIT', utc: 'UTC+9', desc: 'Maluku, Papua' },
] as const;

const HOUR_OPTIONS: SelectOption[] = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')}:00`,
}));

function padHour(h: number): string {
  return `${String(h).padStart(2, '0')}:00`;
}

export function formatTimezoneShort(offsetHours: number): string {
  if (offsetHours === 7) return 'WIB';
  if (offsetHours === 8) return 'WITA';
  if (offsetHours === 9) return 'WIT';
  return offsetHours >= 0 ? `UTC+${offsetHours}` : `UTC${offsetHours}`;
}

function isHourInDayShift(hour: number, dayStart: number, nightStart: number): boolean {
  if (dayStart < nightStart) {
    return hour >= dayStart && hour < nightStart;
  }
  return hour >= dayStart || hour < nightStart;
}

export function ShiftSettingsModal({
  open,
  userId,
  initialSettings,
  onClose,
  onSaved,
}: ShiftSettingsModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loadedSettings, setLoadedSettings] = useState<ShiftSettings | null>(initialSettings);

  const [timezoneOffsetHours, setTimezoneOffsetHours] = useState<number>(
    initialSettings?.timezoneOffsetHours ?? 8
  );
  const [shiftDayStartHour, setShiftDayStartHour] = useState<number>(
    initialSettings?.shiftDayStartHour ?? 6
  );
  const [shiftNightStartHour, setShiftNightStartHour] = useState<number>(
    initialSettings?.shiftNightStartHour ?? 18
  );

  // Sync draft saat modal dibuka & ambil versi terbaru dari server
  useEffect(() => {
    if (!open) return;
    if (initialSettings) {
      setLoadedSettings(initialSettings);
      setTimezoneOffsetHours(initialSettings.timezoneOffsetHours);
      setShiftDayStartHour(initialSettings.shiftDayStartHour);
      setShiftNightStartHour(initialSettings.shiftNightStartHour);
    }
    let active = true;
    setLoading(true);
    api
      .getShiftSettings()
      .then((res) => {
        if (!active) return;
        setLoadedSettings(res.data);
        setTimezoneOffsetHours(res.data.timezoneOffsetHours);
        setShiftDayStartHour(res.data.shiftDayStartHour);
        setShiftNightStartHour(res.data.shiftNightStartHour);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, initialSettings]);

  // Escape untuk menutup modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !resetting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, resetting, onClose]);

  const sameHourError = shiftDayStartHour === shiftNightStartHour;
  const dayDurationHours = useMemo(() => {
    if (sameHourError) return 0;
    return (shiftNightStartHour - shiftDayStartHour + 24) % 24;
  }, [shiftDayStartHour, shiftNightStartHour, sameHourError]);
  const nightDurationHours = sameHourError ? 0 : 24 - dayDurationHours;

  const isDirty = Boolean(
    loadedSettings &&
      (loadedSettings.timezoneOffsetHours !== timezoneOffsetHours ||
        loadedSettings.shiftDayStartHour !== shiftDayStartHour ||
        loadedSettings.shiftNightStartHour !== shiftNightStartHour)
  );

  const handleSave = async () => {
    if (sameHourError || saving || resetting) return;
    setSaving(true);
    try {
      const res = await api.saveShiftSettings({
        timezoneOffsetHours,
        shiftDayStartHour,
        shiftNightStartHour,
      });
      setLoadedSettings(res.data);
      onSaved(res.data);
      toast.success(
        `Konfigurasi shift disimpan (${padHour(res.data.shiftDayStartHour)}–${padHour(res.data.shiftNightStartHour)} ${formatTimezoneShort(res.data.timezoneOffsetHours)}).`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi shift.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (saving || resetting) return;
    setResetting(true);
    try {
      const res = await api.resetShiftSettings();
      setLoadedSettings(res.data);
      setTimezoneOffsetHours(res.data.timezoneOffsetHours);
      setShiftDayStartHour(res.data.shiftDayStartHour);
      setShiftNightStartHour(res.data.shiftNightStartHour);
      onSaved(res.data);
      toast.success(
        `Konfigurasi shift dikembalikan ke default (${padHour(res.data.shiftDayStartHour)}–${padHour(res.data.shiftNightStartHour)} ${formatTimezoneShort(res.data.timezoneOffsetHours)}).`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mereset konfigurasi shift.');
    } finally {
      setResetting(false);
    }
  };

  if (!open) return null;

  const tzShort = formatTimezoneShort(timezoneOffsetHours);

  const content = (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shift-settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving && !resetting) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-modal bg-surface-elevated border border-line shadow-modal overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 bg-surface-subtle border-b border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-control bg-accent-soft border border-accent-line text-accent flex items-center justify-center shrink-0">
              <Clock className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="shift-settings-title" className="text-sm font-extrabold text-ink truncate">
                Konfigurasi Shift Operasional
              </h2>
              <p className="text-[11px] text-ink-secondary truncate">
                Akun <b className="text-ink">{userId}</b> · Berlaku untuk Analitik Jam Rawan DMS &amp; Shortcut Shift
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || resetting}
            aria-label="Tutup konfigurasi shift"
            className="p-1.5 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface border border-transparent hover:border-line transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {/* 1. Zona Waktu Operasional */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-ink">Zona Waktu Operasional</label>
              {loadedSettings?.isCustom && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-accent-soft text-accent border border-accent-line">
                  Custom Akun
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {TIMEZONE_PRESETS.map((tz) => {
                const active = timezoneOffsetHours === tz.offset;
                return (
                  <button
                    key={tz.code}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTimezoneOffsetHours(tz.offset)}
                    title={tz.desc}
                    className={`px-3 py-2.5 rounded-control border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-accent-soft border-accent-line text-accent ring-2 ring-accent/15'
                        : 'bg-surface-subtle border-line text-ink hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold">{tz.code}</span>
                      <span className="text-[10px] font-mono tabular-nums opacity-80">{tz.utc}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-ink-muted truncate">{tz.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Jam Pergantian Shift Siang & Shift Malam */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Sun className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                Mulai Shift Siang
              </label>
              <SelectDropdown
                value={String(shiftDayStartHour)}
                onChange={(val) => setShiftDayStartHour(Number(val))}
                options={HOUR_OPTIONS}
                searchable={false}
                variant="surface"
                mono
                menuMinWidth={140}
                ariaLabel="Jam Mulai Shift Siang"
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Moon className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-300" aria-hidden="true" />
                Mulai Shift Malam
              </label>
              <SelectDropdown
                value={String(shiftNightStartHour)}
                onChange={(val) => setShiftNightStartHour(Number(val))}
                options={HOUR_OPTIONS}
                searchable={false}
                variant="surface"
                mono
                menuMinWidth={140}
                ariaLabel="Jam Mulai Shift Malam"
                className="w-full"
              />
            </div>
          </div>

          {/* Validasi Error */}
          {sameHourError && (
            <div
              role="alert"
              className="flex items-center gap-2 px-3 py-2.5 rounded-control bg-critical-soft border border-critical-line text-critical text-xs font-medium"
            >
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Jam mulai Shift Siang dan Shift Malam tidak boleh sama.</span>
            </div>
          )}

          {/* 3. Live Preview Pembagian 24 Jam */}
          {!sameHourError && (
            <div className="rounded-control bg-surface-subtle border border-line p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-ink-secondary">
                <span>Pratinjau Jadwal 24 Jam</span>
                <span className="font-mono text-ink-muted">{tzShort}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-warning-soft/80 border border-warning-line text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-warning whitespace-nowrap shrink-0">
                    <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Shift Siang
                  </span>
                  <span className="font-mono font-semibold text-ink tabular-nums whitespace-nowrap text-[11px]">
                    {padHour(shiftDayStartHour)}–{padHour(shiftNightStartHour)}{' '}
                    <span className="text-[10px] text-ink-muted">({dayDurationHours}j)</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap shrink-0">
                    <Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Shift Malam
                  </span>
                  <span className="font-mono font-semibold text-ink tabular-nums whitespace-nowrap text-[11px]">
                    {padHour(shiftNightStartHour)}–{padHour(shiftDayStartHour)}{' '}
                    <span className="text-[10px] text-ink-muted">({nightDurationHours}j)</span>
                  </span>
                </div>
              </div>

              {/* 24-hour visual bar */}
              <div className="space-y-1">
                <div className="grid grid-cols-24 gap-0.5 h-2.5 rounded-full overflow-hidden">
                  {Array.from({ length: 24 }, (_, h) => {
                    const isDay = isHourInDayShift(h, shiftDayStartHour, shiftNightStartHour);
                    return (
                      <div
                        key={h}
                        title={`${padHour(h)} · ${isDay ? 'Shift Siang' : 'Shift Malam'}`}
                        className={isDay ? 'bg-amber-400 dark:bg-amber-500' : 'bg-indigo-500/80'}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-ink-muted">
                  <span>00:00</span>
                  <span>06:00</span>
                  <span>12:00</span>
                  <span>18:00</span>
                  <span>24:00</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-surface-subtle border-t border-line flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleReset}
            disabled={loading || saving || resetting || (!loadedSettings?.isCustom && !isDirty)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-control text-xs font-semibold text-ink-secondary hover:text-ink hover:bg-surface border border-line transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {resetting ? (
              <InlineButtonLoader size="xs" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Reset Default
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving || resetting}
              className="px-3.5 py-2 rounded-control text-xs font-semibold text-ink-secondary hover:text-ink bg-surface border border-line hover:border-line-strong transition-colors cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={loading || saving || resetting || sameHourError}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-control text-xs font-bold bg-accent-solid hover:bg-accent-hover text-white shadow-card transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? (
                <InlineButtonLoader color="#ffffff" size="xs" />
              ) : (
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Simpan Shift
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
