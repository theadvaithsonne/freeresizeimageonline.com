/*
 * Lets the tool work without a connection after a first visit, and be installed like an app.
 *
 * Rules it keeps to:
 *  - Only this site's own files. Requests to any other address (ads, the counters) are not touched at all.
 *  - Pages come from the network first, so visitors always get the newest version; the saved copy is used only when offline.
 *  - Build files and fonts never change under the same name, so the saved copy is used straight away.
 */
const CACHE = 'frio-v1';
const MAX_ENTRIES = 400;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

async function save(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]); // oldest first
}

async function fromNetworkFirst(event) {
  const { request } = event;
  try {
    const response = await fetch(request);
    event.waitUntil(save(request, response.clone()));
    return response;
  } catch (error) {
    const saved = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (saved) return saved;
    throw error;
  }
}

async function fromCacheFirst(event) {
  const saved = await caches.match(event.request);
  if (saved) return saved;
  const response = await fetch(event.request);
  event.waitUntil(save(event.request, response.clone()));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const unchanging = url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/fonts/');
  event.respondWith(unchanging ? fromCacheFirst(event) : fromNetworkFirst(event));
});
