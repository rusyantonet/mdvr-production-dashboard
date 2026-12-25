import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertCircle, Layers, LocateFixed, Maximize2, Minimize2 } from 'lucide-react';
import type {
  CustomMapLayer,
  HistoryTrackAlarmPin,
  HistoryTrackPoint,
  HistoryTrackStop,
} from '../../types';
import { formatDateTime, formatEventLabel, formatTimeOnly } from '../../utils/format';
import { safeStorage } from '../../utils/storage';
import { buildTopDownCarSvg } from '../../utils/vehicleMarkerIcon';
import { AppLoader } from '../AppLoader';

interface HistoryPlaybackMapProps {
  unitName: string;
  points: HistoryTrackPoint[];
  stops: HistoryTrackStop[];
  alarmPins: HistoryTrackAlarmPin[];
  currentIndex: number;
  followVehicle: boolean;
  colorBySpeed: boolean;
  showStops: boolean;
  showAlarms: boolean;
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  customMaps?: CustomMapLayer[];
  focusPointSignal?: { index: number; ts: number } | null;
  onSelectPointIndex: (idx: number) => void;
}

type BasemapId = 'osm' | 'satellite' | 'satellite_esri' | 'dark' | 'street_alt';

interface BasemapConfig {
  id: BasemapId;
  label: string;
  url: string;
  overlayUrl?: string;
  options: L.TileLayerOptions;
}

const BASEMAPS: Record<BasemapId, BasemapConfig> = {
  osm: {
    id: 'osm',
    label: 'Peta',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxNativeZoom: 19,
      maxZoom: 22,
      detectRetina: true,
      crossOrigin: true,
      referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
  satellite: {
    id: 'satellite',
    label: 'Satelit',
    // Google Hybrid HD (scale=2 = 512x512 @2x Retina tile hingga zoom 20 native, upscale mulus sampai 22)
    url: 'https://mt{s}.google.com/vt/lyrs=y&scale=2&x={x}&y={y}&z={z}',
    options: {
      subdomains: ['0', '1', '2', '3'],
      maxNativeZoom: 20,
      maxZoom: 22,
      crossOrigin: true,
      attribution: 'Imagery &copy; Google',
    },
  },
  satellite_esri: {
    id: 'satellite_esri',
    label: 'Satelit (Esri)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    overlayUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    options: {
      maxNativeZoom: 18,
      maxZoom: 22,
      crossOrigin: true,
      attribution: 'Tiles &copy; Esri',
    },
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    overlayUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    options: {
      maxNativeZoom: 16,
      maxZoom: 22,
      crossOrigin: true,
      attribution: 'Tiles &copy; Esri',
    },
  },
  street_alt: {
    id: 'street_alt',
    label: 'Esri Street',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    options: {
      maxNativeZoom: 18,
      maxZoom: 22,
      crossOrigin: true,
      attribution: 'Tiles &copy; Esri',
    },
  },
};

const FALLBACK_ORDER: BasemapId[] = ['osm', 'satellite', 'satellite_esri', 'street_alt', 'dark'];
const BASEMAP_STORAGE_KEY = 'mdvr_fleet_map_basemap';

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSpeedColor(speedKmh: number): string {
  if (speedKmh > 50) return '#f43f5e';
  if (speedKmh > 35) return '#0ea5e9';
  return '#10b981';
}

function getInitialBasemap(): BasemapId {
  const saved = safeStorage.getItem(BASEMAP_STORAGE_KEY) as BasemapId | null;
  if (saved && saved in BASEMAPS) return saved;
  return 'osm';
}

function createEndpointIcon(kind: 'start' | 'end') {
  const isStart = kind === 'start';
  const bg = isStart ? '#10b981' : '#f43f5e';
  const label = isStart ? 'S' : 'E';
  return L.divIcon({
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `
      <div style="width:26px;height:26px;border-radius:9999px;background:${bg};color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;font-family:ui-monospace,monospace;">
        ${label}
      </div>
    `,
  });
}

function createStopIcon(indexLabel: number) {
  return L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `
      <div style="width:22px;height:22px;border-radius:6px;background:#f59e0b;color:#0f172a;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;font-family:ui-monospace,monospace;" title="Stop #${indexLabel}">
        P
      </div>
    `,
  });
}

