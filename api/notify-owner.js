import { randomUUID } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function getAdminApp() {
  const existingApp = getApps().find((app) => app.name === '[DEFAULT]')
  if (existingApp) return existingApp

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT
  if (!serviceAccountJson) throw new Error('FIREBASE_SERVICE_ACCOUNT is not configured')
  return initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) })
}

function amount(value, fieldName) {
  const parsed = Number(value ?? 0)
  if (!Number.isFinite(parsed)) throw new HttpError(422, `Shift has an invalid ${fieldName} amount`)
  return parsed
}

function requestBody(req) {
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body)
    } catch {
      throw new HttpError(400, 'Request body must be valid JSON')
    }
  }
  return req.body && typeof req.body === 'object' ? req.body : {}
}

async function clearPushClaim(shiftRef, claimId) {
  await shiftRef.firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(shiftRef)
    if (snapshot.exists && snapshot.data().ownerPushClaimId === claimId) {
      transaction.update(shiftRef, {
        ownerPushClaimId: FieldValue.delete(),
        ownerPushClaimedAt: FieldValue.delete()
      })
    }
  })
}

export default async function notifyOwner(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const authorization = req.headers.authorization
  const idToken = typeof authorization === 'string' && authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : ''
  if (!idToken) return res.status(401).json({ error: 'Authentication is required' })

  let shiftRef
  let claimId = ''
  try {
    const app = getAdminApp()
    const decodedToken = await getAuth(app).verifyIdToken(idToken, true).catch(() => {
      throw new HttpError(401, 'The signed-in session is invalid or expired')
    })
    const firestore = getFirestore(app)
    const body = requestBody(req)
    const shiftId = typeof body.shiftId === 'string' ? body.shiftId.trim() : ''
    const shiftDate = typeof body.shiftDate === 'string' ? body.shiftDate : ''
    if (!shiftId || !shiftDate) throw new HttpError(400, 'A shift ID and date are required')

    const [userSnapshot, deviceSnapshot] = await Promise.all([
      firestore.doc(`users/${decodedToken.uid}`).get(),
      firestore.doc(`device_sessions/${decodedToken.uid}`).get()
    ])
    if (!userSnapshot.exists || !deviceSnapshot.exists) {
      throw new HttpError(403, 'An approved worker session is required')
    }
    const user = userSnapshot.data()
    const device = deviceSnapshot.data()
    if (user.role !== 'WORKER' || user.active !== true || user.deviceId !== decodedToken.uid
      || !user.workerId || device.status !== 'APPROVED' || device.role !== 'WORKER'
      || device.uid !== decodedToken.uid || device.workerId !== user.workerId) {
      throw new HttpError(403, 'An approved worker session is required')
    }

    shiftRef = firestore.doc(`shifts/${shiftId}`)
    const shiftSnapshot = await shiftRef.get()
    if (!shiftSnapshot.exists) throw new HttpError(404, 'Shift not found')
    const shift = shiftSnapshot.data()
    if (shift.workerId !== user.workerId || shift.uid !== decodedToken.uid
      || !['Submitted', 'Completed'].includes(shift.status)) {
      throw new HttpError(403, 'This shift is not eligible for owner notification')
    }
    if (typeof shift.approvalId !== 'string' || !shift.approvalId) {
      throw new HttpError(409, 'The shift approval summary is not available')
    }
    const approvalSnapshot = await firestore.doc(`shift_approvals/${shift.approvalId}`).get()
    if (!approvalSnapshot.exists) throw new HttpError(409, 'The shift approval summary is not available')
    const approval = approvalSnapshot.data()
    if (approval.shiftId !== shiftId || approval.workerId !== user.workerId) {
      throw new HttpError(403, 'The shift approval summary does not match this worker')
    }

    const tokenSnapshot = await firestore.collection('owner_fcm_tokens').get()
    const ownerTokens = tokenSnapshot.docs.filter((tokenDocument) => {
      const tokenData = tokenDocument.data()
      return tokenData.role === 'OWNER' && typeof tokenData.token === 'string' && tokenData.token.length > 0
    })
    if (ownerTokens.length === 0) throw new HttpError(409, 'No owner push-notification devices are registered')

    const totals = approval.totals ?? {}
    const netSales = amount(approval.totalSales ?? totals.totalSales, 'sales')
      - amount(approval.tankerAmountTotal ?? totals.tankerAmount, 'account credit')
      - amount(approval.expensesTotal ?? totals.expenses, 'expenses')
      - amount(approval.dutyPaymentsTotal ?? totals.dutyPayments, 'duty payment')
    const workerName = String(user.workerName || shift.workerName || 'Worker')
    const formattedSales = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(netSales)
    const title = 'FuelTrack – Shift Completed'
    const messageBody = `${workerName} completed their shift. Net Sales: ₹${formattedSales}`
    const notificationTag = `fueltrack-shift-${shiftId}`

    claimId = randomUUID()
    const claimed = await firestore.runTransaction(async (transaction) => {
      const currentShift = await transaction.get(shiftRef)
      if (!currentShift.exists) throw new HttpError(404, 'Shift not found')
      const current = currentShift.data()
      if (current.workerId !== user.workerId || current.uid !== decodedToken.uid
        || !['Submitted', 'Completed'].includes(current.status)) {
        throw new HttpError(403, 'This shift is not eligible for owner notification')
      }
      if (current.ownerPushSentAt) return false
      const claimTime = current.ownerPushClaimedAt?.toMillis?.() ?? 0
      if (current.ownerPushClaimId && Date.now() - claimTime < 120000) return false
      transaction.update(shiftRef, {
        ownerPushClaimId: claimId,
        ownerPushClaimedAt: FieldValue.serverTimestamp()
      })
      return true
    })
    if (!claimed) return res.status(200).json({ success: true, duplicate: true })

    try {
      let successCount = 0
      let failureCount = 0
      for (let offset = 0; offset < ownerTokens.length; offset += 500) {
        const tokenBatch = ownerTokens.slice(offset, offset + 500)
        const response = await getMessaging(app).sendEachForMulticast({
          tokens: tokenBatch.map((tokenDocument) => tokenDocument.data().token),
          notification: { title: String(title), body: String(messageBody) },
          data: {
            title: String(title),
            body: String(messageBody),
            icon: String('/logo-192.png'),
            clickAction: String('/'),
            shiftId: String(shiftId),
            shiftDate: String(shiftDate)
          },
          webpush: {
            headers: { Urgency: 'high' },
            notification: {
              title: String(title),
              body: String(messageBody),
              icon: '/logo-192.png',
              badge: '/logo-192.png',
              tag: notificationTag,
              vibrate: [200, 100, 200],
              requireInteraction: true,
              silent: false,
              data: { url: '/', shiftId, shiftDate }
            }
          }
        })
        successCount += response.successCount
        failureCount += response.failureCount
        const expiredTokens = tokenBatch.filter((tokenDocument, index) => {
          const result = response.responses[index]
          return !result.success
            && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']
              .includes(result.error?.code)
        })
        await Promise.all(expiredTokens.map((tokenDocument) => tokenDocument.ref.delete()))
      }
      if (successCount === 0) throw new HttpError(502, 'Push notification delivery failed for all owner devices')

      await firestore.runTransaction(async (transaction) => {
        const currentShift = await transaction.get(shiftRef)
        if (currentShift.exists && currentShift.data().ownerPushClaimId === claimId) {
          transaction.update(shiftRef, {
            ownerPushSentAt: FieldValue.serverTimestamp(),
            ownerPushClaimId: FieldValue.delete(),
            ownerPushClaimedAt: FieldValue.delete()
          })
        }
      })
      return res.status(200).json({ success: true, successCount, failureCount })
    } catch (sendError) {
      await clearPushClaim(shiftRef, claimId)
      throw sendError
    }
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500
    if (status === 500) console.error('Owner push notification failed:', error)
    return res.status(status).json({
      error: status === 500 ? 'Unable to send the owner notification' : error.message
    })
  }
}
