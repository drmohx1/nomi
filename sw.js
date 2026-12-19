// sw.js — offline app shell. Data lives in localStorage, not here.
const CACHE = 'nomi-v67';
const ASSETS = [
  './', './index.html', './style.css', './app.js', './store.js', './coach.js', './coachfile.js', './chart.js', './hypno.js', './stagechart.js', './score.js', './cloud.js', './cloud-config.js', './huawei.js',
  './vendor/zip.min.js', './push.js', './ocr.js', './notify.js', './zip.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-180.png', './icons/icon-maskable-512.png',
  './fonts/plex-arabic-400.woff2', './fonts/plex-arabic-500.woff2', './fonts/plex-arabic-700.woff2',
  './fonts/plex-latin-400.woff2', './fonts/plex-latin-500.woff2', './fonts/plex-latin-700.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(ASSETS.map(async (u) => {
      try {
        const r = await fetch(u, { cache: 'reload' });
        if (r.ok) await c.put(u, r);
      } catch (err) { /* keep whatever we have */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
      return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // stale-while-revalidate: answer from cache, refresh in the background so an update lands
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req, { cache: 'no-cache' }).then((r) => {
      if (r.ok && new URL(req.url).origin === location.origin) {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

// ---- real web push ----
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'نومي', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(data.title || 'نومي', {
    body: data.body || '',
    tag: data.tag || 'nomi',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    data: { url: './' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
