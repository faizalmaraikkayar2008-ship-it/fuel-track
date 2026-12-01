import { signOut } from 'firebase/auth'
import { auth } from './firebase'

export async function logout() {
  if (auth) await signOut(auth)
}
