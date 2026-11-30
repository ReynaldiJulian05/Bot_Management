import type { DriveRootCategory } from '../types';
import { DRIVE_CONTAINER_NAME } from './driveFolderId';
import { sanitizeSegment } from './driveNaming';

export interface PlannedSubfolder {
  rootCategory: DriveRootCategory;
  folderName: string;
  displayPath: string;
}

export interface DriveHierarchyPlan {
  containerName: string;
  rootCategories: DriveRootCategory[];
  storeIds: string[];
  subfolders: PlannedSubfolder[];
  totalFoldersToEnsure: number;
}

export interface ProvisionedSubfolderResult {
  rootCategory: DriveRootCategory;
  folderName: string;
  displayPath: string;
  folderId: string;
  webViewLink: string;
  created: boolean;
}

export interface ProvisionedDriveHierarchy {
  containerFolderId?: string;
  containerWebViewLink?: string;
  roots: Record<DriveRootCategory, string>;
  rootLinks: Record<DriveRootCategory, string>;
  subfolders: ProvisionedSubfolderResult[];
  summary: {
    totalEnsured: number;
    createdCount: number;
    existingCount: number;
  };
  provisionedAt: string;
}

export const DRIVE_ROOT_DISPLAY_NAMES: Record<DriveRootCategory, string> = {
  AppStorage: 'AppStorage',
  Logs: 'Logs',
  UserData: 'UserData',
  Backups: 'Backups',
  Accounts: 'Accounts',
};

export const STORE_SUBFOLDER_ROOTS: readonly DriveRootCategory[] = [
  'AppStorage',
  'Logs',
  'UserData',
  'Backups',
] as const;

export const ACCOUNT_SUBFOLDERS: readonly string[] = ['owner', 'users'] as const;

/**
 * Normalizes and deduplicates store bot IDs for safe Drive folder naming.
 */
export function normalizeStoreIdsForDrive(rawStoreIds: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawStoreIds) {
    if (typeof raw !== 'string') continue;
    const clean = sanitizeSegment(raw, '').toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    normalized.push(clean);
  }
  return normalized.slice(0, 50);
}

/**
 * Builds the deterministic Google Drive folder & subfolder provisioning plan inside AppProgram:
 * - 5 root categories (AppStorage, Logs, UserData, Backups, Accounts)
 * - Per-store subfolders under AppStorage, Logs, UserData, Backups
 * - Account role subfolders under Accounts (owner, users)
 */
export function buildDriveSubfolderPlan(
  rawStoreIds: string[],
  options?: { includeAccountsSubfolders?: boolean }
): DriveHierarchyPlan {
  const includeAccounts = options?.includeAccountsSubfolders ?? true;
  const storeIds = normalizeStoreIdsForDrive(rawStoreIds);
  const rootCategories: DriveRootCategory[] = includeAccounts
    ? ['AppStorage', 'Logs', 'UserData', 'Backups', 'Accounts']
    : ['AppStorage', 'Logs', 'UserData', 'Backups'];

  const subfolders: PlannedSubfolder[] = [];

  for (const storeId of storeIds) {
    for (const rootCategory of STORE_SUBFOLDER_ROOTS) {
      subfolders.push({
        rootCategory,
        folderName: storeId,
        displayPath: `${DRIVE_ROOT_DISPLAY_NAMES[rootCategory]}/${storeId}/`,
      });
    }
  }

  if (includeAccounts) {
    for (const accountSub of ACCOUNT_SUBFOLDERS) {
      subfolders.push({
        rootCategory: 'Accounts',
        folderName: accountSub,
        displayPath: `Accounts/${accountSub}/`,
      });
    }
  }

  return {
    containerName: DRIVE_CONTAINER_NAME,
    rootCategories,
    storeIds,
    subfolders,
    totalFoldersToEnsure: rootCategories.length + subfolders.length,
  };
}

export function buildDriveFolderUrl(folderId: string): string {
  const cleanId = folderId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleanId ? `https://drive.google.com/drive/folders/${cleanId}` : '';
}

export function summarizeProvisionedResults(
  entries: Array<{ created: boolean }>
): { totalEnsured: number; createdCount: number; existingCount: number } {
  let createdCount = 0;
  let existingCount = 0;
  for (const entry of entries) {
    if (entry.created) {
      createdCount += 1;
    } else {
      existingCount += 1;
    }
  }
  return {
    totalEnsured: entries.length,
    createdCount,
    existingCount,
  };
}
