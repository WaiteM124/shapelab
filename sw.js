/* ShapeLab service worker.
   Everything is same-origin and static. After the first visit the whole app
   (page, three.js, manifest, icons) is served from the cache, so it works offline.
   Bump VERSION on every deploy that changes a cached file: old caches are then thrown away. */
'use strict';

const VERSION = 'v3';
const CACHE = 'shapelab-' + VERSION;
// Caches from versions whose pages cannot reload themselves on update (see activate).
const LEGACY = ['shapelab-v1', 'shapelab-v2'];
// On a bad connection, give up on the network for a page after this long and use the cached copy.
const NET_TIMEOUT = 3000;
let reloadLegacy = null;   // set during activate when old pages need reloading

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
    const old = keys.filter(k => k.startsWith('shapelab-') && k !== CACHE);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
    // Pages from v3 on reload themselves (keeping the current shape) when a new version takes over.
    // Older pages can't, so reload them once here, otherwise they keep running the previous version.
    if (old.some(k => LEGACY.includes(k))) reloadLegacy = self.clients.matchAll({ type: 'window' });
  })().then(() => {
    // Only after activation: the reload's own request needs this worker to be active, so waiting
    // for it inside waitUntil would deadlock.
    if (reloadLegacy) reloadLegacy.then(wins => wins.forEach(c => { if (c.navigate) c.navigate(c.url).catch(() => null); }));
  }));
});

function refresh(cache, req) {
  return fetch(req).then(res => {
    // Never cache redirects or errors (a cached redirect breaks navigations).
    if (res && res.ok && res.type === 'basic' && !res.redirected) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
}

function offline() {
  return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain' } });
}

// Pages: network first, so a deploy shows up on the very next load. Offline (or after NET_TIMEOUT on a
// bad connection) the cached page is used instead, and the network answer still refreshes the cache.
async function page(event) {
  const req = event.request;
  const cache = await caches.open(CACHE);
  const net = refresh(cache, req);
  const res = await Promise.race([net, new Promise(r => setTimeout(r, NET_TIMEOUT, null))]);
  if (res) return res;   // a real answer, even a 404, beats a cached page
  const hit = (await cache.match(req, { ignoreSearch: true })) || (await cache.match('index.html'));
  if (hit) { event.waitUntil(net); return hit; }
  return (await net) || offline();
}

// Everything else (three.js, icons, manifest) rarely changes: stale-while-revalidate. Answer from the cache
// straight away and refresh it in the background when online.
async function asset(event) {
  const req = event.request;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = refresh(cache, req);
  if (hit) { event.waitUntil(net); return hit; }
  return (await net) || offline();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // nothing external is ever requested
  const isPage = req.mode === 'navigate' || url.pathname.endsWith('/index.html');
  event.respondWith(isPage ? page(event) : asset(event));
});
