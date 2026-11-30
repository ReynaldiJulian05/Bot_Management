import type {
  DailyBackupScheduleConfig,
  DriveArchiveFile,
  OrderRecord,
  UserAccountProfile,
} from '../types';
import { sanitizeSegment } from './driveNaming';

export function getUtcDateKey(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const DEFAULT_DAILY_BACKUP_SCHEDULE: DailyBackupScheduleConfig = {
  enabled: true,
  scheduleHourUtc: 2, // 02:00 UTC (09:00 WIB)
  scheduleMinuteUtc: 0,
  retentionLabel: 'Daily JSON Archive (/Backups/<botId>/)',
};

export function sanitizeDailyBackupSchedule(
  input: Partial<DailyBackupScheduleConfig>,
  fallback: DailyBackupScheduleConfig = DEFAULT_DAILY_BACKUP_SCHEDULE
): DailyBackupScheduleConfig {
  const hour =
    typeof input.scheduleHourUtc === 'number' && Number.isFinite(input.scheduleHourUtc)
      ? Math.min(23, Math.max(0, Math.floor(input.scheduleHourUtc)))
      : fallback.scheduleHourUtc;
  const minute =
    typeof input.scheduleMinuteUtc === 'number' && Number.isFinite(input.scheduleMinuteUtc)
      ? Math.min(59, Math.max(0, Math.floor(input.scheduleMinuteUtc)))
      : fallback.scheduleMinuteUtc;
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : fallback.enabled;

  return {
    enabled,
    scheduleHourUtc: hour,
    scheduleMinuteUtc: minute,
    retentionLabel: fallback.retentionLabel,
  };
}

/**
 * Calculates the next scheduled UTC timestamp for the daily automated backup job.
 */
export function computeNextDailyBackupRunIso(
  now: Date,
  config: DailyBackupScheduleConfig,
  lastRunDateKey: string | null
): string | null {
  if (!config.enabled) return null;

  const todayKey = getUtcDateKey(now);
  const candidate = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      config.scheduleHourUtc,
      config.scheduleMinuteUtc,
      0,
      0
    )
  );

  // If today's backup already ran OR the scheduled UTC slot has passed, schedule tomorrow
  if (lastRunDateKey === todayKey || candidate.getTime() <= now.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }

  return candidate.toISOString();
}

/**
 * Determines whether the background scheduler should fire the daily automated backup right now.
 */
export function shouldTriggerScheduledDailyBackup(
  now: Date,
  config: DailyBackupScheduleConfig,
  lastRunDateKey: string | null
): boolean {
  if (!config.enabled) return false;
  const todayKey = getUtcDateKey(now);
  if (lastRunDateKey === todayKey) return false;

  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const scheduledMinutes = config.scheduleHourUtc * 60 + config.scheduleMinuteUtc;
  return currentMinutes >= scheduledMinutes;
}

export interface SanitizedBackupUserRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserAccountProfile['role'];
  status: UserAccountProfile['status'];
  assignedStoreIds: string[];
  whatsapp?: string;
  updatedAt: string;
}

/**
 * Strips any internal auth credentials/secrets and keeps only safe profile metadata for backup archives.
 */
export function sanitizeUserAccountForBackup(
  account: UserAccountProfile
): SanitizedBackupUserRecord {
  return {
    uid: account.uid,
    email: account.email,
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    assignedStoreIds: [...account.assignedStoreIds],
    whatsapp: account.whatsapp,
    updatedAt: account.updatedAt,
  };
}

/**
 * Builds a structured daily backup DriveArchiveFile strictly routed to Backups/<botId>/
 * containing all store logs, transactions (orders), and associated user data.
 */
export function buildDailyBotBackupArchiveRecord(params: {
  storeId: string;
  storeName: string;
  date?: Date;
  triggerSource: 'scheduled_daily' | 'manual_owner';
  logs: Array<Record<string, unknown>>;
  transactions: OrderRecord[];
  userData: {
    customerRecords: Array<Record<string, unknown>>;
    assignedAccounts: SanitizedBackupUserRecord[];
  };
  storeMeta?: {
    businessType?: string;
    ownerName?: string;
    status?: string;
    productCount?: number;
  };
}): DriveArchiveFile {
  const now = params.date ?? new Date();
  const dateKey = getUtcDateKey(now);
  const safeStoreId = sanitizeSegment(params.storeId, 'bot1').toLowerCase();
  const safeStoreSlug = sanitizeSegment(params.storeName, 'Store');
  const timeStampCompact = `${String(now.getUTCHours()).padStart(2, '0')}${String(
    now.getUTCMinutes()
  ).padStart(2, '0')}`;

  const fileName = `${safeStoreSlug}_${dateKey}_DAILY-BACKUP_${safeStoreId}_${timeStampCompact}_102.json`;

  return {
    id: `backup-${safeStoreId}-${dateKey}-${now.getTime()}`,
    fileName,
    rootCategory: 'Backups',
    folderPath: `Backups/${safeStoreId}/`,
    storeId: safeStoreId,
    storeName: params.storeName,
    customerId: 'daily-backup-scheduler',
    customerName: 'Automated Daily Archive',
    intentTag: 'order-detail',
    recordType: 'log',
    recordId: `BKP-${safeStoreId.toUpperCase()}-${dateKey.replace(/-/g, '')}-102`,
    createdAt: now.toISOString(),
    syncStatus: 'saved_local_mirror',
    payload: {
      schemaVersion: '1.0',
      backupType: 'daily_store_archive',
      triggerSource: params.triggerSource,
      archivedDateUtc: dateKey,
      archivedAt: now.toISOString(),
      targetFolder: `/Backups/${safeStoreId}/`,
      store: {
        storeId: safeStoreId,
        storeName: params.storeName,
        ...(params.storeMeta ?? {}),
      },
      summary: {
        logsCount: params.logs.length,
        transactionsCount: params.transactions.length,
        customerRecordsCount: params.userData.customerRecords.length,
        assignedAccountsCount: params.userData.assignedAccounts.length,
      },
      logs: params.logs,
      transactions: params.transactions,
      userData: params.userData,
    },
  };
}

export function formatUtcHourMinute(hourUtc: number, minuteUtc: number = 0): string {
  return `${String(hourUtc).padStart(2, '0')}:${String(minuteUtc).padStart(2, '0')} UTC`;
}
