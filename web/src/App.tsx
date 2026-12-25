import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Truck,
  User,
  Video,
  Volume2,
  VolumeX,
  Webhook,
  WifiOff,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { api, setUnauthorizedHandler } from './api';
import { AlarmDetailDrawer } from './components/AlarmDetailDrawer';
import { AlarmToastStack, type AlarmToastItem } from './components/AlarmToastStack';
import { AppLoader, FullScreenLoader, InlineButtonLoader } from './components/AppLoader';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveOperationsView } from './components/LiveOperationsView';
import { LiveVideoModal } from './components/LiveVideoModal';
import { LoginPage } from './components/LoginPage';
import { WebhookSettingsModal } from './components/WebhookSettingsModal';

// PERF-FE-04: Code-splitting tab berat (Recharts / Fleet / Streaming Wall) via React.lazy
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const FleetView = lazy(() =>
  import('./components/FleetView').then((m) => ({ default: m.FleetView }))
);
const StreamingView = lazy(() =>
  import('./components/streaming/StreamingView').then((m) => ({ default: m.StreamingView }))
);
import type {
  AccountGroup,
  AlarmRecord,
  AlarmStatus,
  AuthUser,
  CustomMapLayer,
  FatigueEscalation,
  FleetDevice,
  HealthResponse,
  MapClientConfig,
} from './types';
import { formatEventLabel, formatRelativeTime } from './utils/format';
import { ALARM_SEVERITY_RANK, playAlarmSound, previewAlarmSound } from './utils/sound';
import { broadcastAuthEvent, safeStorage, subscribeAuthEvents } from './utils/storage';

type TabKey = 'live' | 'streaming' | 'reports' | 'fleet';
type AlertScope = 'high_plus' | 'critical_only' | 'all';

const ALERT_SCOPE_META: Record<
  AlertScope,
  { short: string; label: string; dotClass: string; desc: string }
> = {
  high_plus: {
    short: 'Crit+High',
    label: 'Critical & High',
    dotClass: 'bg-high',
    desc: 'Popup & suara aktif untuk alarm Critical dan High saja (Medium/Low tetap masuk feed)',
  },
  critical_only: {
    short: 'Critical',
    label: 'Hanya Critical',
    dotClass: 'bg-critical',
    desc: 'Popup & suara khusus alarm Critical (Fatigue L1/L2, Kamera Tertutup/IR)',
  },
  all: {
    short: 'Semua',
    label: 'Semua Alarm',
    dotClass: 'bg-accent',
    desc: 'Popup & suara aktif untuk semua tingkat severity (Critical, High, Medium, Low)',
  },
};

function matchesAlertScope(severity: AlarmRecord['severity'], scope: AlertScope): boolean {
  if (scope === 'critical_only') return severity === 'critical';
  if (scope === 'high_plus') return severity === 'critical' || severity === 'high';
  return true;
}

function readStoredAlertScope(): AlertScope {
  const raw = safeStorage.getItem('ms06_alert_scope');
  if (raw === 'critical_only' || raw === 'all' || raw === 'high_plus') return raw;
  return 'high_plus';
}

function computeLocalAlarmSummary(list: AlarmRecord[]) {
  let open = 0;
  let critical = 0;
  let criticalOpen = 0;
  let overspeed = 0;
  let overspeedOpen = 0;
  let acknowledged = 0;
  let resolved = 0;
  let trueAlarms = 0;
  let falseAlarms = 0;
  let unvalidatedAlarms = 0;
  for (const a of list) {
    const isOpen = a.status === 'open';
    const isCrit = a.severity === 'critical';
    const isOs = a.category === 'OVERSPEED' || a.eventCode === 19;
    if (isOpen) open += 1;
    else if (a.status === 'acknowledged') acknowledged += 1;
    else if (a.status === 'resolved') resolved += 1;
    if (isCrit) {
      critical += 1;
      if (isOpen) criticalOpen += 1;
    }
    if (isOs) {
      overspeed += 1;
      if (isOpen) overspeedOpen += 1;
    }
    if (a.validation === 'true_alarm') trueAlarms += 1;
    else if (a.validation === 'false_alarm') falseAlarms += 1;
    else unvalidatedAlarms += 1;
  }
  return {
    total: list.length,
    open,
    critical,
    criticalOpen,
    overspeed,
    overspeedOpen,
    acknowledged,
    resolved,
    trueAlarms,
    falseAlarms,
    unvalidatedAlarms,
  };
}

