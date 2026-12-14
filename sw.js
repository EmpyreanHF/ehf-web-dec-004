// EHF service worker — network-first, so a new deploy shows up immediately.
// Cached copies are only a fallback for when the device is offline.
const CACHE = 'ehf-v4';   // v20261214 (was 'ehf-v3'): refresh cached icons
const PRECACHE = ['/', '/manifest.json', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', e => {
  // add each file on its own so one missing file can't stop the others from caching
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(PRECACHE.map(u => c.add(u).catch(() => {})))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // never touch POSTs
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // Firebase, fonts, etc. go straight through
  if (/^\/(ehf|admin|send-email|health)/.test(url.pathname)) return; // never cache API calls

  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('/') : null)).then(r => r || Response.error()))
  );
});