function createAlarmPinIcon(severity: string) {
  const palette: Record<string, { color: string; ring: string }> = {
    critical: { color: '#ef4444', ring: 'rgba(239,68,68,0.34)' },
    high: { color: '#f97316', ring: 'rgba(249,115,22,0.32)' },
    medium: { color: '#eab308', ring: 'rgba(234,179,8,0.30)' },
    low: { color: '#38bdf8', ring: 'rgba(56,189,248,0.30)' },
  };
  const { color, ring } = palette[severity] || palette.low;
  return L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `
      <div style="width:22px;height:22px;border-radius:9999px;background:${ring};display:flex;align-items:center;justify-content:center;">
        <div style="width:12px;height:12px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,0.45);"></div>
      </div>
    `,
  });
}

function createPlaybackVehicleIcon(headingDeg: number, speedKmh: number, unitName: string, isStop: boolean) {
  const color = isStop ? '#f59e0b' : speedKmh > 50 ? '#f43f5e' : '#0ea5e9';
  const ring = isStop
    ? 'rgba(245,158,11,0.35)'
    : speedKmh > 50
      ? 'rgba(244,63,94,0.35)'
      : 'rgba(14,165,233,0.35)';
  const safeHeading = Number.isFinite(headingDeg) ? headingDeg : 0;
  const safeName = escapeHtml(unitName);
  return L.divIcon({
    className: '',
    iconSize: [42, 42],
    iconAnchor: [21, 21],
    html: `
      <div style="position:relative;width:42px;height:42px;display:flex;align-items:center;justify-content:center;">
        <div style="width:42px;height:42px;border-radius:9999px;background:${ring};display:flex;align-items:center;justify-content:center;">
          <div style="transform:rotate(${safeHeading}deg);filter:drop-shadow(0 2px 6px rgba(0,0,0,0.65));display:flex;align-items:center;justify-content:center;">
            ${buildTopDownCarSvg(color, 22, 38)}
          </div>
        </div>
        <div style="position:absolute;top:41px;left:50%;transform:translateX(-50%);background:rgba(11,18,32,0.92);color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:5px;white-space:nowrap;border:1px solid rgba(148,163,184,0.45);box-shadow:0 2px 6px rgba(0,0,0,0.45);font-family:ui-monospace,monospace;">
          ${safeName} · ${Math.round(speedKmh)} km/h
        </div>
      </div>
    `,
  });
}

