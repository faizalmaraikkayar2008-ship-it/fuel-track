import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom'
import {
  Activity, Bell, Calculator, ChevronRight, Droplets, Fuel, Gauge, LayoutDashboard,
  Pencil, Printer, Settings, ShieldCheck, Trash2, Truck, UserRound, Users, WalletCards, Wrench
} from 'lucide-react'
import { collection, deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { auth, db, firebaseConfigured } from './lib/firebase'
import { logout, startOwnerOtp } from './lib/firebase-auth'
import { createRecord, listRecords, subscribeRecords, updateRecord, type FirestoreRecord } from './lib/firestore'
import { cashReconciliation, cashTotal, litres, rupees } from './utils/calculations'

type Role = 'ADMIN' | 'WORKER'
type ActiveWorker = { name: string; workerId: string }
type FuelType = 'Petrol' | 'Diesel' | 'Power Petrol'

const fuelTypes: FuelType[] = ['Petrol', 'Diesel', 'Power Petrol']
const pumpNames = [
  'Petrol Pump 1', 'Petrol Pump 2', 'Petrol Pump 3', 'Petrol Pump 4',
  'Diesel Pump 1', 'Diesel Pump 2', 'Diesel Pump 3', 'Diesel Pump 4',
  'Power Petrol 1', 'Power Petrol 2',
]

const ownerNav = [
  ['Dashboard', '/', LayoutDashboard], ['Workers', '/workers', Users], ['Bunk', '/bunk', Fuel],
  ['Fuel Price', '/fuel-price', Droplets], ['Pumps', '/pumps', Gauge], ['Approvals', '/approvals', ShieldCheck],
  ['Tanker Lorries', '/lorries', Truck],
  ['Expenses', '/expenses', WalletCards], ['Duty Payments', '/duty', Wrench], ['Reports', '/reports', Activity],
  ['Notifications', '/notifications', Bell], ['Settings', '/settings', Settings],
] as const

const workerNav = [
  ['Home', '/', LayoutDashboard], ['Pump Reading', '/pump-reading', Gauge], ['Tanker', '/tanker', Truck],
  ['Expenses', '/expenses', WalletCards], ['Duty Payment', '/duty', Wrench], ['Oil Sales', '/oil-sales', Droplets],
  ['Water Sales', '/water-sales', Droplets], ['Cash', '/cash', Calculator], ['Shift Summary', '/shift-summary', Activity],
] as const

const activityCollections = [
  ['Pump Reading', 'pump_readings'],
  ['Tanker', 'tanker_entries'],
  ['Expenses', 'expenses'],
  ['Duty Payment', 'duty_payments'],
  ['Oil Sales', 'oil_sales'],
  ['Water Sales', 'distilled_water_sales'],
  ['Cash', 'cash_entries'],
  ['Shift Summary', 'shifts'],
] as const

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function localDateInputValue() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function SetupScreen() {
  return (
    <main className="setup-screen">
      <div className="setup-card">
        <div className="brand-mark"><Fuel size={30} /></div>
        <p className="eyebrow">FUELTRACK CONFIGURATION</p>
        <h1>Connect Firebase</h1>
        <p>Firebase credentials are missing. Add the six <code>VITE_FIREBASE_*</code> values to <code>.env.local</code>, then restart the app.</p>
        <ol>
          <li>Create a Firebase project and register a Web App</li>
          <li>Enable Phone Authentication</li>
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
        <div className="brand"><div className="brand-mark small"><Fuel size={22} /></div><strong>FuelTrack</strong></div>
      </header>
      <section className="welcome">
        <p className="eyebrow">PETROL BUNK MANAGEMENT</p>
        <h1>Welcome to FuelTrack</h1>
        <p className="subtitle">Manage shifts, stock, sales and accounts in one place.</p>
        <div className="login-grid">
          <button className="login-card" onClick={onOwnerLogin}>
            <span className="login-icon navy"><ShieldCheck /></span>
            <span><strong>Owner Login</strong><small>Secure mobile OTP</small></span>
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

function OwnerLogin({ onComplete, onBack }: { onComplete: () => void; onBack: () => void }) {
  const [mobile, setMobile] = useState('')
  const [country, setCountry] = useState('+91')
  const [otp, setOtp] = useState('')
  const [confirmation, setConfirmation] = useState<Awaited<ReturnType<typeof startOwnerOtp>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const sendOtp = async () => {
    setError('')
    setLoading(true)
    try {
      const result = await startOwnerOtp(mobile.replace(/\D/g, ''), country, 'recaptcha-container')
      setConfirmation(result)
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const verifyOtp = async () => {
    if (!confirmation) return
    setLoading(true)
    setError('')
    try {
      await confirmation.confirm(otp)
      onComplete()
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="auth-page">
      <div id="recaptcha-container" />
      <button className="back" onClick={onBack}>← Back</button>
      <div className="auth-card">
        <div className="brand-mark"><ShieldCheck /></div>
        <p className="eyebrow">ADMIN ACCOUNT</p>
        <h1>Owner Login</h1>
        <p className="muted">Verify your registered owner mobile number.</p>
        <label>Country Code
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            <option>+91</option><option>+1</option><option>+971</option><option>+44</option>
          </select>
        </label>
        <label>Mobile Number
          <input inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" />
        </label>
        {confirmation && <label>OTP Code
          <input inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit OTP" />
        </label>}
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={loading} onClick={confirmation ? verifyOtp : sendOtp}>
          {loading ? 'Please wait…' : confirmation ? 'Verify OTP' : 'Send OTP'}
        </button>
      </div>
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

function WorkersManagement() {
  const [workers, setWorkers] = useState<FirestoreRecord[]>([])
  const [editing, setEditing] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const fields = ['Worker Name', 'Mobile Number', 'Worker ID', 'Status']

  const refresh = useCallback(async () => {
    setWorkers(await listRecords('worker_profiles'))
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
      'Worker Name': String(worker['Worker Name'] ?? worker.workerName ?? worker.name ?? ''),
      'Mobile Number': String(worker['Mobile Number'] ?? worker.mobile ?? worker.phoneNumber ?? ''),
      'Worker ID': String(worker['Worker ID'] ?? worker.workerId ?? ''),
      Status: String(worker.Status ?? worker.status ?? 'Active')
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
    try {
      const record: Record<string, unknown> = {
        'Worker Name': values['Worker Name'].trim(),
        'Mobile Number': values['Mobile Number'].trim(),
        'Worker ID': values['Worker ID'].trim(),
        Status: values.Status
      }
      if (editing) {
        if ('name' in editing) record.name = record['Worker Name']
        if ('workerName' in editing) record.workerName = record['Worker Name']
        if ('mobile' in editing) record.mobile = record['Mobile Number']
        if ('phoneNumber' in editing) record.phoneNumber = record['Mobile Number']
        if ('workerId' in editing) record.workerId = record['Worker ID']
        if ('status' in editing) record.status = record.Status
        await updateRecord('worker_profiles', editing.id, record)
      } else {
        await createRecord('worker_profiles', record)
      }
      await refresh()
      setOpen(false)
      setEditing(null)
      setValues({})
      setSuccess(editing ? 'Worker updated.' : 'Worker added.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (worker: FirestoreRecord) => {
    const name = String(worker['Worker Name'] ?? worker.workerName ?? worker.name ?? 'this worker')
    if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      await deleteDoc(doc(db, 'worker_profiles', worker.id))
      await refresh()
      setSuccess(`${name} deleted.`)
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Workers</h1></div>
        <button className="primary compact" onClick={() => {
          setEditing(null)
          setValues({ Status: 'Active' })
          setOpen(true)
          setError('')
          setSuccess('')
        }}>+ Add Worker</button>
      </div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {open && <form className="form-card" onSubmit={(event) => { void save(event) }}>
        {fields.map((field) => <label key={field}>{field}
          <input required value={values[field] ?? ''} onChange={(event) => setValues({ ...values, [field]: event.target.value })} />
        </label>)}
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button className="primary compact" disabled={saving}>{saving ? 'Saving…' : editing ? 'Update Worker' : 'Save Worker'}</button>
        </div>
      </form>}
      {loading ? <div className="empty"><div className="spinner" />Loading workers…</div> :
        workers.length === 0 ? <div className="empty"><h3>No workers yet</h3><p>Add a worker profile to enable direct worker selection.</p></div> :
        <div className="record-list">{workers.map((worker) => <article className="record worker-record" key={worker.id}>
          <div><small>Worker Name</small><strong>{String(worker['Worker Name'] ?? worker.workerName ?? worker.name ?? '—')}</strong></div>
          <div><small>Mobile Number</small><strong>{String(worker['Mobile Number'] ?? worker.mobile ?? worker.phoneNumber ?? '—')}</strong></div>
          <div><small>Worker ID</small><strong>{String(worker['Worker ID'] ?? worker.workerId ?? worker.id)}</strong></div>
          <div><small>Status</small><strong>{String(worker.Status ?? worker.status ?? '—')}</strong></div>
          <div className="record-actions"><button type="button" className="secondary compact" onClick={() => beginEdit(worker)}><Pencil size={16} /> Edit</button>
            <button type="button" className="secondary compact danger-action" onClick={() => { void remove(worker) }}><Trash2 size={16} /> Delete</button></div>
        </article>)}</div>}
    </section>
  )
}

function LorryManagement() {
  const [lorries, setLorries] = useState<FirestoreRecord[]>([])
  const [editing, setEditing] = useState<FirestoreRecord | null>(null)
  const [values, setValues] = useState({ lorryName: '', lorryNumber: '' })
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
    setValues({
      lorryName: String(lorry.lorryName ?? lorry.name ?? ''),
      lorryNumber: String(lorry.lorryNumber ?? lorry.number ?? '')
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
    try {
      const record = { lorryName: values.lorryName.trim(), lorryNumber: values.lorryNumber.trim() }
      if (editing) await updateRecord('company_lorries', editing.id, record)
      else await createRecord('company_lorries', record)
      await refresh()
      setOpen(false)
      setEditing(null)
      setValues({ lorryName: '', lorryNumber: '' })
      setSuccess(editing ? 'Tanker lorry updated.' : 'Tanker lorry added.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (lorry: FirestoreRecord) => {
    const name = String(lorry.lorryName ?? lorry.name ?? lorry.lorryNumber ?? 'this lorry')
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
      <div className="page-head"><div><p className="eyebrow">OWNER DASHBOARD</p><h1>Tanker Lorries</h1></div>
        <button className="primary compact" onClick={() => {
          setEditing(null)
          setValues({ lorryName: '', lorryNumber: '' })
          setOpen(true)
          setError('')
          setSuccess('')
        }}>+ Add Lorry</button>
      </div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      {open && <form className="form-card" onSubmit={(event) => { void save(event) }}>
        <label>Lorry Name<input required value={values.lorryName} onChange={(event) => setValues({ ...values, lorryName: event.target.value })} /></label>
        <label>Lorry Number<input required value={values.lorryNumber} onChange={(event) => setValues({ ...values, lorryNumber: event.target.value })} /></label>
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button className="primary compact" disabled={saving}>{saving ? 'Saving…' : editing ? 'Update Lorry' : 'Save Lorry'}</button>
        </div>
      </form>}
      {loading ? <div className="empty"><div className="spinner" />Loading tanker lorries…</div> :
        lorries.length === 0 ? <div className="empty"><h3>No tanker lorries saved</h3></div> :
        <div className="record-list">{lorries.map((lorry) => <article className="record" key={lorry.id}>
          <div><small>Lorry Name</small><strong>{String(lorry.lorryName ?? lorry.name ?? '—')}</strong></div>
          <div><small>Lorry Number</small><strong>{String(lorry.lorryNumber ?? lorry.number ?? '—')}</strong></div>
          <div className="record-actions"><button type="button" className="secondary compact" onClick={() => beginEdit(lorry)}><Pencil size={16} /> Edit</button>
            <button type="button" className="secondary compact danger-action" onClick={() => { void remove(lorry) }}><Trash2 size={16} /> Delete</button></div>
        </article>)}</div>}
    </section>
  )
}

function workerRecordFilter(activeWorker: ActiveWorker | null) {
  if (!activeWorker) return undefined
  return {
    workerId: activeWorker.workerId,
    workerName: activeWorker.name,
    ...(auth?.currentUser ? { uid: auth.currentUser.uid } : {})
  }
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
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)

  const fetchRecords = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The approved worker session is unavailable')
    return listRecords(collectionName, workerFilter)
  }, [collectionName, role, activeWorker])

  useEffect(() => {
    let active = true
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
      const recordValues: Record<string, unknown> = { ...values }
      if (collectionName === 'fuel_prices') {
        recordValues.Price = Number(values.Price)
      } else if (collectionName === 'expenses') {
        recordValues.Amount = Number(values.Amount)
      } else if (collectionName === 'duty_payments') {
        recordValues.Amount = Number(values.Amount)
      } else if (collectionName === 'oil_sales') {
        recordValues['Quantity Sold'] = Number(values['Quantity Sold'])
        recordValues['Price Per Litre'] = Number(values['Price Per Litre'])
        recordValues['Total Amount'] = Number(values['Quantity Sold']) * Number(values['Price Per Litre'])
      } else if (collectionName === 'distilled_water_sales') {
        recordValues['Number of Cases'] = Number(values['Number of Cases'])
        recordValues['Number of Bottles'] = Number(values['Number of Bottles'])
        recordValues['Bottles Per Case'] = Number(values['Bottles Per Case'])
        recordValues['Bottle Price'] = Number(values['Bottle Price'])
        recordValues['Total Amount'] = (
          Number(values['Number of Cases']) * Number(values['Bottles Per Case']) +
          Number(values['Number of Bottles'])
        ) * Number(values['Bottle Price'])
      }
      await createRecord(collectionName, {
        ...recordValues,
        status: 'active',
        ...activeWorkerIdentity(role, activeWorker)
      })
      setValues({})
      setOpen(false)
      setRecords(await fetchRecords())
      setSuccess('Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">FUELTRACK</p><h1>{title}</h1></div><button className="primary compact" onClick={() => {
        setValues(collectionName === 'fuel_prices'
          ? { 'Effective Date': localDateInputValue() }
          : collectionName === 'expenses' ? { Date: localDateInputValue() } : {})
        setError('')
        setSuccess('')
        setOpen(true)
      }}>+ Add New</button></div>
      {open && <form className="form-card" onSubmit={save}>
        {fields.map((field) => <label key={field}>{field}
          {collectionName === 'fuel_prices' && field === 'Fuel Type'
            ? <select required value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })}>
              <option value="">Select fuel type</option>
              {fuelTypes.map((fuelType) => <option key={fuelType} value={fuelType}>{fuelType}</option>)}
            </select>
            : collectionName === 'fuel_prices' && field === 'Effective Date'
              ? <input required type="date" value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })} />
              : collectionName === 'fuel_prices' && field === 'Price'
                ? <input required type="number" min="0" step="0.01" value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })} />
                : collectionName === 'duty_payments' && field === 'Payment Method'
                  ? <select required value={values[field] || ''} onChange={(e) => setValues({ ...values, [field]: e.target.value })}>
                    <option value="">Select payment method</option>
                    {['Cash', 'GPay / UPI', 'Card', 'Bank Transfer'].map((method) => <option key={method}>{method}</option>)}
                  </select>
                  : <input
                    required={!(
                      (collectionName === 'expenses' && field === 'Description') ||
                      (collectionName === 'duty_payments' && field === 'Work Description') ||
                      (collectionName === 'oil_sales' && field === 'Brand')
                    )}
                    type={
                      (collectionName === 'expenses' && field === 'Date') ||
                      (collectionName === 'fuel_prices' && field === 'Effective Date')
                        ? 'date'
                        : ['Amount', 'Quantity Sold', 'Price Per Litre', 'Number of Cases', 'Number of Bottles', 'Bottles Per Case', 'Bottle Price'].includes(field) ? 'number' : 'text'
                    }
                    min={field === 'Quantity Sold' ? '0.001' : field === 'Bottles Per Case' ? '1' : ['Amount', 'Price Per Litre', 'Bottle Price', 'Number of Cases', 'Number of Bottles'].includes(field) ? '0' : undefined}
                    max={field === 'Bottles Per Case' ? '100' : undefined}
                    step={['Amount', 'Price Per Litre', 'Bottle Price'].includes(field) ? '0.01' : field === 'Quantity Sold' ? '0.001' : ['Number of Cases', 'Number of Bottles', 'Bottles Per Case'].includes(field) ? '1' : undefined}
                    value={values[field] || ''}
                    onChange={(e) => setValues({ ...values, [field]: e.target.value })}
                  />}
        </label>)}
        {collectionName === 'oil_sales' && <div className="calculation"><div><span>Total Amount</span><strong>₹{(Number(values['Quantity Sold'] || 0) * Number(values['Price Per Litre'] || 0)).toFixed(2)}</strong></div></div>}
        {collectionName === 'distilled_water_sales' && <div className="calculation"><div><span>Total Amount</span><strong>₹{((Number(values['Number of Cases'] || 0) * Number(values['Bottles Per Case'] || 0) + Number(values['Number of Bottles'] || 0)) * Number(values['Bottle Price'] || 0)).toFixed(2)}</strong></div></div>}
        {error && <div className="error">{error}</div>}
        <div className="form-actions"><button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button><button className="primary">Save</button></div>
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
        </article>)}</div>}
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

function recordNumber(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key]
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

function recordDateLabel(record: FirestoreRecord, ...keys: string[]) {
  const value = keys.map((key) => record[key]).find((item) => item !== undefined && item !== null)
  const milliseconds = timestampValue(value)
  return milliseconds ? new Date(milliseconds).toLocaleString() : '—'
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
  waterSales: FirestoreRecord[]
  tankerEntries: FirestoreRecord[]
  expenses: FirestoreRecord[]
  dutyPayments: FirestoreRecord[]
  cashEntries: FirestoreRecord[]
  totals: {
    pumpSales: number
    pumpLitres: number
    oilSales: number
    waterSales: number
    tankerAmount: number
    expenses: number
    dutyPayments: number
    cashCounted: number
    totalSales: number
    expectedCash: number
  }
}

function createShiftReport(records: {
  pumpReadings: FirestoreRecord[]
  oilSales: FirestoreRecord[]
  waterSales: FirestoreRecord[]
  tankerEntries: FirestoreRecord[]
  expenses: FirestoreRecord[]
  dutyPayments: FirestoreRecord[]
  cashEntries: FirestoreRecord[]
}): ShiftReportSnapshot {
  const sortedCash = [...records.cashEntries].sort((a, b) =>
    timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)
  )
  const pumpSales = records.pumpReadings.reduce((sum, record) => sum + recordAmount(record), 0)
  const oilSales = records.oilSales.reduce((sum, record) => sum + recordAmount(record), 0)
  const waterSales = records.waterSales.reduce((sum, record) => sum + recordAmount(record), 0)
  const expenses = records.expenses.reduce((sum, record) => sum + recordAmount(record), 0)
  const dutyPayments = records.dutyPayments.reduce((sum, record) => sum + recordAmount(record), 0)
  const totalSales = rupees(pumpSales + oilSales + waterSales)
  const expectedCash = rupees(totalSales - (expenses + dutyPayments))
  const latestCash = sortedCash[0]
  return {
    ...records,
    cashEntries: sortedCash,
    totals: {
      pumpSales: rupees(pumpSales),
      pumpLitres: records.pumpReadings.reduce((sum, record) => sum + recordNumber(record, 'netLitres', 'litres', 'Litres'), 0),
      oilSales: rupees(oilSales),
      waterSales: rupees(waterSales),
      tankerAmount: rupees(records.tankerEntries.reduce((sum, record) => sum + recordAmount(record), 0)),
      expenses: rupees(expenses),
      dutyPayments: rupees(dutyPayments),
      cashCounted: latestCash ? rupees(recordAmount(latestCash)) : 0,
      totalSales,
      expectedCash
    }
  }
}

function reportRows(value: unknown): FirestoreRecord[] {
  return Array.isArray(value) ? value.filter((row): row is FirestoreRecord =>
    typeof row === 'object' && row !== null && 'id' in row
  ) : []
}

function shiftReportFromApproval(approval: FirestoreRecord): ShiftReportSnapshot {
  const storedTotals = typeof approval.totals === 'object' && approval.totals !== null
    ? approval.totals as Record<string, unknown>
    : approval
  const pumpReadings = reportRows(approval.pumpReadings)
  const oilSales = reportRows(approval.oilSales)
  const waterSales = reportRows(approval.waterSales)
  const tankerEntries = reportRows(approval.tankerEntries)
  const expenses = reportRows(approval.expenses)
  const dutyPayments = reportRows(approval.dutyPayments)
  const cashEntries = reportRows(approval.cashEntries)
  const derived = createShiftReport({ pumpReadings, oilSales, waterSales, tankerEntries, expenses, dutyPayments, cashEntries })
  return {
    ...derived,
    totals: {
      ...derived.totals,
      pumpSales: recordNumber(storedTotals, 'pumpSales', 'pumpSalesTotal') || derived.totals.pumpSales,
      pumpLitres: recordNumber(storedTotals, 'pumpLitres') || derived.totals.pumpLitres,
      oilSales: recordNumber(storedTotals, 'oilSales', 'oilSalesTotal') || derived.totals.oilSales,
      waterSales: recordNumber(storedTotals, 'waterSales', 'waterSalesTotal') || derived.totals.waterSales,
      tankerAmount: recordNumber(storedTotals, 'tankerAmount', 'tankerAmountTotal') || derived.totals.tankerAmount,
      expenses: recordNumber(storedTotals, 'expenses', 'expensesTotal') || derived.totals.expenses,
      dutyPayments: recordNumber(storedTotals, 'dutyPayments', 'dutyPaymentsTotal') || derived.totals.dutyPayments,
      cashCounted: recordNumber(storedTotals, 'cashCounted') || derived.totals.cashCounted,
      totalSales: recordNumber(storedTotals, 'totalSales') || derived.totals.totalSales,
      expectedCash: recordNumber(storedTotals, 'expectedCash') || derived.totals.expectedCash
    }
  }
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

function ShiftReportReceipt({ report, workerName, workerId, shiftId, shiftDate, bunkName, reportId }: {
  report: ShiftReportSnapshot
  workerName: string
  workerId: string
  shiftId: string
  shiftDate: string
  bunkName: string
  reportId: string
}) {
  const totalDeductions = rupees(report.totals.expenses + report.totals.dutyPayments)
  const reconciliation = cashReconciliation(report.totals.cashCounted, report.totals.expectedCash)
  const cashDifferenceLabel = `${reconciliation.status === 'MATCHED'
    ? 'Exact Match'
    : reconciliation.status === 'SHORTAGE' ? 'Shortage' : 'Excess'} · ₹${Math.abs(reconciliation.difference).toFixed(2)}`
  const lineSection = (title: string, lines: string[], subtotal: number, subtotalLabel = title) => (
    <section className="receipt-section">
      <h3>{title}</h3>
      {lines.length === 0 ? <p className="receipt-empty">No entries</p> :
        <ol>{lines.map((line, index) => <li key={`${title}-${index}`}>{line}</li>)}</ol>}
      <div className="receipt-subtotal"><span>Total {subtotalLabel}</span><strong>₹{subtotal.toFixed(2)}</strong></div>
    </section>
  )
  const pumpLines = report.pumpReadings.map((record) =>
    `${String(record.pumpName ?? record.pump ?? 'Pump')} | ${recordNumber(record, 'openingReading', 'opening')} → ${recordNumber(record, 'closingReading', 'closing')} | ${recordNumber(record, 'netLitres', 'litres').toFixed(3)} L × ₹${recordNumber(record, 'fuelPrice', 'ratePerLitre').toFixed(2)} = ₹${recordAmount(record).toFixed(2)}`
  )
  const tankerLines = report.tankerEntries.map((record) =>
    `${String(record.lorryName ?? 'Lorry')}${record.lorryNumber ? ` / ${String(record.lorryNumber)}` : ''} | ${String(record.fuelType ?? '—')} | ${recordNumber(record, 'litres').toFixed(3)} L × ₹${recordNumber(record, 'ratePerLitre', 'fuelPrice').toFixed(2)} = ₹${recordAmount(record).toFixed(2)}`
  )
  const oilLines = report.oilSales.map((record) =>
    `${String(record['Oil Name'] ?? record.itemName ?? 'Oil item')} | ${recordNumber(record, 'Quantity Sold', 'quantity').toFixed(3)} × ₹${recordNumber(record, 'Price Per Litre', 'price').toFixed(2)} = ₹${recordAmount(record).toFixed(2)}`
  )
  const waterLines = report.waterSales.map((record) =>
    `${String(record['Product Name'] ?? record.itemName ?? 'Water item')} | (${recordNumber(record, 'Number of Cases')} cases × ${recordNumber(record, 'Bottles Per Case')} + ${recordNumber(record, 'Number of Bottles')} bottles) × ₹${recordNumber(record, 'Bottle Price', 'price').toFixed(2)} = ₹${recordAmount(record).toFixed(2)}`
  )
  const expenseLines = report.expenses.map((record) =>
    `${String(record.Category ?? record.category ?? 'Expense')} | ${String(record.Description ?? record.description ?? '—')} | ₹${recordAmount(record).toFixed(2)}`
  )
  const dutyLines = report.dutyPayments.map((record) =>
    `${String(record['Person Name'] ?? record.personName ?? 'Duty')} | ${String(record['Payment Method'] ?? record.paymentMethod ?? '—')} | ₹${recordAmount(record).toFixed(2)}`
  )
  const latestCash = report.cashEntries[0]
  const denominations = typeof latestCash?.denominations === 'object' && latestCash.denominations !== null
    ? Object.entries(latestCash.denominations as Record<string, unknown>)
    : []

  return (
    <section className="receipt-content">
      <div className="receipt-header">
        <div><p className="eyebrow">FUELTRACK SHIFT REPORT</p><h2>{bunkName}</h2></div>
        <button type="button" className="secondary compact no-print" onClick={() => printShiftReport(reportId)}><Printer size={16} /> Print Shift Report</button>
      </div>
      <div className="receipt-meta">
        <span><b>Worker</b> {workerName} · {workerId}</span><span><b>Date</b> {shiftDate}</span><span><b>Shift ID</b> {shiftId}</span>
      </div>
      <div className="receipt-sections">
        {lineSection('Pump Sales', pumpLines, report.totals.pumpSales)}
        {lineSection('Tanker Entries', tankerLines, report.totals.tankerAmount, 'Tanker Amount')}
        {lineSection('Oil Sales', oilLines, report.totals.oilSales)}
        {lineSection('Distilled Water Sales', waterLines, report.totals.waterSales, 'Water Sales')}
        {lineSection('Expenses', expenseLines, report.totals.expenses)}
        {lineSection('Duty Payments', dutyLines, report.totals.dutyPayments)}
      </div>
      <section className="receipt-section cash-section">
        <h3>Cash Counted</h3>
        {report.cashEntries.length > 0 && <ul>{report.cashEntries.map((record) =>
          <li key={record.id}>Count saved {recordDateLabel(record, 'createdAt', 'timestamp')} · ₹{recordAmount(record).toFixed(2)}</li>
        )}</ul>}
        {denominations.length > 0 && <ul>{denominations.map(([denomination, count]) =>
          <li key={denomination}>₹{denomination} × {String(count)} = ₹{(Number(denomination) * Number(count)).toFixed(2)}</li>
        )}</ul>}
        <div className="receipt-subtotal"><span>Actual Cash Counted (Denomination Total)</span><strong>₹{report.totals.cashCounted.toFixed(2)}</strong></div>
      </section>
      <section className="final-summary">
        <h3>Final Shift Totals</h3>
        <div><span>Total Sales (Pump + Oil + Water)</span><strong>₹{report.totals.totalSales.toFixed(2)}</strong></div>
        <div><span>Total Tanker Entries</span><strong>₹{report.totals.tankerAmount.toFixed(2)}</strong></div>
        <div><span>Less: Total Expenses &amp; Duty Payments</span><strong>₹{totalDeductions.toFixed(2)}</strong></div>
        <div><span>Expected Net Cash</span><strong>₹{report.totals.expectedCash.toFixed(2)}</strong></div>
        <div><span>Actual Cash Counted</span><strong>₹{report.totals.cashCounted.toFixed(2)}</strong></div>
        <div className="cash-difference"><span>Cash Difference</span><strong>{cashDifferenceLabel}</strong></div>
      </section>
    </section>
  )
}

function ShiftSummary({ activeWorker }: { activeWorker: ActiveWorker | null }) {
  const [activeShift, setActiveShift] = useState<FirestoreRecord | null>(null)
  const [report, setReport] = useState<ShiftReportSnapshot | null>(null)
  const [history, setHistory] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { bunkName, bunkError } = useBunkName()

  const loadShiftData = useCallback(async () => {
    if (!activeWorker) throw new Error('The approved worker profile is not available')
    const workerFilter = workerRecordFilter(activeWorker)
    if (!workerFilter) throw new Error('The approved worker session is unavailable')
    const [shifts, approvals] = await Promise.all([
      listRecords('shifts', workerFilter),
      listRecords('shift_approvals', workerFilter)
    ])
    const currentShift = shifts.find((shift) => shift.status === 'In Progress') ?? null
    const orderedHistory = approvals.sort((a, b) =>
      timestampValue(b.submittedAt ?? b.createdAt) - timestampValue(a.submittedAt ?? a.createdAt)
    )
    if (!currentShift) return { currentShift, report: null, history: orderedHistory }

    const shiftStart = timestampValue(currentShift.startTime ?? currentShift.createdAt)
    if (!shiftStart) throw new Error('The active shift has no valid start time')
    const collections = [
      ['pumpReadings', 'pump_readings'],
      ['oilSales', 'oil_sales'],
      ['waterSales', 'distilled_water_sales'],
      ['tankerEntries', 'tanker_entries'],
      ['expenses', 'expenses'],
      ['dutyPayments', 'duty_payments'],
      ['cashEntries', 'cash_entries']
    ] as const
    const entries = await Promise.all(collections.map(async ([key, collectionName]) => {
      const rows = await listRecords(collectionName, workerFilter)
      return [key, rows.filter((record) => {
        const recordedAt = timestampValue(record.createdAt ?? record.timestamp)
        return recordedAt >= shiftStart && recordedAt <= Date.now()
      })] as const
    }))
    const shiftRecords = Object.fromEntries(entries) as unknown as Parameters<typeof createShiftReport>[0]
    return { currentShift, report: createShiftReport(shiftRecords), history: orderedHistory }
  }, [activeWorker])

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
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!activeWorker) return
    const workerFilter = workerRecordFilter(activeWorker)
    if (!workerFilter) return
    let active = true
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = (['shifts', 'shift_approvals', 'pump_readings', 'oil_sales', 'distilled_water_sales',
      'tanker_entries', 'expenses', 'duty_payments', 'cash_entries'] as const).map((collectionName) =>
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
  }, [activeWorker, refresh])

  const submitForApproval = async () => {
    if (!activeShift || !report || !activeWorker) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (!db) throw new Error('Firebase is not configured')
      const approvalRef = doc(collection(db, 'shift_approvals'))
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
        pumpReadings: report.pumpReadings,
        oilSales: report.oilSales,
        waterSales: report.waterSales,
        tankerEntries: report.tankerEntries,
        expenses: report.expenses,
        dutyPayments: report.dutyPayments,
        cashEntries: report.cashEntries,
        totals: report.totals,
        pumpSalesTotal: report.totals.pumpSales,
        oilSalesTotal: report.totals.oilSales,
        waterSalesTotal: report.totals.waterSales,
        tankerAmountTotal: report.totals.tankerAmount,
        expensesTotal: report.totals.expenses,
        dutyPaymentsTotal: report.totals.dutyPayments,
        cashCounted: report.totals.cashCounted,
        totalSales: report.totals.totalSales,
        expectedCash: report.totals.expectedCash,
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
      setActiveShift(null)
      setReport(null)
      setHistory((previous) => [{
        id: approvalRef.id,
        shiftId: activeShift.id,
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        status: 'Pending',
        submittedAt: new Date(),
        totals: report.totals
      }, ...previous])
      setSuccess('Shift submitted to the owner for approval.')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">WORKER SHIFT</p><h1>Live Consolidated Shift Report</h1>
        {activeWorker && <p className="muted">{activeWorker.name} · Worker ID: {activeWorker.workerId}</p>}
      </div><button className="secondary compact" onClick={() => { void refresh() }} disabled={loading}>Refresh</button></div>
      {error && <div className="error">{error}</div>}
      {bunkError && <div className="error">Bunk details could not be loaded: {bunkError}</div>}
      {success && <div className="success">{success}</div>}
      {loading ? <div className="empty compact-empty"><div className="spinner" />Loading shift report…</div> :
        !activeShift || !report ? <div className="panel"><h2>No active shift</h2><p className="muted">Start a shift from Home to create a live closing report.</p></div> :
        <>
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
            />
          </div>
          <button className="primary save-cash no-print" disabled={saving} onClick={() => { void submitForApproval() }}>
            {saving ? 'Submitting…' : 'Submit Shift for Owner Approval'}
          </button>
        </>}
      <section className="panel printable history-print-container">
        <h2>Past Shift History</h2>
        {loading ? <div className="empty compact-empty"><div className="spinner" />Loading history…</div> :
          history.length === 0 ? <div className="empty compact-empty">No past shifts submitted.</div> :
          <div className="approval-list">{history.map((shift) => {
            const report = shiftReportFromApproval(shift)
            const reportId = `shift-history-${shift.id}`
            return <article className="panel printable" id={reportId} key={shift.id}>
              <div className="history-status"><strong>{String(shift.status ?? 'Pending')}</strong>
                <span>Submitted {recordDateLabel(shift, 'submittedAt', 'createdAt')}</span>
                {Boolean(shift.correctionNote) && <span className="no-print">Correction requested: {String(shift.correctionNote)}</span>}
              </div>
              <ShiftReportReceipt
                report={report}
                workerName={String(shift.workerName ?? activeWorker?.name ?? '')}
                workerId={String(shift.workerId ?? activeWorker?.workerId ?? '')}
                shiftId={String(shift.shiftId ?? shift.id)}
                shiftDate={recordDateLabel(shift, 'shiftStartTime', 'submittedAt', 'createdAt')}
                bunkName={bunkName}
                reportId={reportId}
              />
            </article>
          })}</div>}
      </section>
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
  const [activity, setActivity] = useState<Array<FirestoreRecord & { activity: string }>>([])
  const [error, setError] = useState('')
  const [activeShift, setActiveShift] = useState<FirestoreRecord | null>(null)
  const [approvalRecords, setApprovalRecords] = useState<FirestoreRecord[]>([])
  const [shiftSaving, setShiftSaving] = useState(false)
  const [shiftLoading, setShiftLoading] = useState(role === 'WORKER' && Boolean(activeWorker))
  const isWorker = role === 'WORKER'
  const { prices, error: priceError } = useFuelPrices()
  const approvedRecords = approvalRecords.filter((record) => record.status === 'Approved')
  const todaysApproved = approvedRecords.filter((record) => recordIsToday({
    ...record,
    createdAt: record.shiftStartTime ?? record.submittedAt ?? record.createdAt
  }))
  const cards = isWorker
    ? [['Shift Status', activeShift ? 'In Progress' : 'Not Started'], ['Today’s Sales', '₹0'], ['Pending Corrections', '0'], ['Notifications', '0']]
    : [
      ['Total Workers', '0'], ['Petrol Pumps', '0'], ['Diesel Pumps', '0'], ['Power Petrol Pumps', '0'],
      ['Today’s Sales', `₹${todaysApproved.reduce((sum, record) => sum + recordNumber(
        typeof record.totals === 'object' && record.totals !== null ? record.totals as Record<string, unknown> : record,
        'totalSales'
      ), 0).toFixed(2)}`],
      ['Cash Collection', `₹${todaysApproved.reduce((sum, record) => sum + recordNumber(
        typeof record.totals === 'object' && record.totals !== null ? record.totals as Record<string, unknown> : record,
        'cashCounted'
      ), 0).toFixed(2)}`],
      ['Pending Approvals', String(approvalRecords.filter((record) => record.status === 'Pending').length)],
      ['Approved Shifts', String(approvedRecords.length)],
    ]

  useEffect(() => {
    if (!isWorker || !activeWorker) return
    let active = true
    void listRecords('shifts', workerRecordFilter(activeWorker))
      .then((shifts) => {
        if (active) {
          setActiveShift(shifts.find((shift) => shift.status === 'In Progress') ?? null)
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
    if (isWorker) return
    let active = true
    const loadActivity = async () => {
      setError('')
      try {
        const lists: Array<Array<FirestoreRecord & { activity: string }>> = await Promise.all(activityCollections.map(async ([name, collectionName]) =>
          (await listRecords(collectionName)).map((record) => ({ ...record, activity: name }))
        ))
        if (active) {
          setActivity(lists.flat().sort((a, b) => timestampValue(b.createdAt) - timestampValue(a.createdAt)).slice(0, 10))
        }
      } catch (e: unknown) {
        if (active) setError(errorMessage(e))
      }
    }
    void loadActivity()
    return () => { active = false }
  }, [isWorker])

  const startShift = async () => {
    if (!activeWorker) {
      setError('The worker profile is not available')
      return
    }
    setShiftSaving(true)
    setError('')
    try {
      const shift = await createRecord('shifts', {
        workerName: activeWorker.name,
        workerId: activeWorker.workerId,
        startTime: serverTimestamp(),
        status: 'In Progress',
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
      <div className="stats-grid">{cards.map(([label, value]) => <article className="stat" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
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
        : <div className="panel"><h2>Recent Shift Activity</h2>
          {error && <div className="error">{error}</div>}
          {activity.length === 0 ? <div className="empty compact-empty">No submitted shifts</div> :
            <div className="record-list">{activity.map((record) => <article className="record" key={`${record.activity}-${record.id}`}>
              <div><small>Module</small><strong>{record.activity}</strong></div>
              <div><small>Worker</small><strong>{String(record.workerName ?? '—')}</strong></div>
              <div><small>Worker ID</small><strong>{String(record.workerId ?? '—')}</strong></div>
              <div><small>Status</small><strong>{String(record.status ?? '—')}</strong></div>
            </article>)}</div>}
        </div>}
    </section>
  )
}

function PumpReading({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [pump, setPump] = useState('')
  const [opening, setOpening] = useState(0)
  const [closing, setClosing] = useState(0)
  const [deduct, setDeduct] = useState(false)
  const [saving, setSaving] = useState(false)
  const [readings, setReadings] = useState<FirestoreRecord[]>([])
  const [loadingReadings, setLoadingReadings] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { prices, error: priceError } = useFuelPrices()
  const fuelType = pumpFuelType(pump)
  const price = fuelType && prices[fuelType] !== undefined ? String(prices[fuelType]) : ''
  const numericPrice = Number(price)
  const net = litres(opening, closing, deduct ? 5 : 0)
  const amount = rupees(net * numericPrice)

  const fetchReadings = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The approved worker session is unavailable')
    const records = await listRecords('pump_readings', workerFilter)
    return records.filter(recordIsToday).sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp))
  }, [role, activeWorker])

  useEffect(() => {
    let active = true
    void fetchReadings().then((records) => {
      if (active) setReadings(records)
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoadingReadings(false)
    })
    return () => { active = false }
  }, [fetchReadings])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      if (!pump || !fuelType) throw new Error('Select a pump')
      if (!price.trim() || !Number.isFinite(numericPrice) || numericPrice < 0) throw new Error('Enter a valid fuel price')
      await createRecord('pump_readings', {
        pump,
        pumpName: pump,
        fuelType,
        openingReading: opening,
        closingReading: closing,
        fuelPrice: numericPrice,
        deductionApplied: deduct,
        netLitres: net,
        totalAmount: amount,
        timestamp: serverTimestamp(),
        status: 'active',
        ...activeWorkerIdentity(role, activeWorker),
        workerName: activeWorker?.name ?? '',
        workerId: activeWorker?.workerId ?? ''
      })
      setPump('')
      setOpening(0)
      setClosing(0)
      setDeduct(false)
      setReadings(await fetchReadings())
      setSuccess('Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">PUMP READING</p><h1>Enter Reading</h1></div></div>
      <form className="form-card" onSubmit={save}>
        <label>Pump
          <select required value={pump} onChange={(e) => setPump(e.target.value)}>
            <option value="">Select a pump</option>
            {pumpNames.map((pumpName) => <option key={pumpName} value={pumpName}>{pumpName}</option>)}
          </select>
        </label>
        {fuelType && <div className="muted">Fuel Type: <strong>{fuelType}</strong></div>}
        <div className="field-grid"><label>Opening Reading<input type="number" min="0" step="0.001" value={opening} onChange={(e) => setOpening(Number(e.target.value))} /></label><label>Closing Reading<input type="number" min="0" step="0.001" value={closing} onChange={(e) => setClosing(Number(e.target.value))} /></label></div>
        <label className="check"><input type="checkbox" checked={deduct} onChange={(e) => setDeduct(e.target.checked)} /> Apply 5 litre deduction</label>
        <label>Fuel Price Per Litre<input type="number" min="0" step="0.01" value={price} readOnly placeholder="Set in Fuel Prices" /></label>
        <div className="calculation"><div><span>Net Litres</span><strong>{net.toFixed(3)} L</strong></div><div><span>Total Amount</span><strong>₹{amount.toFixed(2)}</strong></div></div>
        {priceError && <div className="error">{priceError}</div>}
        {error && <div className="error">{error}</div>}
        {success && <div className="success">{success}</div>}
        <button className="primary" disabled={saving || !pump || closing < opening || !price.trim() || !Number.isFinite(numericPrice)}>{saving ? 'Saving…' : 'Save Pump Reading'}</button>
      </form>
      <section className="panel">
        <h2>Today's Pump Readings</h2>
        {loadingReadings ? <div className="empty compact-empty"><div className="spinner" />Loading readings…</div> :
          readings.length === 0 ? <div className="empty compact-empty">No pump readings saved today.</div> :
          <div className="record-list">{readings.map((record) => <article className="record" key={record.id}>
            <div><small>Pump</small><strong>{String(record.pumpName ?? record.pump ?? '—')}</strong></div>
            <div><small>Fuel Type</small><strong>{String(record.fuelType ?? '—')}</strong></div>
            <div><small>Net Litres</small><strong>{String(record.netLitres ?? '—')} L</strong></div>
            <div><small>Total Amount</small><strong>₹{Number(record.totalAmount ?? 0).toFixed(2)}</strong></div>
            <div><small>Worker</small><strong>{String(record.workerName ?? '—')} · {String(record.workerId ?? '—')}</strong></div>
          </article>)}</div>}
      </section>
    </section>
  )
}

function TankerEntry({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const [lorryName, setLorryName] = useState('')
  const [lorryNumber, setLorryNumber] = useState('')
  const [fuelType, setFuelType] = useState<FuelType>('Diesel')
  const [litresValue, setLitresValue] = useState('')
  const [lorries, setLorries] = useState<FirestoreRecord[]>([])
  const [entries, setEntries] = useState<FirestoreRecord[]>([])
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const { prices, error: priceError } = useFuelPrices()
  const price = prices[fuelType] !== undefined ? String(prices[fuelType]) : ''
  const numericPrice = Number(price)
  const numericLitres = Number(litresValue)
  const totalAmount = rupees(numericPrice * numericLitres)

  const fetchLorries = useCallback(() => listRecords('company_lorries'), [])

  const fetchEntries = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The approved worker session is unavailable')
    const records = await listRecords('tanker_entries', workerFilter)
    return records.sort((a, b) => timestampValue(b.createdAt ?? b.timestamp) - timestampValue(a.createdAt ?? a.timestamp)).slice(0, 20)
  }, [role, activeWorker])

  useEffect(() => {
    let active = true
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
      if (!lorryName) throw new Error('Select a company lorry')
      if (!price.trim() || !Number.isFinite(numericPrice) || numericPrice < 0) throw new Error('Enter a valid price per litre')
      if (!Number.isFinite(numericLitres) || numericLitres <= 0) throw new Error('Enter a valid number of litres')
      await createRecord('tanker_entries', {
        lorryName,
        lorryNumber,
        fuelType,
        ratePerLitre: numericPrice,
        litres: numericLitres,
        totalAmount,
        timestamp: serverTimestamp(),
        status: 'active',
        ...activeWorkerIdentity(role, activeWorker),
        workerName: activeWorker?.name ?? '',
        workerId: activeWorker?.workerId ?? ''
      })
      setLitresValue('')
      setEntries(await fetchEntries())
      setSuccess('Saved successfully!')
    } catch (e: unknown) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head"><div><p className="eyebrow">TANKER / COMPANY LORRY CREDIT</p><h1>Record Fuel Delivery</h1></div></div>
      <section className="panel">
        <div className="page-head"><h2>Company Lorry</h2>
          {role === 'ADMIN' && <NavLink className="secondary compact lorry-manage-link" to="/lorries">Manage Lorries</NavLink>}
        </div>
        {lorries.length > 0 && <div className="lorry-options">
          {lorries.map((record) => {
            const name = String(record.lorryName ?? record.name ?? '')
            const number = String(record.lorryNumber ?? record.number ?? '')
            return <button type="button" className={`secondary compact${lorryName === name && lorryNumber === number ? ' active' : ''}`} key={record.id} onClick={() => {
              setLorryName(name)
              setLorryNumber(number)
            }}>{name}{number ? ` · ${number}` : ''}</button>
          })}
        </div>}
        {!lorryName && <small className="muted">Tap a saved lorry name/number above.</small>}
      </section>
      <form className="form-card" onSubmit={saveEntry}>
        <label>Selected Lorry<input readOnly required value={`${lorryName}${lorryNumber ? ` · ${lorryNumber}` : ''}`} placeholder="Select a company lorry above" /></label>
        <label>Fuel Type<select value={fuelType} onChange={(e) => {
          const selectedFuelType = fuelTypeFromValue(e.target.value)
          if (selectedFuelType) setFuelType(selectedFuelType)
        }}>{fuelTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
        <label>Current Price Per Litre<input type="number" min="0" step="0.01" value={price} readOnly placeholder="Set in Fuel Prices" /></label>
        <label>Litres<input type="number" min="0.001" step="0.001" value={litresValue} onChange={(e) => setLitresValue(e.target.value)} placeholder="Enter litres filled" /></label>
        <div className="calculation"><div><span>Total Amount</span><strong>₹{Number.isFinite(totalAmount) ? totalAmount.toFixed(2) : '0.00'}</strong></div></div>
        {priceError && <div className="error">{priceError}</div>}
        {error && <div className="error">{error}</div>}
        {success && <div className="success">{success}</div>}
        <button className="primary" disabled={saving || !lorryName || !price.trim() || !litresValue || !Number.isFinite(numericPrice) || numericPrice < 0 || !Number.isFinite(numericLitres) || numericLitres <= 0}>{saving ? 'Saving…' : 'Save Tanker Entry'}</button>
      </form>
      <section className="panel">
        <h2>Recent Tanker Entries</h2>
        {loading ? <div className="empty compact-empty"><div className="spinner" />Loading entries…</div> :
          entries.length === 0 ? <div className="empty compact-empty">No tanker entries yet.</div> :
          <div className="record-list">{entries.map((record) => <article className="record" key={record.id}>
            <div><small>Company Lorry</small><strong>{String(record.lorryName ?? '—')}{record.lorryNumber ? ` · ${String(record.lorryNumber)}` : ''}</strong></div>
            <div><small>Fuel Type</small><strong>{String(record.fuelType ?? '—')}</strong></div>
            <div><small>Litres</small><strong>{String(record.litres ?? '—')} L</strong></div>
            <div><small>Rate Per Litre</small><strong>₹{Number(record.ratePerLitre ?? 0).toFixed(2)}</strong></div>
            <div><small>Total Amount</small><strong>₹{Number(record.totalAmount ?? 0).toFixed(2)}</strong></div>
            <div><small>Worker</small><strong>{String(record.workerName ?? '—')} · {String(record.workerId ?? '—')}</strong></div>
          </article>)}</div>}
      </section>
    </section>
  )
}

function Cash({ role, activeWorker }: { role: Role; activeWorker: ActiveWorker | null }) {
  const denominations = [500, 200, 100, 50, 20, 10, 5, 2, 1]
  const [quantities, setQuantities] = useState<Record<number, number>>(Object.fromEntries(denominations.map((v) => [v, 0])))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [records, setRecords] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const total = cashTotal(quantities)
  const reconciliation = cashReconciliation(total, 0)

  const fetchRecords = useCallback(async () => {
    const workerFilter = role === 'WORKER' ? workerRecordFilter(activeWorker) : undefined
    if (role === 'WORKER' && !workerFilter) throw new Error('The worker profile is not available')
    return (await listRecords('cash_entries', workerFilter))
      .sort((a, b) => timestampValue(b.createdAt) - timestampValue(a.createdAt))
  }, [role, activeWorker])

  useEffect(() => {
    let active = true
    void fetchRecords().then((savedRecords) => {
      if (active) setRecords(savedRecords)
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [fetchRecords])

  const save = async () => {
    setError('')
    setSuccess('')
    setSaving(true)
    try {
      await createRecord('cash_entries', {
        denominations: quantities,
        total,
        status: 'active',
        ...activeWorkerIdentity(role, activeWorker)
      })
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
      <div className="denomination-list">{denominations.map((value) => <label key={value}><span>₹{value}</span><input type="number" min="0" step="1" value={quantities[value]} onChange={(e) => setQuantities({ ...quantities, [value]: Math.max(0, Math.floor(Number(e.target.value))) })} /><strong>₹{value * (quantities[value] || 0)}</strong></label>)}</div>
      <div className="grand-total"><span>Grand Total Cash</span><strong>₹{total.toFixed(2)}</strong><small>{reconciliation.status}</small></div>
      {error && <div className="error">{error}</div>}
      {success && <div className="success">{success}</div>}
      <button className="primary save-cash" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save Cash Count'}</button>
      <section className="panel">
        <h2>Recent Cash Counts</h2>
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

function workerProfileLabel(profile: FirestoreRecord) {
  const name = profile.name ?? profile.workerName ?? profile['Worker Name']
  const workerId = profile.workerId ?? profile['Worker ID'] ?? profile.id
  const mobile = profile.mobile ?? profile['Mobile Number'] ?? profile.phoneNumber
  return {
    name: String(name || 'Unnamed worker'),
    workerId: String(workerId || profile.id),
    mobile: String(mobile || '—')
  }
}

function WorkerPicker({ onSelect, onBack }: {
  onSelect: (worker: ActiveWorker) => void
  onBack: () => void
}) {
  const [workers, setWorkers] = useState<FirestoreRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void listRecords('worker_profiles').then((workerRecords) => {
      if (active) setWorkers(workerRecords)
    }).catch((e: unknown) => {
      if (active) setError(errorMessage(e))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  return (
    <main className="auth-page">
      <button className="back" onClick={onBack}>← Back</button>
      <div className="auth-card worker-picker">
        <p className="eyebrow">WORKER MODE</p>
        <h1>Select your profile</h1>
        <p className="muted">Choose your name to open the Worker Dashboard.</p>
        {loading && <div className="empty compact-empty"><div className="spinner" />Loading workers…</div>}
        {!loading && error && <div className="error">{error}</div>}
        {!loading && !error && workers.length === 0 && <div className="empty compact-empty">No workers have been added yet.</div>}
        {!loading && !error && workers.length > 0 && <div className="worker-cards">
          {workers.map((worker) => {
            const profile = workerProfileLabel(worker)
            return <button className="login-card worker-card" key={worker.id} onClick={() => onSelect({ name: profile.name, workerId: profile.workerId })}>
              <span className="login-icon orange"><UserRound /></span>
              <span><strong>{profile.name}</strong><small>Worker ID: {profile.workerId} · Mobile: {profile.mobile}</small></span>
              <ChevronRight />
            </button>
          })}
        </div>}
      </div>
    </main>
  )
}

function AppShell({ role, activeWorker, onExit, onLogout }: {
  role: Role
  activeWorker: ActiveWorker | null
  onExit: () => void
  onLogout: () => void
}) {
  const nav = role === 'WORKER' ? workerNav : ownerNav
  return (
    <div className="app-shell">
      <header className="session-bar">
        <div><strong>FuelTrack</strong><span>{role === 'WORKER' && activeWorker ? `${activeWorker.name} · ${activeWorker.workerId}` : role}</span></div>
        <div className="session-actions">
          <button className="secondary compact" onClick={onExit}>Exit</button>
          {role === 'ADMIN' && <button className="secondary compact" onClick={onLogout}>Logout</button>}
        </div>
      </header>
      <main className="content">
        <Routes>
          <Route path="/" element={<Dashboard role={role} activeWorker={activeWorker} />} />
          <Route path="/workers" element={<WorkersManagement />} />
          <Route path="/lorries" element={<LorryManagement />} />
          <Route path="/bunk" element={<GenericModule title="Bunk Details" collectionName="bunk_details" fields={['Bunk Name', 'Address', 'License Number', 'GST Number', 'Contact Number']} role={role} activeWorker={activeWorker} />} />
          <Route path="/fuel-price" element={<GenericModule title="Fuel Prices" collectionName="fuel_prices" fields={['Fuel Type', 'Price', 'Effective Date']} role={role} activeWorker={activeWorker} />} />
          <Route path="/pumps" element={<GenericModule title="Pumps" collectionName="pumps" fields={['Pump Name', 'Fuel Type', 'Status']} role={role} activeWorker={activeWorker} />} />
          <Route path="/approvals" element={<OwnerApprovals />} />
          <Route path="/expenses" element={<GenericModule title="Expenses" collectionName="expenses" fields={['Category', 'Amount', 'Description', 'Date']} role={role} activeWorker={activeWorker} />} />
          <Route path="/duty" element={<GenericModule title="Duty Payments" collectionName="duty_payments" fields={['Person Name', 'Work Description', 'Amount', 'Payment Method']} role={role} activeWorker={activeWorker} />} />
          <Route path="/reports" element={<GenericModule title="Reports" collectionName="audit_logs" fields={['Report Type', 'Date From', 'Date To']} role={role} activeWorker={activeWorker} />} />
          <Route path="/notifications" element={<GenericModule title="Notifications" collectionName="notifications" fields={['Title', 'Message', 'Read Status']} role={role} activeWorker={activeWorker} />} />
          <Route path="/settings" element={<GenericModule title="Settings" collectionName="settings" fields={['Setting', 'Value']} role={role} activeWorker={activeWorker} />} />
          <Route path="/tanker" element={<TankerEntry role={role} activeWorker={activeWorker} />} />
          <Route path="/oil-sales" element={<GenericModule title="Oil Sales" collectionName="oil_sales" fields={['Oil Name', 'Brand', 'Quantity Sold', 'Price Per Litre']} role={role} activeWorker={activeWorker} />} />
          <Route path="/water-sales" element={<GenericModule title="Distilled Water Sales" collectionName="distilled_water_sales" fields={['Product Name', 'Number of Cases', 'Number of Bottles', 'Bottles Per Case', 'Bottle Price']} role={role} activeWorker={activeWorker} />} />
          <Route path="/pump-reading" element={<PumpReading role={role} activeWorker={activeWorker} />} />
          <Route path="/cash" element={<Cash role={role} activeWorker={activeWorker} />} />
          <Route path="/shift-summary" element={<ShiftSummary activeWorker={activeWorker} />} />
        </Routes>
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        {nav.map(([label, path, Icon]) => <NavLink key={path} to={path} end={path === '/'} className={({ isActive }) => isActive ? 'active' : ''}><Icon /><span>{label}</span></NavLink>)}
      </nav>
    </div>
  )
}

export default function App() {
  const [role, setRole] = useState<Role | null>(null)
  const [activeWorker, setActiveWorker] = useState<ActiveWorker | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [workerPickerOpen, setWorkerPickerOpen] = useState(false)
  const [showLanding, setShowLanding] = useState(true)
  const [accessError, setAccessError] = useState('')

  useEffect(() => {
    if (!auth) return
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (!user || user.isAnonymous) return
      setRole('ADMIN')
      setActiveWorker(null)
      setShowLanding(false)
    })
    return unsubscribe
  }, [])

  const enterWorker = () => {
    setAccessError('')
    setShowLanding(false)
    setWorkerPickerOpen(true)
  }

  const exitDashboard = () => {
    if (role === 'WORKER') {
      setRole(null)
      setActiveWorker(null)
    }
    setShowLanding(true)
  }

  const signOutOwner = async () => {
    try {
      await logout()
      setRole(null)
      setActiveWorker(null)
      setShowLanding(true)
      setLoginOpen(false)
      setWorkerPickerOpen(false)
      setAccessError('')
    } catch (error: unknown) {
      setAccessError(errorMessage(error))
    }
  }

  if (!firebaseConfigured) return <SetupScreen />
  if (loginOpen) return <OwnerLogin onComplete={() => {
    setLoginOpen(false)
    setRole('ADMIN')
    setShowLanding(false)
  }} onBack={() => setLoginOpen(false)} />
  if (workerPickerOpen) {
    return <WorkerPicker
      onSelect={(worker) => {
        setActiveWorker(worker)
        setRole('WORKER')
        setWorkerPickerOpen(false)
      }}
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
    <AppShell role={role} activeWorker={activeWorker} onExit={exitDashboard} onLogout={() => { void signOutOwner() }} />
  </BrowserRouter>
  return <Landing onOwnerLogin={() => setLoginOpen(true)} onWorker={enterWorker} error={accessError} />
}
