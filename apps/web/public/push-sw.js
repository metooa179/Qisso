/* Service worker for Web Push (PRD §42). It has no build step and no imports:
   the desktop shell loads the same file from disk, and a worker that fails to
   parse takes the notification down with it. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'Qisso', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'Qisso';
  const options = {
    body: payload.body || '',
    icon: '/icon.png',
    badge: '/icon.png',
    tag: payload.category || 'qisso',
    data: { url: payload.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        if ('navigate' in client) {
          return client.navigate(target).then(() => client.focus());
        }
        return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
