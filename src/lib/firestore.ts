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

export async function listRecords(collectionName: string, worker?: { workerId: string; workerName: string; uid?: string }) {
  if (!db) throw new Error('Firebase is not configured')
  const ref = collection(db, collectionName)
  const snapshot = worker
    ? await getDocs(query(
      ref,
      where('workerId', '==', worker.workerId),
      where('workerName', '==', worker.workerName),
      ...(worker.uid ? [where('uid', '==', worker.uid)] : [])
    ))
    : await getDocs(ref)
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() })) as FirestoreRecord[]
}

export function subscribeRecords(
  collectionName: string,
  onRecords: (records: FirestoreRecord[]) => void,
  onError: (error: Error) => void,
  worker?: { workerId: string; workerName: string; uid?: string }
) {
  if (!db) throw new Error('Firebase is not configured')
  const ref = collection(db, collectionName)
  const recordsQuery = worker
    ? query(
      ref,
      where('workerId', '==', worker.workerId),
      where('workerName', '==', worker.workerName),
      ...(worker.uid ? [where('uid', '==', worker.uid)] : [])
    )
    : ref
  return onSnapshot(recordsQuery, (snapshot) => {
    onRecords(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })) as FirestoreRecord[])
  }, onError)
}
