import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { initializeApp, getApps } from 'firebase/app'
import {
  Activity, Bell, Calculator, ChevronRight, Droplets, Eye, EyeOff, Fuel, Gauge, HandCoins, LayoutDashboard,
  Menu as MenuIcon, Pencil, Printer, ShieldCheck, Trash2, Truck, UserRound, Users, WalletCards, Wrench, X
} from 'lucide-react'
import {
  createUserWithEmailAndPassword, deleteUser, getAuth, inMemoryPersistence, setPersistence,
  signInWithEmailAndPassword, signOut as signOutFirebase, updatePassword
} from 'firebase/auth'
import type { User, UserCredential } from 'firebase/auth'
import { collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'
import { getToken } from 'firebase/messaging'
import MiniaturePetrolBunk from './MiniaturePetrolBunk'
import {
  auth, db, firebaseConfig, firebaseConfigured, firebaseVapidKey,
  getSupportedMessaging, registerFirebaseMessagingWorker
} from './lib/firebase'
import { logout } from './lib/firebase-auth'
import { createRecord, listRecords, subscribeRecords, updateRecord, type FirestoreRecord } from './lib/firestore'
import { cashReconciliation, cashTotal, litres, rupees } from './utils/calculations'

type Role = 'ADMIN' | 'WORKER'
type ActiveWorker = { name: string; workerId: string }
type FuelType = 'Petrol' | 'Diesel' | 'Power Petrol'

const fuelTypes: FuelType[] = ['Petrol', 'Diesel', 'Power Petrol']
const cashDenominations = [500, 200, 100, 50, 20, 10, 5, 2, 1]
const defaultDutyPaymentNames = ['Owner GPay', 'MD Cash', 'Mattram GPay', 'CCMS'] as const
const ownerSessionUnlockedKey = 'fueltrack_owner_unlocked'
const pumpNames = [
  'Petrol Pump 1', 'Petrol Pump 2', 'Petrol Pump 3', 'Petrol Pump 4',
  'Diesel Pump 1', 'Diesel Pump 2', 'Diesel Pump 3', 'Diesel Pump 4',
  'Power Petrol Pump 1', 'Power Petrol Pump 2', 'Power Petrol Pump 3', 'Power Petrol Pump 4',
]

const ownerNav = [
  ['Dashboard', '/', LayoutDashboard], ['Workers', '/workers', Users], ['Bunk Details', '/bunk', Fuel],
  ['Fuel Price', '/fuel-price', Droplets], ['Account', '/lorries', Truck],
  ['Approvals', '/approvals', ShieldCheck], ['Shift History', '/shift-summary', Activity],
] as const

const workerNav = [
  ['Home', '/', LayoutDashboard], ['Pump Reading', '/pump-reading', Gauge], ['Account', '/tanker', Truck],
  ['Expenses', '/expenses', WalletCards], ['Duty Payment', '/duty', Wrench], ['Oil Sales', '/oil-sales', Droplets],
  ['Distilled Water Sales', '/water-sales', Droplets], ['Cash Count', '/cash', Calculator],
  ['Paytm', '/paytm', WalletCards], ['Outstanding', '/outstanding', HandCoins],
  ['Shift History', '/shift-summary', Activity],
] as const

const ownerBottomNav = [
  ['Dashboard', '/', LayoutDashboard], ['Workers', '/workers', Users], ['Fuel Price', '/fuel-price', Droplets],
  ['Bunk', '/bunk', Fuel], ['Account', '/lorries', Truck],
] as const

const workerBottomNav = [
  ['Home', '/', LayoutDashboard], ['Pumps', '/pump-reading', Gauge], ['Expenses', '/expenses', WalletCards],
  ['Paytm', '/paytm', WalletCards],
] as const

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function playShiftNotificationSound() {
  try {
    const audioContext = new AudioContext()
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    oscillator.frequency.value = 880
    gain.gain.setValueAtTime(0.16, audioContext.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.3)
    oscillator.connect(gain)
    gain.connect(audioContext.destination)
    oscillator.onended = () => { void audioContext.close() }
    void audioContext.resume().then(() => {
      oscillator.start()
      oscillator.stop(audioContext.currentTime + 0.3)
    }).catch((error: unknown) => {
      console.error('Shift notification sound could not be played:', error)
      void audioContext.close()
    })
  } catch (error: unknown) {
    console.error('Shift notification sound could not be played:', error)
  }
}

function ownerLoginEmail(mobile: string, countryCode: string) {
  const phoneDigits = `${countryCode}${mobile}`.replace(/\D/g, '')
  return `${phoneDigits}@fueltrack.app`
}

function localDateInputValue() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function workerLoginEmail(workerId: string) {
  return `${workerId.trim().toLowerCase()}@fueltrack.app`
}

function workerAuthPassword(pin: string) {
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN must contain exactly 4 digits')
  return `FT-${pin}00`
}

async function hashWorkerPin(pin: string) {
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN must contain exactly 4 digits')
  if (!globalThis.crypto?.subtle) throw new Error('Secure PIN hashing is unavailable in this browser')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function secondaryWorkerAuth() {
  const app = getApps().find((item) => item.name === 'SecondaryWorkerCreator')
    ?? initializeApp(firebaseConfig, 'SecondaryWorkerCreator')
  return getAuth(app)
}

function dateInputValue(value: number) {
  const date = new Date(value)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function SetupScreen() {
  return (
    <main className="setup-screen">
      <div className="setup-card">
        <img className="brand-logo setup-logo" src="/logo.png" alt="FuelTrack" />
        <p className="eyebrow">FUELTRACK CONFIGURATION</p>
        <h1>Connect Firebase</h1>
        <p>Firebase credentials are missing. Add the six <code>VITE_FIREBASE_*</code> values to <code>.env.local</code>, then restart the app.</p>
        <ol>
          <li>Create a Firebase project and register a Web App</li>
          <li>Enable Email/Password Authentication for owner accounts</li>
          <li>Create Firestore and Firebase Storage</li>
          <li>Copy your Firebase config into <code>.env.local</code></li>
        </ol>
        <button className="primary" onClick={() => window.location.reload()}>Check configuration</button>
      </div>
    </main>
  )
}

function Landing({ onOwnerLogin, onWorker, error }: {
  onOwnerLogin: () => void
  onWorker: () => void
  error: string
}) {
  return (
    <main className="landing">
      <header className="landing-head">
        <div className="brand"><img className="brand-logo landing-logo" src="/logo.png" alt="FuelTrack" /></div>
      </header>
      <section className="welcome">
        <MiniaturePetrolBunk />
        <p className="eyebrow">PETROL BUNK MANAGEMENT</p>
        <h1>Welcome to FuelTrack</h1>
        <p className="subtitle">Manage shifts, stock, sales and accounts in one place.</p>
        <div className="login-grid">
          <button className="login-card" onClick={onOwnerLogin}>
            <span className="login-icon navy"><ShieldCheck /></span>
            <span><strong>Owner Login</strong><small>Phone number and password</small></span>
            <ChevronRight />
          </button>
          <button className="login-card" onClick={onWorker}>
            <span className="login-icon orange"><UserRound /></span>
            <span><strong>Worker</strong><small>Select your worker profile</small></span>
            <ChevronRight />
          </button>
        </div>
        {error && <div className="error">{error}</div>}
      </section>
    </main>
  )
}

function OwnerLogin({ onComplete, onBack, onLoginStart, onLoginEnd }: {
  onComplete: () => void
  onBack: () => void
  onLoginStart: () => void
  onLoginEnd: () => void
}) {
  const [mobile, setMobile] = useState('')
  const [country, setCountry] = useState('+91')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const login = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const digits = mobile.replace(/\D/g, '')
    if (digits.length < 7) {
      setError('Enter a valid owner mobile number.')
      return
    }
    if (!password) {
      setError('Enter your owner password.')
      return
    }
    setLoading(true)
    onLoginStart()
    try {
      if (!auth || !db) throw new Error('Firebase is not configured')
      const credential = await signInWithEmailAndPassword(auth, ownerLoginEmail(mobile, country), password)
      const ownerProfile = await getDoc(doc(db, 'users', credential.user.uid))
      const ownerRole = ownerProfile.exists() ? ownerProfile.data().role : null
      if (ownerRole !== 'OWNER' && ownerRole !== 'ADMIN') {
        await logout()
        throw new Error('This account is not configured for owner access.')
      }
      try {
        sessionStorage.setItem(ownerSessionUnlockedKey, 'true')
      } catch (error: unknown) {
        try {
          await logout()
        } catch (logoutError: unknown) {
          throw new Error(`${errorMessage(error)} Sign out failed: ${errorMessage(logoutError)}`)
        }
        throw error
      }
      onComplete()
    } catch (e: unknown) {
      const errorCode = typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : ''
      if (errorCode.startsWith('auth/invalid-credential') || errorCode === 'auth/user-not-found' ||
        errorCode === 'auth/wrong-password' || errorCode === 'auth/invalid-email') {
        setError('The phone number or password is incorrect.')
      } else {
        setError(errorMessage(e))
      }
    } finally {
      onLoginEnd()
      setLoading(false)
    }
  }

  return (
    <main className="auth-page">
      <button className="back" onClick={onBack}>← Back</button>
      <form className="auth-card" onSubmit={(event) => { void login(event) }}>
        <img className="brand-logo auth-logo" src="/logo.png" alt="FuelTrack" />
        <p className="eyebrow">ADMIN ACCOUNT</p>
        <h1>Owner Login</h1>
        <p className="muted">Sign in with your registered owner phone number and password.</p>
        <label>Country Code
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            <option>+91</option><option>+1</option><option>+971</option><option>+44</option>
          </select>
        </label>
        <label>Owner Mobile Number
          <input inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" />
        </label>
        <label>Owner Password
          <span className="password-field">
            <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" />
            <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </label>
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit" disabled={loading}>
          {loading ? 'Signing in…' : 'Login'}
        </button>
      </form>
    </main>
  )
}

function activeWorkerIdentity(role: Role, activeWorker: ActiveWorker | null) {
  if (role === 'WORKER') {
    if (!activeWorker) throw new Error('The approved worker profile is not available')
    return {
      workerName: activeWorker.name,
      workerId: activeWorker.workerId,
      ...(auth?.currentUser ? { uid: auth.currentUser.uid } : {})
    }
  }
  return { uid: auth?.currentUser?.uid }
}

function pumpDraftStorageKey(workerId: string, shiftId: string) {
  return `fueltrack:pump-draft:${encodeURIComponent(workerId)}:${encodeURIComponent(shiftId)}`
}

function pumpReadingDocumentId(workerId: string, shiftId: string, pump: string) {
  return `pump_${encodeURIComponent(workerId)}_${encodeURIComponent(shiftId)}_${encodeURIComponent(pump)}`
}

function removePumpDraft(workerId: string, shiftId: string) {
  try {
    localStorage.removeItem(pumpDraftStorageKey(workerId, shiftId))
    return ''
  } catch (error: unknown) {
    return errorMessage(error)
  }
}

function paytmDraftStorageKey(workerId: string) {
  return `fueltrack_paytm_draft_${workerId}`
}

function legacyPaytmDraftStorageKey(workerId: string) {
  return `fueltrack_paytm_active_${workerId}`
}

function removePaytmDraft(workerId: string) {
  try {
    localStorage.removeItem(paytmDraftStorageKey(workerId))
    localStorage.removeItem(legacyPaytmDraftStorageKey(workerId))
    return ''
  } catch (error: unknown) {
    return errorMessage(error)
  }
}

function safeNonNegativeAmount(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, amount) : 0
}

type PaytmDraft = {
  workerId: string
  shiftId: string
  nightPaytm: number
  dutyPaytm: number
  todayPaytm: number
  updatedAt: number
}

function parsePaytmDraft(value: unknown, workerId: string, shiftId: string): PaytmDraft | null {
  if (typeof value !== 'object' || value === null) return null
  const draft = value as Record<string, unknown>
  const nightPaytm = safeNonNegativeAmount(draft?.nightPaytm)
  const dutyPaytm = safeNonNegativeAmount(draft?.dutyPaytm ?? draft?.yesterdayPaytm)
  const todayPaytm = safeNonNegativeAmount(draft?.todayPaytm ?? draft?.todaysPaytm)
  const updatedAt = Number(draft.updatedAt ?? draft.paytmDraftUpdatedAt)
  if (draft.workerId !== workerId || draft.shiftId !== shiftId || !Number.isFinite(updatedAt)) return null
  return {
    workerId,
    shiftId,
    nightPaytm,
    dutyPaytm,
    todayPaytm,
    updatedAt
  }
}

function paytmDraftFromShift(shift: FirestoreRecord, workerId: string): PaytmDraft | null {
  const hasPaytmValues = [
    'nightPaytm', 'dutyPaytm', 'yesterdayPaytm', 'todayPaytm', 'todaysPaytm', 'paytmDraftUpdatedAt'
  ].some((key) => Object.prototype.hasOwnProperty.call(shift, key))
  if (!hasPaytmValues) return null
  const updatedAt = timestampValue(shift?.paytmDraftUpdatedAt ?? shift?.updatedAt)
  return parsePaytmDraft({
    workerId: shift?.workerId,
    shiftId: shift?.id,
    nightPaytm: shift?.nightPaytm ?? 0,
    dutyPaytm: shift?.dutyPaytm ?? shift?.yesterdayPaytm ?? 0,
    todayPaytm: shift?.todayPaytm ?? shift?.todaysPaytm ?? 0,
    updatedAt
  }, workerId, shift?.id ?? '')
}

function paytmDraftFields(draft?: PaytmDraft | null) {
  const nightPaytm = safeNonNegativeAmount(draft?.nightPaytm)
  const yesterdayPaytm = safeNonNegativeAmount(draft?.dutyPaytm)
  const todaysPaytm = safeNonNegativeAmount(draft?.todayPaytm)
  const normalPaytm = rupees(nightPaytm - yesterdayPaytm)
  return {
    nightPaytm,
    dutyPaytm: yesterdayPaytm,
    yesterdayPaytm,
    todaysPaytm,
    todayPaytm: todaysPaytm,
    normalPaytm,
    totalPaytm: rupees(normalPaytm + todaysPaytm),
    paytmDraftUpdatedAt: draft?.updatedAt ?? Date.now()
  }
}

function storePaytmDraft(workerId: string, draft: PaytmDraft) {
  localStorage.setItem(paytmDraftStorageKey(workerId), JSON.stringify({
    ...draft,
    ...paytmDraftFields(draft)
  }))
}

function dutyOilDraftStorageKey(workerId: string) {
  return `fueltrack_duty_oil_draft_${workerId}`
}

type DutyOilItem = {
  id: string
  oilName: string
  opening: number
  closing: number
  pricePerUnit: number
  updatedAt: number
}

type DutyOilDraft = {
  workerId: string
  shiftId: string
  items: DutyOilItem[]
  updatedAt: number
}

function dutyOilItemFromRecord(value: unknown, fallbackId?: string): DutyOilItem | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const id = String(record.id ?? fallbackId ?? '')
  if (!id) return null
  return {
    id,
    oilName: String(record.oilName ?? record['Oil Name'] ?? '').trim(),
    opening: safeNonNegativeAmount(record.opening ?? record.Opening),
    closing: safeNonNegativeAmount(record.closing ?? record.Closing),
    pricePerUnit: safeNonNegativeAmount(record.pricePerUnit ?? record['Price per Unit']),
    updatedAt: Number(record.draftUpdatedAt ?? record.updatedAt) || 0
  }
}

function parseDutyOilDraft(value: unknown, workerId: string, shiftId: string): DutyOilDraft | null {
  if (typeof value !== 'object' || value === null) return null
  const draft = value as Record<string, unknown>
  if (draft.workerId !== workerId || draft.shiftId !== shiftId || !Array.isArray(draft.items)) return null
  const items = draft.items.flatMap((item) => {
    const parsed = dutyOilItemFromRecord(item)
    return parsed ? [parsed] : []
  })
  return {
    workerId,
    shiftId,
    items,
    updatedAt: Number(draft.updatedAt) || 0
  }
}

function dutyOilEntryFields(worker: ActiveWorker, shift: FirestoreRecord, item: DutyOilItem) {
  const used = Math.max(0, item.opening - item.closing)
  return {
    id: item.id,
    oilName: item.oilName.trim(),
    'Oil Name': item.oilName.trim(),
    opening: item.opening,
    Opening: item.opening,
    closing: item.closing,
    Closing: item.closing,
    pricePerUnit: item.pricePerUnit,
    'Price per Unit': item.pricePerUnit,
    used,
    sold: used,
    totalAmount: rupees(used * item.pricePerUnit),
    'Total Amount': rupees(used * item.pricePerUnit),
    workerId: worker.workerId,
    workerName: worker.name,
    ...activeWorkerIdentity('WORKER', worker),
    shiftId: shift.id,
    status: 'active',
    draftUpdatedAt: item.updatedAt
  }
}

function mergeDutyOilItems(...sources: DutyOilItem[][]) {
  const byId = new Map<string, DutyOilItem>()
  sources.flat().forEach((item) => {
    const current = byId.get(item.id)
    if (!current || item.updatedAt >= current.updatedAt) byId.set(item.id, item)
  })
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

async function saveDutyOilDraftToFirestore(
  worker: ActiveWorker,
  shift: FirestoreRecord,
  items: DutyOilItem[]
) {
  const firestore = db
  if (!firestore) throw new Error('Firebase is not configured')
  const entries = items.map((item) => dutyOilEntryFields(worker, shift, item))
  await Promise.all(entries.map((entry) => setDoc(doc(firestore, 'duty_oil_entries', String(entry.id)), {
    ...entry,
    updatedAt: serverTimestamp()
  }, { merge: true })))
  await setDoc(doc(firestore, 'shifts', shift.id), {
    dutyOilEntries: entries,
    dutyOilDraftUpdatedAt: Date.now(),
    updatedAt: serverTimestamp()
  }, { merge: true })
}

async function flushDutyOilDraftToFirestore(worker: ActiveWorker, shift: FirestoreRecord) {
  if (!db) throw new Error('Firebase is not configured')
  const localDraftRaw = localStorage.getItem(dutyOilDraftStorageKey(worker.workerId))
  const localDraft = localDraftRaw
    ? parseDutyOilDraft(JSON.parse(localDraftRaw) as unknown, worker.workerId, shift.id)
    : null
  const [records, shiftSnapshot] = await Promise.all([
    listRecords('duty_oil_entries', { workerId: worker.workerId }, shift.id),
    getDoc(doc(db, 'shifts', shift.id))
  ])
  const collectionItems = records
    .filter((record) => record.shiftId === shift.id)
    .flatMap((record) => {
      const item = dutyOilItemFromRecord(record, record.id)
      return item ? [item] : []
    })
  const shiftData = shiftSnapshot.exists() ? shiftSnapshot.data() : {}
  const shiftItems = Array.isArray(shiftData.dutyOilEntries)
    ? shiftData.dutyOilEntries.flatMap((entry: unknown) => {
      const item = dutyOilItemFromRecord(entry)
      return item ? [item] : []
    })
    : []
  const items = mergeDutyOilItems(collectionItems, shiftItems, localDraft?.items ?? [])
  if (items.length > 0) await saveDutyOilDraftToFirestore(worker, shift, items)
  return items
}

async function findInProgressShift(workerId: string) {
  const shifts = await listRecords('shifts', { workerId })
  return shifts
    .filter((shift) => shift.status === 'In Progress')
    .sort((a, b) => timestampValue(b.startTime ?? b.createdAt) - timestampValue(a.startTime ?? a.createdAt))[0] ?? null
}

async function savePaytmDraftToShift(worker: ActiveWorker, shift: FirestoreRecord, draft: PaytmDraft) {
  if (!db) throw new Error('Firebase is not configured')
  if (draft.workerId !== worker.workerId || draft.shiftId !== shift.id) {
    throw new Error('The Paytm draft does not match the active worker shift.')
  }
  await setDoc(doc(db, 'shifts', shift.id), {
    ...paytmDraftFields(draft),
    updatedAt: serverTimestamp()
  }, { merge: true })
}

async function saveWorkerPaytmRecord(worker: ActiveWorker, shift: FirestoreRecord, draft: PaytmDraft) {
  const existingRecords = (await listRecords('worker_payments', { workerId: worker.workerId }))
    .filter((record) => record.shiftId === shift.id)
    .sort((a, b) => timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))
  const data = {
    ...paytmDraftFields(draft),
    date: localDateInputValue(),
    shiftId: shift.id,
    status: 'active',
    ...activeWorkerIdentity('WORKER', worker)
  }
  const existing = existingRecords[0]
  if (existing) {
    await updateRecord('worker_payments', existing.id, data)
    return { ...existing, ...data }
  }
  const created = await createRecord('worker_payments', data)
  return { id: created.id, ...data }
}

async function flushPaytmDraftToFirestore(worker: ActiveWorker, shift: FirestoreRecord) {
  if (!db) throw new Error('Firebase is not configured')
  const localDrafts = [
    paytmDraftStorageKey(worker.workerId),
    legacyPaytmDraftStorageKey(worker.workerId)
  ].flatMap((key) => {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const draft = parsePaytmDraft(JSON.parse(raw) as unknown, worker.workerId, shift.id)
    return draft ? [draft] : []
  })
  const localDraft = localDrafts.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
  const snapshot = await getDoc(doc(db, 'shifts', shift.id))
  if (!snapshot.exists()) throw new Error('The active shift could not be found before submission.')
  const currentShift = { id: snapshot.id, ...snapshot.data() } as FirestoreRecord
  const serverDraft = paytmDraftFromShift(currentShift, worker.workerId)
  const draft = localDraft && (!serverDraft || localDraft.updatedAt > serverDraft.updatedAt)
    ? localDraft
    : serverDraft
  if (!draft) return
  if (draft === localDraft) await savePaytmDraftToShift(worker, currentShift, draft)
  await saveWorkerPaytmRecord(worker, currentShift, draft)
}

type PumpDraftValue = { opening: number; closing: number; price: number; testingLitres: number; updatedAt: number }
type PumpDraft = { workerId: string; shiftId: string; pumps: Record<string, PumpDraftValue> }

function parsePumpDraft(value: unknown, workerId: string, shiftId: string): PumpDraft | null {
  if (typeof value !== 'object' || value === null) return null
  const draft = value as Record<string, unknown>
  if (draft.workerId !== workerId || draft.shiftId !== shiftId || typeof draft.pumps !== 'object' || draft.pumps === null) return null
  const pumps: Record<string, PumpDraftValue> = {}
  Object.entries(draft.pumps as Record<string, unknown>).forEach(([pump, raw]) => {
    if (!pumpNames.includes(pump) || typeof raw !== 'object' || raw === null) return
    const item = raw as Record<string, unknown>
    const values = [item.opening, item.closing, item.price, item.testingLitres, item.updatedAt]
    if (!values.every((part) => typeof part === 'number' && Number.isFinite(part))) return
    pumps[pump] = {
      opening: Math.max(0, item.opening as number),
      closing: Math.max(0, item.closing as number),
      price: Math.max(0, item.price as number),
      testingLitres: (item.testingLitres as number) > 0 ? 5 : 0,
      updatedAt: item.updatedAt as number
    }
  })
  return { workerId, shiftId, pumps }
}

function pumpReadingDraftData(worker: ActiveWorker, shift: FirestoreRecord, pump: string, value: PumpDraftValue) {
  const fuelType = pumpFuelType(pump)
  if (!fuelType) throw new Error(`Unknown pump: ${pump}`)
  const grossLitres = Math.max(0, value.closing - value.opening)
  const netLitres = Math.max(0, grossLitres - value.testingLitres)
  const storedPrices = shift.fuelPriceSnapshot ?? shift.shiftPriceSnapshot
  const priceSnapshot = typeof storedPrices === 'object' && storedPrices !== null
    ? { ...(storedPrices as Record<string, unknown>) }
    : {}
  return {
    pump,
    pumpName: pump,
    fuelType,
    openingReading: value.opening,
    closingReading: value.closing,
    totalLitres: grossLitres,
    fuelPrice: value.price,
    deductionLitres: value.testingLitres,
    deductionApplied: value.testingLitres > 0,
    netLitres,
    totalAmount: rupees(netLitres * value.price),
    priceSnapshot,
    shiftPriceSnapshot: priceSnapshot,
    shiftId: shift.id,
    timestamp: serverTimestamp(),
    draftUpdatedAt: value.updatedAt,
    status: 'active',
    workerName: worker.name,
    workerId: worker.workerId,
    ...activeWorkerIdentity('WORKER', worker)
  }
}

async function savePumpReadingDraft(
  worker: ActiveWorker,
  shift: FirestoreRecord,
  pump: string,
  value: PumpDraftValue,
  existingRecords: FirestoreRecord[]
) {
  if (!db) throw new Error('Firebase is not configured')
  const existing = existingRecords
    .filter((record) => record.shiftId === shift.id
      && record.workerId === worker.workerId
      && String(record.pumpName ?? record.pump ?? '') === pump)
    .sort((a, b) => Number(b.draftUpdatedAt ?? 0) - Number(a.draftUpdatedAt ?? 0)
      || timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))[0]
  const data = pumpReadingDraftData(worker, shift, pump, value)
  const recordId = existing?.id ?? pumpReadingDocumentId(worker.workerId, shift.id, pump)
  if (existing) {
    await updateRecord('pump_readings', recordId, data)
  } else {
    await setDoc(doc(db, 'pump_readings', recordId), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  }
  return { ...existing, ...data, id: recordId }
}

async function flushPumpDraftToFirestore(worker: ActiveWorker, shift: FirestoreRecord) {
  if (!db) throw new Error('Firebase is not configured')
  const raw = localStorage.getItem(pumpDraftStorageKey(worker.workerId, shift.id))
  if (!raw) return
  const draft = parsePumpDraft(JSON.parse(raw) as unknown, worker.workerId, shift.id)
  if (!draft) throw new Error('The saved pump draft is invalid and could not be submitted.')
  const records = await listRecords('pump_readings', { workerId: worker.workerId })
  for (const [pump, value] of Object.entries(draft.pumps)) {
    const serverVersion = records
      .filter((record) => record.shiftId === shift.id && String(record.pumpName ?? record.pump ?? '') === pump)
      .reduce((latest, record) => Math.max(
        latest,
        Number(record.draftUpdatedAt ?? timestampValue(record.updatedAt ?? record.createdAt))
      ), 0)
    if (value.updatedAt > serverVersion) {
      const saved = await savePumpReadingDraft(worker, shift, pump, value, records)
      const existingIndex = records.findIndex((record) => record.id === saved.id)
      if (existingIndex < 0) records.push(saved)
      else records[existingIndex] = saved
    }
  }
}

function workerProfileName(profile: FirestoreRecord) {
  return String(profile.workerName ?? profile['Worker Name'] ?? profile.name ?? '').trim()
}

function workerProfileId(profile: FirestoreRecord) {
  return String(profile.workerId ?? profile['Worker ID'] ?? profile.id).trim()
}

function workerProfileStatus(profile: FirestoreRecord) {
  const status = String(profile.status ?? profile.Status ?? 'Active').toLowerCase()
  return status === 'inactive' || status === 'disabled' ? 'Inactive' : 'Active'
}

async function syncWorkerDirectory(profiles: FirestoreRecord[]) {
  const firestore = db
  if (!firestore) throw new Error('Firebase is not configured')
  const directoryEntries = new Map<string, Record<string, unknown>>()
  profiles.forEach((profile) => {
    const workerId = workerProfileId(profile)
    const workerName = workerProfileName(profile)
    if (!workerId || !workerName) return
    directoryEntries.set(workerId, {
      workerId,
      workerName,
      loginEmail: String(profile.loginEmail ?? workerLoginEmail(workerId)),
      status: workerProfileStatus(profile),
      loginReady: Boolean(profile.authUid),
      pinReady: Boolean(profile.pinHash),
      pinAuthMode: String(profile.pinAuthMode ?? 'legacy')
    })
  })

  const entries = Array.from(directoryEntries.entries())
  for (let index = 0; index < entries.length; index += 400) {
    const batch = writeBatch(firestore)
    entries.slice(index, index + 400).forEach(([workerId, directoryEntry]) => {
      batch.set(doc(firestore, 'worker_directory', workerId), {
        ...directoryEntry,
        updatedAt: serverTimestamp()
      }, { merge: true })
    })
    await batch.commit()
  }
}

