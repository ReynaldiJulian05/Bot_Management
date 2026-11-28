import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderArchive,
  HardDrive,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type {
  DailyBackupRunRecord,
  DailyBackupStatusSnapshot,
  DriveArchiveFile,
  OrderRecord,
  StoreBot,
} from '../types';
import type { UserDriveFolderIds } from './DriveCloudView';
import {
  fetchDailyBackupStatus,
  triggerDailyBackupNowApi,
  updateDailyBackupScheduleApi,
} from '../services/stationTelemetryService';
import { formatUtcHourMinute } from '../utils/dailyBackupLogic';

interface DailyBackupStatusWidgetProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  sessionToken: string | null;
  driveAccessToken: string | null;
  userFolderIds: UserDriveFolderIds;
  onBackupArchivesCreated: (
    archives: DriveArchiveFile[],
    run: DailyBackupRunRecord
  ) => void;
  onOpenDriveCloud: () => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not scheduled';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function DailyBackupStatusWidget({
  stores,
  orders,
  archiveFiles,
  sessionToken,
  driveAccessToken,
  userFolderIds,
  onBackupArchivesCreated,
  onOpenDriveCloud,
}: DailyBackupStatusWidgetProps) {
  const [status, setStatus] = useState<DailyBackupStatusSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRunningNow, setIsRunningNow] = useState(false);
  const [isUpdatingSchedule, setIsUpdatingSchedule] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState('');

  const loadStatus = useCallback(async () => {
    if (!sessionToken) return;
    setIsLoading(true);
    setErrorMsg('');
    try {
      const next = await fetchDailyBackupStatus(sessionToken, driveAccessToken);
      setStatus(next);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to fetch daily backup status.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [sessionToken, driveAccessToken]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleToggleEnabled = async () => {
    if (!sessionToken || !status) return;
    setIsUpdatingSchedule(true);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const next = await updateDailyBackupScheduleApi({
        sessionToken,
        driveAccessToken,
        schedule: { enabled: !status.schedule.enabled },
      });
      setStatus(next);
      setFeedbackMsg(
        next.schedule.enabled
          ? `Automated daily backup enabled (${formatUtcHourMinute(
              next.schedule.scheduleHourUtc,
              next.schedule.scheduleMinuteUtc
            )}).`
          : 'Automated daily backup schedule paused.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to update backup schedule.'
      );
    } finally {
      setIsUpdatingSchedule(false);
    }
  };

  const handleChangeHourUtc = async (hourUtc: number) => {
    if (!sessionToken) return;
    setIsUpdatingSchedule(true);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const next = await updateDailyBackupScheduleApi({
        sessionToken,
        driveAccessToken,
        schedule: { scheduleHourUtc: hourUtc, scheduleMinuteUtc: 0 },
      });
      setStatus(next);
      setFeedbackMsg(
        `Daily automated backup schedule updated to ${formatUtcHourMinute(
          next.schedule.scheduleHourUtc,
          next.schedule.scheduleMinuteUtc
        )}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to update backup schedule hour.'
      );
    } finally {
      setIsUpdatingSchedule(false);
    }
  };

  const handleRunBackupNow = async () => {
    if (!sessionToken) return;
    setIsRunningNow(true);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const result = await triggerDailyBackupNowApi({
        sessionToken,
        driveAccessToken,
        userRootFolderIds: userFolderIds,
        stores,
        orders,
        archiveFiles,
      });
      setStatus(result.status);
      onBackupArchivesCreated(result.createdArchives, result.run);
      setFeedbackMsg(result.run.summaryNote);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to execute daily store backup.'
      );
    } finally {
      setIsRunningNow(false);
    }
  };

  const indicatorMeta = (() => {
    if (isRunningNow || status?.currentState === 'running') {
      return {
        label: 'Backup Running',
        textClass: 'text-indigo-700',
        Icon: Loader2,
        spin: true,
      };
    }
    if (!status) {
      return {
        label: 'Checking Scheduler',
        textClass: 'text-slate-600',
        Icon: Clock,
        spin: false,
      };
    }
    if (!status.schedule.enabled) {
      return {
        label: 'Schedule Paused',
        textClass: 'text-slate-600',
        Icon: PauseCircle,
        spin: false,
      };
    }
    if (status.currentState === 'failed') {
      return {
        label: 'Last Backup Failed',
        textClass: 'text-rose-700',
        Icon: XCircle,
        spin: false,
      };
    }
    if (status.currentState === 'partial') {
      return {
        label: 'Partial Backup',
        textClass: 'text-amber-700',
        Icon: AlertTriangle,
        spin: false,
      };
    }
    return {
      label: status.lastRun ? 'Daily Backup Healthy' : 'Automated Schedule Active',
      textClass: 'text-emerald-700',
      Icon: CheckCircle2,
      spin: false,
    };
  })();

  const IndicatorIcon = indicatorMeta.Icon;
  const lastRun = status?.lastRun ?? null;

  return (
    <section
      aria-label="Automated daily Google Drive backup status"
      data-testid="station-daily-backup"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Bar with Explicit Status Indicator + Actions */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-slate-50/70">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <FolderArchive className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Automated Daily Google Drive Backup
            </h2>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              data-testid="daily-backup-status-indicator"
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${indicatorMeta.textClass}`}
            >
              <IndicatorIcon
                className={`w-3.5 h-3.5 shrink-0 ${indicatorMeta.spin ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{indicatorMeta.label}</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 font-mono truncate">
            Target: /Backups/&lt;botId&gt;/ · Daily archive of store logs, transactions &amp; user data
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          {status && (
            <>
              <label htmlFor="daily-backup-hour-select" className="sr-only">
                Daily backup run hour (UTC)
              </label>
              <select
                id="daily-backup-hour-select"
                disabled={isUpdatingSchedule}
                value={status.schedule.scheduleHourUtc}
                onChange={(e) => void handleChangeHourUtc(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500"
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>
                    Daily {formatUtcHourMinute(hour, 0)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={isUpdatingSchedule}
                onClick={() => void handleToggleEnabled()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                {status.schedule.enabled ? 'Pause Schedule' : 'Enable Schedule'}
              </button>
            </>
          )}

          <button
            type="button"
            disabled={isLoading}
            onClick={() => void loadStatus()}
            aria-label="Refresh daily backup status"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            data-testid="run-daily-backup-now-btn"
            disabled={isRunningNow}
            onClick={() => void handleRunBackupNow()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {isRunningNow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {isRunningNow ? 'Archiving Stores...' : 'Run Daily Backup Now'}
          </button>
        </div>
      </div>

      {/* Feedback / Error Strip */}
      {errorMsg && (
        <div
          role="alert"
          className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-xs font-medium text-rose-700"
        >
          {errorMsg}
        </div>
      )}
      {feedbackMsg && (
        <div
          role="status"
          className="px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2 text-xs font-medium text-emerald-800"
        >
          <span>{feedbackMsg}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg('')}
            className="text-emerald-700 hover:text-emerald-900 underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Status Summary Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Scheduler Cadence</p>
          <p className="mt-1 text-sm font-semibold text-slate-900 font-mono tabular-nums">
            {status?.schedule.enabled
              ? `Every day at ${formatUtcHourMinute(
                  status.schedule.scheduleHourUtc,
                  status.schedule.scheduleMinuteUtc
                )}`
              : 'Paused (Manual Only)'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Server task: {status?.schedulerRunning ? 'Active in server.js' : 'Standby'}
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Next Scheduled Archive</p>
          <p
            data-testid="daily-backup-next-run"
            className="mt-1 text-sm font-semibold text-slate-900 font-mono tabular-nums"
          >
            {status?.schedule.enabled
              ? formatDateTime(status.nextScheduledRunAt)
              : 'Paused'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Covers {stores.length} registered bot stores
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Last Completed Backup</p>
          <p
            data-testid="daily-backup-last-run"
            className="mt-1 text-sm font-semibold text-slate-900 font-mono tabular-nums"
          >
            {lastRun ? formatDateTime(lastRun.completedAt) : 'No backup archived yet'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            {lastRun
              ? `${lastRun.totalLogsArchived} logs · ${lastRun.totalTransactionsArchived} tx · ${lastRun.totalUserRecordsArchived} users`
              : 'Click "Run Daily Backup Now" to test'}
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Drive Delivery Mode</p>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <HardDrive
              className={`w-3.5 h-3.5 shrink-0 ${
                status?.driveDeliveryMode === 'google_drive_live'
                  ? 'text-emerald-600'
                  : 'text-amber-600'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {status?.driveDeliveryMode === 'google_drive_live'
                ? 'Google Drive Live'
                : 'Local Mirror Ready'}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenDriveCloud}
            className="mt-0.5 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            Inspect Drive Ledger
          </button>
        </div>
      </div>

      {/* Latest Backup Manifest Per Bot (/Backups/<botId>/) */}
      {lastRun ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6">Bot Store</th>
                <th className="py-2.5 px-4">Target Drive Folder &amp; File</th>
                <th className="py-2.5 px-4 text-right">Archived Contents</th>
                <th className="py-2.5 px-4 text-right">Size</th>
                <th className="py-2.5 px-6 text-right">Sync Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {lastRun.bots.map((bot) => (
                <tr
                  key={`${lastRun.runId}-${bot.storeId}`}
                  data-testid={`daily-backup-bot-row-${bot.storeId}`}
                  className="hover:bg-slate-50/80 transition-colors"
                >
                  <td className="py-3 px-6 align-middle">
                    <span className="font-mono font-semibold text-slate-700">
                      {bot.storeId}
                    </span>{' '}
                    <span className="text-slate-900 font-medium">{bot.storeName}</span>
                  </td>
                  <td className="py-3 px-4 align-middle font-mono text-slate-700">
                    <p className="text-indigo-700 font-medium">{bot.folderPath}</p>
                    <p className="text-[11px] text-slate-500 break-all">{bot.fileName}</p>
                  </td>
                  <td className="py-3 px-4 align-middle text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {bot.counts.logs} logs · {bot.counts.transactions} tx · {bot.counts.userData}{' '}
                    users
                  </td>
                  <td className="py-3 px-4 align-middle text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {formatBytes(bot.sizeBytes)}
                  </td>
                  <td className="py-3 px-6 align-middle text-right whitespace-nowrap">
                    {bot.syncStatus === 'synced_drive' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Synced to Drive</span>
                        {bot.driveWebViewLink && (
                          <a
                            href={bot.driveWebViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="text-indigo-600 hover:text-indigo-800 ml-1"
                            aria-label={`Open ${bot.fileName} in Google Drive`}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </span>
                    ) : bot.syncStatus === 'saved_local_mirror' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Archived (Mirror)</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Failed</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="px-6 py-4 text-xs text-slate-600 flex items-center justify-between gap-4">
          <span>
            The daily archive task is scheduled in <code className="font-mono">server.js</code> and will automatically write store logs, transactions, and user data to{' '}
            <code className="font-mono">/Backups/&lt;botId&gt;/</code>.
          </span>
          <button
            type="button"
            disabled={isRunningNow}
            onClick={() => void handleRunBackupNow()}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Trigger First Archive
          </button>
        </div>
      )}
    </section>
  );
}
