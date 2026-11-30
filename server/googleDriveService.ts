import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { google, drive_v3 } from 'googleapis';
import type { DriveArchiveFile, DriveRootCategory } from '../src/types';
import { sanitizeSegment } from '../src/utils/driveNaming';
import { isValidDriveItemId, sanitizeArchiveFileName } from '../src/utils/rateLimitLogic';
import {
  DRIVE_ROOT_DISPLAY_NAMES,
  buildDriveFolderUrl,
  buildDriveSubfolderPlan,
  summarizeProvisionedResults,
  type ProvisionedDriveHierarchy,
  type ProvisionedSubfolderResult,
} from '../src/utils/driveFolderPlan';

import {
  DEFAULT_APP_PROGRAM_FOLDER_ID,
  DRIVE_CONTAINER_NAME,
  buildMasterDriveEnvSnippet,
  extractGoogleDriveFolderId,
  validateDriveFolderMoveInput,
} from '../src/utils/driveFolderId';

const LOCAL_MIRROR_ROOT = path.resolve(process.cwd(), 'data', 'drive-mirror');
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveRootFolderMap {
  AppStorage: string;
  Logs: string;
  UserData: string;
  Backups: string;
  Accounts: string;
}

export interface VerifiedDriveRootMeta {
  id: string;
  name: string;
  webViewLink: string;
  verifiedAt: string;
}

export interface MoveDriveFolderResult {
  movedFolder: {
    id: string;
    name: string;
    webViewLink: string;
    previousParents: string[];
    parents: string[];
  };
  destinationFolder: VerifiedDriveRootMeta;
  alreadyInDestination: boolean;
  autoNormalizedDestination: boolean;
  movedAt: string;
}

export interface ArrangeFromAppStorageResult {
  verifiedRoot: VerifiedDriveRootMeta;
  folders: DriveRootFolderMap;
  extraFolders: {
    AppStorage: string;
    AppStorageLink: string;
    Notifications: string;
    NotificationsLink: string;
    EnvTemplates: string;
    EnvTemplatesLink: string;
    manifestFileId?: string;
    manifestWebViewLink?: string;
  };
  hierarchy: ProvisionedDriveHierarchy;
  envSnippet: string;
}

function getPrivateRootFolderIds(): DriveRootFolderMap {
  const configuredAppStorage = extractGoogleDriveFolderId(
    process.env.GOOGLE_DRIVE_APP_STORAGE_ID ?? ''
  );
  return {
    AppStorage: configuredAppStorage || DEFAULT_APP_PROGRAM_FOLDER_ID,
    Logs: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_LOGS_ID ?? ''),
    UserData: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_USERDATA_ID ?? ''),
    Backups: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_BACKUPS_ID ?? ''),
    Accounts: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_ACCOUNTS_ID ?? ''),
  };
}

function sanitizeFolderId(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const extracted = extractGoogleDriveFolderId(raw);
  return isValidDriveItemId(extracted) ? extracted : '';
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Verifies a Google Drive folder ID via OAuth Bearer token, ensuring it exists, is not trashed, and is a folder.
 */
async function verifyOAuthFolderById(
  accessToken: string,
  folderId: string
): Promise<VerifiedDriveRootMeta> {
  const cleanId = sanitizeFolderId(folderId);
  if (!cleanId) {
    throw new Error('Provide a valid Google Drive App Storage folder ID or Drive folder URL.');
  }

  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(cleanId)}?fields=id,name,mimeType,trashed,webViewLink&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 404) {
      throw new Error(
        `Google Drive folder ID "${cleanId}" was not found or your Google account does not have access to it.`
      );
    }
    throw new Error(`Google Drive folder verification failed (${res.status}): ${errText}`);
  }

  const meta = (await res.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    trashed?: boolean;
    webViewLink?: string;
  };

  if (meta.trashed) {
    throw new Error(`Google Drive folder "${meta.name ?? cleanId}" is in the Trash. Restore it first.`);
  }
  if (meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error(
      `ID "${cleanId}" points to a file (${meta.mimeType ?? 'unknown'}), not a Google Drive folder.`
    );
  }

  return {
    id: meta.id || cleanId,
    name: meta.name || DRIVE_CONTAINER_NAME,
    webViewLink: meta.webViewLink || buildDriveFolderUrl(cleanId),
    verifiedAt: new Date().toISOString(),
  };
}

/**
 * Finds or creates a subfolder inside a Google Drive parent folder using a user's OAuth Bearer token.
 */
