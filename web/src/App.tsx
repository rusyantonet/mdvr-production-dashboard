import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Check,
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
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { api, setUnauthorizedHandler } from './api';
import { AlarmDetailDrawer } from './components/AlarmDetailDrawer';
import { AppLoader, FullScreenLoader, InlineButtonLoader } from './components/AppLoader';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FleetView } from './components/FleetView';
import { LiveOperationsView } from './components/LiveOperationsView';
import { LiveVideoModal } from './components/LiveVideoModal';
import { LoginPage } from './components/LoginPage';
import { ReportsView } from './components/ReportsView';
import { SnapshotThumbnail } from './components/SnapshotThumbnail';
import { WebhookSettingsModal } from './components/WebhookSettingsModal';
import { StreamingView } from './components/streaming/StreamingView';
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
import {
  formatEventLabel,
  formatRelativeTime,
  formatTimeOnly,
  severityAccentClass,
  severityBadgeClass,
} from './utils/format';
import { playAlarmSound, previewAlarmSound } from './utils/sound';

type TabKey = 'live' | 'streaming' | 'reports' | 'fleet';
const TOAST_TTL_MS = 60_000; // 1 menit auto-close

interface ToastAlarm {
  key: string;
  alarm: AlarmRecord;
  remainingMs: number;
}

