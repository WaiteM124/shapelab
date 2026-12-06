/* ShapeLab service worker.
   Everything is same-origin and static. After the first visit the whole app
   (page, three.js, manifest, icons) is served from the cache, so it works offline.
   Bump VERSION whenever you want old caches to be thrown away. */
'use strict';

const VERSION = 'v2';
const CACHE = 'shapelab-' + VERSION;

// Must all succeed for the install to complete.
const CORE = ['./', 'index.html', 'lib/three.min.js', 'manifest.webmanifest'];
// Cached if present; a missing icon never blocks the install.
const OPTIONAL = ['icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'og-image.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE.map(u => new Request(u, { cache: 'reload' })));
    await Promise.allSettled(OPTIONAL.map(u => cache.add(new Request(u, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('shapelab-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Stale-while-revalidate: answer from the cache straight away, refresh it in the
// background when online. Updates therefore show up on the next launch.
async function respond(event) {
  const req = event.request;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });

  const refresh = fetch(req).then(res => {
    // Never cache redirects or errors (a cached redirect breaks navigations).
    if (res && res.ok && res.type === 'basic' && !res.redirected) cache.put(req, res.clone());
    return res;
  }).catch(() => null);

  if (hit) { event.waitUntil(refresh); return hit; }

  const res = await refresh;
  if (res) return res;
  if (req.mode === 'navigate') {
    const page = await cache.match('index.html');
    if (page) return page;
  }
  return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain' } });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;   // nothing external is ever requested
  event.respondWith(respond(event));
});