async function ensureOAuthFolderMeta(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<{ id: string; created: boolean; webViewLink: string }> {
  const safeParentId = parentId ? sanitizeFolderId(parentId) : '';
  if (parentId && !safeParentId) {
    throw new Error('Invalid Google Drive parent folder ID.');
  }
  const escaped = escapeDriveQueryLiteral(folderName);
  const parentClause = safeParentId
    ? `'${safeParentId}' in parents and `
    : `'root' in parents and `;
  const q = `${parentClause}name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;

  const searchRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}): ${errText}`);
  }
  const searchData = (await searchRes.json()) as {
    files?: { id: string; webViewLink?: string }[];
  };
  if (searchData.files?.[0]?.id) {
    const existing = searchData.files[0];
    return {
      id: existing.id,
      created: false,
      webViewLink: existing.webViewLink || buildDriveFolderUrl(existing.id),
    };
  }

  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Google Drive folder creation failed (${createRes.status}): ${errText}`);
  }
  const created = (await createRes.json()) as { id: string; webViewLink?: string };
  return {
    id: created.id,
    created: true,
    webViewLink: created.webViewLink || buildDriveFolderUrl(created.id),
  };
}

async function ensureOAuthFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const meta = await ensureOAuthFolderMeta(accessToken, folderName, parentId);
  return meta.id;
}

/**
 * Uploads a JSON file to a specific Google Drive folder using multipart upload and the user's OAuth Bearer token.
 */
async function uploadJsonWithOAuth(
  accessToken: string,
  parentFolderId: string,
  fileName: string,
  jsonBody: string
): Promise<{ id: string; webViewLink?: string }> {
  const boundary = `tsnchatbot_${crypto.randomBytes(12).toString('hex')}`;
  const metadata = JSON.stringify({
    name: fileName,
    parents: [parentFolderId],
    mimeType: 'application/json',
  });

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    jsonBody,
    `--${boundary}--`,
  ].join('\r\n');

  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,webViewLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Google Drive upload failed (${uploadRes.status}): ${errText}`);
  }

  return (await uploadRes.json()) as { id: string; webViewLink?: string };
}

export class GoogleDriveArchiveService {
  private driveClient: drive_v3.Drive | null = null;
  private botFolderCache = new Map<string, string>();
  private derivedRootCache = new Map<string, string>();
  private initialized = false;
  private initError: string | null = null;

  private initClient(): drive_v3.Drive | null {
    if (this.initialized) return this.driveClient;
    this.initialized = true;

    const rawJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '').trim();
    const keyFilePath = (process.env.GOOGLE_APPLICATION_CREDENTIALS ?? '').trim();

    if (!rawJson && !keyFilePath) {
      this.initError =
        'Sign in with Google to sync directly to your Drive, or configure GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_APP_STORAGE_ID for headless 24/7 Discord bot workers.';
      return null;
    }

