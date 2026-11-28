import type {
  AccountStatus,
  DriveArchiveFile,
  UserAccountProfile,
} from '../types';
import type { UserDriveFolderIds } from '../components/DriveCloudView';

export interface AuthSessionResponse {
  account: UserAccountProfile;
  token: string;
  driveArchive?: DriveArchiveFile;
}

export async function registerPublicAccount(payload: {
  email: string;
  displayName: string;
  password: string;
  whatsapp?: string;
  businessNote?: string;
}): Promise<AuthSessionResponse> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Account registration failed.');
  }
  return data as AuthSessionResponse;
}

export async function loginWithEmailPassword(
  email: string,
  password: string
): Promise<AuthSessionResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Sign in failed.');
  }
  return data as AuthSessionResponse;
}

export async function exchangeFirebaseIdToken(params: {
  idToken: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<AuthSessionResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch('/api/auth/firebase-session', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      idToken: params.idToken,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to verify Google Sign-In session.');
  }
  return data as AuthSessionResponse;
}

export async function fetchAllAccountsAsOwner(
  sessionToken: string
): Promise<UserAccountProfile[]> {
  const res = await fetch('/api/accounts', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load accounts.');
  }
  return (data.accounts ?? []) as UserAccountProfile[];
}

export async function updateAccountAsOwner(params: {
  sessionToken: string;
  uid: string;
  patch: {
    status?: AccountStatus;
    assignedStoreIds?: string[];
    displayName?: string;
    whatsapp?: string;
    businessNote?: string;
  };
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch(`/api/accounts/${encodeURIComponent(params.uid)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      ...params.patch,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update account.');
  }
  return data as { account: UserAccountProfile; driveArchive: DriveArchiveFile };
}

export async function syncAccountToDriveAsOwner(params: {
  sessionToken: string;
  uid: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch(`/api/accounts/${encodeURIComponent(params.uid)}/sync-drive`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ userRootFolderIds: params.userRootFolderIds }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to sync account to Google Drive Accounts folder.');
  }
  return data as { account: UserAccountProfile; driveArchive: DriveArchiveFile };
}

export async function deleteAccountAsOwner(
  sessionToken: string,
  uid: string
): Promise<void> {
  const res = await fetch(`/api/accounts/${encodeURIComponent(uid)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to delete account.');
  }
}

export async function setOwnerBackupPasswordApi(
  sessionToken: string,
  password: string
): Promise<void> {
  const res = await fetch('/api/auth/owner-password', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to set Owner backup password.');
  }
}

export async function updateSelfProfileApi(params: {
  sessionToken: string;
  displayName: string;
  email?: string;
  contactEmail?: string;
  whatsapp?: string;
  businessNote?: string;
  currentPasswordForEmailChange?: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<AuthSessionResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch('/api/auth/me', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      displayName: params.displayName,
      email: params.email,
      contactEmail: params.contactEmail,
      whatsapp: params.whatsapp,
      businessNote: params.businessNote,
      currentPasswordForEmailChange: params.currentPasswordForEmailChange,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update account profile.');
  }
  return data as AuthSessionResponse;
}

export async function changeSelfPasswordApi(params: {
  sessionToken: string;
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ account: UserAccountProfile }> {
  const res = await fetch('/api/auth/change-password', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      currentPassword: params.currentPassword ?? '',
      newPassword: params.newPassword,
      confirmPassword: params.confirmPassword,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update password.');
  }
  return data as { account: UserAccountProfile };
}