function WorkersManagement() {
  const [workers, setWorkers] = useState<FirestoreRecord[]>([])
  const [editing, setEditing] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deletingWorkerId, setDeletingWorkerId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const refresh = useCallback(async () => {
    const profiles = await listRecords('worker_profiles')
    setWorkers(profiles)
    await syncWorkerDirectory(profiles)
  }, [])

  useEffect(() => {
    let active = true
    void refresh().catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [refresh])

  const beginEdit = (worker: FirestoreRecord) => {
    setEditing(worker)
    setValues({
      'Worker Name': workerProfileName(worker),
      'Current PIN': '',
      'Worker PIN': ''
    })
    setOpen(true)
    setError('')
    setSuccess('')
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setSuccess('')
    let secondaryAuth: ReturnType<typeof secondaryWorkerAuth> | null = null
    let createdAuthUser: User | null = null
    let rotatedAuthUser: User | null = null
    let previousAuthPassword = ''
    try {
      if (!db) throw new Error('Firebase is not configured')
      const workerName = String(values['Worker Name'] ?? '').trim()
      const pin = values['Worker PIN'] ?? ''
      const currentPin = values['Current PIN'] ?? ''
      if (!workerName) throw new Error('Worker Name is required')
      if (!/^\d{4}$/.test(pin)) throw new Error('PIN must contain exactly 4 digits')
      const pinHash = await hashWorkerPin(pin)
      const derivedPassword = workerAuthPassword(pin)
      const workerId = editing ? workerProfileId(editing) : `WRK-${Date.now().toString().slice(-8)}`
      const usesPinAuth = editing?.pinAuthMode === 'pin-derived-v1'
      if (usesPinAuth) {
        if (!/^\d{4}$/.test(currentPin)) throw new Error('Enter the current 4-digit PIN to confirm this change.')
        if (await hashWorkerPin(currentPin) !== String(editing?.pinHash ?? '')) {
          throw new Error('Current PIN is incorrect.')
        }
      }
      if (!editing && workers.some((worker) => workerProfileId(worker).toLowerCase() === workerId.toLowerCase())) {
        throw new Error('A worker with this ID already exists. Please try again.')
      }

      const status = editing ? workerProfileStatus(editing) : 'Active'
      const loginEmail = workerLoginEmail(workerId)
      let authUid = String(editing?.authUid ?? '')
      if (!authUid) {
        secondaryAuth = secondaryWorkerAuth()
        await signOutFirebase(secondaryAuth)
        await setPersistence(secondaryAuth, inMemoryPersistence)
        const credential = await createUserWithEmailAndPassword(secondaryAuth, loginEmail, derivedPassword)
        createdAuthUser = credential.user
        authUid = credential.user.uid
      } else if (usesPinAuth) {
        secondaryAuth = secondaryWorkerAuth()
        await signOutFirebase(secondaryAuth)
        await setPersistence(secondaryAuth, inMemoryPersistence)
        const currentPassword = workerAuthPassword(currentPin)
        const credential = await signInWithEmailAndPassword(secondaryAuth, loginEmail, currentPassword)
        rotatedAuthUser = credential.user
        previousAuthPassword = currentPassword
        await updatePassword(credential.user, derivedPassword)
      }

      const pinAuthMode = !editing?.authUid || usesPinAuth ? 'pin-derived-v1' : 'legacy'
      const profileRef = editing
        ? doc(db, 'worker_profiles', editing.id)
        : doc(db, 'worker_profiles', workerId)
      const profileData: Record<string, unknown> = {
        workerId,
        'Worker ID': workerId,
        workerName,
        'Worker Name': workerName,
        name: workerName,
        loginEmail,
        authUid,
        pinHash,
        pinAuthMode,
        Status: status,
        status,
        ...(auth?.currentUser ? { ownerUid: auth.currentUser.uid } : {}),
        updatedAt: serverTimestamp()
      }
      const batch = writeBatch(db)
      if (editing) batch.update(profileRef, profileData)
      else batch.set(profileRef, { ...profileData, createdAt: serverTimestamp() })
      batch.set(doc(db, 'worker_directory', workerId), {
        workerId,
        workerName,
        loginEmail,
        status,
        loginReady: true,
        pinReady: true,
        pinAuthMode,
        updatedAt: serverTimestamp()
      }, { merge: true })
      batch.set(doc(db, 'users', authUid), {
        role: 'WORKER',
        deviceId: authUid,
        workerId,
        workerName,
        active: status === 'Active',
        updatedAt: serverTimestamp()
      }, { merge: true })
      batch.set(doc(db, 'device_sessions', authUid), {
        uid: authUid,
        role: 'WORKER',
        workerId,
        workerName,
        status: status === 'Active' ? 'APPROVED' : 'REJECTED',
        updatedAt: serverTimestamp()
      }, { merge: true })

      try {
        await batch.commit()
      } catch (saveError: unknown) {
        if (rotatedAuthUser) {
          try {
            await updatePassword(rotatedAuthUser, previousAuthPassword)
          } catch (rollbackError: unknown) {
            throw new Error(`${errorMessage(saveError)} Firebase Auth password rollback failed: ${errorMessage(rollbackError)}`)
          }
        }
        if (createdAuthUser) {
          try {
            await deleteUser(createdAuthUser)
          } catch (cleanupError: unknown) {
            throw new Error(`${errorMessage(saveError)} Firebase Auth account cleanup failed: ${errorMessage(cleanupError)}`)
          }
        }
        throw saveError
      }
      setOpen(false)
      setEditing(null)
      setValues({})
      setSuccess(editing ? 'Worker updated.' : 'Worker added.')
      try {
        await refresh()
      } catch (refreshError: unknown) {
        setError(`Worker was saved, but the worker list could not be refreshed: ${errorMessage(refreshError)}`)
      }
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      if (secondaryAuth) {
        try {
          await signOutFirebase(secondaryAuth)
        } catch (signOutError: unknown) {
          setError((previous) => previous
            ? `${previous} Secondary Firebase Auth session sign-out failed: ${errorMessage(signOutError)}`
            : `Secondary Firebase Auth session sign-out failed: ${errorMessage(signOutError)}`)
        }
      }
      setSaving(false)
    }
  }

  const toggleStatus = async (worker: FirestoreRecord) => {
    const name = workerProfileName(worker) || 'This worker'
    const nextStatus = workerProfileStatus(worker) === 'Active' ? 'Inactive' : 'Active'
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      const workerId = workerProfileId(worker)
      const authUid = String(worker.authUid ?? '')
      const workerName = workerProfileName(worker)
      const loginEmail = String(worker.loginEmail ?? workerLoginEmail(workerId))
      const batch = writeBatch(db)
      batch.update(doc(db, 'worker_profiles', worker.id), {
        Status: nextStatus,
        status: nextStatus,
        updatedAt: serverTimestamp()
      })
      batch.set(doc(db, 'worker_directory', workerId), {
        workerId,
        workerName,
        loginEmail,
        status: nextStatus,
        loginReady: Boolean(authUid),
        pinReady: Boolean(worker.pinHash),
        pinAuthMode: String(worker.pinAuthMode ?? 'legacy'),
        updatedAt: serverTimestamp()
      }, { merge: true })
      if (authUid) {
        batch.set(doc(db, 'users', authUid), {
          active: nextStatus === 'Active',
          updatedAt: serverTimestamp()
        }, { merge: true })
        batch.set(doc(db, 'device_sessions', authUid), {
          status: nextStatus === 'Active' ? 'APPROVED' : 'REJECTED',
          updatedAt: serverTimestamp()
        }, { merge: true })
      }
      await batch.commit()
      await refresh()
      setSuccess(`${name} is now ${nextStatus}.`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  const removeWorker = async (worker: FirestoreRecord) => {
    const workerId = workerProfileId(worker)
    const name = workerProfileName(worker) || 'This worker'
    if (!window.confirm('Are you sure you want to permanently delete this worker? They will be removed from the worker list.')) return
    setError('')
    setSuccess('')
    setDeletingWorkerId(workerId)
    try {
      const firestore = db
      if (!firestore) throw new Error('Firebase is not configured')
      if (!workerId) throw new Error('The worker ID is unavailable.')

      const [profileSnapshot, directorySnapshot] = await Promise.all([
        getDocs(query(collection(firestore, 'worker_profiles'), where('workerId', '==', workerId))),
        getDocs(query(collection(firestore, 'worker_directory'), where('workerId', '==', workerId)))
      ])
      const profileIds = new Set([worker.id, ...profileSnapshot.docs.map((profile) => profile.id)])
      const directoryIds = new Set([workerId, ...directorySnapshot.docs.map((profile) => profile.id)])
      const authUids = new Set<string>()
      if (worker.authUid) authUids.add(String(worker.authUid))
      profileSnapshot.docs.forEach((profile) => {
        const authUid = profile.data().authUid
        if (typeof authUid === 'string' && authUid) authUids.add(authUid)
      })

      for (const authUid of authUids) {
        const accessBatch = writeBatch(firestore)
        accessBatch.set(doc(firestore, 'users', authUid), { active: false, updatedAt: serverTimestamp() }, { merge: true })
        accessBatch.set(doc(firestore, 'device_sessions', authUid), {
          status: 'REJECTED',
          updatedAt: serverTimestamp()
        }, { merge: true })
        await accessBatch.commit()
      }

      const recordsToDelete = [
        ...Array.from(profileIds, (id) => doc(firestore, 'worker_profiles', id)),
        ...Array.from(directoryIds, (id) => doc(firestore, 'worker_directory', id))
      ]
      for (let index = 0; index < recordsToDelete.length; index += 450) {
        const deletionBatch = writeBatch(firestore)
        recordsToDelete.slice(index, index + 450).forEach((reference) => deletionBatch.delete(reference))
        await deletionBatch.commit()
      }

      setWorkers((current) => current.filter((profile) =>
        workerProfileId(profile) !== workerId && !profileIds.has(profile.id)
      ))
      setSuccess(`${name} permanently deleted.`)
      try {
        await refresh()
      } catch (refreshError: unknown) {
        setError(`Worker was deleted, but the worker list could not be refreshed: ${errorMessage(refreshError)}`)
      }
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setDeletingWorkerId('')
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Workers</h1></div>
        <button className="primary compact" onClick={() => {
          setEditing(null)
          setValues({ 'Worker Name': '', 'Worker PIN': '' })
          setOpen(true)
          setError('')
          setSuccess('')
        }}>+ Add Worker</button>
      </div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {open && <form className="form-card" onSubmit={(event) => { void save(event) }}>
        <label>Worker Name<input required value={values['Worker Name'] ?? ''} onChange={(event) => setValues({ ...values, 'Worker Name': event.target.value })} /></label>
        {Boolean(editing?.authUid) && editing?.pinAuthMode === 'pin-derived-v1' && <label>Current 4-Digit PIN
          <input required type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4}
            autoComplete="current-password" value={values['Current PIN'] ?? ''}
            onChange={(event) => setValues({ ...values, 'Current PIN': event.target.value.replace(/\D/g, '').slice(0, 4) })} />
        </label>}
        {Boolean(editing?.authUid) && editing?.pinAuthMode !== 'pin-derived-v1' &&
          <p className="muted">This existing account will migrate to PIN sign-in the first time the worker logs in with their current Firebase password.</p>}
        <label>4-Digit PIN
          <input required type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4}
            autoComplete="new-password" value={values['Worker PIN'] ?? ''}
            onChange={(event) => setValues({ ...values, 'Worker PIN': event.target.value.replace(/\D/g, '').slice(0, 4) })} />
        </label>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button className="primary compact" disabled={saving}>{saving ? 'Saving…' : editing ? 'Update Worker' : 'Save Worker'}</button>
        </div>
      </form>}
      {loading ? <div className="empty"><div className="spinner" />Loading workers…</div> :
        workers.length === 0 ? <div className="empty"><h3>No workers yet</h3><p>Add a worker profile to enable direct worker selection.</p></div> :
        <div className="record-list">{workers.map((worker) => <article className="record worker-record" key={worker.id}>
          <div><small>Worker Name</small><strong>{workerProfileName(worker) || '—'}</strong></div>
          <div><small>Login Email</small><strong>{worker.authUid ? String(worker.loginEmail ?? workerLoginEmail(workerProfileId(worker))) : 'Not configured'}</strong></div>
          <div><small>Worker ID</small><strong>{workerProfileId(worker)}</strong></div>
          <div><small>Status</small><strong>{workerProfileStatus(worker)}</strong></div>
          <div><small>PIN</small><strong className={worker.pinHash ? 'worker-pin-set' : 'worker-pin-missing'}>{worker.pinHash ? 'PIN Set' : 'PIN Not Set'}</strong></div>
          <div className="record-actions"><button type="button" className="secondary compact" onClick={() => beginEdit(worker)}><Pencil size={16} /> Edit / View</button>
            <button type="button" className="secondary compact" onClick={() => { void toggleStatus(worker) }}>
              {workerProfileStatus(worker) === 'Active' ? 'Deactivate' : 'Activate'}
            </button>
            <button type="button" className="secondary compact danger-action"
            disabled={Boolean(deletingWorkerId)} onClick={() => { void removeWorker(worker) }}>
            <Trash2 size={16} />{deletingWorkerId === workerProfileId(worker) ? 'Deleting…' : 'Delete'}
            </button></div>
        </article>)}</div>}
    </section>
  )
}

function LorryManagement() {
  const [lorries, setLorries] = useState<FirestoreRecord[]>([])
  const [editing, setEditing] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState({ lorryName: '' })
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const refresh = useCallback(async () => {
    setLorries(await listRecords('company_lorries'))
  }, [])

  useEffect(() => {
    let active = true
    void refresh().catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [refresh])

  const beginEdit = (lorry: FirestoreRecord) => {
    setEditing(lorry)
    setValues({ lorryName: String(lorry.lorryName ?? lorry.name ?? '') })
    setOpen(true)
    setError('')
    setSuccess('')
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const record = { lorryName: values.lorryName.trim() }
      if (editing) await updateRecord('company_lorries', editing.id, record)
      else await createRecord('company_lorries', record)
      await refresh()
      setOpen(false)
      setEditing(null)
      setValues({ lorryName: '' })
      setSuccess(editing ? 'Account updated.' : 'Account added.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (lorry: FirestoreRecord) => {
    const name = String(lorry.lorryName ?? lorry.name ?? 'this account')
    if (!window.confirm(`Delete ${name}? Existing shift records will be retained.`)) return
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      await deleteDoc(doc(db, 'company_lorries', lorry.id))
      await refresh()
      setSuccess(`${name} deleted.`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Account Management</h1></div>
        <button className="primary compact" onClick={() => {
          setEditing(null)
          setValues({ lorryName: '' })
          setOpen(true)
          setError('')
          setSuccess('')
        }}>+ Add Account</button>
      </div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {open && <form className="form-card" onSubmit={(event) => { void save(event) }}>
        <label>Account Name<input required value={values.lorryName} onChange={(event) => setValues({ ...values, lorryName: event.target.value })} /></label>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button className="primary compact" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>}
      {loading ? <div className="empty"><div className="spinner" />Loading accounts…</div> :
        lorries.length === 0 ? <div className="empty"><h3>No accounts saved</h3></div> :
        <div className="record-list">{lorries.map((lorry) => <article className="record" key={lorry.id}>
          <div><small>Account Name</small><strong>{String(lorry.lorryName ?? lorry.name ?? '—')}</strong></div>
          <div className="record-actions"><button type="button" className="secondary compact" onClick={() => beginEdit(lorry)}><Pencil size={16} /> Edit</button>
            <button type="button" className="secondary compact danger-action" onClick={() => { void remove(lorry) }}><Trash2 size={16} /> Delete</button></div>
        </article>)}</div>}
    </section>
  )
}

function workerRecordFilter(activeWorker: ActiveWorker | null) {
  if (!activeWorker) return undefined
  return { workerId: activeWorker.workerId }
}

function useCurrentWorkerShift(activeWorker: ActiveWorker | null) {
  const [shift, setShift] = useState<FirestoreRecord | null>(null)
  const [loading, setLoading] = useState(Boolean(activeWorker))
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!activeWorker) {
      setShift(null)
      setLoading(false)
      return () => { active = false }
    }
    setShift(null)
    setLoading(true)
    void listRecords('shifts', workerRecordFilter(activeWorker)).then((records) => {
      if (active) {
        setShift(records
          .filter((record) => record.status === 'In Progress')
          .sort((a, b) => timestampValue(b.startTime ?? b.createdAt) - timestampValue(a.startTime ?? a.createdAt))[0] ?? null)
        setError('')
      }
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [activeWorker])

  return { shift, loading, error }
}

function dutyPaymentMergeDocumentId(shiftId: string, workerId: string, normalizedName: string) {
  const value = `${shiftId}\u0000${workerId}\u0000${normalizedName}`
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619)
  }
  return `merge_${(hash >>> 0).toString(36)}`
}

async function saveWorkerDutyPayment(values: Record<string, unknown>, shift: FirestoreRecord, worker: ActiveWorker) {
  const firestore = db
  if (!firestore) throw new Error('Firebase is not configured')
  const personName = String(values['Person Name'] ?? '').trim()
  const normalizedName = personName.toLowerCase()
  const amount = Number(values.Amount)
  if (!personName) throw new Error('Person Name is required')
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter a valid amount')

  const payments = collection(firestore, 'duty_payments')
  const shiftPayments = query(
    payments,
    where('workerId', '==', worker.workerId),
    where('shiftId', '==', shift.id)
  )
  const existingSnapshot = await getDocs(shiftPayments)
  const candidateRefs = existingSnapshot.docs.filter((payment) => {
    const data = payment.data()
    return String(data['Person Name'] ?? data.personName ?? '').trim().toLowerCase() === normalizedName
  }).map((payment) => payment.ref)
  const mergeRef = doc(payments, dutyPaymentMergeDocumentId(shift.id, worker.workerId, normalizedName))
  const readRefs = Array.from(new Map(
    [...candidateRefs, mergeRef].map((reference) => [reference.path, reference])
  ).values())

  await runTransaction(firestore, async (transaction) => {
    const snapshots = await Promise.all(readRefs.map((reference) => transaction.get(reference)))
    const matchingPayments = snapshots.filter((payment) => {
      if (!payment.exists()) return false
      const data = payment.data()
      if (!data) return false
      const savedName = String(data['Person Name'] ?? data.personName ?? '').trim().toLowerCase()
      return data.workerId === worker.workerId && data.shiftId === shift.id && savedName === normalizedName
    })
    if (matchingPayments.length > 0) {
      const mergedAmount = matchingPayments.reduce((total, payment) => {
        const data = payment.data() ?? {}
        return total + Number(data.totalAmount ?? data['Total Amount'] ?? data.Amount ?? data.amount ?? data.total ?? data.Total ?? 0)
      }, amount)
      const existingData = matchingPayments[0].data() ?? {}
      const update: Record<string, unknown> = {
        'Person Name': String(existingData['Person Name'] ?? existingData.personName ?? personName).trim(),
        Amount: mergedAmount,
        updatedAt: serverTimestamp()
      }
      for (const amountField of ['amount', 'totalAmount', 'Total Amount', 'total', 'Total']) {
        if (amountField in existingData) update[amountField] = mergedAmount
      }
      transaction.update(matchingPayments[0].ref, update)
      matchingPayments.slice(1).forEach((payment) => transaction.delete(payment.ref))
      return
    }

    const mergeSnapshot = snapshots.find((payment) => payment.ref.path === mergeRef.path)
    if (mergeSnapshot?.exists()) throw new Error('Unable to safely merge this duty payment. Please contact the owner.')
    transaction.set(mergeRef, {
      ...values,
      'Person Name': personName,
      Amount: amount,
      status: 'active',
      shiftId: shift.id,
      ...activeWorkerIdentity('WORKER', worker),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  })
}

function GenericModule({ title, collectionName, fields, role, activeWorker }: {
  title: string
  collectionName: string
  fields: string[]
  role: Role
  activeWorker: ActiveWorker | null
}) {
  const [records, setRecords] = useState<FirestoreRecord[]>([])
  const [open, setOpen] = useState(false)
  const [editingRecord, setEditingRecord] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [customDutyName, setCustomDutyName] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(role === 'WORKER' ? activeWorker : null)

  const fetchRecords = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The approved worker session is unavailable')
    const records = await listRecords(collectionName, workerFilter)
    if (role !== 'WORKER') return records
    if (!activeShift) return []
    return records.filter((record) => record.shiftId === activeShift.id)
  }, [collectionName, role, activeWorker, activeShift])

  useEffect(() => {
    let active = true
    setRecords([])
    setLoading(true)
    void fetchRecords().then((result) => {
      if (active) {
        setRecords(result)
        setError('')
      }
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [fetchRecords])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    try {
      if (role === 'WORKER' && !activeShift) throw new Error('Start a new shift before adding transactions')
      const recordValues: Record<string, unknown> = { ...values }
      if (collectionName === 'fuel_prices') {
        recordValues.Price = Number(values.Price)
      } else if (collectionName === 'expenses') {
        recordValues.Amount = Number(values.Amount)
        if (editingRecord) {
          for (const amountField of ['amount', 'totalAmount', 'Total Amount', 'total', 'Total']) {
            if (amountField in editingRecord) recordValues[amountField] = Number(values.Amount)
          }
        }
      } else if (collectionName === 'duty_payments') {
        recordValues.Amount = Number(values.Amount)
        recordValues['Person Name'] = String(values['Person Name'] ?? '').trim()
      } else if (collectionName === 'oil_sales') {
        recordValues['Number of Bottles Sold'] = Number(values['Number of Bottles Sold'])
        recordValues['Price per Bottle'] = Number(values['Price per Bottle'])
        recordValues['Quantity Sold'] = recordValues['Number of Bottles Sold']
        recordValues['Price Per Litre'] = recordValues['Price per Bottle']
        recordValues['Total Amount'] = Number(values['Number of Bottles Sold']) * Number(values['Price per Bottle'])
      } else if (collectionName === 'distilled_water_sales') {
        recordValues['Bottle Price'] = Number(values['Bottle Price'])
        recordValues['Number of Bottles Sold'] = Number(values['Number of Bottles Sold'])
        recordValues['Total Amount'] = Number(values['Number of Bottles Sold']) * Number(values['Bottle Price'])
        if (editingRecord) {
          for (const amountField of ['totalAmount', 'amount', 'total', 'Total']) {
            if (amountField in editingRecord) recordValues[amountField] = recordValues['Total Amount']
          }
        }
      }
      if (collectionName === 'duty_payments' && role === 'WORKER') {
        if (!activeShift || !activeWorker) throw new Error('Start a new shift before adding duty payments')
        if (editingRecord) {
          recordValues.Amount = Number(values.Amount)
          for (const amountField of ['amount', 'totalAmount', 'Total Amount', 'total', 'Total']) {
            if (amountField in editingRecord) recordValues[amountField] = Number(values.Amount)
          }
          await updateRecord(collectionName, editingRecord.id, recordValues)
        } else {
          await saveWorkerDutyPayment(recordValues, activeShift, activeWorker)
        }
      } else if (editingRecord) {
        await updateRecord(collectionName, editingRecord.id, recordValues)
      } else {
        await createRecord(collectionName, {
          ...recordValues,
          status: 'active',
          ...(role === 'WORKER' && activeShift ? { shiftId: activeShift.id } : {}),
          ...activeWorkerIdentity(role, activeWorker)
        })
      }
      setValues({})
      setEditingRecord(null)
      setCustomDutyName(false)
      setOpen(false)
      setRecords(await fetchRecords())
      setSuccess(editingRecord ? 'Entry updated successfully!' : 'Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  const removeSavedRecord = async (record: FirestoreRecord) => {
    const name = String(
      record['Oil Name'] ?? record['Product Name'] ?? record.Category
      ?? record['Person Name'] ?? record.itemName ?? 'this entry'
    )
    if (!window.confirm(`Delete ${name}?`)) return
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      await deleteDoc(doc(db, collectionName, record.id))
      if (editingRecord?.id === record.id) {
        setEditingRecord(null)
        setOpen(false)
      }
      setRecords(await fetchRecords())
      setSuccess(`${name} deleted.`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  const editSavedRecord = (record: FirestoreRecord) => {
    const personName = String(record['Person Name'] ?? record.personName ?? '')
    const productName = String(record['Product Name'] ?? record.itemName ?? '')
    setEditingRecord(record)
    if (collectionName === 'oil_sales') {
      setValues({
        'Oil Name': String(record['Oil Name'] ?? record.itemName ?? ''),
        'Number of Bottles Sold': String(record['Number of Bottles Sold'] ?? record['Quantity Sold'] ?? ''),
        'Price per Bottle': String(record['Price per Bottle'] ?? record['Price Per Litre'] ?? record.price ?? '')
      })
    } else if (collectionName === 'distilled_water_sales') {
      setValues({
        'Product Name': productName,
        'Number of Bottles Sold': String(record['Number of Bottles Sold'] ?? record['Number of Bottles'] ?? ''),
        'Bottle Price': String(record['Bottle Price'] ?? record.price ?? '')
      })
    } else if (collectionName === 'duty_payments') {
      setValues({
        'Person Name': personName,
        Amount: String(record.Amount ?? record.amount ?? record.totalAmount ?? record['Total Amount'] ?? '')
      })
      setCustomDutyName(!defaultDutyPaymentNames.some((name) => name === personName))
    } else {
      setValues({
        Category: String(record.Category ?? record.category ?? ''),
        Amount: String(record.Amount ?? record.amount ?? record.totalAmount ?? record['Total Amount'] ?? '')
      })
    }
    setError('')
    setSuccess('')
    setOpen(true)
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">FUELTRACK</p><h1>{title}</h1></div><button className="primary compact" onClick={() => {
        setValues(collectionName === 'fuel_prices'
          ? { 'Effective Date': localDateInputValue() }
          : collectionName === 'expenses' ? { Date: localDateInputValue() } : {})
        setEditingRecord(null)
        setCustomDutyName(false)
        setError('')
        setSuccess('')
        setOpen(true)
      }} disabled={role === 'WORKER' && (!activeShift || shiftLoading)}>+ Add New</button></div>
      {shiftError && <div className="error">{shiftError}</div>}
      {open && <form className="form-card" onSubmit={save}>
        {editingRecord && <h2>Update {title} Entry</h2>}
        {collectionName === 'duty_payments' && role === 'WORKER' && <>
          <div className="duty-payment-name-section">
            <span className="duty-payment-name-label">Person Name</span>
            <div className="duty-payment-options" role="group" aria-label="Select person name">
              {defaultDutyPaymentNames.map((name) => <button key={name} type="button"
                className={`secondary duty-payment-option${!customDutyName && values['Person Name'] === name ? ' active' : ''}`}
                aria-pressed={!customDutyName && values['Person Name'] === name}
                onClick={() => {
                  setCustomDutyName(false)
                  setValues((current) => ({ ...current, 'Person Name': name }))
                }}>{name}</button>)}
              <button type="button"
                className={`secondary duty-payment-option${customDutyName ? ' active' : ''}`}
                aria-pressed={customDutyName}
                onClick={() => {
                  setCustomDutyName(true)
                  setValues((current) => ({ ...current, 'Person Name': '' }))
                }}>+ Add New</button>
            </div>
            {customDutyName && <label>Person Name
              <input required type="text" placeholder="Enter custom name..." value={values['Person Name'] ?? ''}
                onChange={(event) => setValues((current) => ({ ...current, 'Person Name': event.target.value }))} />
            </label>}
          </div>
        </>}
        {fields.filter((field) => !(collectionName === 'duty_payments' && role === 'WORKER' && field === 'Person Name'))
          .map((field) => <label key={field}>{field}
          {collectionName === 'fuel_prices' && field === 'Fuel Type'
            ? <select required value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })}>
              <option value="">Select fuel type</option>
              {fuelTypes.map((fuelType) => <option key={fuelType} value={fuelType}>{fuelType}</option>)}
            </select>
            : collectionName === 'fuel_prices' && field === 'Effective Date'
              ? <input required type="date" value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })} />
              : collectionName === 'fuel_prices' && field === 'Price'
                ? <input required type="number" min="0" step="0.01" value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })} />
                : <input
                    required
                    type={
                      (collectionName === 'expenses' && field === 'Date') ||
                      (collectionName === 'fuel_prices' && field === 'Effective Date')
                        ? 'date'
                        : ['Amount', 'Quantity Sold', 'Price Per Litre', 'Number of Bottles Sold', 'Price per Bottle', 'Bottle Price'].includes(field) ? 'number' : 'text'
                    }
                    min={['Amount', 'Price Per Litre', 'Price per Bottle', 'Bottle Price'].includes(field) ? '0' : field === 'Number of Bottles Sold' ? '1' : undefined}
                    step={['Amount', 'Price Per Litre', 'Price per Bottle', 'Bottle Price'].includes(field) ? '0.01' : field === 'Number of Bottles Sold' ? '1' : undefined}
                    value={values[field] || ''}
                    onChange={(e) => setValues({ ...values, [field]: e.target.value })}
                  />}
        </label>)}
        {collectionName === 'oil_sales' && <div className="calculation"><div><span>Total Amount</span><strong>₹{(Number(values['Number of Bottles Sold'] || 0) * Number(values['Price per Bottle'] || 0)).toFixed(2)}</strong></div></div>}
        {collectionName === 'distilled_water_sales' && <div className="calculation"><div><span>Total Amount</span><strong>₹{(Number(values['Number of Bottles Sold'] || 0) * Number(values['Bottle Price'] || 0)).toFixed(2)}</strong></div></div>}
        {error && <div className="error">{error}</div>}
        <div className="form-actions"><button type="button" className="secondary" onClick={() => {
          setOpen(false)
          setEditingRecord(null)
        }}>Cancel</button>
          <button className="primary" disabled={collectionName === 'duty_payments' && role === 'WORKER' && !String(values['Person Name'] ?? '').trim()}>
            {editingRecord ? 'Update' : 'Save'}
          </button>
        </div>
      </form>}
      {error && !open && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {loading ? <div className="empty"><div className="spinner" />Loading records…</div> :
        records.length === 0 ? <div className="empty"><div className="empty-icon"><Activity /></div><h3>No records yet</h3><p>Add the first {title.toLowerCase()} record.</p></div> :
        <div className="record-list">{records.map((record) => <article className="record" key={record.id}>
          {fields.map((field) => <div key={field}><small>{field}</small><strong>{String(record[field] ?? '—')}</strong></div>)}
          {collectionName === 'oil_sales' && <div><small>Total Amount</small><strong>₹{String(record['Total Amount'] ?? '0')}</strong></div>}
          {collectionName === 'distilled_water_sales' && <div><small>Total Amount</small><strong>₹{String(record['Total Amount'] ?? '0')}</strong></div>}
          {Boolean(record.workerName) && <div><small>Worker</small><strong>{String(record.workerName)} · {String(record.workerId ?? '—')}</strong></div>}
          {role === 'WORKER' && ['oil_sales', 'expenses', 'duty_payments', 'distilled_water_sales'].includes(collectionName) && <div className="record-actions">
            <button type="button" className="secondary compact" onClick={() => editSavedRecord(record)}><Pencil size={16} /> Edit</button>
            <button type="button" className="secondary compact danger-action" onClick={() => { void removeSavedRecord(record) }}><Trash2 size={16} /> Delete</button>
          </div>}
        </article>)}</div>}
      {role === 'WORKER' && records.length > 0
        && ['oil_sales', 'expenses', 'duty_payments', 'distilled_water_sales'].includes(collectionName)
        && <div className="oil-sales-summary">
        <span>{collectionName === 'expenses' ? 'Total Expenses'
          : collectionName === 'duty_payments' ? 'Total Duty Payment'
            : collectionName === 'distilled_water_sales' ? 'Total Water Sales'
              : 'Total Oil Sales'}</span>
        <strong>₹{formatShiftAmount(records.reduce((total, record) => total + recordAmount(record), 0))}</strong>
      </div>}
    </section>
  )
}

