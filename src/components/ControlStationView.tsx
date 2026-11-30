import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Bot,
  CheckCircle2,
  Clock,
  FolderSync,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Store,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BotHealthStatus,
  BotPingResult,
  DailyBackupRunRecord,
  DiscordWebhookEndpoint,
  DriveArchiveFile,
  FormSubmissionSecurityTelemetry,
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockEmailDigestConfig,
  OrderRecord,
  SecurityChallengePrompt,
  StoreBot,
  StoreCreationRequest,
  SystemActivityLogEntry,
  UserAccountProfile,
  WebhookEventLogEntry,
} from '../types';
import {
  decideStoreCreationRequestApi,
  fetchSecurityChallenge,
  requestDualVerificationCodesApi,
  submitStoreCreationRequestApi,
} from '../services/accountService';
import { triggerDailyBackupNowApi } from '../services/stationTelemetryService';
import { aggregateCustomerCrmProfiles } from '../utils/customerCrmLogic';
import { evaluateFleetLowStockAlerts } from '../utils/lowStockLogic';
import { flattenStoreProducts, formatIDR, getActivePaymentMethods } from '../utils/posLogic';
import {
  MAX_STORES_PER_BUSINESS_OWNER,
  isOwnerEmail,
} from '../utils/rbacLogic';
import {
  areAllStoresSelected,
  computeStoreLastActivityMap,
  countStoresByStatus,
  filterAndSortStores,
  toggleStoreSelection,
  type StoreSortOption,
  type StoreStatusFilterOption,
} from '../utils/stationDashboardLogic';
import { CustomerCrmModule } from './CustomerCrmModule';
import { VisualCaptchaChallenge } from './VisualCaptchaChallenge';
import { DailyBackupStatusWidget } from './DailyBackupStatusWidget';
import { DiscordActivitySyncWidget } from './DiscordActivitySyncWidget';
import type { UserDriveFolderIds } from './DriveCloudView';
import { GlobalDashboardWidget } from './GlobalDashboardWidget';
import { LowStockEmailDigestPanel } from './LowStockEmailDigestPanel';
import { ServiceStatusWidget } from './ServiceStatusWidget';
import { StationGlobalSearchBar } from './StationGlobalSearchBar';
import { StoreOrderMiniChart } from './StoreOrderMiniChart';
import { WebhookServicePanel } from './WebhookServicePanel';

interface ControlStationViewProps {
  currentAccount: UserAccountProfile;
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  webhooks: DiscordWebhookEndpoint[];
  webhookLogs: WebhookEventLogEntry[];
  systemActivityLogs: SystemActivityLogEntry[];
  storeRequests: StoreCreationRequest[];
  securityTelemetry: FormSubmissionSecurityTelemetry[];
  lowStockEmailConfig: LowStockEmailDigestConfig;
  digestProviderMode: LowStockDigestDeliveryMode;
  digestProviderLabel: string;
  digestLogs: LowStockDigestDeliveryLog[];
  isSendingDigest: boolean;
  sessionToken: string | null;
  driveAccessToken: string | null;
  userFolderIds: UserDriveFolderIds;
  onSelectStore: (storeId: string) => void;
  onNavigate: (
    tab:
      | 'station'
      | 'analytics'
      | 'pos'
      | 'simulator'
      | 'tracking'
      | 'drive'
      | 'architecture'
      | 'accounts',
    storeId?: string
  ) => void;
  onOpenOrderTracking: (order: OrderRecord) => void;
  onStoreProvisioned: (newStore: StoreBot) => void;
  onRefreshMultiTenantState: () => Promise<void>;
  onUpdateStoreStatus: (storeId: string, status: BotHealthStatus) => void;
  onBulkUpdateStoreStatus: (storeIds: string[], status: BotHealthStatus) => void;
  onAddWebhook: (endpoint: DiscordWebhookEndpoint) => void;
  onToggleWebhook: (webhookId: string) => void;
  onDeleteWebhook: (webhookId: string) => void;
  onTestWebhook: (webhook: DiscordWebhookEndpoint) => Promise<void>;
  onRetriggerWebhookLog: (entry: WebhookEventLogEntry) => Promise<WebhookEventLogEntry>;
  onUpdateLowStockEmailConfig: (next: LowStockEmailDigestConfig) => void;
  onSendManualLowStockDigest: () => Promise<void>;
  onBackupArchivesCreated: (
    archives: DriveArchiveFile[],
    run: DailyBackupRunRecord
  ) => void;
  onArchiveCreated?: (file: DriveArchiveFile) => void;
}

const STATUS_META: Record<
  BotHealthStatus,
  { label: string; textClass: string; Icon: typeof CheckCircle2 }
> = {
  online: { label: 'Operational', textClass: 'text-emerald-700', Icon: CheckCircle2 },
  degraded: { label: 'Needs Token / Attention', textClass: 'text-amber-700', Icon: AlertTriangle },
  maintenance: { label: 'Maintenance', textClass: 'text-slate-600', Icon: Wrench },
  offline: { label: 'Offline', textClass: 'text-rose-700', Icon: AlertTriangle },
};

