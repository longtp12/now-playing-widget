// Minimal service worker scoped to /up-next/control — its only job is satisfying
// Chrome/Android's installability requirement (a controlling service worker). The
// panel needs a live network connection to be useful (Supabase realtime, iTunes
// search), so this intentionally does no caching.

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
