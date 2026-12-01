const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();

async function requireAdmin(context) {
  if (!context.auth) throw new HttpsError('unauthenticated', 'Authentication required');
  const user = await db.doc(`users/${context.auth.uid}`).get();
  if (!user.exists || !['OWNER', 'ADMIN'].includes(user.data().role)) {
    throw new HttpsError('permission-denied', 'Admin access required');
  }
  if (context.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'An approved admin session is required');
  }
  return user.data();
}

exports.createWorker = onCall(async (request) => {
  await requireAdmin(request);
  const { name, mobile, bunkId, pumpIds } = request.data;
  if (!name || !mobile || !bunkId) throw new HttpsError('invalid-argument', 'Name, mobile and bunk ID are required');
  const snapshot = await db.collection('worker_profiles').where('mobile', '==', mobile).limit(1).get();
  if (!snapshot.empty) throw new HttpsError('already-exists', 'This mobile number is already registered');
  const workerId = `WRK-${Date.now().toString().slice(-8)}`;
  const profile = {
    workerId, name, mobile, bunkId, pumpIds: pumpIds || [], ownerId: request.auth.uid,
    status: 'ACTIVE', uid: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now()
  };
  await db.doc(`worker_profiles/${workerId}`).set(profile);
  await db.collection('audit_logs').add({
    userUid: request.auth.uid, role: 'OWNER', action: 'WORKER_CREATED',
    recordId: workerId, timestamp: Timestamp.now(), metadata: { bunkId }
  });
  return { workerId };
});

exports.requestDeviceAccess = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'A device session is required');
  if (request.auth.token.firebase?.sign_in_provider !== 'anonymous') {
    throw new HttpsError('permission-denied', 'Only a new device session can request access');
  }

  const deviceRef = db.doc(`device_sessions/${request.auth.uid}`);
  const existing = await deviceRef.get();
  if (existing.exists) return { status: existing.data().status };

  await deviceRef.create({
    uid: request.auth.uid,
    status: 'PENDING',
    requestedAt: Timestamp.now(),
    updatedAt: Timestamp.now()
  });
  return { status: 'PENDING' };
});

exports.getDeviceAccess = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication required');
  const uid = request.auth.uid;
  const userSnapshot = await db.doc(`users/${uid}`).get();
  const user = userSnapshot.exists ? userSnapshot.data() : null;

  if (user && ['OWNER', 'ADMIN'].includes(user.role)
    && request.auth.token.firebase?.sign_in_provider !== 'anonymous') {
    return { status: 'APPROVED', role: 'ADMIN' };
  }

  const deviceSnapshot = await db.doc(`device_sessions/${uid}`).get();
  if (!deviceSnapshot.exists) return { status: 'UNREGISTERED' };
  const device = deviceSnapshot.data();
  if (device.status !== 'APPROVED') return { status: device.status };

  if (!user || !['MANAGER', 'WORKER'].includes(user.role) || user.role !== device.role) {
    throw new HttpsError('permission-denied', 'The approved device role is not valid');
  }
  if (user.deviceId !== uid || device.uid !== uid) {
    throw new HttpsError('permission-denied', 'The approved device session is not valid');
  }

  return {
    status: 'APPROVED',
    role: user.role,
    worker: user.role === 'WORKER'
      ? { name: user.workerName, workerId: user.workerId }
      : null
  };
});

exports.listDeviceSessions = onCall(async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection('device_sessions').get();
  return {
    devices: snapshot.docs.map((doc) => {
      const device = doc.data();
      return {
        uid: doc.id,
        status: device.status,
        role: device.role || null,
        workerId: device.workerId || null,
        workerName: device.workerName || null,
        requestedAt: device.requestedAt?.toDate?.().toISOString() || null
      };
    })
  };
});

exports.approveDevice = onCall(async (request) => {
  await requireAdmin(request);
  const { uid, role, workerId } = request.data;
  if (typeof uid !== 'string' || !['MANAGER', 'WORKER'].includes(role)) {
    throw new HttpsError('invalid-argument', 'A device and valid role are required');
  }

  let worker = null;
  if (role === 'WORKER') {
    if (typeof workerId !== 'string' || !workerId) {
      throw new HttpsError('invalid-argument', 'A worker profile is required');
    }
    let profile = await db.doc(`worker_profiles/${workerId}`).get();
    if (!profile.exists) {
      const profiles = await db.collection('worker_profiles').where('workerId', '==', workerId).limit(1).get();
      if (profiles.empty) throw new HttpsError('not-found', 'Worker profile not found');
      profile = profiles.docs[0];
    }
    const data = profile.data();
    worker = {
      workerId: String(data.workerId || data['Worker ID'] || profile.id),
      workerName: String(data.name || data.workerName || data['Worker Name'] || ''),
      bunkId: data.bunkId || null
    };
    if (!worker.workerName) throw new HttpsError('failed-precondition', 'Worker profile has no name');
  }

  const deviceRef = db.doc(`device_sessions/${uid}`);
  const userRef = db.doc(`users/${uid}`);
  const claims = {
    role,
    deviceId: uid,
    active: true,
    ...(worker ? { workerId: worker.workerId } : {})
  };

  await getAuth().setCustomUserClaims(uid, claims);
  try {
    await db.runTransaction(async (transaction) => {
      const deviceSnapshot = await transaction.get(deviceRef);
      if (!deviceSnapshot.exists || deviceSnapshot.data().status !== 'PENDING') {
        throw new HttpsError('failed-precondition', 'Only pending devices can be approved');
      }

      const now = Timestamp.now();
      transaction.update(deviceRef, {
        status: 'APPROVED',
        role,
        ...(worker || {}),
        approvedAt: now,
        updatedAt: now
      });
      transaction.set(userRef, {
        role,
        deviceId: uid,
        active: true,
        ...(worker || {}),
        updatedAt: now
      });
    });
  } catch (error) {
    await getAuth().setCustomUserClaims(uid, {});
    throw error;
  }
  return { status: 'APPROVED', role };
});

exports.rejectDevice = onCall(async (request) => {
  await requireAdmin(request);
  const { uid } = request.data;
  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'A device is required');
  }
  const deviceRef = db.doc(`device_sessions/${uid}`);
  await db.runTransaction(async (transaction) => {
    const device = await transaction.get(deviceRef);
    if (!device.exists || device.data().status !== 'PENDING') {
      throw new HttpsError('failed-precondition', 'Only pending devices can be rejected');
    }
    transaction.update(deviceRef, {
      status: 'REJECTED',
      rejectedAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
  return { status: 'REJECTED' };
});
