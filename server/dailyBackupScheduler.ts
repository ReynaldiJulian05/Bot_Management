import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DailyBackupBotResult,
  DailyBackupRunRecord,
  DailyBackupRunState,
  DailyBackupScheduleConfig,
  DailyBackupStatusSnapshot,
  DailyBackupTriggerSource,
  DriveArchiveFile,
  OrderRecord,
  StoreBot,
} from '../src/types';
import {
  INITIAL_DRIVE_ARCHIVE,
  INITIAL_ORDERS,
  INITIAL_STORES,
} from '../src/data/seedStores';
import {
  DEFAULT_DAILY_BACKUP_SCHEDULE,
  buildDailyBotBackupArchiveRecord,
  computeNextDailyBackupRunIso,
  sanitizeDailyBackupSchedule,
  sanitizeUserAccountForBackup,
  shouldTriggerScheduledDailyBackup,
} from '../src/utils/dailyBackupLogic';
import { getUtcDateKey } from '../src/utils/geminiUsageLogic';
import { flattenStoreProducts } from '../src/utils/posLogic';
import { isValidStoreId } from '../src/utils/rateLimitLogic';
import { accountAuthService } from './accountAuthService';
import { googleDriveService, type DriveRootFolderMap } from './googleDriveService';

const BACKUP_STATE_DIR = path.resolve(process.cwd(), 'data', 'backups');
const BACKUP_STATUS_FILE = path.join(BACKUP_STATE_DIR, 'daily-backup-status.json');
const DRIVE_MIRROR_ROOT = path.resolve(process.cwd(), 'data', 'drive-mirror');
const SCHEDULER_TICK_MS = 60_000;

interface PersistedDailyBackupState {
  schedule: DailyBackupScheduleConfig;
  lastRunDateKey: string | null;
  recentRuns: DailyBackupRunRecord[];
}

export interface RunDailyBackupOptions {
  triggerSource: DailyBackupTriggerSource;
  oauthAccessToken?: string;
  userRootFolderIds?: Partial<DriveRootFolderMap>;
  storesSnapshot?: Array<Pick<StoreBot, 'id' | 'storeName' | 'businessType' | 'ownerName' | 'status' | 'categories'>>;
  ordersSnapshot?: OrderRecord[];
  archiveFilesSnapshot?: DriveArchiveFile[];
}

async function readMirrorJsonFiles(
  category: 'Logs' | 'UserData',
  botId: string
): Promise<Array<Record<string, unknown>>> {
  const dir = path.resolve(DRIVE_MIRROR_ROOT, category, botId);
  if (!dir.startsWith(DRIVE_MIRROR_ROOT + path.sep)) {
    return [];
  }

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const jsonFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .slice(0, 200);

    const records: Array<Record<string, unknown>> = [];
    for (const file of jsonFiles) {
      try {
        const fullPath = path.resolve(dir, file.name);
        if (!fullPath.startsWith(dir + path.sep)) continue;
        const raw = await fs.readFile(fullPath, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        records.push({
          fileName: file.name,
          source: 'server_mirror',
          ...parsed,
        });
      } catch {
        // Skip unreadable/corrupted mirror file without failing entire backup
      }
    }
    return records;
  } catch {
    return [];
  }
}

class DailyDriveBackupScheduler {
  private state: PersistedDailyBackupState | null = null;
  private timer: NodeJS.Timeout | null = null;
  private isRunningBackup = false;
  private activeRunPromise: Promise<{
    run: DailyBackupRunRecord;
    createdArchives: DriveArchiveFile[];
    status: DailyBackupStatusSnapshot;
  }> | null = null;

