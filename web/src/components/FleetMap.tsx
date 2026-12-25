import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, LocateFixed, AlertCircle, Maximize2, Minimize2 } from 'lucide-react';
import type { AlarmRecord, CustomMapBounds, CustomMapLayer, FleetDevice } from '../types';
import { formatEventLabel, formatNetworkType, formatTimeOnly } from '../utils/format';
import { safeStorage } from '../utils/storage';
import { buildTopDownCarSvg } from '../utils/vehicleMarkerIcon';
import { AppLoader } from './AppLoader';

interface FleetMapProps {
  devices: FleetDevice[];
  focusedAlarm: AlarmRecord | null;
  selectedImei: string | null;
  darkMode: boolean;
  cartoDarkUrl?: string | null;
  heightClass?: string;
  customMaps?: CustomMapLayer[];
  focusBounds?: { bounds: CustomMapBounds; ts: number } | null;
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
    // Fallback gratis tanpa API Key (otomatis digantikan CARTO Raster Dark bila CARTO_API_KEY diisi di .env)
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

function toValidCoord(lat: unknown, lng: unknown): [number, number] | null {
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  ) {
    return [lat, lng];
  }
  return null;
}

function createVehicleIcon(online: boolean, heading: number, label: string) {
  const color = online ? '#10b981' : '#64748b';
  const ring = online ? 'rgba(16,185,129,0.32)' : 'rgba(100,116,139,0.24)';
  const safeLabel = escapeHtml(label);
  const safeHeading = Number.isFinite(heading) ? heading : 0;
  return L.divIcon({
    className: '',
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    html: `
      <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
        <div style="width:40px;height:40px;border-radius:9999px;background:${ring};display:flex;align-items:center;justify-content:center;">
          <div style="transform:rotate(${safeHeading}deg);filter:drop-shadow(0 2px 5px rgba(0,0,0,0.65));display:flex;align-items:center;justify-content:center;">
            ${buildTopDownCarSvg(color, 21, 36)}
          </div>
        </div>
        <div style="position:absolute;top:39px;left:50%;transform:translateX(-50%);background:rgba(15,23,42,0.9);color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;white-space:nowrap;border:1px solid rgba(148,163,184,0.4);box-shadow:0 1px 4px rgba(0,0,0,0.4);">
          ${safeLabel}
        </div>
      </div>
    `,
  });
}

function createAlarmIcon(severity: string) {
  const palette: Record<string, { color: string; ring: string; shadow: string }> = {
    critical: { color: '#ef4444', ring: 'rgba(239,68,68,0.35)', shadow: 'rgba(239,68,68,0.8)' },
    high: { color: '#f97316', ring: 'rgba(249,115,22,0.32)', shadow: 'rgba(249,115,22,0.75)' },
    medium: { color: '#eab308', ring: 'rgba(234,179,8,0.30)', shadow: 'rgba(234,179,8,0.7)' },
    low: { color: '#38bdf8', ring: 'rgba(56,189,248,0.30)', shadow: 'rgba(56,189,248,0.7)' },
  };
  const { color, ring, shadow } = palette[severity] || palette.low;
  return L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `
      <div style="width:28px;height:28px;border-radius:9999px;background:${ring};display:flex;align-items:center;justify-content:center;">
        <div style="width:16px;height:16px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 2px 10px ${shadow};"></div>
      </div>
    `,
  });
}

function getInitialBasemap(): BasemapId {
  const saved = safeStorage.getItem(BASEMAP_STORAGE_KEY) as BasemapId | null;
  if (saved && saved in BASEMAPS) return saved;
  return 'osm';
}

