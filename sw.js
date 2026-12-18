// Service worker : reçoit les notifications push (rappels d'intervention).
// Il ne met rien en cache : l'appli est toujours chargée depuis le serveur.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Repos d’astreinte', {
    body: m.body || '',
    tag: m.tag,
    renotify: true,
    requireInteraction: true,
    icon: 'app/icone-192.png',
    badge: 'app/icone-192.png',
    data: { url: m.url || './#/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#/', self.registration.scope).href;
  e.waitUntil((async () => {
    const fen = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of fen) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); return c.navigate ? c.navigate(url) : undefined; }
    }
    return self.clients.openWindow(url);
  })());
});
