/**
 * /admin/sw — the service worker behind the installed app.
 *
 * Served from a route handler rather than public/ for one reason: the scope. A
 * worker served at /admin/sw gets /admin/ as its scope by default, and the
 * Service-Worker-Allowed header states it outright, so the app controls the
 * console without controlling the public site.
 *
 * WHAT IT DOES
 *   · push      — shows the notification with `requireInteraction`, so a late
 *                 task stays on screen until it is dealt with instead of sliding
 *                 away after five seconds like an ordinary toast.
 *   · receipt   — posts back that it displayed something. The push service
 *                 accepting a message is not proof a person saw it; this is.
 *   · click     — focuses the app if it is open, otherwise opens /admin/focus.
 *
 * WHAT IT DOES NOT DO
 *   No caching of pages or assets. A stale console is worse than a slow one, and
 *   an offline shell for a screen whose whole job is "what is true right now"
 *   would be a lie the user could act on.
 */
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';

const SERVICE_WORKER = String.raw`
const RECEIPT_URL = '/api/admin/push/receipt';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { title: 'مستني منك', body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'مستني منك';
  const options = {
    body: data.body || '',
    tag: data.tag || 'sierra-task',
    renotify: true,
    requireInteraction: true,
    dir: 'rtl',
    lang: 'ar',
    icon: '/assets/logo-mark.png',
    badge: '/assets/logo-mark.png',
    data: { url: data.url || '/admin/focus', taskId: data.taskId || null },
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      try {
        await fetch(RECEIPT_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title, taskId: options.data.taskId, tag: options.tag }),
        });
      } catch (error) {
        // A receipt that cannot be posted must never suppress the notification.
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/admin/focus';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (client.url.indexOf('/admin/focus') !== -1 && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(target);
    })(),
  );
});
`;

export function GET() {
  return new NextResponse(SERVICE_WORKER, {
    headers: {
      'content-type': 'application/javascript; charset=utf-8',
      'service-worker-allowed': '/admin/',
      'cache-control': 'no-cache',
    },
  });
}