export function ControlStationView({
  currentAccount,
  stores,
  orders,
  archiveFiles,
  webhooks,
  webhookLogs,
  systemActivityLogs,
  storeRequests,
  securityTelemetry,
  lowStockEmailConfig,
  digestProviderMode,
  digestProviderLabel,
  digestLogs,
  isSendingDigest,
  sessionToken,
  driveAccessToken,
  userFolderIds,
  onSelectStore,
  onNavigate,
  onOpenOrderTracking,
  onStoreProvisioned,
  onRefreshMultiTenantState,
  onUpdateStoreStatus,
  onBulkUpdateStoreStatus,
  onAddWebhook,
  onToggleWebhook,
  onDeleteWebhook,
  onTestWebhook,
  onRetriggerWebhookLog,
  onUpdateLowStockEmailConfig,
  onSendManualLowStockDigest,
  onBackupArchivesCreated,
  onArchiveCreated,
}: ControlStationViewProps) {
  const isPlatformOwner = isOwnerEmail(currentAccount.email);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StoreStatusFilterOption>('all');
  const [sortBy, setSortBy] = useState<StoreSortOption>('recent_activity');
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  const [bulkStatusChoice, setBulkStatusChoice] = useState<BotHealthStatus>('maintenance');
  const [bulkFeedback, setBulkFeedback] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [focusedCrmCustomerId, setFocusedCrmCustomerId] = useState<string | null>(null);
  const [requestToast, setRequestToast] = useState('');
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [isQuickSyncingDrive, setIsQuickSyncingDrive] = useState(false);
  const [isQuickCheckingHealth, setIsQuickCheckingHealth] = useState(false);
  const [quickActionFeedback, setQuickActionFeedback] = useState<{
    tone: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const crmCustomers = useMemo(
    () => aggregateCustomerCrmProfiles(archiveFiles, orders),
    [archiveFiles, orders]
  );

  const handleFocusCustomerCrm = (customerId: string) => {
    setFocusedCrmCustomerId(customerId);
    window.requestAnimationFrame(() => {
      document
        .getElementById('station-customer-crm-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleFocusSystemActivity = () => {
    window.requestAnimationFrame(() => {
      document
        .querySelector('[data-testid="station-system-activity-log"]')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  // Store Creation Request modal state (5-min Dual OTP + CAPTCHA + Owner Mail URL approval)
  const [newStoreName, setNewStoreName] = useState('');
  const [newBusinessType, setNewBusinessType] = useState(currentAccount.businessType ?? '');
  const [newBusinessDesc, setNewBusinessDesc] = useState(
    currentAccount.businessDescription ?? ''
  );
  const [newHasPhysicalStore, setNewHasPhysicalStore] = useState(
    currentAccount.hasPhysicalStore ?? true
  );
  const [newStoreLocation, setNewStoreLocation] = useState(currentAccount.storeLocation ?? '');
  const [newOnlineUrl, setNewOnlineUrl] = useState(currentAccount.onlineStoreUrl ?? '');
  const [newRegId, setNewRegId] = useState(currentAccount.businessRegistrationId ?? '');
  const [newRequiresShipping, setNewRequiresShipping] = useState(true);
  const [reqEmail, setReqEmail] = useState(currentAccount.email);
  const [reqPhone, setReqPhone] = useState(currentAccount.whatsapp ?? '');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [otpExpiresAtMs, setOtpExpiresAtMs] = useState<number | null>(null);
  const [otpRemainingSec, setOtpRemainingSec] = useState<number>(0);
  const [sandboxOtpPreview, setSandboxOtpPreview] = useState<{
    emailCode: string;
    phoneCode: string;
  } | null>(null);
  const [sendingCodes, setSendingCodes] = useState(false);
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [challenge, setChallenge] = useState<SecurityChallengePrompt | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const modalOpenedAtRef = useRef<number>(Date.now());
  const [formError, setFormError] = useState('');

  const loadModalChallenge = async () => {
    try {
      const next = await fetchSecurityChallenge();
      setChallenge(next);
      setCaptchaAnswer('');
    } catch {
      setChallenge(null);
    }
  };

  useEffect(() => {
    if (showCreateModal) {
      modalOpenedAtRef.current = Date.now();
      setReqEmail(currentAccount.email);
      setReqPhone(currentAccount.whatsapp ?? '');
      void loadModalChallenge();
    }
  }, [showCreateModal, currentAccount.email, currentAccount.whatsapp]);

  useEffect(() => {
    if (!otpExpiresAtMs) {
      setOtpRemainingSec(0);
      return;
    }
    const tick = () => {
      const sec = Math.max(0, Math.ceil((otpExpiresAtMs - Date.now()) / 1000));
      setOtpRemainingSec(sec);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [otpExpiresAtMs]);

  const lastActivityByStoreId = useMemo(
    () => computeStoreLastActivityMap(stores, orders, archiveFiles, systemActivityLogs),
    [stores, orders, archiveFiles, systemActivityLogs]
  );

  const statusCounts = useMemo(() => countStoresByStatus(stores), [stores]);

  const filteredStores = useMemo(
    () =>
      filterAndSortStores({
        stores,
        searchQuery,
        statusFilter,
        sortBy,
        lastActivityByStoreId,
      }),
    [stores, searchQuery, statusFilter, sortBy, lastActivityByStoreId]
  );

  const fleetLowStockAlerts = evaluateFleetLowStockAlerts(stores);

  const visibleStoreIds = filteredStores.map((s) => s.id);
  const activeSelectedIds = selectedStoreIds.filter((id) =>
    stores.some((s) => s.id === id)
  );
  const allVisibleSelected = areAllStoresSelected(activeSelectedIds, visibleStoreIds);

  const handleToggleAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleStoreIds);
      setSelectedStoreIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedStoreIds((prev) => Array.from(new Set([...prev, ...visibleStoreIds])));
    }
  };

  const handleExecuteBulkStatus = (targetStatus: BotHealthStatus) => {
    const targetIds = activeSelectedIds.length > 0 ? activeSelectedIds : stores.map((s) => s.id);
    const affectedCount = stores.filter(
      (s) => targetIds.includes(s.id) && s.status !== targetStatus
    ).length;

    onBulkUpdateStoreStatus(targetIds, targetStatus);

    const statusLabel = STATUS_META[targetStatus].label;
    if (affectedCount === 0) {
      setBulkFeedback(
        `All ${targetIds.length} targeted store ${targetIds.length === 1 ? 'bot is' : 'bots are'} already set to ${statusLabel}.`
      );
    } else {
      setBulkFeedback(
        `Updated ${affectedCount} store ${affectedCount === 1 ? 'bot' : 'bots'} to ${statusLabel}.`
      );
    }
  };

  const handleSendDualOtpCodes = async () => {
    setFormError('');
    if (!sessionToken) {
      setFormError('Your session expired. Sign in again.');
      return;
    }
    if (!challenge?.challengeToken || !captchaAnswer.trim()) {
      setFormError('Complete the human CAPTCHA check before requesting verification codes.');
      return;
    }
    setSendingCodes(true);
    try {
      const res = await requestDualVerificationCodesApi({
        sessionToken,
        email: reqEmail.trim(),
        phone: reqPhone.trim(),
        captchaToken: challenge.challengeToken,
        captchaAnswer: captchaAnswer.trim(),
        honeypot,
        formFillDurationMs: Math.max(0, Date.now() - modalOpenedAtRef.current),
      });
      setOtpExpiresAtMs(new Date(res.expiresAt).getTime());
      setSandboxOtpPreview(res.sandboxPreview ?? null);
      // Reload fresh CAPTCHA for final submission step
      await loadModalChallenge();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to send 5-minute verification codes.'
      );
      await loadModalChallenge();
    } finally {
      setSendingCodes(false);
    }
  };

  const handleSubmitStoreRequest = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!sessionToken) {
      setFormError('Sign in again to submit your store creation request.');
      return;
    }
    if (!challenge?.challengeToken) {
      setFormError('Human CAPTCHA challenge missing. Refresh and solve before submitting.');
      return;
    }
    setSubmittingRequest(true);
    try {
      const result = await submitStoreCreationRequestApi({
        sessionToken,
        proposedStoreName: newStoreName.trim(),
        businessType: newBusinessType.trim(),
        businessDescription: newBusinessDesc.trim(),
        hasPhysicalStore: newHasPhysicalStore,
        storeLocation: newHasPhysicalStore ? newStoreLocation.trim() : undefined,
        onlineStoreUrl: !newHasPhysicalStore ? newOnlineUrl.trim() : undefined,
        businessRegistrationId: !newHasPhysicalStore ? newRegId.trim() : undefined,
        requiresShipping: newRequiresShipping,
        email: reqEmail.trim(),
        phone: reqPhone.trim(),
        emailCode: emailOtpCode.trim(),
        phoneCode: phoneOtpCode.trim(),
        captchaToken: challenge.challengeToken,
        captchaAnswer: captchaAnswer.trim(),
        honeypot,
        formFillDurationMs: Math.max(0, Date.now() - modalOpenedAtRef.current),
      });
      setShowCreateModal(false);
      setNewStoreName('');
      setEmailOtpCode('');
      setPhoneOtpCode('');
      setSandboxOtpPreview(null);
      setOtpExpiresAtMs(null);
      setRequestToast(
        `Store creation request submitted for "${result.request.proposedStoreName}". Platform Owner verification URL is pending approval.`
      );
      await onRefreshMultiTenantState();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Store creation request failed.');
      await loadModalChallenge();
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleQuickDecision = async (requestId: string, decision: 'approve' | 'reject') => {
    if (!sessionToken) return;
    setDecidingId(requestId);
    try {
      const res = await decideStoreCreationRequestApi({
        sessionToken,
        requestId,
        decision,
      });
      if (res.provisionedStore) {
        onStoreProvisioned(res.provisionedStore);
      }
      setRequestToast(
        decision === 'approve'
          ? `Approved & provisioned ${res.provisionedStore?.id ?? 'store'} for ${res.request.requesterEmail}.`
          : `Rejected store request from ${res.request.requesterEmail}.`
      );
      await onRefreshMultiTenantState();
    } catch (err) {
      setRequestToast(err instanceof Error ? err.message : 'Unable to decide store request.');
    } finally {
      setDecidingId(null);
    }
  };

  const handleQuickForceSyncDrive = async () => {
    if (!sessionToken) {
      setQuickActionFeedback({
        tone: 'error',
        message: 'Sign in again to sync workspace records to Drive.',
      });
      return;
    }
    if (stores.length === 0) {
      setQuickActionFeedback({
        tone: 'info',
        message: 'No active stores yet — click "Add New Store" first before syncing Drive.',
      });
      return;
    }
    setIsQuickSyncingDrive(true);
    setQuickActionFeedback(null);
    try {
      if (isPlatformOwner) {
        const result = await triggerDailyBackupNowApi({
          sessionToken,
          driveAccessToken,
          userRootFolderIds: userFolderIds,
          stores,
          orders,
          archiveFiles,
        });
        onBackupArchivesCreated(result.createdArchives, result.run);
        setQuickActionFeedback({
          tone: 'success',
          message: `Force Sync Drive completed: ${result.createdArchives.length} store backup archive(s) updated.`,
        });
      } else {
        const now = new Date();
        const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
        let syncedCount = 0;

        for (const store of stores) {
          const seq = Math.floor(100 + Math.random() * 899);
          const safeStore = store.storeName.replace(/[^a-zA-Z0-9]/g, '') || store.id;
          const recordId = `${dateStamp}_SYNC_${seq}`;
          const record: DriveArchiveFile = {
            id: `sync-${store.id}-${Date.now()}-${seq}`,
            fileName: `${safeStore}_${dateStamp}_OWNER_${currentAccount.uid.slice(0, 8)}_account-profile_${recordId}.json`,
            rootCategory: 'Logs',
            folderPath: `Logs/${store.id}/`,
            storeId: store.id,
            storeName: store.storeName,
            customerId: currentAccount.uid,
            customerName: currentAccount.displayName,
            intentTag: 'account-profile',
            recordType: 'log',
            recordId,
            createdAt: now.toISOString(),
            syncStatus: 'saved_local_mirror',
            payload: {
              syncedBy: currentAccount.email,
              storeStatus: store.status,
              catalogItems: flattenStoreProducts(store).length,
              ordersTracked: orders.filter((o) => o.storeId === store.id).length,
              syncedAt: now.toISOString(),
            },
          };

          const syncRes = await fetch('/api/drive/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessionToken}`,
            },
            body: JSON.stringify({ record }),
          });
          if (!syncRes.ok) {
            const errData = (await syncRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || `Drive sync failed for ${store.storeName}.`);
          }
          const savedData = (await syncRes.json()) as {
            archive?: DriveArchiveFile;
            syncStatus?: DriveArchiveFile['syncStatus'];
          };
          const finalRecord: DriveArchiveFile = savedData.archive ?? {
            ...record,
            syncStatus: savedData.syncStatus ?? 'saved_local_mirror',
          };
          onArchiveCreated?.(finalRecord);
          syncedCount += 1;
        }

        setQuickActionFeedback({
          tone: 'success',
          message: `Force Sync Drive completed: synced ${syncedCount} store ledger snapshot(s) to Logs mirror.`,
        });
      }
    } catch (err) {
      setQuickActionFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to force sync Drive records.',
      });
    } finally {
      setIsQuickSyncingDrive(false);
    }
  };

  const handleQuickCheckBotHealth = async () => {
    if (!sessionToken) {
      setQuickActionFeedback({
        tone: 'error',
        message: 'Sign in again to run a live Discord bot health check.',
      });
      return;
    }
    if (stores.length === 0) {
      setQuickActionFeedback({
        tone: 'info',
        message: 'No deployed store bots available to probe yet.',
      });
      return;
    }
    setIsQuickCheckingHealth(true);
    setQuickActionFeedback(null);
    try {
      const response = await fetch('/api/bots/ping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          bots: stores.map((s) => ({
            storeId: s.id,
            storeName: s.storeName,
            botHandle: s.discordConfig.botHandle,
            status: s.status,
            tokenConfigured: s.discordConfig.tokenConfigured,
            uptimePct: s.stats.uptimePct,
          })),
        }),
      });
      const data = (await response.json()) as {
        results?: BotPingResult[];
        error?: string;
      };
      if (!response.ok || !Array.isArray(data.results)) {
        throw new Error(data.error || `Bot health check failed (HTTP ${response.status}).`);
      }

      window.dispatchEvent(new CustomEvent('tsn:refresh-bot-health'));

      const liveCount = data.results.filter(
        (r) => r.connectivity === 'authenticated' || r.connectivity === 'gateway_reachable'
      ).length;
      const avgLatency =
        data.results.length > 0
          ? Math.round(
              data.results.reduce((sum, r) => sum + (r.latencyMs || 0), 0) / data.results.length
            )
          : 0;

      setQuickActionFeedback({
        tone: liveCount === data.results.length ? 'success' : 'info',
        message: `Bot health verified for ${data.results.length} store(s): ${liveCount} gateway-reachable/live · avg latency ${avgLatency}ms.`,
      });
    } catch (err) {
      setQuickActionFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to probe bot health.',
      });
    } finally {
      setIsQuickCheckingHealth(false);
    }
  };

  const pendingRequests = storeRequests.filter((r) => r.status === 'pending_owner_approval');

  return (
    <div className="space-y-8">
      {/* Main Station Header + Global Cross-Entity Search Bar */}
      <header data-testid="station-header" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              {isPlatformOwner ? 'Platform Owner Control Station' : 'Business Owner Control Station'}
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              {isPlatformOwner
                ? 'Monitor deployed store bots across tenants, approve Mail URL bot requests, and inspect anti-bot/AI form telemetry.'
                : `Manage only your isolated store bots (${stores.length}/${MAX_STORES_PER_BUSINESS_OWNER} limit), bind staff, and configure POS channels.`}
            </p>
          </div>
          <button
            type="button"
            data-testid="open-store-request-modal-btn"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Request New Store Bot
          </button>
        </div>

        {requestToast && (
          <div
            role="status"
            className="px-4 py-2.5 bg-indigo-50 border border-indigo-200 rounded-lg text-xs font-medium text-indigo-900 flex items-center justify-between gap-3"
          >
            <span>{requestToast}</span>
            <button
              type="button"
              onClick={() => setRequestToast('')}
              className="text-indigo-700 underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <StationGlobalSearchBar
          stores={stores}
          orders={orders}
          crmCustomers={crmCustomers}
          systemActivityLogs={systemActivityLogs}
          onOpenStorePos={(storeId) => {
            onSelectStore(storeId);
            onNavigate('pos', storeId);
          }}
          onOpenOrderTracking={onOpenOrderTracking}
          onFocusCustomerCrm={handleFocusCustomerCrm}
          onFocusSystemActivity={handleFocusSystemActivity}
        />

        {/* Quick Actions Bar — Common Station Tasks Without Navigating Away */}
        <section
          aria-label="Main Station Quick Actions"
          data-testid="station-quick-actions"
          className="bg-white border border-slate-200 rounded-xl px-4 py-3 sm:px-5 flex flex-col gap-2.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Quick Actions
              </span>
              <span className="hidden sm:inline text-xs text-slate-400">
                · Trigger fleet operations directly from Main Station
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="quick-action-add-store"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add New Store
              </button>

              <button
                type="button"
                data-testid="quick-action-sync-drive"
                disabled={isQuickSyncingDrive}
                onClick={() => void handleQuickForceSyncDrive()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isQuickSyncingDrive ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FolderSync className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                )}
                {isQuickSyncingDrive ? 'Syncing Drive...' : 'Force Sync Drive'}
              </button>

              <button
                type="button"
                data-testid="quick-action-check-health"
                disabled={isQuickCheckingHealth}
                onClick={() => void handleQuickCheckBotHealth()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isQuickCheckingHealth ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                )}
                {isQuickCheckingHealth ? 'Checking Health...' : 'Check Bot Health'}
              </button>
            </div>
          </div>

          {quickActionFeedback && (
            <div
              role="status"
              data-testid="quick-action-feedback"
              className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                quickActionFeedback.tone === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : quickActionFeedback.tone === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-900'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate sm:whitespace-normal">{quickActionFeedback.message}</span>
              </span>
              <button
                type="button"
                onClick={() => setQuickActionFeedback(null)}
                aria-label="Dismiss quick action notice"
                className="underline font-medium shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </section>
      </header>

      {/* Pending Owner Mail URL Approvals & Security Audit Queue */}
      {(pendingRequests.length > 0 || (isPlatformOwner && securityTelemetry.length > 0)) && (
        <section
          data-testid="station-owner-approval-queue"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                Store Creation Approvals &amp; Anti-Bot Security Audit
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 cursor-pointer"
            >
              Open Full Telemetry &amp; Worker Binding →
            </button>
          </div>

          {pendingRequests.length === 0 ? (
            <div className="px-6 py-3.5 text-xs text-slate-600 flex items-center justify-between">
              <span>No pending store creation requests.</span>
              <span className="font-mono text-slate-500">
                {securityTelemetry.length} form security events logged
              </span>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {pendingRequests.map((req) => (
                <div
                  key={req.id}
                  className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {req.proposedStoreName}
                      </span>
                      <span className="text-xs font-mono text-slate-500">
                        ({req.businessType})
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded border bg-slate-50 text-slate-800 border-slate-200">
                        Actor: {req.securityClassification} · Risk {req.securityRiskScore}/100 · IP{' '}
                        {req.securityIpAddress}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {req.requesterName} ({req.requesterEmail} · {req.requesterPhone})
                    </p>
                    {isPlatformOwner && (
                      <a
                        href={req.approvalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-indigo-600 hover:text-indigo-800 underline break-all"
                      >
                        <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Mail Verification URL
                      </a>
                    )}
                  </div>

                  {isPlatformOwner && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={decidingId === req.id}
                        onClick={() => void handleQuickDecision(req.id, 'approve')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === req.id}
                        onClick={() => void handleQuickDecision(req.id, 'reject')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Global Dashboard Widget — Aggregates active stores, monthly orders, and cumulative revenue */}
      <GlobalDashboardWidget
        stores={stores}
        orders={orders}
        archiveFiles={archiveFiles}
        onOpenAnalytics={(storeId) => onNavigate('analytics', storeId)}
      />

      {/* Real-Time Discord API Service Status & Uptime Monitor */}
      <ServiceStatusWidget
        stores={stores}
        sessionToken={sessionToken}
        onOpenBotSetup={(storeId) => {
          onSelectStore(storeId);
          onNavigate('architecture', storeId);
        }}
      />

      {/* Real-Time Discord Activity Sync — Connection status, message count, and server presence for active bots */}
      <DiscordActivitySyncWidget
        stores={stores}
        archiveFiles={archiveFiles}
        webhookLogs={webhookLogs}
        sessionToken={sessionToken}
        onOpenBotSetup={(storeId) => {
          onSelectStore(storeId);
          onNavigate('architecture', storeId);
        }}
        onOpenSimulator={(storeId) => {
          onSelectStore(storeId);
          onNavigate('simulator', storeId);
        }}
      />

      {/* Automated Daily Google Drive Backup Status Indicator & Control (Platform Owner Only) */}
      {isPlatformOwner && (
        <DailyBackupStatusWidget
          stores={stores}
          orders={orders}
          archiveFiles={archiveFiles}
          sessionToken={sessionToken}
          driveAccessToken={driveAccessToken}
          userFolderIds={userFolderIds}
          onBackupArchivesCreated={onBackupArchivesCreated}
          onOpenDriveCloud={() => onNavigate('drive')}
        />
      )}

      {/* Fleet Low-Stock Inventory Alerts */}
      <section
        aria-label="Low-stock inventory alerts"
        data-testid="station-low-stock-alerts"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                fleetLowStockAlerts.length > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
              aria-hidden="true"
            />
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Low-Stock Inventory Alerts
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            {fleetLowStockAlerts.length === 0
              ? 'All stores healthy'
              : `${fleetLowStockAlerts.length} ${
                  fleetLowStockAlerts.length === 1 ? 'item' : 'items'
                } below POS threshold`}
          </span>
        </div>

        {fleetLowStockAlerts.length === 0 ? (
          <div className="px-6 py-4 text-xs text-slate-600 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>
              All product quantities across registered store bots meet or exceed their configured POS thresholds.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {fleetLowStockAlerts.map((alert) => {
              const severityLabel =
                alert.severity === 'out_of_stock'
                  ? 'Out of Stock'
                  : alert.severity === 'critical'
                    ? 'Critical Low'
                    : 'Low Stock';
              const severityColor =
                alert.severity === 'out_of_stock'
                  ? 'text-rose-700'
                  : alert.severity === 'critical'
                    ? 'text-rose-700'
                    : 'text-amber-700';

              return (
                <div
                  key={alert.id}
                  className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
                      <span className="font-mono text-xs font-semibold text-slate-600">
                        {alert.storeId}
                      </span>
                      <span className="font-semibold text-slate-900 truncate">
                        {alert.productName}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className={`text-xs font-semibold ${severityColor}`}>
                        {severityLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {alert.storeName} · {alert.categoryName} ·{' '}
                      <span className="font-mono tabular-nums text-slate-700">
                        {alert.currentStock} in stock (threshold {alert.threshold})
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStore(alert.storeId);
                      onNavigate('pos', alert.storeId);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                  >
                    <Store className="w-3.5 h-3.5" aria-hidden="true" />
                    Restock in POS
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Automated Low-Stock Email Notification Digest System (Platform Owner Only) */}
      {isPlatformOwner && (
        <LowStockEmailDigestPanel
          stores={stores}
          alerts={fleetLowStockAlerts}
          config={lowStockEmailConfig}
          providerMode={digestProviderMode}
          providerLabel={digestProviderLabel}
          digestLogs={digestLogs}
          isSending={isSendingDigest}
          onUpdateConfig={onUpdateLowStockEmailConfig}
          onSendManualDigest={onSendManualLowStockDigest}
        />
      )}

      {/* Toolbar: Real-Time Store Search, Status Tabs & Sort Dropdown */}
      <div
        data-testid="station-store-filter-toolbar"
        className="flex flex-col xl:flex-row xl:items-center justify-between gap-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-md min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter stores by name or ID..."
              aria-label="Filter active stores by name or ID"
              data-testid="station-store-search-input"
              className="w-full pl-10 pr-9 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear store filter"
                className="p-1 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="station-store-sort-select" className="sr-only">
              Sort active stores
            </label>
            <div className="relative w-full sm:w-auto">
              <ArrowUpDown
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                id="station-store-sort-select"
                data-testid="station-store-sort-select"
                aria-label="Sort active stores"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as StoreSortOption)}
                className="w-full sm:w-auto pl-8 pr-8 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 cursor-pointer"
              >
                <option value="recent_activity">Sort: Most Recent Activity</option>
                <option value="name_asc">Sort: Name (A → Z)</option>
                <option value="name_desc">Sort: Name (Z → A)</option>
              </select>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Filter stores by status"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg w-full xl:w-auto"
        >
          {(
            [
              { key: 'all', label: `All (${statusCounts.all})` },
              { key: 'online', label: `Online (${statusCounts.online})` },
              { key: 'maintenance', label: `Maintenance (${statusCounts.maintenance})` },
              { key: 'degraded', label: `Needs Attention (${statusCounts.degraded})` },
              { key: 'offline', label: `Offline (${statusCounts.offline})` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === item.key}
              data-testid={`station-store-status-tab-${item.key}`}
              onClick={() => setStatusFilter(item.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === item.key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Tenant Store Bot Fleet Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Deployed Client Store Bots
          </h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {filteredStores.length} of {stores.length} tenants
          </span>
        </div>

        {/* Bulk Fleet Status Operations Bar */}
        <div
          data-testid="station-bulk-status-bar"
          className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Bulk Status Control:</span>
            <span className="font-mono tabular-nums">
              {activeSelectedIds.length > 0
                ? `${activeSelectedIds.length} of ${stores.length} stores selected`
                : `All ${stores.length} stores targeted`}
            </span>
            {activeSelectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedStoreIds([])}
                className="text-indigo-600 hover:text-indigo-700 font-medium underline cursor-pointer"
              >
                Clear selection
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExecuteBulkStatus('maintenance')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              Maintenance Mode ({activeSelectedIds.length > 0 ? activeSelectedIds.length : 'All'})
            </button>
            <button
              type="button"
              onClick={() => handleExecuteBulkStatus('online')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Set Operational ({activeSelectedIds.length > 0 ? activeSelectedIds.length : 'All'})
            </button>

            <div className="flex items-center gap-1.5 pl-1 lg:border-l lg:border-slate-200 lg:pl-2.5">
              <label htmlFor="bulk-status-select" className="sr-only">
                Choose bulk store status
              </label>
              <select
                id="bulk-status-select"
                value={bulkStatusChoice}
                onChange={(e) => setBulkStatusChoice(e.target.value as BotHealthStatus)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500"
              >
                <option value="online">Operational</option>
                <option value="maintenance">Maintenance</option>
                <option value="degraded">Needs Attention</option>
                <option value="offline">Offline</option>
              </select>
              <button
                type="button"
                onClick={() => handleExecuteBulkStatus(bulkStatusChoice)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Apply Status
              </button>
            </div>
          </div>
        </div>

        {bulkFeedback && (
          <div
            role="status"
            className="px-6 py-2.5 bg-indigo-50/70 border-b border-indigo-200 flex items-center justify-between gap-3 text-xs font-medium text-indigo-800"
          >
            <span>{bulkFeedback}</span>
            <button
              type="button"
              onClick={() => setBulkFeedback('')}
              className="text-indigo-700 hover:text-indigo-900 underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {filteredStores.length === 0 ? (
          <div className="p-10 text-center space-y-2.5" data-testid="station-store-empty-state">
            <Bot className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">No store bots match your filter</p>
            <p className="text-xs text-slate-500">
              Try clearing your search query or switching to All status tabs.
            </p>
            {(searchQuery || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors cursor-pointer"
              >
                Reset Store Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={handleToggleAllVisible}
                      aria-label="Select all visible stores"
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3">Store &amp; Bot Tenant</th>
                  <th className="py-3 px-3">Health Status</th>
                  <th className="py-3 px-3">7-Day Order Volume</th>
                  <th className="py-3 px-3">Catalog &amp; Fulfillment</th>
                  <th className="py-3 px-3">Payments &amp; Drive</th>
                  <th className="py-3 pl-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredStores.map((store) => {
                  const statusInfo = STATUS_META[store.status];
                  const StatusIcon = statusInfo.Icon;
                  const isSelected = activeSelectedIds.includes(store.id);
                  const productsCount = flattenStoreProducts(store).length;
                  const activePayments = getActivePaymentMethods(store.paymentMethods);

                  return (
                    <tr
                      key={store.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-indigo-50/40' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3.5 pl-4 pr-2 align-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() =>
                            setSelectedStoreIds((prev) => toggleStoreSelection(prev, store.id))
                          }
                          aria-label={`Select ${store.storeName}`}
                          className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-3.5 px-3 align-top max-w-[235px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[11px] font-semibold whitespace-nowrap shrink-0">
                              {store.id}
                            </span>
                            <p className="font-semibold text-slate-900 truncate">
                              {store.storeName}
                            </p>
                          </div>
                          <p className="text-xs text-slate-500 mt-1 truncate">
                            {store.businessType} · Owner: {store.ownerName}
                          </p>
                          <p className="text-xs text-slate-500 font-mono mt-0.5 truncate">
                            {store.discordConfig.botHandle} · Token:{' '}
                            {store.discordConfig.tokenConfigured
                              ? store.discordConfig.tokenFingerprint
                              : 'Missing'}
                          </p>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 align-top whitespace-nowrap">
                        <div className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusInfo.textClass}`}>
                          <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{statusInfo.label}</span>
                        </div>
                        <div className="mt-2">
                          <label className="sr-only" htmlFor={`status-${store.id}`}>
                            Change status for {store.storeName}
                          </label>
                          <select
                            id={`status-${store.id}`}
                            value={store.status}
                            onChange={(e) =>
                              onUpdateStoreStatus(store.id, e.target.value as BotHealthStatus)
                            }
                            className="text-xs bg-white border border-slate-200 rounded-md px-2 py-1 text-slate-700 focus:outline-none focus:border-indigo-500"
                          >
                            <option value="online">Operational</option>
                            <option value="degraded">Needs Attention</option>
                            <option value="maintenance">Maintenance</option>
                            <option value="offline">Offline</option>
                          </select>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 align-top">
                        <StoreOrderMiniChart
                          store={store}
                          orders={orders}
                          onOpenAnalytics={(storeId) => {
                            onSelectStore(storeId);
                            onNavigate('analytics', storeId);
                          }}
                        />
                      </td>

                      <td className="py-3.5 px-3 align-top max-w-[175px]">
                        <p className="text-xs font-medium text-slate-800 font-mono tabular-nums">
                          {productsCount} products · {store.categories.length} cat
                        </p>
                        <p className="text-xs text-slate-500 mt-1 truncate">
                          {store.requiresShipping
                            ? `Shipping (${store.deliveryZones.length} zones)`
                            : 'Digital / Instant'}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 truncate">
                          {store.operatingHours}
                        </p>
                      </td>

                      <td className="py-3.5 px-3 align-top max-w-[180px]">
                        <p className="text-xs font-medium text-slate-800 truncate">
                          {activePayments.map((p) => p.label.split(' ')[0]).join(' / ') || 'None'}
                        </p>
                        <p
                          className="text-xs text-slate-500 font-mono mt-1 truncate"
                          title={`UserData/${store.id}/ · Logs/${store.id}/`}
                        >
                          UserData/{store.id}/
                        </p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5 whitespace-nowrap">
                          {store.stats.uptimePct}% · {store.stats.avgResponseMs}ms
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5 truncate">
                          {lastActivityByStoreId[store.id]
                            ? `${lastActivityByStoreId[store.id]!.slice(0, 16).replace('T', ' ')} UTC`
                            : 'No recent activity'}
                        </p>
                      </td>

                      <td className="py-3.5 pl-3 pr-4 align-top text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-[138px]">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('pos', store.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Store className="w-3.5 h-3.5" aria-hidden="true" />
                            POS
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('simulator', store.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            Test Bot
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('architecture', store.id);
                            }}
                            aria-label={`Discord settings for ${store.storeName}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Setup
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Cross-Store Drive Sync & Orders Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Store Orders</h2>
            <button
              type="button"
              onClick={() => onNavigate('tracking')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Track Shipments
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {orders.slice(0, 4).map((ord) => (
              <div
                key={`${ord.orderId}-${ord.purchaseCode}`}
                className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {ord.storeName} · {ord.customerName}
                  </p>
                  <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                    {ord.orderId} · {ord.purchaseCode}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-slate-900 font-mono tabular-nums">
                    {formatIDR(ord.total)}
                  </p>
                  <p className="text-xs text-slate-500">{ord.paymentMethodLabel.split(' ')[0]}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Latest Drive Archive Writes</h2>
            <button
              type="button"
              onClick={() => onNavigate('drive')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
              Open Cloud Ledger
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {archiveFiles.slice(0, 4).map((file) => (
              <div key={file.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-xs font-mono text-slate-800 break-all">{file.fileName}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {file.folderPath} · Intent: {file.intentTag} · Code: {file.recordId.slice(-3)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Customer CRM Aggregated from Google Drive Log Archives */}
      <CustomerCrmModule
        stores={stores}
        orders={orders}
        archiveFiles={archiveFiles}
        focusedCustomerId={focusedCrmCustomerId}
        onOpenDriveLogs={() => onNavigate('drive')}
      />

      {/* Discord Webhook External Notification Service & System Activity Log */}
      <WebhookServicePanel
        stores={stores}
        webhooks={webhooks}
        webhookLogs={webhookLogs}
        systemActivityLogs={systemActivityLogs}
        onAddWebhook={onAddWebhook}
        onToggleWebhook={onToggleWebhook}
        onDeleteWebhook={onDeleteWebhook}
        onTestWebhook={onTestWebhook}
        onRetriggerWebhookLog={onRetriggerWebhookLog}
      />

      {/* Request New Store Bot Modal (5-Min Email+Phone OTP + CAPTCHA + Platform Owner Approval) */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-bot-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden shadow-lg my-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 id="create-bot-title" className="text-lg font-semibold text-slate-900">
                  Request New Store Bot ({stores.length}/{MAX_STORES_PER_BUSINESS_OWNER} Limit)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Requires verified email + mobile phone, 5-minute OTP codes, CAPTCHA, and Platform Owner Mail URL approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Close registration dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitStoreRequest} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
              {formError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="req-store-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Proposed Store Name *
                  </label>
                  <input
                    id="req-store-name"
                    type="text"
                    required
                    value={newStoreName}
                    onChange={(e) => setNewStoreName(e.target.value)}
                    placeholder="e.g., Kopi Nusantara Roasters"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="req-business-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Business Category *
                  </label>
                  <input
                    id="req-business-type"
                    type="text"
                    required
                    value={newBusinessType}
                    onChange={(e) => setNewBusinessType(e.target.value)}
                    placeholder="e.g., Coffee Retail / Digital Top-up"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="req-business-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Business Description &amp; Purpose (15+ chars) *
                </label>
                <textarea
                  id="req-business-desc"
                  rows={2}
                  required
                  minLength={15}
                  value={newBusinessDesc}
                  onChange={(e) => setNewBusinessDesc(e.target.value)}
                  placeholder="Describe the store inventory, bot use case, and settlement workflow..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="req-has-physical" className="block text-xs font-medium text-slate-700 mb-1">
                    Storefront Presence
                  </label>
                  <select
                    id="req-has-physical"
                    value={newHasPhysicalStore ? 'yes' : 'no'}
                    onChange={(e) => setNewHasPhysicalStore(e.target.value === 'yes')}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  >
                    <option value="yes">Physical Storefront</option>
                    <option value="no">Online / Digital Store Only</option>
                  </select>
                </div>

                {newHasPhysicalStore ? (
                  <div>
                    <label htmlFor="req-store-location" className="block text-xs font-medium text-slate-700 mb-1">
                      Physical Store Location *
                    </label>
                    <input
                      id="req-store-location"
                      type="text"
                      required
                      value={newStoreLocation}
                      onChange={(e) => setNewStoreLocation(e.target.value)}
                      placeholder="Full street address..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="req-online-url" className="block text-xs font-medium text-slate-700 mb-1">
                      Official HTTPS Store URL *
                    </label>
                    <input
                      id="req-online-url"
                      type="url"
                      required
                      value={newOnlineUrl}
                      onChange={(e) => setNewOnlineUrl(e.target.value)}
                      placeholder="https://tokopedia.com/your-store"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>

              {!newHasPhysicalStore && (
                <div>
                  <label htmlFor="req-nib-id" className="block text-xs font-medium text-slate-700 mb-1">
                    NIB / NPWP / Business Registration ID *
                  </label>
                  <input
                    id="req-nib-id"
                    type="text"
                    required
                    value={newRegId}
                    onChange={(e) => setNewRegId(e.target.value)}
                    placeholder="e.g., NIB-9120301849102"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRequiresShipping}
                  onChange={(e) => setNewRequiresShipping(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-700">
                  <strong>Physical delivery required</strong> — uncheck for digital items so shipping address &amp; ongkir remain hidden.
                </span>
              </label>

              {/* Verified Contact + 5-Minute Dual OTP & Human CAPTCHA */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    5-Minute Email &amp; Mobile OTP Verification + Human CAPTCHA
                  </span>
                  {otpExpiresAtMs && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-indigo-700">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      Expires in {Math.floor(otpRemainingSec / 60)}:
                      {String(otpRemainingSec % 60).padStart(2, '0')}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Account Email *
                    </label>
                    <input
                      id="req-email"
                      type="email"
                      required
                      value={reqEmail}
                      onChange={(e) => setReqEmail(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Mobile Phone / WhatsApp *
                    </label>
                    <input
                      id="req-phone"
                      type="tel"
                      required
                      value={reqPhone}
                      onChange={(e) => setReqPhone(e.target.value)}
                      placeholder="+62 812-3456-7890"
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                {/* Hidden Honeypot Trap */}
                <div className="sr-only" aria-hidden="true">
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <VisualCaptchaChallenge
                    compact
                    label="Visual Anti-Bot Security Image *"
                    challenge={challenge}
                    answer={captchaAnswer}
                    onAnswerChange={setCaptchaAnswer}
                    onRefresh={() => void loadModalChallenge()}
                    inputId="modal-captcha-answer"
                    inputTestId="modal-captcha-input"
                    imageTestId="modal-captcha-image"
                    containerTestId="modal-captcha-prompt"
                    inputMode="numeric"
                    placeholder="Enter image math result"
                    refreshLabel="New Image"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={sendingCodes}
                      data-testid="send-dual-otp-btn"
                      onClick={() => void handleSendDualOtpCodes()}
                      className="px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      {sendingCodes ? 'Sending...' : 'Send 5-Min OTP Codes'}
                    </button>
                  </div>
                </div>

                {sandboxOtpPreview && (
                  <div
                    data-testid="sandbox-otp-preview"
                    className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-mono text-amber-900"
                  >
                    Sandbox Verification Preview · Email OTP:{' '}
                    <strong>{sandboxOtpPreview.emailCode}</strong> · Mobile OTP:{' '}
                    <strong>{sandboxOtpPreview.phoneCode}</strong>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-email-otp" className="block text-xs font-medium text-slate-700 mb-1">
                      Email Verification Code (6 digits) *
                    </label>
                    <input
                      id="req-email-otp"
                      type="text"
                      required
                      maxLength={6}
                      value={emailOtpCode}
                      onChange={(e) => setEmailOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="123456"
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-phone-otp" className="block text-xs font-medium text-slate-700 mb-1">
                      Mobile Verification Code (6 digits) *
                    </label>
                    <input
                      id="req-phone-otp"
                      type="text"
                      required
                      maxLength={6}
                      value={phoneOtpCode}
                      onChange={(e) => setPhoneOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="654321"
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingRequest}
                  data-testid="submit-store-request-btn"
                  className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {submittingRequest ? 'Verifying & Submitting...' : 'Submit Store Creation Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
