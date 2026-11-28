import type {
  AccountRole,
  DriveArchiveFile,
  UserAccountProfile,
  WorkspaceNavTab,
} from '../types';
import { buildAccountArchiveFileName, formatDateStamp } from './driveNaming';

/**
 * Sole Owner/Admin email address.
 * Every other account is strictly assigned the standard 'user' role and can never obtain owner privileges.
 */
export const OWNER_ADMIN_EMAIL = 'reynaldijulian05@gmail.com';

export const ALL_WORKSPACE_TABS: readonly WorkspaceNavTab[] = [
  'station',
  'analytics',
  'pos',
  'simulator',
  'tracking',
  'drive',
  'architecture',
  'accounts',
  'settings',
] as const;

/**
 * Standard users are restricted strictly to Store/Stock/Social Media management,
 * Discord Bot Simulator, Expedition Tracking, and their own Account Settings.
 */
export const USER_ALLOWED_TABS: readonly WorkspaceNavTab[] = [
  'pos',
  'simulator',
  'tracking',
  'settings',
] as const;

export const OWNER_ONLY_TABS: readonly WorkspaceNavTab[] = [
  'station',
  'analytics',
  'drive',
  'architecture',
  'accounts',
] as const;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return normalizeEmail(email) === OWNER_ADMIN_EMAIL;
}

/**
 * Resolves account role strictly by email allowlist.
 * Only reynaldijulian05@gmail.com may ever receive 'owner'.
 */
export function resolveRoleForEmail(email: string): AccountRole {
  return isOwnerEmail(email) ? 'owner' : 'user';
}

export function canAccessTab(role: AccountRole, tab: WorkspaceNavTab): boolean {
  if (role === 'owner') {
    return ALL_WORKSPACE_TABS.includes(tab);
  }
  return USER_ALLOWED_TABS.includes(tab);
}

export function getDefaultTabForRole(role: AccountRole): WorkspaceNavTab {
  return role === 'owner' ? 'station' : 'pos';
}

export function canManageStore(
  account: Pick<UserAccountProfile, 'role' | 'status' | 'assignedStoreIds'>,
  storeId: string
): boolean {
  if (account.role === 'owner') return true;
  if (account.status !== 'active') return false;
  if (account.assignedStoreIds.includes('*')) return true;
  return account.assignedStoreIds.includes(storeId);
}

export function getAccessibleStoreIds(
  account: Pick<UserAccountProfile, 'role' | 'status' | 'assignedStoreIds'>,
  allStoreIds: string[]
): string[] {
  if (account.role === 'owner') return [...allStoreIds];
  if (account.status !== 'active') return [];
  if (account.assignedStoreIds.includes('*')) return [...allStoreIds];
  return allStoreIds.filter((id) => account.assignedStoreIds.includes(id));
}

export interface RegistrationValidationResult {
  valid: boolean;
  error?: string;
  normalizedEmail?: string;
  displayName?: string;
  whatsapp?: string;
  businessNote?: string;
}

const EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/**
 * Validates public registration payloads and explicitly blocks any attempt
 * to claim the reserved Owner/Admin email via public registration.
 */
export function validatePublicRegistrationInput(input: {
  email: string;
  displayName: string;
  password: string;
  whatsapp?: string;
  businessNote?: string;
}): RegistrationValidationResult {
  const displayName = input.displayName.trim();
  const normalizedEmail = normalizeEmail(input.email);
  const password = input.password;

  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: 'Display name must be between 2 and 100 characters.' };
  }
  if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 160) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (isOwnerEmail(normalizedEmail)) {
    return {
      valid: false,
      error:
        'reynaldijulian05@gmail.com is reserved exclusively for the verified Owner/Admin account. Please use Google Sign-In or Owner Login.',
    };
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }

  const whatsapp = (input.whatsapp ?? '').trim().slice(0, 40);
  const businessNote = (input.businessNote ?? '').trim().slice(0, 200);

  return {
    valid: true,
    normalizedEmail,
    displayName,
    whatsapp: whatsapp || undefined,
    businessNote: businessNote || undefined,
  };
}

/**
 * Builds a strictly sanitized Google Drive archive record for the `Accounts/` folder.
 * Never includes password hashes, salts, OAuth tokens, or session secrets.
 */
export function buildAccountDriveArchiveRecord(
  account: UserAccountProfile,
  date: Date = new Date()
): DriveArchiveFile {
  const dateStamp = formatDateStamp(date);
  const { fileName, recordId, folderPath } = buildAccountArchiveFileName({
    uid: account.uid,
    displayName: account.displayName,
    role: account.role,
    dateStamp,
  });

  const safeFolderSegment = account.role === 'owner' ? 'owner' : 'users';

  return {
    id: `acc-drv-${account.uid}-${date.getTime()}`,
    fileName,
    rootCategory: 'Accounts',
    folderPath,
    storeId: safeFolderSegment,
    storeName: account.role === 'owner' ? 'Owner Admin Account' : 'Store User Accounts',
    customerId: account.uid,
    customerName: account.displayName,
    intentTag: 'account-profile',
    recordType: 'account',
    recordId,
    createdAt: date.toISOString(),
    syncStatus: account.driveSyncStatus ?? 'saved_local_mirror',
    driveFileId: account.driveAccountFileId,
    payload: {
      schema: 'TSNChatbot.AccountProfile.v1',
      uid: account.uid,
      email: account.email,
      contactEmail: account.contactEmail ?? null,
      displayName: account.displayName,
      role: account.role,
      status: account.status,
      authProvider: account.authProvider,
      assignedStoreIds: account.assignedStoreIds,
      whatsapp: account.whatsapp ?? null,
      businessNote: account.businessNote ?? null,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      lastLoginAt: account.lastLoginAt ?? null,
    },
  };
}

export interface AccountsSummaryMetrics {
  totalAccounts: number;
  ownerCount: number;
  activeUsersCount: number;
  suspendedUsersCount: number;
  syncedToDriveCount: number;
}

export function summarizeAccounts(accounts: UserAccountProfile[]): AccountsSummaryMetrics {
  let ownerCount = 0;
  let activeUsersCount = 0;
  let suspendedUsersCount = 0;
  let syncedToDriveCount = 0;

  for (const acc of accounts) {
    if (acc.role === 'owner') {
      ownerCount += 1;
    } else if (acc.status === 'active') {
      activeUsersCount += 1;
    } else {
      suspendedUsersCount += 1;
    }
    if (acc.driveSyncStatus === 'synced_drive' || Boolean(acc.driveAccountFileId)) {
      syncedToDriveCount += 1;
    }
  }

  return {
    totalAccounts: accounts.length,
    ownerCount,
    activeUsersCount,
    suspendedUsersCount,
    syncedToDriveCount,
  };
}
