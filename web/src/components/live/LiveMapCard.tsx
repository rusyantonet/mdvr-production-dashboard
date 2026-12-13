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
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs shrink-0">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <MapPin className="w-4 h-4 text-sky-500" />
          Live Production Fleet Map ({devices.length} Unit)
        </h2>
        <div className="flex items-center gap-2">
          {focusedAlarm && (
            <button
              onClick={onResetFocusedAlarm}
              className="text-xs text-sky-500 hover:underline cursor-pointer"
            >
              Reset Pin Alarm
            </button>
          )}
          <button
            type="button"
            onClick={onOpenMapManager}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
              activeCustomMapsCount > 0
                ? 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-600 dark:text-sky-300 border-sky-500/35'
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Custom Map
            {customMaps.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-sky-500 text-white text-[10px] font-bold">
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
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mr-0.5">
            Layer GeoTIFF:
          </span>
          {customMaps.map((layer) => (
            <div
              key={layer.id}
              className={`inline-flex items-center rounded-lg border text-[11px] overflow-hidden transition ${
                layer.enabled
                  ? 'bg-sky-500/12 border-sky-500/35 text-sky-700 dark:text-sky-300'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500'
              }`}
            >
              <button
                type="button"
                disabled={togglingMapId === layer.id}
                onClick={() => onQuickToggleCustomMap(layer)}
                title={layer.enabled ? 'Matikan layer ini' : 'Aktifkan layer ini'}
                className="inline-flex items-center gap-1 px-2 py-1 font-semibold hover:bg-sky-500/10 cursor-pointer disabled:opacity-50"
              >
                {layer.enabled ? (
                  <Eye className="w-3 h-3 text-emerald-500" />
                ) : (
                  <EyeOff className="w-3 h-3" />
                )}
                <span className="max-w-[130px] truncate">{layer.name}</span>
              </button>
              {layer.bounds && (
                <button
                  type="button"
                  onClick={() => onFocusCustomMap(layer)}
                  title={`Zoom ke area ${layer.name}`}
                  className="px-1.5 py-1 border-l border-current/15 hover:bg-sky-500/15 cursor-pointer"
                >
                  <Crosshair className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