function DutyOilSection({ activeWorker }: { activeWorker: ActiveWorker | null }) {
  const { shift: activeShift, loading: shiftLoading } = useCurrentWorkerShift(activeWorker)
  const [items, setItems] = useState<DutyOilItem[]>([])
  const [loading, setLoading] = useState(true)
  const [draftReady, setDraftReady] = useState(false)
  const [draftDirty, setDraftDirty] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let active = true
    setDraftReady(false)
    setDraftDirty(false)
    setItems([])
    setError('')
    if (!activeWorker || !activeShift) {
      setLoading(false)
      return () => { active = false }
    }
    setLoading(true)
    void Promise.all([
      listRecords('duty_oil_entries', { workerId: activeWorker.workerId }, activeShift.id),
      db ? getDoc(doc(db, 'shifts', activeShift.id)) : Promise.reject(new Error('Firebase is not configured'))
    ]).then(([records, shiftSnapshot]) => {
      if (!active) return
      const collectionItems = records
        .filter((record) => record.shiftId === activeShift.id && record.workerId === activeWorker.workerId)
        .flatMap((record) => {
          const item = dutyOilItemFromRecord(record, record.id)
          return item ? [item] : []
        })
      const shiftData = shiftSnapshot.exists() ? shiftSnapshot.data() : {}
      const shiftItems = Array.isArray(shiftData.dutyOilEntries)
        ? shiftData.dutyOilEntries.flatMap((entry: unknown) => {
          const item = dutyOilItemFromRecord(entry)
          return item ? [item] : []
        })
        : []
      let localItems: DutyOilItem[] = []
      try {
        const rawDraft = localStorage.getItem(dutyOilDraftStorageKey(activeWorker.workerId))
        if (rawDraft) {
          const localDraft = parseDutyOilDraft(JSON.parse(rawDraft) as unknown, activeWorker.workerId, activeShift.id)
          if (localDraft) localItems = localDraft.items
        }
      } catch (draftError: unknown) {
        setError(`Could not restore Duty Oil draft: ${errorMessage(draftError)}`)
      }
      setItems(mergeDutyOilItems(collectionItems, shiftItems, localItems))
      setDraftReady(true)
    }).catch((loadError: unknown) => {
      if (active) setError(errorMessage(loadError))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [activeWorker, activeShift])

  useEffect(() => {
    if (!activeWorker || !activeShift || !draftReady || !draftDirty) return
    const updatedItems = items.map((item) => ({ ...item }))
    const draft: DutyOilDraft = {
      workerId: activeWorker.workerId,
      shiftId: activeShift.id,
      items: updatedItems,
      updatedAt: Date.now()
    }
    try {
      localStorage.setItem(dutyOilDraftStorageKey(activeWorker.workerId), JSON.stringify(draft))
    } catch (draftError: unknown) {
      setError(`Could not save local Duty Oil draft: ${errorMessage(draftError)}`)
    }
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = setTimeout(() => {
      saveQueue.current = saveQueue.current.then(() =>
        saveDutyOilDraftToFirestore(activeWorker, activeShift, updatedItems)
      ).catch((saveError: unknown) => {
        setError(`Could not autosave Duty Oil details: ${errorMessage(saveError)}`)
      })
    }, 300)
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [activeWorker, activeShift, draftReady, draftDirty, items])

  const addItem = () => {
    setItems((previous) => [...previous, {
      id: globalThis.crypto.randomUUID(),
      oilName: '',
      opening: 0,
      closing: 0,
      pricePerUnit: 0,
      updatedAt: Date.now()
    }])
    setDraftDirty(true)
    setSuccess('')
  }

  const updateItem = (id: string, changes: Partial<Omit<DutyOilItem, 'id' | 'updatedAt'>>) => {
    setItems((previous) => previous.map((item) => item.id === id
      ? { ...item, ...changes, updatedAt: Date.now() }
      : item))
    setDraftDirty(true)
    setError('')
    setSuccess('')
  }

  return (
    <section className="page panel duty-oil-section">
      <div className="page-head">
        <div><p className="eyebrow">WORKER STOCK TRACKING</p><h2>Duty Oil</h2></div>
        <button type="button" className="primary compact" onClick={addItem}
          disabled={!activeWorker || !activeShift || shiftLoading || !draftReady}>+ Add Duty Oil Item</button>
      </div>
      <p className="muted">Opening and closing counts are saved as you work. Used / Sold and amount are calculated automatically.</p>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {!activeShift && !shiftLoading && <div className="empty compact-empty">Start a shift to track Duty Oil.</div>}
      {loading ? <div className="empty compact-empty"><div className="spinner" />Restoring Duty Oil draft…</div> :
        items.length === 0 ? <div className="empty compact-empty">No Duty Oil items yet. Add an item to enter opening and closing counts.</div> :
        <div className="duty-oil-list">{items.map((item) => {
          const used = Math.max(0, item.opening - item.closing)
          const totalAmount = rupees(used * item.pricePerUnit)
          return <article className="duty-oil-card" key={item.id}>
            <label>Oil Name<input required value={item.oilName} disabled={!draftReady}
              placeholder="e.g. 40 Oil, 2T Oil"
              onChange={(event) => updateItem(item.id, { oilName: event.target.value })} /></label>
            <div className="field-grid">
              <label>Opening<input type="number" min="0" step="0.01" value={item.opening} disabled={!draftReady}
                onChange={(event) => updateItem(item.id, { opening: safeNonNegativeAmount(event.target.value) })} /></label>
              <label>Closing<input type="number" min="0" step="0.01" value={item.closing} disabled={!draftReady}
                onChange={(event) => updateItem(item.id, { closing: safeNonNegativeAmount(event.target.value) })} /></label>
              <label>Price per Unit (optional)<input type="number" min="0" step="0.01" value={item.pricePerUnit} disabled={!draftReady}
                onChange={(event) => updateItem(item.id, { pricePerUnit: safeNonNegativeAmount(event.target.value) })} /></label>
            </div>
            <div className="duty-oil-totals">
              <span>Used / Sold <strong>{used.toFixed(2)}</strong></span>
              <span>Total Amount <strong>₹{totalAmount.toFixed(2)}</strong></span>
            </div>
          </article>
        })}</div>}
    </section>
  )
}

function WorkerOilSales({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  return <>
    <GenericModule title="Oil Sales" collectionName="oil_sales"
      fields={['Oil Name', 'Number of Bottles Sold', 'Price per Bottle']} role={role} activeWorker={activeWorker} />
    {role === 'WORKER' && <DutyOilSection activeWorker={activeWorker} />}
  </>
}

function BunkDetails() {
  const [existing, setExisting] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState({ bunkName: '', address: '', gstNumber: '', licenseNumber: '', contactNumber: '' })
  const [editing, setEditing] = useState(true)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    let active = true
    void listRecords('bunk_details').then((records) => {
      if (!active) return
      const bunk = records[0] ?? null
      setExisting(bunk)
      if (bunk) {
        setValues({
          bunkName: String(bunk['Bunk Name'] ?? bunk.bunkName ?? ''),
          address: String(bunk.Address ?? bunk.address ?? ''),
          gstNumber: String(bunk['GST Number'] ?? bunk.gstNumber ?? ''),
          licenseNumber: String(bunk['License Number'] ?? bunk.licenseNumber ?? ''),
          contactNumber: String(bunk['Contact Number'] ?? bunk.contactNumber ?? '')
        })
        setEditing(false)
      }
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!values.bunkName.trim() || !values.address.trim() || !values.contactNumber.trim()) {
      setError('Bunk Name, Address and Contact Number are required')
      return
    }
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const data = {
        'Bunk Name': values.bunkName.trim(),
        Address: values.address.trim(),
        'GST Number': values.gstNumber.trim(),
        'License Number': values.licenseNumber.trim(),
        'Contact Number': values.contactNumber.trim(),
        bunkName: values.bunkName.trim(),
        address: values.address.trim(),
        gstNumber: values.gstNumber.trim(),
        licenseNumber: values.licenseNumber.trim(),
        contactNumber: values.contactNumber.trim(),
        ...(auth?.currentUser ? { ownerUid: auth.currentUser.uid } : {})
      }
      if (existing) await updateRecord('bunk_details', existing.id, data)
      else {
        const created = await createRecord('bunk_details', data)
        setExisting({ id: created.id, ...data })
      }
      setEditing(false)
      setSuccess('Bunk details saved.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Bunk Details</h1></div>
        {existing && !editing && <button className="secondary compact" onClick={() => setEditing(true)}><Pencil size={16} /> Edit Details</button>}
      </div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {loading ? <div className="empty compact-empty"><div className="spinner" />Loading bunk details…</div> :
        <form className="form-card" onSubmit={save}>
          <label>Bunk Name<input required disabled={!editing} value={values.bunkName} onChange={(e) => setValues({ ...values, bunkName: e.target.value })} /></label>
          <label>Address<input required disabled={!editing} value={values.address} onChange={(e) => setValues({ ...values, address: e.target.value })} /></label>
          <label>GST Number<input disabled={!editing} value={values.gstNumber} onChange={(e) => setValues({ ...values, gstNumber: e.target.value })} /></label>
          <label>License Number<input disabled={!editing} value={values.licenseNumber} onChange={(e) => setValues({ ...values, licenseNumber: e.target.value })} /></label>
          <label>Contact Number<input required inputMode="tel" disabled={!editing} value={values.contactNumber} onChange={(e) => setValues({ ...values, contactNumber: e.target.value })} /></label>
          {editing && <div className="form-actions"><button className="primary compact" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button></div>}
        </form>}
    </section>
  )
}

function FuelPriceManagement() {
  const { prices, error: loadError } = useFuelPrices()
  const [values, setValues] = useState<Record<FuelType, string>>({ Petrol: '', Diesel: '', 'Power Petrol': '' })
  const [saving, setSaving] = useState<FuelType | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    setValues({
      Petrol: prices.Petrol !== undefined ? String(prices.Petrol) : '',
      Diesel: prices.Diesel !== undefined ? String(prices.Diesel) : '',
      'Power Petrol': prices['Power Petrol'] !== undefined ? String(prices['Power Petrol']) : ''
    })
  }, [prices])

  const savePrice = async (fuelType: FuelType) => {
    const price = Number(values[fuelType])
    if (!Number.isFinite(price) || price < 0) {
      setError(`Enter a valid ${fuelType} price`)
      return
    }
    setSaving(fuelType)
    setError('')
    setSuccess('')
    try {
      await createRecord('fuel_prices', {
        'Fuel Type': fuelType,
        fuelType,
        Price: price,
        price,
        effectiveDate: serverTimestamp(),
        timestamp: serverTimestamp(),
        status: 'active',
        ...(auth?.currentUser ? { ownerUid: auth.currentUser.uid } : {})
      })
      setSuccess(`${fuelType} price updated to ₹${price.toFixed(2)}.`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(null)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Fuel Price</h1></div></div>
      {loadError && <div className="error">{loadError}</div>}
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      <div className="fuel-price-grid">
        {fuelTypes.map((fuelType) => <article className="fuel-price-card" key={fuelType}>
          <h2>{fuelType} Price</h2>
          <label>{fuelType} Price per Litre
            <input type="number" min="0" step="0.01" value={values[fuelType]} onChange={(e) => setValues({ ...values, [fuelType]: e.target.value })} />
          </label>
          <button className="primary" disabled={saving !== null} onClick={() => { void savePrice(fuelType) }}>
            {saving === fuelType ? 'Updating…' : `Update ${fuelType} Price`}
          </button>
        </article>)}
      </div>
    </section>
  )
}

function timestampValue(value: unknown) {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime()
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (typeof value !== 'object' || value === null) return 0
  if ('toMillis' in value && typeof value.toMillis === 'function') return value.toMillis()
  if ('seconds' in value && typeof value.seconds === 'number') return value.seconds * 1000
  return 0
}

function recordNumber(record: Record<string, unknown> | null | undefined, ...keys: string[]) {
  for (const key of keys) {
    const value = record?.[key]
    if (value !== undefined && value !== null && value !== '') {
      const number = Number(value)
      if (Number.isFinite(number)) return number
    }
  }
  return 0
}

function recordAmount(record: FirestoreRecord) {
  return recordNumber(record, 'totalAmount', 'Total Amount', 'Amount', 'amount', 'total', 'Total')
}

function outstandingEntryAmount(record: FirestoreRecord) {
  return recordNumber(record, 'amount', 'Amount', 'totalAmount', 'Total Amount')
}

function dutyOilEntryAmount(record: FirestoreRecord) {
  const savedAmountKeys = ['dutyOilTotal', 'totalAmount', 'Total Amount', 'Amount', 'amount', 'total', 'Total']
  if (savedAmountKeys.some((key) => record[key] !== undefined && record[key] !== null && record[key] !== '')) {
    return recordNumber(record, ...savedAmountKeys)
  }
  const used = Math.max(0, recordNumber(record, 'opening', 'Opening') - recordNumber(record, 'closing', 'Closing'))
  return rupees(used * recordNumber(record, 'pricePerUnit', 'Price per Unit'))
}

function recordDateLabel(record: FirestoreRecord, ...keys: string[]) {
  const value = keys.map((key) => record[key]).find((item) => item !== undefined && item !== null)
  const milliseconds = timestampValue(value)
  return milliseconds ? new Date(milliseconds).toLocaleString() : '—'
}

type TankerVehicleGroup = {
  key: string
  lorryName: string
  entries: FirestoreRecord[]
  totalLitres: number
  totalAmount: number
}

function groupTankerEntries(entries: FirestoreRecord[]): TankerVehicleGroup[] {
  const groups = new Map<string, TankerVehicleGroup>()
  entries.forEach((record) => {
    const lorryName = String(record.lorryName ?? record.name ?? 'Unknown Account').trim() || 'Unknown Account'
    const lorryId = String(record.lorryId ?? '').trim()
    const key = lorryId
      ? `id:${lorryId}`
      : `name:${lorryName.toLowerCase()}`
    const group = groups.get(key) ?? {
      key,
      lorryName,
      entries: [],
      totalLitres: 0,
      totalAmount: 0
    }
    group.entries.push(record)
    group.totalLitres += recordNumber(record, 'litres', 'Litres')
    group.totalAmount = rupees(group.totalAmount + recordAmount(record))
    groups.set(key, group)
  })
  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      entries: group.entries.sort((a, b) =>
        timestampValue(a.createdAt ?? a.timestamp) - timestampValue(b.createdAt ?? b.timestamp)
      )
    }))
    .sort((a, b) => a.lorryName.localeCompare(b.lorryName))
}

function formatTankerLitres(value: number) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(value)
}

function TankerVehicleBreakdown({ entries, emptyMessage = 'No account deliveries recorded.', onEdit, onDelete }: {
  entries: FirestoreRecord[]
  emptyMessage?: string
  onEdit?: (entry: FirestoreRecord) => void
  onDelete?: (entry: FirestoreRecord) => void
}) {
  const vehicles = groupTankerEntries(entries)
  const totalLitres = entries.reduce((sum, record) => sum + recordNumber(record, 'litres', 'Litres'), 0)
  const totalAmount = rupees(entries.reduce((sum, record) => sum + recordAmount(record), 0))
  const litreExpression = entries.length
    ? entries.map((record) => formatTankerLitres(recordNumber(record, 'litres', 'Litres'))).join(' + ')
    : '0'

  return (
    <div className="tanker-breakdown">
      {vehicles.length === 0 ? <p className="tanker-empty">{emptyMessage}</p> :
        vehicles.map((vehicle) => {
          const litreExpression = vehicle.entries
            .map((record) => formatTankerLitres(recordNumber(record, 'litres', 'Litres')))
            .join(' + ')
          return <article className="tanker-vehicle-card" key={vehicle.key}>
            <h4>{vehicle.lorryName}</h4>
            <ol className="tanker-entry-list">
              {vehicle.entries.map((record, index) => <li key={record.id}>
                <div>
                  <strong>Entry {index + 1}: {formatTankerLitres(recordNumber(record, 'litres', 'Litres'))} L</strong>
                  <small>{String(record.fuelType ?? 'Fuel')} · ₹{recordNumber(record, 'ratePerLitre', 'fuelPrice').toFixed(2)}/L</small>
                  <small>{recordDateLabel(record, 'createdAt', 'timestamp')}</small>
                </div>
                <strong>₹{recordAmount(record).toFixed(2)}</strong>
                {(onEdit || onDelete) && <div className="tanker-entry-actions">
                  {onEdit && <button type="button" className="secondary compact" onClick={() => onEdit(record)}><Pencil size={16} /> Edit</button>}
                  {onDelete && <button type="button" className="secondary compact danger-action" onClick={() => onDelete(record)}><Trash2 size={16} /> Delete</button>}
                </div>}
              </li>)}
            </ol>
            <footer className="tanker-vehicle-footer">
              <span><small>Total Litres</small><strong>{litreExpression} = {formatTankerLitres(vehicle.totalLitres)} Litres</strong></span>
              <span><small>Total Amount</small><strong>₹{vehicle.totalAmount.toFixed(2)}</strong></span>
            </footer>
          </article>
        })}
      <div className="tanker-grand-total">
        <strong>All Accounts Grand Total</strong>
        <span>Total Litres: {litreExpression} = {formatTankerLitres(totalLitres)} Litres</span>
        <span>Total Amount: ₹{totalAmount.toFixed(2)}</span>
      </div>
    </div>
  )
}

function fuelTypeFromValue(value: unknown): FuelType | null {
  if (typeof value !== 'string') return null
  return fuelTypes.find((fuelType) => fuelType.toLowerCase() === value.trim().toLowerCase()) ?? null
}

function recordFuelType(record: FirestoreRecord) {
  return fuelTypeFromValue(record.fuelType ?? record['Fuel Type'])
}

function recordFuelPrice(record: FirestoreRecord) {
  const value = record.price ?? record.Price ?? record.pricePerLitre ?? record['Price Per Litre'] ?? record.ratePerLitre
  const price = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(price) && price >= 0 ? price : null
}

