import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  Bot,
  FolderSync,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  ShieldCheck,
  Store,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type {
  AccountCategory,
  AccountStatus,
  BotHealthStatus,
  DailyBackupRunRecord,
  DiscordWebhookEndpoint,
  DriveArchiveFile,
  ExploreDemoCredentials,
  FormSubmissionSecurityTelemetry,
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockDigestItemSummary,
  LowStockDigestTriggerSource,
  LowStockEmailDigestConfig,
  MerchantPaymentCertification,
  OrderRecord,
  StoreBot,
  StoreCreationRequest,
  SystemActivityCategory,
  SystemActivityLogEntry,
  UserAccountProfile,
  WebhookEventLogEntry,
  WorkerBindingRecord,
  WorkspaceNavTab,
} from './types';
import {
  deleteFirestoreUserAsOwner,
  syncFirebaseUserToFirestore,
  testFirestoreConnection,
  updateFirestoreUserAsOwner,
} from './services/firebase';
import {
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from './services/googleAuth';
import {
  changeSelfPasswordApi,
  deleteAccountAsOwner,
  exchangeFirebaseIdToken,
  fetchAllAccountsAsOwner,
  fetchAuthorizedStores,
  fetchSecurityActivityLogsApi,
  fetchSecurityTelemetryApi,
  fetchStoreCreationRequestsApi,
  fetchWorkerBindingsApi,
  loginWithEmailPassword,
  logoutServerSession,
  provisionExploreDemoApi,
  registerPublicAccount,
  resumeBoundWorkerSession,
  setOwnerBackupPasswordApi,
  syncAccountToDriveAsOwner,
  updateAccountAsOwner,
  updateSelfProfileApi,
} from './services/accountService';
import {
  dispatchDiscordWebhook,
  dispatchStoreEventWebhooks,
  retriggerWebhookLogEntry,
} from './services/webhookService';
import {
  fetchLowStockDigestStatus,
  sendLowStockDigestEmailApi,
} from './services/notificationService';
import { ControlStationView } from './components/ControlStationView';
import { PosManagerView } from './components/PosManagerView';
import { DiscordSimulatorView } from './components/DiscordSimulatorView';
import { ExpeditionTrackerView } from './components/ExpeditionTrackerView';
import { DriveCloudView, type UserDriveFolderIds } from './components/DriveCloudView';
import { ArchitectureGuideView } from './components/ArchitectureGuideView';
import { StoreAnalyticsView } from './components/StoreAnalyticsView';
import { AuthGateView, type PublicRegisterPayload } from './components/AuthGateView';
import { AccountManagementView } from './components/AccountManagementView';
import { AccountSettingsView } from './components/AccountSettingsView';
import { DemoSandboxBanner } from './components/DemoSandboxBanner';
import { KeyboardShortcutsGuide } from './components/KeyboardShortcutsGuide';
import {
  resolveGlobalKeyboardShortcut,
  type GlobalShortcutAction,
} from './utils/keyboardShortcutsLogic';
import {
  applyOrderStockDeduction,
  evaluateFleetLowStockAlerts,
  evaluateStoreLowStockAlerts,
} from './utils/lowStockLogic';
import {
  detectNewlyTriggeredLowStockAlerts,
  validateDigestRecipientEmail,
} from './utils/lowStockEmailDigest';
import { formatIDR } from './utils/posLogic';
import {
  DEFAULT_APP_PROGRAM_FOLDER_ID,
  DRIVE_CONTAINER_NAME,
} from './utils/driveFolderId';
import {
  buildDriveSubfolderPlan,
  type ProvisionedDriveHierarchy,
} from './utils/driveFolderPlan';
import {
  buildAccountDriveArchiveRecord,
  canAccessTab,
  getAccessibleStoreIds,
  getDefaultTabForRole,
  resolveAccountCategory,
} from './utils/rbacLogic';
import {
  applyBulkStoreStatusUpdate,
  createActivityLogEntry,
} from './utils/stationDashboardLogic';

const NAV_ITEMS: { id: WorkspaceNavTab; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: 'station', label: 'Main Station', Icon: LayoutDashboard },
  { id: 'analytics', label: 'Store Analytics', Icon: BarChart3 },
  { id: 'pos', label: 'Store POS & Catalog', Icon: Store },
  { id: 'simulator', label: 'Discord Bot Simulator', Icon: MessageSquare },
  { id: 'tracking', label: 'Expedition Tracker', Icon: Truck },
  { id: 'drive', label: 'Google Drive Cloud', Icon: FolderSync },
  { id: 'architecture', label: 'Discord Setup & Guide', Icon: Layers },
  { id: 'accounts', label: 'Account Management', Icon: Users },
  { id: 'settings', label: 'Account Settings', Icon: Settings },
];

