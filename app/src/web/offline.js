// Service Worker der Browser-Fassung: Nach dem ersten Besuch läuft Spoolpop ohne Internet.
// vite.config.ts setzt beim Bauen Kennung und Dateiliste ein. Eine neue Fassung lädt im Hintergrund
// und gilt ab dem nächsten Öffnen, damit nie Teile zweier Fassungen zusammenkommen.
const ABLAGE = 'spoolpop-__KENNUNG__';
const DATEIEN = __DATEIEN__;

self.addEventListener('install', (e) => e.waitUntil(caches.open(ABLAGE).then((c) => c.addAll(DATEIEN))));

self.addEventListener('activate', (e) =>
  e.waitUntil(caches.keys().then((alle) => Promise.all(alle.filter((n) => n.startsWith('spoolpop-') && n !== ABLAGE).map((n) => caches.delete(n))))),
);

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(ABLAGE).then(async (c) => {
      const da = await c.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
      if (da) return da;
      const neu = await fetch(request);
      // Vorführungen und Lizenztexte erst merken, wenn sie jemand braucht. Teilstücke (206) gehen nicht.
      if (neu.status === 200) await c.put(request, neu.clone()).catch(() => {});
      return neu;
    }),
  );
});
