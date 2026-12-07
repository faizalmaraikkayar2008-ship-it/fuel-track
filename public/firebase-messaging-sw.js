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
  const workerName = String(data.workerName || '')
  const netSales = String(data.netSales || '0')
  const body = String(data.body || notification.body
    || `${workerName || 'Worker'} completed shift & submitted report. Net Sales: ₹${netSales}`)
  const url = String(data.url || data.clickAction || '/')
  const tag = data.shiftId ? `fueltrack-shift-${data.shiftId}` : notification.tag
  const displayedNotifications = await self.registration.getNotifications()
  const matchingTag = displayedNotifications.find((item) => tag && item.tag === tag)
  if (matchingTag?.title === title && matchingTag.body === body) return
  if (matchingTag) matchingTag.close()
  return self.registration.showNotification(title, {
    body,
    icon: data.icon || notification.icon || '/logo-192.png',
    badge: notification.badge || '/logo-192.png',
    vibrate: [200, 100, 200],
    renotify: true,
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
