/**
 * FriendsApp — Service Worker v5.0
 * Producer: An Uwakmfon Theophilus Production
 *
 * ✅ v5.0 Engineering Standards:
 *   1. Network-first for API (Supabase) — never stale
 *   2. Cache-first for static assets (fonts, CDN scripts)
 *   3. Network-first for app shell (index.html, style.css, app.js)
 *   4. Offline fallback page with wifi-off message
 *   5. Cache versioning for clean invalidation
 *   6. Message-based cache coordination with app
 *   7. Background sync hook (future-ready)
 *   8. Push notifications (future-ready)
 */

const APP_VERSION    = 'v5.0.0';
const STATIC_CACHE   = `friendsapp-static-${APP_VERSION}`;
const RUNTIME_CACHE  = `friendsapp-runtime-${APP_VERSION}`;

// Assets to pre-cache on install (app shell)
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/css/style.css',
  '/js/app.js',
  '/manifest.json',
];

// External CDN assets (best-effort cache on first use)
const CDN_ASSETS = [
  'https://unpkg.com/lucide@latest/dist/umd/lucide.min.js',
  'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap',
];

// ─── INSTALL ──────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);

      // Pre-cache app shell (critical path)
      await Promise.allSettled(
        PRECACHE_ASSETS.map(url =>
          cache.add(url).catch(err =>
            console.warn(`[SW] Failed to precache: ${url}`, err.message)
          )
        )
      );

      // Best-effort cache CDN assets
      await Promise.allSettled(
        CDN_ASSETS.map(url =>
          cache.add(url).catch(() => null)
        )
      );

      console.log(`[SW ${APP_VERSION}] Installed & cached app shell`);
      await self.skipWaiting();
    })()
  );
});

// ─── ACTIVATE ─────────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Clean up ALL old caches
      const cacheNames = await caches.keys();
      const deletions = cacheNames
        .filter(name => name !== STATIC_CACHE && name !== RUNTIME_CACHE)
        .map(name => {
          console.log(`[SW] Deleting old cache: ${name}`);
          return caches.delete(name);
        });
      await Promise.all(deletions);
      await self.clients.claim();
      console.log(`[SW ${APP_VERSION}] Activated. Clients claimed.`);
    })()
  );
});

// ─── FETCH STRATEGY ───────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET, chrome-extension, and dev-only requests
  if (request.method !== 'GET') return;
  if (!url.protocol.startsWith('http')) return;
  if (url.hostname === 'localhost' && url.pathname.includes('hot-update')) return;

  // ── SUPABASE API: Network-only ────────────────────────────────
  // Never cache auth tokens or data — always fresh from server
  if (url.hostname.includes('supabase.co')) {
    event.respondWith(networkOnly(request));
    return;
  }

  // ── ibb.co IMAGE CDN: Cache-first ────────────────────────────
  if (url.hostname.includes('i.ibb.co')) {
    event.respondWith(cacheFirst(request, RUNTIME_CACHE));
    return;
  }

  // ── Google Fonts: Cache-first ─────────────────────────────────
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // ── CDN Assets (lucide, supabase-js): Cache-first ─────────────
  if (
    url.hostname === 'cdnjs.cloudflare.com' ||
    url.hostname === 'unpkg.com' ||
    url.hostname === 'cdn.jsdelivr.net'
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // ── App Shell (HTML, CSS, JS): Network-first → cache fallback ─
  if (
    url.origin === self.location.origin ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname === '/'
  ) {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  // ── Images & Avatars from Supabase Storage: Cache-first ───────
  if (
    request.destination === 'image' ||
    url.pathname.includes('/storage/v1/object/public/')
  ) {
    event.respondWith(cacheFirst(request, RUNTIME_CACHE));
    return;
  }

  // ── Default: Network-first ─────────────────────────────────────
  event.respondWith(networkFirst(request, RUNTIME_CACHE));
});

// ─── STRATEGY IMPLEMENTATIONS ─────────────────────────────────────────────────

/**
 * Network-only: Never touch cache.
 * Used for Supabase API calls — auth tokens, live data.
 */
async function networkOnly(request) {
  try {
    return await fetch(request);
  } catch (err) {
    return new Response(
      JSON.stringify({ error: 'Network unavailable', offline: true }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
}

/**
 * Cache-first: Return cache immediately, fetch on miss and cache result.
 * Used for static CDN assets, fonts — infrequently changing.
 */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return offlineFallback(request);
  }
}

/**
 * Network-first: Try network, fall back to cache.
 * Used for app shell (HTML, CSS, JS) — want latest version, but work offline.
 */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);

  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) {
      console.log(`[SW] Offline fallback from cache: ${request.url}`);
      return cached;
    }
    return offlineFallback(request);
  }
}