function effectiveDateValue(record: FirestoreRecord) {
  const value = record.effectiveDate ?? record['Effective Date']
  if (typeof value === 'object' && value !== null && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis()
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime()
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function useFuelPrices() {
  const [prices, setPrices] = useState<Partial<Record<FuelType, number>>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | null = null
    void Promise.resolve().then(() => {
      if (!active) return
      unsubscribe = subscribeRecords('fuel_prices', (records) => {
        const latestPrices: Partial<Record<FuelType, { price: number; effectiveDate: number; savedAt: number }>> = {}
        records.forEach((record) => {
          const fuelType = recordFuelType(record)
          const price = recordFuelPrice(record)
          if (!fuelType || price === null) return
          const effectiveDate = effectiveDateValue(record)
          const savedAt = timestampValue(record.createdAt ?? record.updatedAt)
          const latest = latestPrices[fuelType]
          if (!latest || effectiveDate > latest.effectiveDate ||
            (effectiveDate === latest.effectiveDate && savedAt >= latest.savedAt)) {
            latestPrices[fuelType] = { price, effectiveDate, savedAt }
          }
        })
        if (active) {
          const currentPrices: Partial<Record<FuelType, number>> = {}
          fuelTypes.forEach((fuelType) => {
            if (latestPrices[fuelType]) currentPrices[fuelType] = latestPrices[fuelType].price
          })
          setPrices(currentPrices)
          setError('')
        }
      }, (e: Error) => {
        if (active) setError(errorMessage(e))
      })
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  return { prices, error }
}

function pumpFuelType(pumpName: string): FuelType | null {
  if (pumpName.startsWith('Petrol Pump')) return 'Petrol'
  if (pumpName.startsWith('Diesel Pump')) return 'Diesel'
  if (pumpName.startsWith('Power Petrol')) return 'Power Petrol'
  return null
}

function pricesForShift(shift: FirestoreRecord | null, currentPrices: Partial<Record<FuelType, number>>) {
  const stored = shift?.fuelPriceSnapshot ?? shift?.shiftPriceSnapshot
  if (typeof stored !== 'object' || stored === null) return currentPrices
  const snapshot = { ...currentPrices }
  fuelTypes.forEach((fuelType) => {
    const value = (stored as Record<string, unknown>)[fuelType]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) snapshot[fuelType] = value
  })
  return snapshot
}

function recordIsToday(record: FirestoreRecord) {
  const createdAt = timestampValue(record.createdAt ?? record.timestamp)
  if (!createdAt) return false
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  return createdAt >= todayStart && createdAt < tomorrowStart
}

type ShiftReportSnapshot = {
  pumpReadings: FirestoreRecord[]
  oilSales: FirestoreRecord[]
  dutyOilEntries: FirestoreRecord[]
  waterSales: FirestoreRecord[]
  tankerEntries: FirestoreRecord[]
  expenses: FirestoreRecord[]
  dutyPayments: FirestoreRecord[]
  cashEntries: FirestoreRecord[]
  paymentRecords: FirestoreRecord[]
  outstandingEntries: FirestoreRecord[]
  totals: {
    pumpSales: number
    pumpLitres: number
    oilSales: number
    dutyOilSales: number
    waterSales: number
    tankerAmount: number
    expenses: number
    dutyPayments: number
    outstanding: number
    cashCounted: number
    totalSales: number
    cashCollection: number
    paytmCollection: number
    totalCollection: number
    netCollectable: number
    expectedCash: number
    expectedPaytm: number
    totalAccounted: number
    reconciliationDifference: number
    finalShiftTotal: number
  }
}

type ShiftEditDraft = Pick<ShiftReportSnapshot,
  'pumpReadings' | 'oilSales' | 'dutyOilEntries' | 'waterSales' | 'tankerEntries' |
  'expenses' | 'dutyPayments' | 'cashEntries' | 'paymentRecords'
>

function createShiftReport(records: {
  pumpReadings: FirestoreRecord[]
  oilSales: FirestoreRecord[]
  dutyOilEntries?: FirestoreRecord[]
  waterSales: FirestoreRecord[]
  tankerEntries: FirestoreRecord[]
  expenses: FirestoreRecord[]
  dutyPayments: FirestoreRecord[]
  cashEntries: FirestoreRecord[]
  paymentRecords: FirestoreRecord[]
  outstandingEntries?: FirestoreRecord[]
}): ShiftReportSnapshot {
  const sortedCash = [...records.cashEntries].sort((a, b) =>
    timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)
  )
  const paymentRecords = [...records.paymentRecords].sort((a, b) =>
    timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt)
  ).slice(0, 1)
  const pumpSales = records.pumpReadings.reduce((sum, record) => sum + recordAmount(record), 0)
  const oilSales = records.oilSales.reduce((sum, record) => sum + recordAmount(record), 0)
  const dutyOilSales = (records.dutyOilEntries ?? []).reduce((sum, record) => sum + dutyOilEntryAmount(record), 0)
  const waterSales = records.waterSales.reduce((sum, record) => sum + recordAmount(record), 0)
  const expenses = records.expenses.reduce((sum, record) => sum + recordAmount(record), 0)
  const dutyPayments = records.dutyPayments.reduce((sum, record) => sum + recordAmount(record), 0)
  const outstandingEntries = records.outstandingEntries ?? []
  const outstanding = outstandingEntries.reduce((sum, record) => sum + outstandingEntryAmount(record), 0)
  const totalSales = rupees(pumpSales + oilSales + dutyOilSales + waterSales)
  const netCollectable = rupees(totalSales - expenses - dutyPayments)
  const paytmCollection = rupees(paymentRecords.reduce((sum, record) => sum + recordNumber(record, 'totalPaytm', 'Total Paytm'), 0))
  const expectedPaytm = rupees(paymentRecords.reduce((sum, record) => {
    const normalPaytm = rupees(recordNumber(record, 'nightPaytm') - recordNumber(record, 'dutyPaytm'))
    return sum + rupees(normalPaytm + recordNumber(record, 'todayPaytm'))
  }, 0))
  const latestCash = sortedCash[0]
  const cashCollection = latestCash ? rupees(recordAmount(latestCash)) : 0
  const expectedCash = rupees(netCollectable - expectedPaytm)
  const totalAccounted = rupees(cashCollection + paytmCollection)
  const reconciliationDifference = rupees(totalAccounted - netCollectable)
  return {
    ...records,
    dutyOilEntries: records.dutyOilEntries ?? [],
    outstandingEntries,
    cashEntries: sortedCash,
    paymentRecords,
    totals: {
      pumpSales: rupees(pumpSales),
      pumpLitres: records.pumpReadings.reduce((sum, record) => sum + recordNumber(record, 'netLitres', 'litres', 'Litres'), 0),
      oilSales: rupees(oilSales),
      dutyOilSales: rupees(dutyOilSales),
      waterSales: rupees(waterSales),
      tankerAmount: rupees(records.tankerEntries.reduce((sum, record) => sum + recordAmount(record), 0)),
      expenses: rupees(expenses),
      dutyPayments: rupees(dutyPayments),
      outstanding: rupees(outstanding),
      cashCounted: latestCash ? rupees(recordAmount(latestCash)) : 0,
      totalSales,
      cashCollection,
      paytmCollection,
      totalCollection: totalAccounted,
      netCollectable,
      expectedCash,
      expectedPaytm,
      totalAccounted,
      reconciliationDifference,
      finalShiftTotal: netCollectable
    }
  }
}

function reportRows(value: unknown): FirestoreRecord[] {
  return Array.isArray(value) ? value.filter((row): row is FirestoreRecord =>
    typeof row === 'object' && row !== null && 'id' in row
  ) : []
}

function shiftReportFromApproval(approval: FirestoreRecord, workerId?: string): ShiftReportSnapshot {
  const storedTotals = typeof approval.totals === 'object' && approval.totals !== null
    ? approval.totals as Record<string, unknown>
    : approval
  const workerRows = (value: unknown) => reportRows(value).filter((record) => !workerId || record.workerId === workerId)
  const pumpReadings = workerRows(approval.pumpReadings)
  const oilSales = workerRows(approval.oilSales)
  const dutyOilEntries = workerRows(approval.dutyOilEntries)
  const waterSales = workerRows(approval.waterSales)
  const tankerEntries = workerRows(approval.tankerEntries)
  const expenses = workerRows(approval.expenses)
  const dutyPayments = workerRows(approval.dutyPayments)
  const outstandingEntries = workerRows(approval.outstandingEntries).filter((record) =>
    !record.shiftId || record.shiftId === String(approval.shiftId ?? '')
  )
  const cashEntries = workerRows(approval.cashEntries)
  const approvalShiftId = String(approval.shiftId ?? '')
  const shiftStart = timestampValue(approval.shiftStartTime)
  const shiftEnd = timestampValue(approval.submittedAt)
  const paymentRecords = workerRows(approval.paymentRecords).filter((record) => {
    if (record.shiftId) return record.shiftId === approvalShiftId
    const recordedAt = timestampValue(record.createdAt ?? record.updatedAt)
    if (shiftStart && shiftEnd) return recordedAt >= shiftStart && recordedAt <= shiftEnd
    return String(record.date ?? record.Date ?? '') === dateInputValue(shiftStart || shiftEnd || 0)
  })
  const derived = createShiftReport({
    pumpReadings, oilSales, dutyOilEntries, waterSales, tankerEntries, expenses, dutyPayments, cashEntries,
    paymentRecords, outstandingEntries
  })
  const savedOrDerived = (key: string, fallback: number) =>
    !workerId && Object.prototype.hasOwnProperty.call(storedTotals, key)
      ? recordNumber(storedTotals, key)
      : !workerId && Object.prototype.hasOwnProperty.call(approval, key)
        ? recordNumber(approval, key)
        : fallback
  const savedDutyOilOrDerived = (key: string, fallback: number) =>
    (!workerId || approval.workerId === workerId) && Object.prototype.hasOwnProperty.call(storedTotals, key)
      ? recordNumber(storedTotals, key)
      : (!workerId || approval.workerId === workerId) && Object.prototype.hasOwnProperty.call(approval, key)
        ? recordNumber(approval, key)
        : fallback
  const pumpSales = pumpReadings.length
    ? derived.totals.pumpSales
    : savedOrDerived('pumpSales', savedOrDerived('pumpSalesTotal', derived.totals.pumpSales))
  const oilSalesTotal = oilSales.length
    ? derived.totals.oilSales
    : savedOrDerived('oilSales', savedOrDerived('oilSalesTotal', derived.totals.oilSales))
  const dutyOilSalesTotal = dutyOilEntries.length
    ? derived.totals.dutyOilSales
    : savedDutyOilOrDerived('dutyOilSales', savedDutyOilOrDerived('dutyOilSalesTotal', savedDutyOilOrDerived('dutyOilTotal', derived.totals.dutyOilSales)))
  const waterSalesTotal = waterSales.length
    ? derived.totals.waterSales
    : savedOrDerived('waterSales', savedOrDerived('waterSalesTotal', derived.totals.waterSales))
  const expensesTotal = expenses.length
    ? derived.totals.expenses
    : savedOrDerived('expenses', savedOrDerived('expensesTotal', derived.totals.expenses))
  const dutyPaymentsTotal = dutyPayments.length
    ? derived.totals.dutyPayments
    : savedOrDerived('dutyPayments', savedOrDerived('dutyPaymentsTotal', derived.totals.dutyPayments))
  const cashCounted = cashEntries.length
    ? derived.totals.cashCounted
    : savedOrDerived('cashCounted', derived.totals.cashCounted)
  const paytmCollection = paymentRecords.length
    ? derived.totals.paytmCollection
    : savedOrDerived('paytmCollection', derived.totals.paytmCollection)
  const outstandingTotal = outstandingEntries.length
    ? derived.totals.outstanding
    : savedDutyOilOrDerived('outstanding', savedDutyOilOrDerived('outstandingTotal', derived.totals.outstanding))
  const expectedPaytm = paymentRecords.length
    ? derived.totals.expectedPaytm
    : savedOrDerived('expectedPaytm', derived.totals.expectedPaytm)
  const totalSales = rupees(pumpSales + oilSalesTotal + dutyOilSalesTotal + waterSalesTotal)
  const netCollectable = rupees(totalSales - expensesTotal - dutyPaymentsTotal)
  const expectedCash = rupees(netCollectable - expectedPaytm)
  const totalAccounted = rupees(cashCounted + paytmCollection)
  return {
    ...derived,
    totals: {
      ...derived.totals,
      pumpSales,
      pumpLitres: pumpReadings.length ? derived.totals.pumpLitres : savedOrDerived('pumpLitres', derived.totals.pumpLitres),
      oilSales: oilSalesTotal,
      dutyOilSales: dutyOilSalesTotal,
      waterSales: waterSalesTotal,
      tankerAmount: tankerEntries.length
        ? derived.totals.tankerAmount
        : savedOrDerived('tankerAmount', savedOrDerived('tankerAmountTotal', derived.totals.tankerAmount)),
      expenses: expensesTotal,
      dutyPayments: dutyPaymentsTotal,
      outstanding: outstandingTotal,
      cashCounted,
      totalSales,
      cashCollection: cashCounted,
      paytmCollection,
      totalCollection: totalAccounted,
      netCollectable,
      expectedCash,
      expectedPaytm,
      totalAccounted,
      reconciliationDifference: rupees(totalAccounted - netCollectable),
      finalShiftTotal: netCollectable
    }
  }
}

type ShiftPumpSummary = {
  fuelType: FuelType
  pumps: Array<{ name: string; litres: number; amount: number }>
  totalAmount: number
}

function pumpReadingLitres(record: FirestoreRecord) {
  const hasNetLitres = ['netLitres', 'litres', 'Litres'].some((key) =>
    record[key] !== undefined && record[key] !== null && record[key] !== ''
  )
  return hasNetLitres
    ? recordNumber(record, 'netLitres', 'litres', 'Litres')
    : Math.max(0, recordNumber(record, 'totalLitres') - recordNumber(record, 'deductionLitres', 'testingLitres'))
}

function shiftPumpSummaries(report: ShiftReportSnapshot): ShiftPumpSummary[] {
  return fuelTypes.map((fuelType) => {
    const pumpNamesForType = pumpNames.filter((name) => pumpFuelType(name) === fuelType)
    const pumps = pumpNamesForType.map((name) => {
      const records = report.pumpReadings.filter((record) =>
        String(record.pumpName ?? record.pump ?? '').trim().toLowerCase() === name.toLowerCase()
      )
      const litres = records.reduce((sum, record) => sum + pumpReadingLitres(record), 0)
      const amount = rupees(records.reduce((sum, record) => {
        const savedAmount = recordAmount(record)
        return sum + (savedAmount || rupees(pumpReadingLitres(record) * recordNumber(record, 'fuelPrice', 'ratePerLitre')))
      }, 0))
      return { name, litres, amount }
    })
    return {
      fuelType,
      pumps,
      totalAmount: rupees(pumps.reduce((sum, pump) => sum + pump.amount, 0))
    }
  })
}

function shiftSettlement(report: ShiftReportSnapshot) {
  const totalFuelSales = rupees(report.totals.pumpSales)
  const totalOilSales = rupees(report.totals.oilSales)
  const totalDutyOilSales = rupees(report.totals.dutyOilSales)
  const totalWaterSales = rupees(report.totals.waterSales)
  const totalAccountCredit = rupees(report.totals.tankerAmount)
  const totalPaytm = report.paymentRecords.length
    ? paytmSummary(report.paymentRecords).totalPaytm
    : report.totals.paytmCollection
  const totalExpenses = rupees(report.totals.expenses)
  const totalDutyPayment = rupees(report.totals.dutyPayments)
  const totalOutstanding = rupees(report.totals.outstanding)
  const totalSales = rupees(totalFuelSales + totalOilSales + totalDutyOilSales + totalWaterSales)
  const netSales = rupees(
    totalSales -
    (totalAccountCredit + totalPaytm + totalExpenses + totalDutyPayment)
  )
  const finalNetSales = rupees(netSales - totalOutstanding)
  const paytmCollected = totalPaytm
  const collected = rupees(report.totals.cashCollection + paytmCollected)
  const difference = rupees(collected - finalNetSales)
  return {
    totalFuelSales,
    totalSales,
    totalAccountCredit,
    netSales,
    totalOutstanding,
    finalNetSales,
    totalPaytm,
    totalExpenses,
    totalDutyPayment,
    paytmCollected,
    collected,
    difference,
    status: difference === 0 ? 'SETTLED' : difference < 0 ? 'SHORTAGE' : 'EXCESS'
  }
}

function formatShiftLitres(value: number) {
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function formatShiftAmount(value: number) {
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function paytmSummary(records: FirestoreRecord[]) {
  return records.reduce((summary, record) => {
    const nightPaytm = recordNumber(record, 'nightPaytm')
    const yesterdayPaytm = recordNumber(record, 'dutyPaytm')
    const normalPaytm = rupees(nightPaytm - yesterdayPaytm)
    const todayPaytm = recordNumber(record, 'todayPaytm')
    return {
      nightPaytm: rupees(summary.nightPaytm + nightPaytm),
      yesterdayPaytm: rupees(summary.yesterdayPaytm + yesterdayPaytm),
      normalPaytm: rupees(summary.normalPaytm + normalPaytm),
      todayPaytm: rupees(summary.todayPaytm + todayPaytm),
      totalPaytm: rupees(summary.totalPaytm + normalPaytm + todayPaytm)
    }
  }, { nightPaytm: 0, yesterdayPaytm: 0, normalPaytm: 0, todayPaytm: 0, totalPaytm: 0 })
}

function createShiftEditDraft(report: ShiftReportSnapshot): ShiftEditDraft {
  return {
    pumpReadings: report.pumpReadings.map((record) => ({ ...record })),
    oilSales: report.oilSales.map((record) => ({ ...record })),
    dutyOilEntries: report.dutyOilEntries.map((record) => ({ ...record })),
    waterSales: report.waterSales.map((record) => ({ ...record })),
    tankerEntries: report.tankerEntries.map((record) => ({ ...record })),
    expenses: report.expenses.map((record) => ({ ...record })),
    dutyPayments: report.dutyPayments.map((record) => ({ ...record })),
    cashEntries: report.cashEntries.map((record) => ({
      ...record,
      denominations: typeof record.denominations === 'object' && record.denominations !== null
        ? { ...record.denominations as Record<string, unknown> }
        : {}
    })),
    paymentRecords: report.paymentRecords.map((record) => ({ ...record }))
  }
}

function updateShiftEditRecord(
  draft: ShiftEditDraft,
  collectionName: keyof ShiftEditDraft,
  index: number,
  changes: Record<string, unknown>
): ShiftEditDraft {
  return {
    ...draft,
    [collectionName]: draft[collectionName].map((record, recordIndex) =>
      recordIndex === index ? { ...record, ...changes } : record
    )
  } as ShiftEditDraft
}

function prepareShiftEditDraft(draft: ShiftEditDraft): ShiftEditDraft {
  const pumpReadings = draft.pumpReadings.map((record) => {
    const openingReading = recordNumber(record, 'openingReading', 'opening')
    const closingReading = recordNumber(record, 'closingReading', 'closing')
    const deductionApplied = Boolean(record.deductionApplied ?? record.deductionLitres)
    const deductionLitres = deductionApplied ? 5 : 0
    const netLitres = litres(openingReading, closingReading, deductionLitres)
    const totalAmount = rupees(netLitres * recordNumber(record, 'fuelPrice', 'ratePerLitre'))
    return {
      ...record,
      openingReading,
      closingReading,
      totalLitres: rupees(Math.max(0, closingReading - openingReading)),
      deductionApplied,
      deductionLitres,
      netLitres,
      totalAmount,
      'Total Amount': totalAmount
    }
  })
  const expenses = draft.expenses.map((record) => {
    const amount = recordNumber(record, 'Amount', 'amount', 'totalAmount', 'Total Amount')
    return { ...record, Amount: amount, totalAmount: amount, 'Total Amount': amount }
  })
  const dutyPayments = draft.dutyPayments.map((record) => {
    const amount = recordNumber(record, 'Amount', 'amount', 'totalAmount', 'Total Amount')
    return { ...record, Amount: amount, totalAmount: amount, 'Total Amount': amount }
  })
  const oilSales = draft.oilSales.map((record) => {
    const quantity = recordNumber(record, 'Number of Bottles Sold', 'Quantity Sold')
    const price = recordNumber(record, 'Price per Bottle', 'Price Per Litre', 'price')
    const totalAmount = rupees(quantity * price)
    return {
      ...record,
      'Number of Bottles Sold': quantity,
      'Quantity Sold': quantity,
      'Price per Bottle': price,
      'Price Per Litre': price,
      'Total Amount': totalAmount,
      totalAmount
    }
  })
  const waterSales = draft.waterSales.map((record) => {
    const quantity = recordNumber(record, 'Number of Bottles Sold', 'Number of Bottles')
    const price = recordNumber(record, 'Bottle Price', 'price')
    const totalAmount = rupees(quantity * price)
    return {
      ...record,
      'Number of Bottles Sold': quantity,
      'Number of Bottles': quantity,
      'Bottle Price': price,
      'Total Amount': totalAmount,
      totalAmount
    }
  })
  const cashEntries = draft.cashEntries.map((record) => {
    const sourceDenominations = typeof record.denominations === 'object' && record.denominations !== null
      ? record.denominations as Record<string, unknown>
      : {}
    const denominations = Object.fromEntries(cashDenominations.map((value) => [
      String(value),
      Math.max(0, Math.floor(Number(sourceDenominations[String(value)] ?? 0)))
    ]))
    const total = cashTotal(denominations)
    return { ...record, denominations, total, totalAmount: total }
  })
  const paymentRecords = draft.paymentRecords.map((record) => {
    const nightPaytm = recordNumber(record, 'nightPaytm')
    const dutyPaytm = recordNumber(record, 'dutyPaytm')
    const todayPaytm = recordNumber(record, 'todayPaytm')
    const normalPaytm = rupees(nightPaytm - dutyPaytm)
    const totalPaytm = rupees(normalPaytm + todayPaytm)
    return { ...record, nightPaytm, dutyPaytm, normalPaytm, todayPaytm, totalPaytm }
  })
  return { ...draft, pumpReadings, expenses, dutyPayments, oilSales, waterSales, cashEntries, paymentRecords }
}

async function saveShiftHistoryEdit(
  approval: FirestoreRecord,
  draft: ShiftEditDraft,
  worker: ActiveWorker
) {
  const firestore = db
  if (!firestore) throw new Error('Firebase is not configured')
  const shiftId = typeof approval.shiftId === 'string' ? approval.shiftId : ''
  if (!shiftId) throw new Error('This history record has no linked shift ID and cannot be safely edited.')
  const normalized = prepareShiftEditDraft(draft)
  if (normalized.pumpReadings.some((record) =>
    recordNumber(record, 'closingReading') < recordNumber(record, 'openingReading')
  )) throw new Error('Closing reading cannot be less than opening reading.')
  const withWorkerIdentity = (records: FirestoreRecord[]) => records.map((record) => ({
    ...record,
    shiftId,
    workerId: worker.workerId,
    workerName: worker.name
  }))
  const prepared: ShiftEditDraft = {
    pumpReadings: withWorkerIdentity(normalized.pumpReadings),
    oilSales: withWorkerIdentity(normalized.oilSales),
    dutyOilEntries: withWorkerIdentity(normalized.dutyOilEntries),
    waterSales: withWorkerIdentity(normalized.waterSales),
    tankerEntries: withWorkerIdentity(normalized.tankerEntries),
    expenses: withWorkerIdentity(normalized.expenses),
    dutyPayments: withWorkerIdentity(normalized.dutyPayments),
    cashEntries: withWorkerIdentity(normalized.cashEntries),
    paymentRecords: withWorkerIdentity(normalized.paymentRecords)
  }
  const collections = [
    ['pump_readings', prepared.pumpReadings],
    ['expenses', prepared.expenses],
    ['duty_payments', prepared.dutyPayments],
    ['oil_sales', prepared.oilSales],
    ['distilled_water_sales', prepared.waterSales],
    ['cash_entries', prepared.cashEntries],
    ['worker_payments', prepared.paymentRecords]
  ] as const
  const snapshots = await Promise.all(collections.map(([name]) =>
    getDocs(query(
      collection(firestore, name),
      where('shiftId', '==', shiftId),
      where('workerId', '==', worker.workerId)
    ))
  ))

  for (let collectionIndex = 0; collectionIndex < collections.length; collectionIndex += 1) {
    const [, records] = collections[collectionIndex]
    const snapshot = snapshots[collectionIndex]
    const updates = snapshot.docs.flatMap((document) => {
      const record = records.find((item) => item.id === document.id)
      if (!record) return []
      const data: Record<string, unknown> = { ...record }
      delete data.id
      return [{ ref: document.ref, data }]
    })
    for (let offset = 0; offset < updates.length; offset += 450) {
      const batch = writeBatch(firestore)
      updates.slice(offset, offset + 450).forEach(({ ref, data }) => batch.update(ref, {
        ...data,
        shiftId,
        workerId: worker.workerId,
        workerName: worker.name,
        updatedAt: serverTimestamp()
      }))
      await batch.commit()
    }
  }

  const approvalSnapshots = await getDocs(query(
    collection(firestore, 'shift_approvals'),
    where('shiftId', '==', shiftId),
    where('workerId', '==', worker.workerId)
  ))
  if (approvalSnapshots.empty) throw new Error('The saved shift approval could not be found for this worker.')
  const outstandingEntries = reportRows(approval.outstandingEntries).filter((record) =>
    record.shiftId === shiftId && record.workerId === worker.workerId
  )
  const report = createShiftReport({ ...prepared, outstandingEntries })
  const approvalData = {
    pumpReadings: prepared.pumpReadings,
    oilSales: prepared.oilSales,
    dutyOilEntries: prepared.dutyOilEntries,
    waterSales: prepared.waterSales,
    tankerEntries: prepared.tankerEntries,
    expenses: prepared.expenses,
    dutyPayments: prepared.dutyPayments,
    cashEntries: prepared.cashEntries,
    paymentRecords: prepared.paymentRecords,
    outstandingEntries,
    totals: report.totals,
    pumpSalesTotal: report.totals.pumpSales,
    oilSalesTotal: report.totals.oilSales,
    dutyOilSalesTotal: report.totals.dutyOilSales,
    waterSalesTotal: report.totals.waterSales,
    tankerAmountTotal: report.totals.tankerAmount,
    expensesTotal: report.totals.expenses,
    dutyPaymentsTotal: report.totals.dutyPayments,
    outstandingTotal: report.totals.outstanding,
    cashCounted: report.totals.cashCounted,
    totalSales: report.totals.totalSales,
    cashCollection: report.totals.cashCollection,
    paytmCollection: report.totals.paytmCollection,
    totalCollection: report.totals.totalCollection,
    netCollectable: report.totals.netCollectable,
    totalAccounted: report.totals.totalAccounted,
    reconciliationDifference: report.totals.reconciliationDifference,
    expectedCash: report.totals.expectedCash,
    expectedPaytm: report.totals.expectedPaytm,
    finalShiftTotal: report.totals.finalShiftTotal,
    workerId: worker.workerId,
    workerName: worker.name
  }
  for (let offset = 0; offset < approvalSnapshots.docs.length; offset += 450) {
    const batch = writeBatch(firestore)
    if (offset === 0) batch.update(doc(firestore, 'shifts', shiftId), { updatedAt: serverTimestamp() })
    approvalSnapshots.docs.slice(offset, offset + 450).forEach((document) => batch.update(document.ref, {
      ...approvalData,
      updatedAt: serverTimestamp()
    }))
    await batch.commit()
  }
  return approvalData
}

function useBunkName() {
  const [bunkName, setBunkName] = useState('FuelTrack')
  const [bunkError, setBunkError] = useState('')
  useEffect(() => {
    let active = true
    void listRecords('bunk_details').then((records) => {
      const bunk = records[0]
      const name = bunk?.['Bunk Name'] ?? bunk?.bunkName ?? bunk?.name
      if (active && typeof name === 'string' && name.trim()) {
        setBunkName(name.trim())
        setBunkError('')
      }
    }).catch((e: unknown) => {
      if (active) setBunkError(errorMessage(e))
    })
    return () => { active = false }
  }, [])
  return { bunkName, bunkError }
}

function printShiftReport(reportId: string) {
  const reportElement = document.getElementById(reportId)
  if (!reportElement) return
  const targets: HTMLElement[] = []
  let current: HTMLElement | null = reportElement
  while (current && current !== document.body) {
    if (current.classList.contains('printable')) {
      current.classList.add('print-target')
      targets.push(current)
    }
    current = current.parentElement
  }
  document.body.classList.add('printing-report')
  window.print()
  targets.forEach((element) => element.classList.remove('print-target'))
  document.body.classList.remove('printing-report')
}

async function exportShiftPdf(report: ShiftReportSnapshot, details: {
  workerName: string
  workerId: string
  shiftId: string
  shiftDate: string
  bunkName: string
  status: string
}) {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF()
  const margin = 14
  const pageWidth = pdf.internal.pageSize.getWidth()
  let y = 18
  const write = (text: string, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal')
    const lines = pdf.splitTextToSize(text, pageWidth - margin * 2)
    if (y + lines.length * 6 > 282) {
      pdf.addPage()
      y = 18
    }
    pdf.text(lines, margin, y)
    y += lines.length * 6
  }
  const pumpGroups = shiftPumpSummaries(report)
  const accountGroups = groupTankerEntries(report.tankerEntries)
  const settlement = shiftSettlement(report)
  const paytm = paytmSummary(report.paymentRecords)
  const expensesTotal = rupees(report.totals.expenses)
  const dutyTotal = rupees(report.totals.dutyPayments)

  write('FUELTRACK - DAILY SHIFT ACCOUNT', true)
  write(details.bunkName, true)
  write(`Worker: ${details.workerName} (${details.workerId})`)
  write(`Date: ${details.shiftDate} | Shift: ${details.shiftId} | Status: ${details.status}`)
  y += 3

  write('SECTION 1 - INDIVIDUAL PUMP READINGS', true)
  pumpGroups.forEach((group) => {
    write(`${group.fuelType.toUpperCase()} CARD`, true)
    group.pumps.forEach((pump) =>
      write(`${pump.name} · ${formatShiftLitres(pump.litres)} L | INR ${formatShiftAmount(pump.amount)}`)
    )
    write(`${group.fuelType.toUpperCase()} TOTAL | INR ${formatShiftAmount(group.totalAmount)}`, true)
  })

  write('SECTION 2 - ACCOUNT VEHICLES (CREDIT VEHICLES)', true)
  if (accountGroups.length === 0) write('No account vehicle entries')
  accountGroups.forEach((vehicle) =>
    write(`${vehicle.lorryName} · ${formatShiftLitres(vehicle.totalLitres)} L | INR ${formatShiftAmount(vehicle.totalAmount)}`)
  )
  write(`TOTAL ACCOUNT CREDIT | INR ${formatShiftAmount(report.totals.tankerAmount)}`, true)

  write('SECTION 3 - OIL, WATER & OTHER SALES', true)
  write(`Total Oil & Lubricant Sales | INR ${formatShiftAmount(report.totals.oilSales)}`)
  write(`Total Distilled Water Sales | INR ${formatShiftAmount(report.totals.waterSales)}`)

  write('SECTION 4 - EXPENSES & DUTY PAYMENTS', true)
  write('EXPENSES CARD', true)
  report.expenses.forEach((record) =>
    write(`${String(record.Category ?? record.category ?? 'Expense')} | INR ${formatShiftAmount(recordAmount(record))}`)
  )
  if (report.expenses.length === 0) write('No expenses')
  write(`Total Expenses | INR ${formatShiftAmount(expensesTotal)}`, true)
  write('DUTY PAYMENT CARD', true)
  report.dutyPayments.forEach((record) =>
    write(`${String(record['Person Name'] ?? record.personName ?? 'Duty')} | INR ${formatShiftAmount(recordAmount(record))}`)
  )
  if (report.dutyPayments.length === 0) write('No duty payments')
  write(`Total Duty Payment | INR ${formatShiftAmount(dutyTotal)}`, true)
  write('PAYTM SUMMARY CARD', true)
  write(`Night Paytm | INR ${formatShiftAmount(paytm.nightPaytm)}`)
  write(`Yesterday Paytm | INR ${formatShiftAmount(paytm.yesterdayPaytm)}`)
  write(`Normal Paytm | INR ${formatShiftAmount(paytm.normalPaytm)}`)
  write(`Today's Paytm | INR ${formatShiftAmount(paytm.todayPaytm)}`)
  write(`Total Paytm | INR ${formatShiftAmount(paytm.totalPaytm)}`, true)

  write('SECTION 5 - FINAL FUEL SALES SUMMARY & TOTAL SALES', true)
  pumpGroups.forEach((group) =>
    write(`Total ${group.fuelType} Sales | INR ${formatShiftAmount(group.totalAmount)}`)
  )
  write(`TOTAL FUEL SALES | INR ${formatShiftAmount(report.totals.pumpSales)}`, true)
  write(`Fuel Sales | INR ${formatShiftAmount(report.totals.pumpSales)}`)
  write(`Account Credit (already inside fuel sales) | INR ${formatShiftAmount(report.totals.tankerAmount)}`)
  write(`Oil & Lubricant Sales | INR ${formatShiftAmount(report.totals.oilSales)}`)
  write(`Duty Oil Sales | INR ${formatShiftAmount(report.totals.dutyOilSales)}`)
  write(`Distilled Water Sales | INR ${formatShiftAmount(report.totals.waterSales)}`)
  write(`TOTAL SALES | INR ${formatShiftAmount(report.totals.totalSales)}`, true)
  write(`Expenses | INR ${formatShiftAmount(expensesTotal)}`)
  write(`Duty Payment | INR ${formatShiftAmount(dutyTotal)}`)
  write(`Total Outgoing | INR ${formatShiftAmount(rupees(expensesTotal + dutyTotal))}`, true)

  write('SECTION 6 - SETTLEMENT DIFFERENCE & FINAL NET SALES', true)
  write(`SETTLEMENT: ${settlement.status}`, true)
  write(`Expected Collection | INR ${formatShiftAmount(settlement.finalNetSales)}`)
  write(`Total Collected (Cash + Paytm) | INR ${formatShiftAmount(settlement.collected)}`)
  write(`Difference | INR ${formatShiftAmount(Math.abs(settlement.difference))} ${settlement.difference < 0 ? 'SHORTAGE' : settlement.difference > 0 ? 'EXCESS' : 'SETTLED'}`)
  write(`Total Fuel Sales | INR ${formatShiftAmount(report.totals.pumpSales)}`)
  write(`Total Oil & Lubricant Sales | INR ${formatShiftAmount(report.totals.oilSales)}`)
  write(`Total Duty Oil Sales | INR ${formatShiftAmount(report.totals.dutyOilSales)}`)
  write(`Total Distilled Water Sales | INR ${formatShiftAmount(report.totals.waterSales)}`)
  write(`TOTAL SALES | INR ${formatShiftAmount(settlement.totalSales)}`, true)
  write(`Less: Account Credit | - INR ${formatShiftAmount(settlement.totalAccountCredit)}`)
  write(`Less: Total Paytm | - INR ${formatShiftAmount(settlement.totalPaytm)}`)
  write(`Less: Expenses | - INR ${formatShiftAmount(settlement.totalExpenses)}`)
  write(`Less: Duty Payment | - INR ${formatShiftAmount(settlement.totalDutyPayment)}`)
  write('OUTSTANDING', true)
  if (report.outstandingEntries.length === 0) write('No outstanding entries')
  report.outstandingEntries.forEach((record) =>
    write(`Outstanding Amount | INR ${formatShiftAmount(outstandingEntryAmount(record))}`)
  )
  write(`Total Outstanding | INR ${formatShiftAmount(settlement.totalOutstanding)}`, true)
  write(`NET SALES | INR ${formatShiftAmount(settlement.netSales)}`)
  write(`Less: Outstanding: | - INR ${formatShiftAmount(settlement.totalOutstanding)}`)
  write(`FINAL NET SALES | INR ${formatShiftAmount(settlement.finalNetSales)}`, true)
  pdf.save(`FuelTrack-shift-${details.shiftId}.pdf`)
}

function ShiftReportReceipt({ report, workerName, workerId, shiftId, shiftDate, bunkName, reportId, status }: {
  report: ShiftReportSnapshot
  workerName: string
  workerId: string
  shiftId: string
  shiftDate: string
  bunkName: string
  reportId: string
  status: string
}) {
  const pumpGroups = shiftPumpSummaries(report)
  const accountGroups = groupTankerEntries(report.tankerEntries)
  const settlement = shiftSettlement(report)
  const paytm = paytmSummary(report.paymentRecords)
  const displayedPaytmTotal = report.paymentRecords.length ? paytm.totalPaytm : report.totals.paytmCollection
  const totalOutgoing = rupees(report.totals.expenses + report.totals.dutyPayments)
  const latestCash = report.cashEntries[0]
  const denominations = typeof latestCash?.denominations === 'object' && latestCash.denominations !== null
    ? Object.entries(latestCash.denominations as Record<string, unknown>)
    : []
  const moneyRow = (label: string, amount: number, strong = false) => (
    <li className={strong ? 'receipt-total-row' : undefined} key={label}>
      <span>{label}</span><strong>₹{formatShiftAmount(amount)}</strong>
    </li>
  )

  return (
    <section className="receipt-content">
      <div className="receipt-header">
        <div><p className="eyebrow">FUELTRACK SHIFT REPORT</p><h2>{bunkName}</h2></div>
        <button type="button" className="secondary compact no-print" onClick={() => printShiftReport(reportId)}><Printer size={16} /> Print Shift Report</button>
      </div>
      <div className="receipt-meta">
        <span><b>Worker</b> {workerName} · {workerId}</span><span><b>Date</b> {shiftDate}</span><span><b>Shift ID / Status</b> {shiftId} · {status}</span>
      </div>
      <div className="receipt-sections">
        <h3 className="receipt-group-heading">SECTION 1 · INDIVIDUAL PUMP READINGS</h3>
        {pumpGroups.map((group) => <section className="receipt-section" key={group.fuelType}>
          <h3>{group.fuelType.toUpperCase()} CARD</h3>
          <ul className="receipt-item-list">
            {group.pumps.map((pump) =>
              <li key={pump.name}><span>{pump.name} · {formatShiftLitres(pump.litres)} L</span><strong>₹{formatShiftAmount(pump.amount)}</strong></li>
            )}
            {moneyRow(`${group.fuelType.toUpperCase()} TOTAL`, group.totalAmount, true)}
          </ul>
        </section>)}

        <h3 className="receipt-group-heading">SECTION 2 · ACCOUNT VEHICLES (CREDIT VEHICLES)</h3>
        <section className="receipt-section">
          <h3>ACCOUNT VEHICLES CARD</h3>
          {accountGroups.length === 0 ? <p className="receipt-empty">No account vehicle entries</p> :
            <ul className="receipt-item-list">{accountGroups.map((vehicle) =>
              <li key={vehicle.key}>
                <span>{vehicle.lorryName} · {formatShiftLitres(vehicle.totalLitres)} L</span>
                <strong>₹{formatShiftAmount(vehicle.totalAmount)}</strong>
              </li>
            )}</ul>}
          <div className="receipt-subtotal"><span>TOTAL ACCOUNT CREDIT</span><strong>₹{formatShiftAmount(report.totals.tankerAmount)}</strong></div>
        </section>

        <h3 className="receipt-group-heading">SECTION 3 · OIL, WATER &amp; OTHER SALES</h3>
        <section className="receipt-section">
          <h3>OIL, WATER &amp; OTHER SALES CARD</h3>
          <ul className="receipt-item-list">
            {moneyRow('Total Oil & Lubricant Sales', report.totals.oilSales)}
            {moneyRow('Total Duty Oil Sales', report.totals.dutyOilSales)}
            {moneyRow('Total Distilled Water Sales', report.totals.waterSales)}
          </ul>
        </section>
        <section className="receipt-section">
          <h3>DUTY OIL OPENING / CLOSING</h3>
          {report.dutyOilEntries.length === 0 ? <p className="receipt-empty">No Duty Oil counts saved</p> :
            <ul className="receipt-item-list">{report.dutyOilEntries.map((record, index) =>
              <li key={record.id || `duty-oil-${index}`}>
                <span>{String(record.oilName ?? record['Oil Name'] ?? 'Oil')} · Opening {formatShiftAmount(recordNumber(record, 'opening', 'Opening'))} · Closing {formatShiftAmount(recordNumber(record, 'closing', 'Closing'))} · Used / Sold {formatShiftAmount(recordNumber(record, 'used', 'sold'))}</span>
                <strong>₹{formatShiftAmount(dutyOilEntryAmount(record))}</strong>
              </li>
            )}</ul>}
        </section>

        <h3 className="receipt-group-heading">SECTION 4 · EXPENSES &amp; DUTY PAYMENTS</h3>
        <section className="receipt-section">
          <h3>EXPENSES CARD</h3>
          {report.expenses.length === 0 ? <p className="receipt-empty">No expenses</p> :
            <ul className="receipt-item-list">{report.expenses.map((record, index) =>
              <li key={record.id || `expense-${index}`}>
                <span>{String(record.Category ?? record.category ?? 'Expense')}</span><strong>₹{formatShiftAmount(recordAmount(record))}</strong>
              </li>
            )}</ul>}
          <div className="receipt-subtotal"><span>Total Expenses</span><strong>₹{formatShiftAmount(report.totals.expenses)}</strong></div>
        </section>
        <section className="receipt-section">
          <h3>DUTY PAYMENT CARD</h3>
          {report.dutyPayments.length === 0 ? <p className="receipt-empty">No duty payments</p> :
            <ul className="receipt-item-list">{report.dutyPayments.map((record, index) =>
              <li key={record.id || `duty-${index}`}>
                <span>{String(record['Person Name'] ?? record.personName ?? 'Duty')}</span><strong>₹{formatShiftAmount(recordAmount(record))}</strong>
              </li>
            )}</ul>}
          <div className="receipt-subtotal"><span>Total Duty Payment</span><strong>₹{formatShiftAmount(report.totals.dutyPayments)}</strong></div>
        </section>
        <section className="receipt-section">
          <h3>PAYTM SUMMARY CARD</h3>
          <ul className="receipt-item-list">
            {moneyRow('Night Paytm', paytm.nightPaytm)}
            {moneyRow('Yesterday Paytm', paytm.yesterdayPaytm)}
            {moneyRow('Normal Paytm', paytm.normalPaytm)}
            {moneyRow("Today's Paytm", paytm.todayPaytm)}
            {moneyRow('Total Paytm', displayedPaytmTotal, true)}
          </ul>
        </section>

        <h3 className="receipt-group-heading">OUTSTANDING</h3>
        <section className="receipt-section">
          <h3>OUTSTANDING CARD</h3>
          {report.outstandingEntries.length === 0 ? <p className="receipt-empty">No outstanding entries</p> :
            <ul className="receipt-item-list">{report.outstandingEntries.map((record, index) =>
              <li key={record.id || `outstanding-${index}`}>
              <span>Outstanding Amount</span><strong>₹{formatShiftAmount(outstandingEntryAmount(record))}</strong>
              </li>
            )}</ul>}
          <div className="receipt-subtotal"><span>Total Outstanding</span><strong>₹{formatShiftAmount(settlement.totalOutstanding)}</strong></div>
        </section>

        <h3 className="receipt-group-heading">SECTION 5 · FINAL FUEL SALES SUMMARY &amp; TOTAL SALES</h3>
        <section className="receipt-section">
          <h3>FINAL FUEL SALES SUMMARY CARD</h3>
          <ul className="receipt-item-list">
            {pumpGroups.map((group) => moneyRow(`Total ${group.fuelType} Sales`, group.totalAmount))}
            {moneyRow('TOTAL FUEL SALES', report.totals.pumpSales, true)}
          </ul>
        </section>
        <section className="receipt-section">
          <h3>TOTAL SALES CARD</h3>
          <ul className="receipt-item-list">
            {moneyRow('Fuel Sales', report.totals.pumpSales)}
            {moneyRow('Account Credit (already inside fuel sales)', report.totals.tankerAmount)}
            {moneyRow('Oil & Lubricant Sales', report.totals.oilSales)}
            {moneyRow('Duty Oil Sales', report.totals.dutyOilSales)}
            {moneyRow('Distilled Water Sales', report.totals.waterSales)}
            {moneyRow('TOTAL SALES', report.totals.totalSales, true)}
          </ul>
        </section>
        <section className="receipt-section">
          <h3>OUTGOING CARD</h3>
          <ul className="receipt-item-list">
            {moneyRow('Expenses', report.totals.expenses)}
            {moneyRow('Duty Payment', report.totals.dutyPayments)}
            {moneyRow('Total Outgoing', totalOutgoing, true)}
          </ul>
        </section>

        <h3 className="receipt-group-heading">SECTION 6 · SETTLEMENT DIFFERENCE &amp; FINAL NET SALES</h3>
        <section className="receipt-section settlement-section">
          <h3>SETTLEMENT DIFFERENCE CARD</h3>
          <span className={`settlement-badge ${settlement.status.toLowerCase()}`}>{settlement.status}</span>
          <ul className="receipt-item-list">
            {moneyRow('Expected Collection', settlement.finalNetSales)}
            {moneyRow('Cash Collected', report.totals.cashCollection)}
            {moneyRow('Paytm Collected', settlement.paytmCollected)}
            {moneyRow('Total Collected (Cash + Paytm)', settlement.collected, true)}
            {moneyRow('Difference', Math.abs(settlement.difference))}
          </ul>
          {denominations.length > 0 && <div className="receipt-cash-details">
            <h4>Cash denomination details</h4>
            <ul className="receipt-item-list">{denominations.map(([denomination, count]) =>
              <li key={denomination}>
                <span>₹{denomination} × {String(count)}</span>
                <strong>₹{formatShiftAmount(Number(denomination) * Number(count))}</strong>
              </li>
            )}</ul>
          </div>}
        </section>
        <section className="final-summary receipt-calculation">
          <h3>SALES CALCULATION &amp; DAILY CALCULATION SUMMARY</h3>
          <div><span>Total Fuel Sales</span><strong>₹{formatShiftAmount(report.totals.pumpSales)}</strong></div>
          <div><span>Total Oil &amp; Lubricant Sales</span><strong>₹{formatShiftAmount(report.totals.oilSales)}</strong></div>
          <div><span>Total Duty Oil Sales</span><strong>₹{formatShiftAmount(report.totals.dutyOilSales)}</strong></div>
          <div><span>Total Distilled Water Sales</span><strong>₹{formatShiftAmount(report.totals.waterSales)}</strong></div>
          <div className="receipt-calc-total"><span>TOTAL SALES</span><strong>₹{formatShiftAmount(settlement.totalSales)}</strong></div>
          <div><span>Less: Account Credit</span><strong>- ₹{formatShiftAmount(settlement.totalAccountCredit)}</strong></div>
          <div><span>Less: Total Paytm</span><strong>- ₹{formatShiftAmount(settlement.totalPaytm)}</strong></div>
          <div><span>Less: Expenses</span><strong>- ₹{formatShiftAmount(settlement.totalExpenses)}</strong></div>
          <div><span>Less: Duty Payment</span><strong>- ₹{formatShiftAmount(settlement.totalDutyPayment)}</strong></div>
          <div><span>NET SALES</span><strong>₹{formatShiftAmount(settlement.netSales)}</strong></div>
          <div><span>Less: Outstanding:</span><strong>- ₹{formatShiftAmount(settlement.totalOutstanding)}</strong></div>
          <div className="receipt-final-net"><span>FINAL NET SALES</span><strong>₹{formatShiftAmount(settlement.finalNetSales)}</strong></div>
        </section>
      </div>
    </section>
  )
}

async function deleteShiftHistoryRecord(shiftId: string, workerId?: string) {
  const firestore = db
  if (!firestore) throw new Error('Firebase is not configured')
  if (!shiftId) throw new Error('This history record has no linked shift ID and cannot be safely deleted.')
  const shiftEntries = [
    'pump_readings', 'tanker_entries', 'expenses', 'duty_payments',
    'oil_sales', 'duty_oil_entries', 'distilled_water_sales', 'cash_entries', 'worker_payments',
    'outstanding_entries', 'shift_approvals'
  ]
  const snapshots = await Promise.all(shiftEntries.map((name) =>
    getDocs(query(
      collection(firestore, name),
      where('shiftId', '==', shiftId),
      ...(workerId ? [where('workerId', '==', workerId)] : [])
    ))
  ))
  const entryRefs = snapshots.flatMap((snapshot) => snapshot.docs.map((entry) => entry.ref))
  for (let offset = 0; offset < entryRefs.length; offset += 500) {
    const batch = writeBatch(firestore)
    entryRefs.slice(offset, offset + 500).forEach((entryRef) => batch.delete(entryRef))
    await batch.commit()
  }
  await deleteDoc(doc(firestore, 'shifts', shiftId))
}

function ShiftSummary({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [activeShift, setActiveShift] = useState<FirestoreRecord | null>(null)
  const [report, setReport] = useState<ShiftReportSnapshot | null>(null)
  const [history, setHistory] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [expandedHistoryId, setExpandedHistoryId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<FirestoreRecord | null>(null)
  const [deletingId, setDeletingId] = useState('')
  const [editingHistoryId, setEditingHistoryId] = useState('')
  const [editDraft, setEditDraft] = useState<ShiftEditDraft | null>(null)
  const [savingEditId, setSavingEditId] = useState('')
  const { bunkName, bunkError } = useBunkName()

  const loadShiftData = useCallback(async () => {
    if (role === 'WORKER' && !activeWorker) throw new Error('The approved worker profile is not available')
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    const [shifts, approvals] = await Promise.all([
      role === 'WORKER' ? listRecords('shifts', workerFilter) : Promise.resolve([]),
      listRecords('shift_approvals', workerFilter)
    ])
    const currentShift = role === 'WORKER'
      ? shifts
        .filter((shift) => shift.status === 'In Progress')
        .sort((a, b) => timestampValue(b.startTime ?? b.createdAt) - timestampValue(a.startTime ?? a.createdAt))[0] ?? null
      : null
    const orderedHistory = approvals.sort((a, b) =>
      timestampValue(b.submittedAt ?? b.createdAt) - timestampValue(a.submittedAt ?? a.createdAt)
    )
    if (!currentShift) return { currentShift, report: null, history: orderedHistory }

    const shiftStart = timestampValue(currentShift.startTime ?? currentShift.createdAt)
    if (!shiftStart) throw new Error('The active shift has no valid start time')
    const collections = [
      ['pumpReadings', 'pump_readings'],
      ['oilSales', 'oil_sales'],
      ['dutyOilEntries', 'duty_oil_entries'],
      ['waterSales', 'distilled_water_sales'],
      ['tankerEntries', 'tanker_entries'],
      ['expenses', 'expenses'],
      ['dutyPayments', 'duty_payments'],
      ['cashEntries', 'cash_entries'],
      ['paymentRecords', 'worker_payments'],
      ['outstandingEntries', 'outstanding_entries']
    ] as const
    const entries = await Promise.all(collections.map(async ([key, collectionName]) => {
      const rows = await listRecords(
        collectionName,
        workerFilter,
        key === 'tankerEntries' || key === 'dutyOilEntries' || key === 'outstandingEntries'
          ? currentShift.id
          : undefined
      )
      return [key, rows.filter((record) => {
        if (key === 'tankerEntries' || key === 'dutyOilEntries' || key === 'outstandingEntries') {
          return record.shiftId === currentShift.id && record.workerId === activeWorker?.workerId
        }
        const recordedAt = timestampValue(record.createdAt ?? record.timestamp)
        if (record.shiftId) return record.shiftId === currentShift.id
        return recordedAt >= shiftStart && recordedAt <= Date.now()
      })] as const
    }))
    const shiftRecords = Object.fromEntries(entries) as unknown as Parameters<typeof createShiftReport>[0]
    return { currentShift, report: createShiftReport(shiftRecords), history: orderedHistory }
  }, [activeWorker, role])

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await loadShiftData()
      setActiveShift(data.currentShift)
      setReport(data.report)
      setHistory(data.history)
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [loadShiftData])

  useEffect(() => {
    setActiveShift(null)
    setReport(null)
    setHistory([])
    setEditingHistoryId('')
    setEditDraft(null)
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (role === 'WORKER' && !activeWorker) return
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    let active = true
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const collections = role === 'WORKER'
      ? ['shifts', 'shift_approvals', 'pump_readings', 'oil_sales', 'distilled_water_sales',
        'duty_oil_entries', 'tanker_entries', 'expenses', 'duty_payments', 'cash_entries', 'worker_payments',
        'outstanding_entries'] as const
      : ['shift_approvals'] as const
    const unsubscribe = collections.map((collectionName) =>
      subscribeRecords(collectionName, () => {
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => {
          if (active) void refresh()
        }, 150)
      }, (e) => {
        if (active) setError(errorMessage(e))
      }, workerFilter)
    )
    return () => {
      active = false
      if (refreshTimer) clearTimeout(refreshTimer)
      unsubscribe.forEach((stop) => stop())
    }
  }, [activeWorker, role, refresh])

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeletingId(deleteTarget.id)
    setError('')
    setSuccess('')
    try {
      const shiftId = typeof deleteTarget.shiftId === 'string'
        ? deleteTarget.shiftId
        : deleteTarget.status === 'In Progress' ? deleteTarget.id : ''
      if (!shiftId) throw new Error('This history record has no linked shift ID and cannot be safely deleted.')
      const workerId = role === 'WORKER' ? activeWorker?.workerId : undefined
      if (role === 'WORKER' && !workerId) throw new Error('The selected worker profile is unavailable.')
      await deleteShiftHistoryRecord(shiftId, workerId)
      const draftCleanupError = workerId ? removePumpDraft(workerId, shiftId) : ''
      setHistory((previous) => previous.filter((shift) => shift.id !== deleteTarget.id && shift.shiftId !== shiftId))
      if (activeShift?.id === shiftId) {
        setActiveShift(null)
        setReport(null)
      }
      setSuccess(draftCleanupError
        ? `Shift record deleted successfully. Local pump draft cleanup failed: ${draftCleanupError}`
        : 'Shift record deleted successfully')
      setDeleteTarget(null)
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setDeletingId('')
    }
  }

  const saveHistoryChanges = async (approval: FirestoreRecord) => {
    if (!activeWorker || !editDraft) return
    const shiftId = typeof approval.shiftId === 'string' ? approval.shiftId : ''
    setSavingEditId(approval.id)
    setError('')
    setSuccess('')
    try {
      if (!shiftId) throw new Error('This history record has no linked shift ID and cannot be safely edited.')
      const updatedFields = await saveShiftHistoryEdit(approval, editDraft, activeWorker)
      setHistory((previous) => previous.map((record) =>
        record.shiftId === shiftId ? { ...record, ...updatedFields } : record
      ))
      setEditingHistoryId('')
      setEditDraft(null)
      setSuccess('Shift history updated successfully.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSavingEditId('')
    }
  }

  const submitForApproval = async () => {
    if (!activeShift || !report || !activeWorker) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      await flushPumpDraftToFirestore(activeWorker, activeShift)
      await flushPaytmDraftToFirestore(activeWorker, activeShift)
      const dutyOilEntries = await flushDutyOilDraftToFirestore(activeWorker, activeShift)
      const refreshedData = await loadShiftData()
      const finalReport = refreshedData.report
      if (!finalReport) throw new Error('The active shift report could not be refreshed before submission.')
      setReport(finalReport)
      const approvalRef = doc(collection(db, 'shift_approvals'))
      const workerFilter = workerRecordFilter(activeWorker)
      const paymentRecords = workerFilter
        ? (await listRecords('worker_payments', workerFilter)).filter((record) => record.shiftId === activeShift.id)
        : []
      const batch = writeBatch(db)
      const submittedAt = serverTimestamp()
      batch.set(approvalRef, {
        shiftId: activeShift.id,
        status: 'Pending',
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        ...activeWorkerIdentity('WORKER', activeWorker),
        submittedAt,
        shiftStartTime: activeShift.startTime ?? activeShift.createdAt,
        pumpReadings: finalReport.pumpReadings,
        oilSales: finalReport.oilSales,
        dutyOilEntries,
        waterSales: finalReport.waterSales,
        tankerEntries: finalReport.tankerEntries,
        expenses: finalReport.expenses,
        dutyPayments: finalReport.dutyPayments,
        cashEntries: finalReport.cashEntries,
        paymentRecords,
        outstandingEntries: finalReport.outstandingEntries,
        shiftStatus: 'Pending',
        totals: finalReport.totals,
        pumpSalesTotal: finalReport.totals.pumpSales,
        oilSalesTotal: finalReport.totals.oilSales,
        dutyOilSalesTotal: finalReport.totals.dutyOilSales,
        waterSalesTotal: finalReport.totals.waterSales,
        tankerAmountTotal: finalReport.totals.tankerAmount,
        expensesTotal: finalReport.totals.expenses,
        dutyPaymentsTotal: finalReport.totals.dutyPayments,
        outstandingTotal: finalReport.totals.outstanding,
        cashCounted: finalReport.totals.cashCounted,
        totalSales: finalReport.totals.totalSales,
        cashCollection: finalReport.totals.cashCollection,
        paytmCollection: finalReport.totals.paytmCollection,
        totalCollection: finalReport.totals.totalCollection,
        netCollectable: finalReport.totals.netCollectable,
        totalAccounted: finalReport.totals.totalAccounted,
        reconciliationDifference: finalReport.totals.reconciliationDifference,
        expectedCash: finalReport.totals.expectedCash,
        expectedPaytm: finalReport.totals.expectedPaytm,
        finalShiftTotal: finalReport.totals.finalShiftTotal,
        createdAt: submittedAt,
        updatedAt: submittedAt
      })
      batch.update(doc(db, 'shifts', activeShift.id), {
        status: 'Submitted',
        endTime: submittedAt,
        approvalId: approvalRef.id,
        updatedAt: submittedAt
      })
      await batch.commit()
      let ownerPushError = ''
      try {
        const currentUser = auth?.currentUser
        if (!currentUser) throw new Error('The signed-in worker session is unavailable')
        const idToken = await currentUser.getIdToken()
        const response = await fetch('/api/notify-owner', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({
            shiftId: activeShift.id,
            workerName: activeWorker.name,
            netSales: shiftSettlement(finalReport).finalNetSales,
            shiftDate: recordDateLabel(activeShift, 'startTime', 'createdAt')
          })
        })
        if (!response.ok) throw new Error(`Owner notification request failed (HTTP ${response.status})`)
      } catch (notificationError: unknown) {
        ownerPushError = `Shift submitted successfully, but the owner notification could not be sent: ${errorMessage(notificationError)}`
      }
      const draftCleanupError = removePumpDraft(activeWorker.workerId, activeShift.id)
      const paytmDraftCleanupError = removePaytmDraft(activeWorker.workerId)
      let dutyOilDraftCleanupError = ''
      try {
        localStorage.removeItem(dutyOilDraftStorageKey(activeWorker.workerId))
      } catch (cleanupError: unknown) {
        dutyOilDraftCleanupError = errorMessage(cleanupError)
      }
      const postSubmitWarnings = [
        draftCleanupError && `Shift submitted successfully, but the local pump draft could not be cleared: ${draftCleanupError}`,
        paytmDraftCleanupError && `Shift submitted successfully, but the local Paytm draft could not be cleared: ${paytmDraftCleanupError}`,
        dutyOilDraftCleanupError && `Shift submitted successfully, but the local Duty Oil draft could not be cleared: ${dutyOilDraftCleanupError}`,
        ownerPushError
      ].filter(Boolean)
      if (postSubmitWarnings.length > 0) setError(postSubmitWarnings.join(' '))
      setActiveShift(null)
      setReport(null)
      setHistory((previous) => [{
        id: approvalRef.id,
        shiftId: activeShift.id,
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        status: 'Pending',
        shiftStatus: 'Pending',
        shiftStartTime: activeShift.startTime ?? activeShift.createdAt,
        pumpReadings: finalReport.pumpReadings,
        oilSales: finalReport.oilSales,
        dutyOilEntries,
        waterSales: finalReport.waterSales,
        tankerEntries: finalReport.tankerEntries,
        expenses: finalReport.expenses,
        dutyPayments: finalReport.dutyPayments,
        cashEntries: finalReport.cashEntries,
        paymentRecords: finalReport.paymentRecords,
        outstandingEntries: finalReport.outstandingEntries,
        submittedAt: new Date(),
        totals: finalReport.totals
      }, ...previous])
      setExpandedHistoryId(approvalRef.id)
      setSuccess('Shift submitted to the owner for approval.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">{role === 'ADMIN' ? 'OWNER SHIFT' : 'WORKER SHIFT'}</p><h1>Shift History</h1>
        {activeWorker && <p className="muted">{activeWorker.name} · Worker ID: {activeWorker.workerId}</p>}
      </div><button className="secondary compact" onClick={() => { void refresh() }} disabled={loading}>Refresh</button></div>
      {error && <div className="error">{error}</div>}
      {bunkError && <div className="error">Bunk details could not be loaded: {bunkError}</div>}
      {success && <div className="success">{success}</div>}
      {loading ? <div className="empty compact-empty"><div className="spinner" />Loading shift report…</div> :
        role === 'WORKER' && (!activeShift || !report) ? <div className="panel"><h2>No active shift</h2><p className="muted">Start a shift from Home to create a live closing report.</p></div> :
        role === 'WORKER' && activeShift && report ? <>
          <div className="printable panel" id={`shift-report-${activeShift.id}`}>
            <p className="muted">Started {recordDateLabel(activeShift, 'startTime', 'createdAt')}</p>
            <ShiftReportReceipt
              report={report}
              workerName={activeWorker?.name ?? ''}
              workerId={activeWorker?.workerId ?? ''}
              shiftId={activeShift.id}
              shiftDate={recordDateLabel(activeShift, 'startTime', 'createdAt')}
              bunkName={bunkName}
              reportId={`shift-report-${activeShift.id}`}
              status={String(activeShift.status ?? 'In Progress')}
            />
          </div>
          <button className="primary save-cash no-print" disabled={saving} onClick={() => { void submitForApproval() }}>
            {saving ? 'Submitting…' : 'Submit Shift for Owner Approval'}
          </button>
          <button className="secondary compact danger-action no-print" onClick={() => { setError(''); setDeleteTarget(activeShift) }}>
            <Trash2 size={16} /> Delete Shift
          </button>
        </> : null}
      <section className="panel printable history-print-container">
        <h2>Completed Shift History</h2>
        {loading ? <div className="empty compact-empty"><div className="spinner" />Loading history…</div> :
          history.length === 0 ? <div className="empty compact-empty">No past shifts submitted.</div> :
          <div className="approval-list">{history.map((shift) => {
            const isEditing = role === 'WORKER' && editingHistoryId === shift.id && editDraft !== null
            const savedReport = shiftReportFromApproval(shift, role === 'WORKER' ? activeWorker?.workerId : undefined)
            const report = isEditing && editDraft
              ? createShiftReport({
                ...prepareShiftEditDraft(editDraft),
                outstandingEntries: savedReport.outstandingEntries
              })
              : savedReport
            const settlement = shiftSettlement(report)
            const updateDraftRecord = (
              collectionName: keyof ShiftEditDraft,
              index: number,
              changes: Record<string, unknown>
            ) => setEditDraft((previous) => previous
              ? updateShiftEditRecord(previous, collectionName, index, changes)
              : previous)
            const reportId = `shift-history-${shift.id}`
            const shiftStatus = String(shift.status ?? 'Pending')
            const shiftDate = recordDateLabel(shift, 'shiftStartTime', 'submittedAt', 'createdAt')
            const opened = expandedHistoryId === shift.id
            return <article className="panel printable" id={reportId} key={shift.id}>
              <div className="history-status"><strong>{String(shift.status ?? 'Pending')}</strong>
                <span>{shiftDate} · Submitted {recordDateLabel(shift, 'submittedAt', 'createdAt')}</span>
                {Boolean(shift.correctionNote) && <span className="no-print">Correction requested: {String(shift.correctionNote)}</span>}
              </div>
              <div className="history-summary-grid">
                <div><span>Gross Sales</span><strong>₹{formatShiftAmount(report.totals.totalSales)}</strong></div>
                <div><span>Net Sales</span><strong>₹{formatShiftAmount(settlement.netSales)}</strong></div>
                <div><span>Total Outstanding</span><strong>₹{formatShiftAmount(settlement.totalOutstanding)}</strong></div>
                <div><span>Final Net Sales</span><strong>₹{formatShiftAmount(settlement.finalNetSales)}</strong></div>
                <div><span>Cash Collection</span><strong>₹{formatShiftAmount(report.totals.cashCollection)}</strong></div>
                <div><span>Paytm Collection</span><strong>₹{formatShiftAmount(settlement.paytmCollected)}</strong></div>
                <div><span>Total Accounted</span><strong>₹{formatShiftAmount(settlement.collected)}</strong></div>
                <div><span>Settlement</span><strong>{settlement.status} · ₹{formatShiftAmount(Math.abs(settlement.difference))}</strong></div>
              </div>
              {isEditing && editDraft && <form className="form-card shift-edit-form no-print" onSubmit={(event) => {
                event.preventDefault()
                void saveHistoryChanges(shift)
              }}>
                <h3>Edit shift account · {shiftDate}</h3>
                <section className="receipt-section">
                  <h4>Pump Readings</h4>
                  {editDraft.pumpReadings.length === 0 ? <p className="muted">No pump readings saved for this shift.</p> :
                    editDraft.pumpReadings.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>{String(record.pumpName ?? record.pump ?? 'Pump')}</legend>
                      <div className="field-grid">
                        <label>Opening Reading<input type="number" min="0" step="0.001" value={recordNumber(record, 'openingReading', 'opening')}
                          onChange={(event) => updateDraftRecord('pumpReadings', index, { openingReading: Number(event.target.value) })} /></label>
                        <label>Closing Reading<input type="number" min="0" step="0.001" value={recordNumber(record, 'closingReading', 'closing')}
                          onChange={(event) => updateDraftRecord('pumpReadings', index, { closingReading: Number(event.target.value) })} /></label>
                      </div>
                      <label className="check"><input type="checkbox" checked={Boolean(record.deductionApplied ?? record.deductionLitres)}
                        onChange={(event) => updateDraftRecord('pumpReadings', index, { deductionApplied: event.target.checked })} /> Apply 5 litre deduction</label>
                    </fieldset>)}
                </section>
                <section className="receipt-section">
                  <h4>Expenses</h4>
                  {editDraft.expenses.length === 0 ? <p className="muted">No expenses saved for this shift.</p> :
                    editDraft.expenses.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>{String(record.Category ?? record.category ?? 'Expense')}</legend>
                      <div className="field-grid">
                        <label>Category<input value={String(record.Category ?? record.category ?? '')}
                          onChange={(event) => updateDraftRecord('expenses', index, { Category: event.target.value })} /></label>
                        <label>Amount<input type="number" min="0" step="0.01" value={recordNumber(record, 'Amount', 'amount', 'totalAmount', 'Total Amount')}
                          onChange={(event) => updateDraftRecord('expenses', index, { Amount: Math.max(0, Number(event.target.value)) })} /></label>
                      </div>
                    </fieldset>)}
                </section>
                <section className="receipt-section">
                  <h4>Duty Payments</h4>
                  {editDraft.dutyPayments.length === 0 ? <p className="muted">No duty payments saved for this shift.</p> :
                    editDraft.dutyPayments.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>{String(record['Person Name'] ?? record.personName ?? 'Duty')}</legend>
                      <div className="field-grid">
                        <label>Person Name<input value={String(record['Person Name'] ?? record.personName ?? '')}
                          onChange={(event) => updateDraftRecord('dutyPayments', index, { 'Person Name': event.target.value })} /></label>
                        <label>Amount<input type="number" min="0" step="0.01" value={recordNumber(record, 'Amount', 'amount', 'totalAmount', 'Total Amount')}
                          onChange={(event) => updateDraftRecord('dutyPayments', index, { Amount: Math.max(0, Number(event.target.value)) })} /></label>
                      </div>
                    </fieldset>)}
                </section>
                <section className="receipt-section">
                  <h4>Oil Sales</h4>
                  {editDraft.oilSales.length === 0 ? <p className="muted">No oil sales saved for this shift.</p> :
                    editDraft.oilSales.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>{String(record['Oil Name'] ?? record.itemName ?? 'Oil item')}</legend>
                      <div className="field-grid">
                        <label>Oil Name<input value={String(record['Oil Name'] ?? record.itemName ?? '')}
                          onChange={(event) => updateDraftRecord('oilSales', index, { 'Oil Name': event.target.value })} /></label>
                        <label>Quantity<input type="number" min="0" step="1" value={recordNumber(record, 'Number of Bottles Sold', 'Quantity Sold')}
                          onChange={(event) => updateDraftRecord('oilSales', index, { 'Number of Bottles Sold': Math.max(0, Number(event.target.value)) })} /></label>
                        <label>Price per Bottle<input type="number" min="0" step="0.01" value={recordNumber(record, 'Price per Bottle', 'Price Per Litre', 'price')}
                          onChange={(event) => updateDraftRecord('oilSales', index, { 'Price per Bottle': Math.max(0, Number(event.target.value)) })} /></label>
                      </div>
                    </fieldset>)}
                </section>
                <section className="receipt-section">
                  <h4>Distilled Water Sales</h4>
                  {editDraft.waterSales.length === 0 ? <p className="muted">No distilled water sales saved for this shift.</p> :
                    editDraft.waterSales.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>{String(record['Product Name'] ?? record.itemName ?? 'Water item')}</legend>
                      <div className="field-grid">
                        <label>Product Name<input value={String(record['Product Name'] ?? record.itemName ?? '')}
                          onChange={(event) => updateDraftRecord('waterSales', index, { 'Product Name': event.target.value })} /></label>
                        <label>Quantity<input type="number" min="0" step="1" value={recordNumber(record, 'Number of Bottles Sold', 'Number of Bottles')}
                          onChange={(event) => updateDraftRecord('waterSales', index, { 'Number of Bottles Sold': Math.max(0, Number(event.target.value)) })} /></label>
                        <label>Bottle Price<input type="number" min="0" step="0.01" value={recordNumber(record, 'Bottle Price', 'price')}
                          onChange={(event) => updateDraftRecord('waterSales', index, { 'Bottle Price': Math.max(0, Number(event.target.value)) })} /></label>
                      </div>
                    </fieldset>)}
                </section>
                <section className="receipt-section">
                  <h4>Cash Denomination</h4>
                  {editDraft.cashEntries.length === 0 ? <p className="muted">No cash count saved for this shift.</p> :
                    editDraft.cashEntries.map((record, index) => {
                      const denominations = typeof record.denominations === 'object' && record.denominations !== null
                        ? record.denominations as Record<string, unknown>
                        : {}
                      return <fieldset className="shift-edit-row" key={record.id}>
                        <legend>Cash count · ₹{recordAmount(record).toFixed(2)}</legend>
                        <div className="denomination-list">{cashDenominations.map((value) => <label key={value}>
                          <span>₹{value}</span>
                          <input type="number" min="0" step="1" value={Number(denominations[String(value)] ?? 0)}
                            onChange={(event) => {
                              const nextDenominations = {
                                ...denominations,
                                [String(value)]: Math.max(0, Math.floor(Number(event.target.value)))
                              }
                              const nextTotal = cashDenominations.reduce((sum, denomination) =>
                                sum + denomination * Number(nextDenominations[String(denomination)] ?? 0), 0
                              )
                              updateDraftRecord('cashEntries', index, {
                                denominations: nextDenominations,
                                total: nextTotal,
                                totalAmount: nextTotal
                              })
                            }} />
                          <strong>₹{value * Number(denominations[String(value)] ?? 0)}</strong>
                        </label>)}</div>
                      </fieldset>
                    })}
                </section>
                <section className="receipt-section">
                  <h4>Paytm</h4>
                  {editDraft.paymentRecords.length === 0 ? <p className="muted">No Paytm amounts saved for this shift.</p> :
                    editDraft.paymentRecords.map((record, index) => <fieldset className="shift-edit-row" key={record.id}>
                      <legend>Paytm amounts</legend>
                      <div className="field-grid">
                        <label>Night Paytm<input type="number" min="0" step="0.01" value={recordNumber(record, 'nightPaytm')}
                          onChange={(event) => updateDraftRecord('paymentRecords', index, { nightPaytm: Math.max(0, Number(event.target.value)) })} /></label>
                        <label>Yesterday Paytm<input type="number" min="0" step="0.01" value={recordNumber(record, 'dutyPaytm')}
                          onChange={(event) => updateDraftRecord('paymentRecords', index, { dutyPaytm: Math.max(0, Number(event.target.value)) })} /></label>
                        <label>Today Paytm<input type="number" min="0" step="0.01" value={recordNumber(record, 'todayPaytm')}
                          onChange={(event) => updateDraftRecord('paymentRecords', index, { todayPaytm: Math.max(0, Number(event.target.value)) })} /></label>
                        <div className="calculation"><span>Normal Paytm</span><strong>₹{rupees(recordNumber(record, 'nightPaytm') - recordNumber(record, 'dutyPaytm')).toFixed(2)}</strong></div>
                        <div className="calculation"><span>Total Paytm</span><strong>₹{rupees(recordNumber(record, 'nightPaytm') - recordNumber(record, 'dutyPaytm') + recordNumber(record, 'todayPaytm')).toFixed(2)}</strong></div>
                      </div>
                    </fieldset>)}
                </section>
                <div className="history-summary-grid">
                  <div><span>Cash Collection</span><strong>₹{report.totals.cashCollection.toFixed(2)}</strong></div>
                  <div><span>Paytm Collection</span><strong>₹{report.totals.paytmCollection.toFixed(2)}</strong></div>
                  <div><span>Final Shift Total</span><strong>₹{report.totals.finalShiftTotal.toFixed(2)}</strong></div>
                </div>
                {error && <div className="error">{error}</div>}
                <div className="confirm-actions">
                  <button type="button" className="secondary" disabled={savingEditId === shift.id} onClick={() => {
                    setEditingHistoryId('')
                    setEditDraft(null)
                    setError('')
                  }}>Cancel</button>
                  <button type="submit" className="primary compact" disabled={savingEditId === shift.id}>
                    {savingEditId === shift.id ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              </form>}
              <div className={opened ? 'history-account' : 'history-account history-account-collapsed'}>
                <ShiftReportReceipt
                  report={report}
                  workerName={String(shift.workerName ?? activeWorker?.name ?? '')}
                  workerId={String(shift.workerId ?? activeWorker?.workerId ?? '')}
                  shiftId={String(shift.shiftId ?? shift.id)}
                  shiftDate={shiftDate}
                  bunkName={bunkName}
                  reportId={reportId}
                  status={shiftStatus}
                />
              </div>
              <div className="history-actions no-print">
                <button className="secondary compact" onClick={() => setExpandedHistoryId(opened ? '' : shift.id)}>{opened ? 'Hide Full Account' : 'View Full Account'}</button>
                <button className="secondary compact" onClick={() => printShiftReport(reportId)}><Printer size={16} /> Print</button>
                <button className="secondary compact" onClick={() => { void exportShiftPdf(report, {
                  workerName: String(shift.workerName ?? activeWorker?.name ?? ''),
                  workerId: String(shift.workerId ?? activeWorker?.workerId ?? ''),
                  shiftId: String(shift.shiftId ?? shift.id),
                  shiftDate,
                  bunkName,
                  status: shiftStatus
                }).catch((e: unknown) => setError(errorMessage(e))) }}>Export PDF</button>
                {role === 'WORKER' && !isEditing && <button className="secondary compact" onClick={() => {
                  setError('')
                  setSuccess('')
                  setEditDraft(createShiftEditDraft(shiftReportFromApproval(shift, activeWorker?.workerId)))
                  setEditingHistoryId(shift.id)
                }}>Edit</button>}
                <button className="secondary compact danger-action" disabled={deletingId === shift.id}
                  title="Delete this shift history"
                  onClick={() => { setError(''); setDeleteTarget(shift) }}>
                  <Trash2 size={16} />{deletingId === shift.id ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </article>
          })}</div>}
      </section>
      {deleteTarget && <div className="dialog-backdrop">
        <section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-shift-title">
          <h2 id="delete-shift-title">Delete shift record?</h2>
          <p>Are you sure you want to delete this shift record? This action cannot be undone.</p>
          {error && <div className="error">{error}</div>}
          <div className="confirm-actions">
            <button type="button" className="secondary" disabled={Boolean(deletingId)} onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="button" className="danger-button" disabled={Boolean(deletingId)} onClick={() => { void confirmDelete() }}>
              <Trash2 size={16} />{deletingId ? 'Deleting…' : 'Delete Shift'}
            </button>
          </div>
        </section>
      </div>}
    </section>
  )
}

