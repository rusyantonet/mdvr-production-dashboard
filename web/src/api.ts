import type {
  AccountGroup,
  AlarmListResponse,
  AlarmRecord,
  AlarmSeverity,
  AlarmStatus,
  AlarmValidationFilter,
  AuthMeResponse,
  AuthUser,
  CustomMapLayer,
  FatigueEscalation,
  FleetDevice,
  GeofenceReportData,
  HealthResponse,
  HistoryTrackData,
  LiveStreamStatusResponse,
  MapClientConfig,
  MultimediaReportData,
  ReportSummary,
  ShiftSettings,
  TripReportData,
  WebhookDeliveryLog,
  WebhookSettings,
  WebhookStats,
  WebhookTestResult,
} from './types';

let unauthorizedHandler: (() => void) | null = null;
let csrfToken: string | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token ? String(token) : null;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

function toQuery(params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') sp.set(k, String(v));
  }
  const q = sp.toString();
  return q ? `?${q}` : '';
}

export interface ApiError extends Error {
  status?: number;
  requestId?: string;
}

function isGenuineMsdUnauthorized(status: number, data: unknown): boolean {
  if (status !== 401 || !data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return obj.error === 'UNAUTHORIZED' || obj.authenticated === false;
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  options: { skipUnauthorizedCallback?: boolean } = {}
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const headers = new Headers(init?.headers || undefined);
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && csrfToken && !headers.has('X-CSRF-Token')) {
    headers.set('X-CSRF-Token', csrfToken);
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  if (!res.ok) {
    // BEFE-03: Baca body stream TEPAT SEKALI via res.text() lalu JSON.parse agar fallback HTML 502/504 tidak throw "body stream already read"
    const rawText = await res.text().catch(() => '');
    let message = res.statusText || `HTTP ${res.status}`;
    let requestId = res.headers.get('X-Request-Id') || undefined;
    let parsedData: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const data = JSON.parse(rawText);
        if (data && typeof data === 'object') {
          parsedData = data as Record<string, unknown>;
        }
        message = (data?.message || data?.error || message) as string;
        if (data?.requestId && !requestId) {
          requestId = String(data.requestId);
        }
      } catch {
        const plain = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        if (plain) message = plain.slice(0, 220);
      }
    }
    // Hanya paksa logout bila 401 memang respons JSON resmi BFF MineSafeDrive (bukan 401 captive portal / proxy asing)
    if (isGenuineMsdUnauthorized(res.status, parsedData)) {
      csrfToken = null;
      if (!options.skipUnauthorizedCallback) {
        unauthorizedHandler?.();
      }
    }
    const err = new Error(message) as ApiError;
    err.status = res.status;
    if (requestId) err.requestId = requestId;
    if (res.status >= 500) {
      console.error(`[MineSafeDrive API] ${res.status} ${url}`, {
        requestId: requestId || 'n/a',
        message,
      });
    }
    throw err;
  }

  return res.json() as Promise<T>;
}

function parseFilenameFromDisposition(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {}
  }
  const plainMatch = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

// BEFE-05: Unduh CSV / media via fetch() + Blob agar HTTP 401 otomatis memicu unauthorizedHandler (redirect ke Login)
export async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename = 'minesafedrive-export'
): Promise<void> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let message = res.statusText || `Gagal mengunduh file (HTTP ${res.status})`;
    let parsedData: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const data = JSON.parse(rawText);
        if (data && typeof data === 'object') {
          parsedData = data as Record<string, unknown>;
        }
        message = (data?.message || data?.error || message) as string;
      } catch {
        const plain = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        if (plain) message = plain.slice(0, 220);
      }
    }
    if (isGenuineMsdUnauthorized(res.status, parsedData)) {
      csrfToken = null;
      unauthorizedHandler?.();
      message = 'Sesi login Anda telah berakhir. Silakan masuk kembali.';
    }
    const err = new Error(message) as ApiError;
    err.status = res.status;
    throw err;
  }

  const blob = await res.blob();
  const filename = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fallbackFilename
  );
  const blobUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
  }
}