  private async loadState(): Promise<PersistedDailyBackupState> {
    if (this.state) return this.state;

    try {
      const raw = await fs.readFile(BACKUP_STATUS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedDailyBackupState>;
      this.state = {
        schedule: sanitizeDailyBackupSchedule(
          parsed.schedule ?? DEFAULT_DAILY_BACKUP_SCHEDULE
        ),
        lastRunDateKey:
          typeof parsed.lastRunDateKey === 'string' ? parsed.lastRunDateKey : null,
        recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns.slice(0, 14) : [],
      };
      return this.state;
    } catch {
      this.state = {
        schedule: { ...DEFAULT_DAILY_BACKUP_SCHEDULE },
        lastRunDateKey: null,
        recentRuns: [],
      };
      return this.state;
    }
  }

  private async persistState(): Promise<void> {
    if (!this.state) return;
    try {
      await fs.mkdir(BACKUP_STATE_DIR, { recursive: true });
      await fs.writeFile(
        BACKUP_STATUS_FILE,
        JSON.stringify(this.state, null, 2),
        'utf8'
      );
    } catch {
      // Keep running even if status file cannot be written
    }
  }

  public start(): void {
    if (this.timer) return;
    void this.loadState().then(() => {
      void this.tickScheduler();
    });
    this.timer = setInterval(() => {
      void this.tickScheduler();
    }, SCHEDULER_TICK_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tickScheduler(): Promise<void> {
    if (this.isRunningBackup) return;
    const state = await this.loadState();
    const now = new Date();
    if (shouldTriggerScheduledDailyBackup(now, state.schedule, state.lastRunDateKey)) {
      console.log(
        `[DailyBackupScheduler] Triggering automated daily store backup for ${getUtcDateKey(now)}...`
      );
      try {
        await this.runBackupNow({ triggerSource: 'scheduled_daily' });
      } catch (err) {
        console.error(
          '[DailyBackupScheduler] Automated daily backup failed:',
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  public async getStatusSnapshot(options?: {
    hasUserOAuthToken?: boolean;
  }): Promise<DailyBackupStatusSnapshot> {
    const state = await this.loadState();
    const driveStatus = googleDriveService.getStatus();
    const liveDriveReady =
      Boolean(options?.hasUserOAuthToken) || driveStatus.serviceAccountConnected;

    const lastRun = state.recentRuns[0] ?? null;
    const currentState: DailyBackupRunState = this.isRunningBackup
      ? 'running'
      : lastRun
        ? lastRun.status
        : 'idle';

    return {
      schedulerRunning: Boolean(this.timer),
      currentState,
      schedule: state.schedule,
      driveDeliveryMode: liveDriveReady ? 'google_drive_live' : 'local_mirror_ready',
      driveDeliveryLabel: options?.hasUserOAuthToken
        ? 'Google Drive Live (Owner OAuth Session)'
        : driveStatus.serviceAccountConnected
          ? 'Google Drive Live (24/7 Service Account)'
          : 'Confined Server Mirror (Connect Google Drive OAuth or Service Account for Cloud Upload)',
      nextScheduledRunAt: computeNextDailyBackupRunIso(
        new Date(),
        state.schedule,
        state.lastRunDateKey
      ),
      lastRunDateKey: state.lastRunDateKey,
      lastRun,
      recentRuns: state.recentRuns,
    };
  }

  public async updateSchedule(
    patch: Partial<DailyBackupScheduleConfig>,
    options?: { hasUserOAuthToken?: boolean }
  ): Promise<DailyBackupStatusSnapshot> {
    const state = await this.loadState();
    state.schedule = sanitizeDailyBackupSchedule(patch, state.schedule);
    await this.persistState();
    return this.getStatusSnapshot(options);
  }

  public async runBackupNow(options: RunDailyBackupOptions): Promise<{
    run: DailyBackupRunRecord;
    createdArchives: DriveArchiveFile[];
    status: DailyBackupStatusSnapshot;
  }> {
    if (this.activeRunPromise) {
      return this.activeRunPromise;
    }

    this.activeRunPromise = this.executeBackup(options).finally(() => {
      this.activeRunPromise = null;
      this.isRunningBackup = false;
    });

    return this.activeRunPromise;
  }

  private async executeBackup(options: RunDailyBackupOptions): Promise<{
    run: DailyBackupRunRecord;
    createdArchives: DriveArchiveFile[];
    status: DailyBackupStatusSnapshot;
  }> {
    this.isRunningBackup = true;
    const state = await this.loadState();
    const startedAtDate = new Date();
    const startedAt = startedAtDate.toISOString();
    const dateKey = getUtcDateKey(startedAtDate);
    const runId = `bkp-run-${dateKey}-${crypto.randomBytes(3).toString('hex')}`;

    const sourceStores =
      Array.isArray(options.storesSnapshot) && options.storesSnapshot.length > 0
        ? options.storesSnapshot.filter((s) => isValidStoreId(s.id)).slice(0, 50)
        : INITIAL_STORES;

    const sourceOrders =
      Array.isArray(options.ordersSnapshot) && options.ordersSnapshot.length > 0
        ? options.ordersSnapshot
        : INITIAL_ORDERS;

    const sourceArchiveFiles =
      Array.isArray(options.archiveFilesSnapshot) && options.archiveFilesSnapshot.length > 0
        ? options.archiveFilesSnapshot
        : INITIAL_DRIVE_ARCHIVE;

    const allAccounts = await accountAuthService.listAllAccounts().catch(() => []);
    const sanitizedAccounts = allAccounts.map(sanitizeUserAccountForBackup);

    const botResults: DailyBackupBotResult[] = [];
    const createdArchives: DriveArchiveFile[] = [];

    for (const store of sourceStores) {
      const safeStoreId = store.id.trim().toLowerCase();

      // 1. Gather store logs (server mirror + live/seed archive entries)
      const mirrorLogs = await readMirrorJsonFiles('Logs', safeStoreId);
      const mirrorLogNames = new Set(mirrorLogs.map((l) => String(l.fileName ?? '')));
      const extraArchiveLogs = sourceArchiveFiles
        .filter(
          (f) =>
            f.storeId.toLowerCase() === safeStoreId &&
            f.rootCategory === 'Logs' &&
            !mirrorLogNames.has(f.fileName)
        )
        .map((f) => ({
          fileName: f.fileName,
          source: 'workspace_ledger',
          intentTag: f.intentTag,
          recordId: f.recordId,
          customerName: f.customerName,
          createdAt: f.createdAt,
          payload: f.payload,
        }));
      const combinedLogs = [...mirrorLogs, ...extraArchiveLogs];

      // 2. Gather store transactions (orders)
      const storeTransactions = sourceOrders.filter(
        (ord) => ord.storeId.toLowerCase() === safeStoreId
      );

      // 3. Gather store customer userData + sanitized assigned accounts
      const mirrorUserData = await readMirrorJsonFiles('UserData', safeStoreId);
      const mirrorUserNames = new Set(mirrorUserData.map((u) => String(u.fileName ?? '')));
      const extraArchiveUsers = sourceArchiveFiles
        .filter(
          (f) =>
            f.storeId.toLowerCase() === safeStoreId &&
            f.rootCategory === 'UserData' &&
            !mirrorUserNames.has(f.fileName)
        )
        .map((f) => ({
          fileName: f.fileName,
          source: 'workspace_ledger',
          customerId: f.customerId,
          customerName: f.customerName,
          intentTag: f.intentTag,
          createdAt: f.createdAt,
          payload: f.payload,
        }));
      const customerRecords = [...mirrorUserData, ...extraArchiveUsers];

      const assignedAccounts = sanitizedAccounts.filter(
        (acc) =>
          acc.role === 'owner' ||
          acc.assignedStoreIds.includes('*') ||
          acc.assignedStoreIds.includes(safeStoreId)
      );

      const archiveRecord = buildDailyBotBackupArchiveRecord({
        storeId: safeStoreId,
        storeName: store.storeName,
        date: startedAtDate,
        triggerSource: options.triggerSource,
        logs: combinedLogs,
        transactions: storeTransactions,
        userData: {
          customerRecords,
          assignedAccounts,
        },
        storeMeta: {
          businessType: store.businessType,
          ownerName: store.ownerName,
          status: store.status,
          productCount: Array.isArray(store.categories)
            ? flattenStoreProducts(store as StoreBot).length
            : undefined,
        },
      });

      const serializedBytes = Buffer.byteLength(
        JSON.stringify(archiveRecord.payload),
        'utf8'
      );

      try {
        const saved = await googleDriveService.saveArchiveRecord(archiveRecord, {
          oauthAccessToken: options.oauthAccessToken,
          userRootFolderIds: options.userRootFolderIds,
        });

        const enrichedArchive: DriveArchiveFile = {
          ...archiveRecord,
          syncStatus: saved.syncStatus,
          driveFileId: saved.driveFileId,
          driveWebViewLink: saved.driveWebViewLink,
        };
        createdArchives.push(enrichedArchive);

        botResults.push({
          storeId: safeStoreId,
          storeName: store.storeName,
          folderPath: `/Backups/${safeStoreId}/`,
          fileName: archiveRecord.fileName,
          syncStatus: saved.syncStatus,
          driveFileId: saved.driveFileId,
          driveWebViewLink: saved.driveWebViewLink,
          localRelativePath: saved.localRelativePath,
          counts: {
            logs: combinedLogs.length,
            transactions: storeTransactions.length,
            userData: customerRecords.length + assignedAccounts.length,
          },
          sizeBytes: serializedBytes,
        });
      } catch (err) {
        botResults.push({
          storeId: safeStoreId,
          storeName: store.storeName,
          folderPath: `/Backups/${safeStoreId}/`,
          fileName: archiveRecord.fileName,
          syncStatus: 'failed',
          counts: {
            logs: combinedLogs.length,
            transactions: storeTransactions.length,
            userData: customerRecords.length + assignedAccounts.length,
          },
          sizeBytes: serializedBytes,
          error: err instanceof Error ? err.message : 'Backup write failed.',
        });
      }
    }

    const syncedDriveCount = botResults.filter((b) => b.syncStatus === 'synced_drive').length;
    const localMirrorCount = botResults.filter(
      (b) => b.syncStatus === 'saved_local_mirror'
    ).length;
    const failedCount = botResults.filter((b) => b.syncStatus === 'failed').length;

    const totalLogsArchived = botResults.reduce((acc, b) => acc + b.counts.logs, 0);
    const totalTransactionsArchived = botResults.reduce(
      (acc, b) => acc + b.counts.transactions,
      0
    );
    const totalUserRecordsArchived = botResults.reduce(
      (acc, b) => acc + b.counts.userData,
      0
    );

    const statusKind: DailyBackupRunRecord['status'] =
      failedCount === 0
        ? 'succeeded'
        : failedCount === botResults.length
          ? 'failed'
          : 'partial';

    const deliverySummary =
      syncedDriveCount > 0 && localMirrorCount === 0
        ? `Uploaded ${syncedDriveCount} store archives to Google Drive /Backups/<botId>/.`
        : syncedDriveCount > 0
          ? `Uploaded ${syncedDriveCount} to Google Drive and mirrored ${localMirrorCount} locally.`
          : `Archived ${localMirrorCount} store snapshots to confined /Backups/<botId>/ mirror.`;

    const runRecord: DailyBackupRunRecord = {
      runId,
      dateKey,
      startedAt,
      completedAt: new Date().toISOString(),
      triggerSource: options.triggerSource,
      status: statusKind,
      totalStores: botResults.length,
      syncedDriveCount,
      localMirrorCount,
      failedCount,
      totalLogsArchived,
      totalTransactionsArchived,
      totalUserRecordsArchived,
      bots: botResults,
      summaryNote:
        failedCount > 0
          ? `${deliverySummary} (${failedCount} store ${failedCount === 1 ? 'backup' : 'backups'} failed.)`
          : deliverySummary,
    };

    state.lastRunDateKey = dateKey;
    state.recentRuns = [runRecord, ...state.recentRuns].slice(0, 14);
    await this.persistState();

    const snapshot = await this.getStatusSnapshot({
      hasUserOAuthToken: Boolean(options.oauthAccessToken),
    });

    return {
      run: runRecord,
      createdArchives,
      status: snapshot,
    };
  }
}

export const dailyBackupScheduler = new DailyDriveBackupScheduler();