function OwnerApprovals() {
  const [approvals, setApprovals] = useState<FirestoreRecord[]>([])
  const [correctionNotes, setCorrectionNotes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { bunkName, bunkError } = useBunkName()

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | null = null
    try {
      unsubscribe = subscribeRecords('shift_approvals', (records) => {
        if (active) {
          setApprovals(records.sort((a, b) =>
            timestampValue(b.submittedAt ?? b.createdAt) - timestampValue(a.submittedAt ?? a.createdAt)
          ))
          setLoading(false)
          setError('')
        }
      }, (e) => {
        if (active) {
          setError(errorMessage(e))
          setLoading(false)
        }
      })
    } catch (e: unknown) {
      setError(errorMessage(e))
      setLoading(false)
    }
    return () => { active = false; unsubscribe?.() }
  }, [])

  const review = async (approval: FirestoreRecord, status: 'Approved' | 'Needs Correction') => {
    setSavingId(approval.id)
    setError('')
    setSuccess('')
    try {
      const correctionNote = correctionNotes[approval.id]?.trim()
      if (status === 'Needs Correction' && !correctionNote) {
        throw new Error('Enter a correction note before requesting changes')
      }
      await updateRecord('shift_approvals', approval.id, {
        status,
        reviewedAt: serverTimestamp(),
        ...(status === 'Needs Correction' ? { correctionNote } : {})
      })
      setSuccess(status === 'Approved' ? 'Shift approved.' : 'Correction requested.')
      setCorrectionNotes((notes) => ({ ...notes, [approval.id]: '' }))
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSavingId('')
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Shift Approvals</h1></div></div>
      {error && <div className="error">{error}</div>}
      {bunkError && <div className="error">Bunk details could not be loaded: {bunkError}</div>}
      {success && <div className="success">{success}</div>}
      {loading ? <div className="empty"><div className="spinner" />Loading submitted shifts…</div> :
        approvals.length === 0 ? <div className="empty"><div className="empty-icon"><ShieldCheck /></div><h3>No submitted shifts</h3></div> :
        <div className="approval-list">{approvals.map((approval) => {
          const pending = approval.status === 'Pending'
          const report = shiftReportFromApproval(approval)
          return <article className="panel approval-card printable" id={`shift-report-${approval.id}`} key={approval.id}>
            <div className="page-head"><div><h2>{String(approval.workerName ?? 'Unknown worker')}</h2>
              <p className="muted">Worker ID: {String(approval.workerId ?? '—')} · {recordDateLabel(approval, 'submittedAt', 'createdAt')}</p>
            </div><strong>{String(approval.status ?? 'Pending')}</strong></div>
            <ShiftReportReceipt
              report={report}
              workerName={String(approval.workerName ?? 'Unknown worker')}
              workerId={String(approval.workerId ?? '—')}
              shiftId={String(approval.shiftId ?? approval.id)}
              shiftDate={recordDateLabel(approval, 'shiftStartTime', 'submittedAt', 'createdAt')}
              bunkName={bunkName}
              reportId={`shift-report-${approval.id}`}
              status={String(approval.status ?? 'Pending')}
            />
            {Boolean(approval.correctionNote) && <p className="error no-print">Correction note: {String(approval.correctionNote)}</p>}
            {pending && <div className="approval-actions">
              <label>Correction note<input value={correctionNotes[approval.id] ?? ''} onChange={(e) => setCorrectionNotes({ ...correctionNotes, [approval.id]: e.target.value })} placeholder="Explain what needs correction" /></label>
              <div><button className="secondary" disabled={savingId === approval.id} onClick={() => { void review(approval, 'Needs Correction') }}>Reject / Request Correction</button>
                <button className="primary compact" disabled={savingId === approval.id} onClick={() => { void review(approval, 'Approved') }}>{savingId === approval.id ? 'Saving…' : 'Approve'}</button></div>
            </div>}
          </article>
        })}</div>}
    </section>
  )
}

