// audit/sw.js
//
// Network-only service worker, scope /audit/.
//
// The audit is behind a sign-in (22 December 2026), so it keeps no offline copy
// of the page: a cached page would open without the sign-in on any device that
// signed in once. This worker exists to be that absence, and to clear the cache
// the audit's first, caching worker left behind (prefix audit-). The cases
// themselves are in the browser's local storage, which this worker never
// touches.
//
// Do not add a cache here while the tool is gated.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('audit-') === 0).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', () => {
  // Nothing intercepted, nothing stored: every request goes to the network,
  // and therefore through the gate.
  return;
});
