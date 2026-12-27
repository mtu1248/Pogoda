// Podbijaj CACHE razem z APP_VERSION w js/config.js.
const CACHE = 'pogoda-v2.8.0';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/assess.js', 'js/config.js', 'js/sources.js', 'js/store.js', 'js/sync.js', 'js/metar.js', 'js/history.js', 'js/timeline.js', 'js/notify.js', 'js/windows.js', 'js/pushbox.js',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'manifest.json', 'icons/icon-192.png', 'icons/icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Pliki aplikacji: najpierw sieć, potem cache (żeby aktualizacje docierały od razu). Dane z API nie są cache'owane tutaj.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  // no-cache: zawsze pytaj serwer o nowszą wersję, inaczej przeglądarka przez 10 min podaje starą.
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
// Powiadomienia wysyła collector/notify.mjs. Każde trzeba pokazać, inaczej Safari odbiera zgodę.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { /* pusta treść */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Pogoda BSP', { body: d.body || '', icon: 'icons/icon-192.png', lang: 'pl' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
