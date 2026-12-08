// The app at this address has been shut down. Devices that installed it pick
// up this worker the next time they open it online: it deletes the app's
// offline copy, removes itself and reloads open windows into the
// "no longer available" page. Only caches holding files from this address are
// touched, so other sites on the same domain keep theirs.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const scope = self.registration.scope;
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        if ((await cache.keys()).some(r => r.url.startsWith(scope))) await caches.delete(key);
      }
      await self.registration.unregister();
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) if (w.url.startsWith(scope)) w.navigate(w.url).catch(() => {});
    })()
  );
});
