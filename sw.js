const CACHE_NAME = 'fueltrack-shell-v1'
const PRECACHE_URLS = [
  '/',
  '/manifest.json',
  '/logo.png',
  '/icons/logo-192.png',
  '/icons/logo-512.png'
]

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    await cache.addAll(PRECACHE_URLS)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys()
    await Promise.all(cacheNames
      .filter((name) => name.startsWith('fueltrack-') && name !== CACHE_NAME)
      .map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const requestUrl = new URL(request.url)
  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin || requestUrl.pathname === '/sw.js') return

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const cachedResponse = await cache.match(request)
    try {
      const response = await fetch(request)
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone())
      }
      return response
    } catch (error) {
      if (cachedResponse) return cachedResponse
      if (request.mode === 'navigate') {
        const offlinePage = await cache.match('/')
        if (offlinePage) return offlinePage
      }
      throw error
    }
  })())
})
