const CACHE_NAME = 'controle-gastos-v6';

// Extrai os caminhos /assets/*.js|css do HTML e cacheia (nomes têm hash do build)
async function cacheShellAssets(cache, html) {
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await Promise.all(
    [...new Set(assets)].map((url) =>
      cache.match(url).then((hit) => (hit ? null : cache.add(url)))
    )
  );
}

// ─── Push recebido do servidor (Web Push via Supabase Edge Function) ──────────
self.addEventListener('push', (event) => {
  let data = { title: 'Controle de Gastos', body: 'Você lembrou de anotar os seus gastos hoje?' };
  try {
    if (event.data) data = { ...data, ...JSON.parse(event.data.text()) };
  } catch (_) {}

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/badge.svg',
      vibrate: [200, 100, 200],
      tag: 'remind-gastos',
    })
  );
});

// Clique na notificação abre o app
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (list.length > 0) return list[0].focus();
      return clients.openWindow('/');
    })
  );
});

// ─── Install / Activate / Fetch (cache) ──────────────────────────────────────

self.addEventListener('install', (event) => {
  // Pré-cacheia o app shell COMPLETO (HTML + JS/CSS com hash) para abrir offline.
  // Sem os assets, o HTML cacheado carrega mas a tela fica branca.
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const res = await fetch('/', { cache: 'no-store' });
      if (!res.ok) throw new Error('App shell unavailable');
      await cacheShellAssets(cache, await res.clone().text());
      await cache.put('/', res);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((key) => key.startsWith('controle-gastos-') && key !== CACHE_NAME && caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.location.origin)) return;
  const explicitRefresh = new URL(request.url).searchParams.has('app_refresh');
  if (explicitRefresh && request.mode !== 'navigate') return;
  if (request.mode === 'navigate' || request.url.endsWith('.html')) {
    const network = (explicitRefresh ? fetch(request, { cache: 'no-store' }) : fetch(request)).then(response => {
      if (!response.ok) throw new Error('App shell unavailable');
      return response;
    });
    // Keep the cached launch fast while refreshing the build for the next open.
    event.waitUntil(network.then(async response => {
      const copy = response.clone();
      const cache = await caches.open(CACHE_NAME);
      await cacheShellAssets(cache, await copy.clone().text());
      await cache.put('/', copy);
    }).catch(() => {}));
    event.respondWith((async () => {
      const cached = await caches.match('/');
      if (!cached) return network.catch(() => Response.error());
      let timer;
      try {
        return await Promise.race([network, new Promise(resolve => {
          timer = setTimeout(() => resolve(cached), explicitRefresh ? 4500 : 900);
        })]);
      } catch {
        return cached;
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (!response || response.status !== 200 || response.type === 'opaque') return response;
        caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
        return response;
      }).catch(() => Response.error());
    })
  );
});
