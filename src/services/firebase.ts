import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { UserAccountProfile } from '../types';
import { isOwnerEmail } from '../utils/rbacLogic';

export const firebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const firebaseAuth = getAuth(firebaseApp);

export const firestoreDb = firebaseConfig.firestoreDatabaseId
  ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
  : getFirestore(firebaseApp);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid,
      email: firebaseAuth.currentUser?.email,
      emailVerified: firebaseAuth.currentUser?.emailVerified,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous,
      tenantId: firebaseAuth.currentUser?.tenantId,
      providerInfo:
        firebaseAuth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Verifies Firestore connectivity at app startup (required diagnostic probe).
 */
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on default-deny test doc still confirms live network reachability
    return true;
  }
}

/**
 * Upserts the signed-in Firebase user's profile in /users/{uid}.
 * Strictly enforces role: 'owner' ONLY for verified reynaldijulian05@gmail.com.
 */
export async function syncFirebaseUserToFirestore(
  profile: UserAccountProfile
): Promise<void> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser || currentUser.uid !== profile.uid) return;

  const userRef = doc(firestoreDb, 'users', profile.uid);
  const path = `users/${profile.uid}`;

  try {
    const existing = await getDoc(userRef);
    const now = new Date().toISOString();
    const strictRole =
      isOwnerEmail(profile.email) && currentUser.emailVerified ? 'owner' : 'user';

    if (!existing.exists()) {
      await setDoc(userRef, {
        uid: profile.uid,
        email: profile.email,
        displayName: profile.displayName.slice(0, 100),
        role: strictRole,
        accountCategory:
          strictRole === 'owner'
            ? 'platform_owner'
            : profile.accountCategory ?? 'worker',
        status: 'active',
        assignedStoreIds: strictRole === 'owner' ? ['*'] : [],
        ...(profile.whatsapp ? { whatsapp: profile.whatsapp.slice(0, 40) } : {}),
        ...(profile.contactEmail ? { contactEmail: profile.contactEmail.slice(0, 160) } : {}),
        ...(profile.businessNote ? { businessNote: profile.businessNote.slice(0, 200) } : {}),
        ...(profile.driveAccountFileId
          ? { driveAccountFileId: profile.driveAccountFileId.slice(0, 160) }
          : {}),
        createdAt: profile.createdAt || now,
        updatedAt: now,
      });
    } else {
      await updateDoc(userRef, {
        displayName: profile.displayName.slice(0, 100),
        ...(profile.whatsapp ? { whatsapp: profile.whatsapp.slice(0, 40) } : {}),
        ...(profile.contactEmail ? { contactEmail: profile.contactEmail.slice(0, 160) } : {}),
        ...(profile.businessNote ? { businessNote: profile.businessNote.slice(0, 200) } : {}),
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listFirestoreUsersAsOwner(): Promise<UserAccountProfile[]> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser || !isOwnerEmail(currentUser.email)) return [];

  try {
    const snap = await getDocs(collection(firestoreDb, 'users'));
    return snap.docs.map((d) => {
      const data = d.data();
      const email = typeof data.email === 'string' ? data.email : '';
      return {
        uid: typeof data.uid === 'string' ? data.uid : d.id,
        email,
        displayName: typeof data.displayName === 'string' ? data.displayName : email,
        role: isOwnerEmail(email) ? 'owner' : 'user',
        accountCategory: isOwnerEmail(email)
          ? 'platform_owner'
          : data.accountCategory === 'business_owner'
            ? 'business_owner'
            : 'worker',
        status: data.status === 'suspended' ? 'suspended' : 'active',
        authProvider: 'google',
        assignedStoreIds: Array.isArray(data.assignedStoreIds)
          ? data.assignedStoreIds.map(String)
          : isOwnerEmail(email)
            ? ['*']
            : [],
        whatsapp: typeof data.whatsapp === 'string' ? data.whatsapp : undefined,
        businessNote: typeof data.businessNote === 'string' ? data.businessNote : undefined,
        driveAccountFileId:
          typeof data.driveAccountFileId === 'string' ? data.driveAccountFileId : undefined,
        createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function updateFirestoreUserAsOwner(
  profile: UserAccountProfile
): Promise<void> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser || !isOwnerEmail(currentUser.email)) return;

  const userRef = doc(firestoreDb, 'users', profile.uid);
  const path = `users/${profile.uid}`;
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    await updateDoc(userRef, {
      displayName: profile.displayName.slice(0, 100),
      status: isOwnerEmail(profile.email) ? 'active' : profile.status,
      assignedStoreIds: isOwnerEmail(profile.email) ? ['*'] : profile.assignedStoreIds,
      ...(profile.driveAccountFileId
        ? { driveAccountFileId: profile.driveAccountFileId.slice(0, 160) }
        : {}),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreUserAsOwner(uid: string): Promise<void> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser || !isOwnerEmail(currentUser.email)) return;

  const userRef = doc(firestoreDb, 'users', uid);
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    await deleteDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
