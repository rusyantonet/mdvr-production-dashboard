/* MineSafeDrive — Service Worker (PWA) */
const CACHE_NAME = 'minesafedrive-shell-v2';
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icons/logo.png',
  '/icons/label-dark.png',
  '/icons/label-light.png',
  '/icons/favicon-64.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Jangan pernah intercept request lintas domain (tile OSM/Esri/CARTO, Google Fonts, dll)
  if (url.origin !== self.location.origin) return;

  // Jangan pernah cache/intercept API realtime, SSE /api/stream, auth, media, atau tile GeoTIFF
  if (url.pathname.startsWith('/api/')) return;

  // Navigasi halaman (HTML): Network-First agar selalu dapat build terbaru, fallback cache jika offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          if (cached) return cached;
          return new Response(
            '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - MineSafeDrive</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#020617;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center;padding:24px}.card{max-width:360px;background:#0f172a;border:1px solid #1e293b;border-radius:16px;padding:24px}button{margin-top:16px;padding:10px 18px;border:0;border-radius:10px;background:#0284c7;color:#fff;font-weight:700;cursor:pointer}</style></head><body><div class="card"><h2>Koneksi Terputus</h2><p style="font-size:13px;color:#94a3b8">Tidak dapat menghubungi server MineSafeDrive. Periksa koneksi internet Anda lalu coba lagi.</p><button onclick="location.reload()">Coba Lagi</button></div></body></html>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // Hashed static assets (/assets/*) & icons (/icons/*): Cache-First
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
    })
  );
});
