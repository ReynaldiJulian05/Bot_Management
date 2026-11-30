import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CloudUpload,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileJson,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Lock,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { DriveArchiveFile, RecordSuffixType, StoreBot } from '../types';
import {
  buildBotFolderPaths,
  buildDriveFileName,
  formatDateStamp,
} from '../utils/driveNaming';
import {
  buildDriveSubfolderPlan,
  type ProvisionedDriveHierarchy,
} from '../utils/driveFolderPlan';
import {
  APP_PROGRAM_PARENT_FOLDER_ID,
  DEFAULT_APP_PROGRAM_FOLDER_ID,
  DRIVE_CONTAINER_NAME,
  extractGoogleDriveFolderId,
  validateDriveFolderMoveInput,
} from '../utils/driveFolderId';
import { GoogleSignInButton } from './GoogleSignInButton';

export interface UserDriveFolderIds {
  AppStorage: string;
  Logs: string;
  UserData: string;
  Backups: string;
  Accounts: string;
}

interface DriveCloudViewProps {
  stores: StoreBot[];
  activeStore?: StoreBot;
  archiveFiles: DriveArchiveFile[];
  googleUser: User | null;
  sessionToken: string | null;
  driveAccessToken: string | null;
  isSigningIn: boolean;
  userFolderIds: UserDriveFolderIds;
  provisionedHierarchy: ProvisionedDriveHierarchy | null;
  onUpdateUserFolderIds: (next: UserDriveFolderIds) => void;
  onHierarchyProvisioned: (hierarchy: ProvisionedDriveHierarchy) => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onSelectStore: (storeId: string) => void;
  onArchiveCreated: (file: DriveArchiveFile) => void;
  onArchiveUpdated: (file: DriveArchiveFile) => void;
  onArchiveRemoved: (id: string) => void;
}

interface DriveStatusResponse {
  serviceAccountConnected: boolean;
  allRootsConfigured: boolean;
  configuredRoots: {
    AppStorage: boolean;
    Logs: boolean;
    UserData: boolean;
    Backups: boolean;
    Accounts: boolean;
  };
  mode: 'google_drive_live' | 'local_mirror_ready';
  message: string;
}

interface PendingConfirmAction {
  title: string;
  description: string;
  itemsList?: string[];
  confirmLabel: string;
  destructive?: boolean;
  run: () => Promise<void>;
}

const NODE_SERVICE_SNIPPET = `import { google } from 'googleapis';

/**
 * TSNChatbot Google Drive Service Account Layer (Node.js)
 * - Centered on AppProgram library folder ID: GOOGLE_DRIVE_APP_STORAGE_ID
 * - Automatically creates & arranges AppStorage/, Logs/, UserData/, Backups/, Accounts/, Notifications/
 *   and per-bot subfolders (<storeId>/) inside that AppProgram library folder.
 */
const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!),
  scopes: ['https://www.googleapis.com/auth/drive'],
});

const drive = google.drive({ version: 'v3', auth });
const MASTER_APP_STORAGE_ID = process.env.GOOGLE_DRIVE_APP_STORAGE_ID!;
const folderCache = new Map<string, string>();

async function ensureChildFolder(parentId: string, name: string): Promise<string> {
  const cacheKey = \`\${parentId}:\${name}\`;
  if (folderCache.has(cacheKey)) return folderCache.get(cacheKey)!;

  const existing = await drive.files.list({
    q: \`'\${parentId}' in parents and name = '\${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false\`,
    fields: 'files(id, name)',
    pageSize: 1,
  });

  if (existing.data.files?.[0]?.id) {
    folderCache.set(cacheKey, existing.data.files[0].id);
    return existing.data.files[0].id;
  }

  const created = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id',
  });

  const id = created.data.id!;
  folderCache.set(cacheKey, id);
  return id;
}

export async function ensureBotFolder(
  category: 'AppStorage' | 'Logs' | 'UserData' | 'Backups' | 'Accounts',
  storeId: string
): Promise<string> {
  const categoryRoot =
    category === 'AppStorage'
      ? MASTER_APP_STORAGE_ID
      : await ensureChildFolder(MASTER_APP_STORAGE_ID, category);
  return ensureChildFolder(categoryRoot, storeId);
}`;

