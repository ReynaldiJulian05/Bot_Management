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
import {
  INITIAL_DRIVE_ARCHIVE,
  INITIAL_ORDERS,
  INITIAL_STORES,
  INITIAL_SYSTEM_ACTIVITY_LOGS,
  INITIAL_WEBHOOKS,
  INITIAL_WEBHOOK_LOGS,
} from './data/seedStores';
import type {
  AccountStatus,
  BotHealthStatus,
  DailyBackupRunRecord,
  DiscordWebhookEndpoint,
  DriveArchiveFile,
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockDigestItemSummary,
  LowStockDigestTriggerSource,
  LowStockEmailDigestConfig,
  OrderRecord,
  StoreBot,
  SystemActivityCategory,
  SystemActivityLogEntry,
  UserAccountProfile,
  WebhookEventLogEntry,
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
  loginWithEmailPassword,
  registerPublicAccount,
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
import { AuthGateView } from './components/AuthGateView';
import { AccountManagementView } from './components/AccountManagementView';
import { AccountSettingsView } from './components/AccountSettingsView';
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
  buildDriveSubfolderPlan,
  type ProvisionedDriveHierarchy,
} from './utils/driveFolderPlan';
import {
  buildAccountDriveArchiveRecord,
  canAccessTab,
  getAccessibleStoreIds,
  getDefaultTabForRole,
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
  const [stores, setStores] = useState<StoreBot[]>(INITIAL_STORES);
  const [activeStoreId, setActiveStoreId] = useState<string>(INITIAL_STORES[0].id);
  const [orders, setOrders] = useState<OrderRecord[]>(INITIAL_ORDERS);
  const [archiveFiles, setArchiveFiles] = useState<DriveArchiveFile[]>(INITIAL_DRIVE_ARCHIVE);
  const [webhooks, setWebhooks] = useState<DiscordWebhookEndpoint[]>(INITIAL_WEBHOOKS);
  const [webhookLogs, setWebhookLogs] = useState<WebhookEventLogEntry[]>(INITIAL_WEBHOOK_LOGS);
  const [systemActivityLogs, setSystemActivityLogs] = useState<SystemActivityLogEntry[]>(
    INITIAL_SYSTEM_ACTIVITY_LOGS
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [trackingSeed, setTrackingSeed] = useState<{ courier?: string; awb?: string }>({});

  // Authenticated Account + RBAC + Firebase / Drive State (tokens kept strictly in JS memory)
  const [currentAccount, setCurrentAccount] = useState<UserAccountProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [managedAccounts, setManagedAccounts] = useState<UserAccountProfile[]>([]);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(false);
  const [authError, setAuthError] = useState('');

  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [userFolderIds, setUserFolderIds] = useState<UserDriveFolderIds>({
    AppStorage: '',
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

  // Startup Firestore connectivity probe
  useEffect(() => {
    void testFirestoreConnection();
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
      // Non-owner or expired session
    } finally {
      setIsLoadingAccounts(false);
    }
  }, [sessionToken]);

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

  // Sync owner recipient email, low-stock email digest logs, and Owner master Drive App Storage ID on Owner login
  useEffect(() => {
    if (!currentAccount || currentAccount.role !== 'owner' || !sessionToken) return;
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
      .catch(() => {
        // Keep current defaults if status endpoint is unreachable
      });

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
  }, [currentAccount, sessionToken]);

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
              canAccessTab(session.account.role, prev)
                ? prev
                : getDefaultTabForRole(session.account.role)
            );
            if (session.driveArchive) {
              setArchiveFiles((prev) => [
                session.driveArchive!,
                ...prev.filter((f) => f.fileName !== session.driveArchive!.fileName),
              ]);
            }
            void syncFirebaseUserToFirestore(session.account).catch(() => {});
            if (session.account.role === 'owner') {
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
      setActiveTab(getDefaultTabForRole(session.account.role));

      if (session.driveArchive) {
        setArchiveFiles((prev) => [
          session.driveArchive!,
          ...prev.filter((f) => f.fileName !== session.driveArchive!.fileName),
        ]);
      }

      // Sync verified profile into Firestore /users/{uid}
      void syncFirebaseUserToFirestore(session.account).catch(() => {});

      if (session.account.role === 'owner') {
        void refreshManagedAccounts(session.token);
        if (accessToken && !provisionedHierarchy) {
          const allStoreIds = stores.map((s) => s.id);
          const plan = buildDriveSubfolderPlan(allStoreIds, {
            includeAccountsSubfolders: true,
          });
          setDriveSubfolderPrompt({
            title: 'Auto-Create TSNChatbot Folders & Subfolders in Your Google Drive?',
            description: `Create TSNChatbot_Cloud with all 5 root folders (App Storage, Logs, UserData, Backups, Accounts) and ${plan.subfolders.length} subfolders for your store bots and accounts inside ${user.email ?? 'your Google Drive'}.`,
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
    setActiveTab(getDefaultTabForRole(session.account.role));
    if (session.account.role === 'owner') {
      void refreshManagedAccounts(session.token);
    }
  };

  const handleRegisterPublicUser = async (input: {
    displayName: string;
    email: string;
    password: string;
    whatsapp?: string;
    businessNote?: string;
  }) => {
    setAuthError('');
    const session = await registerPublicAccount(input);
    setCurrentAccount(session.account);
    setSessionToken(session.token);
    setActiveTab(getDefaultTabForRole(session.account.role));
    if (session.driveArchive) {
      setArchiveFiles((prev) => [session.driveArchive!, ...prev]);
    }
    recordSystemActivity({
      category: 'account_registered',
      title: 'Public Store User Registered',
      detail: `${session.account.displayName} (${session.account.email}) registered as Store User and archived profile to Accounts/users/.`,
      actorOverride: session.account.email,
    });
  };

  const handleSignOut = async () => {
    try {
      await googleSignOut();
    } catch {
      // Ignore if signed in via password only
    }
    setCurrentAccount(null);
    setSessionToken(null);
    setManagedAccounts([]);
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

  // RBAC-filtered navigation & store access
  const visibleNavItems = useMemo(() => {
    if (!currentAccount) return [];
    return NAV_ITEMS.filter((item) => canAccessTab(currentAccount.role, item.id));
  }, [currentAccount]);

  const accessibleStores = useMemo(() => {
    if (!currentAccount) return stores;
    const allowedIds = getAccessibleStoreIds(
      currentAccount,
      stores.map((s) => s.id)
    );
    return stores.filter((s) => allowedIds.includes(s.id));
  }, [currentAccount, stores]);

  const effectiveActiveTab: WorkspaceNavTab = currentAccount
    ? canAccessTab(currentAccount.role, activeTab)
      ? activeTab
      : getDefaultTabForRole(currentAccount.role)
    : 'station';

  const activeStore =
    accessibleStores.find((s) => s.id === activeStoreId) ??
    accessibleStores[0] ??
    stores[0];

  const handleNavigate = (tab: WorkspaceNavTab, storeId?: string) => {
    if (currentAccount && !canAccessTab(currentAccount.role, tab)) {
      return;
    }
    if (storeId) setActiveStoreId(storeId);
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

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

  const handleAddStore = (newStore: StoreBot) => {
    if (currentAccount?.role !== 'owner') return;
    setStores((prev) => [...prev, newStore]);
    setActiveStoreId(newStore.id);
    recordSystemActivity({
      category: 'store_created',
      title: 'Store Bot Created',
      detail: `Registered ${newStore.storeName} (${newStore.id}) for owner ${newStore.ownerName} (${newStore.requiresShipping ? 'Physical shipping' : 'Digital fulfillment'}).`,
      storeId: newStore.id,
      storeName: newStore.storeName,
    });
    if (driveAccessToken) {
      setDriveSubfolderPrompt({
        title: `Auto-Create Google Drive Subfolders for ${newStore.id}?`,
        description: `Create dedicated subfolders for ${newStore.storeName} (${newStore.id}) inside App Storage, Logs, UserData, and Backups in your connected Google Drive.`,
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
    if (currentAccount?.role !== 'owner') return;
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
    if (currentAccount?.role !== 'owner') return;
    const target = webhooks.find((hook) => hook.id === webhookId);
    setWebhooks((prev) =>
      prev.map((hook) =>
        hook.id === webhookId ? { ...hook, enabled: !hook.enabled } : hook
      )
    );
    if (target) {
      const nextEnabled = !target.enabled;
      recordSystemActivity({
        category: 'webhook_toggled',
        title: nextEnabled ? 'Webhook Enabled' : 'Webhook Paused',
        detail: `${nextEnabled ? 'Re-enabled' : 'Paused'} Discord webhook ${target.label} for ${target.storeName}.`,
        storeId: target.storeId,
        storeName: target.storeName,
      });
    }
  };

  const handleDeleteWebhook = (webhookId: string) => {
    if (currentAccount?.role !== 'owner') return;
    const target = webhooks.find((hook) => hook.id === webhookId);
    setWebhooks((prev) => prev.filter((hook) => hook.id !== webhookId));
    if (target) {
      recordSystemActivity({
        category: 'webhook_deleted',
        title: 'Webhook Removed',
        detail: `Removed Discord webhook ${target.label} from ${target.storeName}.`,
        storeId: target.storeId,
        storeName: target.storeName,
      });
    }
  };

  const handleTestWebhook = async (webhook: DiscordWebhookEndpoint) => {
    if (currentAccount?.role !== 'owner') return;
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
    if (currentAccount?.role !== 'owner') return;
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
    if (currentAccount?.role !== 'owner') return;
    const { updatedStores, changedStores } = applyBulkStoreStatusUpdate(stores, storeIds, status);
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

  // Unauthenticated gate: show Login & Public Store User Registration screen
  if (!currentAccount) {
    return (
      <AuthGateView
        isSigningInGoogle={isSigningIn}
        authError={authError}
        onGoogleSignIn={handleGoogleSignIn}
        onEmailPasswordLogin={handleEmailPasswordLogin}
        onRegisterPublicUser={handleRegisterPublicUser}
      />
    );
  }

  const isOwner = currentAccount.role === 'owner';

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
          {accessibleStores.length > 0 && (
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
                {isOwner ? 'Owner / Admin (Full Access)' : 'Store User (Stock & Social)'}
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
              {isOwner ? 'Owner / Admin' : 'Store User'} ·{' '}
              <span className="font-mono text-slate-800">{currentAccount.email}</span>
            </span>
            {effectiveActiveTab !== 'simulator' && (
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
          {effectiveActiveTab === 'station' && isOwner && (
            <ControlStationView
              stores={stores}
              orders={orders}
              archiveFiles={archiveFiles}
              webhooks={webhooks}
              webhookLogs={webhookLogs}
              systemActivityLogs={systemActivityLogs}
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
              onAddStore={handleAddStore}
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
            />
          )}

          {effectiveActiveTab === 'analytics' && isOwner && (
            <StoreAnalyticsView
              stores={stores}
              activeStoreId={activeStore.id}
              orders={orders}
              archiveFiles={archiveFiles}
              onSelectStore={setActiveStoreId}
              onOpenDriveLogs={() => handleNavigate('drive')}
            />
          )}

          {effectiveActiveTab === 'pos' && (
            accessibleStores.length > 0 ? (
              <PosManagerView
                stores={accessibleStores}
                activeStore={activeStore}
                sessionToken={sessionToken}
                onSelectStore={setActiveStoreId}
                onUpdateStore={handleUpdateStore}
              />
            ) : (
              <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
                <h1 className="text-lg font-semibold text-slate-900">
                  No Stores Assigned Yet
                </h1>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  The Owner/Admin has not assigned any stores to your account yet. Ask the owner to assign one or more stores in Account Management.
                </p>
              </section>
            )
          )}

          {effectiveActiveTab === 'simulator' && accessibleStores.length > 0 && (
            <DiscordSimulatorView
              stores={accessibleStores}
              activeStore={activeStore}
              sessionToken={sessionToken}
              onSelectStore={setActiveStoreId}
              onOrderCreated={handleOrderCreated}
              onArchiveCreated={handleArchiveCreated}
              onOpenTracking={handleOpenTracking}
            />
          )}

          {effectiveActiveTab === 'tracking' && (
            <ExpeditionTrackerView
              orders={orders}
              sessionToken={sessionToken}
              initialCourier={trackingSeed.courier}
              initialAwb={trackingSeed.awb}
            />
          )}

          {effectiveActiveTab === 'drive' && isOwner && (
            <DriveCloudView
              stores={stores}
              activeStore={activeStore}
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

          {effectiveActiveTab === 'architecture' && isOwner && (
            <ArchitectureGuideView
              stores={stores}
              activeStore={activeStore}
              sessionToken={sessionToken}
              onSelectStore={setActiveStoreId}
              onUpdateStore={handleUpdateStore}
            />
          )}

          {effectiveActiveTab === 'accounts' && isOwner && (
            <AccountManagementView
              currentAccount={currentAccount}
              accounts={managedAccounts}
              stores={stores}
              isLoading={isLoadingAccounts}
              driveConnected={Boolean(driveAccessToken)}
              onRefreshAccounts={() => refreshManagedAccounts()}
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
                <p key={item.displayPath}>TSNChatbot_Cloud/{item.displayPath}</p>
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
    </div>
  );
}
