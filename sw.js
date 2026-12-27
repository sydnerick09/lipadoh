const CACHE_NAME = 'gweno-pwa-v6';

// Keep the install step light. It used to pre-download index.html (about 264 KB),
// demo.html and store.html right after the first payment, competing with the
// receipt page for bandwidth. Only the small files the payment flow needs are
// cached up front; everything else is cached the first time it is visited.
const APP_SHELL = [
  '/receipt.html',
  '/payment-flow.js',
  '/manifest.webmanifest',
  '/demo-pwa.webmanifest',
  '/demo.html',
  '/icons/gweno-192.png'
];

const NAVIGATION_TIMEOUT_MS = 3500;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // One missing file must not make the whole install fail.
    await Promise.all(APP_SHELL.map(url => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('gweno-pwa-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Network first, but fall back to the cached copy if the network is slow
// (instead of leaving the customer on a blank screen on a weak connection).
async function networkFirstWithTimeout(request) {
  const cache = await caches.open(CACHE_NAME);
  const network = fetch(request).then(response => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  });
  const cached = await cache.match(request);
  if (!cached) return network.catch(async () => (await cache.match('/')) || Response.error());
  const slow = new Promise(resolve => setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS));
  return Promise.race([network.catch(() => cached), slow]);
}

// Serve instantly from cache and refresh it in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const refresh = fetch(request).then(response => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  });
  if (cached) { refresh.catch(() => {}); return cached; }
  return refresh;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never intercept API calls: balances, lookups and receipts must always be live.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstWithTimeout(request));
    return;
  }

  if (/\.(?:js|css|png|jpe?g|svg|webp|ico|webmanifest|woff2?)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
