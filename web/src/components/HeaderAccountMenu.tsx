import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  LogOut,
  Moon,
  Sun,
  User,
  Volume2,
  VolumeX,
  Webhook,
} from 'lucide-react';
import type { ShiftSettings } from '../types';
import { InlineButtonLoader } from './AppLoader';
import { formatTimezoneShort } from './ShiftSettingsModal';

export type AlertScope = 'high_plus' | 'critical_only' | 'all';

export const ALERT_SCOPE_META: Record<
  AlertScope,
  { short: string; label: string; dotClass: string; desc: string }
> = {
  critical_only: {
    short: 'Critical',
    label: 'Hanya Critical',
    dotClass: 'bg-critical',
    desc: 'Popup & suara khusus alarm Critical (Fatigue L1/L2, Kamera Tertutup/IR).',
  },
  high_plus: {
    short: 'Crit+High',
    label: 'Critical & High',
    dotClass: 'bg-high',
    desc: 'Popup & suara aktif untuk alarm Critical dan High (Medium/Low tetap masuk feed).',
  },
  all: {
    short: 'Semua',
    label: 'Semua Alarm',
    dotClass: 'bg-accent',
    desc: 'Popup & suara aktif untuk semua severity (Critical, High, Medium, Low).',
  },
};

const SCOPE_ORDER: AlertScope[] = ['critical_only', 'high_plus', 'all'];

interface HeaderAccountMenuProps {
  userId: string;
  soundEnabled: boolean;
  alertScope: AlertScope;
  darkMode: boolean;
  webhookActive: boolean;
  shiftSettings: ShiftSettings | null;
  loggingOut: boolean;
  onToggleSound: () => void;
  onChangeAlertScope: (scope: AlertScope) => void;
  onSetDarkMode: (dark: boolean) => void;
  onOpenShiftSettings: () => void;
  onOpenWebhook: () => void;
  onLogout: () => void;
}

