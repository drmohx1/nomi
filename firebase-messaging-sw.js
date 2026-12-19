/* firebase-messaging-sw.js — the worker that receives a real push.
   Firebase Messaging needs this file at the scope it registers, so it lives at
   the app root and the app registers it explicitly. No key here but the public one. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyDtYFuqHnVZUyJuNV1ojDPfLekKvF0bOPg',
  authDomain: 'nomi-518204.firebaseapp.com',
  projectId: 'nomi-518204',
  storageBucket: 'nomi-518204.firebasestorage.app',
  messagingSenderId: '461754799458',
  appId: '1:461754799458:web:51708e7e3da0484809883b',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const n = payload.notification || {};
  const d = payload.data || {};
  self.registration.showNotification(n.title || d.title || 'نومي', {
    body: n.body || d.body || '',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: d.tag || 'nomi',
    data: { url: d.url || './' },
  });
});

// a plain Web Push (no FCM payload) still shows something rather than nothing
self.addEventListener('push', (event) => {
  if (event.data) return; // FCM's own handler above takes it
  event.waitUntil(self.registration.showNotification('نومي', { body: '', dir: 'rtl', lang: 'ar' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return clients.openWindow(url);
  })());
});