export function HistoryPlaybackMap({
  unitName,
  points,
  stops,
  alarmPins,
  currentIndex,
  followVehicle,
  colorBySpeed,
  showStops,
  showAlarms,
  cartoDarkUrl,
  customMaps = [],
  focusPointSignal = null,
  onSelectPointIndex,
}: HistoryPlaybackMapProps) {
  const basemaps = useMemo<Record<BasemapId, BasemapConfig>>(() => {
    if (!cartoDarkUrl) return BASEMAPS;
    return {
      ...BASEMAPS,
      dark: {
        id: 'dark',
        label: 'Dark',
        url: cartoDarkUrl,
        options: {
          maxNativeZoom: 19,
          maxZoom: 22,
          detectRetina: true,
          crossOrigin: true,
          attribution: '&copy; OpenStreetMap &copy; CARTO',
        },
      },
    };
  }, [cartoDarkUrl]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const overlayTileRef = useRef<L.TileLayer | null>(null);
  const customLayersRef = useRef<Map<string, L.TileLayer>>(new Map());
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const progressLineRef = useRef<L.Polyline | null>(null);
  const vehicleMarkerRef = useRef<L.Marker | null>(null);
  const triedFallbacksRef = useRef<Set<BasemapId>>(new Set());
  const onSelectPointRef = useRef(onSelectPointIndex);
  onSelectPointRef.current = onSelectPointIndex;

  const [mapReady, setMapReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapId>(getInitialBasemap);
  const [tileStatus, setTileStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [expanded, setExpanded] = useState(false);

  const routeLatLngs = useMemo<[number, number][]>(
    () => points.map((p) => [p.lat, p.lng]),
    [points]
  );

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = window.setTimeout(() => map.invalidateSize(), 120);
    return () => clearTimeout(t);
  }, [expanded]);

  const handleSelectBasemap = (next: BasemapId) => {
    triedFallbacksRef.current = new Set([next]);
    setBasemap(next);
    safeStorage.setItem(BASEMAP_STORAGE_KEY, next);
  };

  const fitRouteBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (routeLatLngs.length === 1) {
      map.setView(routeLatLngs[0], 15);
    } else if (routeLatLngs.length > 1) {
      map.fitBounds(routeLatLngs, { padding: [42, 42], maxZoom: 17 });
    }
  }, [routeLatLngs]);

  // 1. Initialize Leaflet map
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [-3.5, 116.8],
      zoom: 5,
      maxZoom: 22,
      zoomControl: true,
      preferCanvas: true,
    });
    routeGroupRef.current = L.layerGroup().addTo(map);
    markerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    setMapReady(true);

    const rafId = requestAnimationFrame(() => map.invalidateSize());
    const t1 = window.setTimeout(() => map.invalidateSize(), 150);
    const obs = new ResizeObserver(() => {
      if (mapRef.current) mapRef.current.invalidateSize();
    });
    obs.observe(el);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      overlayTileRef.current = null;
      customLayersRef.current.clear();
      routeGroupRef.current = null;
      markerGroupRef.current = null;
      progressLineRef.current = null;
      vehicleMarkerRef.current = null;
      setMapReady(false);
    };
  }, []);

  // 2. Basemap tile layer + fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;

    if (tileRef.current) {
      map.removeLayer(tileRef.current);
      tileRef.current = null;
    }
    if (overlayTileRef.current) {
      map.removeLayer(overlayTileRef.current);
      overlayTileRef.current = null;
    }

    const cfg = basemaps[basemap] || basemaps.osm;
    triedFallbacksRef.current.add(cfg.id);
    setTileStatus('loading');

    let loadedCount = 0;
    let errorCount = 0;
    let switched = false;

    const layer = L.tileLayer(cfg.url, cfg.options);
    layer.on('tileload', () => {
      loadedCount += 1;
      setTileStatus('ready');
    });
    layer.on('tileerror', () => {
      errorCount += 1;
      if (!switched && loadedCount === 0 && errorCount >= 3) {
        const nextFallback = FALLBACK_ORDER.find((id) => !triedFallbacksRef.current.has(id));
        if (nextFallback) {
          switched = true;
          setBasemap(nextFallback);
        } else {
          setTileStatus('error');
        }
      }
    });
    layer.addTo(map);
    tileRef.current = layer;

    if (cfg.overlayUrl) {
      const overlay = L.tileLayer(cfg.overlayUrl, {
        maxNativeZoom: cfg.options.maxNativeZoom ?? 18,
        maxZoom: cfg.options.maxZoom ?? 22,
        crossOrigin: true,
        pane: 'overlayPane',
      });
      overlay.addTo(map);
      overlayTileRef.current = overlay;
    }

    map.invalidateSize();
  }, [mapReady, basemap, basemaps]);

  // 3. Sync user's enabled Custom GeoTIFF overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;

    const activeLayers = customMaps
      .filter((m) => m.enabled && Boolean(m.tileUrl))
      .sort((a, b) => a.zOrder - b.zOrder);
    const activeIds = new Set(activeLayers.map((m) => m.id));

    for (const [id, tl] of customLayersRef.current.entries()) {
      if (!activeIds.has(id)) {
        map.removeLayer(tl);
        customLayersRef.current.delete(id);
      }
    }

    activeLayers.forEach((layer, idx) => {
      const targetZ = 250 + idx;
      const existing = customLayersRef.current.get(layer.id);
      if (existing) {
        existing.setOpacity(layer.opacity);
        existing.setZIndex(targetZ);
        return;
      }

      const boundsOpt = layer.bounds
        ? L.latLngBounds(
            [layer.bounds.south, layer.bounds.west],
            [layer.bounds.north, layer.bounds.east]
          )
        : undefined;

      const tl = L.tileLayer(layer.tileUrl, {
        minZoom: Math.max(1, layer.minZoom || 4),
        maxZoom: 22,
        maxNativeZoom: Math.max(14, Math.min(22, layer.maxZoom || 20)),
        opacity: layer.opacity,
        zIndex: targetZ,
        bounds: boundsOpt,
        attribution: `Custom GeoTIFF: ${escapeHtml(layer.name)}`,
      });
      tl.addTo(map);
      customLayersRef.current.set(layer.id, tl);
    });
  }, [mapReady, customMaps]);

  // 4. Render route polylines (grouped by speed band) + Start/End markers
  useEffect(() => {
    const map = mapRef.current;
    const routeGroup = routeGroupRef.current;
    if (!mapReady || !map || !routeGroup) return;

    routeGroup.clearLayers();
    progressLineRef.current = null;
    if (vehicleMarkerRef.current) {
      map.removeLayer(vehicleMarkerRef.current);
      vehicleMarkerRef.current = null;
    }

    if (points.length === 0) return;

    if (colorBySpeed && points.length > 1) {
      // Gabungkan segmen berurutan dengan warna sama agar render ringan meski ribuan titik
      let currentColor = getSpeedColor(points[1].speedKmh);
      let segmentCoords: [number, number][] = [
        [points[0].lat, points[0].lng],
        [points[1].lat, points[1].lng],
      ];

      for (let i = 2; i < points.length; i += 1) {
        const segColor = getSpeedColor(points[i].speedKmh);
        if (segColor === currentColor) {
          segmentCoords.push([points[i].lat, points[i].lng]);
        } else {
          L.polyline(segmentCoords, {
            color: currentColor,
            weight: 4,
            opacity: 0.88,
            lineJoin: 'round',
            lineCap: 'round',
          }).addTo(routeGroup);
          currentColor = segColor;
          segmentCoords = [
            [points[i - 1].lat, points[i - 1].lng],
            [points[i].lat, points[i].lng],
          ];
        }
      }
      L.polyline(segmentCoords, {
        color: currentColor,
        weight: 4,
        opacity: 0.88,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(routeGroup);
    } else if (routeLatLngs.length > 1) {
      L.polyline(routeLatLngs, {
        color: '#94a3b8',
        weight: 3.5,
        opacity: 0.65,
        dashArray: '6 5',
      }).addTo(routeGroup);
    }

    // Highlight garis yang sudah dilewati pada mode solid
    if (!colorBySpeed && routeLatLngs.length > 1) {
      const prog = L.polyline([routeLatLngs[0]], {
        color: '#0ea5e9',
        weight: 4.5,
        opacity: 0.95,
        lineJoin: 'round',
      }).addTo(routeGroup);
      progressLineRef.current = prog;
    }

    // Marker Start & End
    const first = points[0];
    const last = points[points.length - 1];
    L.marker([first.lat, first.lng], { icon: createEndpointIcon('start'), zIndexOffset: 300 })
      .bindPopup(
        `<div style="font-family:system-ui,sans-serif;font-size:12px;">
          <div style="font-weight:700;color:#059669;">Titik Awal (Start)</div>
          <div>${escapeHtml(formatDateTime(first.stopStartTime || first.occurredAt))}</div>
          <div style="font-family:ui-monospace,monospace;font-size:11px;color:#64748b;">${first.lat.toFixed(5)}, ${first.lng.toFixed(5)}</div>
        </div>`
      )
      .on('click', () => onSelectPointRef.current(0))
      .addTo(routeGroup);

    if (points.length > 1) {
      L.marker([last.lat, last.lng], { icon: createEndpointIcon('end'), zIndexOffset: 300 })
        .bindPopup(
          `<div style="font-family:system-ui,sans-serif;font-size:12px;">
            <div style="font-weight:700;color:#e11d48;">Titik Akhir (End)</div>
            <div>${escapeHtml(formatDateTime(last.stopEndTime || last.occurredAt))}</div>
            <div style="font-family:ui-monospace,monospace;font-size:11px;color:#64748b;">${last.lat.toFixed(5)}, ${last.lng.toFixed(5)}</div>
          </div>`
        )
        .on('click', () => onSelectPointRef.current(points.length - 1))
        .addTo(routeGroup);
    }

    // Fit peta ke seluruh rute saat rute baru dimuat
    if (routeLatLngs.length === 1) {
      map.setView(routeLatLngs[0], 15);
    } else if (routeLatLngs.length > 1) {
      map.fitBounds(routeLatLngs, { padding: [42, 42], maxZoom: 17 });
    }
  }, [mapReady, points, routeLatLngs, colorBySpeed]);

  // 5. Render Stop markers & Safety Alarm pins
  useEffect(() => {
    const group = markerGroupRef.current;
    if (!mapReady || !group) return;
    group.clearLayers();

    if (showStops) {
      stops.forEach((st, idx) => {
        const accBadge =
          st.accOn === true
            ? '<span style="color:#059669;font-weight:700;">ACC ON</span>'
            : st.accOn === false
              ? '<span style="color:#64748b;font-weight:700;">ACC OFF</span>'
              : '';
        L.marker([st.lat, st.lng], { icon: createStopIcon(idx + 1), zIndexOffset: 350 })
          .bindPopup(
            `<div style="font-family:system-ui,sans-serif;font-size:12px;min-width:190px;">
              <div style="font-weight:700;color:#d97706;">Berhenti #${idx + 1} (${escapeHtml(st.duration)})</div>
              <div style="margin-top:2px;">Mulai: ${escapeHtml(formatTimeOnly(st.startTime))} · Selesai: ${escapeHtml(formatTimeOnly(st.endTime))}</div>
              ${accBadge ? `<div style="margin-top:2px;">${accBadge}</div>` : ''}
              <div style="font-family:ui-monospace,monospace;font-size:11px;color:#64748b;margin-top:2px;">${st.lat.toFixed(5)}, ${st.lng.toFixed(5)}</div>
            </div>`
          )
          .on('click', () => onSelectPointRef.current(st.pointIndex))
          .addTo(group);
      });
    }

    if (showAlarms) {
      alarmPins.forEach((pin) => {
        const label = formatEventLabel(pin.eventName);
        L.marker([pin.lat, pin.lng], { icon: createAlarmPinIcon(pin.severity), zIndexOffset: 420 })
          .bindPopup(
            `<div style="font-family:system-ui,sans-serif;font-size:12px;min-width:200px;">
              <div style="font-weight:700;color:#e11d48;">${escapeHtml(label)}</div>
              <div style="font-size:11px;color:#475569;">${escapeHtml(pin.category)} · ${escapeHtml(formatTimeOnly(pin.occurredAt))} · ${Math.round(pin.speedKmh)} km/h</div>
              <div style="font-family:ui-monospace,monospace;font-size:11px;color:#64748b;margin-top:2px;">${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}</div>
            </div>`
          )
          .on('click', () => onSelectPointRef.current(pin.pointIndex))
          .addTo(group);
      });
    }
  }, [mapReady, stops, alarmPins, showStops, showAlarms]);

  // 6. Update dynamic vehicle marker & progress line cleanly on currentIndex tick
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || points.length === 0) return;

    const safeIdx = Math.max(0, Math.min(points.length - 1, currentIndex));
    const pt = points[safeIdx];
    const icon = createPlaybackVehicleIcon(pt.headingDeg, pt.speedKmh, unitName, pt.isStop);

    if (!vehicleMarkerRef.current) {
      vehicleMarkerRef.current = L.marker([pt.lat, pt.lng], {
        icon,
        zIndexOffset: 600,
      }).addTo(map);
    } else {
      vehicleMarkerRef.current.setLatLng([pt.lat, pt.lng]);
      vehicleMarkerRef.current.setIcon(icon);
    }

    if (progressLineRef.current && !colorBySpeed) {
      progressLineRef.current.setLatLngs(routeLatLngs.slice(0, safeIdx + 1));
    }

    if (followVehicle) {
      const bounds = map.getBounds();
      if (!bounds.pad(-0.18).contains([pt.lat, pt.lng])) {
        map.panTo([pt.lat, pt.lng], { animate: true, duration: 0.25 });
      }
    }
  }, [mapReady, points, routeLatLngs, currentIndex, unitName, followVehicle, colorBySpeed]);

  // 7. Explicit focus when user clicks a Stop or Alarm row
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !focusPointSignal || points.length === 0) return;
    const pt = points[focusPointSignal.index];
    if (!pt) return;
    map.setView([pt.lat, pt.lng], Math.max(map.getZoom(), 16), { animate: true });
  }, [mapReady, focusPointSignal, points]);

  const activeCustomMapCount = customMaps.filter((m) => m.enabled).length;

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-50 bg-slate-950/95 p-3 sm:p-4 flex flex-col'
          : 'relative w-full h-[380px] sm:h-[440px] lg:h-[500px] rounded-control overflow-hidden border border-line bg-surface-subtle'
      }
    >
      <div
        className={
          expanded
            ? 'relative flex-1 w-full rounded-control overflow-hidden border border-line bg-surface-subtle'
            : 'relative w-full h-full'
        }
      >
        <div ref={containerRef} className="w-full h-full z-0" />

        {/* Top-Right Basemap Switcher + Fit Route + Fullscreen */}
        <div className="absolute top-3 right-3 z-[400] flex items-center gap-1.5 flex-wrap justify-end">
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-surface-glass backdrop-blur-md border border-line p-0.5 shadow-card text-[11px]">
            <Layers className="w-3.5 h-3.5 text-ink-muted mx-1.5 shrink-0" aria-hidden="true" />
            {(['osm', 'satellite', 'dark'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectBasemap(id)}
                className={`px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  basemap === id
                    ? 'bg-accent-solid text-white'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface-subtle'
                }`}
              >
                {basemaps[id].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={fitRouteBounds}
            title="Pas-kan seluruh rute ke layar"
            aria-label="Pas-kan seluruh rute ke layar"
            className="p-2 rounded-lg bg-surface-glass backdrop-blur-md border border-line text-ink hover:border-line-strong shadow-card transition-colors cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Keluar layar penuh (Esc)' : 'Perbesar peta'}
            aria-label={expanded ? 'Keluar layar penuh' : 'Perbesar peta'}
            className="p-2 rounded-lg bg-surface-glass backdrop-blur-md border border-line text-ink hover:border-line-strong shadow-card transition-colors cursor-pointer"
          >
            {expanded ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Bottom-Left Speed & Marker Legend */}
        <div className="absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-2 rounded-lg bg-surface-glass backdrop-blur-md border border-line px-2.5 py-1.5 text-[10px] font-medium text-ink shadow-card">
          {colorBySpeed ? (
            <>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-1 rounded-full bg-emerald-500" />
                &le;35 km/h
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-1 rounded-full bg-sky-500" />
                35–50 km/h
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-1 rounded-full bg-rose-500" />
                &gt;50 km/h
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-1 rounded-full bg-sky-500" />
              Progres Rute
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-full bg-emerald-500 text-white text-[8px] font-bold inline-flex items-center justify-center">
              S
            </span>
            Awal
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-full bg-rose-500 text-white text-[8px] font-bold inline-flex items-center justify-center">
              E
            </span>
            Akhir
          </span>
          {showStops && (
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-3 rounded bg-amber-500 text-slate-950 text-[8px] font-bold inline-flex items-center justify-center">
                P
              </span>
              Stop
            </span>
          )}
          {activeCustomMapCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-accent-soft text-accent font-semibold">
              {activeCustomMapCount} Custom Map
            </span>
          )}
        </div>

        {/* Tile Loading / Error Overlay */}
        {tileStatus === 'loading' && (
          <div className="pointer-events-none absolute top-3 left-14 z-[400] inline-flex items-center gap-1.5 rounded-lg bg-surface-glass backdrop-blur-md border border-line px-2.5 py-1 text-[11px] text-ink-secondary shadow-card">
            <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
            Memuat peta...
          </div>
        )}
        {tileStatus === 'error' && (
          <div className="absolute top-3 left-14 z-[400] inline-flex items-center gap-1.5 rounded-lg bg-critical-soft border border-critical-line px-2.5 py-1 text-[11px] text-critical shadow-card">
            <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
            Tile peta gagal dimuat. Coba ganti basemap.
          </div>
        )}
      </div>
    </div>
  );
}