export function HeaderAccountMenu({
  userId,
  soundEnabled,
  alertScope,
  darkMode,
  webhookActive,
  shiftSettings,
  loggingOut,
  onToggleSound,
  onChangeAlertScope,
  onSetDarkMode,
  onOpenShiftSettings,
  onOpenWebhook,
  onLogout,
}: HeaderAccountMenuProps) {
  const shiftBadgeLabel = shiftSettings
    ? `${String(shiftSettings.shiftDayStartHour).padStart(2, '0')}–${String(shiftSettings.shiftNightStartHour).padStart(2, '0')} ${formatTimezoneShort(shiftSettings.timezoneOffsetHours)}`
    : '06–18 WITA';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Menu akun ${userId} dan pengaturan dashboard`}
        title={`Akun ${userId} · Pengaturan & Keluar`}
        className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
          open
            ? 'bg-accent-soft border-accent-line text-accent ring-2 ring-accent/20'
            : 'bg-accent-soft/80 hover:bg-accent-soft border-accent-line text-accent'
        }`}
      >
        <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline max-w-[110px] truncate">{userId}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Menu akun dan pengaturan"
          className="animate-dropdown-in absolute right-0 mt-2 w-76 sm:w-80 rounded-modal bg-surface-elevated border border-line shadow-modal z-50 overflow-hidden"
        >
          {/* Header Akun */}
          <div className="px-4 py-3 bg-surface-subtle border-b border-line">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-accent-soft border border-accent-line text-accent flex items-center justify-center shrink-0">
                <User className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="text-sm font-extrabold text-ink truncate">{userId}</div>
            </div>
          </div>

          <div className="p-3.5 space-y-3.5">
            {/* Bagian 1: Notifikasi Popup & Suara */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-secondary">
                  <Bell className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  Popup &amp; Suara Alarm
                </span>
                <button
                  type="button"
                  onClick={onToggleSound}
                  aria-pressed={soundEnabled}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                    soundEnabled
                      ? 'bg-accent-soft border-accent-line text-accent'
                      : 'bg-surface-subtle border-line text-ink-muted hover:text-ink'
                  }`}
                >
                  {soundEnabled ? (
                    <>
                      <Volume2 className="w-3 h-3" aria-hidden="true" /> Suara ON
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-3 h-3" aria-hidden="true" /> Mute
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 rounded-control bg-surface-subtle border border-line">
                {SCOPE_ORDER.map((scope) => {
                  const meta = ALERT_SCOPE_META[scope];
                  const active = alertScope === scope;
                  return (
                    <button
                      key={scope}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeAlertScope(scope)}
                      className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-surface-elevated text-ink border border-line-strong shadow-card'
                          : 'text-ink-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`}
                        aria-hidden="true"
                      />
                      <span>{meta.short}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">
                {ALERT_SCOPE_META[alertScope].desc}
              </p>
            </div>

            {/* Bagian 2: Tema Tampilan */}
            <div className="pt-3 border-t border-line">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-ink-secondary">
                  Tema Tampilan
                </span>
                <div className="inline-flex items-center gap-1 p-0.5 rounded-control bg-surface-subtle border border-line">
                  <button
                    type="button"
                    aria-pressed={darkMode}
                    onClick={() => onSetDarkMode(true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                      darkMode
                        ? 'bg-surface-elevated text-accent border border-line shadow-card'
                        : 'text-ink-secondary hover:text-ink border border-transparent'
                    }`}
                  >
                    <Moon className="w-3 h-3" aria-hidden="true" /> Gelap
                  </button>
                  <button
                    type="button"
                    aria-pressed={!darkMode}
                    onClick={() => onSetDarkMode(false)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                      !darkMode
                        ? 'bg-surface-elevated text-accent border border-line shadow-card'
                        : 'text-ink-secondary hover:text-ink border border-transparent'
                    }`}
                  >
                    <Sun className="w-3 h-3" aria-hidden="true" /> Terang
                  </button>
                </div>
              </div>
            </div>

            {/* Bagian 3: Pengaturan Akun (Shift & Outbound Webhook) */}
            <div className="pt-3 border-t border-line space-y-2">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenShiftSettings();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-control bg-surface-subtle hover:bg-surface border border-line hover:border-accent-line transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                      shiftSettings?.isCustom
                        ? 'bg-accent-soft border-accent-line text-accent'
                        : 'bg-surface border-line text-ink-secondary'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-bold text-ink truncate">Konfigurasi Shift</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums border ${
                      shiftSettings?.isCustom
                        ? 'bg-accent-soft border-accent-line text-accent'
                        : 'bg-surface border-line text-ink-muted'
                    }`}
                  >
                    {shiftBadgeLabel}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenWebhook();
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-control bg-surface-subtle hover:bg-surface border border-line hover:border-accent-line transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                      webhookActive
                        ? 'bg-live-soft border-live-line text-live'
                        : 'bg-surface border-line text-ink-secondary'
                    }`}
                  >
                    <Webhook className="w-3.5 h-3.5" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-bold text-ink truncate">Outbound Webhook</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      webhookActive
                        ? 'bg-live-soft border-live-line text-live'
                        : 'bg-surface border-line text-ink-muted'
                    }`}
                  >
                    {webhookActive ? 'Aktif' : 'Off'}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                </div>
              </button>
            </div>
          </div>

          {/* Footer: Keluar / Ganti Akun */}
          <div className="px-3.5 py-2.5 bg-surface-subtle border-t border-line">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              disabled={loggingOut}
              aria-busy={loggingOut}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-control bg-critical-soft hover:brightness-110 border border-critical-line text-xs font-bold text-critical transition-colors cursor-pointer disabled:opacity-50"
            >
              {loggingOut ? (
                <InlineButtonLoader color="#fb7185" size="xs" />
              ) : (
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Keluar</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
