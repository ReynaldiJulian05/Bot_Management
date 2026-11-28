import type {
  DailyBackupRunRecord,
  DailyBackupScheduleConfig,
  DailyBackupStatusSnapshot,
  DriveArchiveFile,
  GeminiDailyUsageSnapshot,
  GeminiUsageQuotaConfig,
  OrderRecord,
  StoreBot,
} from '../types';
import type { UserDriveFolderIds } from '../components/DriveCloudView';

export async function fetchGeminiUsageSnapshot(
  sessionToken: string
): Promise<GeminiDailyUsageSnapshot> {
  const res = await fetch('/api/telemetry/gemini-usage', {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });
  const data = (await res.json()) as GeminiDailyUsageSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load Gemini AI usage telemetry.');
  }
  return data;
}

export async function updateGeminiUsageQuotas(
  sessionToken: string,
  quotas: Partial<GeminiUsageQuotaConfig>
): Promise<GeminiDailyUsageSnapshot> {
  const res = await fetch('/api/telemetry/gemini-usage/quotas', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify(quotas),
  });
  const data = (await res.json()) as GeminiDailyUsageSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update Gemini usage quotas.');
  }
  return data;
}

export async function resetGeminiUsageCountersApi(
  sessionToken: string
): Promise<GeminiDailyUsageSnapshot> {
  const res = await fetch('/api/telemetry/gemini-usage/reset', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });
  const data = (await res.json()) as GeminiDailyUsageSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to reset Gemini usage counters.');
  }
  return data;
}

export async function fetchDailyBackupStatus(
  sessionToken: string,
  driveAccessToken?: string | null
): Promise<DailyBackupStatusSnapshot> {
  const res = await fetch('/api/backups/daily-status', {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      ...(driveAccessToken ? { 'x-drive-access-token': driveAccessToken } : {}),
    },
  });
  const data = (await res.json()) as DailyBackupStatusSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load automated daily backup status.');
  }
  return data;
}

export async function updateDailyBackupScheduleApi(params: {
  sessionToken: string;
  driveAccessToken?: string | null;
  schedule: Partial<DailyBackupScheduleConfig>;
}): Promise<DailyBackupStatusSnapshot> {
  const res = await fetch('/api/backups/schedule', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.sessionToken}`,
      ...(params.driveAccessToken
        ? { 'x-drive-access-token': params.driveAccessToken }
        : {}),
    },
    body: JSON.stringify(params.schedule),
  });
  const data = (await res.json()) as DailyBackupStatusSnapshot & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update daily backup schedule.');
  }
  return data;
}

export async function triggerDailyBackupNowApi(params: {
  sessionToken: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: UserDriveFolderIds;
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
}): Promise<{
  run: DailyBackupRunRecord;
  createdArchives: DriveArchiveFile[];
  status: DailyBackupStatusSnapshot;
}> {
  const res = await fetch('/api/backups/run-now', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.sessionToken}`,
      ...(params.driveAccessToken
        ? { 'x-drive-access-token': params.driveAccessToken }
        : {}),
    },
    body: JSON.stringify({
      userRootFolderIds: params.userRootFolderIds,
      stores: params.stores,
      orders: params.orders,
      archiveFiles: params.archiveFiles,
    }),
  });
  const data = (await res.json()) as {
    run: DailyBackupRunRecord;
    createdArchives: DriveArchiveFile[];
    status: DailyBackupStatusSnapshot;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Daily backup execution failed.');
  }
  return data;
}
