import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { firebaseConfigured, registerFirebaseMessagingWorker } from './lib/firebase'

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const registration = firebaseConfigured
      ? registerFirebaseMessagingWorker()
      : navigator.serviceWorker.register('/sw.js')
    void registration.catch((error: unknown) => {
      console.error('Service worker registration failed:', error)
    })
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
