// Service worker: приложение открывается даже без сети.
// Сообщения, файлы и сокеты не кэшируются — они всегда идут на сервер.
const CACHE = 'messenger-v1';
const STATIC = ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

// Сохраняет страницу вместе с ее скриптом и стилями, а файлы прошлых сборок удаляет
async function cacheShell(response) {
  const cache = await caches.open(CACHE);
  const html = await response.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll(assets);
  await cache.put('/', response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/assets/') && !assets.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(STATIC);
    const page = await fetch('/', { cache: 'no-cache' });
    if (page.ok) await cacheShell(page);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key !== CACHE);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  // Страница: сначала сеть, чтобы обновления приходили сразу; без сети — из кэша
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) event.waitUntil(cacheShell(response.clone()).catch(console.error));
        return response;
      } catch {
        return (await caches.match('/', { ignoreVary: true })) || Response.error();
      }
    })());
    return;
  }

  // Файлы сборки не меняются (в имени есть хеш), значки и манифест — из кэша только без сети
  // ignoreVary: иначе заголовок Vary: Origin мешает найти скрипт в кэше без сети
  const fromCache = () => caches.match(request, { ignoreVary: true });
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(fromCache().then((cached) => cached || fetch(request)));
  } else if (STATIC.includes(url.pathname)) {
    event.respondWith(fetch(request).catch(fromCache));
  }
});

// Нажатие на уведомление возвращает в приложение
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [window] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    await (window ? window.focus() : self.clients.openWindow('/'));
  })());
});
