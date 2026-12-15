import { Crosshair, Eye, EyeOff, Layers, MapPin } from 'lucide-react';
import type { AlarmRecord, CustomMapBounds, CustomMapLayer, FleetDevice } from '../../types';
import { FleetMap } from '../FleetMap';

interface LiveMapCardProps {
  devices: FleetDevice[];
  focusedAlarm: AlarmRecord | null;
  selectedImei: string | null;
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  customMaps: CustomMapLayer[];
  activeCustomMapsCount: number;
  focusLayerBounds: { bounds: CustomMapBounds; ts: number } | null;
  togglingMapId: string | null;
  onResetFocusedAlarm: () => void;
  onOpenMapManager: () => void;
  onQuickToggleCustomMap: (layer: CustomMapLayer) => void;
  onFocusCustomMap: (layer: CustomMapLayer) => void;
}

export function LiveMapCard({
  devices,
  focusedAlarm,
  selectedImei,
  darkMode,
  cartoDarkUrl,
  customMaps,
  activeCustomMapsCount,
  focusLayerBounds,
  togglingMapId,
  onResetFocusedAlarm,
  onOpenMapManager,
  onQuickToggleCustomMap,
  onFocusCustomMap,
}: LiveMapCardProps) {
  return (
    <div className="rounded-card bg-surface border border-line p-4 space-y-3 shadow-card shrink-0">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-ink flex items-center gap-2">
          <MapPin className="w-4 h-4 text-accent" aria-hidden="true" />
          Live Production Fleet Map ({devices.length} Unit)
        </h2>
        <div className="flex items-center gap-2">
          {focusedAlarm && (
            <button
              type="button"
              onClick={onResetFocusedAlarm}
              className="text-xs font-semibold text-accent hover:underline cursor-pointer"
            >
              Reset Pin Alarm
            </button>
          )}
          <button
            type="button"
            onClick={onOpenMapManager}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
              activeCustomMapsCount > 0
                ? 'bg-accent-soft hover:brightness-110 text-accent border-accent-line'
                : 'bg-surface-subtle hover:border-line-strong text-ink-secondary hover:text-ink border-line'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Custom Map
            {customMaps.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-accent-solid text-white text-[10px] font-bold tabular-nums">
                {activeCustomMapsCount}/{customMaps.length}
              </span>
            )}
          </button>
        </div>
      </div>

      <FleetMap
        devices={devices}
        focusedAlarm={focusedAlarm}
        selectedImei={selectedImei}
        darkMode={darkMode}
        cartoDarkUrl={cartoDarkUrl}
        heightClass="h-80 xl:h-[38vh] xl:min-h-[320px] xl:max-h-[540px]"
        customMaps={customMaps}
        focusBounds={focusLayerBounds}
      />

      {/* Quick Multi-Layer Toggle Bar untuk Custom GeoTIFF Maps milik user aktif */}
      {customMaps.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary mr-0.5">
            Layer GeoTIFF:
          </span>
          {customMaps.map((layer) => (
            <div
              key={layer.id}
              className={`inline-flex items-center rounded-lg border text-[11px] overflow-hidden transition-colors ${
                layer.enabled
                  ? 'bg-accent-soft border-accent-line text-accent'
                  : 'bg-surface-subtle border-line text-ink-secondary'
              }`}
            >
              <button
                type="button"
                disabled={togglingMapId === layer.id}
                onClick={() => onQuickToggleCustomMap(layer)}
                aria-pressed={layer.enabled}
                title={layer.enabled ? 'Matikan layer ini' : 'Aktifkan layer ini'}
                className="inline-flex items-center gap-1 px-2 py-1 font-semibold hover:bg-accent-soft cursor-pointer disabled:opacity-50"
              >
                {layer.enabled ? (
                  <Eye className="w-3 h-3 text-live" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3 h-3" aria-hidden="true" />
                )}
                <span className="max-w-[130px] truncate">{layer.name}</span>
              </button>
              {layer.bounds && (
                <button
                  type="button"
                  onClick={() => onFocusCustomMap(layer)}
                  aria-label={`Zoom ke area ${layer.name}`}
                  title={`Zoom ke area ${layer.name}`}
                  className="px-1.5 py-1 border-l border-current/15 hover:bg-accent-soft cursor-pointer"
                >
                  <Crosshair className="w-3 h-3" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