export function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authNetworkError, setAuthNetworkError] = useState<string | null>(null);
  const [authRetrying, setAuthRetrying] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [serverUrl, setServerUrl] = useState<string>('');
  const [cartoDarkUrl, setCartoDarkUrl] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [networkOffline, setNetworkOffline] = useState<boolean>(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const [tab, setTab] = useState<TabKey>('live');
  const [darkMode, setDarkMode] = useState(() => (safeStorage.getItem('ms06_theme') || 'dark') === 'dark');
  const [soundEnabled, setSoundEnabled] = useState(() => (safeStorage.getItem('ms06_sound') || 'true') === 'true');
  const [alertScope, setAlertScope] = useState<AlertScope>(() => readStoredAlertScope());
  const [sseConnected, setSseConnected] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [initialDataLoading, setInitialDataLoading] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [devices, setDevices] = useState<FleetDevice[]>([]);
  const [liveVideoTarget, setLiveVideoTarget] = useState<{
    device: FleetDevice;
    channel?: number;
  } | null>(null);
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [webhookActive, setWebhookActive] = useState(false);
  const [accountGroups, setAccountGroups] = useState<AccountGroup[]>([]);
  const [escalations, setEscalations] = useState<FatigueEscalation[]>([]);
  const [customMaps, setCustomMaps] = useState<CustomMapLayer[]>([]);
  const [selectedImei, setSelectedImei] = useState<string | null>(null);
  const [alarms, setAlarms] = useState<AlarmRecord[]>([]);
  const [alarmSummary, setAlarmSummary] = useState<{
    total: number;
    open: number;
    critical?: number;
    criticalOpen?: number;
    overspeed?: number;
    overspeedOpen?: number;
    acknowledged: number;
    resolved: number;
    trueAlarms?: number;
    falseAlarms?: number;
    unvalidatedAlarms?: number;
  }>({
    total: 0,
    open: 0,
    critical: 0,
    criticalOpen: 0,
    overspeed: 0,
    overspeedOpen: 0,
    acknowledged: 0,
    resolved: 0,
    trueAlarms: 0,
    falseAlarms: 0,
    unvalidatedAlarms: 0,
  });
  const [recentAlarmKeys, setRecentAlarmKeys] = useState<Set<string>>(new Set());
  const [inspectedAlarm, setInspectedAlarm] = useState<AlarmRecord | null>(null);
  const [inspectedQueue, setInspectedQueue] = useState<AlarmRecord[]>([]);
  const [toasts, setToasts] = useState<AlarmToastItem[]>([]);
  const toastsRef = useRef<AlarmToastItem[]>([]);
  toastsRef.current = toasts;
  const [suppressedBurstCount, setSuppressedBurstCount] = useState(0);
  const [reportRefreshToken, setReportRefreshToken] = useState(0);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const alertScopeRef = useRef<AlertScope>(alertScope);
  alertScopeRef.current = alertScope;
  const userRef = useRef<AuthUser | null>(user);
  userRef.current = user;
  const knownAlarmKeysRef = useRef<Set<string>>(new Set());
  const hasInitializedAlarmsRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const refreshQueuedRef = useRef(false);
  const refreshDebounceTimerRef = useRef<number | null>(null);
  const fleetRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const fleetRefreshDebounceTimerRef = useRef<number | null>(null);
  const [sseReconnectSeq, setSseReconnectSeq] = useState(0);

  useEffect(() => {
    if (!user) {
      setWebhookActive(false);
      setWebhookModalOpen(false);
      return;
    }
    let active = true;
    api
      .getWebhookSettings()
      .then((res) => {
        if (active) setWebhookActive(Boolean(res.data.enabled && res.data.url));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const showSystemNotification = useCallback((alarm: AlarmRecord) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const title = `[${alarm.severity.toUpperCase()}] ${alarm.trackerName}`;
    const body = `${formatEventLabel(alarm.eventName)} · ${alarm.speedKmh} km/h`;
    const options: NotificationOptions = {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/favicon-64.png',
      tag: alarm.alarmKey,
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => {
          try {
            new Notification(title, options);
          } catch (_) {}
        });
    } else {
      try {
        new Notification(title, options);
      } catch (_) {}
    }
  }, []);

  const triggerAlarmAlert = useCallback(
    (alarm: AlarmRecord) => {
      setRecentAlarmKeys((prev) => {
        const next = new Set(prev);
        next.add(alarm.alarmKey);
        return next;
      });
      setTimeout(() => {
        setRecentAlarmKeys((prev) => {
          const next = new Set(prev);
          next.delete(alarm.alarmKey);
          return next;
        });
      }, 2500);

      // Anti Alert Fatigue (skala 100+ unit): filter severity popup/suara sesuai preferensi operator
      if (!matchesAlertScope(alarm.severity, alertScopeRef.current)) {
        return;
      }

      if (soundRef.current) playAlarmSound(alarm.severity);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          if (alarm.severity === 'critical') navigator.vibrate([200, 80, 200]);
          else if (alarm.severity === 'high') navigator.vibrate(140);
        } catch (_) {}
      }

      // Priority Queue 3 slot: urutkan critical > high > medium > low lalu terbaru agar CRITICAL tidak tergeser burst
      const merged: AlarmToastItem[] = [
        { key: alarm.alarmKey, alarm, addedAt: Date.now() },
        ...toastsRef.current.filter((t) => t.key !== alarm.alarmKey),
      ];
      merged.sort((a, b) => {
        const rankDiff =
          (ALARM_SEVERITY_RANK[b.alarm.severity] ?? 1) -
          (ALARM_SEVERITY_RANK[a.alarm.severity] ?? 1);
        if (rankDiff !== 0) return rankDiff;
        return b.addedAt - a.addedAt;
      });
      const nextToasts = merged.slice(0, 3);
      toastsRef.current = nextToasts;
      setToasts(nextToasts);
      if (merged.length > 3) {
        setSuppressedBurstCount((c) => c + (merged.length - 3));
      }
      showSystemNotification(alarm);
    },
    [showSystemNotification]
  );

  const resetSessionData = useCallback(() => {
    setSseConnected(false);
    setServerUnreachable(false);
    setInitialDataLoading(false);
    knownAlarmKeysRef.current.clear();
    hasInitializedAlarmsRef.current = false;
    setSuppressedBurstCount(0);
    setHealth(null);
    setDevices([]);
    // BEFE-02: Pastikan seluruh state lintas akun (termasuk accountGroups & operator name) bersih total
    setAccountGroups([]);
    setEscalations([]);
    setCustomMaps([]);
    setLiveVideoTarget(null);
    setWebhookActive(false);
    setWebhookModalOpen(false);
    setSelectedImei(null);
    setAlarms([]);
    setAlarmSummary({
      total: 0,
      open: 0,
      critical: 0,
      criticalOpen: 0,
      overspeed: 0,
      overspeedOpen: 0,
      acknowledged: 0,
      resolved: 0,
      trueAlarms: 0,
      falseAlarms: 0,
      unvalidatedAlarms: 0,
    });
    setRecentAlarmKeys(new Set());
    setInspectedAlarm(null);
    setInspectedQueue([]);
    setToasts([]);
    setTab('live');
    safeStorage.removeItem('ms06_operator_name');
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    safeStorage.setItem('ms06_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    safeStorage.setItem('ms06_sound', String(soundEnabled));
  }, [soundEnabled]);

  // Pantau status jaringan browser (offline/online) secara global
  useEffect(() => {
    const handleOffline = () => setNetworkOffline(true);
    const handleOnline = () => setNetworkOffline(false);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // Cek sesi login aktif saat aplikasi pertama kali dibuka (bedakan 401 vs jaringan putus / 502-504)
  const checkAuthSession = useCallback(async ({ isRetry = false } = {}) => {
    if (isRetry) setAuthRetrying(true);
    try {
      const res = await api.getAuthMe();
      setAuthNetworkError(null);
      setServerUnreachable(false);
      if (res.serverUrl) setServerUrl(res.serverUrl);
      if (res.authenticated && res.user) {
        setUser(res.user);
        setCartoDarkUrl(res.mapConfig?.cartoDarkUrl ?? null);
        if (res.user.serverUrl) setServerUrl(res.user.serverUrl);
        safeStorage.setItem('ms06_operator_name', res.user.userId);
      } else {
        setUser(null);
        setCartoDarkUrl(null);
      }
    } catch {
      // Jaringan putus / server 502-504: jangan langsung lempar ke LoginPage
      setAuthNetworkError(
        'Tidak dapat menghubungi server MineSafeDrive. Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      setAuthChecking(false);
      if (isRetry) setAuthRetrying(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthSession();
  }, [checkAuthSession]);

  // Auto-retry verifikasi sesi begitu jaringan kembali online saat tertahan di layar Koneksi Terputus
  useEffect(() => {
    if (!authNetworkError || user) return;
    const onOnlineRetry = () => {
      void checkAuthSession({ isRetry: true });
    };
    window.addEventListener('online', onOnlineRetry);
    return () => window.removeEventListener('online', onOnlineRetry);
  }, [authNetworkError, user, checkAuthSession]);

  // BEFE-02: Sinkronisasi login / ganti akun / logout antar tab browser (BroadcastChannel + storage fallback)
  useEffect(() => {
    return subscribeAuthEvents((evt) => {
      if (evt.type === 'logout') {
        if (userRef.current) {
          resetSessionData();
          setUser(null);
          setCartoDarkUrl(null);
          setAuthNotice('Anda telah keluar dari sesi pada tab lain.');
        }
        return;
      }
      if (evt.type === 'login') {
        const nextUserId = String(evt.userId || '').toLowerCase();
        const currUserId = String(userRef.current?.userId || '').toLowerCase();
        if (nextUserId && nextUserId !== currUserId) {
          api
            .getAuthMe()
            .then((res) => {
              if (res.authenticated && res.user) {
                resetSessionData();
                setAuthNotice(null);
                setCartoDarkUrl(res.mapConfig?.cartoDarkUrl ?? null);
                if (res.user.serverUrl) setServerUrl(res.user.serverUrl);
                safeStorage.setItem('ms06_operator_name', res.user.userId);
                setUser(res.user);
                toast.info(`Sesi disinkronkan ke akun ${res.user.userId}.`);
              }
            })
            .catch(() => {});
        }
      }
    });
  }, [resetSessionData]);

  // Tangani 401 otomatis jika sesi berakhir saat dashboard terbuka
  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetSessionData();
      setUser(null);
      setCartoDarkUrl(null);
      setAuthNotice('Sesi login Anda telah berakhir. Silakan masuk kembali.');
    });
    return () => setUnauthorizedHandler(null);
  }, [resetSessionData]);

  // Otomatis load Custom GeoTIFF Maps milik user aktif saat login / berganti akun
  useEffect(() => {
    if (!user?.userId) {
      setCustomMaps([]);
      return;
    }
    let active = true;
    api
      .getCustomMaps()
      .then((res) => {
        if (active) setCustomMaps(res.data || []);
      })
      .catch(() => {
        if (active) setCustomMaps([]);
      });
    return () => {
      active = false;
    };
  }, [user?.userId]);

  // PERF-FE-01: In-flight deduplication + coalescing debounce mencegah API storm (/api/alarms?limit=5000)
  const executeRefreshData = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) return;
    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return refreshInFlightRef.current;
    }

    const run = (async () => {
      try {
        const [hRes, fRes, aRes] = await Promise.all([
          api.getHealth(),
          api.getFleet(),
          api.getAlarms({ page: 1, limit: 5000 }),
        ]);
        // BEFE-02: Deteksi jika cookie sesi berubah akun dari tab lain agar data lintas akun tidak tercampur
        if (
          hRes.user?.userId &&
          hRes.user.userId.toLowerCase() !== activeUser.userId.toLowerCase()
        ) {
          resetSessionData();
          const meRes = await api.getAuthMe().catch(() => null);
          const syncedUser = meRes?.authenticated && meRes.user ? meRes.user : hRes.user;
          setCartoDarkUrl(meRes?.mapConfig?.cartoDarkUrl ?? null);
          safeStorage.setItem('ms06_operator_name', syncedUser.userId);
          setUser(syncedUser);
          toast.info(`Akun aktif berganti ke ${syncedUser.userId}. Data telah dimuat ulang.`);
          return;
        }
        setServerUnreachable(false);
        setHealth(hRes);
        setDevices(fRes.data);
        setAccountGroups(fRes.accountGroups || []);
        setEscalations(fRes.escalations || []);
        setAlarms(aRes.data);
        setAlarmSummary(aRes.summary);

        // Fallback popup untuk mobile/PWA ketika SSE sempat terputus atau ter-suspend oleh OS mobile
        if (!hasInitializedAlarmsRef.current) {
          for (const a of aRes.data) {
            knownAlarmKeysRef.current.add(a.alarmKey);
          }
          hasInitializedAlarmsRef.current = true;
        } else {
          const nowMs = Date.now();
          const missedFresh: AlarmRecord[] = [];
          for (const a of aRes.data) {
            if (!knownAlarmKeysRef.current.has(a.alarmKey)) {
              knownAlarmKeysRef.current.add(a.alarmKey);
              const occurredMs = new Date(a.occurredAt).getTime();
              const isRecent = !Number.isNaN(occurredMs) && nowMs - occurredMs <= 5 * 60 * 1000;
              if (isRecent && a.status === 'open') {
                missedFresh.push(a);
              }
            }
          }
          if (knownAlarmKeysRef.current.size > 10000) {
            const keep = new Set(aRes.data.map((a) => a.alarmKey));
            knownAlarmKeysRef.current = keep;
          }
          if (missedFresh.length > 0) {
            // Urutkan kronologis dan tampilkan hingga 3 alarm terbaru yang terlewat SSE
            for (const fresh of missedFresh.slice(0, 3).reverse()) {
              triggerAlarmAlert(fresh);
            }
            setReportRefreshToken((n) => n + 1);
          }
        }

        // Sinkronkan juga toast & detail drawer yang sedang terbuka jika foto/status alarm baru saja terupdate
        const byKey = new Map(aRes.data.map((a) => [a.alarmKey, a]));
        setToasts((prev) =>
          prev.map((t) => {
            const fresh = byKey.get(t.key);
            return fresh ? { ...t, alarm: fresh } : t;
          })
        );
        setInspectedAlarm((curr) => (curr ? byKey.get(curr.alarmKey) || curr : curr));
        setInspectedQueue((prev) => prev.map((a) => byKey.get(a.alarmKey) || a));
      } catch (err) {
        const status = (err as Error & { status?: number })?.status;
        if (status !== 401) {
          setServerUnreachable(true);
          console.error('Refresh error:', err);
        }
      } finally {
        refreshInFlightRef.current = null;
        if (refreshQueuedRef.current && userRef.current) {
          refreshQueuedRef.current = false;
          window.setTimeout(() => {
            executeRefreshData();
          }, 250);
        }
      }
    })();

    refreshInFlightRef.current = run;
    return run;
  }, [resetSessionData, triggerAlarmAlert]);

  const scheduleRefreshData = useCallback(
    (delayMs = 450) => {
      if (refreshDebounceTimerRef.current !== null) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
      refreshDebounceTimerRef.current = window.setTimeout(() => {
        refreshDebounceTimerRef.current = null;
        executeRefreshData();
      }, delayMs);
    },
    [executeRefreshData]
  );

  // Refresh ringan khusus lokasi/status armada + health saat SSE fleet_update rutin
  // (tanpa refetch /api/alarms?limit=5000 karena alarm baru sudah masuk secara incremental lewat SSE event: alarm)
  const executeRefreshFleetOnly = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser || refreshInFlightRef.current || fleetRefreshInFlightRef.current) return;
    const run = (async () => {
      try {
        const [hRes, fRes] = await Promise.all([api.getHealth(), api.getFleet()]);
        if (
          hRes.user?.userId &&
          hRes.user.userId.toLowerCase() !== activeUser.userId.toLowerCase()
        ) {
          executeRefreshData();
          return;
        }
        setServerUnreachable(false);
        setHealth(hRes);
        setDevices(fRes.data);
        setAccountGroups(fRes.accountGroups || []);
        setEscalations(fRes.escalations || []);
      } catch (err) {
        const status = (err as Error & { status?: number })?.status;
        if (status !== 401) {
          setServerUnreachable(true);
        }
      } finally {
        fleetRefreshInFlightRef.current = null;
      }
    })();
    fleetRefreshInFlightRef.current = run;
    return run;
  }, [executeRefreshData]);

  const scheduleRefreshFleetOnly = useCallback(
    (delayMs = 450) => {
      if (fleetRefreshDebounceTimerRef.current !== null) {
        window.clearTimeout(fleetRefreshDebounceTimerRef.current);
      }
      fleetRefreshDebounceTimerRef.current = window.setTimeout(() => {
        fleetRefreshDebounceTimerRef.current = null;
        executeRefreshFleetOnly();
      }, delayMs);
    },
    [executeRefreshFleetOnly]
  );

  const refreshData = executeRefreshData;

  useEffect(() => {
    if (!user) return;
    let active = true;
    setInitialDataLoading(true);
    refreshData().finally(() => {
      if (active) setInitialDataLoading(false);
    });

    // Saat kembali ke aplikasi di HP (layar nyala / pindah tab) atau sinyal pulih, langsung sync & reconnect SSE
    const onWake = () => {
      if (document.visibilityState === 'hidden') return;
      scheduleRefreshData(150);
      setSseReconnectSeq((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);

    return () => {
      active = false;
      if (refreshDebounceTimerRef.current !== null) {
        window.clearTimeout(refreshDebounceTimerRef.current);
        refreshDebounceTimerRef.current = null;
      }
      if (fleetRefreshDebounceTimerRef.current !== null) {
        window.clearTimeout(fleetRefreshDebounceTimerRef.current);
        fleetRefreshDebounceTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [user, refreshData, scheduleRefreshData]);

  // PERF-FE-01: Naikkan interval fallback polling jadi 60 detik saat SSE terhubung (15 detik hanya jika SSE putus)
  useEffect(() => {
    if (!user) return;
    const intervalMs = sseConnected ? 60_000 : 15_000;
    const timer = window.setInterval(() => {
      executeRefreshData();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [user, sseConnected, executeRefreshData]);

  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/stream');
    es.onopen = () => {
      setSseConnected(true);
      setServerUnreachable(false);
    };
    es.onerror = () => setSseConnected(false);
    es.addEventListener('connected', () => {
      setSseConnected(true);
      setServerUnreachable(false);
    });

    es.addEventListener('fleet_update', (ev) => {
      let alarmsChanged = false;
      try {
        const payload = ev.data ? JSON.parse(ev.data) : null;
        alarmsChanged = Boolean(payload?.alarmsChanged);
      } catch {}
      if (alarmsChanged) {
        scheduleRefreshData(450);
      } else {
        scheduleRefreshFleetOnly(450);
      }
    });

    es.addEventListener('alarm', (ev) => {
      try {
        const alarm = JSON.parse(ev.data) as AlarmRecord;
        const alreadyKnown = knownAlarmKeysRef.current.has(alarm.alarmKey);
        knownAlarmKeysRef.current.add(alarm.alarmKey);

        setAlarms((prev) => {
          const alreadyExists = prev.some((a) => a.alarmKey === alarm.alarmKey);
          const next = [alarm, ...prev.filter((a) => a.alarmKey !== alarm.alarmKey)].slice(0, 5000);
          if (!alreadyExists) {
            const isOs = alarm.category === 'OVERSPEED' || alarm.eventCode === 19;
            setAlarmSummary((sum) => ({
              ...sum,
              total: sum.total + 1,
              open: sum.open + (alarm.status === 'open' ? 1 : 0),
              critical: (sum.critical ?? 0) + (alarm.severity === 'critical' ? 1 : 0),
              criticalOpen:
                (sum.criticalOpen ?? 0) +
                (alarm.severity === 'critical' && alarm.status === 'open' ? 1 : 0),
              overspeed: (sum.overspeed ?? 0) + (isOs ? 1 : 0),
              overspeedOpen: (sum.overspeedOpen ?? 0) + (isOs && alarm.status === 'open' ? 1 : 0),
              unvalidatedAlarms: (sum.unvalidatedAlarms ?? 0) + (!alarm.validation ? 1 : 0),
            }));
          }
          return next;
        });

        if (!alreadyKnown) {
          triggerAlarmAlert(alarm);
        }
        setReportRefreshToken((n) => n + 1);
      } catch (_) {}
    });

    es.addEventListener('alarm_updated', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload.bulk) {
          scheduleRefreshData(350);
          setReportRefreshToken((n) => n + 1);
          return;
        }
        // PERF-FE-01: Update state & summary lokal tanpa menembak full refetch /api/alarms?limit=5000
        const updated = payload as AlarmRecord;
        setAlarms((prev) => {
          const next = prev.map((a) => (a.alarmKey === updated.alarmKey ? updated : a));
          setAlarmSummary(computeLocalAlarmSummary(next));
          return next;
        });
        setToasts((prev) => prev.map((t) => (t.key === updated.alarmKey ? { ...t, alarm: updated } : t)));
        setInspectedAlarm((curr) => (curr && curr.alarmKey === updated.alarmKey ? updated : curr));
        setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === updated.alarmKey ? updated : a)));
        setReportRefreshToken((n) => n + 1);
      } catch (_) {}
    });

    return () => es.close();
  }, [user, scheduleRefreshData, scheduleRefreshFleetOnly, triggerAlarmAlert, sseReconnectSeq]);

  const handleLoginSuccess = (loggedInUser: AuthUser, mapConfig?: MapClientConfig) => {
    resetSessionData();
    setAuthNotice(null);
    setCartoDarkUrl(mapConfig?.cartoDarkUrl ?? null);
    if (loggedInUser.serverUrl) setServerUrl(loggedInUser.serverUrl);
    safeStorage.setItem('ms06_operator_name', loggedInUser.userId);
    setUser(loggedInUser);
    broadcastAuthEvent({ type: 'login', userId: loggedInUser.userId });
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await api.logout().catch(() => {});
    } finally {
      resetSessionData();
      setAuthNotice(null);
      setCartoDarkUrl(null);
      setUser(null);
      setLoggingOut(false);
      broadcastAuthEvent({ type: 'logout', userId: null });
    }
  };

  const handleForceSync = async () => {
    setSyncing(true);
    try {
      await api.forceSync();
      await refreshData();
      setReportRefreshToken((n) => n + 1);
      toast.success('Data armada & alarm berhasil disinkronkan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal sinkronisasi.');
    } finally {
      setSyncing(false);
    }
  };

  const handleInspectAlarm = useCallback((alarm: AlarmRecord, queue?: AlarmRecord[]) => {
    setInspectedAlarm(alarm);
    if (queue && queue.length > 0) {
      setInspectedQueue(queue);
    } else {
      setInspectedQueue((prev) => (prev.some((a) => a.alarmKey === alarm.alarmKey) ? prev : [alarm]));
    }
  }, []);

  const queueIndex = inspectedAlarm
    ? inspectedQueue.findIndex((a) => a.alarmKey === inspectedAlarm.alarmKey)
    : -1;
  const hasPrevAlarm = queueIndex > 0;
  const hasNextAlarm = queueIndex >= 0 && queueIndex < inspectedQueue.length - 1;
  const unvalidatedRemainingInQueue = inspectedQueue.filter(
    (a) => !a.validation && a.alarmKey !== inspectedAlarm?.alarmKey
  ).length;

  const handlePrevAlarm = useCallback(() => {
    if (queueIndex > 0) setInspectedAlarm(inspectedQueue[queueIndex - 1]);
  }, [queueIndex, inspectedQueue]);

  const handleNextAlarm = useCallback(() => {
    if (queueIndex >= 0 && queueIndex < inspectedQueue.length - 1) {
      setInspectedAlarm(inspectedQueue[queueIndex + 1]);
    }
  }, [queueIndex, inspectedQueue]);

  const handleNextUnvalidatedAlarm = useCallback(() => {
    if (inspectedQueue.length === 0) return;
    const start = queueIndex >= 0 ? queueIndex + 1 : 0;
    for (let i = start; i < inspectedQueue.length; i++) {
      if (!inspectedQueue[i].validation && inspectedQueue[i].alarmKey !== inspectedAlarm?.alarmKey) {
        setInspectedAlarm(inspectedQueue[i]);
        return;
      }
    }
    for (let i = 0; i < Math.min(start, inspectedQueue.length); i++) {
      if (!inspectedQueue[i].validation && inspectedQueue[i].alarmKey !== inspectedAlarm?.alarmKey) {
        setInspectedAlarm(inspectedQueue[i]);
        return;
      }
    }
  }, [queueIndex, inspectedQueue, inspectedAlarm?.alarmKey]);

  const handleUpdateAlarm = async (
    alarmKey: string,
    payload: { imei: string; status: AlarmStatus; acknowledgedBy: string; notes: string }
  ) => {
    const res = await api.updateAlarm(alarmKey, payload);
    setAlarms((prev) => {
      const next = prev.map((a) => (a.alarmKey === alarmKey ? res.data : a));
      setAlarmSummary(computeLocalAlarmSummary(next));
      return next;
    });
    setInspectedAlarm(res.data);
    setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setToasts((prev) => prev.filter((t) => t.key !== alarmKey));
    scheduleRefreshData(400);
    setReportRefreshToken((n) => n + 1);
  };

  const handleValidateAlarm = async (
    alarmKey: string,
    payload: {
      imei: string;
      ms06Id: number | null;
      isTrueAlarm: boolean;
      remark: string;
      acknowledgedBy: string;
    }
  ) => {
    const res = await api.validateAlarm(alarmKey, payload);
    setAlarms((prev) => {
      const next = prev.map((a) => (a.alarmKey === alarmKey ? res.data : a));
      setAlarmSummary(computeLocalAlarmSummary(next));
      return next;
    });
    setInspectedAlarm(res.data);
    setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setToasts((prev) => prev.filter((t) => t.key !== alarmKey));
    scheduleRefreshData(400);
    setReportRefreshToken((n) => n + 1);
  };

  const handleQuickStatus = async (alarm: AlarmRecord, status: AlarmStatus) => {
    const op = safeStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
    try {
      await handleUpdateAlarm(alarm.alarmKey, {
        imei: alarm.imei,
        status,
        acknowledgedBy: op,
        notes: alarm.notes || '',
      });
      toast.success(
        status === 'acknowledged'
          ? `Alarm ${alarm.trackerName} di-ACK.`
          : status === 'resolved'
          ? `Alarm ${alarm.trackerName} ditandai Resolved.`
          : `Status alarm ${alarm.trackerName} dibuka kembali.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui status alarm.');
    }
  };

  const handleBulkAck = async (owner?: string) => {
    const op = safeStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
    try {
      const res = await api.bulkAcknowledge({
        imei: selectedImei || undefined,
        owner: owner || undefined,
        acknowledgedBy: op,
      });
      await refreshData();
      setReportRefreshToken((n) => n + 1);
      toast.success(`Berhasil ACK ${res.data.updatedCount} alarm open.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menjalankan ACK massal.');
    }
  };

  const handleBulkValidate = async (payload: {
    imei?: string;
    owner?: string;
    category?: string;
    severity?: string;
    status?: string;
    alarmKeys?: string[];
    isTrueAlarm: boolean;
    remark: string;
  }) => {
    const op = safeStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
    const res = await api.bulkValidate({
      ...payload,
      acknowledgedBy: op,
    });
    await refreshData();
    setReportRefreshToken((n) => n + 1);
    return res.data;
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-canvas">
        <FullScreenLoader
          open
          label="Memeriksa sesi autentikasi ..."
          sublabel="Menghubungkan ke server produksi"
        />
      </div>
    );
  }

  if (!user && authNetworkError) {
    return (
      <div className="min-h-dvh bg-canvas text-ink flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-surface border border-line shadow-card p-6 sm:p-7 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-critical-soft border border-critical-line text-critical flex items-center justify-center">
            <WifiOff className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-ink">Koneksi Terputus</h1>
            <p className="text-sm text-ink-secondary leading-relaxed">{authNetworkError}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={authRetrying}
              onClick={() => void checkAuthSession({ isRetry: true })}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-control bg-accent text-white text-sm font-semibold hover:brightness-110 transition cursor-pointer disabled:opacity-60"
            >
              {authRetrying ? (
                <>
                  <InlineButtonLoader color="#ffffff" size="xs" />
                  Menghubungkan...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  Coba Lagi
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] text-ink-muted">
            Aplikasi akan menyambung ulang secara otomatis saat koneksi internet kembali tersedia.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        serverUrl={serverUrl}
        initialNotice={authNotice}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((v) => !v)}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink transition-colors">
      <a href="#main-content" className="msd-skip-link no-print">
        Lewati ke konten utama
      </a>
      <Toaster
        theme={darkMode ? 'dark' : 'light'}
        position="top-right"
        richColors
        closeButton
        toastOptions={{ className: 'font-sans text-xs' }}
      />
      <FullScreenLoader
        open={
          loggingOut ||
          syncing ||
          (initialDataLoading && devices.length === 0 && alarms.length === 0)
        }
        label={
          loggingOut
            ? 'Menutup sesi...'
            : syncing
            ? 'Menyinkronkan data...'
            : 'Memuat armada & alarm produksi...'
        }
        sublabel={
          loggingOut
            ? 'Membersihkan autentikasi akun'
            : syncing
            ? 'Mengambil pembaruan terbaru unit dan alarm produksi'
            : 'Menyinkronkan lokasi unit, status jaringan, dan feed alarm 24 jam'
        }
      />
      <header className="no-print sticky top-0 z-30 bg-surface-glass backdrop-blur-md border-b border-line shadow-card">
        <div className="w-full max-w-[2400px] mx-auto px-4 sm:px-6 xl:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-control bg-white p-1.5 flex items-center justify-center shadow-xs ring-1 ring-line shrink-0">
                <img
                  src="/icons/logo.png"
                  alt="MineSafeDrive"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="leading-tight">
                <img
                  src={darkMode ? '/icons/label-dark.png' : '/icons/label-light.png'}
                  alt="MineSafeDrive"
                  className="h-4 sm:h-[18px] w-auto object-contain"
                />
                <div className="text-[11px] text-ink-secondary mt-0.5">
                  Fleet Safety &amp; Fatigue Monitoring
                </div>
              </div>
            </div>

            <nav
              aria-label="Navigasi utama"
              className="hidden md:flex items-center gap-1 bg-surface-subtle p-1 rounded-control border border-line"
            >
              <button
                type="button"
                onClick={() => setTab('live')}
                aria-current={tab === 'live' ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'live'
                    ? 'bg-surface-elevated text-accent shadow-card border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                Live Operations
                {alarmSummary.open > 0 && (
                  <span
                    className="px-1.5 rounded-full text-[10px] bg-critical-solid text-white font-bold tabular-nums"
                    aria-label={`${alarmSummary.open} alarm open`}
                  >
                    {alarmSummary.open}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('streaming')}
                aria-current={tab === 'streaming' ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'streaming'
                    ? 'bg-surface-elevated text-accent shadow-card border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <Video className="w-3.5 h-3.5" aria-hidden="true" />
                Streaming
              </button>
              <button
                type="button"
                onClick={() => setTab('reports')}
                aria-current={tab === 'reports' ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'reports'
                    ? 'bg-surface-elevated text-accent shadow-card border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                Reports &amp; Analytics
              </button>
              <button
                type="button"
                onClick={() => setTab('fleet')}
                aria-current={tab === 'fleet' ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'fleet'
                    ? 'bg-surface-elevated text-accent shadow-card border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                Fleet ({devices.length})
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="status"
              aria-live="polite"
              className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-subtle border border-line text-xs"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  sseConnected && health?.status === 'ok'
                    ? 'bg-live msd-dot-live animate-pulse'
                    : 'bg-warning'
                }`}
                aria-hidden="true"
              />
              <span className="font-mono font-bold tracking-wide text-[11px] text-ink">SERVER</span>
              <span className="text-ink-muted" aria-hidden="true">|</span>
              <span className="text-ink-secondary font-mono text-[11px] tabular-nums">
                Sync {formatRelativeTime(health?.lastSyncAt)}
              </span>
            </div>

            <div
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-soft border border-accent-line text-xs font-semibold text-accent"
              title={`Login sebagai ${user.userId}`}
            >
              <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[110px] truncate">{user.userId}</span>
            </div>

            <button
              type="button"
              onClick={() => setWebhookModalOpen(true)}
              aria-label="Pengaturan Outbound Webhook (WhatsApp / n8n)"
              title={
                webhookActive
                  ? 'Outbound Webhook Aktif — klik untuk pengaturan & log'
                  : 'Pengaturan Outbound Webhook (WhatsApp / n8n)'
              }
              className={`relative p-2 rounded-lg border transition-colors cursor-pointer flex items-center justify-center ${
                webhookActive
                  ? 'bg-live-soft border-live-line text-live'
                  : 'bg-surface-subtle border-line text-ink-secondary hover:text-accent hover:border-accent-line'
              }`}
            >
              <Webhook className="w-4 h-4" aria-hidden="true" />
              {webhookActive && (
                <span
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-live"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              onClick={handleForceSync}
              disabled={syncing}
              aria-busy={syncing}
              aria-label="Sinkronisasi data armada dan alarm sekarang"
              title="Sinkronisasi sekarang"
              className="p-2 rounded-lg bg-surface-subtle border border-line text-ink-secondary hover:text-accent hover:border-accent-line transition-colors cursor-pointer flex items-center justify-center disabled:opacity-60"
            >
              {syncing ? (
                <AppLoader variant="orbit" size="xs" color="#0ea5e9" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <div className="inline-flex items-center rounded-lg border border-line bg-surface-subtle overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  setSoundEnabled((v) => {
                    const next = !v;
                    if (next) {
                      previewAlarmSound('critical');
                      if (
                        typeof window !== 'undefined' &&
                        'Notification' in window &&
                        Notification.permission === 'default'
                      ) {
                        Notification.requestPermission().catch(() => {});
                      }
                    }
                    return next;
                  })
                }
                aria-label={soundEnabled ? 'Matikan suara alarm' : 'Aktifkan suara alarm'}
                aria-pressed={soundEnabled}
                className={`p-2 transition-colors cursor-pointer ${
                  soundEnabled
                    ? 'bg-accent-soft text-accent hover:brightness-110'
                    : 'text-ink-secondary hover:text-ink'
                }`}
                title={soundEnabled ? 'Matikan suara alarm' : 'Aktifkan suara alarm'}
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  const order: AlertScope[] = ['high_plus', 'critical_only', 'all'];
                  const next = order[(order.indexOf(alertScope) + 1) % order.length];
                  setAlertScope(next);
                  safeStorage.setItem('ms06_alert_scope', next);
                  toast.info(`Filter Popup & Suara: ${ALERT_SCOPE_META[next].label}`, {
                    description: ALERT_SCOPE_META[next].desc,
                  });
                }}
                aria-label={`Filter popup dan suara alarm: ${ALERT_SCOPE_META[alertScope].label}. Klik untuk mengganti mode.`}
                title={`${ALERT_SCOPE_META[alertScope].label} — ${ALERT_SCOPE_META[alertScope].desc} (klik untuk ganti)`}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-2 border-l border-line text-[10px] sm:text-[11px] font-bold text-ink-secondary hover:text-ink hover:bg-surface-elevated transition-colors cursor-pointer"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${ALERT_SCOPE_META[alertScope].dotClass}`}
                  aria-hidden="true"
                />
                <span>{ALERT_SCOPE_META[alertScope].short}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label={darkMode ? 'Beralih ke tema terang' : 'Beralih ke tema gelap'}
              aria-pressed={darkMode}
              className="p-2 rounded-lg bg-surface-subtle border border-line text-ink-secondary hover:text-ink hover:border-accent-line transition-colors cursor-pointer"
              title="Ganti tema Gelap/Terang"
            >
              {darkMode ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-busy={loggingOut}
              aria-label="Keluar dan ganti akun"
              title="Keluar & ganti akun"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-critical-soft hover:brightness-110 border border-critical-line text-xs font-semibold text-critical transition-colors cursor-pointer disabled:opacity-50"
            >
              {loggingOut ? (
                <InlineButtonLoader color="#fb7185" size="xs" />
              ) : (
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{loggingOut ? 'Keluar...' : 'Keluar'}</span>
            </button>
          </div>
        </div>
      </header>

      {(networkOffline || serverUnreachable) && (
        <div
          role="status"
          aria-live="polite"
          className="no-print bg-critical-soft border-b border-critical-line text-critical"
        >
          <div className="w-full max-w-[2400px] mx-auto px-4 sm:px-6 xl:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {networkOffline
                  ? 'Koneksi internet perangkat terputus — menampilkan data terakhir. Menunggu jaringan kembali...'
                  : 'Koneksi ke server MineSafeDrive sedang terganggu — menampilkan data terakhir sambil menyambung ulang...'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSseReconnectSeq((n) => n + 1);
                void refreshData();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface border border-critical-line text-critical font-semibold hover:brightness-105 transition cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Coba Lagi
            </button>
          </div>
        </div>
      )}

      <main id="main-content" className="w-full max-w-[2400px] mx-auto px-4 sm:px-6 xl:px-8 py-5 pb-24 md:pb-6">
        {tab === 'live' && (
          <ErrorBoundary sectionName="Live Operation" resetKey={tab}>
            <LiveOperationsView
              userId={user.userId}
              devices={devices}
              accountGroups={accountGroups}
              escalations={escalations}
              alarms={alarms}
              recentAlarmKeys={recentAlarmKeys}
              alarmSummary={alarmSummary}
              selectedImei={selectedImei}
              darkMode={darkMode}
              cartoDarkUrl={cartoDarkUrl}
              customMaps={customMaps}
              onCustomMapsChange={setCustomMaps}
              onSelectDevice={setSelectedImei}
              onOpenLiveVideo={(dev) => setLiveVideoTarget({ device: dev, channel: 1 })}
              onInspectAlarm={handleInspectAlarm}
              onQuickStatus={handleQuickStatus}
              onBulkAck={handleBulkAck}
              onBulkValidate={handleBulkValidate}
            />
          </ErrorBoundary>
        )}
        {tab === 'streaming' && (
          <ErrorBoundary sectionName="Streaming" resetKey={tab}>
            <Suspense
              fallback={
                <div className="min-h-[50vh] flex items-center justify-center">
                  <AppLoader variant="orbit" size="md" label="Memuat modul Streaming..." />
                </div>
              }
            >
              <StreamingView devices={devices} accountGroups={accountGroups} />
            </Suspense>
          </ErrorBoundary>
        )}
        {tab === 'reports' && (
          <ErrorBoundary sectionName="Reports & Analytics" resetKey={tab}>
            <Suspense
              fallback={
                <div className="min-h-[50vh] flex items-center justify-center">
                  <AppLoader variant="orbit" size="md" label="Memuat modul Reports & Analytics..." />
                </div>
              }
            >
              <ReportsView
                devices={devices}
                accountGroups={accountGroups}
                darkMode={darkMode}
                cartoDarkUrl={cartoDarkUrl}
                customMaps={customMaps}
                refreshToken={reportRefreshToken}
                onInspectAlarm={handleInspectAlarm}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {tab === 'fleet' && (
          <ErrorBoundary sectionName="Fleet Devices" resetKey={tab}>
            <Suspense
              fallback={
                <div className="min-h-[50vh] flex items-center justify-center">
                  <AppLoader variant="orbit" size="md" label="Memuat modul Fleet..." />
                </div>
              }
            >
              <FleetView
                devices={devices}
                accountGroups={accountGroups}
                onOpenLiveVideo={(dev) => setLiveVideoTarget({ device: dev, channel: 1 })}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      {/* Mobile / Tablet Bottom Navigation Bar (44px+ touch targets + safe-area) */}
      <nav
        aria-label="Navigasi mobile"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-surface-glass backdrop-blur-md border-t border-line px-2 pt-1.5 msd-safe-bottom"
      >
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => setTab('live')}
            aria-current={tab === 'live' ? 'page' : undefined}
            className={`relative min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-control text-[11px] font-semibold transition-colors cursor-pointer ${
              tab === 'live'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Bell className="w-4 h-4" aria-hidden="true" />
            <span>Live</span>
            {alarmSummary.open > 0 && (
              <span className="absolute top-1 right-2 px-1.5 rounded-full text-[9px] bg-critical-solid text-white font-bold tabular-nums">
                {alarmSummary.open}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('streaming')}
            aria-current={tab === 'streaming' ? 'page' : undefined}
            className={`min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-control text-[11px] font-semibold transition-colors cursor-pointer ${
              tab === 'streaming'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Video className="w-4 h-4" aria-hidden="true" />
            <span>Streaming</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('reports')}
            aria-current={tab === 'reports' ? 'page' : undefined}
            className={`min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-control text-[11px] font-semibold transition-colors cursor-pointer ${
              tab === 'reports'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <BarChart3 className="w-4 h-4" aria-hidden="true" />
            <span>Reports</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('fleet')}
            aria-current={tab === 'fleet' ? 'page' : undefined}
            className={`min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-control text-[11px] font-semibold transition-colors cursor-pointer ${
              tab === 'fleet'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Truck className="w-4 h-4" aria-hidden="true" />
            <span className="tabular-nums">Fleet ({devices.length})</span>
          </button>
        </div>
      </nav>

      <AlarmDetailDrawer
        alarm={inspectedAlarm}
        queueIndex={queueIndex}
        queueTotal={inspectedQueue.length}
        hasPrev={hasPrevAlarm}
        hasNext={hasNextAlarm}
        unvalidatedRemaining={unvalidatedRemainingInQueue}
        onPrev={handlePrevAlarm}
        onNext={handleNextAlarm}
        onNextUnvalidated={unvalidatedRemainingInQueue > 0 ? handleNextUnvalidatedAlarm : undefined}
        onOpenLiveVideo={
          inspectedAlarm
            ? (() => {
                const matchDev = devices.find(
                  (d) => d.imei === inspectedAlarm.imei && d.online && d.accOn === true
                );
                return matchDev
                  ? () => setLiveVideoTarget({ device: matchDev, channel: 1 })
                  : undefined;
              })()
            : undefined
        }
        onClose={() => setInspectedAlarm(null)}
        onUpdateStatus={handleUpdateAlarm}
        onValidateAlarm={handleValidateAlarm}
      />

      <LiveVideoModal
        device={
          liveVideoTarget
            ? devices.find((d) => d.imei === liveVideoTarget.device.imei) || liveVideoTarget.device
            : null
        }
        initialChannel={liveVideoTarget?.channel || 1}
        onClose={() => setLiveVideoTarget(null)}
      />

      <WebhookSettingsModal
        open={webhookModalOpen}
        userId={user.userId}
        onClose={() => setWebhookModalOpen(false)}
        onStatusChanged={setWebhookActive}
      />

      {/* PERF-FE-02: Popup Alarm Toast terisolasi agar timer 1 detik tidak me-render ulang seluruh App */}
      <AlarmToastStack
        toasts={toasts}
        drawerOpen={Boolean(inspectedAlarm)}
        overflowCount={suppressedBurstCount}
        onDismiss={(key) =>
          setToasts((prev) => {
            const next = prev.filter((t) => t.key !== key);
            if (next.length === 0) setSuppressedBurstCount(0);
            return next;
          })
        }
        onDismissAll={() => {
          setToasts([]);
          setSuppressedBurstCount(0);
        }}
        onViewFeed={() => {
          setTab('live');
          setSuppressedBurstCount(0);
        }}
        onInspect={(alarm) => handleInspectAlarm(alarm, alarms)}
        onQuickAck={handleQuickStatus}
      />
    </div>
  );
}

export default App;
