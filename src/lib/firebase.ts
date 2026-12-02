import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging'
import { getStorage } from 'firebase/storage'

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export const firebaseConfigured = Object.values(firebaseConfig).every((value) => typeof value === 'string' && value.length > 0)
export const firebaseApp = firebaseConfigured ? initializeApp(firebaseConfig) : null
export const auth = firebaseApp ? getAuth(firebaseApp) : null
export const db = firebaseApp ? getFirestore(firebaseApp) : null
export const storage = firebaseApp ? getStorage(firebaseApp) : null
export const firebaseVapidKey = 'BCOsya06TVotVyT74KIHD1uOp8YUTEFxD6uU5Y3HovBXRfgDnxCixudyzUweKzorp59V8iUMjS05LS6aY1GFvok'

export async function getSupportedMessaging(): Promise<Messaging | null> {
  if (!firebaseApp || !(await isSupported())) return null
  return getMessaging(firebaseApp)
}

export async function registerFirebaseMessagingWorker() {
  if (!firebaseConfigured) throw new Error('Firebase is not configured')
  if (!('serviceWorker' in navigator)) throw new Error('Service workers are not supported in this browser')
  const workerUrl = new URL('/firebase-messaging-sw.js', window.location.origin)
  workerUrl.searchParams.set('firebaseConfig', JSON.stringify(firebaseConfig))
  return navigator.serviceWorker.register(`${workerUrl.pathname}${workerUrl.search}`, { type: 'module' })
}
