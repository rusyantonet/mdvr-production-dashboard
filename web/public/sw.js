/* MineSafeDrive — Service Worker (PWA) */
// BEFE-06: Token __MSD_SW_VERSION__ otomatis diisi unik pada setiap Vite production build
const CACHE_VERSION = '__MSD_SW_VERSION__';
const CACHE_NAME = CACHE_VERSION.startsWith('__')
  ? 'minesafedrive-shell-dev'
  : `minesafedrive-shell-${CACHE_VERSION}`;
const SHELL_ASSETS = [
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
      .then((cache) =>
        // Cache per-aset (tidak all-or-nothing) agar kegagalan 1 ikon tidak menggagalkan cache '/'
        Promise.allSettled(
          SHELL_ASSETS.map(async (assetUrl) => {
            const res = await fetch(assetUrl, { cache: 'no-cache' });
            if (res && res.ok) {
              await cache.put(assetUrl, res);
            }
          })
        )
      )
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

function buildOfflineFallbackResponse() {
  const html =
    '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - MineSafeDrive</title>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#020617;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}.card{max-width:380px;width:100%;background:#0f172a;border:1px solid #1e293b;border-radius:16px;padding:24px;box-shadow:0 16px 40px rgba(0,0,0,.45)}h2{margin:0 0 8px;font-size:20px}p{margin:0;font-size:13px;line-height:1.5;color:#94a3b8}.btn{display:inline-flex;align-items:center;justify-content:center;margin-top:18px;padding:10px 20px;border:0;border-radius:10px;background:#0284c7;color:#fff;font-size:14px;font-weight:700;text-decoration:none;cursor:pointer;transition:opacity .15s,transform .1s}.btn:hover{background:#0369a1}.btn:active{transform:scale(.98)}.btn.busy{opacity:.7;pointer-events:none}.hint{margin-top:12px;font-size:11px;color:#64748b}</style>' +
    '</head><body><div class="card"><h2>Koneksi Terputus</h2><p>Tidak dapat menghubungi server MineSafeDrive. Periksa koneksi internet Anda lalu coba lagi.</p>' +
    '<a id="retry-btn" class="btn" href="/">Coba Lagi</a>' +
    '<p id="retry-hint" class="hint"></p></div>' +
    '<script>(function(){var b=document.getElementById("retry-btn"),h=document.getElementById("retry-hint");if(b){b.addEventListener("click",function(){b.classList.add("busy");b.textContent="Menghubungkan kembali...";if(h)h.textContent="Mencoba menghubungi server MineSafeDrive...";});}window.addEventListener("online",function(){if(h)h.textContent="Koneksi kembali terdeteksi, memuat ulang...";window.location.replace("/");});})();</script>' +
    '</body></html>';
  return new Response(html, {
    status: 503,
    statusText: 'Service Unavailable',
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

async function fetchNavigationWithRetry(req) {
  try {
    return await fetch(req);
  } catch (firstErr) {
    // 1x auto-retry singkat (500 ms) dengan cache: 'no-store' untuk menangani wake-up jaringan HP / transisi Wi-Fi <-> 4G
    await new Promise((resolve) => setTimeout(resolve, 500));
    return fetch(new Request(req.url, { cache: 'no-store', credentials: 'same-origin' }));
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Jangan pernah intercept request lintas domain (tile OSM/Esri/CARTO, Google Fonts, dll)
  if (url.origin !== self.location.origin) return;

  // Jangan pernah cache/intercept API realtime, SSE /api/stream, auth, media, tile GeoTIFF, atau custom audio /sounds/*
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/sounds/')) return;

  // Navigasi halaman (HTML): Network-Only + 1x auto-retry; jika server mati/offline langsung tampilkan layar "Koneksi Terputus"
  if (req.mode === 'navigate') {
    event.respondWith(
      fetchNavigationWithRetry(req).catch(() => buildOfflineFallbackResponse())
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