function Dashboard({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [error, setError] = useState('')
  const [activeShift, setActiveShift] = useState<FirestoreRecord | null>(null)
  const [approvalRecords, setApprovalRecords] = useState<FirestoreRecord[]>([])
  const [shiftSaving, setShiftSaving] = useState(false)
  const [shiftLoading, setShiftLoading] = useState(role === 'WORKER' && Boolean(activeWorker))
  const [shiftNotification, setShiftNotification] = useState<{ id: string; workerName: string } | null>(null)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushLoading, setPushLoading] = useState(false)
  const [pushError, setPushError] = useState('')
  const autoPushRequested = useRef(false)
  const isWorker = role === 'WORKER'
  const { prices, error: priceError } = useFuelPrices()
  const approvedRecords = approvalRecords.filter((record) => record.status === 'Approved')
  const todaysApproved = approvedRecords.filter((record) => recordIsToday({
    ...record,
    createdAt: record.shiftStartTime ?? record.submittedAt ?? record.createdAt
  }))
  const todaysApprovedTotals = todaysApproved.map((record) => shiftReportFromApproval(record).totals)
  const todaysApprovedTankerEntries = todaysApproved.flatMap((record) => reportRows(record.tankerEntries))
  const cards = isWorker
    ? [['Shift Status', activeShift ? 'In Progress' : 'Not Started'], ['Today’s Sales', '₹0'], ['Pending Corrections', '0'], ['Notifications', '0']]
    : [
      ['Today’s Sales', `₹${todaysApprovedTotals.reduce((sum, totals) => sum + totals.totalSales, 0).toFixed(2)}`],
      ['Cash Collection', `₹${todaysApprovedTotals.reduce((sum, totals) => sum + totals.cashCollection, 0).toFixed(2)}`],
      ['Paytm Collection', `₹${todaysApprovedTotals.reduce((sum, totals) => sum + totals.paytmCollection, 0).toFixed(2)}`],
      ['Total Accounted', `₹${todaysApprovedTotals.reduce((sum, totals) => sum + totals.totalAccounted, 0).toFixed(2)}`],
      ['Pending Approvals', String(approvalRecords.filter((record) => record.status === 'Pending').length)],
      ['Approved Shifts', String(approvedRecords.length)],
    ]

  const enablePushNotifications = useCallback(async () => {
    setPushLoading(true)
    setPushError('')
    try {
      if (!('Notification' in window)) throw new Error('Notifications are not supported in this browser')
      if (Notification.permission === 'denied') {
        throw new Error('Notifications are blocked. Allow them in your browser or device settings.')
      }
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushError('Notification permission was not granted.')
        return
      }
      const messaging = await getSupportedMessaging()
      if (!messaging) throw new Error('Push notifications are not supported in this browser')
      const registration = await registerFirebaseMessagingWorker()
      const token = await getToken(messaging, { vapidKey: firebaseVapidKey, serviceWorkerRegistration: registration })
      if (!token) throw new Error('Firebase did not return a registration token')
      if (!db) throw new Error('Firebase is not configured')
      await setDoc(doc(db, 'owner_fcm_tokens', token), {
        token,
        updatedAt: serverTimestamp(),
        role: 'OWNER'
      })
      setPushEnabled(true)
      setPushError('')
    } catch (pushRegistrationError: unknown) {
      setPushError(errorMessage(pushRegistrationError))
    } finally {
      setPushLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isWorker || autoPushRequested.current) return
    autoPushRequested.current = true
    void enablePushNotifications()
  }, [enablePushNotifications, isWorker])

  useEffect(() => {
    if (!isWorker || !activeWorker) return
    let active = true
    setActiveShift(null)
    setShiftLoading(true)
    void listRecords('shifts', workerRecordFilter(activeWorker))
      .then((shifts) => {
        if (active) {
          setActiveShift(shifts
            .filter((shift) => shift.status === 'In Progress')
            .sort((a, b) => timestampValue(b.startTime ?? b.createdAt) - timestampValue(a.startTime ?? a.createdAt))[0] ?? null)
        }
      })
      .catch((e: unknown) => {
        if (active) setError(errorMessage(e))
      })
      .finally(() => {
        if (active) setShiftLoading(false)
      })
    return () => { active = false }
  }, [isWorker, activeWorker])

  useEffect(() => {
    if (isWorker) return
    let active = true
    let unsubscribe: (() => void) | null = null
    try {
      unsubscribe = subscribeRecords('shift_approvals', (records) => {
        if (active) {
          setApprovalRecords(records)
          setError('')
        }
      }, (e) => {
        if (active) setError(errorMessage(e))
      })
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
    return () => { active = false; unsubscribe?.() }
  }, [isWorker])

  useEffect(() => {
    if (isWorker || !db) return
    let active = true
    let hasServerSnapshot = false
    const submittedShifts = query(collection(db, 'shifts'), where('status', '==', 'Submitted'))
    const unsubscribe = onSnapshot(submittedShifts, (snapshot) => {
      if (!active) return
      if (!hasServerSnapshot) {
        if (snapshot.metadata.fromCache) return
        hasServerSnapshot = true
        return
      }
      const newlySubmitted = snapshot.docChanges().filter((change) => change.type === 'added')
      const latest = newlySubmitted[newlySubmitted.length - 1]
      if (!latest) return
      const shift = latest.doc.data()
      const workerName = String(shift.workerName ?? shift.workerId ?? 'A worker')
      setShiftNotification({ id: latest.doc.id, workerName })
      playShiftNotificationSound()
    }, (snapshotError) => {
      if (active) setError(errorMessage(snapshotError))
    })
    return () => { active = false; unsubscribe() }
  }, [isWorker])

  const startShift = async () => {
    if (!activeWorker) {
      setError('The worker profile is not available')
      return
    }
    setShiftSaving(true)
    setError('')
    try {
      const existingShift = await findInProgressShift(activeWorker.workerId)
      if (existingShift) {
        setActiveShift(existingShift)
        return
      }
      const shift = await createRecord('shifts', {
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        startTime: serverTimestamp(),
        status: 'In Progress',
        fuelPriceSnapshot: { ...prices },
        shiftPriceSnapshot: { ...prices },
        ...activeWorkerIdentity(role, activeWorker)
      })
      setActiveShift({
        id: shift.id,
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        status: 'In Progress'
      })
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setShiftSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">{role} DASHBOARD</p><h1>{isWorker ? `Your shift${activeWorker ? ` · ${activeWorker.name}` : ''}` : 'Good morning'}</h1>
        {isWorker && activeWorker && <p className="muted">Worker ID: {activeWorker.workerId}</p>}
      </div><button className="icon-button" aria-label="Notifications"><Bell /></button></div>
      {!isWorker && <div className={`push-banner${pushEnabled ? ' push-banner-enabled' : ''}`} role="status">
        <div>
          <strong>{pushEnabled ? 'Push notifications are enabled' : 'Get shift updates on this device'}</strong>
          <span>{pushEnabled ? 'You will be notified when a worker submits a shift.' : 'Enable push notifications to hear about completed shifts, even when FuelTrack is closed.'}</span>
          {pushError && <span className="push-banner-error">{pushError}</span>}
        </div>
        {!pushEnabled && <button className="secondary compact" onClick={() => { void enablePushNotifications() }} disabled={pushLoading}>
          {pushLoading ? 'Enabling…' : 'Enable Push Notifications 🔔'}
        </button>}
      </div>}
      {!isWorker && shiftNotification && <div className="shift-notification-banner" role="alert">
        <div><strong>Shift completed by {shiftNotification.workerName}</strong><span>A worker submitted a shift for your approval.</span></div>
        <button type="button" className="icon-button" aria-label="Dismiss shift notification" onClick={() => setShiftNotification(null)}><X size={18} /></button>
      </div>}
      <div className="stats-grid">{cards.map(([label, value]) => <article className="stat" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
      {!isWorker && <section className="panel">
        <h2>Today's Approved Account Totals</h2>
        <TankerVehicleBreakdown entries={todaysApprovedTankerEntries} emptyMessage="No approved account entries today." />
      </section>}
      {isWorker
        ? <>
          {error && <div className="error">{error}</div>}
          <div className="panel">
            <h2>Shift</h2>
            {activeShift
              ? <NavLink className="primary shift-summary-link" to="/shift-summary">View / Close Shift</NavLink>
              : <button className="primary" disabled={shiftSaving || shiftLoading || !activeWorker} onClick={() => { void startShift() }}>
                {shiftLoading || shiftSaving ? 'Please wait…' : 'Start Shift'}
              </button>}
          </div>
          <div className="panel"><h2>Current Fuel Prices</h2>
            {priceError && <div className="error">{priceError}</div>}
            <div className="stats-grid">{fuelTypes.map((fuelType) => <article className="stat" key={fuelType}>
              <span>{fuelType}</span><strong>{prices[fuelType] === undefined ? '—' : `₹${prices[fuelType].toFixed(2)}`}</strong>
            </article>)}</div>
            {!priceError && fuelTypes.every((fuelType) => prices[fuelType] === undefined) && <div className="empty compact-empty">No fuel prices configured</div>}
          </div>
        </>
        : <>
          {error && <div className="error">{error}</div>}
          <div className="panel"><h2>Worker Management</h2>
            <p className="muted">View workers, edit worker details, and activate or deactivate accounts.</p>
            <NavLink className="primary shift-summary-link" to="/workers">Open Worker Management</NavLink>
          </div>
        </>}
    </section>
  )
}

function PumpReading({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  type PumpValue = { opening: number; closing: number; price?: number; testingLitres: number }
  const emptyPumpValues = (): Record<string, PumpValue> =>
    Object.fromEntries(pumpNames.map((name) => [name, { opening: 0, closing: 0, testingLitres: 0 }]))
  const [pumpValues, setPumpValues] = useState<Record<string, PumpValue>>(emptyPumpValues)
  const [draftVersions, setDraftVersions] = useState<Record<string, number>>({})
  const [modifiedPumps, setModifiedPumps] = useState<Record<string, boolean>>({})
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [readings, setReadings] = useState<FirestoreRecord[]>([])
  const [loadingReadings, setLoadingReadings] = useState(true)
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const pumpValuesRef = useRef(pumpValues)
  const readingsRef = useRef(readings)
  const draftVersionsRef = useRef(draftVersions)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const { prices, error: priceError } = useFuelPrices()
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(role === 'WORKER' ? activeWorker : null)
  const shiftPrices = useMemo(() => pricesForShift(activeShift, prices), [activeShift, prices])

  useEffect(() => {
    pumpValuesRef.current = pumpValues
    readingsRef.current = readings
    draftVersionsRef.current = draftVersions
  }, [pumpValues, readings, draftVersions])

  useEffect(() => {
    let active = true
    setPumpValues(emptyPumpValues())
    setDraftVersions({})
    setModifiedPumps({})
    setReadings([])
    setDraftLoaded(false)
    setAutoSaveStatus('idle')
    setLoadingReadings(true)
    if (role === 'WORKER') {
      if (!activeWorker || shiftLoading) {
        if (!shiftLoading) {
          setLoadingReadings(false)
          setDraftLoaded(true)
        }
        return () => { active = false }
      }
      if (!activeShift) {
        setLoadingReadings(false)
        setDraftLoaded(true)
        return () => { active = false }
      }
      let localDraft: PumpDraft | null = null
      try {
        const rawDraft = localStorage.getItem(pumpDraftStorageKey(activeWorker.workerId, activeShift.id))
        if (rawDraft) localDraft = parsePumpDraft(JSON.parse(rawDraft) as unknown, activeWorker.workerId, activeShift.id)
      } catch (e: unknown) {
        setError(`Could not restore local pump draft: ${errorMessage(e)}`)
      }
      void listRecords('pump_readings', workerRecordFilter(activeWorker)).then((workerReadings) => {
        if (!active) return
        const records = workerReadings.filter((record) => record.shiftId === activeShift.id)
        const values = emptyPumpValues()
        const versions: Record<string, number> = {}
        const dirty: Record<string, boolean> = {}
        pumpNames.forEach((pump) => {
          const serverRecord = records
            .filter((record) => String(record.pumpName ?? record.pump ?? '') === pump)
            .sort((a, b) => Number(b.draftUpdatedAt ?? 0) - Number(a.draftUpdatedAt ?? 0)
              || timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))[0]
          const serverVersion = serverRecord
            ? Number(serverRecord.draftUpdatedAt ?? timestampValue(serverRecord.updatedAt ?? serverRecord.createdAt))
            : 0
          const localValue = localDraft?.pumps[pump]
          if (localValue && localValue.updatedAt > serverVersion) {
            values[pump] = {
              opening: localValue.opening,
              closing: localValue.closing,
              price: localValue.price,
              testingLitres: localValue.testingLitres
            }
            versions[pump] = localValue.updatedAt
            dirty[pump] = true
          } else if (serverRecord) {
            const serverTestingLitres = Number(serverRecord.deductionLitres ?? (serverRecord.deductionApplied ? 5 : 0))
            const testingLitres = serverTestingLitres > 0 ? 5 : 0
            values[pump] = {
              opening: Number(serverRecord.openingReading ?? serverRecord.opening ?? 0),
              closing: Number(serverRecord.closingReading ?? serverRecord.closing ?? 0),
              price: Number(serverRecord.fuelPrice ?? 0),
              testingLitres
            }
            versions[pump] = serverVersion || Date.now()
            if (serverTestingLitres !== testingLitres) dirty[pump] = true
          } else if (localValue) {
            values[pump] = {
              opening: localValue.opening,
              closing: localValue.closing,
              price: localValue.price,
              testingLitres: localValue.testingLitres
            }
            versions[pump] = localValue.updatedAt
            dirty[pump] = true
          }
        })
        setReadings(records)
        setPumpValues(values)
        setDraftVersions(versions)
        setModifiedPumps(dirty)
        setAutoSaveStatus(Object.keys(dirty).length ? 'pending' : records.length ? 'saved' : 'idle')
      }).catch((e: unknown) => {
        if (!active) return
        if (localDraft) {
          const localValues = emptyPumpValues()
          const localVersions: Record<string, number> = {}
          const localDirty: Record<string, boolean> = {}
          Object.entries(localDraft.pumps).forEach(([pump, value]) => {
            localValues[pump] = {
              opening: value.opening,
              closing: value.closing,
              price: value.price,
              testingLitres: value.testingLitres
            }
            localVersions[pump] = value.updatedAt
            localDirty[pump] = true
          })
          setPumpValues(localValues)
          setDraftVersions(localVersions)
          setModifiedPumps(localDirty)
          setAutoSaveStatus(Object.keys(localDirty).length ? 'pending' : 'idle')
        }
        setError(errorMessage(e))
      }).finally(() => {
        if (active) {
          setLoadingReadings(false)
          setDraftLoaded(true)
        }
      })
      return () => { active = false }
    }

    void listRecords('pump_readings').then((records) => {
      if (active) setReadings(records.filter(recordIsToday)
        .sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)))
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) {
        setLoadingReadings(false)
        setDraftLoaded(true)
      }
    })
    return () => { active = false }
  }, [role, activeWorker, activeShift, shiftLoading])

  const updatePump = (pump: string, changes: Partial<PumpValue>) => {
    const updatedAt = Math.max(Date.now(), (draftVersions[pump] ?? 0) + 1)
    const updatedValue = { ...pumpValues[pump], ...changes }
    const nextVersions = { ...draftVersions, [pump]: updatedAt }
    setPumpValues((previous) => ({ ...previous, [pump]: updatedValue }))
    setDraftVersions(nextVersions)
    setModifiedPumps((previous) => ({ ...previous, [pump]: true }))
    setAutoSaveStatus('pending')
    setError('')
    setSuccess('')
    if (role === 'WORKER' && activeWorker && activeShift) {
      const localPumps: Record<string, PumpDraftValue> = {}
      Object.entries(nextVersions).forEach(([name, version]) => {
        const value = name === pump ? updatedValue : pumpValues[name]
        const fuelType = pumpFuelType(name)
        if (!value) return
        localPumps[name] = {
          opening: value.opening,
          closing: value.closing,
          price: value.price ?? (fuelType ? shiftPrices[fuelType] ?? 0 : 0),
          testingLitres: value.testingLitres,
          updatedAt: version
        }
      })
      try {
        localStorage.setItem(pumpDraftStorageKey(activeWorker.workerId, activeShift.id), JSON.stringify({
          workerId: activeWorker.workerId,
          shiftId: activeShift.id,
          pumps: localPumps
        }))
      } catch (e: unknown) {
        setError(`Could not save local pump draft: ${errorMessage(e)}`)
      }
    }
  }

  useEffect(() => {
    if (role !== 'WORKER' || !activeWorker || !activeShift || !draftLoaded) return
    const pumps: Record<string, PumpDraftValue> = {}
    Object.entries(draftVersions).forEach(([pump, updatedAt]) => {
      const value = pumpValues[pump]
      if (!value) return
      const fuelType = pumpFuelType(pump)
      pumps[pump] = {
        opening: value.opening,
        closing: value.closing,
        price: value.price ?? (fuelType ? shiftPrices[fuelType] ?? 0 : 0),
        testingLitres: value.testingLitres,
        updatedAt
      }
    })
    try {
      const key = pumpDraftStorageKey(activeWorker.workerId, activeShift.id)
      if (Object.keys(pumps).length) {
        localStorage.setItem(key, JSON.stringify({ workerId: activeWorker.workerId, shiftId: activeShift.id, pumps }))
      } else {
        localStorage.removeItem(key)
      }
    } catch (e: unknown) {
      setError(`Could not save local pump draft: ${errorMessage(e)}`)
    }
  }, [role, activeWorker, activeShift, draftLoaded, draftVersions, pumpValues, shiftPrices])

  useEffect(() => {
    if (role !== 'WORKER' || !activeWorker || !activeShift || shiftLoading || !draftLoaded) return
    const dirtyPumps = Object.keys(modifiedPumps).filter((pump) => modifiedPumps[pump])
    if (!dirtyPumps.length) return
    const worker = activeWorker
    const shift = activeShift
    const snapshot = dirtyPumps.map((pump) => {
      const value = pumpValues[pump]
      const fuelType = pumpFuelType(pump)
      return {
        pump,
        value: {
          opening: value.opening,
          closing: value.closing,
          price: value.price ?? (fuelType ? shiftPrices[fuelType] ?? 0 : 0),
          testingLitres: value.testingLitres,
          updatedAt: draftVersions[pump] ?? Date.now()
        }
      }
    })
    const timer = setTimeout(() => {
      setSaving(true)
      setAutoSaveStatus('saving')
      const saveTask = saveQueueRef.current.then(async () => {
        for (const item of snapshot) {
          const saved = await savePumpReadingDraft(worker, shift, item.pump, item.value, readingsRef.current)
          setReadings((previous) => [...previous.filter((record) => record.id !== saved.id), saved])
        }
      })
      saveQueueRef.current = saveTask.catch(() => {})
      void saveTask.then(() => {
        setModifiedPumps((previous) => {
          const next = { ...previous }
          snapshot.forEach(({ pump, value }) => {
            if (draftVersionsRef.current[pump] === value.updatedAt) delete next[pump]
          })
          return next
        })
        const newerEditsRemain = snapshot.some(({ pump, value }) => draftVersionsRef.current[pump] !== value.updatedAt)
        setAutoSaveStatus(newerEditsRemain ? 'pending' : 'saved')
      }).catch((e: unknown) => {
        setError(errorMessage(e))
        setAutoSaveStatus('error')
      }).finally(() => setSaving(false))
    }, 450)
    return () => clearTimeout(timer)
  }, [role, activeWorker, activeShift, shiftLoading, draftLoaded, modifiedPumps, draftVersions, pumpValues, shiftPrices])

  const savePump = async (pump: string) => {
    const value = pumpValues[pump]
    const fuelType = pumpFuelType(pump)
    const numericPrice = value.price ?? (fuelType ? shiftPrices[fuelType] ?? -1 : -1)
    const gross = Math.max(0, value.closing - value.opening)
    const net = Math.max(0, gross - value.testingLitres)
    const amount = rupees(net * numericPrice)
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (role === 'WORKER' && !activeShift) throw new Error('Start a new shift before adding readings')
      if (!fuelType) throw new Error('Invalid pump configuration')
      if (!Number.isFinite(numericPrice) || numericPrice < 0) throw new Error('Set the fuel price before saving this reading')
      if (value.closing < value.opening) throw new Error('Closing reading cannot be less than opening reading')
      await createRecord('pump_readings', {
        pump,
        pumpName: pump,
        fuelType,
        openingReading: value.opening,
        closingReading: value.closing,
        totalLitres: gross,
        fuelPrice: numericPrice,
        deductionLitres: value.testingLitres,
        deductionApplied: value.testingLitres > 0,
        netLitres: net,
        totalAmount: amount,
        priceSnapshot: { ...shiftPrices },
        shiftPriceSnapshot: { ...shiftPrices },
        ...(activeShift ? { shiftId: activeShift.id } : {}),
        timestamp: serverTimestamp(),
        status: 'active',
        ...activeWorkerIdentity(role, activeWorker),
        workerName: activeWorker?.name ?? '',
        workerId: activeWorker?.workerId ?? ''
      })
      setPumpValues((previous) => ({ ...previous, [pump]: { opening: 0, closing: 0, testingLitres: 0 } }))
      const updatedReadings = await listRecords('pump_readings')
      setReadings(updatedReadings.filter(recordIsToday)
        .sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)))
      setSuccess(`${pump} reading saved successfully!`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const fuelTotals = fuelTypes.map((fuelType) => ({
    fuelType,
    amount: pumpNames.filter((pump) => pumpFuelType(pump) === fuelType).reduce((sum, pump) => {
      const value = pumpValues[pump]
      const net = Math.max(0, value.closing - value.opening - value.testingLitres)
      const price = value.price ?? shiftPrices[fuelType] ?? 0
      return sum + rupees(net * price)
    }, 0)
  }))
  const totalFuelSales = fuelTotals.reduce((sum, total) => sum + total.amount, 0)
  const autoSaveLabel = autoSaveStatus === 'saved' ? 'Saved'
    : autoSaveStatus === 'saving' ? 'Saving…'
      : autoSaveStatus === 'pending' ? 'Saving draft…'
        : autoSaveStatus === 'error' ? 'Save failed' : ''

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">PUMP READING</p><h1>Enter Reading</h1></div>
        {role === 'WORKER' && autoSaveLabel && <span className={`pump-autosave ${autoSaveStatus}`} aria-live="polite">{autoSaveLabel}</span>}
      </div>
      {priceError && <div className="error">{priceError}</div>}
      {shiftError && <div className="error">{shiftError}</div>}
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {role === 'WORKER' && !activeShift && !shiftLoading && <div className="empty compact-empty">Start a shift before entering pump readings.</div>}
      <div className="pump-summary-grid">
        {fuelTotals.map(({ fuelType, amount }) => <article className="pump-summary-card" key={fuelType}>
          <span>{fuelType.toUpperCase()} TOTAL</span><strong>₹{amount.toFixed(2)}</strong>
        </article>)}
        <article className="pump-summary-card pump-grand-summary">
          <span>TOTAL FUEL SALES</span><strong>₹{totalFuelSales.toFixed(2)}</strong>
        </article>
      </div>
      <div className="pump-sections">
        {fuelTypes.map((fuelType) => {
          const pumps = pumpNames.filter((pump) => pumpFuelType(pump) === fuelType)
          return <section className="pump-section" key={fuelType}>
            <h2>{fuelType.toUpperCase()} - 4 PUMPS</h2>
            <div className="pump-grid">
              {pumps.map((pump) => {
                const value = pumpValues[pump]
                const price = value.price ?? shiftPrices[fuelType] ?? 0
                const grossLitres = Math.max(0, value.closing - value.opening)
                const netLitres = Math.max(0, grossLitres - value.testingLitres)
                const amount = rupees(netLitres * price)
                const canEdit = role !== 'WORKER' || Boolean(activeShift && !shiftLoading)
                return <article className="pump-card" key={pump}>
                  <header className="pump-card-heading">
                    <h3>{pump}</h3><strong>₹{amount.toFixed(2)}</strong>
                  </header>
                  <div className="pump-meter-grid">
                    <label>OPENING METER
                      <input type="number" min="0" step="0.001" value={value.opening} disabled={!canEdit}
                        onChange={(event) => updatePump(pump, { opening: Math.max(0, Number(event.target.value) || 0) })} />
                    </label>
                    <label>CLOSING METER
                      <input type="number" min="0" step="0.001" value={value.closing} disabled={!canEdit}
                        onChange={(event) => updatePump(pump, { closing: Math.max(0, Number(event.target.value) || 0) })} />
                    </label>
                  </div>
                  <div className="pump-price-litres">
                    <label>PRICE / L
                      <input type="number" min="0" step="0.01" value={price} disabled={!canEdit}
                        onChange={(event) => updatePump(pump, { price: Math.max(0, Number(event.target.value) || 0) })} />
                    </label>
                    <div className="pump-litres-box"><span>LITRES SOLD</span><strong>{netLitres.toFixed(2)} L</strong><small>@ ₹{price.toFixed(2)} / L</small></div>
                  </div>
                  <label className={`pump-testing-control${value.testingLitres ? ' active' : ''}`}>
                    <input type="checkbox" checked={value.testingLitres > 0} disabled={!canEdit}
                      onChange={(event) => updatePump(pump, { testingLitres: event.target.checked ? 5 : 0 })} />
                    <span>5 L Testing Deduction (-5 L)</span>
                  </label>
                  {role !== 'WORKER' && <button className="primary" disabled={saving || value.closing < value.opening || price <= 0}
                    onClick={() => { void savePump(pump) }}>{saving ? 'Saving…' : `Save ${pump}`}</button>}
                </article>
              })}
            </div>
          </section>
        })}
      </div>
      <section className="panel">
        <h2>Current Shift Pump Readings</h2>
        {loadingReadings ? <div className="empty compact-empty"><div className="spinner" />Loading readings…</div> :
          readings.length === 0 ? <div className="empty compact-empty">{role === 'WORKER' ? 'No pump readings saved for this shift.' : 'No pump readings saved today.'}</div> :
          <div className="record-list">{readings.map((record) => <article className="record" key={record.id}>
            <div><small>Pump</small><strong>{String(record.pumpName ?? record.pump ?? '—')}</strong></div>
            <div><small>Fuel Type</small><strong>{String(record.fuelType ?? '—')}</strong></div>
            <div><small>Opening / Closing</small><strong>{String(record.openingReading ?? '0')} / {String(record.closingReading ?? '0')}</strong></div>
            <div><small>Net Litres</small><strong>{String(record.netLitres ?? '—')} L</strong></div>
            <div><small>Total Amount</small><strong>₹{Number(record.totalAmount ?? 0).toFixed(2)}</strong></div>
            <div><small>Worker</small><strong>{String(record.workerName ?? '—')} · {String(record.workerId ?? '—')}</strong></div>
          </article>)}</div>}
      </section>
    </section>
  )
}

