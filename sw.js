const BUILD_VERSION = '202612240018-3d7c6e5533';
const SHELL_CACHE = `teacher-pwa-shell-${BUILD_VERSION}`;
const RUNTIME_CACHE = `teacher-pwa-runtime-${BUILD_VERSION}`;
const MAX_RUNTIME_ENTRIES = 60;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './apple-touch-icon.png',
  './icon-192.png',
];

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const overflow = keys.length - maxEntries;
      await Promise.all(keys.slice(0, overflow).map((req) => cache.delete(req)));
    }
  } catch {
    // Ignore cache trim errors
  }
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(SHELL_CACHE);
        await Promise.allSettled(
          APP_SHELL.map(async (assetUrl) => {
            const req = new Request(assetUrl, { cache: 'reload' });
            const res = await fetch(req);
            if (res && res.ok) {
              await cache.put(assetUrl, res);
            }
          })
        );
      } catch {
        // Ignore partial precache failure
      }
      // Only activate immediately on very first install (no active controller yet)
      if (!self.registration.active) {
        self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js') || url.pathname === '/sw.js') return;

  // Network-first for HTML page navigations so updates reach mobile/web users safely
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('text/html')) {
              const copy = res.clone();
              caches
                .open(SHELL_CACHE)
                .then((cache) => cache.put('./index.html', copy))
                .catch(() => {});
            }
          }
          return res;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match('./index.html'))
        )
    );
    return;
  }

  // Never serve cached HTML fallback for JS/CSS modules
  const isCodeAsset = /\.(js|mjs|css)(\?|$)/i.test(url.pathname);

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        const cachedCt = cached.headers?.get('content-type') || '';
        if (!isCodeAsset || !cachedCt.includes('text/html')) {
          return cached;
        }
      }
      return fetch(request, { cache: isCodeAsset ? 'no-cache' : 'default' }).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const ct = res.headers.get('content-type') || '';
          if (!isCodeAsset || !ct.includes('text/html')) {
            const copy = res.clone();
            caches
              .open(RUNTIME_CACHE)
              .then(async (cache) => {
                await cache.put(request, copy);
                await trimCache(RUNTIME_CACHE, MAX_RUNTIME_ENTRIES);
              })
              .catch(() => {});
          }
        }
        return res;
      });
    })
  );
});