    try {
      const auth = rawJson
        ? new google.auth.GoogleAuth({
            credentials: JSON.parse(rawJson),
            scopes: ['https://www.googleapis.com/auth/drive'],
          })
        : new google.auth.GoogleAuth({
            keyFile: keyFilePath,
            scopes: ['https://www.googleapis.com/auth/drive'],
          });

      this.driveClient = google.drive({ version: 'v3', auth });
      this.initError = null;
      return this.driveClient;
    } catch {
      this.initError =
        'Google Drive Service Account credentials on the server could not be parsed. Verify GOOGLE_SERVICE_ACCOUNT_JSON format.';
      return null;
    }
  }

  public getStatus() {
    const client = this.initClient();
    const roots = getPrivateRootFolderIds();
    const hasMasterAppStorage = Boolean(roots.AppStorage);
    const configuredRoots = {
      AppStorage: hasMasterAppStorage,
      Logs: Boolean(roots.Logs) || hasMasterAppStorage,
      UserData: Boolean(roots.UserData) || hasMasterAppStorage,
      Backups: Boolean(roots.Backups) || hasMasterAppStorage,
      Accounts: Boolean(roots.Accounts) || hasMasterAppStorage,
    };

    const allRootsConfigured = Object.values(configuredRoots).every(Boolean);

    return {
      serviceAccountConnected: Boolean(client),
      masterAppStorageConfigured: hasMasterAppStorage,
      allRootsConfigured,
      configuredRoots,
      mode: client && allRootsConfigured ? 'google_drive_live' : 'local_mirror_ready',
      message:
        client && allRootsConfigured
          ? 'Google Drive Service Account connected and master App Storage root verified.'
          : this.initError ??
            'Sign in with Google for live browser Drive sync, or set GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_APP_STORAGE_ID for headless bot workers.',
    };
  }

  private async ensureServiceAccountChildFolder(
    drive: drive_v3.Drive,
    parentId: string,
    folderName: string
  ): Promise<{ id: string; created: boolean; webViewLink: string }> {
    const cacheKey = `${parentId}:${folderName}`;
    const cached = this.derivedRootCache.get(cacheKey);
    if (cached) {
      return { id: cached, created: false, webViewLink: buildDriveFolderUrl(cached) };
    }

    const safeParentId = sanitizeFolderId(parentId);
    if (!safeParentId) {
      throw new Error('Invalid Google Drive parent folder ID.');
    }
    const escaped = escapeDriveQueryLiteral(folderName);
    const listRes = await drive.files.list({
      q: `'${safeParentId}' in parents and name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id, name, webViewLink)',
      spaces: 'drive',
      pageSize: 1,
    });

    const existing = listRes.data.files?.[0];
    if (existing?.id) {
      this.derivedRootCache.set(cacheKey, existing.id);
      return {
        id: existing.id,
        created: false,
        webViewLink: existing.webViewLink || buildDriveFolderUrl(existing.id),
      };
    }

    const createRes = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      },
      fields: 'id, webViewLink',
    });

    const createdId = createRes.data.id;
    if (!createdId) {
      throw new Error(`Failed to create Drive folder "${folderName}".`);
    }
    this.derivedRootCache.set(cacheKey, createdId);
    return {
      id: createdId,
      created: true,
      webViewLink: createRes.data.webViewLink || buildDriveFolderUrl(createdId),
    };
  }

  /**
   * Returns the server's configured master GOOGLE_DRIVE_APP_STORAGE_ID (strictly for authenticated Owner routes).
   */
  public getOwnerMasterAppStorageId(): string {
    return getPrivateRootFolderIds().AppStorage;
  }

  /**
   * Resolves a category's parent folder ID for Service Account operations:
   * - Uses explicit GOOGLE_DRIVE_<CATEGORY>_ID override if configured
   * - Otherwise auto-resolves/creates the category folder inside master GOOGLE_DRIVE_APP_STORAGE_ID
   */
  private async resolveServiceAccountCategoryRoot(
    drive: drive_v3.Drive,
    rootCategory: DriveRootCategory
  ): Promise<string | null> {
    const roots = getPrivateRootFolderIds();
    if (rootCategory !== 'AppStorage' && roots[rootCategory]) return roots[rootCategory];
    if (!roots.AppStorage) return null;

    const folderName = DRIVE_ROOT_DISPLAY_NAMES[rootCategory];

    const childMeta = await this.ensureServiceAccountChildFolder(
      drive,
      roots.AppStorage,
      folderName
    );
    return childMeta.id;
  }

  /**
   * Verifies the master AppProgram folder ID (1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT) directly against Google Drive,
   * rearranges/creates all library-ID category folders (AppStorage, Logs, UserData, Backups, Accounts, Notifications, EnvTemplates)
   * and per-bot / Accounts subfolders inside it, and returns the verified map + clean .env snippet.
   */
  public async verifyAndArrangeFromAppStorage(params: {
    appStorageFolderId?: string;
    storeIds: string[];
    includeAccountsSubfolders?: boolean;
    oauthAccessToken?: string;
  }): Promise<ArrangeFromAppStorageResult> {
    const masterId =
      sanitizeFolderId(params.appStorageFolderId) ||
      getPrivateRootFolderIds().AppStorage;

    if (!masterId) {
      throw new Error(
        'Enter your Google Drive App Storage Folder ID (or paste its Drive folder link) first.'
      );
    }

    const plan = buildDriveSubfolderPlan(params.storeIds, {
      includeAccountsSubfolders: params.includeAccountsSubfolders ?? true,
    });

    // Path A: Signed-in User OAuth Bearer Token
    if (params.oauthAccessToken) {
      const token = params.oauthAccessToken;
      const verifiedRoot = await verifyOAuthFolderById(token, masterId);

      const [
        appStorageMeta,
        logsMeta,
        userDataMeta,
        backupsMeta,
        accountsMeta,
        notificationsMeta,
        envTemplatesMeta,
      ] = await Promise.all([
        ensureOAuthFolderMeta(token, 'AppStorage', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'Logs', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'UserData', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'Backups', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'Accounts', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'Notifications', verifiedRoot.id),
        ensureOAuthFolderMeta(token, 'EnvTemplates', verifiedRoot.id),
      ]);

      const roots: DriveRootFolderMap = {
        AppStorage: verifiedRoot.id,
        Logs: logsMeta.id,
        UserData: userDataMeta.id,
        Backups: backupsMeta.id,
        Accounts: accountsMeta.id,
      };

      const categoryParents: Record<DriveRootCategory, string> = {
        AppStorage: appStorageMeta.id,
        Logs: logsMeta.id,
        UserData: userDataMeta.id,
        Backups: backupsMeta.id,
        Accounts: accountsMeta.id,
      };

      const rootLinks: Record<DriveRootCategory, string> = {
        AppStorage: verifiedRoot.webViewLink,
        Logs: logsMeta.webViewLink,
        UserData: userDataMeta.webViewLink,
        Backups: backupsMeta.webViewLink,
        Accounts: accountsMeta.webViewLink,
      };

      const subfolders: ProvisionedSubfolderResult[] = [];
      const batchSize = 4;
      for (let i = 0; i < plan.subfolders.length; i += batchSize) {
        const batch = plan.subfolders.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (item) => {
            const parentId = categoryParents[item.rootCategory];
            const meta = await ensureOAuthFolderMeta(token, item.folderName, parentId);
            return {
              rootCategory: item.rootCategory,
              folderName: item.folderName,
              displayPath: item.displayPath,
              folderId: meta.id,
              webViewLink: meta.webViewLink,
              created: meta.created,
            };
          })
        );
        subfolders.push(...batchResults);
      }

      const digestsSubMeta = await ensureOAuthFolderMeta(
        token,
        'digests',
        notificationsMeta.id
      );

      // Upload a strictly secret-free folder map manifest into EnvTemplates/ for folder management reference
      const manifestPayload = JSON.stringify(
        {
          note: 'Secret-free TSNChatbot Google Drive AppProgram folder map. Never store API keys, Discord tokens, or passwords in Drive.',
          verifiedAt: verifiedRoot.verifiedAt,
          masterAppProgram: {
            envVar: 'GOOGLE_DRIVE_APP_STORAGE_ID',
            libraryFolder: DRIVE_CONTAINER_NAME,
            id: verifiedRoot.id,
            name: verifiedRoot.name,
            webViewLink: verifiedRoot.webViewLink,
          },
          categoryFolders: {
            AppStorage: appStorageMeta.id,
            Logs: logsMeta.id,
            UserData: userDataMeta.id,
            Backups: backupsMeta.id,
            Accounts: accountsMeta.id,
            Notifications: notificationsMeta.id,
            NotificationsDigests: digestsSubMeta.id,
            EnvTemplates: envTemplatesMeta.id,
          },
          subfolders: subfolders.map((s) => ({
            path: s.displayPath,
            folderId: s.folderId,
          })),
        },
        null,
        2
      );

      const manifestUpload = await uploadJsonWithOAuth(
        token,
        envTemplatesMeta.id,
        `folder-map-manifest-${verifiedRoot.verifiedAt.slice(0, 10)}.json`,
        manifestPayload
      ).catch(() => null);

      const summary = summarizeProvisionedResults([
        appStorageMeta,
        logsMeta,
        userDataMeta,
        backupsMeta,
        accountsMeta,
        notificationsMeta,
        envTemplatesMeta,
        digestsSubMeta,
        ...subfolders,
      ]);

      const hierarchy: ProvisionedDriveHierarchy = {
        containerFolderId: verifiedRoot.id,
        containerWebViewLink: verifiedRoot.webViewLink,
        roots,
        rootLinks,
        subfolders,
        summary,
        provisionedAt: new Date().toISOString(),
      };

      return {
        verifiedRoot,
        folders: roots,
        extraFolders: {
          AppStorage: appStorageMeta.id,
          AppStorageLink: appStorageMeta.webViewLink,
          Notifications: notificationsMeta.id,
          NotificationsLink: notificationsMeta.webViewLink,
          EnvTemplates: envTemplatesMeta.id,
          EnvTemplatesLink: envTemplatesMeta.webViewLink,
          manifestFileId: manifestUpload?.id,
          manifestWebViewLink: manifestUpload?.webViewLink,
        },
        hierarchy,
        envSnippet: buildMasterDriveEnvSnippet({
          appStorageFolderId: verifiedRoot.id,
          derivedFolders: {
            AppStorage: appStorageMeta.id,
            Logs: logsMeta.id,
            UserData: userDataMeta.id,
            Backups: backupsMeta.id,
            Accounts: accountsMeta.id,
            Notifications: notificationsMeta.id,
          },
        }),
      };
    }

    // Path B: Server-side Service Account
    const drive = this.initClient();
    if (!drive) {
      throw new Error(
        'Sign in with Google first (or configure GOOGLE_SERVICE_ACCOUNT_JSON on the server) to verify and arrange folders inside your App Storage folder.'
      );
    }

    const metaRes = await drive.files.get({
      fileId: masterId,
      fields: 'id, name, mimeType, trashed, webViewLink',
      supportsAllDrives: true,
    });
    const fileMeta = metaRes.data;
    if (fileMeta.trashed) {
      throw new Error(`Google Drive folder "${fileMeta.name ?? masterId}" is in Trash.`);
    }
    if (fileMeta.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error(`ID "${masterId}" is not a Google Drive folder.`);
    }

    const verifiedRoot: VerifiedDriveRootMeta = {
      id: fileMeta.id || masterId,
      name: fileMeta.name || DRIVE_CONTAINER_NAME,
      webViewLink: fileMeta.webViewLink || buildDriveFolderUrl(masterId),
      verifiedAt: new Date().toISOString(),
    };

    const [
      appStorageMeta,
      logsMeta,
      userDataMeta,
      backupsMeta,
      accountsMeta,
      notificationsMeta,
      envTemplatesMeta,
    ] = await Promise.all([
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'AppStorage'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'Logs'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'UserData'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'Backups'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'Accounts'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'Notifications'),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, 'EnvTemplates'),
    ]);

    const roots: DriveRootFolderMap = {
      AppStorage: verifiedRoot.id,
      Logs: logsMeta.id,
      UserData: userDataMeta.id,
      Backups: backupsMeta.id,
      Accounts: accountsMeta.id,
    };

    const categoryParents: Record<DriveRootCategory, string> = {
      AppStorage: appStorageMeta.id,
      Logs: logsMeta.id,
      UserData: userDataMeta.id,
      Backups: backupsMeta.id,
      Accounts: accountsMeta.id,
    };

    const rootLinks: Record<DriveRootCategory, string> = {
      AppStorage: verifiedRoot.webViewLink,
      Logs: logsMeta.webViewLink,
      UserData: userDataMeta.webViewLink,
      Backups: backupsMeta.webViewLink,
      Accounts: accountsMeta.webViewLink,
    };

    const subfolders: ProvisionedSubfolderResult[] = [];
    for (const item of plan.subfolders) {
      const parentId = categoryParents[item.rootCategory];
      const meta = await this.ensureServiceAccountChildFolder(
        drive,
        parentId,
        item.folderName
      );
      subfolders.push({
        rootCategory: item.rootCategory,
        folderName: item.folderName,
        displayPath: item.displayPath,
        folderId: meta.id,
        webViewLink: meta.webViewLink,
        created: meta.created,
      });
    }

    const digestsSubMeta = await this.ensureServiceAccountChildFolder(
      drive,
      notificationsMeta.id,
      'digests'
    );

    const summary = summarizeProvisionedResults([
      appStorageMeta,
      logsMeta,
      userDataMeta,
      backupsMeta,
      accountsMeta,
      notificationsMeta,
      envTemplatesMeta,
      digestsSubMeta,
      ...subfolders,
    ]);

    return {
      verifiedRoot,
      folders: roots,
      extraFolders: {
        AppStorage: appStorageMeta.id,
        AppStorageLink: appStorageMeta.webViewLink,
        Notifications: notificationsMeta.id,
        NotificationsLink: notificationsMeta.webViewLink,
        EnvTemplates: envTemplatesMeta.id,
        EnvTemplatesLink: envTemplatesMeta.webViewLink,
      },
      hierarchy: {
        containerFolderId: verifiedRoot.id,
        containerWebViewLink: verifiedRoot.webViewLink,
        roots,
        rootLinks,
        subfolders,
        summary,
        provisionedAt: new Date().toISOString(),
      },
      envSnippet: buildMasterDriveEnvSnippet({
        appStorageFolderId: verifiedRoot.id,
        derivedFolders: {
          AppStorage: appStorageMeta.id,
          Logs: logsMeta.id,
          UserData: userDataMeta.id,
          Backups: backupsMeta.id,
          Accounts: accountsMeta.id,
          Notifications: notificationsMeta.id,
        },
      }),
    };
  }

  /**
   * Creates or finds the 5 root category folders inside the signed-in user's Google Drive:
   * AppProgram / (AppStorage, Logs, UserData, Backups, Accounts)
   */
  public async bootstrapUserDriveFolders(accessToken: string): Promise<DriveRootFolderMap> {
    const parentRootId = await ensureOAuthFolder(accessToken, DRIVE_CONTAINER_NAME);
    const [AppStorage, Logs, UserData, Backups, Accounts] = await Promise.all([
      ensureOAuthFolder(accessToken, 'AppStorage', parentRootId),
      ensureOAuthFolder(accessToken, 'Logs', parentRootId),
      ensureOAuthFolder(accessToken, 'UserData', parentRootId),
      ensureOAuthFolder(accessToken, 'Backups', parentRootId),
      ensureOAuthFolder(accessToken, 'Accounts', parentRootId),
    ]);
    return { AppStorage, Logs, UserData, Backups, Accounts };
  }

  /**
   * Automatically provisions the complete Google Drive folder + subfolder tree for the signed-in user:
   * - Respects any user-supplied existing root folder IDs; creates missing roots inside AppProgram
   * - Creates every per-store bot subfolder (bot1, bot2, ..., botN) inside AppStorage, Logs, UserData, Backups
   * - Creates Accounts/owner and Accounts/users subfolders
   */
  public async bootstrapFullDriveHierarchy(
    accessToken: string,
    params: {
      storeIds: string[];
      existingRootFolderIds?: Partial<DriveRootFolderMap>;
      includeAccountsSubfolders?: boolean;
    }
  ): Promise<ProvisionedDriveHierarchy> {
    const plan = buildDriveSubfolderPlan(params.storeIds, {
      includeAccountsSubfolders: params.includeAccountsSubfolders ?? true,
    });

    const supplied = params.existingRootFolderIds ?? {};
    const allRoots: DriveRootCategory[] = [
      'AppStorage',
      'Logs',
      'UserData',
      'Backups',
      'Accounts',
    ];

    const needsContainer = allRoots.some((cat) => !sanitizeFolderId(supplied[cat]));
    const containerMeta = needsContainer
      ? await ensureOAuthFolderMeta(accessToken, plan.containerName)
      : null;

    const roots = {} as Record<DriveRootCategory, string>;
    const rootLinks = {} as Record<DriveRootCategory, string>;
    const rootCreations: Array<{ created: boolean }> = [];

    for (const category of allRoots) {
      const providedId = sanitizeFolderId(supplied[category]);
      if (providedId) {
        roots[category] = providedId;
        rootLinks[category] = buildDriveFolderUrl(providedId);
        rootCreations.push({ created: false });
      } else {
        const meta = await ensureOAuthFolderMeta(
          accessToken,
          DRIVE_ROOT_DISPLAY_NAMES[category],
          containerMeta!.id
        );
        roots[category] = meta.id;
        rootLinks[category] = meta.webViewLink;
        rootCreations.push({ created: meta.created });
      }
    }

    // Provision subfolders in clean batches of 4 to stay fast and gentle on Drive API quotas
    const subfolders: ProvisionedSubfolderResult[] = [];
    const batchSize = 4;
    for (let i = 0; i < plan.subfolders.length; i += batchSize) {
      const batch = plan.subfolders.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (item) => {
          const parentId = roots[item.rootCategory];
          const meta = await ensureOAuthFolderMeta(
            accessToken,
            item.folderName,
            parentId
          );
          return {
            rootCategory: item.rootCategory,
            folderName: item.folderName,
            displayPath: item.displayPath,
            folderId: meta.id,
            webViewLink: meta.webViewLink,
            created: meta.created,
          };
        })
      );
      subfolders.push(...batchResults);
    }

    const summary = summarizeProvisionedResults([...rootCreations, ...subfolders]);

    return {
      containerFolderId: containerMeta?.id,
      containerWebViewLink: containerMeta?.webViewLink,
      roots,
      rootLinks,
      subfolders,
      summary,
      provisionedAt: new Date().toISOString(),
    };
  }

  /**
   * Headless 24/7 Service Account subfolder provisioning using server-side GOOGLE_DRIVE_*_ID roots.
   */
  public async bootstrapServiceAccountHierarchy(
    storeIds: string[]
  ): Promise<ProvisionedDriveHierarchy> {
    const drive = this.initClient();
    const roots = getPrivateRootFolderIds();
    if (!drive) {
      throw new Error(
        'Google Drive Service Account is not configured on the server. Sign in with Google instead.'
      );
    }

    const plan = buildDriveSubfolderPlan(storeIds, { includeAccountsSubfolders: true });
    const subfolders: ProvisionedSubfolderResult[] = [];
    const rootLinks = {
      AppStorage: buildDriveFolderUrl(roots.AppStorage),
      Logs: buildDriveFolderUrl(roots.Logs),
      UserData: buildDriveFolderUrl(roots.UserData),
      Backups: buildDriveFolderUrl(roots.Backups),
      Accounts: buildDriveFolderUrl(roots.Accounts),
    };

    for (const item of plan.subfolders) {
      const parentId = roots[item.rootCategory];
      if (!parentId) continue;
      const folderId = await this.ensureBotSubfolder(item.rootCategory, item.folderName);
      if (folderId) {
        subfolders.push({
          rootCategory: item.rootCategory,
          folderName: item.folderName,
          displayPath: item.displayPath,
          folderId,
          webViewLink: buildDriveFolderUrl(folderId),
          created: true,
        });
      }
    }

    return {
      roots,
      rootLinks,
      subfolders,
      summary: summarizeProvisionedResults(subfolders),
      provisionedAt: new Date().toISOString(),
    };
  }

  /**
   * Moves an existing Google Drive folder (e.g. legacy tsnchatbot folder 1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB)
   * into a target parent folder (e.g. AppProgram 1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT) via Drive API v3
   * addParents / removeParents, preserving all nested files and subfolders.
   */
  public async moveFolderIntoParent(params: {
    sourceFolderId: string;
    destinationParentId: string;
    newFolderName?: string;
    oauthAccessToken?: string;
  }): Promise<MoveDriveFolderResult> {
    const validation = validateDriveFolderMoveInput({
      sourceFolderId: params.sourceFolderId,
      destinationParentId: params.destinationParentId,
      newFolderName: params.newFolderName,
    });
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid Google Drive folder move request.');
    }

    const { sourceFolderId, destinationParentId, newFolderName, autoNormalizedDestination } =
      validation;

    if (!isValidDriveItemId(sourceFolderId) || !isValidDriveItemId(destinationParentId)) {
      throw new Error('Source or destination Google Drive folder ID format is invalid.');
    }

    // Path A: Signed-in User OAuth Bearer Token
    if (params.oauthAccessToken) {
      const token = params.oauthAccessToken;
      const [sourceRes, verifiedDest] = await Promise.all([
        fetch(
          `${DRIVE_API_BASE}/files/${encodeURIComponent(sourceFolderId)}?fields=id,name,mimeType,parents,trashed,webViewLink&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } }
        ),
        verifyOAuthFolderById(token, destinationParentId),
      ]);

      if (!sourceRes.ok) {
        const errText = await sourceRes.text();
        if (sourceRes.status === 404) {
          throw new Error(
            `Source Google Drive folder "${sourceFolderId}" was not found or your Google account does not have access to it.`
          );
        }
        throw new Error(`Failed to inspect source Drive folder (${sourceRes.status}): ${errText}`);
      }

      const sourceMeta = (await sourceRes.json()) as {
        id?: string;
        name?: string;
        mimeType?: string;
        parents?: string[];
        trashed?: boolean;
        webViewLink?: string;
      };

      if (sourceMeta.trashed) {
        throw new Error(`Source folder "${sourceMeta.name ?? sourceFolderId}" is in Trash.`);
      }
      if (sourceMeta.mimeType !== 'application/vnd.google-apps.folder') {
        throw new Error(
          `Source ID "${sourceFolderId}" is not a Google Drive folder (${sourceMeta.mimeType ?? 'unknown'}).`
        );
      }

      const previousParents = Array.isArray(sourceMeta.parents) ? sourceMeta.parents : [];
      const parentsToRemove = previousParents.filter((p) => p !== verifiedDest.id);
      const alreadyInside =
        previousParents.includes(verifiedDest.id) &&
        parentsToRemove.length === 0 &&
        (!newFolderName || newFolderName === sourceMeta.name);

      if (alreadyInside) {
        return {
          movedFolder: {
            id: sourceMeta.id || sourceFolderId,
            name: sourceMeta.name || sourceFolderId,
            webViewLink: sourceMeta.webViewLink || buildDriveFolderUrl(sourceFolderId),
            previousParents,
            parents: previousParents,
          },
          destinationFolder: verifiedDest,
          alreadyInDestination: true,
          autoNormalizedDestination: Boolean(autoNormalizedDestination),
          movedAt: new Date().toISOString(),
        };
      }

      const query = new URLSearchParams({
        fields: 'id,name,parents,webViewLink',
        supportsAllDrives: 'true',
      });
      if (!previousParents.includes(verifiedDest.id)) {
        query.set('addParents', verifiedDest.id);
      }
      if (parentsToRemove.length > 0) {
        query.set('removeParents', parentsToRemove.join(','));
      }

      const patchRes = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(sourceFolderId)}?${query.toString()}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(newFolderName ? { name: newFolderName } : {}),
        }
      );

      if (!patchRes.ok) {
        const errText = await patchRes.text();
        throw new Error(`Google Drive folder move failed (${patchRes.status}): ${errText}`);
      }

      const updated = (await patchRes.json()) as {
        id?: string;
        name?: string;
        parents?: string[];
        webViewLink?: string;
      };

      return {
        movedFolder: {
          id: updated.id || sourceFolderId,
          name: updated.name || newFolderName || sourceMeta.name || sourceFolderId,
          webViewLink: updated.webViewLink || buildDriveFolderUrl(sourceFolderId),
          previousParents,
          parents: Array.isArray(updated.parents) ? updated.parents : [verifiedDest.id],
        },
        destinationFolder: verifiedDest,
        alreadyInDestination: false,
        autoNormalizedDestination: Boolean(autoNormalizedDestination),
        movedAt: new Date().toISOString(),
      };
    }

    // Path B: Server-side Service Account
    const drive = this.initClient();
    if (!drive) {
      throw new Error(
        'Sign in with Google first (or configure GOOGLE_SERVICE_ACCOUNT_JSON on the server) to move folders inside your Google Drive.'
      );
    }

    const [sourceRes, destRes] = await Promise.all([
      drive.files.get({
        fileId: sourceFolderId,
        fields: 'id, name, mimeType, parents, trashed, webViewLink',
        supportsAllDrives: true,
      }),
      drive.files.get({
        fileId: destinationParentId,
        fields: 'id, name, mimeType, trashed, webViewLink',
        supportsAllDrives: true,
      }),
    ]);

    const sourceMeta = sourceRes.data;
    const destMeta = destRes.data;
    if (sourceMeta.trashed) {
      throw new Error(`Source folder "${sourceMeta.name ?? sourceFolderId}" is in Trash.`);
    }
    if (sourceMeta.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error(`Source ID "${sourceFolderId}" is not a Google Drive folder.`);
    }
    if (destMeta.trashed) {
      throw new Error(`Destination folder "${destMeta.name ?? destinationParentId}" is in Trash.`);
    }
    if (destMeta.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error(`Destination ID "${destinationParentId}" is not a Google Drive folder.`);
    }

    const verifiedDest: VerifiedDriveRootMeta = {
      id: destMeta.id || destinationParentId,
      name: destMeta.name || DRIVE_CONTAINER_NAME,
      webViewLink: destMeta.webViewLink || buildDriveFolderUrl(destinationParentId),
      verifiedAt: new Date().toISOString(),
    };

    const previousParents = Array.isArray(sourceMeta.parents) ? sourceMeta.parents : [];
    const parentsToRemove = previousParents.filter((p) => p !== verifiedDest.id);
    const alreadyInside =
      previousParents.includes(verifiedDest.id) &&
      parentsToRemove.length === 0 &&
      (!newFolderName || newFolderName === sourceMeta.name);

    if (alreadyInside) {
      return {
        movedFolder: {
          id: sourceMeta.id || sourceFolderId,
          name: sourceMeta.name || sourceFolderId,
          webViewLink: sourceMeta.webViewLink || buildDriveFolderUrl(sourceFolderId),
          previousParents,
          parents: previousParents,
        },
        destinationFolder: verifiedDest,
        alreadyInDestination: true,
        autoNormalizedDestination: Boolean(autoNormalizedDestination),
        movedAt: new Date().toISOString(),
      };
    }

    const updateRes = await drive.files.update({
      fileId: sourceFolderId,
      addParents: previousParents.includes(verifiedDest.id) ? undefined : verifiedDest.id,
      removeParents: parentsToRemove.length > 0 ? parentsToRemove.join(',') : undefined,
      requestBody: newFolderName ? { name: newFolderName } : undefined,
      fields: 'id, name, parents, webViewLink',
      supportsAllDrives: true,
    });

    const updated = updateRes.data;
    return {
      movedFolder: {
        id: updated.id || sourceFolderId,
        name: updated.name || newFolderName || sourceMeta.name || sourceFolderId,
        webViewLink: updated.webViewLink || buildDriveFolderUrl(sourceFolderId),
        previousParents,
        parents: Array.isArray(updated.parents) ? updated.parents : [verifiedDest.id],
      },
      destinationFolder: verifiedDest,
      alreadyInDestination: false,
      autoNormalizedDestination: Boolean(autoNormalizedDestination),
      movedAt: new Date().toISOString(),
    };
  }

  /**
   * Deletes a specific Drive file when explicitly confirmed by the signed-in user.
   */
  public async deleteDriveFileWithOAuth(accessToken: string, fileId: string): Promise<void> {
    const cleanId = sanitizeFolderId(fileId);
    if (!cleanId) {
      throw new Error('Invalid Google Drive file ID.');
    }
    const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(cleanId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok && res.status !== 204) {
      const errText = await res.text();
      throw new Error(`Google Drive delete failed (${res.status}): ${errText}`);
    }
  }

  /**
   * Dynamically finds or creates a per-bot folder inside the target Drive category folder (Service Account path).
   */
  public async ensureBotSubfolder(
    rootCategory: DriveRootCategory,
    botId: string
  ): Promise<string | null> {
    const drive = this.initClient();
    if (!drive) return null;
    const parentId = await this.resolveServiceAccountCategoryRoot(drive, rootCategory);
    if (!parentId) return null;

    const safeBot = sanitizeSegment(botId, 'bot1').toLowerCase();
    const cacheKey = `${rootCategory}:${safeBot}`;
    const cached = this.botFolderCache.get(cacheKey);
    if (cached) return cached;

    const safeParentId = sanitizeFolderId(parentId);
    if (!safeParentId) return null;
    const escapedName = escapeDriveQueryLiteral(safeBot);
    const listRes = await drive.files.list({
      q: `'${safeParentId}' in parents and name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id, name)',
      spaces: 'drive',
      pageSize: 1,
    });

    const existingId = listRes.data.files?.[0]?.id;
    if (existingId) {
      this.botFolderCache.set(cacheKey, existingId);
      return existingId;
    }

    const createRes = await drive.files.create({
      requestBody: {
        name: safeBot,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      },
      fields: 'id',
    });

    const createdId = createRes.data.id ?? null;
    if (createdId) {
      this.botFolderCache.set(cacheKey, createdId);
    }
    return createdId;
  }

  /**
   * Saves a chat transcript, order record, system log, or store backup:
   * 1. Writes a confined local mirror file on the server.
   * 2. If user OAuth Bearer token + folderId are provided, creates <Root>/<botId>/ and uploads live to Google Drive!
   * 3. Otherwise if Service Account env credentials are configured, uploads via Service Account.
   */
  public async saveArchiveRecord(
    record: DriveArchiveFile,
    options?: {
      oauthAccessToken?: string;
      userRootFolderIds?: Partial<DriveRootFolderMap>;
    }
  ): Promise<{
    syncStatus: 'synced_drive' | 'saved_local_mirror';
    driveFileId?: string;
    driveWebViewLink?: string;
    localRelativePath: string;
  }> {
    const safeCategory = sanitizeSegment(record.rootCategory, 'Logs') as DriveRootCategory;
    const safeBot = sanitizeSegment(record.storeId, 'bot1').toLowerCase();
    const safeFileName = sanitizeArchiveFileName(record.fileName || 'record.json');

    const jsonBody = JSON.stringify(
      {
        meta: {
          fileName: safeFileName,
          folderPath: `${safeCategory}/${safeBot}/`,
          storeId: record.storeId,
          storeName: record.storeName,
          customerId: record.customerId,
          customerName: record.customerName,
          specificIntent: record.intentTag,
          recordType: record.recordType,
          recordId: record.recordId,
          createdAt: record.createdAt,
        },
        payload: record.payload,
      },
      null,
      2
    );

    // 1. Write confined local mirror with strict path traversal boundary check
    const targetDir = path.resolve(LOCAL_MIRROR_ROOT, safeCategory, safeBot);
    const targetFile = path.resolve(targetDir, safeFileName);
    if (
      !targetDir.startsWith(LOCAL_MIRROR_ROOT + path.sep) ||
      !targetFile.startsWith(targetDir + path.sep)
    ) {
      throw new Error('Blocked invalid archive file path outside mirror root.');
    }

    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(targetFile, jsonBody, 'utf8');
    const localRelativePath = `${safeCategory}/${safeBot}/${safeFileName}`;

    // 2. Live upload using signed-in user's Google Drive OAuth token
    if (options?.oauthAccessToken) {
      const suppliedRootId =
        safeCategory === 'AppStorage'
          ? ''
          : sanitizeFolderId(options.userRootFolderIds?.[safeCategory]);
      const suppliedMasterAppStorageId =
        sanitizeFolderId(options.userRootFolderIds?.AppStorage) ||
        getPrivateRootFolderIds().AppStorage;
      let categoryParentId = suppliedRootId;

      if (!categoryParentId && suppliedMasterAppStorageId) {
        const folderName = DRIVE_ROOT_DISPLAY_NAMES[safeCategory];
        categoryParentId = await ensureOAuthFolder(
          options.oauthAccessToken,
          folderName,
          suppliedMasterAppStorageId
        );
      }

      if (!categoryParentId) {
        const containerId = await ensureOAuthFolder(
          options.oauthAccessToken,
          DRIVE_CONTAINER_NAME
        );
        const categoryDisplay = DRIVE_ROOT_DISPLAY_NAMES[safeCategory];
        categoryParentId = await ensureOAuthFolder(
          options.oauthAccessToken,
          categoryDisplay,
          containerId
        );
      }

      const botFolderId = await ensureOAuthFolder(
        options.oauthAccessToken,
        safeBot,
        categoryParentId
      );

      const uploaded = await uploadJsonWithOAuth(
        options.oauthAccessToken,
        botFolderId,
        safeFileName,
        jsonBody
      );

      return {
        syncStatus: 'synced_drive',
        driveFileId: uploaded.id,
        driveWebViewLink: uploaded.webViewLink,
        localRelativePath,
      };
    }

    // 3. Fallback: Service Account live upload (for 24/7 headless Discord workers)
    const drive = this.initClient();
    if (drive) {
      const folderId = await this.ensureBotSubfolder(safeCategory, safeBot);
      if (folderId) {
        const uploadRes = await drive.files.create({
          requestBody: {
            name: safeFileName,
            parents: [folderId],
            mimeType: 'application/json',
          },
          media: {
            mimeType: 'application/json',
            body: Readable.from([jsonBody]),
          },
          fields: 'id, webViewLink',
        });

        return {
          syncStatus: 'synced_drive',
          driveFileId: uploadRes.data.id ?? undefined,
          driveWebViewLink: uploadRes.data.webViewLink ?? undefined,
          localRelativePath,
        };
      }
    }

    return {
      syncStatus: 'saved_local_mirror',
      localRelativePath,
    };
  }
}

export const googleDriveService = new GoogleDriveArchiveService();
