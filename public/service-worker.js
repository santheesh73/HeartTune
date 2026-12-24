const STATIC_CACHE = 'hearttune-static-v7'
const PAGE_CACHE = 'hearttune-pages-v1'
const IMAGE_CACHE = 'hearttune-images-v3'
const OFFLINE_URL = '/offline.html'
const PRECACHE_URLS = [
  '/',
  OFFLINE_URL,
  '/manifest.json',
  '/favicon.png',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== STATIC_CACHE && key !== PAGE_CACHE)
          .filter((key) => key !== IMAGE_CACHE)
          .map((key) => caches.delete(key))
      )
    )
    // PWARegistration reloads open pages after an update, once no song is playing.
    .then(() => self.clients.claim())
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

function isCacheableStaticAsset(requestUrl) {
  return (
    requestUrl.origin === self.location.origin &&
    (requestUrl.pathname.startsWith('/_next/static/') ||
      /\.(?:css|js|mjs|png|jpg|jpeg|svg|gif|webp|ico|woff2?)$/i.test(requestUrl.pathname))
  )
}

function isFontRequest(requestUrl) {
  return (
    requestUrl.hostname === 'fonts.gstatic.com' ||
    requestUrl.hostname === 'fonts.googleapis.com' ||
    /\.(?:woff2?|eot|ttf|otf)$/i.test(requestUrl.pathname)
  )
}

async function appShellNavigation(request) {
  try {
    const networkResponse = await fetch(request)
    if (networkResponse && networkResponse.ok) {
      const pageCache = await caches.open(PAGE_CACHE)
      await pageCache.put(request, networkResponse.clone())
      return networkResponse
    }
  } catch {
    // Offline or network error - fall back to cached shell
  }

  const pageCache = await caches.open(PAGE_CACHE)
  const cachedPage = await pageCache.match(request)
  if (cachedPage) return cachedPage

  const staticCache = await caches.open(STATIC_CACHE)
  const cachedShell = (await staticCache.match('/')) || (await staticCache.match(OFFLINE_URL))
  return cachedShell || (await caches.match(OFFLINE_URL))
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  const cachedResponse = await cache.match(request)
  if (cachedResponse) return cachedResponse

  try {
    const response = await fetch(request)
    if (response.ok) {
      cache.put(request, response.clone())
    }
    return response
  } catch {
    return Response.error()
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE)
  const cachedResponse = await cache.match(request)

  const networkPromise = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone())
      }
      return response
    })
    .catch(() => cachedResponse)

  return cachedResponse || networkPromise
}

async function cacheFirstImage(request) {
  const cache = await caches.open(IMAGE_CACHE)
  const cachedResponse = await cache.match(request)

  // CSS backgrounds store opaque responses, which the browser rejects for the CORS
  // requests that artwork <img> elements make. Fetch those again and replace the copy.
  const isUsable = cachedResponse && !(request.mode === 'cors' && cachedResponse.type === 'opaque')
  if (isUsable) return cachedResponse

  try {
    const response = await fetch(request)
    const isArtworkFallback = response.headers.get('X-HeartTune-Artwork-Fallback') === '1'
    if (!isArtworkFallback && (response.ok || response.type === 'opaque')) {
      await cache.put(request, response.clone())
    }
    return response
  } catch {
    return Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const requestUrl = new URL(request.url)

  if (request.method !== 'GET') return

  if (request.destination === 'image') {
    event.respondWith(cacheFirstImage(request))
    return
  }

  // Handle fonts via Cache First strategy
  if (isFontRequest(requestUrl)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE))
    return
  }

  if (requestUrl.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(appShellNavigation(request))
    return
  }

  if (isCacheableStaticAsset(requestUrl)) {
    // Cache First for compiled Next.js chunks, Stale While Revalidate for other local assets
    if (requestUrl.pathname.startsWith('/_next/static/')) {
      event.respondWith(cacheFirst(request, STATIC_CACHE))
    } else {
      event.respondWith(staleWhileRevalidate(request))
    }
  }
})

self.addEventListener('notificationclick', (event) => {
  event.notification?.close()
  const targetUrl = event.notification?.data?.url || '/player'

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // 1. Look for an existing client that belongs to this origin
        for (const client of clientList) {
          try {
            const clientUrl = new URL(client.url)
            if (clientUrl.origin === self.location.origin && 'focus' in client) {
              client.postMessage({ type: 'OPEN_PLAYER' })
              return client.focus()
            }
          } catch {
            // Ignore URL parse failure
          }
        }
        // 2. If no existing client window is found, open a new window within PWA scope
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl)
        }
      })
  )
})