export function FleetMap({
  devices,
  focusedAlarm,
  selectedImei,
  cartoDarkUrl,
  heightClass = 'h-80',
  customMaps = [],
  focusBounds = null,
}: FleetMapProps) {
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
  const groupRef = useRef<L.LayerGroup | null>(null);
  // PERF-FE-03: Simpan referensi marker per IMEI agar update inkremental tanpa menutup popup terbuka
  const deviceMarkersRef = useRef<Map<string, { marker: L.Marker; iconSig: string }>>(new Map());
  const alarmMarkerRef = useRef<L.Marker | null>(null);
  const lastFocusedAlarmKeyRef = useRef<string | null>(null);
  const hasFitRef = useRef(false);
  const lastSelectedImeiRef = useRef<string | null>(null);
  const triedFallbacksRef = useRef<Set<BasemapId>>(new Set());

  const [mapReady, setMapReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapId>(getInitialBasemap);
  const [tileStatus, setTileStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [expanded, setExpanded] = useState(false);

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

  const validDeviceBounds = useMemo<[number, number][]>(() => {
    const list: [number, number][] = [];
    for (const d of devices) {
      const coord = toValidCoord(d.latitude, d.longitude);
      if (coord) list.push(coord);
    }
    return list;
  }, [devices]);

  const handleSelectBasemap = (next: BasemapId) => {
    triedFallbacksRef.current = new Set([next]);
    setBasemap(next);
    safeStorage.setItem(BASEMAP_STORAGE_KEY, next);
  };

  const fitAllUnits = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (validDeviceBounds.length === 1) {
      map.setView(validDeviceBounds[0], 13);
    } else if (validDeviceBounds.length > 1) {
      map.fitBounds(validDeviceBounds, { padding: [36, 36], maxZoom: 13 });
    } else {
      map.setView([-3.5, 116.8], 5);
    }
  }, [validDeviceBounds]);

  // 1. Initialize Leaflet map instance
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [-3.5, 116.8],
      zoom: 5,
      maxZoom: 22,
      zoomControl: true,
      preferCanvas: false,
    });
    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    setMapReady(true);

    // Ensure Leaflet measures container after grid/flex layout settles
    const rafId = requestAnimationFrame(() => map.invalidateSize());
    const t1 = window.setTimeout(() => map.invalidateSize(), 150);
    const t2 = window.setTimeout(() => map.invalidateSize(), 500);

    const obs = new ResizeObserver(() => {
      if (mapRef.current) mapRef.current.invalidateSize();
    });
    obs.observe(el);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(t2);
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      overlayTileRef.current = null;
      customLayersRef.current.clear();
      deviceMarkersRef.current.clear();
      alarmMarkerRef.current = null;
      lastFocusedAlarmKeyRef.current = null;
      groupRef.current = null;
      hasFitRef.current = false;
      setMapReady(false);
    };
  }, []);

  // 2. Attach basemap tile layer with automatic fallback if a CDN is unreachable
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

  // 2b. Sync multi-layer per-user Custom GeoTIFF overlays (otomatis terload saat user aktif)
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;

    const activeLayers = customMaps
      .filter((m) => m.enabled && Boolean(m.tileUrl))
      .sort((a, b) => a.zOrder - b.zOrder);
    const activeIds = new Set(activeLayers.map((m) => m.id));

    // Hapus layer yang dinonaktifkan atau dihapus
    for (const [id, tl] of customLayersRef.current.entries()) {
      if (!activeIds.has(id)) {
        map.removeLayer(tl);
        customLayersRef.current.delete(id);
      }
    }

    // Tambah atau update opacity & zIndex layer aktif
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

  // 2c. Zoom ke bounds custom map ketika user klik "Zoom" pada layer tertentu
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !focusBounds?.bounds) return;
    const b = focusBounds.bounds;
    map.fitBounds(
      [
        [b.south, b.west],
        [b.north, b.east],
      ],
      { padding: [24, 24], maxZoom: 18 }
    );
    hasFitRef.current = true;
  }, [mapReady, focusBounds]);

  // 3. PERF-FE-03: Update device markers & focused alarm pin secara inkremental (tanpa clearLayers / menutup popup!)
  useEffect(() => {
    const map = mapRef.current;
    const group = groupRef.current;
    if (!mapReady || !map || !group) return;

    const bounds: [number, number][] = [];
    const activeImeis = new Set<string>();
    let selectedPos: [number, number] | null = null;
    let selectedMarker: L.Marker | null = null;

    for (const d of devices) {
      const pos = toValidCoord(d.latitude, d.longitude);
      if (!pos) continue;
      bounds.push(pos);
      activeImeis.add(d.imei);

      const heading = d.headingDeg || 0;
      const iconSig = `${d.online ? 1 : 0}|${Math.round(heading)}|${d.trackerName}`;
      const accHtml =
        d.accOn === true
          ? '<b style="color:#059669;">ON</b>'
          : d.accOn === false
            ? '<b style="color:#64748b;">OFF</b>'
            : '<span style="color:#94a3b8;">-</span>';

      const driverLine = d.driverName
        ? `<div>Driver: <b>${escapeHtml(d.driverName)}</b></div>`
        : '';
      const popupHtml = `
        <div style="min-width:185px;font-size:12px;line-height:1.5;color:#0f172a;">
          <div style="font-weight:700;">${escapeHtml(d.trackerName)}</div>
          <div style="color:#64748b;font-size:11px;margin-bottom:4px;">IMEI: ${escapeHtml(d.imei)} (${escapeHtml(d.trackerType)})</div>
          ${driverLine}
          <div>Status: <b style="color:${d.online ? '#059669' : '#64748b'};">${d.online ? 'ONLINE' : 'OFFLINE'}</b> · ACC: ${accHtml}</div>
          <div>Speed: <b>${d.speedKmh} km/h</b> · Sat: ${d.satellites ?? '-'}</div>
          <div>Jaringan / Signal: <b>${escapeHtml(formatNetworkType(d.networkType))}</b> · Sig ${d.gsmSignal ?? '-'}</div>
          <div>Update: ${escapeHtml(formatTimeOnly(d.lastSeenAt))}</div>
        </div>
      `;

      const existing = deviceMarkersRef.current.get(d.imei);
      let marker: L.Marker;
      if (existing) {
        marker = existing.marker;
        marker.setLatLng(pos);
        if (existing.iconSig !== iconSig) {
          marker.setIcon(createVehicleIcon(d.online, heading, d.trackerName));
          existing.iconSig = iconSig;
        }
        const existingPopup = marker.getPopup();
        if (existingPopup) {
          existingPopup.setContent(popupHtml);
        } else {
          marker.bindPopup(popupHtml);
        }
      } else {
        marker = L.marker(pos, {
          icon: createVehicleIcon(d.online, heading, d.trackerName),
        })
          .addTo(group)
          .bindPopup(popupHtml);
        deviceMarkersRef.current.set(d.imei, { marker, iconSig });
      }

      if (selectedImei && d.imei === selectedImei) {
        selectedPos = pos;
        selectedMarker = marker;
      }
    }

    // Hapus marker unit yang sudah tidak ada di daftar devices
    for (const [imeiKey, entry] of deviceMarkersRef.current.entries()) {
      if (!activeImeis.has(imeiKey)) {
        group.removeLayer(entry.marker);
        deviceMarkersRef.current.delete(imeiKey);
      }
    }

    // Focused alarm pin (hanya flyTo & openPopup saat alarmKey benar-benar berubah)
    const focusedPos = focusedAlarm ? toValidCoord(focusedAlarm.latitude, focusedAlarm.longitude) : null;
    if (focusedAlarm && focusedPos) {
      const alarmDriverLine = focusedAlarm.driverName
        ? `<div>Driver: <b>${escapeHtml(focusedAlarm.driverName)}</b></div>`
        : '';
      const alarmPopupHtml = `
        <div style="min-width:185px;font-size:12px;line-height:1.5;color:#0f172a;">
          <div style="font-weight:700;color:#dc2626;">${escapeHtml(formatEventLabel(focusedAlarm.eventName))}</div>
          <div>Unit: <b>${escapeHtml(focusedAlarm.trackerName)}</b></div>
          ${alarmDriverLine}
          <div>Waktu: ${escapeHtml(formatTimeOnly(focusedAlarm.occurredAt))}</div>
          <div>Speed: ${focusedAlarm.speedKmh} km/h</div>
        </div>
      `;
      const isNewFocusedAlarm = lastFocusedAlarmKeyRef.current !== focusedAlarm.alarmKey;
      if (alarmMarkerRef.current) {
        alarmMarkerRef.current.setLatLng(focusedPos);
        alarmMarkerRef.current.setIcon(createAlarmIcon(focusedAlarm.severity));
        alarmMarkerRef.current.getPopup()?.setContent(alarmPopupHtml);
      } else {
        alarmMarkerRef.current = L.marker(focusedPos, {
          icon: createAlarmIcon(focusedAlarm.severity),
        })
          .addTo(group)
          .bindPopup(alarmPopupHtml);
      }
      if (isNewFocusedAlarm) {
        alarmMarkerRef.current.openPopup();
        map.flyTo(focusedPos, Math.max(map.getZoom(), 14), { duration: 0.6 });
        lastFocusedAlarmKeyRef.current = focusedAlarm.alarmKey;
      }
      hasFitRef.current = true;
      return;
    } else {
      if (alarmMarkerRef.current) {
        group.removeLayer(alarmMarkerRef.current);
        alarmMarkerRef.current = null;
      }
      lastFocusedAlarmKeyRef.current = null;
    }

    if (selectedPos) {
      if (selectedMarker && lastSelectedImeiRef.current !== selectedImei) {
        selectedMarker.openPopup();
        map.flyTo(selectedPos, Math.max(map.getZoom(), 13), { duration: 0.5 });
      }
      lastSelectedImeiRef.current = selectedImei || null;
      hasFitRef.current = true;
      return;
    }
    lastSelectedImeiRef.current = null;

    if (!hasFitRef.current && bounds.length > 0) {
      if (bounds.length === 1) map.setView(bounds[0], 13);
      else map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
      hasFitRef.current = true;
    }
  }, [mapReady, devices, focusedAlarm, selectedImei]);

  return (
    <div
      className={
        expanded
          ? 'fixed inset-3 sm:inset-5 z-50 rounded-2xl overflow-hidden border border-slate-700 bg-slate-950 shadow-2xl'
          : `relative isolate z-0 w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-950`
      }
      style={expanded ? undefined : { minHeight: '320px' }}
    >
      <div
        ref={containerRef}
        className="w-full h-full"
        style={{ width: '100%', height: '100%', minHeight: expanded ? undefined : '320px' }}
      />

      {/* Basemap Loading Pill */}
      {tileStatus === 'loading' && (
        <div className="absolute top-2.5 left-12 z-20 pointer-events-none inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-900/85 border border-slate-700/80 backdrop-blur-xs shadow-lg">
          <AppLoader
            variant="dots"
            size="xs"
            color="#38bdf8"
            layout="row"
            label="Memuat peta..."
            labelClassName="!text-[10px] !font-semibold !text-slate-200"
          />
        </div>
      )}

      {/* Basemap Layer Switcher + Fit All Units + Fullscreen */}
      <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
        <div className="inline-flex items-center rounded-lg bg-slate-900/85 backdrop-blur-xs border border-slate-700/80 p-0.5 shadow-lg">
          <span className="px-1.5 text-slate-400" title="Pilih layer peta">
            <Layers className="w-3 h-3" />
          </span>
          {(['osm', 'satellite', 'dark'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectBasemap(id)}
              className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                basemap === id
                  ? 'bg-sky-500 text-white shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              {BASEMAPS[id].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={fitAllUnits}
          title="Tampilkan semua unit di peta"
          className="p-1.5 rounded-lg bg-slate-900/85 hover:bg-slate-800 text-slate-200 border border-slate-700/80 shadow-lg transition cursor-pointer"
        >
          <LocateFixed className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? 'Kecilkan peta (Esc)' : 'Perbesar peta (Fullscreen)'}
          className="p-1.5 rounded-lg bg-slate-900/85 hover:bg-slate-800 text-slate-200 border border-slate-700/80 shadow-lg transition cursor-pointer"
        >
          {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* GPS Unit Count Badge + Compact Legend */}
      <div className="absolute bottom-2.5 left-2.5 z-20 pointer-events-none flex items-center gap-1.5 flex-wrap">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-900/85 text-slate-200 border border-slate-700/70 backdrop-blur-xs tabular-nums">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          {validDeviceBounds.length}/{devices.length} GPS
        </span>
        <span className="hidden sm:inline-flex items-center gap-2 px-2 py-0.5 rounded-md text-[10px] bg-slate-900/80 text-slate-300 border border-slate-700/60 backdrop-blur-xs">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Online
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-slate-400" /> Offline
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-red-500" /> Alarm
          </span>
        </span>
      </div>

      {/* Fallback Error Notice if all tile CDNs blocked */}
      {tileStatus === 'error' && (
        <div className="absolute inset-x-3 bottom-9 z-20 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-950/90 border border-amber-500/50 text-amber-200 text-[11px] shadow-lg">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            Tile peta gagal dimuat (cek koneksi internet / firewall browser).
          </span>
          <button
            type="button"
            onClick={() => handleSelectBasemap('osm')}
            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 font-semibold text-amber-100 cursor-pointer shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}
    </div>
  );
}