function TankerEntry({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [lorryId, setLorryId] = useState('')
  const [lorryName, setLorryName] = useState('')
  const [fuelType, setFuelType] = useState<FuelType>('Diesel')
  const [litresValue, setLitresValue] = useState('')
  const [editingEntry, setEditingEntry] = useState<FirestoreRecord | null>(null)
  const [editRateValue, setEditRateValue] = useState('')
  const [editAmountValue, setEditAmountValue] = useState('')
  const [lorries, setLorries] = useState<FirestoreRecord[]>([])
  const [entries, setEntries] = useState<FirestoreRecord[]>([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { prices, error: priceError } = useFuelPrices()
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(role === 'WORKER' ? activeWorker : null)
  const shiftPrices = pricesForShift(activeShift, prices)
  const price = shiftPrices[fuelType] !== undefined ? String(shiftPrices[fuelType]) : ''
  const effectivePrice = editingEntry ? editRateValue : price
  const numericPrice = Number(effectivePrice)
  const numericLitres = Number(litresValue)
  const totalAmount = editingEntry ? Number(editAmountValue) : rupees(numericPrice * numericLitres)

  const fetchLorries = useCallback(() => listRecords('company_lorries'), [])

  const fetchEntries = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The approved worker session is unavailable')
    if (role === 'WORKER' && !activeShift) return []
    const records = await listRecords('tanker_entries', workerFilter, role === 'WORKER' ? activeShift?.id : undefined)
    if (role === 'WORKER') return activeShift && activeWorker
      ? records.filter((record) => record.shiftId === activeShift.id && record.workerId === activeWorker.workerId)
        .sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp))
      : []
    return records.sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)).slice(0, 20)
  }, [role, activeWorker, activeShift])

  useEffect(() => {
    let active = true
    setEntries([])
    setLoading(true)
    void Promise.all([fetchLorries(), fetchEntries()]).then(([savedLorries, recentEntries]) => {
      if (active) {
        setLorries(savedLorries)
        setEntries(recentEntries)
      }
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [fetchEntries, fetchLorries])

  useEffect(() => {
    let active = true
    try {
      return subscribeRecords('company_lorries', (records) => {
        if (active) setLorries(records)
      }, (e) => {
        if (active) setError(errorMessage(e))
      })
    } catch (e: unknown) {
      setError(errorMessage(e))
      return () => { active = false }
    }
  }, [])

  const saveEntry = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (role === 'WORKER' && !activeShift) throw new Error('Start a new shift before adding account entries')
      if (role === 'WORKER' && !activeWorker?.workerId) throw new Error('The selected worker profile is unavailable')
      if (!(editingEntry?.lorryId ?? lorryId) || !(editingEntry?.lorryName ?? lorryName)) throw new Error('Select an account')
      if (!effectivePrice.trim() || !Number.isFinite(numericPrice) || numericPrice < 0) throw new Error('Enter a valid price per litre')
      if (!Number.isFinite(numericLitres) || numericLitres <= 0) throw new Error('Enter a valid number of litres')
      if (!Number.isFinite(totalAmount) || totalAmount < 0) throw new Error('Enter a valid total amount')
      const entryValues = {
        lorryId: editingEntry?.lorryId ?? lorryId,
        lorryName: editingEntry?.lorryName ?? lorryName,
        fuelType,
        ratePerLitre: editingEntry && numericLitres > 0 ? totalAmount / numericLitres : numericPrice,
        fuelPriceSnapshot: { ...shiftPrices, [fuelType]: numericPrice },
        litres: numericLitres,
        totalAmount: rupees(totalAmount),
        timestamp: serverTimestamp(),
        status: 'active',
        ...(activeShift ? { shiftId: activeShift.id } : {}),
        ...activeWorkerIdentity(role, activeWorker),
        workerName: activeWorker?.name ?? '',
        workerId: activeWorker?.workerId ?? ''
      }
      if (editingEntry) await updateRecord('tanker_entries', editingEntry.id, entryValues)
      else await createRecord('tanker_entries', entryValues)
      setLitresValue('')
      setEditingEntry(null)
      setEditRateValue('')
      setEditAmountValue('')
      setEntries(await fetchEntries())
      setSuccess(editingEntry ? 'Account entry updated successfully!' : 'Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const beginEditEntry = (record: FirestoreRecord) => {
    const savedFuelType = fuelTypeFromValue(String(record.fuelType ?? ''))
    setEditingEntry(record)
    setLorryId(String(record.lorryId ?? ''))
    setLorryName(String(record.lorryName ?? ''))
    setFuelType(savedFuelType ?? 'Diesel')
    setLitresValue(String(recordNumber(record, 'litres', 'Litres')))
    setEditRateValue(String(recordNumber(record, 'ratePerLitre', 'fuelPrice')))
    setEditAmountValue(String(recordAmount(record)))
    setError('')
    setSuccess('')
  }

  const deleteEntry = async (record: FirestoreRecord) => {
    const account = String(record.lorryName ?? 'this account')
    if (!window.confirm(`Delete this ${formatTankerLitres(recordNumber(record, 'litres', 'Litres'))} L entry for ${account}?`)) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      await deleteDoc(doc(db, 'tanker_entries', record.id))
      if (editingEntry?.id === record.id) {
        setEditingEntry(null)
        setLitresValue('')
        setEditRateValue('')
        setEditAmountValue('')
      }
      setEntries(await fetchEntries())
      setSuccess('Account entry deleted.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">ACCOUNT FUEL CREDIT</p><h1>Record Fuel Delivery</h1></div></div>
      <section className="panel">
        <div className="page-head"><h2>All Accounts</h2>
          {role === 'ADMIN' && <NavLink className="secondary compact lorry-manage-link" to="/lorries">Manage Accounts</NavLink>}
        </div>
        {loading && lorries.length === 0 ? <div className="muted">Loading accounts…</div> :
          lorries.length === 0 ? <div className="empty compact-empty">No accounts have been added yet.</div> :
          <div className="lorry-card-list">
          {lorries.map((record) => {
            const name = String(record.lorryName ?? record.name ?? '')
            const selected = lorryId === record.id
            return <button type="button" className={`lorry-card${selected ? ' active' : ''}`} key={record.id} aria-pressed={selected}
              disabled={Boolean(editingEntry)} onClick={() => {
              setLorryId(record.id)
              setLorryName(name)
            }}>
              <strong>{name || 'Unnamed account'}</strong>
            </button>
          })}
          </div>}
        {!lorryName && <small className="muted">Tap an account name above.</small>}
      </section>
      <form className="form-card" onSubmit={saveEntry}>
        <label>Selected Account<input readOnly required value={lorryName} placeholder="Select an account above" /></label>
        <label>Fuel Type<select value={fuelType} onChange={(e) => {
          const selectedFuelType = fuelTypeFromValue(e.target.value)
          if (selectedFuelType) {
            setFuelType(selectedFuelType)
            if (editingEntry) {
              const nextRate = shiftPrices[selectedFuelType] ?? numericPrice
              setEditRateValue(String(nextRate))
              setEditAmountValue(String(rupees(nextRate * numericLitres)))
            }
          }
        }}>{fuelTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
        <label>{editingEntry ? 'Rate Per Litre' : 'Current Price Per Litre'}<input type="number" min="0" step="0.01"
          value={effectivePrice} readOnly={!editingEntry} placeholder="Set in Fuel Prices"
          onChange={(event) => {
            setEditRateValue(event.target.value)
            const rate = Number(event.target.value)
            if (Number.isFinite(rate)) setEditAmountValue(String(rupees(rate * numericLitres)))
          }} /></label>
        <label>Litres<input type="number" min="0.001" step="0.001" value={litresValue}
          onChange={(event) => {
            setLitresValue(event.target.value)
            if (editingEntry) {
              const nextLitres = Number(event.target.value)
              if (Number.isFinite(nextLitres)) setEditAmountValue(String(rupees(nextLitres * numericPrice)))
            }
          }} placeholder="Enter litres filled" /></label>
        {editingEntry && <label>Total Amount<input type="number" min="0" step="0.01" value={editAmountValue}
          onChange={(event) => {
            setEditAmountValue(event.target.value)
            const amount = Number(event.target.value)
            if (Number.isFinite(amount) && numericLitres > 0) setEditRateValue(String(amount / numericLitres))
          }} /></label>}
        <div className="calculation"><div><span>Total Amount</span><strong>₹{Number.isFinite(totalAmount) ? totalAmount.toFixed(2) : '0.00'}</strong></div></div>
        {priceError && <div className="error">{priceError}</div>}
        {shiftError && <div className="error">{shiftError}</div>}
        {error && <div className="error">{error}</div>}
        {success && <div className="success">{success}</div>}
        <div className="form-actions">
          {editingEntry && <button type="button" className="secondary" disabled={saving} onClick={() => {
            setEditingEntry(null)
            setLitresValue('')
            setEditRateValue('')
            setEditAmountValue('')
          }}>Cancel</button>}
          <button className="primary" disabled={saving || (role === 'WORKER' && (!activeShift || shiftLoading)) || !lorryName || !effectivePrice.trim() || !litresValue || !Number.isFinite(numericPrice) || numericPrice < 0 || !Number.isFinite(numericLitres) || numericLitres <= 0 || !Number.isFinite(totalAmount) || totalAmount < 0}>
            {saving ? 'Saving…' : editingEntry ? 'Update Entry' : 'Save Account Entry'}
          </button>
        </div>
      </form>
      <section className="panel">
        <h2>Current Shift Account Entries</h2>
        {loading ? <div className="empty compact-empty"><div className="spinner" />Loading entries…</div> :
          <TankerVehicleBreakdown entries={entries} emptyMessage="No account entries yet for this shift."
            onEdit={role === 'WORKER' ? beginEditEntry : undefined}
            onDelete={role === 'WORKER' ? (record) => { void deleteEntry(record) } : undefined} />}
      </section>
    </section>
  )
}

function WorkerOutstanding({ activeWorker }: { activeWorker: ActiveWorker | null }) {
  const [amountValue, setAmountValue] = useState('')
  const [editingEntry, setEditingEntry] = useState<FirestoreRecord | null>(null)
  const [entries, setEntries] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(activeWorker)
  const totalOutstanding = rupees(entries.reduce((sum, record) => sum + outstandingEntryAmount(record), 0))

  const fetchEntries = useCallback(async () => {
    if (!activeWorker) throw new Error('The approved worker session is unavailable')
    if (!activeShift || activeShift.status !== 'In Progress') return []
    const records = await listRecords('outstanding_entries', workerRecordFilter(activeWorker), activeShift.id)
    return records.filter((record) =>
      record.shiftId === activeShift.id && record.workerId === activeWorker.workerId
    ).sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp))
  }, [activeShift, activeWorker])

  useEffect(() => {
    let active = true
    setEntries([])
    setEditingEntry(null)
    setAmountValue('')
    setLoading(true)
    setError('')
    if (!activeWorker || !activeShift || activeShift.status !== 'In Progress') {
      setLoading(false)
      return () => { active = false }
    }

    void fetchEntries().then((records) => {
      if (active) setEntries(records)
    }).catch((loadError: unknown) => {
      if (active) setError(errorMessage(loadError))
    }).finally(() => {
      if (active) setLoading(false)
    })

    let unsubscribe: (() => void) | null = null
    try {
      unsubscribe = subscribeRecords('outstanding_entries', (records) => {
        if (active) setEntries(records.filter((record) =>
          record.shiftId === activeShift.id && record.workerId === activeWorker.workerId
        ).sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)))
      }, (subscriptionError) => {
        if (active) setError(errorMessage(subscriptionError))
      }, workerRecordFilter(activeWorker))
    } catch (subscriptionError: unknown) {
      setError(errorMessage(subscriptionError))
    }
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [activeShift, activeWorker, fetchEntries])

  const saveEntry = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (!db) throw new Error('Firebase is not configured')
      if (!activeWorker) throw new Error('The approved worker session is unavailable')
      if (!activeShift || activeShift.status !== 'In Progress') {
        throw new Error('Start a new shift before adding outstanding entries')
      }
      if (!amountValue.trim()) throw new Error('Outstanding Amount is required')
      const amount = Number(amountValue)
      if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter a valid outstanding amount')
      if (editingEntry && (editingEntry.shiftId !== activeShift.id || editingEntry.workerId !== activeWorker.workerId)) {
        throw new Error('This outstanding entry does not belong to the active worker shift')
      }
      const values = {
        amount: rupees(amount),
        shiftId: activeShift.id,
        ...activeWorkerIdentity('WORKER', activeWorker),
        timestamp: serverTimestamp()
      }
      if (editingEntry) {
        await updateDoc(doc(db, 'outstanding_entries', editingEntry.id), {
          ...values,
          updatedAt: serverTimestamp()
        })
      } else {
        await createRecord('outstanding_entries', values)
      }
      setEditingEntry(null)
      setAmountValue('')
      setEntries(await fetchEntries())
      setSuccess(editingEntry ? 'Outstanding entry updated successfully.' : 'Outstanding entry saved successfully.')
    } catch (saveError: unknown) {
      setError(errorMessage(saveError))
    } finally {
      setSaving(false)
    }
  }

  const deleteEntry = async (record: FirestoreRecord) => {
    if (!window.confirm(`Delete this outstanding entry of ₹${formatShiftAmount(outstandingEntryAmount(record))}?`)) return
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (!db) throw new Error('Firebase is not configured')
      if (!activeShift || activeShift.status !== 'In Progress'
        || record.shiftId !== activeShift.id || record.workerId !== activeWorker?.workerId) {
        throw new Error('This outstanding entry does not belong to the active worker shift')
      }
      await deleteDoc(doc(db, 'outstanding_entries', record.id))
      if (editingEntry?.id === record.id) {
        setEditingEntry(null)
        setAmountValue('')
      }
      setEntries(await fetchEntries())
      setSuccess('Outstanding entry deleted.')
    } catch (deleteError: unknown) {
      setError(errorMessage(deleteError))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">WORKER SHIFT</p><h1>Outstanding</h1></div></div>
      {shiftError && <div className="error">{shiftError}</div>}
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      <section className="panel">
        <h2>Total Outstanding</h2>
        <div className="grand-total compact-total"><span>Active shift total</span><strong>₹{formatShiftAmount(totalOutstanding)}</strong></div>
      </section>
      <form className="form-card" onSubmit={(event) => { void saveEntry(event) }}>
        <label>Outstanding Amount (₹)
          <input type="number" min="0" step="0.01" required value={amountValue}
            onChange={(event) => setAmountValue(event.target.value)} placeholder="Enter amount" />
        </label>
        {!activeShift && !shiftLoading && <p className="muted">Start a new shift to add outstanding entries.</p>}
        <div className="form-actions">
          {editingEntry && <button type="button" className="secondary" disabled={saving} onClick={() => {
            setEditingEntry(null)
            setAmountValue('')
          }}>Cancel</button>}
          <button className="primary" disabled={saving || loading || shiftLoading || !activeShift || !amountValue.trim()}>
            {saving ? 'Saving…' : editingEntry ? 'Update' : 'Save'}
          </button>
        </div>
      </form>
      <section className="panel">
        <h2>Current Shift Outstanding Entries</h2>
        {loading || shiftLoading ? <div className="empty compact-empty"><div className="spinner" />Loading entries…</div> :
          entries.length === 0 ? <div className="empty compact-empty">No outstanding entries saved for this shift.</div> :
          <div className="record-list">{entries.map((record) => <article className="record" key={record.id}>
            <div><small>Outstanding Amount</small><strong>₹{formatShiftAmount(outstandingEntryAmount(record))}</strong></div>
            <div className="record-actions">
              <button type="button" className="secondary compact" disabled={saving} onClick={() => {
                setEditingEntry(record)
                setAmountValue(String(outstandingEntryAmount(record)))
                setError('')
                setSuccess('')
              }}><Pencil size={16} /> Edit</button>
              <button type="button" className="secondary compact danger-action" disabled={saving}
                onClick={() => { void deleteEntry(record) }}><Trash2 size={16} /> Delete</button>
            </div>
          </article>)}</div>}
      </section>
    </section>
  )
}

function WorkerPayment({ activeWorker }: { activeWorker: ActiveWorker | null }) {
  const [nightPaytm, setNightPaytm] = useState(0)
  const [dutyPaytm, setDutyPaytm] = useState(0)
  const [todayPaytm, setTodayPaytm] = useState(0)
  const [paymentLoading, setPaymentLoading] = useState(true)
  const [paytmDraftReady, setPaytmDraftReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(activeWorker)
  const normalPaytm = rupees(nightPaytm - dutyPaytm)
  const totalPaytm = rupees(normalPaytm + todayPaytm)

  useEffect(() => {
    let active = true
    setPaytmDraftReady(false)
    setError('')
    setNightPaytm(0)
    setDutyPaytm(0)
    setTodayPaytm(0)
    if (!activeWorker || !activeShift) {
      setPaymentLoading(false)
      return () => { active = false }
    }
    setPaymentLoading(true)
    void Promise.all([
      listRecords('worker_payments', workerRecordFilter(activeWorker)),
      db ? getDoc(doc(db, 'shifts', activeShift.id)) : Promise.reject(new Error('Firebase is not configured'))
    ]).then(([records, shiftSnapshot]) => {
      if (!active) return
      const current = records
        .filter((record) => record.shiftId === activeShift.id)
        .sort((a, b) => timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))[0]
      const shiftData = shiftSnapshot.exists()
        ? { id: shiftSnapshot.id, ...shiftSnapshot.data() } as FirestoreRecord
        : null
      let localDraft: PaytmDraft | null = null
      try {
        const storedDrafts = [
          paytmDraftStorageKey(activeWorker.workerId),
          legacyPaytmDraftStorageKey(activeWorker.workerId)
        ].flatMap((key) => {
          const rawDraft = localStorage.getItem(key)
          if (!rawDraft) return []
          const parsed = parsePaytmDraft(JSON.parse(rawDraft) as unknown, activeWorker.workerId, activeShift.id)
          return parsed ? [parsed] : []
        })
        localDraft = storedDrafts.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
      } catch (draftError: unknown) {
        setError(`Could not restore local Paytm draft: ${errorMessage(draftError)}`)
      }
      const serverDraft = shiftData ? paytmDraftFromShift(shiftData, activeWorker.workerId) : null
      const draft = localDraft && (!serverDraft || localDraft.updatedAt > serverDraft.updatedAt)
        ? localDraft
        : serverDraft
      setNightPaytm(draft?.nightPaytm ?? recordNumber(current, 'nightPaytm'))
      setDutyPaytm(draft?.dutyPaytm ?? recordNumber(current, 'dutyPaytm', 'yesterdayPaytm'))
      setTodayPaytm(draft?.todayPaytm ?? recordNumber(current, 'todayPaytm'))
      setPaytmDraftReady(true)
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setPaymentLoading(false)
    })
    return () => {
      active = false
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [activeWorker, activeShift])

  useEffect(() => {
    if (!activeWorker || !activeShift || !paytmDraftReady) return
    const draft: PaytmDraft = {
      workerId: activeWorker.workerId,
      shiftId: activeShift.id,
      nightPaytm: safeNonNegativeAmount(nightPaytm),
      dutyPaytm: safeNonNegativeAmount(dutyPaytm),
      todayPaytm: safeNonNegativeAmount(todayPaytm),
      updatedAt: Date.now()
    }
    try {
      storePaytmDraft(activeWorker.workerId, draft)
    } catch (draftError: unknown) {
      setError(`Could not save local Paytm draft: ${errorMessage(draftError)}`)
    }
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = setTimeout(() => {
      void savePaytmDraftToShift(activeWorker, activeShift, draft).catch((saveError: unknown) => {
        setError(`Could not autosave Paytm details: ${errorMessage(saveError)}`)
      })
    }, 300)
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [activeWorker, activeShift, paytmDraftReady, nightPaytm, dutyPaytm, todayPaytm])

  const save = async () => {
    if (!activeWorker) {
      setError('The approved worker profile is unavailable')
      return
    }
    if (!activeShift) {
      setError('Start a new shift before entering Paytm details')
      return
    }
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const draft: PaytmDraft = {
        workerId: activeWorker.workerId,
        shiftId: activeShift.id,
        nightPaytm: safeNonNegativeAmount(nightPaytm),
        dutyPaytm: safeNonNegativeAmount(dutyPaytm),
        todayPaytm: safeNonNegativeAmount(todayPaytm),
        updatedAt: Date.now()
      }
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
      storePaytmDraft(activeWorker.workerId, draft)
      await savePaytmDraftToShift(activeWorker, activeShift, draft)
      await saveWorkerPaytmRecord(activeWorker, activeShift, draft)
      setSuccess('Paytm details saved successfully.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">WORKER PAYTM</p><h1>Paytm Details</h1></div></div>
      {error && <div className="error">{error}</div>}
      {shiftError && <div className="error">{shiftError}</div>}
      {success && <div className="success">{success}</div>}
      <div className="payment-grid">
        <article className="fuel-price-card"><h2>Night Paytm</h2><label>Night Paytm Amount<input type="number" min="0" step="0.01" value={nightPaytm} disabled={!paytmDraftReady} onChange={(e) => setNightPaytm(Math.max(0, Number(e.target.value)))} /></label></article>
        <article className="fuel-price-card"><h2>Yesterday Paytm</h2><label>Yesterday Paytm Amount<input type="number" min="0" step="0.01" value={dutyPaytm} disabled={!paytmDraftReady} onChange={(e) => setDutyPaytm(Math.max(0, Number(e.target.value)))} /></label></article>
        <article className="fuel-price-card"><h2>Normal Paytm</h2><div className="grand-total compact-total"><span>Night Paytm - Yesterday Paytm</span><strong>₹{normalPaytm.toFixed(2)}</strong></div></article>
        <article className="fuel-price-card"><h2>Today's Paytm</h2><label>Today's Paytm Amount<input type="number" min="0" step="0.01" value={todayPaytm} disabled={!paytmDraftReady} onChange={(e) => setTodayPaytm(Math.max(0, Number(e.target.value)))} /></label></article>
        <article className="fuel-price-card"><h2>Total Paytm</h2><div className="grand-total compact-total"><span>Normal Paytm + Today's Paytm</span><strong>₹{totalPaytm.toFixed(2)}</strong></div></article>
      </div>
      {!activeShift && !shiftLoading && <div className="empty compact-empty">Start a new shift to enter Paytm details.</div>}
      <button className="primary save-cash" disabled={saving || paymentLoading || !paytmDraftReady || !activeWorker || !activeShift || shiftLoading} onClick={() => { void save() }}>{saving ? 'Saving…' : paymentLoading ? 'Loading…' : 'Save Paytm Details'}</button>
    </section>
  )
}

function Cash({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [quantities, setQuantities] = useState<Record<number, number>>(Object.fromEntries(cashDenominations.map((v) => [v, 0])))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [records, setRecords] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const { shift: activeShift, loading: shiftLoading, error: shiftError } = useCurrentWorkerShift(role === 'WORKER' ? activeWorker : null)
  const total = cashTotal(quantities)
  const reconciliation = cashReconciliation(total, 0)

  const fetchRecords = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The worker profile is not available')
    const saved = await listRecords('cash_entries', workerFilter)
    if (role === 'WORKER') return activeShift
      ? saved.filter((record) => record.shiftId === activeShift.id).sort((a, b) => timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))
      : []
    return saved.sort((a, b) => timestampValue(b.createdAt) - timestampValue(a.createdAt))
  }, [role, activeWorker, activeShift])

  useEffect(() => {
    let active = true
    setRecords([])
    setLoading(true)
    void fetchRecords().then((savedRecords) => {
      if (active) setRecords(savedRecords)
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [fetchRecords])

  useEffect(() => {
    const current = records[0]
    if (!current || typeof current.denominations !== 'object' || current.denominations === null) {
      setQuantities(Object.fromEntries(cashDenominations.map((value) => [value, 0])))
      return
    }
    const saved = current.denominations as Record<string, unknown>
    setQuantities(Object.fromEntries(cashDenominations.map((value) => [value, Math.max(0, Math.floor(Number(saved[String(value)] ?? 0)))])))
  }, [records])

  const save = async () => {
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (role === 'WORKER' && !activeShift) throw new Error('Start a new shift before saving cash')
      const data = {
        denominations: quantities,
        total,
        status: 'active',
        ...(activeShift ? { shiftId: activeShift.id } : {}),
        ...activeWorkerIdentity(role, activeWorker)
      }
      if (role === 'WORKER' && records[0]) await updateRecord('cash_entries', records[0].id, data)
      else await createRecord('cash_entries', data)
      setRecords(await fetchRecords())
      setSuccess('Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">CASH DENOMINATION</p><h1>Count Cash</h1></div></div>
      <div className="denomination-list">{cashDenominations.map((value) => <label key={value}><span>₹{value}</span><input type="number" min="0" step="1" value={quantities[value]} onChange={(e) => setQuantities({ ...quantities, [value]: Math.max(0, Math.floor(Number(e.target.value))) })} /><strong>₹{value * (quantities[value] || 0)}</strong></label>)}</div>
      <div className="grand-total"><span>Grand Total Cash</span><strong>₹{total.toFixed(2)}</strong><small>{reconciliation.status}</small></div>
      {error && <div className="error">{error}</div>}
      {shiftError && <div className="error">{shiftError}</div>}
      {success && <div className="success">{success}</div>}
      {!activeShift && role === 'WORKER' && !shiftLoading && <div className="empty compact-empty">Start a new shift to count cash.</div>}
      <button className="primary save-cash" disabled={saving || loading || (role === 'WORKER' && (!activeShift || shiftLoading))} onClick={save}>{saving ? 'Saving…' : loading ? 'Loading…' : 'Save Cash Count'}</button>
      <section className="panel">
        <h2>Current Shift Cash Count</h2>
        {loading ? <div className="empty compact-empty"><div className="spinner" />Loading cash counts…</div> :
          records.length === 0 ? <div className="empty compact-empty">No cash counts saved yet.</div> :
          <div className="record-list">{records.map((record) => <article className="record" key={record.id}>
            <div><small>Total</small><strong>₹{Number(record.total ?? 0).toFixed(2)}</strong></div>
            <div><small>Worker</small><strong>{String(record.workerName ?? '—')} · {String(record.workerId ?? '—')}</strong></div>
          </article>)}</div>}
      </section>
    </section>
  )
}

type WorkerLoginProfile = ActiveWorker & {
  loginEmail: string
  loginReady: boolean
  pinReady: boolean
  pinAuthMode: string
}

class LegacyWorkerPasswordRequired extends Error {}

function workerLoginError(error: unknown) {
  if (error instanceof LegacyWorkerPasswordRequired) {
    return 'Enter the existing Firebase password once to migrate this worker to PIN sign-in.'
  }
  if (error instanceof Error && error.message === 'Incorrect 4-Digit PIN') return error.message
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code.startsWith('auth/invalid-credential') || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
    return 'Incorrect 4-Digit PIN'
  }
  return errorMessage(error)
}

function WorkerPicker({ onLogin, onBack }: {
  onLogin: (worker: WorkerLoginProfile, pin: string, legacyPassword?: string) => Promise<void>
  onBack: () => void
}) {
  const [workers, setWorkers] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedWorker, setSelectedWorker] = useState<WorkerLoginProfile | null>(null)
  const [pin, setPin] = useState('')
  const [legacyPassword, setLegacyPassword] = useState('')
  const [legacyPasswordRequired, setLegacyPasswordRequired] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  useEffect(() => {
    let active = true
    try {
      const unsubscribe = subscribeRecords('worker_directory', (workerRecords) => {
        if (!active) return
        setWorkers(workerRecords.filter((worker) => String(worker.status ?? '').toLowerCase() === 'active'))
        setError('')
        setLoading(false)
      }, (e) => {
        if (!active) return
        setError(errorMessage(e))
        setLoading(false)
      })
      return () => {
        active = false
        unsubscribe()
      }
    } catch (e: unknown) {
      setError(errorMessage(e))
      setLoading(false)
      return () => { active = false }
    }
  }, [])

  const login = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedWorker || pin.length !== 4) return
    setLoginError('')
    setLoggingIn(true)
    try {
      await onLogin(selectedWorker, pin, legacyPasswordRequired ? legacyPassword : undefined)
    } catch (e: unknown) {
      if (e instanceof LegacyWorkerPasswordRequired) setLegacyPasswordRequired(true)
      setLoginError(workerLoginError(e))
    } finally {
      setLoggingIn(false)
    }
  }

  return (
    <main className="auth-page">
      <button className="back" onClick={onBack}>← Back</button>
      <div className="auth-card worker-picker">
        <img className="brand-logo auth-logo" src="/logo.png" alt="FuelTrack" />
        <p className="eyebrow">WORKER MODE</p>
        <h1>Select your profile</h1>
        <p className="muted">Choose your profile and enter your 4-digit PIN to unlock your dashboard.</p>
        {loading && <div className="empty compact-empty"><div className="spinner" />Loading workers…</div>}
        {!loading && error && <div className="error">{error}</div>}
        {!loading && !error && workers.length === 0 && <div className="empty compact-empty">No workers have been added yet.</div>}
        {!loading && !error && workers.length > 0 && <div className="worker-cards">
          {workers.map((worker) => {
            const profile: WorkerLoginProfile = {
              name: String(worker.workerName ?? 'Unnamed worker'),
              workerId: String(worker.workerId ?? worker.id),
              loginEmail: String(worker.loginEmail ?? workerLoginEmail(String(worker.workerId ?? worker.id))),
              loginReady: Boolean(worker.loginReady),
              pinReady: Boolean(worker.pinReady),
              pinAuthMode: String(worker.pinAuthMode ?? 'legacy')
            }
            return <button type="button" className="login-card worker-card" key={worker.id} onClick={() => {
              setSelectedWorker(profile)
              setPin('')
              setLegacyPassword('')
              setLegacyPasswordRequired(false)
              setLoginError('')
            }}>
              <span className="login-icon orange"><UserRound /></span>
              <span><strong>{profile.name}</strong></span>
              <ChevronRight />
            </button>
          })}
        </div>}
      </div>
      {selectedWorker && <div className="dialog-backdrop">
        {!selectedWorker.loginReady
          ? <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="worker-login-unconfigured">
            <h2 id="worker-login-unconfigured">Worker login not configured</h2>
            <p>Ask the Owner to set up Firebase Authentication for {selectedWorker.name} in Workers.</p>
            <div className="confirm-actions"><button type="button" className="secondary" onClick={() => setSelectedWorker(null)}>Back</button></div>
          </section>
          : !selectedWorker.pinReady
            ? <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="worker-pin-unset">
              <h2 id="worker-pin-unset">PIN not set</h2>
              <p className="error">PIN not set. Please ask the Owner to set your 4-digit PIN.</p>
              <div className="confirm-actions"><button type="button" className="secondary" onClick={() => setSelectedWorker(null)}>Back</button></div>
            </section>
            : <form className="confirm-dialog worker-login-dialog" role="dialog" aria-modal="true" aria-labelledby="worker-login-heading" onSubmit={(event) => { void login(event) }}>
              <h2 id="worker-login-heading">Enter 4-Digit PIN for {selectedWorker.name}</h2>
              <label>4-Digit PIN
                <input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4}
                  autoComplete="current-password" required value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} />
              </label>
              {legacyPasswordRequired && <>
                <p className="muted">One-time migration: enter the Firebase password previously set for this worker.</p>
                <label>Existing Firebase Password
                  <input type="password" autoComplete="current-password" required value={legacyPassword}
                    onChange={(event) => setLegacyPassword(event.target.value)} />
                </label>
              </>}
              {loginError && <div className="error">{loginError}</div>}
              <div className="confirm-actions">
                <button type="button" className="secondary" onClick={() => setSelectedWorker(null)}>Cancel</button>
                <button type="submit" className="primary" disabled={loggingIn || pin.length !== 4 || (legacyPasswordRequired && !legacyPassword)}>
                  {loggingIn ? 'Unlocking…' : 'Unlock'}
                </button>
              </div>
            </form>}
      </div>}
    </main>
  )
}