/**
 * Stale-while-revalidate: Return cache immediately, update in background.
 * Available for future use with profile data, etc.
 */
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const fetchPromise = fetch(request)
    .then(response => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);

  return cached || (await fetchPromise) || offlineFallback(request);
}

/**
 * Offline fallback — shown when network fails and cache misses.
 * For document requests: rich offline page.
 * For assets: minimal 503.
 */
async function offlineFallback(request) {
  if (request.destination === 'document' || request.mode === 'navigate') {
    // Try serving cached index.html first
    const cachedIndex = await caches.match('/index.html');
    if (cachedIndex) return cachedIndex;

    // Last-resort: inline offline page
    return new Response(
      `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FriendsApp — Offline</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #050505;
      color: #f5f5f7;
      font-family: 'Space Grotesk', system-ui, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      text-align: center;
      padding: 24px;
    }
    .container { max-width: 320px; }
    .icon {
      width: 72px; height: 72px;
      border-radius: 50%;
      background: rgba(255, 159, 10, 0.15);
      border: 1px solid rgba(255, 159, 10, 0.3);
      display: flex; align-items: center; justify-content: center;
      margin: 0 auto 20px;
      font-size: 32px;
    }
    h1 { font-size: 22px; font-weight: 700; margin-bottom: 10px; }
    p {
      color: rgba(245,245,247,0.55);
      font-size: 14px;
      line-height: 1.6;
      margin-bottom: 24px;
    }
    .cached-note {
      background: rgba(10,132,255,0.1);
      border: 1px solid rgba(10,132,255,0.2);
      border-radius: 12px;
      padding: 12px 16px;
      font-size: 13px;
      color: rgba(245,245,247,0.7);
      margin-bottom: 24px;
    }
    button {
      background: #FF453A;
      color: #fff;
      border: none;
      padding: 12px 28px;
      border-radius: 999px;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      width: 100%;
      transition: background 0.15s;
    }
    button:hover { background: #FF6961; }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon">📡</div>
    <h1>You're offline</h1>
    <p>FriendsApp needs a connection to load fresh content. Your last posts are saved locally.</p>
    <div class="cached-note">
      💾 Cached posts will appear automatically when the app reconnects.
    </div>
    <button onclick="window.location.reload()">Try Again</button>
  </div>
</body>
</html>`,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  return new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain' },
  });
}

// ─── MESSAGE HANDLER ──────────────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  const { type } = event.data || {};

  if (type === 'SKIP_WAITING') {
    console.log('[SW] Skipping waiting — activating new version');
    self.skipWaiting();
  }

  if (type === 'CLEAN_CACHES') {
    caches.keys().then(names =>
      Promise.all(
        names.map(name =>
          (name !== STATIC_CACHE && name !== RUNTIME_CACHE)
            ? caches.delete(name)
            : Promise.resolve()
        )
      )
    );
  }

  if (type === 'GET_VERSION') {
    event.ports?.[0]?.postMessage({ version: APP_VERSION });
  }
});

// ─── BACKGROUND SYNC (future-ready) ──────────────────────────────────────────
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-posts') {
    event.waitUntil(syncOfflinePosts());
  }
});

async function syncOfflinePosts() {
  // Future: read queued offline posts from IndexedDB and POST to Supabase
  console.log('[SW] Background sync: sync-posts triggered');
}

// ─── PUSH NOTIFICATIONS (future-ready) ───────────────────────────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return;
  const data = event.data.json();

  const options = {
    body:    data.body    || 'You have a new notification from FriendsApp',
    icon:    data.icon    || 'https://i.ibb.co/0yJxhQmF/6fa2d7f2-93e0-4437-b686-4090a0f5ad0e.jpg',
    badge:   data.badge   || 'https://i.ibb.co/0yJxhQmF/6fa2d7f2-93e0-4437-b686-4090a0f5ad0e.jpg',
    vibrate: [100, 50, 100],
    tag:     data.tag     || 'friendsapp-notification',
    renotify: true,
    data: { url: data.url || '/' },
    actions: [
      { action: 'open',    title: 'Open FriendsApp' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'FriendsApp ⚡', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(clientList => {
        // Focus existing window if available
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            return client.focus();
          }
        }
        // Otherwise open new window
        if (clients.openWindow) return clients.openWindow(url);
      })
  );
});