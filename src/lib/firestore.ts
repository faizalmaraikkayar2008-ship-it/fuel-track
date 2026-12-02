import { addDoc, collection, doc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore'
import { db } from './firebase'

export type FirestoreRecord = Record<string, unknown> & { id: string }

export async function createRecord(collectionName: string, data: Record<string, unknown>) {
  if (!db) throw new Error('Firebase is not configured')
  return addDoc(collection(db, collectionName), { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
}

export async function updateRecord(collectionName: string, recordId: string, data: Record<string, unknown>) {
  if (!db) throw new Error('Firebase is not configured')
  return updateDoc(doc(db, collectionName, recordId), { ...data, updatedAt: serverTimestamp() })
}

export async function listRecords(collectionName: string, worker?: { workerId: string }, shiftId?: string) {
  if (!db) throw new Error('Firebase is not configured')
  const ref = collection(db, collectionName)
  const recordsQuery = worker && shiftId
    ? query(ref, where('workerId', '==', worker.workerId), where('shiftId', '==', shiftId))
    : worker
      ? query(ref, where('workerId', '==', worker.workerId))
      : shiftId
        ? query(ref, where('shiftId', '==', shiftId))
        : ref
  const snapshot = await getDocs(recordsQuery)
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() })) as FirestoreRecord[]
}

export function subscribeRecords(
  collectionName: string,
  onRecords: (records: FirestoreRecord[]) => void,
  onError: (error: Error) => void,
  worker?: { workerId: string }
) {
  if (!db) throw new Error('Firebase is not configured')
  const ref = collection(db, collectionName)
  const recordsQuery = worker
    ? query(
      ref,
      where('workerId', '==', worker.workerId)
    )
    : ref
  return onSnapshot(recordsQuery, (snapshot) => {
    onRecords(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })) as FirestoreRecord[])
  }, onError)
}