export const api = {
  getAuthMe: async (): Promise<AuthMeResponse> => {
    const res = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const rawText = await res.text().catch(() => '');
    let parsed: AuthMeResponse | null = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as AuthMeResponse;
      } catch {
        parsed = null;
      }
    }
    if (res.ok && parsed?.authenticated) {
      csrfToken = parsed.csrfToken || null;
      return parsed;
    }
    if (isGenuineMsdUnauthorized(res.status, parsed)) {
      csrfToken = null;
      return { authenticated: false };
    }
    // 502/503/504 atau respons non-JSON dari proxy/jaringan: lempar error agar App.tsx menampilkan layar Koneksi Terputus (bukan LoginPage)
    const err = new Error(
      `Tidak dapat menghubungi server MineSafeDrive (HTTP ${res.status}).`
    ) as ApiError;
    err.status = res.status;
    throw err;
  },

  login: async (payload: { userId: string; password: string }) => {
    const res = await fetchJson<{
      authenticated: true;
      user: AuthUser;
      csrfToken?: string;
      mapConfig?: MapClientConfig;
    }>(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      { skipUnauthorizedCallback: true }
    );
    csrfToken = res.csrfToken || null;
    return res;
  },

  logout: async () => {
    try {
      return await fetchJson<{ authenticated: false }>(
        '/api/auth/logout',
        { method: 'POST' },
        { skipUnauthorizedCallback: true }
      );
    } finally {
      csrfToken = null;
    }
  },

  getHealth: () => fetchJson<HealthResponse>('/api/health'),

  forceSync: () => fetchJson<{ status: string; syncedAt: string }>('/api/sync', { method: 'POST' }),

  getFleet: () =>
    fetchJson<{
      count: number;
      onlineCount: number;
      syncedAt: string | null;
      escalations?: FatigueEscalation[];
      accountGroups?: AccountGroup[];
      data: FleetDevice[];
    }>('/api/fleet'),

  getAlarms: (
    params: {
      imei?: string;
      owner?: string;
      eventCode?: string | number;
      category?: string;
      severity?: AlarmSeverity | '';
      status?: AlarmStatus | '';
      validation?: AlarmValidationFilter;
      from?: string;
      to?: string;
      search?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal
  ) => fetchJson<AlarmListResponse>(`/api/alarms${toQuery(params)}`, signal ? { signal } : undefined),

  updateAlarm: (
    alarmKey: string,
    payload: { imei?: string; status: AlarmStatus; acknowledgedBy: string; notes?: string }
  ) =>
    fetchJson<{ data: AlarmRecord }>(`/api/alarms/item/${encodeURIComponent(alarmKey)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  validateAlarm: (
    alarmKey: string,
    payload: {
      imei?: string;
      ms06Id?: number | null;
      isTrueAlarm: boolean;
      remark?: string;
      acknowledgedBy?: string;
    }
  ) =>
    fetchJson<{ data: AlarmRecord; ms06?: { state: boolean; message: string } }>(
      `/api/alarms/item/${encodeURIComponent(alarmKey)}/validate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  bulkAcknowledge: (payload: { imei?: string; owner?: string; acknowledgedBy?: string; notes?: string }) =>
    fetchJson<{ data: { updatedCount: number } }>('/api/alarms/bulk-acknowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  bulkValidate: (payload: {
    imei?: string;
    owner?: string;
    category?: string;
    severity?: string;
    status?: string;
    alarmKeys?: string[];
    isTrueAlarm: boolean;
    remark?: string;
    acknowledgedBy?: string;
  }) =>
    fetchJson<{
      data: {
        totalTargeted: number;
        validatedCount: number;
        failedCount: number;
        skippedCount: number;
        errors: string[];
      };
    }>('/api/alarms/bulk-validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getReportSummary: (
    params: {
      from?: string;
      to?: string;
      imei?: string;
      owner?: string;
      eventCode?: string | number;
      category?: string;
      severity?: AlarmSeverity | '';
      validation?: AlarmValidationFilter;
      status?: AlarmStatus | '';
    } = {},
    signal?: AbortSignal
  ) =>
    fetchJson<{ data: ReportSummary }>(
      `/api/reports/summary${toQuery(params)}`,
      signal ? { signal } : undefined
    ),

  getCsvExportUrl: (params: {
    imei?: string;
    owner?: string;
    eventCode?: string | number;
    category?: string;
    severity?: AlarmSeverity | '';
    validation?: AlarmValidationFilter;
    status?: string;
    from?: string;
    to?: string;
  } = {}) => `/api/reports/export.csv${toQuery(params)}`,

  getTripReport: (
    params: {
      from?: string;
      to?: string;
      imei?: string;
      owner?: string;
    } = {},
    signal?: AbortSignal
  ) =>
    fetchJson<{ data: TripReportData }>(
      `/api/reports/trips${toQuery(params)}`,
      signal ? { signal } : undefined
    ),

  getTripCsvExportUrl: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
  } = {}) => `/api/reports/trips/export.csv${toQuery(params)}`,

  getGeofenceReport: (
    params: {
      from?: string;
      to?: string;
      imei?: string;
      owner?: string;
      areaName?: string;
    } = {},
    signal?: AbortSignal
  ) =>
    fetchJson<{ data: GeofenceReportData }>(
      `/api/reports/geofence${toQuery(params)}`,
      signal ? { signal } : undefined
    ),

  getGeofenceCsvExportUrl: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
    areaName?: string;
  } = {}) => `/api/reports/geofence/export.csv${toQuery(params)}`,

  getHistoryTrack: (
    params: {
      imei: string;
      from?: string;
      to?: string;
    },
    signal?: AbortSignal
  ) =>
    fetchJson<{ data: HistoryTrackData }>(
      `/api/reports/history-track${toQuery(params)}`,
      signal ? { signal } : undefined
    ),

  getHistoryTrackCsvUrl: (params: {
    imei?: string;
    from?: string;
    to?: string;
  } = {}) => `/api/reports/history-track/export.csv${toQuery(params)}`,

  getMultimediaReport: (
    params: {
      imei: string;
      from?: string;
      to?: string;
    },
    signal?: AbortSignal
  ) =>
    fetchJson<{ data: MultimediaReportData }>(
      `/api/reports/multimedia${toQuery(params)}`,
      signal ? { signal } : undefined
    ),

  getMultimediaCsvUrl: (params: {
    imei?: string;
    from?: string;
    to?: string;
    mediaType?: string;
    channel?: string;
    recordType?: string;
  } = {}) => `/api/reports/multimedia/export.csv${toQuery(params)}`,

  downloadFile: (url: string, fallbackFilename?: string) =>
    downloadAuthenticatedFile(url, fallbackFilename),

  getCustomMaps: () =>
    fetchJson<{ count: number; data: CustomMapLayer[] }>('/api/custom-maps'),

  updateCustomMap: (
    id: string,
    payload: { name?: string; enabled?: boolean; opacity?: number; zOrder?: number }
  ) =>
    fetchJson<{ data: CustomMapLayer }>(`/api/custom-maps/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteCustomMap: (id: string) =>
    fetchJson<{ deleted: boolean; id: string }>(`/api/custom-maps/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  uploadCustomMap: async (
    file: File,
    options: { name?: string; opacity?: number; enabled?: boolean } = {},
    onProgress?: (info: { phase: 'uploading' | 'processing'; loaded: number; total: number; pct: number }) => void,
    signal?: AbortSignal
  ): Promise<CustomMapLayer> => {
    const initRes = await fetchJson<{ uploadId: string; chunkSize: number; totalBytes: number }>(
      '/api/custom-maps/upload/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          fileSize: file.size,
          name: options.name || file.name.replace(/\.(geo)?tiff?$/i, ''),
          opacity: options.opacity ?? 1,
          enabled: options.enabled ?? true,
        }),
        signal,
      }
    );

    const { uploadId, chunkSize } = initRes;
    const total = file.size;
    let offset = 0;

    try {
      while (offset < total) {
        if (signal?.aborted) {
          throw new DOMException('Upload dibatalkan', 'AbortError');
        }
        const end = Math.min(offset + chunkSize, total);
        const chunk = file.slice(offset, end);

        await fetchJson<{ uploadId: string; receivedBytes: number; totalBytes: number }>(
          `/api/custom-maps/upload/chunk?uploadId=${encodeURIComponent(uploadId)}&offset=${offset}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: chunk,
            signal,
          }
        );

        offset = end;
        onProgress?.({
          phase: 'uploading',
          loaded: offset,
          total,
          pct: Math.min(99, Math.round((offset / total) * 100)),
        });
      }

      onProgress?.({ phase: 'processing', loaded: total, total, pct: 100 });
      const done = await fetchJson<{ data: CustomMapLayer }>('/api/custom-maps/upload/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
        signal,
      });
      return done.data;
    } catch (err) {
      fetch(`/api/custom-maps/upload/${encodeURIComponent(uploadId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
      }).catch(() => {});
      throw err;
    }
  },

  getLiveStreamStatus: () =>
    fetchJson<LiveStreamStatusResponse>('/api/live-stream/status'),

  getLiveStreamWsUrl(params: {
    imei: string;
    channel: number;
    stream: 'sub' | 'main';
    audio?: boolean;
  }): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = toQuery({
      imei: params.imei,
      ch: params.channel,
      stream: params.stream,
      audio: params.audio ? 1 : 0,
    });
    return `${proto}//${window.location.host}/api/live-stream/ws${q}`;
  },

  getLiveStreamMjpegUrl(params: {
    imei: string;
    channel: number;
    stream: 'sub' | 'main';
    nonce?: number;
  }): string {
    return `/api/live-stream/mjpeg${toQuery({
      imei: params.imei,
      ch: params.channel,
      stream: params.stream,
      _t: params.nonce,
    })}`;
  },

  getWebhookSettings: () =>
    fetchJson<{ data: WebhookSettings; stats: WebhookStats | null }>('/api/webhook/settings'),

  saveWebhookSettings: (payload: {
    enabled?: boolean;
    url?: string;
    secret?: string;
    clearSecret?: boolean;
    notifyCritical?: boolean;
    notifyOverspeed?: boolean;
    notifyFatigueEscalation?: boolean;
    includeSnapshot?: boolean;
    cooldownSec?: number;
    customHeaders?: Record<string, string>;
  }) =>
    fetchJson<{ data: WebhookSettings; stats: WebhookStats | null }>('/api/webhook/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  testWebhook: (payload: {
    url?: string;
    secret?: string;
    clearSecret?: boolean;
    customHeaders?: Record<string, string>;
  } = {}) =>
    fetchJson<{ data: WebhookTestResult }>('/api/webhook/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getWebhookLogs: (limit = 50) =>
    fetchJson<{ count: number; data: WebhookDeliveryLog[]; stats: WebhookStats | null }>(
      `/api/webhook/logs${toQuery({ limit })}`
    ),

  clearWebhookLogs: () =>
    fetchJson<{ deleted: number }>('/api/webhook/logs', {
      method: 'DELETE',
    }),

  getShiftSettings: () =>
    fetchJson<{ data: ShiftSettings }>('/api/settings/shift'),

  saveShiftSettings: (payload: {
    timezoneOffsetHours: number;
    shiftDayStartHour: number;
    shiftNightStartHour: number;
  }) =>
    fetchJson<{ data: ShiftSettings }>('/api/settings/shift', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  resetShiftSettings: () =>
    fetchJson<{ data: ShiftSettings }>('/api/settings/shift', {
      method: 'DELETE',
    }),
};
