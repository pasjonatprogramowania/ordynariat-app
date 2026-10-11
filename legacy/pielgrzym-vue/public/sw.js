// Minimalny SW: app-shell offline + nawigacje wracają do index.html.
// Odpowiedzi API same-origin doklejane do cache przy okazji.
const V = 'pielgrzym-v2'
const SHELL = ['./', './index.html', './manifest.webmanifest']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return
  // API (mock na :3000), fonty i CDN omijamy — SW cache'uje tylko app-shell same-origin.
  if (new URL(e.request.url).origin !== location.origin) return
  e.respondWith((async () => {
    const cache = await caches.open(V)
    if (e.request.mode === 'navigate') {
      try {
        const r = await fetch(e.request)
        cache.put('./index.html', r.clone())
        return r
      } catch {
        return (await cache.match('./index.html')) || Response.error()
      }
    }
    const hit = await cache.match(e.request)
    if (hit) return hit
    try {
      const r = await fetch(e.request)
      if (new URL(e.request.url).origin === location.origin) cache.put(e.request, r.clone())
      return r
    } catch {
      return Response.error()
    }
  })())
})
