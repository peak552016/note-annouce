// Offline support: cache the app shell. Notes live in localStorage and pictures in IndexedDB, never here.
const CACHE = 'daily-notes-v5';
const SHELL = new URL('./', self.location).href;
const FILES = ['./', './index.html', './style.css', './app.js', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Network-first so updates arrive quickly; fall back to the cache when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? SHELL : req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req.mode === 'navigate' ? SHELL : req, { ignoreSearch: true })) || Response.error()),
  );
});

// Clicking a reminder notification focuses the app (or opens it) on that note.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const noteId = e.notification.data && e.notification.data.noteId;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(SHELL)) { await w.focus(); w.postMessage({ openNote: noteId }); return; }
    }
    await self.clients.openWindow(`${SHELL}?note=${encodeURIComponent(noteId || '')}`);
  })());
});
