import { RecaptchaVerifier, signInWithPhoneNumber, signOut } from 'firebase/auth'
import { auth } from './firebase'

export function createPhoneVerifier(containerId: string) {
  if (!auth) throw new Error('Firebase is not configured')
  return new RecaptchaVerifier(auth, containerId, { size: 'invisible' })
}

export async function startOwnerOtp(mobile: string, countryCode: string, containerId: string) {
  if (!auth) throw new Error('Firebase is not configured')
  const verifier = createPhoneVerifier(containerId)
  return signInWithPhoneNumber(auth, `${countryCode}${mobile}`, verifier)
}

export async function logout() {
  if (auth) await signOut(auth)
}