function WorkerPinGate({ worker, pinHash, pinAuthMode, onUnlock, onExit }: {
  worker: ActiveWorker
  pinHash: string
  pinAuthMode: string
  onUnlock: (pin: string, legacyPassword?: string) => Promise<void>
  onExit: () => void
}) {
  const [pin, setPin] = useState('')
  const [legacyPassword, setLegacyPassword] = useState('')
  const [legacyPasswordRequired, setLegacyPasswordRequired] = useState(false)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  const unlock = async (event: FormEvent) => {
    event.preventDefault()
    if (!/^\d{4}$/.test(pin)) {
      setError('Enter your 4-digit PIN.')
      return
    }
    setChecking(true)
    setError('')
    try {
      const enteredHash = await hashWorkerPin(pin)
      if (enteredHash !== pinHash) {
        setPin('')
        setError('Incorrect 4-Digit PIN')
        return
      }
      await onUnlock(pin, legacyPasswordRequired ? legacyPassword : undefined)
    } catch (e: unknown) {
      if (e instanceof LegacyWorkerPasswordRequired) {
        setLegacyPasswordRequired(true)
        setError('Enter the existing Firebase password once to migrate this worker to PIN sign-in.')
      } else {
        setError(errorMessage(e))
      }
    } finally {
      setChecking(false)
    }
  }

  if (!pinHash) {
    return (
      <main className="auth-page">
        <section className="auth-card worker-pin-card">
          <img className="brand-logo auth-logo" src="/logo.png" alt="FuelTrack" />
          <p className="eyebrow">WORKER PIN LOCK</p>
          <h1>PIN not set</h1>
          <p className="error">PIN not set. Please ask the Owner to set your 4-digit PIN.</p>
          <button className="primary" type="button" onClick={onExit}>Sign out</button>
        </section>
      </main>
    )
  }

  return (
    <main className="auth-page">
      <form className="auth-card worker-pin-card" onSubmit={(event) => { void unlock(event) }}>
        <img className="brand-logo auth-logo" src="/logo.png" alt="FuelTrack" />
        <p className="eyebrow">WORKER PIN LOCK</p>
        <h1>Enter 4-Digit PIN for {worker.name}</h1>
        <p className="muted">Your Firebase account is signed in. Enter your PIN to open your worker dashboard.</p>
        <label>4-Digit PIN
          <input required type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4}
            autoComplete="current-password" value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} />
        </label>
        {pinAuthMode !== 'pin-derived-v1' && legacyPasswordRequired && <>
          <p className="muted">One-time migration: enter the Firebase password previously set for this worker.</p>
          <label>Existing Firebase Password
            <input type="password" autoComplete="current-password" required value={legacyPassword}
              onChange={(event) => setLegacyPassword(event.target.value)} />
          </label>
        </>}
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit" disabled={checking || pin.length !== 4 || (legacyPasswordRequired && !legacyPassword)}>
          {checking ? 'Checking…' : 'Unlock'}
        </button>
        <button className="secondary worker-pin-exit" type="button" onClick={onExit}>Sign out</button>
      </form>
    </main>
  )
}

function AppShell({ role, activeWorker, onExit, onLogout, sessionError }: {
  role: Role
  activeWorker: ActiveWorker | null
  onExit: () => void
  onLogout: () => void
  sessionError: string
}) {
  const nav = role === 'WORKER' ? workerNav : ownerNav
  const bottomNav = role === 'WORKER' ? workerBottomNav : ownerBottomNav
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const pageTitle = nav.find(([, path]) => path === location.pathname)?.[0]
    ?? (location.pathname === '/payment' ? 'Paytm' : role === 'WORKER' ? 'Home' : 'Dashboard')
  const sessionLabel = role === 'WORKER' && activeWorker
    ? `${activeWorker.name} · ${activeWorker.workerId}`
    : 'Owner'

  useEffect(() => {
    if (!drawerOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [drawerOpen])

  return (
    <div className={role === 'WORKER' ? 'app-shell app-shell-worker' : 'app-shell app-shell-owner'}>
      <header className="session-bar">
        <button type="button" className="mobile-menu-button" aria-label="Open navigation menu"
          aria-expanded={drawerOpen} aria-controls="mobile-navigation-drawer" onClick={() => setDrawerOpen(true)}>
          <MenuIcon />
        </button>
        <div className="header-brand">
          <img className="brand-logo header-logo" src="/logo.png" alt="FuelTrack" />
          <span className="header-page-title">{pageTitle}</span>
        </div>
        <div className="session-actions">
          <span className="session-user-badge" title={sessionLabel}>{sessionLabel}</span>
          <button className="secondary compact header-exit-button" onClick={onExit}>Exit</button>
          {role === 'ADMIN' && <button className="secondary compact header-logout-button" onClick={onLogout}>Logout</button>}
        </div>
      </header>
      <aside className="left-sidebar">
        <nav className="sidebar-nav" aria-label="Main navigation">
          {nav.map(([label, path, Icon]) =>
            <NavLink key={path} to={path} end={path === '/'} title={label}
              className={({ isActive }) => isActive ? 'sidebar-link active' : 'sidebar-link'}>
              <Icon />
              <span>{label}</span>
            </NavLink>
          )}
        </nav>
      </aside>
      {drawerOpen && <div className="mobile-drawer-backdrop" onClick={() => setDrawerOpen(false)}>
        <aside id="mobile-navigation-drawer" className="mobile-navigation-drawer" aria-label="Navigation drawer"
          onClick={(event) => event.stopPropagation()}>
          <div className="mobile-drawer-header">
            <img className="brand-logo drawer-logo" src="/logo.png" alt="FuelTrack" />
            <span>{role === 'WORKER' ? 'Worker menu' : 'Owner menu'}</span>
            <button type="button" className="icon-button" aria-label="Close navigation menu" onClick={() => setDrawerOpen(false)}>
              <X />
            </button>
          </div>
          <nav className="drawer-nav" aria-label="All modules">
            {nav.map(([label, path, Icon]) =>
              <NavLink key={path} to={path} end={path === '/'} onClick={() => setDrawerOpen(false)}
                className={({ isActive }) => isActive ? 'drawer-link active' : 'drawer-link'}>
                <Icon /><span>{label}</span>
              </NavLink>
            )}
          </nav>
        </aside>
      </div>}
      <main className="content">
        {sessionError && <div className="error">{sessionError}</div>}
        <Routes>
          <Route path="/" element={<Dashboard role={role} activeWorker={activeWorker} />} />
          <Route path="/workers" element={<WorkersManagement />} />
          <Route path="/lorries" element={<LorryManagement />} />
          <Route path="/bunk" element={<BunkDetails />} />
          <Route path="/fuel-price" element={<FuelPriceManagement />} />
          <Route path="/pumps" element={<GenericModule title="Pumps" collectionName="pumps" fields={['Pump Name', 'Fuel Type', 'Status']} role={role} activeWorker={activeWorker} />} />
          <Route path="/approvals" element={<OwnerApprovals />} />
          <Route path="/expenses" element={<GenericModule title="Expenses" collectionName="expenses" fields={['Category', 'Amount']} role={role} activeWorker={activeWorker} />} />
          <Route path="/duty" element={<GenericModule title="Duty Payments" collectionName="duty_payments" fields={['Person Name', 'Amount']} role={role} activeWorker={activeWorker} />} />
          <Route path="/reports" element={<GenericModule title="Reports" collectionName="audit_logs" fields={['Report Type', 'Date From', 'Date To']} role={role} activeWorker={activeWorker} />} />
          <Route path="/notifications" element={<GenericModule title="Notifications" collectionName="notifications" fields={['Title', 'Message', 'Read Status']} role={role} activeWorker={activeWorker} />} />
          <Route path="/settings" element={<GenericModule title="Settings" collectionName="settings" fields={['Setting', 'Value']} role={role} activeWorker={activeWorker} />} />
          <Route path="/tanker" element={<TankerEntry role={role} activeWorker={activeWorker} />} />
          <Route path="/oil-sales" element={<WorkerOilSales role={role} activeWorker={activeWorker} />} />
          <Route path="/water-sales" element={<GenericModule title="Distilled Water Sales" collectionName="distilled_water_sales" fields={['Product Name', 'Number of Bottles Sold', 'Bottle Price']} role={role} activeWorker={activeWorker} />} />
          <Route path="/pump-reading" element={<PumpReading role={role} activeWorker={activeWorker} />} />
          <Route path="/cash" element={<Cash role={role} activeWorker={activeWorker} />} />
          <Route path="/paytm" element={<WorkerPayment activeWorker={activeWorker} />} />
          <Route path="/payment" element={<WorkerPayment activeWorker={activeWorker} />} />
          <Route path="/outstanding" element={<WorkerOutstanding activeWorker={activeWorker} />} />
          <Route path="/shift-summary" element={<ShiftSummary role={role} activeWorker={activeWorker} />} />
        </Routes>
      </main>
      <nav className="bottom-tab-bar" aria-label="Quick navigation">
        {bottomNav.map(([label, path, Icon]) =>
          <NavLink key={path} to={path} end={path === '/'} onClick={() => setDrawerOpen(false)}
            className={({ isActive }) => isActive ? 'bottom-tab active' : 'bottom-tab'}>
            <Icon /><span>{label}</span>
          </NavLink>
        )}
        {role === 'WORKER' && <button type="button" className={drawerOpen ? 'bottom-tab active' : 'bottom-tab'}
          onClick={() => setDrawerOpen(true)} aria-label="More navigation options">
          <MenuIcon /><span>More</span>
        </button>}
      </nav>
    </div>
  )
}

export default function App() {
  const [role, setRole] = useState<Role | null>(null)
  const [activeWorker, setActiveWorker] = useState<ActiveWorker | null>(null)
  const [pendingWorker, setPendingWorker] = useState<ActiveWorker | null>(null)
  const [pendingWorkerPinHash, setPendingWorkerPinHash] = useState('')
  const [pendingWorkerPinAuthMode, setPendingWorkerPinAuthMode] = useState('legacy')
  const [loginOpen, setLoginOpen] = useState(false)
  const [workerPickerOpen, setWorkerPickerOpen] = useState(false)
  const [showLanding, setShowLanding] = useState(true)
  const [accessError, setAccessError] = useState('')
  const [authReady, setAuthReady] = useState(!auth || sessionStorage.getItem(ownerSessionUnlockedKey) !== 'true')
  const ownerLoginInProgress = useRef(false)
  const workerLoginInProgress = useRef(false)
  const workerPinValidatedUid = useRef('')

  useEffect(() => {
    const firebaseAuth = auth
    const firestore = db
    if (!firebaseAuth) {
      setAuthReady(true)
      return
    }
    let active = true
    let validationId = 0
    let unsubscribe: (() => void) | null = null
    const subscribeToAuth = () => {
      if (!active) return
      if (!firestore) {
        setAuthReady(true)
        return
      }
      unsubscribe = firebaseAuth.onAuthStateChanged((user) => {
      const currentValidation = ++validationId
      if (user && (ownerLoginInProgress.current || workerLoginInProgress.current ||
        workerPinValidatedUid.current === user.uid)) {
        if (active && currentValidation === validationId) setAuthReady(true)
        return
      }
      void (async () => {
        if (!user || user.isAnonymous) {
          if (active && currentValidation === validationId) {
            workerPinValidatedUid.current = ''
            setRole(null)
            setActiveWorker(null)
            setPendingWorker(null)
            setPendingWorkerPinHash('')
            setPendingWorkerPinAuthMode('legacy')
            setShowLanding(true)
            setAuthReady(true)
          }
          return
        }
        try {
          const profile = await getDoc(doc(firestore, 'users', user.uid))
          const userData = profile.exists() ? profile.data() : null
          const userRole = userData?.role
          if (userRole === 'WORKER') {
            const workerId = String(userData?.workerId ?? '')
            const workerName = String(userData?.workerName ?? '')
            if (!workerId || !workerName || userData?.active !== true || user.email !== workerLoginEmail(workerId)) {
              throw new Error('This Firebase account is not configured for Worker access.')
            }
            const profiles = await listRecords('worker_profiles', { workerId })
            const workerProfile = profiles.find((item) => String(item.authUid ?? '') === user.uid)
            if (!workerProfile || workerProfileStatus(workerProfile) !== 'Active') {
              throw new Error('This worker profile is inactive or not linked to this Firebase account.')
            }
            if (active && currentValidation === validationId) {
              setRole(null)
              setActiveWorker(null)
              setPendingWorker({ name: workerProfileName(workerProfile), workerId })
              setPendingWorkerPinHash(String(workerProfile.pinHash ?? ''))
              setPendingWorkerPinAuthMode(String(workerProfile.pinAuthMode ?? 'legacy'))
              setShowLanding(false)
              setWorkerPickerOpen(false)
              setAccessError('')
            }
            return
          }
          if (userRole !== 'OWNER' && userRole !== 'ADMIN') {
            await logout()
            if (active && currentValidation === validationId) {
              workerPinValidatedUid.current = ''
              setRole(null)
              setShowLanding(true)
              setAccessError('Your Firebase account is not authorized for the Owner Dashboard.')
            }
            return
          }
          if (sessionStorage.getItem(ownerSessionUnlockedKey) !== 'true') {
            await logout()
            if (active && currentValidation === validationId) {
              workerPinValidatedUid.current = ''
              setRole(null)
              setActiveWorker(null)
              setPendingWorker(null)
              setPendingWorkerPinHash('')
              setPendingWorkerPinAuthMode('legacy')
              setShowLanding(true)
              setAccessError('')
            }
            return
          }
          if (active && currentValidation === validationId) {
            workerPinValidatedUid.current = ''
            setRole('ADMIN')
            setActiveWorker(null)
            setPendingWorker(null)
            setPendingWorkerPinHash('')
            setPendingWorkerPinAuthMode('legacy')
            setShowLanding(false)
            setAccessError('')
          }
        } catch (error: unknown) {
          let logoutFailure = ''
          try {
            await logout()
          } catch (logoutError: unknown) {
            logoutFailure = ` Sign out failed: ${errorMessage(logoutError)}`
          }
          if (active && currentValidation === validationId) {
            setRole(null)
            setActiveWorker(null)
            setPendingWorker(null)
            setPendingWorkerPinHash('')
            setPendingWorkerPinAuthMode('legacy')
            setShowLanding(true)
            setAccessError(`Could not verify the signed-in account: ${errorMessage(error)}${logoutFailure}`)
          }
        } finally {
          if (active && currentValidation === validationId) setAuthReady(true)
        }
      })()
      })
    }

    if (sessionStorage.getItem(ownerSessionUnlockedKey) !== 'true') {
      void logout().catch((error: unknown) => {
        if (active) setAccessError(`Could not clear the previous sign-in: ${errorMessage(error)}`)
      }).finally(() => {
        if (active) {
          setRole(null)
          setActiveWorker(null)
          setPendingWorker(null)
          setPendingWorkerPinHash('')
          setPendingWorkerPinAuthMode('legacy')
          setShowLanding(true)
          setAuthReady(true)
          subscribeToAuth()
        }
      })
    } else {
      subscribeToAuth()
    }

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  const enterWorker = () => {
    setAccessError('')
    setShowLanding(false)
    setWorkerPickerOpen(true)
  }

  const loginWorker = async (worker: WorkerLoginProfile, pin: string, legacyPassword?: string) => {
    if (!auth || !db) throw new Error('Firebase is not configured')
    const enteredPinHash = await hashWorkerPin(pin)
    const derivedPassword = workerAuthPassword(pin)
    const legacyMode = worker.pinAuthMode !== 'pin-derived-v1'
    workerLoginInProgress.current = true
    let credentialUser: User | null = null
    let authenticatedPassword = derivedPassword
    try {
      let credential: UserCredential
      try {
        credential = await signInWithEmailAndPassword(auth, workerLoginEmail(worker.workerId), derivedPassword)
      } catch {
        if (!legacyMode) throw new Error('Incorrect 4-Digit PIN')
        if (!legacyPassword) throw new LegacyWorkerPasswordRequired()
        try {
          authenticatedPassword = legacyPassword
          credential = await signInWithEmailAndPassword(auth, workerLoginEmail(worker.workerId), legacyPassword)
        } catch {
          throw new Error('Incorrect Firebase password. Please try again.')
        }
      }
      credentialUser = credential.user
      const userProfile = await getDoc(doc(db, 'users', credential.user.uid))
      const userData = userProfile.exists() ? userProfile.data() : null
      if (userData?.role !== 'WORKER' || userData.workerId !== worker.workerId || userData.active !== true) {
        throw new Error('This Firebase account is not configured for the selected worker.')
      }
      const profiles = await listRecords('worker_profiles', { workerId: worker.workerId })
      const profile = profiles.find((item) => String(item.authUid ?? '') === credential.user.uid)
      if (!profile || workerProfileStatus(profile) !== 'Active') {
        throw new Error('This worker profile is inactive or not linked to this Firebase account.')
      }
      const pinHash = String(profile.pinHash ?? '')
      if (!pinHash) throw new Error('PIN not set. Please ask the Owner to set your 4-digit PIN.')
      if (pinHash !== enteredPinHash) throw new Error('Incorrect 4-Digit PIN')
      if (profile.pinAuthMode !== 'pin-derived-v1') {
        try {
          await updatePassword(credential.user, derivedPassword)
          const migrationBatch = writeBatch(db)
          migrationBatch.update(doc(db, 'worker_profiles', profile.id), {
            pinAuthMode: 'pin-derived-v1',
            updatedAt: serverTimestamp()
          })
          migrationBatch.update(doc(db, 'worker_directory', worker.workerId), {
            pinAuthMode: 'pin-derived-v1',
            updatedAt: serverTimestamp()
          })
          await migrationBatch.commit()
        } catch (migrationError: unknown) {
          try {
            await updatePassword(credential.user, authenticatedPassword)
          } catch (rollbackError: unknown) {
            throw new Error(`${errorMessage(migrationError)} Firebase Auth password rollback failed: ${errorMessage(rollbackError)}`)
          }
          throw migrationError
        }
      }
      await findInProgressShift(worker.workerId)
      workerPinValidatedUid.current = credential.user.uid
      setRole('WORKER')
      setActiveWorker({ name: workerProfileName(profile), workerId: worker.workerId })
      setPendingWorker(null)
      setPendingWorkerPinHash('')
      setPendingWorkerPinAuthMode('legacy')
      setWorkerPickerOpen(false)
      setShowLanding(false)
      setAccessError('')
    } catch (error: unknown) {
      let logoutFailure = ''
      try {
        if (credentialUser && auth.currentUser?.uid === credentialUser.uid) await logout()
      } catch (logoutError: unknown) {
        logoutFailure = ` Sign out failed: ${errorMessage(logoutError)}`
      }
      throw new Error(`${errorMessage(error)}${logoutFailure}`)
    } finally {
      workerLoginInProgress.current = false
    }
  }

  const signOutOwner = async () => {
    sessionStorage.removeItem(ownerSessionUnlockedKey)
    workerPinValidatedUid.current = ''
    setRole(null)
    setActiveWorker(null)
    setPendingWorker(null)
    setPendingWorkerPinHash('')
    setPendingWorkerPinAuthMode('legacy')
    setShowLanding(true)
    setLoginOpen(false)
    setWorkerPickerOpen(false)
    setAccessError('')
    try {
      await logout()
    } catch (error: unknown) {
      setAccessError(errorMessage(error))
    }
  }

  if (!firebaseConfigured) return <SetupScreen />
  if (!authReady) return <main className="auth-page"><div className="auth-card"><div className="spinner" />Verifying session…</div></main>
  if (loginOpen) return <OwnerLogin
    onLoginStart={() => { ownerLoginInProgress.current = true }}
    onLoginEnd={() => { ownerLoginInProgress.current = false }}
    onComplete={() => {
    setLoginOpen(false)
    setRole('ADMIN')
    setShowLanding(false)
    setAccessError('')
  }} onBack={() => setLoginOpen(false)} />
  if (pendingWorker) return <WorkerPinGate
    worker={pendingWorker}
    pinHash={pendingWorkerPinHash}
    pinAuthMode={pendingWorkerPinAuthMode}
    onUnlock={async (pin, legacyPassword) => {
      if (!auth || !db) throw new Error('Firebase is not configured')
      if (await hashWorkerPin(pin) !== pendingWorkerPinHash) throw new Error('Incorrect 4-Digit PIN')
      const currentUser = auth.currentUser
      if (!currentUser || currentUser.email !== workerLoginEmail(pendingWorker.workerId)) {
        throw new Error('The authenticated worker session is unavailable.')
      }
      const profiles = await listRecords('worker_profiles', { workerId: pendingWorker.workerId })
      const workerProfile = profiles.find((profile) => String(profile.authUid ?? '') === currentUser.uid)
      if (!workerProfile) throw new Error('This worker profile is not linked to the signed-in Firebase account.')
      if (String(workerProfile.pinHash ?? '') !== await hashWorkerPin(pin)) throw new Error('Incorrect 4-Digit PIN')
      workerLoginInProgress.current = true
      try {
        if (workerProfile.pinAuthMode !== 'pin-derived-v1') {
          let workerUser = currentUser
          let previousPassword = ''
          const nextPassword = workerAuthPassword(pin)
          try {
            await updatePassword(workerUser, nextPassword)
          } catch (error: unknown) {
            const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
            if (code !== 'auth/requires-recent-login') throw error
            if (!legacyPassword) throw new LegacyWorkerPasswordRequired()
            const credential = await signInWithEmailAndPassword(
              auth,
              workerLoginEmail(pendingWorker.workerId),
              legacyPassword
            )
            if (credential.user.uid !== currentUser.uid) throw new Error('The signed-in Firebase account does not match this worker.')
            workerUser = credential.user
            previousPassword = legacyPassword
            await updatePassword(workerUser, nextPassword)
          }
          const migrationBatch = writeBatch(db)
          migrationBatch.update(doc(db, 'worker_profiles', workerProfile.id), {
            pinAuthMode: 'pin-derived-v1',
            updatedAt: serverTimestamp()
          })
          migrationBatch.update(doc(db, 'worker_directory', pendingWorker.workerId), {
            pinAuthMode: 'pin-derived-v1',
            updatedAt: serverTimestamp()
          })
          try {
            await migrationBatch.commit()
          } catch (migrationError: unknown) {
            if (previousPassword) {
              try {
                await updatePassword(workerUser, previousPassword)
              } catch (rollbackError: unknown) {
                throw new Error(`${errorMessage(migrationError)} Firebase Auth password rollback failed: ${errorMessage(rollbackError)}`)
              }
            }
            throw migrationError
          }
        }
        await findInProgressShift(pendingWorker.workerId)
        workerPinValidatedUid.current = auth.currentUser?.uid ?? currentUser.uid
        setActiveWorker(pendingWorker)
        setRole('WORKER')
        setPendingWorker(null)
        setPendingWorkerPinHash('')
        setPendingWorkerPinAuthMode('legacy')
        setShowLanding(false)
      } finally {
        workerLoginInProgress.current = false
      }
    }}
    onExit={() => { void signOutOwner() }}
  />
  if (workerPickerOpen) {
    return <WorkerPicker
      onLogin={loginWorker}
      onBack={() => { setWorkerPickerOpen(false); setShowLanding(true) }}
    />
  }
  if (showLanding) {
    return <Landing
      onOwnerLogin={() => { setAccessError(''); setLoginOpen(true) }}
      onWorker={enterWorker}
      error={accessError}
    />
  }
  if (role) return <BrowserRouter>
    <AppShell role={role} activeWorker={activeWorker} onExit={() => { void signOutOwner() }}
      onLogout={() => { void signOutOwner() }} sessionError={accessError} />
  </BrowserRouter>
  return <Landing onOwnerLogin={() => { setAccessError(''); setLoginOpen(true) }} onWorker={enterWorker} error={accessError} />
}