export function DriveCloudView({
  stores,
  activeStore,
  archiveFiles,
  googleUser,
  sessionToken,
  driveAccessToken,
  isSigningIn,
  userFolderIds,
  provisionedHierarchy,
  onUpdateUserFolderIds,
  onHierarchyProvisioned,
  onGoogleSignIn,
  onGoogleSignOut,
  onSelectStore,
  onArchiveCreated,
  onArchiveUpdated,
  onArchiveRemoved,
}: DriveCloudViewProps) {
  const [driveStatus, setDriveStatus] = useState<DriveStatusResponse | null>(null);
  const [botFilter, setBotFilter] = useState<string>('all');
  const [suffixFilter, setSuffixFilter] = useState<'all' | RecordSuffixType>('all');
  const [selectedFile, setSelectedFile] = useState<DriveArchiveFile | null>(
    archiveFiles[0] ?? null
  );
  const [busyAction, setBusyAction] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedEnvSnippet, setCopiedEnvSnippet] = useState(false);
  const [arrangedEnvSnippet, setArrangedEnvSnippet] = useState('');
  const [verifiedRootName, setVerifiedRootName] = useState('');
  const [moveSourceFolderId, setMoveSourceFolderId] = useState('');
  const [moveDestinationFolderId, setMoveDestinationFolderId] = useState(
    APP_PROGRAM_PARENT_FOLDER_ID
  );
  const [moveRenameInput, setMoveRenameInput] = useState('');
  const [lastMovedResult, setLastMovedResult] = useState<{
    movedName: string;
    movedId: string;
    movedLink: string;
    destinationName: string;
    destinationId: string;
    destinationLink: string;
    alreadyInDestination: boolean;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  const buildDriveAuthHeaders = (includeJson = true): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    }
    if (driveAccessToken) {
      headers['x-drive-access-token'] = driveAccessToken;
    }
    return headers;
  };

  useEffect(() => {
    if (!sessionToken) return;
    fetch('/api/drive/status', {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setDriveStatus(data as DriveStatusResponse);
      })
      .catch(() => {});
  }, [sessionToken]);

  const filteredFiles = archiveFiles.filter((file) => {
    const matchesBot =
      botFilter === 'all'
        ? true
        : botFilter === '__accounts__'
          ? file.rootCategory === 'Accounts'
          : file.storeId === botFilter;
    const matchesSuffix = suffixFilter === 'all' || file.recordType === suffixFilter;
    return matchesBot && matchesSuffix;
  });

  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);
    setBusyAction(true);
    setActionError('');
    setActionNotice('');
    try {
      await action.run();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Google Drive action failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const canProvisionDrive = Boolean(driveAccessToken || driveStatus?.serviceAccountConnected);

  const requestProvisionSubfolders = (
    targetStoreIds: string[],
    includeAccountsSubfolders: boolean,
    label: string
  ) => {
    if (!canProvisionDrive) {
      setActionError(
        'Sign in with Google first to automatically create folders and subfolders in your Google Drive.'
      );
      return;
    }

    const plan = buildDriveSubfolderPlan(targetStoreIds, { includeAccountsSubfolders });
    const previewPaths = plan.subfolders.map((s) => `${plan.containerName}/${s.displayPath}`);

    setPendingConfirm({
      title: `Auto-Create ${label} in Google Drive (${DRIVE_CONTAINER_NAME})?`,
      description: `This will verify your 5 root folders (AppStorage, Logs, UserData, Backups, Accounts) and automatically create ${plan.subfolders.length} subfolders inside ${
        googleUser?.email ?? 'your connected Google Drive'
      }. Existing folders are reused without overwriting any files.`,
      itemsList: previewPaths,
      confirmLabel: `Create ${plan.subfolders.length} Subfolders in Drive`,
      run: async () => {
        const res = await fetch('/api/drive/provision-subfolders', {
          method: 'POST',
          headers: buildDriveAuthHeaders(true),
          body: JSON.stringify({
            storeIds: targetStoreIds,
            userRootFolderIds: userFolderIds,
            includeAccountsSubfolders,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Drive subfolder provisioning failed.');
        if (data.folders) {
          onUpdateUserFolderIds(data.folders as UserDriveFolderIds);
        }
        if (data.hierarchy) {
          const hierarchy = data.hierarchy as ProvisionedDriveHierarchy;
          onHierarchyProvisioned(hierarchy);
          setActionNotice(
            `Google Drive hierarchy ready: ${hierarchy.summary.createdCount} newly created, ${hierarchy.summary.existingCount} already existed (${hierarchy.summary.totalEnsured} total folders verified).`
          );
        } else {
          setActionNotice('TSNChatbot folders and subfolders initialized in your Google Drive.');
        }
      },
    });
  };

  const requestVerifyAndArrangeAppStorage = () => {
    const cleanId =
      extractGoogleDriveFolderId(userFolderIds.AppStorage) || DEFAULT_APP_PROGRAM_FOLDER_ID;
    if (!canProvisionDrive) {
      setActionError(
        `Sign in with Google first to verify your ${DRIVE_CONTAINER_NAME} Folder ID and auto-arrange folders inside it.`
      );
      return;
    }

    const storeIds = stores.map((s) => s.id);

    setPendingConfirm({
      title: `Verify ${DRIVE_CONTAINER_NAME} Folder ID & Auto-Arrange All Subfolders?`,
      description: `This will verify ${DRIVE_CONTAINER_NAME} folder ID "${cleanId}" directly on Google Drive and automatically create/arrange AppStorage, Logs, UserData, Backups, Accounts (owner & users), Notifications (digests), EnvTemplates (secret-free folder ID map), and all ${storeIds.length} store subfolders directly inside ${DRIVE_CONTAINER_NAME}.`,
      itemsList: [
        'AppStorage/ (+ per-store folders)',
        'Logs/ (+ per-store folders)',
        'UserData/ (+ per-store folders)',
        'Backups/ (+ per-store folders)',
        'Accounts/owner/ & Accounts/users/',
        'Notifications/digests/',
        'EnvTemplates/folder-map-manifest.json (non-secret folder ID map)',
      ],
      confirmLabel: 'Verify ID & Auto-Arrange Now',
      run: async () => {
        const res = await fetch('/api/drive/verify-and-arrange', {
          method: 'POST',
          headers: buildDriveAuthHeaders(true),
          body: JSON.stringify({
            appStorageFolderId: cleanId,
            storeIds,
            includeAccountsSubfolders: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to verify and arrange App Storage folder.');
        }

        if (data.folders) {
          onUpdateUserFolderIds(data.folders as UserDriveFolderIds);
        }
        if (data.hierarchy) {
          onHierarchyProvisioned(data.hierarchy as ProvisionedDriveHierarchy);
        }
        if (typeof data.envSnippet === 'string') {
          setArrangedEnvSnippet(data.envSnippet);
        }
        if (data.verifiedRoot?.name) {
          setVerifiedRootName(String(data.verifiedRoot.name));
        }

        const createdCount = data.hierarchy?.summary?.createdCount ?? 0;
        const existingCount = data.hierarchy?.summary?.existingCount ?? 0;
        setActionNotice(
          `Verified "${data.verifiedRoot?.name ?? cleanId}" (${cleanId}) and arranged all subfolders inside it (${createdCount} created, ${existingCount} already existed).`
        );
      },
    });
  };

  const requestMoveExistingFolder = () => {
    setActionError('');
    setActionNotice('');

    if (!canProvisionDrive) {
      setActionError(
        'Sign in with Google first to move a folder inside your Google Drive.'
      );
      return;
    }

    const validated = validateDriveFolderMoveInput({
      sourceFolderId: moveSourceFolderId,
      destinationParentId: moveDestinationFolderId,
      newFolderName: moveRenameInput,
    });

    if (!validated.valid) {
      setActionError(validated.error || 'Enter valid source and destination Google Drive folder IDs.');
      return;
    }

    if (validated.destinationParentId !== moveDestinationFolderId) {
      setMoveDestinationFolderId(validated.destinationParentId);
    }
    if (validated.sourceFolderId !== moveSourceFolderId) {
      setMoveSourceFolderId(validated.sourceFolderId);
    }

    const itemsList = [
      `Source Folder ID: ${validated.sourceFolderId}`,
      `New Parent Folder (${DRIVE_CONTAINER_NAME}): ${validated.destinationParentId}`,
      validated.newFolderName
        ? `Rename folder to: ${validated.newFolderName}`
        : 'Keep existing folder name unchanged',
    ];

    setPendingConfirm({
      title: `Move Google Drive Folder Into ${DRIVE_CONTAINER_NAME}?`,
      description: `This will relocate folder "${validated.sourceFolderId}" so it lives directly inside parent folder "${validated.destinationParentId}" (${DRIVE_CONTAINER_NAME}). All nested files and subfolders remain intact.`,
      itemsList,
      confirmLabel: 'Confirm Move in Google Drive',
      run: async () => {
        const res = await fetch('/api/drive/move-folder', {
          method: 'POST',
          headers: buildDriveAuthHeaders(true),
          body: JSON.stringify({
            sourceFolderId: validated.sourceFolderId,
            destinationParentId: validated.destinationParentId,
            newFolderName: validated.newFolderName,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to move Google Drive folder.');
        }

        const moved = data.movedFolder as {
          id: string;
          name: string;
          webViewLink: string;
        };
        const dest = data.destinationFolder as {
          id: string;
          name: string;
          webViewLink: string;
        };
        const alreadyInDestination = Boolean(data.alreadyInDestination);

        setLastMovedResult({
          movedName: moved.name,
          movedId: moved.id,
          movedLink: moved.webViewLink,
          destinationName: dest.name,
          destinationId: dest.id,
          destinationLink: dest.webViewLink,
          alreadyInDestination,
        });

        setActionNotice(
          alreadyInDestination
            ? `Folder "${moved.name}" (${moved.id}) is already inside "${dest.name}" (${dest.id}).`
            : `Moved folder "${moved.name}" (${moved.id}) directly inside "${dest.name}" (${dest.id}).`
        );
      },
    });
  };

  const requestBootstrapFolders = () => {
    requestProvisionSubfolders(
      stores.map((s) => s.id),
      true,
      'All Root Folders & Subfolders'
    );
  };

  const requestStoreBackup = () => {
    if (!activeStore) return;
    const dateStamp = formatDateStamp(new Date());
    const { fileName, recordId } = buildDriveFileName({
      storeName: activeStore.storeName,
      dateStamp,
      customerId: 'ADMIN',
      customerName: activeStore.ownerName,
      specificIntent: 'order-detail',
      recordType: 'log',
    });
    const backupName = fileName.replace('.json', '_backup.json');
    const folderPath = buildBotFolderPaths(activeStore.id).Backups;

    const executeBackup = async () => {
      const backupRecord: DriveArchiveFile = {
        id: `bak-${Date.now()}`,
        fileName: backupName,
        rootCategory: 'Backups',
        folderPath,
        storeId: activeStore.id,
        storeName: activeStore.storeName,
        customerId: 'ADMIN',
        customerName: activeStore.ownerName,
        intentTag: 'order-detail',
        recordType: 'log',
        recordId,
        createdAt: new Date().toISOString(),
        syncStatus: 'saved_local_mirror',
        payload: {
          backupType: 'FULL_STORE_SNAPSHOT',
          storeId: activeStore.id,
          storeName: activeStore.storeName,
          categoriesCount: activeStore.categories.length,
          paymentMethodsCount: activeStore.paymentMethods.filter((p) => p.enabled).length,
          channelsCount: activeStore.channels.length,
          snapshot: activeStore,
        },
      };

      const res = await fetch('/api/drive/sync', {
        method: 'POST',
        headers: buildDriveAuthHeaders(true),
        body: JSON.stringify({
          record: backupRecord,
          userRootFolderIds: userFolderIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup sync failed.');

      backupRecord.syncStatus = data.syncStatus ?? 'saved_local_mirror';
      backupRecord.driveFileId = data.driveFileId;
      backupRecord.driveWebViewLink = data.driveWebViewLink;

      onArchiveCreated(backupRecord);
      setSelectedFile(backupRecord);
      setActionNotice(
        backupRecord.syncStatus === 'synced_drive'
          ? `Uploaded "${backupName}" directly to Google Drive (${folderPath}).`
          : `Saved "${backupName}" to local server mirror (${folderPath}).`
      );
    };

    if (driveAccessToken) {
      setPendingConfirm({
        title: `Upload Store Backup to Google Drive?`,
        description: `Upload "${backupName}" into folder "${folderPath}" inside your connected Google Drive account (${googleUser?.email ?? 'signed-in user'}).`,
        confirmLabel: 'Upload Backup to Drive',
        run: executeBackup,
      });
    } else {
      void (async () => {
        setBusyAction(true);
        setActionError('');
        try {
          await executeBackup();
        } catch (err) {
          setActionError(err instanceof Error ? err.message : 'Backup failed.');
        } finally {
          setBusyAction(false);
        }
      })();
    }
  };

  const requestSyncSingleFile = (file: DriveArchiveFile) => {
    if (!driveAccessToken) {
      setActionError('Sign in with Google first to upload this file to Google Drive.');
      return;
    }
    setPendingConfirm({
      title: 'Upload Archive File to Google Drive?',
      description: `Save "${file.fileName}" into "${file.folderPath}" in your connected Google Drive (${googleUser?.email ?? 'your account'}).`,
      confirmLabel: 'Upload to Google Drive',
      run: async () => {
        const res = await fetch('/api/drive/sync', {
          method: 'POST',
          headers: buildDriveAuthHeaders(true),
          body: JSON.stringify({
            record: file,
            userRootFolderIds: userFolderIds,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Drive upload failed.');

        const updated: DriveArchiveFile = {
          ...file,
          syncStatus: data.syncStatus ?? 'synced_drive',
          driveFileId: data.driveFileId,
          driveWebViewLink: data.driveWebViewLink,
        };
        onArchiveUpdated(updated);
        setSelectedFile(updated);
        setActionNotice(`Synced "${file.fileName}" to Google Drive (${file.folderPath}).`);
      },
    });
  };

  const requestDeleteDriveFile = (file: DriveArchiveFile) => {
    if (!driveAccessToken || !file.driveFileId) return;
    setPendingConfirm({
      title: 'Delete File from Google Drive?',
      description: `Permanently delete "${file.fileName}" from your Google Drive (${file.folderPath})? This action cannot be undone.`,
      confirmLabel: 'Delete from Drive',
      destructive: true,
      run: async () => {
        const res = await fetch(`/api/drive/files/${encodeURIComponent(file.driveFileId!)}`, {
          method: 'DELETE',
          headers: buildDriveAuthHeaders(false),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to delete Drive file.');
        onArchiveRemoved(file.id);
        setSelectedFile(null);
        setActionNotice(`Deleted "${file.fileName}" from Google Drive.`);
      },
    });
  };

  const handleDownloadJson = (file: DriveArchiveFile) => {
    const blob = new Blob([JSON.stringify(file, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Google Drive Cloud Storage &amp; Service Layer
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            Every Discord chat (<span className="font-mono">...103</span>), system log (<span className="font-mono">...102</span>), checkout order (<span className="font-mono">...101</span>), and registered account profile (<span className="font-mono">...104</span>) is archived into isolated Drive folders (<span className="font-mono">UserData/</span>, <span className="font-mono">Logs/</span>, <span className="font-mono">Backups/</span>, <span className="font-mono">Accounts/</span>).
          </p>
        </div>

        {activeStore && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Choose store to back up"
              value={activeStore.id}
              onChange={(e) => onSelectStore(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — {s.storeName}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busyAction}
              onClick={requestStoreBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} aria-hidden="true" />
              Backup {activeStore.id} Snapshot
            </button>
          </div>
        )}
      </div>

      {/* Live Google Drive Account Connection & Private Folder Mapping */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-indigo-600 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {driveAccessToken
                  ? `Connected to Google Drive as ${googleUser?.email ?? 'Signed-in User'}`
                  : driveStatus?.mode === 'google_drive_live'
                    ? 'Google Drive Service Account Active (Server-Side)'
                    : 'Connect Google Drive (Private Per-User Folder Isolation)'}
              </h2>
              <p className="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">
                Sign in with Google to create per-bot subfolders and save chat logs, orders, and backups directly into your own Drive. Folder IDs are never hardcoded or shared with other users.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canProvisionDrive ? (
              <>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={requestBootstrapFolders}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction ? 'Creating Subfolders...' : 'Auto-Create All Folders & Subfolders'}
                </button>
                {driveAccessToken && (
                  <button
                    type="button"
                    onClick={onGoogleSignOut}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                )}
              </>
            ) : (
              <GoogleSignInButton
                onClick={onGoogleSignIn}
                disabled={isSigningIn}
                label={isSigningIn ? 'Connecting Google Drive...' : 'Sign in with Google'}
              />
            )}
          </div>
        </div>

        {/* Master AppProgram Folder ID + Auto-Arranged Child Folder Map */}
        <div className="pt-4 border-t border-slate-200 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end gap-3">
            <div className="flex-1 min-w-0">
              <label
                htmlFor="drive-folder-AppStorage"
                className="block text-xs font-semibold text-slate-800 mb-1"
              >
                Master {DRIVE_CONTAINER_NAME} Folder ID (<span className="font-mono text-indigo-700">GOOGLE_DRIVE_APP_STORAGE_ID</span>)
              </label>
              <input
                id="drive-folder-AppStorage"
                data-testid="drive-master-app-storage-input"
                type="text"
                value={userFolderIds.AppStorage}
                onChange={(e) => {
                  const val = e.target.value;
                  const extracted = extractGoogleDriveFolderId(val);
                  onUpdateUserFolderIds({
                    ...userFolderIds,
                    AppStorage: extracted || val,
                  });
                }}
                placeholder={DEFAULT_APP_PROGRAM_FOLDER_ID}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Active app folder <span className="font-mono text-slate-700">{DEFAULT_APP_PROGRAM_FOLDER_ID}</span> inside <span className="font-mono text-slate-700">{DRIVE_CONTAINER_NAME}</span> (<span className="font-mono text-slate-700">{APP_PROGRAM_PARENT_FOLDER_ID}</span>). Click verify to arrange <span className="font-mono">AppStorage</span>, <span className="font-mono">Logs</span>, <span className="font-mono">UserData</span>, <span className="font-mono">Backups</span>, <span className="font-mono">Accounts</span>, and <span className="font-mono">Notifications</span> inside it.
                {verifiedRootName && (
                  <span className="ml-1.5 font-medium text-emerald-700">
                    Verified folder: {verifiedRootName}
                  </span>
                )}
              </p>
            </div>

            <button
              type="button"
              disabled={busyAction}
              onClick={requestVerifyAndArrangeAppStorage}
              data-testid="drive-verify-arrange-btn"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Verify ID &amp; Auto-Arrange Inside {DRIVE_CONTAINER_NAME}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(
              [
                { key: 'Logs', label: 'Logs (Auto-derived / Optional Override)' },
                { key: 'UserData', label: 'UserData (Auto-derived / Optional Override)' },
                { key: 'Backups', label: 'Backups (Auto-derived / Optional Override)' },
                { key: 'Accounts', label: 'Accounts (Auto-derived / Optional Override)' },
              ] as const
            ).map(({ key, label }) => (
              <div key={key}>
                <label htmlFor={`drive-folder-${key}`} className="block text-[11px] font-medium text-slate-600 mb-1">
                  {label}
                </label>
                <input
                  id={`drive-folder-${key}`}
                  type="text"
                  value={userFolderIds[key]}
                  onChange={(e) =>
                    onUpdateUserFolderIds({ ...userFolderIds, [key]: e.target.value })
                  }
                  placeholder={`Auto-filled from ${DRIVE_CONTAINER_NAME}`}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            ))}
          </div>

          {arrangedEnvSnippet && (
            <div className="bg-slate-900 text-slate-100 rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-300">
                  Verified .env Configuration (Centered on GOOGLE_DRIVE_APP_STORAGE_ID)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(arrangedEnvSnippet).catch(() => {});
                    setCopiedEnvSnippet(true);
                    window.setTimeout(() => setCopiedEnvSnippet(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                >
                  {copiedEnvSnippet ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedEnvSnippet ? 'Copied' : 'Copy .env'}
                </button>
              </div>
              <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed text-slate-200">
                {arrangedEnvSnippet}
              </pre>
            </div>
          )}
        </div>

        {/* Relocate Existing Google Drive Folder into AppProgram */}
        <div
          data-testid="drive-move-folder-panel"
          className="pt-4 border-t border-slate-200 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <FolderInput className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                Relocate Existing Drive Folder Inside {DRIVE_CONTAINER_NAME}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Move any other Google Drive folder directly inside <span className="font-mono text-slate-700">{DRIVE_CONTAINER_NAME}</span> (<span className="font-mono text-slate-700">{APP_PROGRAM_PARENT_FOLDER_ID}</span>) without losing files.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="drive-move-source"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Folder to Move (Source Folder ID or URL)
              </label>
              <input
                id="drive-move-source"
                data-testid="drive-move-source-input"
                type="text"
                value={moveSourceFolderId}
                onChange={(e) => setMoveSourceFolderId(e.target.value)}
                placeholder="Paste Drive folder ID or link"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="drive-move-destination"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Destination Parent Folder ({DRIVE_CONTAINER_NAME} ID)
              </label>
              <input
                id="drive-move-destination"
                data-testid="drive-move-destination-input"
                type="text"
                value={moveDestinationFolderId}
                onChange={(e) => setMoveDestinationFolderId(e.target.value)}
                placeholder={APP_PROGRAM_PARENT_FOLDER_ID}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="drive-move-rename"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Optional New Folder Name (Leave blank to keep)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="drive-move-rename"
                  data-testid="drive-move-rename-input"
                  type="text"
                  value={moveRenameInput}
                  onChange={(e) => setMoveRenameInput(e.target.value)}
                  placeholder="Keep existing name"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={requestMoveExistingFolder}
                  data-testid="drive-move-folder-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
                  Move Folder
                </button>
              </div>
            </div>
          </div>

          {lastMovedResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 text-xs text-emerald-900">
              <span>
                {lastMovedResult.alreadyInDestination ? 'Confirmed inside' : 'Relocated'}{' '}
                <strong className="font-mono">{lastMovedResult.movedName}</strong> →{' '}
                <strong className="font-mono">{lastMovedResult.destinationName}</strong>
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={lastMovedResult.movedLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
                >
                  Open Moved Folder
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
                <a
                  href={lastMovedResult.destinationLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
                >
                  Open {DRIVE_CONTAINER_NAME}
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}
        </div>

        {actionNotice && (
          <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
            {actionNotice}
          </p>
        )}
        {actionError && (
          <p className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
            {actionError}
          </p>
        )}
      </section>

      {/* Per-Bot Dynamic Folder Hierarchy Grid */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Folder className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Dynamic Per-Bot &amp; Accounts Subfolder Hierarchy
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any card to filter the archive ledger, or auto-create all subfolders directly in your Google Drive.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {provisionedHierarchy?.containerWebViewLink && (
              <a
                href={provisionedHierarchy.containerWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
              >
                Open {DRIVE_CONTAINER_NAME} in Drive
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
            <button
              type="button"
              disabled={busyAction}
              onClick={requestBootstrapFolders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Sync All Subfolders to Drive
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {stores.map((store) => {
            const paths = buildBotFolderPaths(store.id);
            const count = archiveFiles.filter((f) => f.storeId === store.id).length;
            const botProvisioned =
              provisionedHierarchy?.subfolders.filter((sf) => sf.folderName === store.id) ?? [];
            return (
              <div
                key={store.id}
                className={`p-4 rounded-lg border transition-colors flex flex-col justify-between gap-3 ${
                  botFilter === store.id
                    ? 'bg-indigo-50/70 border-indigo-400'
                    : 'bg-slate-50/60 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setBotFilter(botFilter === store.id ? 'all' : store.id)}
                  className="text-left w-full cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">
                      {store.storeName}
                    </span>
                    <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                      {count} files
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1 text-xs font-mono text-slate-600">
                    <p>{paths.AppStorage}</p>
                    <p>
                      {paths.UserData} <span className="text-slate-400">(101)</span>
                    </p>
                    <p>
                      {paths.Logs} <span className="text-slate-400">(102/103)</span>
                    </p>
                    <p>{paths.Backups}</p>
                  </div>
                </button>

                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
                  {botProvisioned.length > 0 ? (
                    <span className="text-[11px] font-medium text-emerald-700">
                      {botProvisioned.length}/4 folders in Drive
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500">4 subfolders planned</span>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      requestProvisionSubfolders([store.id], false, `${store.id} Subfolders`)
                    }
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer disabled:opacity-50"
                  >
                    Create in Drive
                  </button>
                </div>
              </div>
            );
          })}
          {(() => {
            const accountFilesCount = archiveFiles.filter(
              (f) => f.rootCategory === 'Accounts'
            ).length;
            const accountsSelected = botFilter === '__accounts__';
            const accountsProvisioned =
              provisionedHierarchy?.subfolders.filter((sf) => sf.rootCategory === 'Accounts') ?? [];
            return (
              <div
                className={`p-4 rounded-lg border transition-colors flex flex-col justify-between gap-3 ${
                  accountsSelected
                    ? 'bg-indigo-50/70 border-indigo-400'
                    : 'bg-slate-50/60 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setBotFilter(accountsSelected ? 'all' : '__accounts__')}
                  className="text-left w-full cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">Accounts Directory</span>
                    <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                      {accountFilesCount} files
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1 text-xs font-mono text-slate-600">
                    <p>
                      Accounts/owner/ <span className="text-slate-400">(104)</span>
                    </p>
                    <p>
                      Accounts/users/ <span className="text-slate-400">(104)</span>
                    </p>
                    <p className="text-[11px] font-sans text-slate-500 pt-0.5">
                      Sanitized profiles only
                    </p>
                  </div>
                </button>

                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
                  {accountsProvisioned.length > 0 ? (
                    <span className="text-[11px] font-medium text-emerald-700">
                      {accountsProvisioned.length}/2 folders in Drive
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500">2 subfolders planned</span>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      requestProvisionSubfolders([], true, 'Accounts Subfolders')
                    }
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer disabled:opacity-50"
                  >
                    Create in Drive
                  </button>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Provisioned Drive Subfolder Verification Strip */}
        {provisionedHierarchy && provisionedHierarchy.subfolders.length > 0 && (
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900">
                Verified Google Drive Subfolders ({provisionedHierarchy.subfolders.length})
              </p>
              <span className="text-[11px] font-mono text-slate-500">
                {provisionedHierarchy.summary.createdCount} newly created ·{' '}
                {provisionedHierarchy.summary.existingCount} already existed
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {provisionedHierarchy.subfolders.map((sf) => (
                <a
                  key={`${sf.rootCategory}-${sf.folderName}`}
                  href={sf.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-slate-50 hover:bg-indigo-50/70 border border-slate-200 rounded-md transition-colors"
                >
                  <span className="font-mono text-slate-700 truncate">{sf.displayPath}</span>
                  <span
                    className={`text-[10px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                      sf.created ? 'text-emerald-700' : 'text-indigo-700'
                    }`}
                  >
                    {sf.created ? 'Created' : 'Ready'}
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </span>
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Archive Ledger Table + JSON Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Structured Archive Ledger ({filteredFiles.length})
            </h2>

            <div className="flex items-center gap-2">
              <select
                aria-label="Filter archive by store bot"
                value={botFilter}
                onChange={(e) => setBotFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
              >
                <option value="all">All Folders</option>
                <option value="__accounts__">Accounts/ (Registered Profiles)</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} ({s.storeName})
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter archive by suffix code"
                value={suffixFilter}
                onChange={(e) => setSuffixFilter(e.target.value as 'all' | RecordSuffixType)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
              >
                <option value="all">All Codes (101/102/103/104)</option>
                <option value="order">101 — Order Details</option>
                <option value="log">102 — System Logs</option>
                <option value="chat">103 — Chat Transcripts</option>
                <option value="account">104 — Account Profiles</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-200 max-h-[480px] overflow-y-auto">
            {filteredFiles.map((file) => {
              const active = selectedFile?.id === file.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedFile(file)}
                  className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-medium text-slate-900 break-all">
                        {file.fileName}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        {file.folderPath} · Specific:{' '}
                        <strong className="text-slate-700">{file.intentTag}</strong> · ID suffix{' '}
                        <span className="font-mono text-indigo-700">{file.recordId.slice(-3)}</span>
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-mono shrink-0 ${
                        file.syncStatus === 'synced_drive' ? 'text-emerald-700 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {file.syncStatus === 'synced_drive' ? 'In Google Drive' : 'Local Mirror'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: JSON Payload Inspector + Live Drive Upload / Delete Actions */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileJson className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Record Inspector
            </h2>
            {selectedFile && (
              <div className="flex flex-wrap items-center gap-1.5">
                {driveAccessToken && selectedFile.syncStatus !== 'synced_drive' && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => requestSyncSingleFile(selectedFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-md cursor-pointer"
                  >
                    <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                    Sync to Drive
                  </button>
                )}
                {selectedFile.driveWebViewLink && (
                  <a
                    href={selectedFile.driveWebViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md"
                  >
                    Open in Drive
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                )}
                {driveAccessToken && selectedFile.driveFileId && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => requestDeleteDriveFile(selectedFile)}
                    aria-label={`Delete ${selectedFile.fileName} from Google Drive`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-md cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Delete
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadJson(selectedFile)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  JSON
                </button>
              </div>
            )}
          </div>
          {selectedFile ? (
            <div className="p-5 space-y-3">
              <div className="text-xs space-y-1 text-slate-600">
                <p>
                  <strong className="text-slate-900">Folder:</strong>{' '}
                  <span className="font-mono">{selectedFile.folderPath}</span>
                </p>
                <p>
                  <strong className="text-slate-900">Record ID:</strong>{' '}
                  <span className="font-mono">{selectedFile.recordId}</span>
                </p>
                <p>
                  <strong className="text-slate-900">Customer:</strong> {selectedFile.customerName} ({selectedFile.customerId})
                </p>
                <p>
                  <strong className="text-slate-900">Detected Specific Intent:</strong> {selectedFile.intentTag}
                </p>
              </div>
              <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono rounded-lg overflow-x-auto max-h-80 leading-relaxed">
                {JSON.stringify(selectedFile.payload, null, 2)}
              </pre>
            </div>
          ) : (
            <p className="p-6 text-xs text-slate-500">
              Select a file from the archive ledger to inspect or sync its contents.
            </p>
          )}
        </section>
      </div>

      {/* Node.js Service Account Authentication Guide & Production Code */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Headless Node.js Service Account Setup (For 24/7 Discord Workers)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Use browser Google Sign-In above for admin control, and a Service Account on your 24/7 Node.js bot host for automated background archiving.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(NODE_SERVICE_SNIPPET);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
          >
            {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCode ? 'Copied Node.js Code' : 'Copy Service Layer'}
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4 text-sm text-slate-700">
            <h3 className="text-sm font-semibold text-slate-900">
              4-Step Service Account Checklist
            </h3>
            <ol className="space-y-3 text-xs leading-relaxed list-decimal list-inside">
              <li>
                <strong className="text-slate-900">Enable Google Drive API:</strong> In Google Cloud Console, enable <strong>Google Drive API</strong> under <em>APIs &amp; Services → Library</em>.
              </li>
              <li>
                <strong className="text-slate-900">Create Service Account JSON Key:</strong> Under <em>IAM &amp; Admin → Service Accounts</em>, create <span className="font-mono">tsnchatbot-drive-sync</span>, generate a JSON key, and store it in <span className="font-mono">GOOGLE_SERVICE_ACCOUNT_JSON</span>.
              </li>
              <li>
                <strong className="text-slate-900">Share AppProgram Library Folder:</strong> Share your <span className="font-mono">{DRIVE_CONTAINER_NAME}</span> (<span className="font-mono">{DEFAULT_APP_PROGRAM_FOLDER_ID}</span>) folder in Google Drive with your service account email as <strong>Editor</strong> so <span className="font-mono">AppStorage</span>, <span className="font-mono">Logs</span>, <span className="font-mono">UserData</span>, <span className="font-mono">Backups</span>, and <span className="font-mono">Accounts</span> are managed inside it.
              </li>
              <li>
                <strong className="text-slate-900">Dynamic Bot &amp; Account Folders:</strong> Store your 5 folder IDs in <span className="font-mono">GOOGLE_DRIVE_*_ID</span> server secrets. Store bots create per-bot subfolders, while account profiles sync cleanly under <span className="font-mono">Accounts/owner/</span> and <span className="font-mono">Accounts/users/</span>.
              </li>
            </ol>
          </div>

          <div className="lg:col-span-7">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-500 mb-2">
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>server/googleDriveService.ts</span>
            </div>
            <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono rounded-lg overflow-x-auto max-h-[360px] leading-relaxed">
              {NODE_SERVICE_SNIPPET}
            </pre>
          </div>
        </div>
      </section>

      {/* Mandatory Explicit Confirmation Modal for Google Drive Mutations & Deletions */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 shadow-lg space-y-4">
            <h3 id="drive-confirm-title" className="text-base font-semibold text-slate-900">
              {pendingConfirm.title}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {pendingConfirm.description}
            </p>
            {pendingConfirm.itemsList && pendingConfirm.itemsList.length > 0 && (
              <div className="max-h-44 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-[11px] font-mono text-slate-700">
                {pendingConfirm.itemsList.map((pathItem) => (
                  <p key={pathItem}>{pathItem}</p>
                ))}
              </div>
            )}
            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedAction()}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                  pendingConfirm.destructive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