const BREADCRUMB_LABELS: Record<WorkspaceNavTab, string> = {
  station: 'Vendor Control Station',
  analytics: 'Store Performance & Log Analytics',
  pos: 'Store Retail POS & Social Channels',
  simulator: 'Live Discord Simulator',
  tracking: 'Expedition Tracking',
  drive: 'Google Drive Cloud Ledger',
  architecture: 'Multi-Tenant Architecture & Discord Portal',
  accounts: 'Account Management & Access Control',
  settings: 'Account Settings & Security',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceNavTab>('station');
  const [stores, setStores] = useState<StoreBot[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>('');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [archiveFiles, setArchiveFiles] = useState<DriveArchiveFile[]>([]);
  const [webhooks, setWebhooks] = useState<DiscordWebhookEndpoint[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookEventLogEntry[]>([]);
  const [systemActivityLogs, setSystemActivityLogs] = useState<SystemActivityLogEntry[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [shortcutsGuideOpen, setShortcutsGuideOpen] = useState(false);
  const [trackingSeed, setTrackingSeed] = useState<{ courier?: string; awb?: string }>({});

  // Authenticated Account + Multi-Tenant RBAC + Security Telemetry (tokens strictly in memory)
  const [currentAccount, setCurrentAccount] = useState<UserAccountProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [managedAccounts, setManagedAccounts] = useState<UserAccountProfile[]>([]);
  const [workerBindings, setWorkerBindings] = useState<WorkerBindingRecord[]>([]);
  const [storeRequests, setStoreRequests] = useState<StoreCreationRequest[]>([]);
  const [securityTelemetry, setSecurityTelemetry] = useState<FormSubmissionSecurityTelemetry[]>([]);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(false);
  const [isCheckingAutoLogin, setIsCheckingAutoLogin] = useState(true);
  const [authError, setAuthError] = useState('');
  const [demoSandboxCredentials, setDemoSandboxCredentials] =
    useState<ExploreDemoCredentials | null>(null);

  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [userFolderIds, setUserFolderIds] = useState<UserDriveFolderIds>({
    AppStorage: DEFAULT_APP_PROGRAM_FOLDER_ID,
    Logs: '',
    UserData: '',
    Backups: '',
    Accounts: '',
  });
  const [provisionedHierarchy, setProvisionedHierarchy] =
    useState<ProvisionedDriveHierarchy | null>(null);
  const [driveSubfolderPrompt, setDriveSubfolderPrompt] = useState<{
    title: string;
    description: string;
    storeIds: string[];
    includeAccountsSubfolders: boolean;
  } | null>(null);
  const [isProvisioningDrive, setIsProvisioningDrive] = useState(false);
  const [drivePromptStatus, setDrivePromptStatus] = useState('');

  // Automated Low-Stock Email Digest Notification State
  const [lowStockEmailConfig, setLowStockEmailConfig] = useState<LowStockEmailDigestConfig>({
    autoSendEnabled: true,
    recipientEmail: 'reynaldijulian05@gmail.com',
    cadence: 'immediate',
    storeFilterId: 'all',
    includeOutOfStockOnly: false,
  });
  const [digestProviderMode, setDigestProviderMode] =
    useState<LowStockDigestDeliveryMode>('sandbox_outbox');
  const [digestProviderLabel, setDigestProviderLabel] = useState<string>(
    'Local Digest Outbox (Add RESEND_API_KEY for live email)'
  );
  const [digestLogs, setDigestLogs] = useState<LowStockDigestDeliveryLog[]>([]);
  const [isSendingDigest, setIsSendingDigest] = useState(false);

  // Startup Firestore probe + Bound Worker Auto-Login Cookie Resume (active only after first sign-in)
  useEffect(() => {
    void testFirestoreConnection();
    let active = true;
    void resumeBoundWorkerSession()
      .then((res) => {
        if (!active || !res) return;
        setCurrentAccount(res.account);
        setSessionToken(res.token);
        setActiveTab(getDefaultTabForRole(res.account));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsCheckingAutoLogin(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshManagedAccounts = useCallback(async (tokenOverride?: string) => {
    const token = tokenOverride ?? sessionToken;
    if (!token) return;
    setIsLoadingAccounts(true);
    try {
      const list = await fetchAllAccountsAsOwner(token);
      setManagedAccounts(list);
      const accountRecords = list.map((acc) =>
        buildAccountDriveArchiveRecord(acc, new Date(acc.updatedAt || acc.createdAt))
      );
      setArchiveFiles((prev) => {
        const nonAccount = prev.filter((f) => f.rootCategory !== 'Accounts');
        return [...accountRecords, ...nonAccount];
      });
    } catch {
      // Worker or expired session
    } finally {
      setIsLoadingAccounts(false);
    }
  }, [sessionToken]);

  const refreshMultiTenantState = useCallback(
    async (tokenOverride?: string, categoryOverride?: AccountCategory) => {
      const token = tokenOverride ?? sessionToken;
      if (!token) return;
      try {
        const authorizedStores = await fetchAuthorizedStores(token);
        setStores((prev) => {
          if (authorizedStores.length === 0) return prev;
          const map = new Map(prev.map((s) => [s.id, s]));
          for (const srvStore of authorizedStores) {
            map.set(srvStore.id, srvStore);
          }
          return Array.from(map.values());
        });
      } catch {
        // Keep local seed if endpoint unavailable
      }

      const activeCategory =
        categoryOverride ??
        (currentAccount ? resolveAccountCategory(currentAccount) : 'worker');
      if (activeCategory === 'worker') {
        setWorkerBindings([]);
        setStoreRequests([]);
        setSecurityTelemetry([]);
        return;
      }

      const [bindingsRes, reqRes, telRes, secLogsRes] = await Promise.allSettled([
        fetchWorkerBindingsApi(token),
        fetchStoreCreationRequestsApi(token),
        fetchSecurityTelemetryApi(token),
        fetchSecurityActivityLogsApi(token),
      ]);
      if (bindingsRes.status === 'fulfilled') {
        setWorkerBindings(bindingsRes.value);
      }
      if (reqRes.status === 'fulfilled') {
        setStoreRequests(reqRes.value);
      }
      if (telRes.status === 'fulfilled') {
        setSecurityTelemetry(telRes.value);
      }
      if (secLogsRes.status === 'fulfilled' && secLogsRes.value.length > 0) {
        setSystemActivityLogs((prev) => {
          const mergedMap = new Map<string, SystemActivityLogEntry>();
          for (const srvEntry of secLogsRes.value) {
            mergedMap.set(srvEntry.id, srvEntry);
          }
          for (const localEntry of prev) {
            if (!mergedMap.has(localEntry.id)) {
              mergedMap.set(localEntry.id, localEntry);
            }
          }
          return Array.from(mergedMap.values())
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
            .slice(0, 150);
        });
      }
    },
    [sessionToken, currentAccount]
  );

  const recordSystemActivity = useCallback(
    (params: {
      category: SystemActivityCategory;
      title: string;
      detail: string;
      storeId?: string;
      storeName?: string;
      actorOverride?: string;
    }) => {
      const entry = createActivityLogEntry({
        ...params,
        actor: params.actorOverride ?? currentAccount?.email ?? googleUser?.email ?? 'System',
      });
      setSystemActivityLogs((prev) => [entry, ...prev].slice(0, 80));
    },
    [currentAccount?.email, googleUser?.email]
  );

  // Sync scoped multi-tenant state + Owner alerts/Drive master ID whenever session changes
  useEffect(() => {
    if (!currentAccount || !sessionToken) return;
    const category = resolveAccountCategory(currentAccount);
    void refreshMultiTenantState(sessionToken, category);

    if (category === 'platform_owner' || category === 'business_owner') {
      void refreshManagedAccounts(sessionToken);
    }

    if (currentAccount.role !== 'owner') return;
    const preferredEmail = currentAccount.contactEmail || currentAccount.email;
    setLowStockEmailConfig((prev) =>
      prev.recipientEmail ? prev : { ...prev, recipientEmail: preferredEmail }
    );
    void fetchLowStockDigestStatus(sessionToken)
      .then((status) => {
        setDigestProviderMode(status.providerMode);
        setDigestProviderLabel(status.providerLabel);
        setDigestLogs(status.logs);
      })
      .catch(() => {});

    void fetch('/api/drive/owner-master-id', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { appStorageFolderId?: string } | null) => {
        const masterId = data?.appStorageFolderId?.trim();
        if (masterId) {
          setUserFolderIds((prev) =>
            prev.AppStorage ? prev : { ...prev, AppStorage: masterId }
          );
        }
      })
      .catch(() => {});
  }, [currentAccount, sessionToken, refreshManagedAccounts, refreshMultiTenantState]);

  const dispatchLowStockDigest = useCallback(
    async (
      items: LowStockDigestItemSummary[],
      triggerSource: LowStockDigestTriggerSource,
      configOverride?: LowStockEmailDigestConfig
    ) => {
      if (!sessionToken || currentAccount?.role !== 'owner') return;
      const cfg = configOverride ?? lowStockEmailConfig;
      const emailCheck = validateDigestRecipientEmail(cfg.recipientEmail);
      if (!emailCheck.valid || items.length === 0) {
        if (triggerSource === 'manual_owner') {
          throw new Error(
            emailCheck.error || 'No low-stock items available to dispatch.'
          );
        }
        return;
      }

      setIsSendingDigest(true);
      try {
        const result = await sendLowStockDigestEmailApi({
          sessionToken,
          recipientEmail: emailCheck.normalized,
          items,
          triggerSource,
          storeFilterId: cfg.storeFilterId,
          includeOutOfStockOnly: cfg.includeOutOfStockOnly,
        });
        setDigestProviderMode(result.providerMode);
        setDigestLogs((prev) => [result.log, ...prev].slice(0, 50));
        recordSystemActivity({
          category: 'low_stock_email_sent',
          title:
            triggerSource === 'auto_stock_drop'
              ? 'Auto Low-Stock Digest Sent'
              : 'Low-Stock Email Digest Sent',
          detail: `Dispatched ${result.log.alertCount} low-stock ${
            result.log.alertCount === 1 ? 'item' : 'items'
          } to ${result.log.recipientEmail} via ${
            result.providerMode === 'live_resend' ? 'Resend Live Email' : 'Local Outbox'
          }.`,
        });
      } finally {
        setIsSendingDigest(false);
      }
    },
    [currentAccount?.role, lowStockEmailConfig, recordSystemActivity, sessionToken]
  );

  const handleSendManualLowStockDigest = useCallback(async () => {
    const fleetAlerts = evaluateFleetLowStockAlerts(stores);
    await dispatchLowStockDigest(fleetAlerts, 'manual_owner');
  }, [dispatchLowStockDigest, stores]);

  // Restore active Firebase Google Auth session on reload
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setDriveAccessToken(token);
        void (async () => {
          try {
            const idToken = await user.getIdToken();
            const session = await exchangeFirebaseIdToken({
              idToken,
              driveAccessToken: token,
            });
            setCurrentAccount(session.account);
            setSessionToken(session.token);
            setActiveTab((prev) =>
              canAccessTab(session.account, prev)
                ? prev
                : getDefaultTabForRole(session.account)
            );
            if (session.driveArchive) {
              setArchiveFiles((prev) => [
                session.driveArchive!,
                ...prev.filter((f) => f.fileName !== session.driveArchive!.fileName),
              ]);
            }
            void syncFirebaseUserToFirestore(session.account).catch(() => {});
            const cat = resolveAccountCategory(session.account);
            if (cat === 'platform_owner' || cat === 'business_owner') {
              void refreshManagedAccounts(session.token);
            }
          } catch (err) {
            setAuthError(
              err instanceof Error ? err.message : 'Unable to restore Google session.'
            );
          }
        })();
      },
      () => {
        setGoogleUser(null);
        setDriveAccessToken(null);
      }
    );
    return unsubscribe;
  }, [refreshManagedAccounts]);

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError('');
    try {
      const { user, accessToken, idToken } = await googleSignIn();
      setGoogleUser(user);
      setDriveAccessToken(accessToken);

      const session = await exchangeFirebaseIdToken({
        idToken,
        driveAccessToken: accessToken,
        userRootFolderIds: userFolderIds,
      });

      setCurrentAccount(session.account);
      setSessionToken(session.token);
      setActiveTab(getDefaultTabForRole(session.account));

      if (session.driveArchive) {
        setArchiveFiles((prev) => [
          session.driveArchive!,
          ...prev.filter((f) => f.fileName !== session.driveArchive!.fileName),
        ]);
      }

      void syncFirebaseUserToFirestore(session.account).catch(() => {});

      if (session.account.role === 'owner') {
        void refreshManagedAccounts(session.token);
        if (accessToken && !provisionedHierarchy) {
          const allStoreIds = stores.map((s) => s.id);
          const plan = buildDriveSubfolderPlan(allStoreIds, {
            includeAccountsSubfolders: true,
          });
          setDriveSubfolderPrompt({
            title: `Auto-Create ${DRIVE_CONTAINER_NAME} Folders & Subfolders in Your Google Drive?`,
            description: `Create ${DRIVE_CONTAINER_NAME} (${DEFAULT_APP_PROGRAM_FOLDER_ID}) with all 5 root folders (AppStorage, Logs, UserData, Backups, Accounts) and ${plan.subfolders.length} subfolders for your store bots and accounts inside ${user.email ?? 'your Google Drive'}.`,
            storeIds: allStoreIds,
            includeAccountsSubfolders: true,
          });
        }
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('popup-closed-by-user')) {
        setAuthError(err.message);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleEmailPasswordLogin = async (email: string, password: string) => {
    setAuthError('');
    const session = await loginWithEmailPassword(email, password);
    setCurrentAccount(session.account);
    setSessionToken(session.token);
    setActiveTab(getDefaultTabForRole(session.account));
    const cat = resolveAccountCategory(session.account);
    if (cat === 'platform_owner' || cat === 'business_owner') {
      void refreshManagedAccounts(session.token);
    }
  };

  const handleRegisterPublicUser = async (input: PublicRegisterPayload) => {
    setAuthError('');
    const session = await registerPublicAccount(input);
    setDemoSandboxCredentials(null);
    setCurrentAccount(session.account);
    setSessionToken(session.token);
    setActiveTab(getDefaultTabForRole(session.account));
    if (session.driveArchive) {
      setArchiveFiles((prev) => [session.driveArchive!, ...prev]);
    }
  };

  const handleExploreDemo = async () => {
    setAuthError('');
    const session = await provisionExploreDemoApi();
    setDemoSandboxCredentials(session.demoCredentials);
    setCurrentAccount(session.account);
    setSessionToken(session.token);
    setActiveStoreId(session.demoCredentials.storeId);
    setActiveTab(getDefaultTabForRole(session.account));
  };

  const handleSwitchDemoRole = (targetRole: 'business_owner' | 'worker') => {
    if (!demoSandboxCredentials) return;
    const nextEntry =
      targetRole === 'business_owner'
        ? demoSandboxCredentials.businessOwner
        : demoSandboxCredentials.storeStaff;
    setCurrentAccount(nextEntry.account);
    setSessionToken(nextEntry.token);
    setActiveStoreId(demoSandboxCredentials.storeId);
    setActiveTab(getDefaultTabForRole(nextEntry.account));
    setMobileMenuOpen(false);
  };

  const handleSignOut = async () => {
    try {
      await googleSignOut();
    } catch {
      // Ignore if signed in via password only
    }
    await logoutServerSession();
    setCurrentAccount(null);
    setSessionToken(null);
    setDemoSandboxCredentials(null);
    setStores([]);
    setActiveStoreId('');
    setOrders([]);
    setManagedAccounts([]);
    setWorkerBindings([]);
    setStoreRequests([]);
    setSecurityTelemetry([]);
    setSystemActivityLogs([]);
    setGoogleUser(null);
    setDriveAccessToken(null);
    setProvisionedHierarchy(null);
    setDriveSubfolderPrompt(null);
    setDrivePromptStatus('');
    setAuthError('');
    setMobileMenuOpen(false);
  };

  const handleConfirmAutoCreateDriveSubfolders = async () => {
    if (!driveSubfolderPrompt || !driveAccessToken || !sessionToken) return;
    setIsProvisioningDrive(true);
    setDrivePromptStatus('');
    try {
      const res = await fetch('/api/drive/provision-subfolders', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'x-drive-access-token': driveAccessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          storeIds: driveSubfolderPrompt.storeIds,
          userRootFolderIds: userFolderIds,
          includeAccountsSubfolders: driveSubfolderPrompt.includeAccountsSubfolders,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create Google Drive subfolders.');
      }
      if (data.folders) {
        setUserFolderIds(data.folders as UserDriveFolderIds);
      }
      if (data.hierarchy) {
        const nextHierarchy = data.hierarchy as ProvisionedDriveHierarchy;
        setProvisionedHierarchy((prev) => {
          if (!prev) return nextHierarchy;
          const mergedMap = new Map(
            prev.subfolders.map((sf) => [`${sf.rootCategory}:${sf.folderName}`, sf])
          );
          for (const sf of nextHierarchy.subfolders) {
            mergedMap.set(`${sf.rootCategory}:${sf.folderName}`, sf);
          }
          return {
            ...nextHierarchy,
            containerFolderId: nextHierarchy.containerFolderId ?? prev.containerFolderId,
            containerWebViewLink:
              nextHierarchy.containerWebViewLink ?? prev.containerWebViewLink,
            subfolders: Array.from(mergedMap.values()),
          };
        });
      }
      setDriveSubfolderPrompt(null);
    } catch (err) {
      setDrivePromptStatus(
        err instanceof Error ? err.message : 'Unable to create Google Drive subfolders.'
      );
    } finally {
      setIsProvisioningDrive(false);
    }
  };

  const handleOwnerUpdateAccount = async (
    uid: string,
    patch: { status?: AccountStatus; assignedStoreIds?: string[] }
  ) => {
    if (!sessionToken) return;
    const { account, driveArchive } = await updateAccountAsOwner({
      sessionToken,
      uid,
      patch,
      driveAccessToken,
      userRootFolderIds: userFolderIds,
    });
    setManagedAccounts((prev) => prev.map((a) => (a.uid === account.uid ? account : a)));
    setArchiveFiles((prev) => [
      driveArchive,
      ...prev.filter((f) => f.fileName !== driveArchive.fileName),
    ]);
    void updateFirestoreUserAsOwner(account).catch(() => {});
    recordSystemActivity({
      category: 'account_updated',
      title: 'Account Permissions Updated',
      detail: `Updated ${account.email} (${account.status}, stores: ${account.assignedStoreIds.join(', ') || 'none'}).`,
    });
  };

  const handleOwnerSyncAccountDrive = async (uid: string) => {
    if (!sessionToken) return;
    const { account, driveArchive } = await syncAccountToDriveAsOwner({
      sessionToken,
      uid,
      driveAccessToken,
      userRootFolderIds: userFolderIds,
    });
    setManagedAccounts((prev) => prev.map((a) => (a.uid === account.uid ? account : a)));
    setArchiveFiles((prev) => [
      driveArchive,
      ...prev.filter((f) => f.fileName !== driveArchive.fileName),
    ]);
    void updateFirestoreUserAsOwner(account).catch(() => {});
  };

  const handleOwnerDeleteAccount = async (uid: string) => {
    if (!sessionToken) return;
    const target = managedAccounts.find((a) => a.uid === uid);
    await deleteAccountAsOwner(sessionToken, uid);
    setManagedAccounts((prev) => prev.filter((a) => a.uid !== uid));
    void deleteFirestoreUserAsOwner(uid).catch(() => {});
    if (target) {
      recordSystemActivity({
        category: 'account_deleted',
        title: 'User Account Removed',
        detail: `Removed registered Store User account ${target.email}.`,
      });
    }
  };

  const handleSetOwnerBackupPassword = async (newPassword: string) => {
    if (!sessionToken) return;
    await setOwnerBackupPasswordApi(sessionToken, newPassword);
    setCurrentAccount((prev) => (prev ? { ...prev, hasPassword: true } : prev));
  };

  const handleUpdateSelfProfile = async (input: {
    displayName: string;
    email?: string;
    contactEmail?: string;
    whatsapp?: string;
    businessNote?: string;
    currentPasswordForEmailChange?: string;
  }) => {
    if (!sessionToken) {
      throw new Error('Your session expired. Please sign in again.');
    }
    const previousEmail = currentAccount?.email;
    const { account, token, driveArchive } = await updateSelfProfileApi({
      sessionToken,
      ...input,
      driveAccessToken,
      userRootFolderIds: userFolderIds,
    });
    setCurrentAccount(account);
    setSessionToken(token);
    setManagedAccounts((prev) =>
      prev.some((a) => a.uid === account.uid)
        ? prev.map((a) => (a.uid === account.uid ? account : a))
        : prev
    );
    if (driveArchive) {
      setArchiveFiles((prev) => [
        driveArchive,
        ...prev.filter((f) => f.fileName !== driveArchive.fileName),
      ]);
    }
    void syncFirebaseUserToFirestore(account).catch(() => {});
    recordSystemActivity({
      category: 'account_updated',
      title: 'Account Profile Updated',
      detail:
        previousEmail && previousEmail !== account.email
          ? `${account.displayName} updated profile & login email (${previousEmail} -> ${account.email}).`
          : `${account.displayName} (${account.email}) updated account contact & profile details.`,
      actorOverride: account.email,
    });
  };

  const handleChangeSelfPassword = async (input: {
    currentPassword?: string;
    newPassword: string;
    confirmPassword: string;
  }) => {
    if (!sessionToken) {
      throw new Error('Your session expired. Please sign in again.');
    }
    const { account } = await changeSelfPasswordApi({
      sessionToken,
      ...input,
    });
    setCurrentAccount(account);
    recordSystemActivity({
      category: 'account_updated',
      title: 'Account Password Changed',
      detail: `${account.displayName} (${account.email}) updated their account password.`,
      actorOverride: account.email,
    });
  };

  // Strict Multi-Tenant RBAC-filtered navigation & store isolation
  const visibleNavItems = useMemo(() => {
    if (!currentAccount) return [];
    return NAV_ITEMS.filter((item) => canAccessTab(currentAccount, item.id));
  }, [currentAccount]);

  const accessibleStores = useMemo(() => {
    if (!currentAccount) return [];
    const allowedIds = getAccessibleStoreIds(currentAccount, stores);
    return stores.filter((s) => allowedIds.includes(s.id));
  }, [currentAccount, stores]);

  const accessibleStoreIdSet = useMemo(
    () => new Set(accessibleStores.map((s) => s.id)),
    [accessibleStores]
  );

  const accessibleOrders = useMemo(
    () => orders.filter((o) => accessibleStoreIdSet.has(o.storeId)),
    [orders, accessibleStoreIdSet]
  );

  const accessibleArchiveFiles = useMemo(() => {
    if (!currentAccount) return [];
    if (resolveAccountCategory(currentAccount) === 'platform_owner') {
      return archiveFiles;
    }
    return archiveFiles.filter(
      (f) => !f.storeId || accessibleStoreIdSet.has(f.storeId)
    );
  }, [archiveFiles, accessibleStoreIdSet, currentAccount]);

  const accessibleWebhooks = useMemo(
    () => webhooks.filter((w) => accessibleStoreIdSet.has(w.storeId)),
    [webhooks, accessibleStoreIdSet]
  );

  const accessibleWebhookLogs = useMemo(
    () => webhookLogs.filter((l) => accessibleStoreIdSet.has(l.storeId)),
    [webhookLogs, accessibleStoreIdSet]
  );

  const accessibleSystemActivityLogs = useMemo(() => {
    if (!currentAccount) return [];
    if (resolveAccountCategory(currentAccount) === 'platform_owner') {
      return systemActivityLogs;
    }
    const actorEmailLower = currentAccount.email.trim().toLowerCase();
    const actorNameLower = currentAccount.displayName.trim().toLowerCase();
    return systemActivityLogs.filter((entry) => {
      if (entry.storeId) {
        return accessibleStoreIdSet.has(entry.storeId);
      }
      const entryActor = (entry.actor ?? '').trim().toLowerCase();
      return entryActor === actorEmailLower || entryActor === actorNameLower;
    });
  }, [systemActivityLogs, accessibleStoreIdSet, currentAccount]);

  const effectiveActiveTab: WorkspaceNavTab = currentAccount
    ? canAccessTab(currentAccount, activeTab)
      ? activeTab
      : getDefaultTabForRole(currentAccount)
    : 'station';

  const activeStore = accessibleStores.find((s) => s.id === activeStoreId) ?? accessibleStores[0];

  const handleNavigate = useCallback(
    (tab: WorkspaceNavTab, storeId?: string) => {
      if (currentAccount && !canAccessTab(currentAccount, tab)) {
        return;
      }
      if (storeId) setActiveStoreId(storeId);
      setActiveTab(tab);
      setMobileMenuOpen(false);
    },
    [currentAccount]
  );

  const visibleNavTabIds = useMemo(
    () => visibleNavItems.map((item) => item.id),
    [visibleNavItems]
  );

  const executeGlobalShortcutAction = useCallback(
    (action: GlobalShortcutAction) => {
      if (!currentAccount) return;
      if (action.type === 'navigate') {
        handleNavigate(action.tab);
        return;
      }
      if (action.type === 'toggle_guide') {
        setShortcutsGuideOpen((prev) => !prev);
        return;
      }
      if (action.type === 'close_guide') {
        setShortcutsGuideOpen(false);
        return;
      }
      if (action.type === 'focus_store_search') {
        if (canAccessTab(currentAccount, 'station')) {
          setActiveTab('station');
          setMobileMenuOpen(false);
          window.setTimeout(() => {
            const storeSearch = document.querySelector<HTMLInputElement>(
              '[data-testid="station-store-search-input"]'
            );
            if (storeSearch) {
              storeSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
              storeSearch.focus();
              storeSearch.select();
            }
          }, 60);
        } else {
          const fallbackInput = document.querySelector<HTMLInputElement>(
            'main input[type="search"], main input[type="text"]'
          );
          fallbackInput?.focus();
        }
        return;
      }
      if (action.type === 'focus_global_search') {
        if (canAccessTab(currentAccount, 'station')) {
          setActiveTab('station');
          setMobileMenuOpen(false);
          window.setTimeout(() => {
            const globalSearch = document.querySelector<HTMLInputElement>(
              '[data-testid="station-global-search-input"]'
            );
            if (globalSearch) {
              globalSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
              globalSearch.focus();
              globalSearch.select();
            }
          }, 60);
        }
      }
    },
    [currentAccount, handleNavigate]
  );

  useEffect(() => {
    if (!currentAccount) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase() ?? '';
      const isTypingInInput =
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        Boolean(target?.isContentEditable);

      const action = resolveGlobalKeyboardShortcut(
        {
          key: event.key,
          code: event.code,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        },
        {
          allowedTabs: visibleNavTabIds,
          isTypingInInput,
          isGuideOpen: shortcutsGuideOpen,
        }
      );
      if (!action) return;
      event.preventDefault();
      executeGlobalShortcutAction(action);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentAccount, visibleNavTabIds, shortcutsGuideOpen, executeGlobalShortcutAction]);

  const handleUpdateStore = (updated: StoreBot) => {
    const previousStore = stores.find((s) => s.id === updated.id);
    setStores((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    recordSystemActivity({
      category: 'pos_updated',
      title: 'Store Catalog & POS Saved',
      detail: `Updated POS configuration, stock, or social channels for ${updated.storeName} (${updated.id}).`,
      storeId: updated.id,
      storeName: updated.storeName,
    });

    if (lowStockEmailConfig.autoSendEnabled && currentAccount?.role === 'owner') {
      const newlyTriggered = detectNewlyTriggeredLowStockAlerts(previousStore, updated);
      if (newlyTriggered.length > 0) {
        const nextStores = stores.map((s) => (s.id === updated.id ? updated : s));
        const allAlerts = evaluateFleetLowStockAlerts(nextStores);
        void dispatchLowStockDigest(allAlerts, 'auto_stock_drop').catch(() => {});
      }
    }
  };

  const handleMerchantCertificationSaved = useCallback(
    (storeId: string, certification: MerchantPaymentCertification) => {
      setStores((prev) =>
        prev.map((s) =>
          s.id === storeId ? { ...s, merchantPaymentCertification: certification } : s
        )
      );
      recordSystemActivity({
        category: 'qr_merchant_certified',
        title: 'Certified Merchant Payment QR Saved',
        detail: `Certified ${certification.acquirerName} (${certification.mode}) for store ${storeId}.`,
        storeId,
      });
    },
    [recordSystemActivity]
  );

  const handleStoreProvisioned = (newStore: StoreBot) => {
    setStores((prev) => {
      const withoutDup = prev.filter((s) => s.id !== newStore.id);
      return [...withoutDup, newStore];
    });
    setActiveStoreId(newStore.id);
    recordSystemActivity({
      category: 'store_created',
      title: 'Store Bot Approved & Provisioned',
      detail: `Provisioned ${newStore.storeName} (${newStore.id}) for owner ${newStore.ownerName}.`,
      storeId: newStore.id,
      storeName: newStore.storeName,
    });
    if (driveAccessToken && currentAccount?.role === 'owner') {
      setDriveSubfolderPrompt({
        title: `Auto-Create ${DRIVE_CONTAINER_NAME} Subfolders for ${newStore.id}?`,
        description: `Create dedicated subfolders for ${newStore.storeName} (${newStore.id}) inside ${DRIVE_CONTAINER_NAME}/AppStorage, Logs, UserData, and Backups in your connected Google Drive.`,
        storeIds: [newStore.id],
        includeAccountsSubfolders: false,
      });
    }
  };

  const appendWebhookLogs = (entries: WebhookEventLogEntry[]) => {
    if (entries.length === 0) return;
    setWebhookLogs((prev) => [...entries, ...prev].slice(0, 60));
    setWebhooks((prev) =>
      prev.map((hook) => {
        const latest = entries.find((e) => e.webhookId === hook.id);
        return latest
          ? {
              ...hook,
              lastTriggeredAt: latest.triggeredAt,
              lastStatus: latest.status,
            }
          : hook;
      })
    );
  };

  const handleAddWebhook = (endpoint: DiscordWebhookEndpoint) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    if (!accessibleStoreIdSet.has(endpoint.storeId)) return;
    setWebhooks((prev) => [endpoint, ...prev]);
    recordSystemActivity({
      category: 'webhook_registered',
      title: 'Webhook Registered',
      detail: `Added Discord webhook ${endpoint.label} (${endpoint.deliveryMode}) for ${endpoint.storeName} (${endpoint.events.length} subscribed events).`,
      storeId: endpoint.storeId,
      storeName: endpoint.storeName,
    });
  };

  const handleToggleWebhook = (webhookId: string) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    const target = webhooks.find((hook) => hook.id === webhookId);
    if (!target || !accessibleStoreIdSet.has(target.storeId)) return;
    setWebhooks((prev) =>
      prev.map((hook) =>
        hook.id === webhookId ? { ...hook, enabled: !hook.enabled } : hook
      )
    );
    const nextEnabled = !target.enabled;
    recordSystemActivity({
      category: 'webhook_toggled',
      title: nextEnabled ? 'Webhook Enabled' : 'Webhook Paused',
      detail: `${nextEnabled ? 'Re-enabled' : 'Paused'} Discord webhook ${target.label} for ${target.storeName}.`,
      storeId: target.storeId,
      storeName: target.storeName,
    });
  };

  const handleDeleteWebhook = (webhookId: string) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    const target = webhooks.find((hook) => hook.id === webhookId);
    if (!target || !accessibleStoreIdSet.has(target.storeId)) return;
    setWebhooks((prev) => prev.filter((hook) => hook.id !== webhookId));
    recordSystemActivity({
      category: 'webhook_deleted',
      title: 'Webhook Removed',
      detail: `Removed Discord webhook ${target.label} from ${target.storeName}.`,
      storeId: target.storeId,
      storeName: target.storeName,
    });
  };

  const handleTestWebhook = async (webhook: DiscordWebhookEndpoint) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    if (!accessibleStoreIdSet.has(webhook.storeId)) return;
    const entry = await dispatchDiscordWebhook(
      webhook,
      'test_ping',
      `Connectivity test ping dispatched from TSNChatbot Main Station to ${webhook.label}.`,
      {
        Mode: webhook.deliveryMode === 'live' ? 'Live Discord HTTP' : 'Simulated Sandbox',
        Store: webhook.storeName,
      },
      sessionToken
    );
    appendWebhookLogs([entry]);
    recordSystemActivity({
      category: 'webhook_tested',
      title: 'Webhook Test Ping',
      detail: `Sent test ping to ${webhook.label} (${entry.status === 'delivered' ? `HTTP ${entry.httpStatus} Delivered` : 'Delivery Failed'}).`,
      storeId: webhook.storeId,
      storeName: webhook.storeName,
    });
  };

  const handleRetriggerWebhookLog = async (
    entry: WebhookEventLogEntry
  ): Promise<WebhookEventLogEntry> => {
    const targetHook = webhooks.find((hook) => hook.id === entry.webhookId);
    const replayed = await retriggerWebhookLogEntry(entry, targetHook, sessionToken);
    appendWebhookLogs([replayed]);
    recordSystemActivity({
      category: 'webhook_retriggered',
      title: 'Webhook Event Re-triggered',
      detail: `Manually replayed ${entry.eventType} to ${entry.webhookLabel} (${replayed.status === 'delivered' ? `HTTP ${replayed.httpStatus} Delivered` : `HTTP ${replayed.httpStatus || 'Error'} Failed`}, attempt #${replayed.attemptNumber ?? 2}).`,
      storeId: entry.storeId,
      storeName: entry.storeName,
    });
    return replayed;
  };

  const handleUpdateStoreStatus = (storeId: string, status: BotHealthStatus) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    if (!accessibleStoreIdSet.has(storeId)) return;
    const targetStore = stores.find((s) => s.id === storeId);
    setStores((prev) =>
      prev.map((s) => (s.id === storeId ? { ...s, status } : s))
    );
    if (targetStore && targetStore.status !== status) {
      recordSystemActivity({
        category: 'bot_status_changed',
        title: 'Bot Status Changed',
        detail: `Changed ${targetStore.storeName} (${storeId}) operational status from "${targetStore.status}" to "${status}".`,
        storeId,
        storeName: targetStore.storeName,
      });

      void dispatchStoreEventWebhooks(
        webhooks,
        storeId,
        'bot_status',
        `${targetStore.storeName} (${storeId}) bot status changed from "${targetStore.status}" to "${status}".`,
        {
          'Previous Status': targetStore.status,
          'New Status': status,
          Handle: targetStore.discordConfig.botHandle,
        },
        sessionToken
      ).then(appendWebhookLogs);
    }
  };

  const handleBulkUpdateStoreStatus = (storeIds: string[], status: BotHealthStatus) => {
    if (!currentAccount || resolveAccountCategory(currentAccount) === 'worker') return;
    const allowedTargetIds = storeIds.filter((id) => accessibleStoreIdSet.has(id));
    const { updatedStores, changedStores } = applyBulkStoreStatusUpdate(
      stores,
      allowedTargetIds,
      status
    );
    if (changedStores.length === 0) return;

    setStores(updatedStores);

    const affectedIds = changedStores.map((c) => c.store.id).join(', ');
    recordSystemActivity({
      category: 'bot_status_changed',
      title: 'Bulk Status Update',
      detail: `Bulk-updated ${changedStores.length} store ${
        changedStores.length === 1 ? 'bot' : 'bots'
      } (${affectedIds}) to "${status}".`,
      storeId: changedStores.length === 1 ? changedStores[0].store.id : undefined,
      storeName:
        changedStores.length === 1
          ? changedStores[0].store.storeName
          : `${changedStores.length} Store Bots`,
    });

    for (const { store, previousStatus } of changedStores) {
      void dispatchStoreEventWebhooks(
        webhooks,
        store.id,
        'bot_status',
        `Bulk action changed ${store.storeName} (${store.id}) bot status from "${previousStatus}" to "${status}".`,
        {
          'Previous Status': previousStatus,
          'New Status': status,
          Trigger: 'Bulk Fleet Toggle',
        },
        sessionToken
      ).then(appendWebhookLogs);
    }
  };

  const handleOrderCreated = (order: OrderRecord) => {
    setOrders((prev) => [order, ...prev]);
    const currentStore = stores.find((s) => s.id === order.storeId);
    const updatedStore = currentStore
      ? applyOrderStockDeduction(currentStore, order.items)
      : null;

    setStores((prev) =>
      prev.map((s) => {
        if (s.id !== order.storeId) return s;
        const withDeductedStock = applyOrderStockDeduction(s, order.items);
        return {
          ...withDeductedStock,
          stats: {
            ...withDeductedStock.stats,
            ordersThisMonth: withDeductedStock.stats.ordersThisMonth + 1,
          },
        };
      })
    );

    void dispatchStoreEventWebhooks(
      webhooks,
      order.storeId,
      'new_order',
      `Order ${order.purchaseCode} placed by ${order.customerName} (${formatIDR(order.total)} via ${order.paymentMethodLabel}).`,
      {
        'Order ID': order.orderId,
        Total: formatIDR(order.total),
        Payment: order.paymentMethodLabel,
      },
      sessionToken
    ).then(appendWebhookLogs);

    if (updatedStore) {
      const purchasedIds = new Set(order.items.map((i) => i.productId));
      const newlyTriggered = evaluateStoreLowStockAlerts(updatedStore).filter((a) =>
        purchasedIds.has(a.productId)
      );
      for (const alert of newlyTriggered) {
        void dispatchStoreEventWebhooks(
          webhooks,
          order.storeId,
          'low_stock',
          `${alert.productName} fell to ${alert.currentStock} units (below POS threshold of ${alert.threshold}).`,
          {
            Product: alert.productName,
            Remaining: `${alert.currentStock} units`,
            Threshold: `${alert.threshold} units`,
          },
          sessionToken
        ).then(appendWebhookLogs);
      }

      if (
        newlyTriggered.length > 0 &&
        lowStockEmailConfig.autoSendEnabled &&
        currentAccount?.role === 'owner'
      ) {
        const nextStores = stores.map((s) => (s.id === order.storeId ? updatedStore : s));
        const allAlerts = evaluateFleetLowStockAlerts(nextStores);
        void dispatchLowStockDigest(allAlerts, 'auto_stock_drop').catch(() => {});
      }
    }
  };

  const handleArchiveCreated = (file: DriveArchiveFile) => {
    setArchiveFiles((prev) => [file, ...prev]);
  };

  const handleArchiveUpdated = (updated: DriveArchiveFile) => {
    setArchiveFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
  };

  const handleArchiveRemoved = (id: string) => {
    setArchiveFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleBackupArchivesCreated = useCallback(
    (archives: DriveArchiveFile[], run: DailyBackupRunRecord) => {
      if (archives.length > 0) {
        setArchiveFiles((prev) => {
          const existingNames = new Set(archives.map((a) => a.fileName));
          return [...archives, ...prev.filter((f) => !existingNames.has(f.fileName))];
        });
      }
      recordSystemActivity({
        category: 'daily_backup_completed',
        title:
          run.triggerSource === 'scheduled_daily'
            ? 'Automated Daily Backup Completed'
            : 'Manual Daily Backup Completed',
        detail: `${run.summaryNote} (${run.totalLogsArchived} logs, ${run.totalTransactionsArchived} transactions, ${run.totalUserRecordsArchived} user records archived).`,
      });
    },
    [recordSystemActivity]
  );

  const handleOpenTracking = (courier: string, awb: string) => {
    setTrackingSeed({ courier, awb });
    setActiveTab('tracking');
  };

  const handleOpenOrderTrackingFromStation = (order: OrderRecord) => {
    setActiveStoreId(order.storeId);
    setTrackingSeed({
      courier: order.courierCode || '',
      awb: order.waybillNumber || '',
    });
    setActiveTab('tracking');
  };

  // Brief check for bound-worker auto-login cookie on initial mount
  if (!currentAccount && isCheckingAutoLogin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-xs font-medium text-slate-600 shadow-sm">
          Checking authenticated workspace session...
        </div>
      </div>
    );
  }

  // Unauthenticated gate: show Login & Two-Role KYC Registration screen
  if (!currentAccount) {
    return (
      <AuthGateView
        isSigningInGoogle={isSigningIn}
        authError={authError}
        onGoogleSignIn={handleGoogleSignIn}
        onEmailPasswordLogin={handleEmailPasswordLogin}
        onRegisterPublicUser={handleRegisterPublicUser}
        onExploreDemo={handleExploreDemo}
      />
    );
  }

  const accountCategory = resolveAccountCategory(currentAccount);
  const isOwner = accountCategory === 'platform_owner';
  const isBusinessManager = accountCategory === 'platform_owner' || accountCategory === 'business_owner';
  const roleShortLabel =
    accountCategory === 'platform_owner'
      ? 'Platform Owner'
      : accountCategory === 'business_owner'
        ? 'Business Owner'
        : 'Bound Worker';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar Navigation (256px) */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" aria-hidden="true" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            TSNChatbot
          </span>
        </div>

        <nav aria-label="Primary workspace navigation" className="flex-1 px-3 py-4 space-y-1">
          {visibleNavItems.map(({ id, label, Icon }) => {
            const active = effectiveActiveTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleNavigate(id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Store Quick Switcher + Signed-in Account Footer */}
        <div className="p-4 border-t border-slate-200 space-y-3">
          {accessibleStores.length > 0 && activeStore && (
            <div className="space-y-1.5">
              <label
                htmlFor="sidebar-store-select"
                className="block text-xs font-medium text-slate-500"
              >
                Focused Store Bot
              </label>
              <select
                id="sidebar-store-select"
                value={activeStore.id}
                onChange={(e) => setActiveStoreId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {accessibleStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.storeName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="pt-2.5 border-t border-slate-200 space-y-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {isOwner ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
                ) : (
                  <Store className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                )}
                <span className="text-xs font-semibold text-slate-900 truncate">
                  {currentAccount.displayName}
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5" title={currentAccount.email}>
                {currentAccount.email}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {roleShortLabel} ({accessibleStores.length} {accessibleStores.length === 1 ? 'bot' : 'bots'})
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleNavigate('settings')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-lg transition-colors cursor-pointer ${
                  effectiveActiveTab === 'settings'
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'text-slate-700 bg-slate-50 hover:bg-slate-100 border-slate-200'
                }`}
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                Settings
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[82vw] bg-white h-full border-r border-slate-200 flex flex-col z-10">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="font-display text-lg font-bold text-slate-900">TSNChatbot</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="p-3 space-y-1 flex-1">
              {visibleNavItems.map(({ id, label, Icon }) => {
                const active = effectiveActiveTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNavigate(id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign Out ({currentAccount.email})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Breadcrumb Top Header */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-medium text-slate-500 hidden sm:inline whitespace-nowrap">
                TSNChatbot
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {BREADCRUMB_LABELS[effectiveActiveTab]}
              </span>
              {activeStore && (
                <>
                  <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-mono text-slate-500 hidden md:inline truncate">
                    {activeStore.id} ({activeStore.storeName})
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-medium text-slate-600">
              {roleShortLabel} ·{' '}
              <span className="font-mono text-slate-800">{currentAccount.email}</span>
            </span>
            {effectiveActiveTab !== 'simulator' && activeStore && (
              <button
                type="button"
                onClick={() => handleNavigate('simulator')}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Bot Simulator
              </button>
            )}
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-8 py-6 sm:py-8">
          {demoSandboxCredentials && currentAccount.isDemoAccount && (
            <DemoSandboxBanner
              demoCredentials={demoSandboxCredentials}
              activeCategory={accountCategory}
              onSwitchRole={handleSwitchDemoRole}
            />
          )}

          {effectiveActiveTab === 'station' && isBusinessManager && (
            <ControlStationView
              currentAccount={currentAccount}
              stores={accessibleStores}
              orders={accessibleOrders}
              archiveFiles={accessibleArchiveFiles}
              webhooks={accessibleWebhooks}
              webhookLogs={accessibleWebhookLogs}
              systemActivityLogs={accessibleSystemActivityLogs}
              storeRequests={storeRequests}
              securityTelemetry={securityTelemetry}
              lowStockEmailConfig={lowStockEmailConfig}
              digestProviderMode={digestProviderMode}
              digestProviderLabel={digestProviderLabel}
              digestLogs={digestLogs}
              isSendingDigest={isSendingDigest}
              sessionToken={sessionToken}
              driveAccessToken={driveAccessToken}
              userFolderIds={userFolderIds}
              onSelectStore={setActiveStoreId}
              onNavigate={handleNavigate}
              onOpenOrderTracking={handleOpenOrderTrackingFromStation}
              onStoreProvisioned={handleStoreProvisioned}
              onRefreshMultiTenantState={() => refreshMultiTenantState()}
              onUpdateStoreStatus={handleUpdateStoreStatus}
              onBulkUpdateStoreStatus={handleBulkUpdateStoreStatus}
              onAddWebhook={handleAddWebhook}
              onToggleWebhook={handleToggleWebhook}
              onDeleteWebhook={handleDeleteWebhook}
              onTestWebhook={handleTestWebhook}
              onRetriggerWebhookLog={handleRetriggerWebhookLog}
              onUpdateLowStockEmailConfig={setLowStockEmailConfig}
              onSendManualLowStockDigest={handleSendManualLowStockDigest}
              onBackupArchivesCreated={handleBackupArchivesCreated}
              onArchiveCreated={handleArchiveCreated}
            />
          )}

          {effectiveActiveTab === 'analytics' && isBusinessManager && (
            activeStore ? (
              <StoreAnalyticsView
                stores={accessibleStores}
                activeStoreId={activeStore.id}
                orders={accessibleOrders}
                archiveFiles={accessibleArchiveFiles}
                onSelectStore={setActiveStoreId}
                onOpenDriveLogs={() => handleNavigate('drive')}
              />
            ) : (
              <section
                data-testid="zero-stores-notice"
                className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2"
              >
                <h1 className="text-lg font-semibold text-slate-900">
                  No Isolated Store Bots Active Yet
                </h1>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Only approved Business Owner stores or Worker accounts bound with a Special Binding Code can access store bots. Request a Store Bot inside Main Station.
                </p>
              </section>
            )
          )}

          {effectiveActiveTab === 'pos' && (
            activeStore ? (
              <PosManagerView
                stores={accessibleStores}
                activeStore={activeStore}
                currentAccount={currentAccount}
                sessionToken={sessionToken}
                onSelectStore={setActiveStoreId}
                onUpdateStore={handleUpdateStore}
                onMerchantCertificationSaved={handleMerchantCertificationSaved}
              />
            ) : (
              <section
                data-testid="zero-stores-notice"
                className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2"
              >
                <h1 className="text-lg font-semibold text-slate-900">
                  No Store / Bot Bound to Your Account
                </h1>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  For strict tenant isolation, users without an approved store or bound worker code cannot view or access other stores. Contact your Business Owner for a binding code or request a new Store Bot.
                </p>
              </section>
            )
          )}

          {effectiveActiveTab === 'simulator' && (
            activeStore ? (
              <DiscordSimulatorView
                stores={accessibleStores}
                activeStore={activeStore}
                sessionToken={sessionToken}
                onSelectStore={setActiveStoreId}
                onOrderCreated={handleOrderCreated}
                onArchiveCreated={handleArchiveCreated}
                onOpenTracking={handleOpenTracking}
              />
            ) : (
              <section
                data-testid="zero-stores-notice"
                className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2"
              >
                <h1 className="text-lg font-semibold text-slate-900">
                  No Store Bot Available to Simulate
                </h1>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Bind your account to an active store first before launching the Discord Bot Simulator.
                </p>
              </section>
            )
          )}

          {effectiveActiveTab === 'tracking' && (
            <ExpeditionTrackerView
              orders={accessibleOrders}
              sessionToken={sessionToken}
              initialCourier={trackingSeed.courier}
              initialAwb={trackingSeed.awb}
            />
          )}

          {effectiveActiveTab === 'drive' && isOwner && (
            <DriveCloudView
              stores={stores}
              activeStore={activeStore ?? stores[0]}
              archiveFiles={archiveFiles}
              googleUser={googleUser}
              sessionToken={sessionToken}
              driveAccessToken={driveAccessToken}
              isSigningIn={isSigningIn}
              userFolderIds={userFolderIds}
              provisionedHierarchy={provisionedHierarchy}
              onUpdateUserFolderIds={setUserFolderIds}
              onHierarchyProvisioned={(next) =>
                setProvisionedHierarchy((prev) => {
                  if (!prev) return next;
                  const merged = new Map(
                    prev.subfolders.map((sf) => [`${sf.rootCategory}:${sf.folderName}`, sf])
                  );
                  for (const sf of next.subfolders) {
                    merged.set(`${sf.rootCategory}:${sf.folderName}`, sf);
                  }
                  return {
                    ...next,
                    containerFolderId: next.containerFolderId ?? prev.containerFolderId,
                    containerWebViewLink: next.containerWebViewLink ?? prev.containerWebViewLink,
                    subfolders: Array.from(merged.values()),
                  };
                })
              }
              onGoogleSignIn={() => void handleGoogleSignIn()}
              onGoogleSignOut={() => void handleSignOut()}
              onSelectStore={setActiveStoreId}
              onArchiveCreated={handleArchiveCreated}
              onArchiveUpdated={handleArchiveUpdated}
              onArchiveRemoved={handleArchiveRemoved}
            />
          )}

          {effectiveActiveTab === 'architecture' && isBusinessManager && (
            activeStore ? (
              <ArchitectureGuideView
                stores={accessibleStores}
                activeStore={activeStore}
                sessionToken={sessionToken}
                onSelectStore={setActiveStoreId}
                onUpdateStore={handleUpdateStore}
              />
            ) : (
              <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
                <h1 className="text-lg font-semibold text-slate-900">
                  No Owned Store Bots Configured Yet
                </h1>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Submit and receive Platform Owner approval for a Store Bot before configuring Discord bot tokens.
                </p>
              </section>
            )
          )}

          {effectiveActiveTab === 'accounts' && isBusinessManager && (
            <AccountManagementView
              currentAccount={currentAccount}
              sessionToken={sessionToken}
              accounts={managedAccounts}
              stores={accessibleStores}
              workerBindings={workerBindings}
              storeRequests={storeRequests}
              securityTelemetry={securityTelemetry}
              isLoading={isLoadingAccounts}
              driveConnected={Boolean(driveAccessToken)}
              onRefreshAccounts={() => refreshManagedAccounts()}
              onRefreshMultiTenantState={() => refreshMultiTenantState()}
              onStoreProvisioned={handleStoreProvisioned}
              onUpdateAccount={handleOwnerUpdateAccount}
              onSyncAccountToDrive={handleOwnerSyncAccountDrive}
              onDeleteAccount={handleOwnerDeleteAccount}
              onSetOwnerBackupPassword={handleSetOwnerBackupPassword}
              onOpenDriveAccounts={() => handleNavigate('drive')}
            />
          )}

          {effectiveActiveTab === 'settings' && (
            <AccountSettingsView
              currentAccount={currentAccount}
              stores={accessibleStores}
              driveConnected={Boolean(driveAccessToken)}
              onUpdateProfile={handleUpdateSelfProfile}
              onChangePassword={handleChangeSelfPassword}
              onOpenDriveAccounts={isOwner ? () => handleNavigate('drive') : undefined}
            />
          )}
        </main>
      </div>

      {/* Explicit Confirmation Modal for Auto-Creating Google Drive Subfolders */}
      {driveSubfolderPrompt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auto-drive-subfolders-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 shadow-lg space-y-4">
            <div className="space-y-1.5">
              <h2
                id="auto-drive-subfolders-title"
                className="text-base font-semibold text-slate-900"
              >
                {driveSubfolderPrompt.title}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {driveSubfolderPrompt.description}
              </p>
            </div>

            <div className="max-h-48 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-[11px] font-mono text-slate-700">
              {buildDriveSubfolderPlan(driveSubfolderPrompt.storeIds, {
                includeAccountsSubfolders: driveSubfolderPrompt.includeAccountsSubfolders,
              }).subfolders.map((item) => (
                <p key={item.displayPath}>
                  {DRIVE_CONTAINER_NAME}/{item.displayPath}
                </p>
              ))}
            </div>

            {drivePromptStatus && (
              <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {drivePromptStatus}
              </p>
            )}

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isProvisioningDrive}
                onClick={() => {
                  setDriveSubfolderPrompt(null);
                  setDrivePromptStatus('');
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Later
              </button>
              <button
                type="button"
                disabled={isProvisioningDrive}
                onClick={() => void handleConfirmAutoCreateDriveSubfolders()}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isProvisioningDrive ? 'Creating Subfolders...' : 'Create Subfolders in Drive'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating bottom-right Keyboard Shortcuts Info Guide */}
      <KeyboardShortcutsGuide
        isOpen={shortcutsGuideOpen}
        allowedTabs={visibleNavTabIds}
        onToggle={() => setShortcutsGuideOpen((prev) => !prev)}
        onClose={() => setShortcutsGuideOpen(false)}
        onTriggerShortcut={executeGlobalShortcutAction}
      />
    </div>
  );
}
