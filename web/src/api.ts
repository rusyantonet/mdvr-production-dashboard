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
  ReportSummary,
  TripReportData,
  WebhookDeliveryLog,
  WebhookSettings,
  WebhookStats,
  WebhookTestResult,
} from './types';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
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

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  options: { skipUnauthorizedCallback?: boolean } = {}
): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
  });

  if (res.status === 401 && !options.skipUnauthorizedCallback) {
    unauthorizedHandler?.();
  }

  if (!res.ok) {
    let message = res.statusText;
    let requestId = res.headers.get('X-Request-Id') || undefined;
    try {
      const data = await res.json();
      message = data?.error || data?.message || message;
      if (data?.requestId && !requestId) {
        requestId = String(data.requestId);
      }
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) message = txt;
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

export const api = {
  getAuthMe: async (): Promise<AuthMeResponse> => {
    const res = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({ authenticated: false }))) as AuthMeResponse;
    return res.ok ? data : { authenticated: false, serverUrl: data.serverUrl };
  },

  login: (payload: { userId: string; password: string }) =>
    fetchJson<{ authenticated: true; user: AuthUser; mapConfig?: MapClientConfig }>(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      { skipUnauthorizedCallback: true }
    ),

  logout: () =>
    fetchJson<{ authenticated: false }>(
      '/api/auth/logout',
      { method: 'POST' },
      { skipUnauthorizedCallback: true }
    ),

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

  getAlarms: (params: {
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
  } = {}) => fetchJson<AlarmListResponse>(`/api/alarms${toQuery(params)}`),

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

  getReportSummary: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
    eventCode?: string | number;
    category?: string;
    severity?: AlarmSeverity | '';
    validation?: AlarmValidationFilter;
    status?: AlarmStatus | '';
  } = {}) => fetchJson<{ data: ReportSummary }>(`/api/reports/summary${toQuery(params)}`),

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

  getTripReport: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
  } = {}) => fetchJson<{ data: TripReportData }>(`/api/reports/trips${toQuery(params)}`),

  getTripCsvExportUrl: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
  } = {}) => `/api/reports/trips/export.csv${toQuery(params)}`,

  getGeofenceReport: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
    areaName?: string;
  } = {}) => fetchJson<{ data: GeofenceReportData }>(`/api/reports/geofence${toQuery(params)}`),

  getGeofenceCsvExportUrl: (params: {
    from?: string;
    to?: string;
    imei?: string;
    owner?: string;
    areaName?: string;
  } = {}) => `/api/reports/geofence/export.csv${toQuery(params)}`,

  getHistoryTrack: (params: {
    imei: string;
    from?: string;
    to?: string;
  }) => fetchJson<{ data: HistoryTrackData }>(`/api/reports/history-track${toQuery(params)}`),

  getHistoryTrackCsvUrl: (params: {
    imei?: string;
    from?: string;
    to?: string;
  } = {}) => `/api/reports/history-track/export.csv${toQuery(params)}`,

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
};
