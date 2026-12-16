// BEFE-06: Safe wrapper untuk localStorage (tahan WebView ketat / Private Browsing / QuotaExceeded)
export const safeStorage = {
  getItem(key: string): string | null {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): boolean {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return false;
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  removeItem(key: string): boolean {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return false;
      window.localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  },
};

// BEFE-02: Sinkronisasi event autentikasi (login / ganti akun / logout) antar tab browser
export interface AuthSyncEvent {
  type: 'login' | 'logout';
  userId?: string | null;
  nonce?: string;
  ts?: number;
}

const AUTH_SYNC_CHANNEL = 'minesafedrive-auth-sync';
const AUTH_SYNC_STORAGE_KEY = 'msd_auth_sync_event';

export function broadcastAuthEvent(event: { type: 'login' | 'logout'; userId?: string | null }): void {
  const payload: AuthSyncEvent = {
    type: event.type,
    userId: event.userId ?? null,
    nonce: `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    ts: Date.now(),
  };

  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      const ch = new BroadcastChannel(AUTH_SYNC_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    } catch {}
  }

  // Fallback untuk browser tanpa BroadcastChannel (memicu window 'storage' event di tab lain)
  safeStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(payload));
}

export function subscribeAuthEvents(handler: (event: AuthSyncEvent) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const seenNonces = new Set<string>();
  const dispatch = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const evt = raw as AuthSyncEvent;
    if (evt.type !== 'login' && evt.type !== 'logout') return;
    if (evt.nonce) {
      if (seenNonces.has(evt.nonce)) return;
      seenNonces.add(evt.nonce);
      if (seenNonces.size > 50) {
        const first = seenNonces.values().next().value;
        if (first) seenNonces.delete(first);
      }
    }
    handler(evt);
  };

  let channel: BroadcastChannel | null = null;
  if ('BroadcastChannel' in window) {
    try {
      channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
      channel.onmessage = (msg) => dispatch(msg.data);
    } catch {
      channel = null;
    }
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTH_SYNC_STORAGE_KEY || !e.newValue) return;
    try {
      dispatch(JSON.parse(e.newValue));
    } catch {}
  };
  window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener('storage', onStorage);
    if (channel) {
      try {
        channel.close();
      } catch {}
    }
  };
}
