import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'
import { getMessaging, onBackgroundMessage } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-sw.js'
import '/sw.js'

const firebaseConfigJson = new URL(self.location.href).searchParams.get('firebaseConfig')
if (!firebaseConfigJson) throw new Error('Firebase configuration is missing from the messaging service worker URL')
const suppliedConfig = JSON.parse(firebaseConfigJson)
const firebaseConfig = {
  apiKey: suppliedConfig.apiKey,
  authDomain: suppliedConfig.authDomain,
  projectId: suppliedConfig.projectId,
  storageBucket: suppliedConfig.storageBucket,
  messagingSenderId: suppliedConfig.messagingSenderId,
  appId: suppliedConfig.appId
}
if (Object.values(firebaseConfig).some((value) => typeof value !== 'string' || value.length === 0)) {
  throw new Error('Firebase configuration is incomplete in the messaging service worker URL')
}

const firebaseApp = initializeApp(firebaseConfig)
const messaging = getMessaging(firebaseApp)

onBackgroundMessage(messaging, async (payload) => {
  const data = payload.data ?? {}
  const notification = payload.notification ?? {}
  const title = String(data.title || notification.title || 'FuelTrack – Shift Completed')
  const body = String(data.body || notification.body || 'A worker completed their shift.')
  const url = String(data.clickAction || '/')
  const tag = data.shiftId ? `fueltrack-shift-${data.shiftId}` : undefined
  const displayedNotifications = await self.registration.getNotifications()
  const matchingTag = displayedNotifications.find((item) => tag && item.tag === tag)
  if (matchingTag?.title === title && matchingTag.body === body) return
  if (matchingTag) matchingTag.close()
  if (displayedNotifications.some((item) => item.title === title && item.body === body)) return
  return self.registration.showNotification(title, {
    body,
    icon: data.icon || notification.icon || '/logo-192.png',
    badge: data.badge || '/logo-192.png',
    vibrate: [200, 100, 200],
    requireInteraction: true,
    silent: false,
    tag,
    data: { url }
  })
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const notificationData = event.notification.data ?? {}
    const targetUrl = new URL(
      notificationData.url || notificationData.FCM_MSG?.data?.clickAction || '/',
      self.location.origin
    ).href
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windowClients) {
      if ('focus' in client) {
        await client.focus()
        if ('navigate' in client) await client.navigate(targetUrl)
        return
      }
    }
    await self.clients.openWindow(targetUrl)
  })())
})
