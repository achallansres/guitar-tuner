// Uses the newest version when there is a signal, and the saved copy when there is not.
const CACHE = 'tuner-v5';
const FILES = ['./', 'style.css', 'app.js', 'mic.js', 'pitch.js', 'tracker.js', 'tunings.js', 'player.js', 'pluck.js', 'headstock.webp', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const WAIT_MS = 2500;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith('tuner-') && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Replace a page still showing the previous version.
    if (old.length) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request.url, { cache: 'no-cache' }).then((r) => {
      if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
      return r.ok || !saved ? r : saved;
    });
    if (!saved) return fresh;
    return Promise.race([fresh.catch(() => saved), new Promise((done) => setTimeout(done, WAIT_MS, saved))]);
  })());
});
