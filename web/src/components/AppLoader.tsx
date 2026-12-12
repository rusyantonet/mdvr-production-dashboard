import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Commet, FourSquare, OrbitProgress, ThreeDot } from 'react-loading-indicators';
import { BrandPendulumLoader } from './BrandPendulumLoader';

export type AppLoaderVariant = 'orbit' | 'dots' | 'commet' | 'squares';
export type AppLoaderSize = 'xs' | 'sm' | 'md' | 'lg';

interface AppLoaderProps {
  variant?: AppLoaderVariant;
  size?: AppLoaderSize;
  color?: string | string[];
  label?: string;
  sublabel?: string;
  layout?: 'row' | 'col';
  className?: string;
  labelClassName?: string;
}

const BRAND_PALETTE = ['#0ea5e9', '#38bdf8', '#10b981', '#0284c7'];

const ORBIT_FONT_SIZE: Record<AppLoaderSize, string> = {
  xs: '3.2px',  // ~16px
  sm: '4.8px',  // ~24px
  md: '7px',    // ~35px
  lg: '9.5px',  // ~48px
};

const DOTS_FONT_SIZE: Record<AppLoaderSize, string> = {
  xs: '3.8px',  // ~17px wide
  sm: '5px',    // ~22px wide
  md: '6.5px',  // ~29px wide
  lg: '8.5px',  // ~37px wide
};

const COMMET_FONT_SIZE: Record<AppLoaderSize, string> = {
  xs: '3.2px',
  sm: '5px',
  md: '7px',
  lg: '9px',
};

const SQUARES_FONT_SIZE: Record<AppLoaderSize, string> = {
  xs: '3.2px',
  sm: '4.8px',
  md: '7px',
  lg: '9px',
};

export const AppLoader: React.FC<AppLoaderProps> = ({
  variant = 'orbit',
  size = 'md',
  color,
  label,
  sublabel,
  layout = 'col',
  className = '',
  labelClassName = '',
}) => {
  const renderIndicator = () => {
    switch (variant) {
      case 'dots':
        return (
          <ThreeDot
            variant="pulsate"
            color={color ?? '#38bdf8'}
            style={{ fontSize: DOTS_FONT_SIZE[size], lineHeight: 1 }}
            speedPlus={1}
          />
        );
      case 'commet':
        return (
          <Commet
            color={color ?? BRAND_PALETTE}
            style={{ fontSize: COMMET_FONT_SIZE[size], lineHeight: 1 }}
            speedPlus={0}
          />
        );
      case 'squares':
        return (
          <FourSquare
            color={color ?? BRAND_PALETTE}
            style={{ fontSize: SQUARES_FONT_SIZE[size], lineHeight: 1 }}
            speedPlus={0}
          />
        );
      case 'orbit':
      default:
        return (
          <OrbitProgress
            variant="track-disc"
            dense={size === 'xs' || size === 'sm'}
            color={color ?? BRAND_PALETTE}
            style={{ fontSize: ORBIT_FONT_SIZE[size], lineHeight: 1 }}
            speedPlus={1}
          />
        );
    }
  };

  if (!label && !sublabel) {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 leading-none ${className}`}>
        {renderIndicator()}
      </span>
    );
  }

  return (
    <div
      className={`inline-flex items-center justify-center ${
        layout === 'row' ? 'flex-row gap-2.5' : 'flex-col gap-2.5 text-center'
      } ${className}`}
    >
      <span className="inline-flex items-center justify-center shrink-0 leading-none">
        {renderIndicator()}
      </span>
      <div className={layout === 'row' ? 'text-left' : 'text-center'}>
        {label && (
          <p className={`text-xs font-medium text-slate-300 ${labelClassName}`}>{label}</p>
        )}
        {sublabel && <p className="text-[11px] text-slate-500 mt-0.5">{sublabel}</p>}
      </div>
    </div>
  );
};

export const InlineButtonLoader: React.FC<{ color?: string; size?: 'xs' | 'sm' }> = ({
  color = '#ffffff',
  size = 'sm',
}) => (
  <span className="inline-flex items-center justify-center shrink-0 leading-none h-4">
    <ThreeDot
      variant="pulsate"
      color={color}
      style={{ fontSize: size === 'xs' ? '3.8px' : '4.8px', lineHeight: 1 }}
      speedPlus={1}
    />
  </span>
);

interface FullScreenLoaderProps {
  open: boolean;
  label?: string;
  sublabel?: string;
  variant?: AppLoaderVariant;
  progressPct?: number | null;
  actionLabel?: string;
  onAction?: () => void;
  minDurationMs?: number;
}

export const FullScreenLoader: React.FC<FullScreenLoaderProps> = ({
  open,
  label = 'Memuat data...',
  sublabel,
  progressPct,
  actionLabel,
  onAction,
  minDurationMs = 260,
}) => {
  const [visible, setVisible] = useState(open);
  const openedAtRef = useRef<number>(open ? Date.now() : 0);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (open) {
      if (!visible) {
        openedAtRef.current = Date.now();
        setVisible(true);
      }
      return;
    }
    if (!visible) return;
    const elapsed = Date.now() - openedAtRef.current;
    const remaining = Math.max(0, minDurationMs - elapsed);
    if (remaining === 0) {
      setVisible(false);
    } else {
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setVisible(false);
      }, remaining);
    }
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [open, visible, minDurationMs]);

  const shouldRender = open || visible;

  useEffect(() => {
    if (!shouldRender || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [shouldRender]);

  if (!shouldRender || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        margin: 0,
        zIndex: 9999,
      }}
      className="no-print flex items-center justify-center bg-slate-950/75 dark:bg-slate-950/85 backdrop-blur-md p-6"
    >
      <div className="w-full max-w-md flex flex-col items-center text-center gap-2 px-4">
        <BrandPendulumLoader className="w-[min(82vw,360px)]" />

        <div className="space-y-1">
          <p className="text-sm sm:text-base font-bold text-white tracking-tight drop-shadow-sm">
            {label}
          </p>
          {sublabel && (
            <p className="text-xs text-slate-300 leading-relaxed max-w-sm">
              {sublabel}
            </p>
          )}
        </div>

        {typeof progressPct === 'number' && Number.isFinite(progressPct) && (
          <div className="w-full max-w-xs space-y-1.5">
            <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-200"
                style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
              />
            </div>
            <div className="text-[11px] font-mono font-semibold text-sky-300 tabular-nums">
              {Math.round(progressPct)}%
            </div>
          </div>
        )}

        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-400/40 transition cursor-pointer"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};