export function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [serverUrl, setServerUrl] = useState<string>('');
  const [cartoDarkUrl, setCartoDarkUrl] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [tab, setTab] = useState<TabKey>('live');
  const [darkMode, setDarkMode] = useState(() => (localStorage.getItem('ms06_theme') || 'dark') === 'dark');
  const [soundEnabled, setSoundEnabled] = useState(() => (localStorage.getItem('ms06_sound') || 'true') === 'true');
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
  const [toasts, setToasts] = useState<ToastAlarm[]>([]);
  const [pausedToastKey, setPausedToastKey] = useState<string | null>(null);
  const pausedToastKeyRef = useRef<string | null>(null);
  pausedToastKeyRef.current = pausedToastKey;
  const [reportRefreshToken, setReportRefreshToken] = useState(0);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const knownAlarmKeysRef = useRef<Set<string>>(new Set());
  const hasInitializedAlarmsRef = useRef(false);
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
      if (soundRef.current) playAlarmSound(alarm.severity);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          if (alarm.severity === 'critical') navigator.vibrate([200, 80, 200]);
          else if (alarm.severity === 'high') navigator.vibrate(140);
        } catch (_) {}
      }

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

      setToasts((prev) =>
        [
          { key: alarm.alarmKey, alarm, remainingMs: TOAST_TTL_MS },
          ...prev.filter((t) => t.key !== alarm.alarmKey),
        ].slice(0, 3)
      );
      showSystemNotification(alarm);
    },
    [showSystemNotification]
  );

  const resetSessionData = useCallback(() => {
    setSseConnected(false);
    setInitialDataLoading(false);
    knownAlarmKeysRef.current.clear();
    hasInitializedAlarmsRef.current = false;
    setHealth(null);
    setDevices([]);
    setEscalations([]);
    setCustomMaps([]);
    setSelectedImei(null);
    setAlarms([]);
    setAlarmSummary({
      total: 0,
      open: 0,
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
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('ms06_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('ms06_sound', String(soundEnabled));
  }, [soundEnabled]);

  // Cek sesi login aktif saat aplikasi pertama kali dibuka
  useEffect(() => {
    let active = true;
    api
      .getAuthMe()
      .then((res) => {
        if (!active) return;
        if (res.serverUrl) setServerUrl(res.serverUrl);
        if (res.authenticated && res.user) {
          setUser(res.user);
          setCartoDarkUrl(res.mapConfig?.cartoDarkUrl ?? null);
          if (res.user.serverUrl) setServerUrl(res.user.serverUrl);
          localStorage.setItem('ms06_operator_name', res.user.userId);
        } else {
          setUser(null);
          setCartoDarkUrl(null);
        }
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    const t = setInterval(() => {
      setToasts((prev) => {
        if (prev.length === 0) return prev;
        const pausedKey = pausedToastKeyRef.current;
        const next: ToastAlarm[] = [];
        for (const item of prev) {
          if (item.key === pausedKey) {
            next.push(item);
          } else {
            const rem = item.remainingMs - 1000;
            if (rem > 0) next.push({ ...item, remainingMs: rem });
          }
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    try {
      const [hRes, fRes, aRes] = await Promise.all([
        api.getHealth(),
        api.getFleet(),
        api.getAlarms({ page: 1, limit: 5000 }),
      ]);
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
        console.error('Refresh error:', err);
      }
    }
  }, [user, triggerAlarmAlert]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setInitialDataLoading(true);
    refreshData().finally(() => {
      if (active) setInitialDataLoading(false);
    });
    const timer = setInterval(refreshData, 15000);

    // Saat kembali ke aplikasi di HP (layar nyala / pindah tab) atau sinyal pulih, langsung sync & reconnect SSE
    const onWake = () => {
      if (document.visibilityState === 'hidden') return;
      refreshData();
      setSseReconnectSeq((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);

    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [user, refreshData]);

  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/stream');
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener('connected', () => setSseConnected(true));

    es.addEventListener('fleet_update', () => {
      refreshData();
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
          refreshData();
          setReportRefreshToken((n) => n + 1);
          return;
        }
        const updated = payload as AlarmRecord;
        setAlarms((prev) => prev.map((a) => (a.alarmKey === updated.alarmKey ? updated : a)));
        setToasts((prev) => prev.map((t) => (t.key === updated.alarmKey ? { ...t, alarm: updated } : t)));
        setInspectedAlarm((curr) => (curr && curr.alarmKey === updated.alarmKey ? updated : curr));
        setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === updated.alarmKey ? updated : a)));
        refreshData();
        setReportRefreshToken((n) => n + 1);
      } catch (_) {}
    });

    return () => es.close();
  }, [user, refreshData, triggerAlarmAlert, sseReconnectSeq]);

  const handleLoginSuccess = (loggedInUser: AuthUser, mapConfig?: MapClientConfig) => {
    resetSessionData();
    setAuthNotice(null);
    setCartoDarkUrl(mapConfig?.cartoDarkUrl ?? null);
    if (loggedInUser.serverUrl) setServerUrl(loggedInUser.serverUrl);
    localStorage.setItem('ms06_operator_name', loggedInUser.userId);
    setUser(loggedInUser);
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
    setAlarms((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setInspectedAlarm(res.data);
    setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setToasts((prev) => prev.filter((t) => t.key !== alarmKey));
    refreshData();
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
    setAlarms((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setInspectedAlarm(res.data);
    setInspectedQueue((prev) => prev.map((a) => (a.alarmKey === alarmKey ? res.data : a)));
    setToasts((prev) => prev.filter((t) => t.key !== alarmKey));
    refreshData();
    setReportRefreshToken((n) => n + 1);
  };

  const handleQuickStatus = async (alarm: AlarmRecord, status: AlarmStatus) => {
    const op = localStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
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
    const op = localStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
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
    const op = localStorage.getItem('ms06_operator_name') || user?.userId || 'Dispatcher';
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

            <button
              type="button"
              onClick={() =>
                setSoundEnabled((v) => {
                  const next = !v;
                  if (next) {
                    previewAlarmSound('critical');
                    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
                      Notification.requestPermission().catch(() => {});
                    }
                  }
                  return next;
                })
              }
              aria-label={soundEnabled ? 'Matikan suara alarm' : 'Aktifkan suara alarm'}
              aria-pressed={soundEnabled}
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                soundEnabled
                  ? 'bg-accent-soft border-accent-line text-accent hover:brightness-110'
                  : 'bg-surface-subtle border-line text-ink-secondary hover:text-ink hover:border-line-strong'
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
            <StreamingView devices={devices} accountGroups={accountGroups} />
          </ErrorBoundary>
        )}
        {tab === 'reports' && (
          <ErrorBoundary sectionName="Reports & Analytics" resetKey={tab}>
            <ReportsView
              devices={devices}
              accountGroups={accountGroups}
              darkMode={darkMode}
              cartoDarkUrl={cartoDarkUrl}
              customMaps={customMaps}
              refreshToken={reportRefreshToken}
              onInspectAlarm={handleInspectAlarm}
            />
          </ErrorBoundary>
        )}
        {tab === 'fleet' && (
          <ErrorBoundary sectionName="Fleet Devices" resetKey={tab}>
            <FleetView
              devices={devices}
              accountGroups={accountGroups}
              onOpenLiveVideo={(dev) => setLiveVideoTarget({ device: dev, channel: 1 })}
            />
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

      {/* Popup Alarm Toast — Mobile: banner atas di bawah header (z-60); Desktop: sudut kanan bawah */}
      {toasts.length > 0 && (
        <div className="no-print fixed top-18 inset-x-3 md:top-auto md:left-auto md:bottom-5 md:right-5 z-[60] flex flex-col gap-2.5 md:w-96 max-h-[75vh] overflow-y-auto">
          {toasts.map(({ key, alarm, remainingMs }) => {
            const remainSec = Math.ceil(Math.max(0, remainingMs) / 1000);
            const pct = Math.max(0, Math.min(100, (remainingMs / TOAST_TTL_MS) * 100));
            const isPaused = pausedToastKey === key;
            const accent = severityAccentClass(alarm.severity);
            return (
              <div
                key={key}
                onMouseEnter={() => setPausedToastKey(key)}
                onMouseLeave={() => setPausedToastKey((curr) => (curr === key ? null : curr))}
                className={`animate-alarm-in rounded-card bg-surface-elevated/95 backdrop-blur-md border ${accent.border} shadow-modal overflow-hidden`}
              >
                <div className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className={`w-4 h-4 ${accent.icon} shrink-0`} />
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded border ${severityBadgeClass(alarm.severity)}`}
                      >
                        {alarm.severity}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-ink-muted">
                        {formatTimeOnly(alarm.occurredAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-semibold ${
                          isPaused
                            ? 'bg-accent-soft text-accent'
                            : 'bg-surface-subtle border border-line text-ink-secondary'
                        }`}
                        title={isPaused ? 'Timer dijeda saat cursor di atas notifikasi' : 'Auto-close countdown'}
                      >
                        {isPaused ? 'PAUSE' : `${remainSec}s`}
                      </span>
                      <button
                        type="button"
                        aria-label="Tutup notifikasi alarm"
                        onClick={() => setToasts((prev) => prev.filter((t) => t.key !== key))}
                        className="p-0.5 rounded text-ink-muted hover:text-ink transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex items-start gap-2.5">
                    {alarm.media?.snapshotUrl && (
                      <SnapshotThumbnail
                        src={alarm.media.snapshotUrl}
                        alt="Snapshot"
                        occurredAt={alarm.occurredAt}
                        readyAt={alarm.media.readyAt}
                        className="w-16 h-12 cursor-pointer"
                        onClick={() => {
                          handleInspectAlarm(alarm, alarms);
                          setToasts((prev) => prev.filter((t) => t.key !== key));
                        }}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm text-ink">
                        {formatEventLabel(alarm.eventName)}
                      </div>
                      <div className="text-xs text-ink-secondary mt-0.5">
                        {alarm.trackerName} · {alarm.speedKmh} km/h
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleInspectAlarm(alarm, alarms);
                        setToasts((prev) => prev.filter((t) => t.key !== key));
                      }}
                      className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer"
                    >
                      Detail
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickStatus(alarm, 'acknowledged')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-warning-soft hover:opacity-90 text-warning border border-warning-line transition-opacity cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" /> ACK
                    </button>
                  </div>
                </div>
                <div className="h-1 w-full bg-surface-subtle">
                  <div
                    className={`h-full ${accent.bar} transition-all duration-1000 ease-linear`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default App;
