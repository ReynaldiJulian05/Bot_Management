// server.ts
import "dotenv/config";
import express from "express";
import path7 from "node:path";

// server/googleDriveService.ts
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { google } from "googleapis";

// src/utils/driveNaming.ts
var RECORD_TYPE_SUFFIX = {
  order: "101",
  log: "102",
  chat: "103",
  account: "104"
};
function formatDateStamp(date = /* @__PURE__ */ new Date()) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}
function sanitizeSegment(raw, fallback = "unknown") {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9-]+/g, "").slice(0, 40);
  return cleaned.length > 0 ? cleaned : fallback;
}
function buildRecordId(dateStamp, customerId, recordType) {
  const safeDate = sanitizeSegment(dateStamp, formatDateStamp());
  const safeCustomer = sanitizeSegment(customerId, "CUST0000");
  const suffix = RECORD_TYPE_SUFFIX[recordType];
  return `${safeDate}_${safeCustomer}_${suffix}`;
}
function buildAccountArchiveFileName(params) {
  const dateSegment = sanitizeSegment(params.dateStamp ?? formatDateStamp(), formatDateStamp());
  const uidSegment = sanitizeSegment(params.uid, "ACC0001");
  const nameSegment = sanitizeSegment(params.displayName, "User");
  const roleFolder = params.role === "owner" ? "owner" : "users";
  const recordId = buildRecordId(dateSegment, uidSegment, "account");
  const fileName = `Accounts_${dateSegment}_${uidSegment}_${nameSegment}_account-profile_${recordId}.json`;
  return {
    fileName,
    recordId,
    folderPath: `Accounts/${roleFolder}/`
  };
}

// src/utils/rateLimitLogic.ts
var SlidingWindowRateLimiter = class {
  constructor(options) {
    this.buckets = /* @__PURE__ */ new Map();
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests));
    this.windowMs = Math.max(1e3, Math.floor(options.windowMs));
    this.maxTrackedKeys = Math.max(100, Math.floor(options.maxTrackedKeys ?? 5e3));
  }
  check(key, nowMs = Date.now()) {
    const cleanKey = key.trim().toLowerCase() || "anonymous";
    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(cleanKey) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= this.maxRequests) {
      this.buckets.set(cleanKey, active);
      const oldestActive = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1e3, oldestActive + this.windowMs - nowMs);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1e3)
      };
    }
    active.push(nowMs);
    this.buckets.set(cleanKey, active);
    if (this.buckets.size > this.maxTrackedKeys) {
      for (const [k, timestamps] of this.buckets.entries()) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.buckets.delete(k);
        } else {
          this.buckets.set(k, fresh);
        }
        if (this.buckets.size <= this.maxTrackedKeys) break;
      }
    }
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0
    };
  }
  reset(key) {
    if (typeof key === "string") {
      this.buckets.delete(key.trim().toLowerCase());
    } else {
      this.buckets.clear();
    }
  }
};
var VALID_STORE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;
var VALID_DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,120}$/;
function isValidStoreId(raw) {
  return typeof raw === "string" && VALID_STORE_ID_PATTERN.test(raw.trim());
}
function isValidDriveItemId(raw) {
  return typeof raw === "string" && VALID_DRIVE_ID_PATTERN.test(raw.trim());
}
function sanitizeArchiveFileName(raw) {
  const base = raw.replace(/[\\/]+/g, "_").replace(/\.\.+/g, "_").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 140);
  if (!base || base === ".json") {
    return `archive_${Date.now()}.json`;
  }
  return base.toLowerCase().endsWith(".json") ? base : `${base}.json`;
}
function canAccountSyncDriveRecord(params) {
  if (params.status !== "active") {
    return { allowed: false, reason: "Account is suspended." };
  }
  if (params.role === "owner") {
    return { allowed: true };
  }
  const allowedUserCategories = /* @__PURE__ */ new Set(["Logs", "UserData"]);
  if (!allowedUserCategories.has(params.rootCategory)) {
    return {
      allowed: false,
      reason: "Only the Owner/Admin can write to Accounts, Backups, or AppStorage folders."
    };
  }
  if (!isValidStoreId(params.storeId)) {
    return { allowed: false, reason: "Invalid store identifier." };
  }
  const canAccessStore = params.assignedStoreIds.includes("*") || params.assignedStoreIds.includes(params.storeId);
  if (!canAccessStore) {
    return {
      allowed: false,
      reason: "You do not have permission to archive records for this store."
    };
  }
  return { allowed: true };
}

// src/utils/driveFolderId.ts
var DRIVE_CONTAINER_NAME = "AppProgram";
var DEFAULT_APP_PROGRAM_FOLDER_ID = "1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB";
function extractGoogleDriveFolderId(rawInput) {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";
  const folderPathMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{8,128})/);
  if (folderPathMatch?.[1]) {
    return folderPathMatch[1];
  }
  const idQueryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{8,128})/);
  if (idQueryMatch?.[1]) {
    return idQueryMatch[1];
  }
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, "");
  if (cleaned.length < 8 || cleaned.length > 128) return "";
  return cleaned;
}
function validateDriveFolderMoveInput(input) {
  const sourceId = extractGoogleDriveFolderId(input.sourceFolderId ?? "");
  let destId = extractGoogleDriveFolderId(input.destinationParentId ?? "");
  let autoNormalizedDestination = false;
  if (!sourceId) {
    return {
      valid: false,
      sourceFolderId: "",
      destinationParentId: destId,
      error: "Enter a valid source Google Drive folder ID or link to move."
    };
  }
  if (destId && sourceId && destId.length > sourceId.length && destId.endsWith(sourceId)) {
    const stripped = destId.slice(0, destId.length - sourceId.length);
    if (stripped.length >= 8) {
      destId = stripped;
      autoNormalizedDestination = true;
    }
  }
  if (!destId) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: "",
      error: "Enter a valid destination parent Google Drive folder ID or link."
    };
  }
  if (sourceId === destId) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: destId,
      error: "Source folder ID and destination parent folder ID cannot be identical."
    };
  }
  const cleanName = (input.newFolderName ?? "").trim().replace(/[\r\n\t/\\]/g, "");
  if (cleanName.length > 120) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: destId,
      error: "Optional new folder name must be 120 characters or fewer."
    };
  }
  return {
    valid: true,
    sourceFolderId: sourceId,
    destinationParentId: destId,
    newFolderName: cleanName || void 0,
    autoNormalizedDestination
  };
}
function buildMasterDriveEnvSnippet(input) {
  const masterId = extractGoogleDriveFolderId(input.appStorageFolderId) || DEFAULT_APP_PROGRAM_FOLDER_ID;
  const lines = [
    `# Primary Master Google Drive Folder: ${DRIVE_CONTAINER_NAME} (all subfolders auto-arranged inside this library ID)`,
    `GOOGLE_DRIVE_APP_STORAGE_ID="${masterId}"`
  ];
  if (input.derivedFolders) {
    lines.push(
      "",
      `# Auto-arranged child folder IDs inside ${DRIVE_CONTAINER_NAME} (optional \u2014 server resolves these automatically)`,
      `# GOOGLE_DRIVE_SUBFOLDER_APPSTORAGE_ID="${input.derivedFolders.AppStorage ?? ""}"`,
      `# GOOGLE_DRIVE_LOGS_ID="${input.derivedFolders.Logs ?? ""}"`,
      `# GOOGLE_DRIVE_USERDATA_ID="${input.derivedFolders.UserData ?? ""}"`,
      `# GOOGLE_DRIVE_BACKUPS_ID="${input.derivedFolders.Backups ?? ""}"`,
      `# GOOGLE_DRIVE_ACCOUNTS_ID="${input.derivedFolders.Accounts ?? ""}"`,
      `# GOOGLE_DRIVE_NOTIFICATIONS_ID="${input.derivedFolders.Notifications ?? ""}"`
    );
  }
  return lines.join("\n");
}

// src/utils/driveFolderPlan.ts
var DRIVE_ROOT_DISPLAY_NAMES = {
  AppStorage: "AppStorage",
  Logs: "Logs",
  UserData: "UserData",
  Backups: "Backups",
  Accounts: "Accounts"
};
var STORE_SUBFOLDER_ROOTS = [
  "AppStorage",
  "Logs",
  "UserData",
  "Backups"
];
var ACCOUNT_SUBFOLDERS = ["owner", "users"];
function normalizeStoreIdsForDrive(rawStoreIds) {
  const seen = /* @__PURE__ */ new Set();
  const normalized = [];
  for (const raw of rawStoreIds) {
    if (typeof raw !== "string") continue;
    const clean = sanitizeSegment(raw, "").toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    normalized.push(clean);
  }
  return normalized.slice(0, 50);
}
function buildDriveSubfolderPlan(rawStoreIds, options) {
  const includeAccounts = options?.includeAccountsSubfolders ?? true;
  const storeIds = normalizeStoreIdsForDrive(rawStoreIds);
  const rootCategories = includeAccounts ? ["AppStorage", "Logs", "UserData", "Backups", "Accounts"] : ["AppStorage", "Logs", "UserData", "Backups"];
  const subfolders = [];
  for (const storeId of storeIds) {
    for (const rootCategory of STORE_SUBFOLDER_ROOTS) {
      subfolders.push({
        rootCategory,
        folderName: storeId,
        displayPath: `${DRIVE_ROOT_DISPLAY_NAMES[rootCategory]}/${storeId}/`
      });
    }
  }
  if (includeAccounts) {
    for (const accountSub of ACCOUNT_SUBFOLDERS) {
      subfolders.push({
        rootCategory: "Accounts",
        folderName: accountSub,
        displayPath: `Accounts/${accountSub}/`
      });
    }
  }
  return {
    containerName: DRIVE_CONTAINER_NAME,
    rootCategories,
    storeIds,
    subfolders,
    totalFoldersToEnsure: rootCategories.length + subfolders.length
  };
}
function buildDriveFolderUrl(folderId) {
  const cleanId = folderId.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
  return cleanId ? `https://drive.google.com/drive/folders/${cleanId}` : "";
}
function summarizeProvisionedResults(entries) {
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
    existingCount
  };
}

// server/googleDriveService.ts
var LOCAL_MIRROR_ROOT = path.resolve(process.cwd(), "data", "drive-mirror");
var DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
var DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
function getPrivateRootFolderIds() {
  const configuredAppStorage = extractGoogleDriveFolderId(
    process.env.GOOGLE_DRIVE_APP_STORAGE_ID ?? ""
  );
  return {
    AppStorage: configuredAppStorage || DEFAULT_APP_PROGRAM_FOLDER_ID,
    Logs: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_LOGS_ID ?? ""),
    UserData: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_USERDATA_ID ?? ""),
    Backups: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_BACKUPS_ID ?? ""),
    Accounts: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_ACCOUNTS_ID ?? "")
  };
}
function sanitizeFolderId(raw) {
  if (!raw || typeof raw !== "string") return "";
  const extracted = extractGoogleDriveFolderId(raw);
  return isValidDriveItemId(extracted) ? extracted : "";
}
function escapeDriveQueryLiteral(value) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
async function verifyOAuthFolderById(accessToken, folderId) {
  const cleanId = sanitizeFolderId(folderId);
  if (!cleanId) {
    throw new Error("Provide a valid Google Drive App Storage folder ID or Drive folder URL.");
  }
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(cleanId)}?fields=id,name,mimeType,trashed,webViewLink&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` }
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
  const meta = await res.json();
  if (meta.trashed) {
    throw new Error(`Google Drive folder "${meta.name ?? cleanId}" is in the Trash. Restore it first.`);
  }
  if (meta.mimeType !== "application/vnd.google-apps.folder") {
    throw new Error(
      `ID "${cleanId}" points to a file (${meta.mimeType ?? "unknown"}), not a Google Drive folder.`
    );
  }
  return {
    id: meta.id || cleanId,
    name: meta.name || DRIVE_CONTAINER_NAME,
    webViewLink: meta.webViewLink || buildDriveFolderUrl(cleanId),
    verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function ensureOAuthFolderMeta(accessToken, folderName, parentId) {
  const safeParentId = parentId ? sanitizeFolderId(parentId) : "";
  if (parentId && !safeParentId) {
    throw new Error("Invalid Google Drive parent folder ID.");
  }
  const escaped = escapeDriveQueryLiteral(folderName);
  const parentClause = safeParentId ? `'${safeParentId}' in parents and ` : `'root' in parents and `;
  const q = `${parentClause}name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const searchRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` }
    }
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}): ${errText}`);
  }
  const searchData = await searchRes.json();
  if (searchData.files?.[0]?.id) {
    const existing = searchData.files[0];
    return {
      id: existing.id,
      created: false,
      webViewLink: existing.webViewLink || buildDriveFolderUrl(existing.id)
    };
  }
  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id,webViewLink`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      ...parentId ? { parents: [parentId] } : {}
    })
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Google Drive folder creation failed (${createRes.status}): ${errText}`);
  }
  const created = await createRes.json();
  return {
    id: created.id,
    created: true,
    webViewLink: created.webViewLink || buildDriveFolderUrl(created.id)
  };
}
async function ensureOAuthFolder(accessToken, folderName, parentId) {
  const meta = await ensureOAuthFolderMeta(accessToken, folderName, parentId);
  return meta.id;
}
async function uploadJsonWithOAuth(accessToken, parentFolderId, fileName, jsonBody) {
  const boundary = `tsnchatbot_${crypto.randomBytes(12).toString("hex")}`;
  const metadata = JSON.stringify({
    name: fileName,
    parents: [parentFolderId],
    mimeType: "application/json"
  });
  const multipartBody = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/json",
    "",
    jsonBody,
    `--${boundary}--`
  ].join("\r\n");
  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,webViewLink`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    }
  );
  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Google Drive upload failed (${uploadRes.status}): ${errText}`);
  }
  return await uploadRes.json();
}
var GoogleDriveArchiveService = class {
  constructor() {
    this.driveClient = null;
    this.botFolderCache = /* @__PURE__ */ new Map();
    this.derivedRootCache = /* @__PURE__ */ new Map();
    this.initialized = false;
    this.initError = null;
  }
  initClient() {
    if (this.initialized) return this.driveClient;
    this.initialized = true;
    const rawJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? "").trim();
    const keyFilePath = (process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "").trim();
    if (!rawJson && !keyFilePath) {
      this.initError = "Sign in with Google to sync directly to your Drive, or configure GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_APP_STORAGE_ID for headless 24/7 Discord bot workers.";
      return null;
    }
    try {
      const auth = rawJson ? new google.auth.GoogleAuth({
        credentials: JSON.parse(rawJson),
        scopes: ["https://www.googleapis.com/auth/drive"]
      }) : new google.auth.GoogleAuth({
        keyFile: keyFilePath,
        scopes: ["https://www.googleapis.com/auth/drive"]
      });
      this.driveClient = google.drive({ version: "v3", auth });
      this.initError = null;
      return this.driveClient;
    } catch {
      this.initError = "Google Drive Service Account credentials on the server could not be parsed. Verify GOOGLE_SERVICE_ACCOUNT_JSON format.";
      return null;
    }
  }
  getStatus() {
    const client = this.initClient();
    const roots = getPrivateRootFolderIds();
    const hasMasterAppStorage = Boolean(roots.AppStorage);
    const configuredRoots = {
      AppStorage: hasMasterAppStorage,
      Logs: Boolean(roots.Logs) || hasMasterAppStorage,
      UserData: Boolean(roots.UserData) || hasMasterAppStorage,
      Backups: Boolean(roots.Backups) || hasMasterAppStorage,
      Accounts: Boolean(roots.Accounts) || hasMasterAppStorage
    };
    const allRootsConfigured = Object.values(configuredRoots).every(Boolean);
    return {
      serviceAccountConnected: Boolean(client),
      masterAppStorageConfigured: hasMasterAppStorage,
      allRootsConfigured,
      configuredRoots,
      mode: client && allRootsConfigured ? "google_drive_live" : "local_mirror_ready",
      message: client && allRootsConfigured ? "Google Drive Service Account connected and master App Storage root verified." : this.initError ?? "Sign in with Google for live browser Drive sync, or set GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_DRIVE_APP_STORAGE_ID for headless bot workers."
    };
  }
  async ensureServiceAccountChildFolder(drive, parentId, folderName) {
    const cacheKey = `${parentId}:${folderName}`;
    const cached = this.derivedRootCache.get(cacheKey);
    if (cached) {
      return { id: cached, created: false, webViewLink: buildDriveFolderUrl(cached) };
    }
    const safeParentId = sanitizeFolderId(parentId);
    if (!safeParentId) {
      throw new Error("Invalid Google Drive parent folder ID.");
    }
    const escaped = escapeDriveQueryLiteral(folderName);
    const listRes = await drive.files.list({
      q: `'${safeParentId}' in parents and name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id, name, webViewLink)",
      spaces: "drive",
      pageSize: 1
    });
    const existing = listRes.data.files?.[0];
    if (existing?.id) {
      this.derivedRootCache.set(cacheKey, existing.id);
      return {
        id: existing.id,
        created: false,
        webViewLink: existing.webViewLink || buildDriveFolderUrl(existing.id)
      };
    }
    const createRes = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId]
      },
      fields: "id, webViewLink"
    });
    const createdId = createRes.data.id;
    if (!createdId) {
      throw new Error(`Failed to create Drive folder "${folderName}".`);
    }
    this.derivedRootCache.set(cacheKey, createdId);
    return {
      id: createdId,
      created: true,
      webViewLink: createRes.data.webViewLink || buildDriveFolderUrl(createdId)
    };
  }
  /**
   * Returns the server's configured master GOOGLE_DRIVE_APP_STORAGE_ID (strictly for authenticated Owner routes).
   */
  getOwnerMasterAppStorageId() {
    return getPrivateRootFolderIds().AppStorage;
  }
  /**
   * Resolves a category's parent folder ID for Service Account operations:
   * - Uses explicit GOOGLE_DRIVE_<CATEGORY>_ID override if configured
   * - Otherwise auto-resolves/creates the category folder inside master GOOGLE_DRIVE_APP_STORAGE_ID
   */
  async resolveServiceAccountCategoryRoot(drive, rootCategory) {
    const roots = getPrivateRootFolderIds();
    if (rootCategory !== "AppStorage" && roots[rootCategory]) return roots[rootCategory];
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
  async verifyAndArrangeFromAppStorage(params) {
    const masterId = sanitizeFolderId(params.appStorageFolderId) || getPrivateRootFolderIds().AppStorage;
    if (!masterId) {
      throw new Error(
        "Enter your Google Drive App Storage Folder ID (or paste its Drive folder link) first."
      );
    }
    const plan = buildDriveSubfolderPlan(params.storeIds, {
      includeAccountsSubfolders: params.includeAccountsSubfolders ?? true
    });
    if (params.oauthAccessToken) {
      const token = params.oauthAccessToken;
      const verifiedRoot2 = await verifyOAuthFolderById(token, masterId);
      const [
        appStorageMeta2,
        logsMeta2,
        userDataMeta2,
        backupsMeta2,
        accountsMeta2,
        notificationsMeta2,
        envTemplatesMeta2
      ] = await Promise.all([
        ensureOAuthFolderMeta(token, "AppStorage", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "Logs", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "UserData", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "Backups", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "Accounts", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "Notifications", verifiedRoot2.id),
        ensureOAuthFolderMeta(token, "EnvTemplates", verifiedRoot2.id)
      ]);
      const roots2 = {
        AppStorage: verifiedRoot2.id,
        Logs: logsMeta2.id,
        UserData: userDataMeta2.id,
        Backups: backupsMeta2.id,
        Accounts: accountsMeta2.id
      };
      const categoryParents2 = {
        AppStorage: appStorageMeta2.id,
        Logs: logsMeta2.id,
        UserData: userDataMeta2.id,
        Backups: backupsMeta2.id,
        Accounts: accountsMeta2.id
      };
      const rootLinks2 = {
        AppStorage: verifiedRoot2.webViewLink,
        Logs: logsMeta2.webViewLink,
        UserData: userDataMeta2.webViewLink,
        Backups: backupsMeta2.webViewLink,
        Accounts: accountsMeta2.webViewLink
      };
      const subfolders2 = [];
      const batchSize = 4;
      for (let i = 0; i < plan.subfolders.length; i += batchSize) {
        const batch = plan.subfolders.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (item) => {
            const parentId = categoryParents2[item.rootCategory];
            const meta = await ensureOAuthFolderMeta(token, item.folderName, parentId);
            return {
              rootCategory: item.rootCategory,
              folderName: item.folderName,
              displayPath: item.displayPath,
              folderId: meta.id,
              webViewLink: meta.webViewLink,
              created: meta.created
            };
          })
        );
        subfolders2.push(...batchResults);
      }
      const digestsSubMeta2 = await ensureOAuthFolderMeta(
        token,
        "digests",
        notificationsMeta2.id
      );
      const manifestPayload = JSON.stringify(
        {
          note: "Secret-free TSNChatbot Google Drive AppProgram folder map. Never store API keys, Discord tokens, or passwords in Drive.",
          verifiedAt: verifiedRoot2.verifiedAt,
          masterAppProgram: {
            envVar: "GOOGLE_DRIVE_APP_STORAGE_ID",
            libraryFolder: DRIVE_CONTAINER_NAME,
            id: verifiedRoot2.id,
            name: verifiedRoot2.name,
            webViewLink: verifiedRoot2.webViewLink
          },
          categoryFolders: {
            AppStorage: appStorageMeta2.id,
            Logs: logsMeta2.id,
            UserData: userDataMeta2.id,
            Backups: backupsMeta2.id,
            Accounts: accountsMeta2.id,
            Notifications: notificationsMeta2.id,
            NotificationsDigests: digestsSubMeta2.id,
            EnvTemplates: envTemplatesMeta2.id
          },
          subfolders: subfolders2.map((s) => ({
            path: s.displayPath,
            folderId: s.folderId
          }))
        },
        null,
        2
      );
      const manifestUpload = await uploadJsonWithOAuth(
        token,
        envTemplatesMeta2.id,
        `folder-map-manifest-${verifiedRoot2.verifiedAt.slice(0, 10)}.json`,
        manifestPayload
      ).catch(() => null);
      const summary2 = summarizeProvisionedResults([
        appStorageMeta2,
        logsMeta2,
        userDataMeta2,
        backupsMeta2,
        accountsMeta2,
        notificationsMeta2,
        envTemplatesMeta2,
        digestsSubMeta2,
        ...subfolders2
      ]);
      const hierarchy = {
        containerFolderId: verifiedRoot2.id,
        containerWebViewLink: verifiedRoot2.webViewLink,
        roots: roots2,
        rootLinks: rootLinks2,
        subfolders: subfolders2,
        summary: summary2,
        provisionedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      return {
        verifiedRoot: verifiedRoot2,
        folders: roots2,
        extraFolders: {
          AppStorage: appStorageMeta2.id,
          AppStorageLink: appStorageMeta2.webViewLink,
          Notifications: notificationsMeta2.id,
          NotificationsLink: notificationsMeta2.webViewLink,
          EnvTemplates: envTemplatesMeta2.id,
          EnvTemplatesLink: envTemplatesMeta2.webViewLink,
          manifestFileId: manifestUpload?.id,
          manifestWebViewLink: manifestUpload?.webViewLink
        },
        hierarchy,
        envSnippet: buildMasterDriveEnvSnippet({
          appStorageFolderId: verifiedRoot2.id,
          derivedFolders: {
            AppStorage: appStorageMeta2.id,
            Logs: logsMeta2.id,
            UserData: userDataMeta2.id,
            Backups: backupsMeta2.id,
            Accounts: accountsMeta2.id,
            Notifications: notificationsMeta2.id
          }
        })
      };
    }
    const drive = this.initClient();
    if (!drive) {
      throw new Error(
        "Sign in with Google first (or configure GOOGLE_SERVICE_ACCOUNT_JSON on the server) to verify and arrange folders inside your App Storage folder."
      );
    }
    const metaRes = await drive.files.get({
      fileId: masterId,
      fields: "id, name, mimeType, trashed, webViewLink",
      supportsAllDrives: true
    });
    const fileMeta = metaRes.data;
    if (fileMeta.trashed) {
      throw new Error(`Google Drive folder "${fileMeta.name ?? masterId}" is in Trash.`);
    }
    if (fileMeta.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error(`ID "${masterId}" is not a Google Drive folder.`);
    }
    const verifiedRoot = {
      id: fileMeta.id || masterId,
      name: fileMeta.name || DRIVE_CONTAINER_NAME,
      webViewLink: fileMeta.webViewLink || buildDriveFolderUrl(masterId),
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const [
      appStorageMeta,
      logsMeta,
      userDataMeta,
      backupsMeta,
      accountsMeta,
      notificationsMeta,
      envTemplatesMeta
    ] = await Promise.all([
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "AppStorage"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "Logs"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "UserData"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "Backups"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "Accounts"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "Notifications"),
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "EnvTemplates")
    ]);
    const roots = {
      AppStorage: verifiedRoot.id,
      Logs: logsMeta.id,
      UserData: userDataMeta.id,
      Backups: backupsMeta.id,
      Accounts: accountsMeta.id
    };
    const categoryParents = {
      AppStorage: appStorageMeta.id,
      Logs: logsMeta.id,
      UserData: userDataMeta.id,
      Backups: backupsMeta.id,
      Accounts: accountsMeta.id
    };
    const rootLinks = {
      AppStorage: verifiedRoot.webViewLink,
      Logs: logsMeta.webViewLink,
      UserData: userDataMeta.webViewLink,
      Backups: backupsMeta.webViewLink,
      Accounts: accountsMeta.webViewLink
    };
    const subfolders = [];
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
        created: meta.created
      });
    }
    const digestsSubMeta = await this.ensureServiceAccountChildFolder(
      drive,
      notificationsMeta.id,
      "digests"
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
      ...subfolders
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
        EnvTemplatesLink: envTemplatesMeta.webViewLink
      },
      hierarchy: {
        containerFolderId: verifiedRoot.id,
        containerWebViewLink: verifiedRoot.webViewLink,
        roots,
        rootLinks,
        subfolders,
        summary,
        provisionedAt: (/* @__PURE__ */ new Date()).toISOString()
      },
      envSnippet: buildMasterDriveEnvSnippet({
        appStorageFolderId: verifiedRoot.id,
        derivedFolders: {
          AppStorage: appStorageMeta.id,
          Logs: logsMeta.id,
          UserData: userDataMeta.id,
          Backups: backupsMeta.id,
          Accounts: accountsMeta.id,
          Notifications: notificationsMeta.id
        }
      })
    };
  }
  /**
   * Creates or finds the 5 root category folders inside the signed-in user's Google Drive:
   * AppProgram / (AppStorage, Logs, UserData, Backups, Accounts)
   */
  async bootstrapUserDriveFolders(accessToken) {
    const parentRootId = await ensureOAuthFolder(accessToken, DRIVE_CONTAINER_NAME);
    const [AppStorage, Logs, UserData, Backups, Accounts] = await Promise.all([
      ensureOAuthFolder(accessToken, "AppStorage", parentRootId),
      ensureOAuthFolder(accessToken, "Logs", parentRootId),
      ensureOAuthFolder(accessToken, "UserData", parentRootId),
      ensureOAuthFolder(accessToken, "Backups", parentRootId),
      ensureOAuthFolder(accessToken, "Accounts", parentRootId)
    ]);
    return { AppStorage, Logs, UserData, Backups, Accounts };
  }
  /**
   * Automatically provisions the complete Google Drive folder + subfolder tree for the signed-in user:
   * - Respects any user-supplied existing root folder IDs; creates missing roots inside AppProgram
   * - Creates every per-store bot subfolder (bot1, bot2, ..., botN) inside AppStorage, Logs, UserData, Backups
   * - Creates Accounts/owner and Accounts/users subfolders
   */
  async bootstrapFullDriveHierarchy(accessToken, params) {
    const plan = buildDriveSubfolderPlan(params.storeIds, {
      includeAccountsSubfolders: params.includeAccountsSubfolders ?? true
    });
    const supplied = params.existingRootFolderIds ?? {};
    const allRoots = [
      "AppStorage",
      "Logs",
      "UserData",
      "Backups",
      "Accounts"
    ];
    const needsContainer = allRoots.some((cat) => !sanitizeFolderId(supplied[cat]));
    const containerMeta = needsContainer ? await ensureOAuthFolderMeta(accessToken, plan.containerName) : null;
    const roots = {};
    const rootLinks = {};
    const rootCreations = [];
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
          containerMeta.id
        );
        roots[category] = meta.id;
        rootLinks[category] = meta.webViewLink;
        rootCreations.push({ created: meta.created });
      }
    }
    const subfolders = [];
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
            created: meta.created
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
      provisionedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  /**
   * Headless 24/7 Service Account subfolder provisioning using server-side GOOGLE_DRIVE_*_ID roots.
   */
  async bootstrapServiceAccountHierarchy(storeIds) {
    const drive = this.initClient();
    const roots = getPrivateRootFolderIds();
    if (!drive) {
      throw new Error(
        "Google Drive Service Account is not configured on the server. Sign in with Google instead."
      );
    }
    const plan = buildDriveSubfolderPlan(storeIds, { includeAccountsSubfolders: true });
    const subfolders = [];
    const rootLinks = {
      AppStorage: buildDriveFolderUrl(roots.AppStorage),
      Logs: buildDriveFolderUrl(roots.Logs),
      UserData: buildDriveFolderUrl(roots.UserData),
      Backups: buildDriveFolderUrl(roots.Backups),
      Accounts: buildDriveFolderUrl(roots.Accounts)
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
          created: true
        });
      }
    }
    return {
      roots,
      rootLinks,
      subfolders,
      summary: summarizeProvisionedResults(subfolders),
      provisionedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  /**
   * Moves an existing Google Drive folder (e.g. legacy tsnchatbot folder 1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB)
   * into a target parent folder (e.g. AppProgram 1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT) via Drive API v3
   * addParents / removeParents, preserving all nested files and subfolders.
   */
  async moveFolderIntoParent(params) {
    const validation = validateDriveFolderMoveInput({
      sourceFolderId: params.sourceFolderId,
      destinationParentId: params.destinationParentId,
      newFolderName: params.newFolderName
    });
    if (!validation.valid) {
      throw new Error(validation.error || "Invalid Google Drive folder move request.");
    }
    const { sourceFolderId, destinationParentId, newFolderName, autoNormalizedDestination } = validation;
    if (!isValidDriveItemId(sourceFolderId) || !isValidDriveItemId(destinationParentId)) {
      throw new Error("Source or destination Google Drive folder ID format is invalid.");
    }
    if (params.oauthAccessToken) {
      const token = params.oauthAccessToken;
      const [sourceRes2, verifiedDest2] = await Promise.all([
        fetch(
          `${DRIVE_API_BASE}/files/${encodeURIComponent(sourceFolderId)}?fields=id,name,mimeType,parents,trashed,webViewLink&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } }
        ),
        verifyOAuthFolderById(token, destinationParentId)
      ]);
      if (!sourceRes2.ok) {
        const errText = await sourceRes2.text();
        if (sourceRes2.status === 404) {
          throw new Error(
            `Source Google Drive folder "${sourceFolderId}" was not found or your Google account does not have access to it.`
          );
        }
        throw new Error(`Failed to inspect source Drive folder (${sourceRes2.status}): ${errText}`);
      }
      const sourceMeta2 = await sourceRes2.json();
      if (sourceMeta2.trashed) {
        throw new Error(`Source folder "${sourceMeta2.name ?? sourceFolderId}" is in Trash.`);
      }
      if (sourceMeta2.mimeType !== "application/vnd.google-apps.folder") {
        throw new Error(
          `Source ID "${sourceFolderId}" is not a Google Drive folder (${sourceMeta2.mimeType ?? "unknown"}).`
        );
      }
      const previousParents2 = Array.isArray(sourceMeta2.parents) ? sourceMeta2.parents : [];
      const parentsToRemove2 = previousParents2.filter((p) => p !== verifiedDest2.id);
      const alreadyInside2 = previousParents2.includes(verifiedDest2.id) && parentsToRemove2.length === 0 && (!newFolderName || newFolderName === sourceMeta2.name);
      if (alreadyInside2) {
        return {
          movedFolder: {
            id: sourceMeta2.id || sourceFolderId,
            name: sourceMeta2.name || sourceFolderId,
            webViewLink: sourceMeta2.webViewLink || buildDriveFolderUrl(sourceFolderId),
            previousParents: previousParents2,
            parents: previousParents2
          },
          destinationFolder: verifiedDest2,
          alreadyInDestination: true,
          autoNormalizedDestination: Boolean(autoNormalizedDestination),
          movedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
      }
      const query = new URLSearchParams({
        fields: "id,name,parents,webViewLink",
        supportsAllDrives: "true"
      });
      if (!previousParents2.includes(verifiedDest2.id)) {
        query.set("addParents", verifiedDest2.id);
      }
      if (parentsToRemove2.length > 0) {
        query.set("removeParents", parentsToRemove2.join(","));
      }
      const patchRes = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(sourceFolderId)}?${query.toString()}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(newFolderName ? { name: newFolderName } : {})
        }
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        throw new Error(`Google Drive folder move failed (${patchRes.status}): ${errText}`);
      }
      const updated2 = await patchRes.json();
      return {
        movedFolder: {
          id: updated2.id || sourceFolderId,
          name: updated2.name || newFolderName || sourceMeta2.name || sourceFolderId,
          webViewLink: updated2.webViewLink || buildDriveFolderUrl(sourceFolderId),
          previousParents: previousParents2,
          parents: Array.isArray(updated2.parents) ? updated2.parents : [verifiedDest2.id]
        },
        destinationFolder: verifiedDest2,
        alreadyInDestination: false,
        autoNormalizedDestination: Boolean(autoNormalizedDestination),
        movedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const drive = this.initClient();
    if (!drive) {
      throw new Error(
        "Sign in with Google first (or configure GOOGLE_SERVICE_ACCOUNT_JSON on the server) to move folders inside your Google Drive."
      );
    }
    const [sourceRes, destRes] = await Promise.all([
      drive.files.get({
        fileId: sourceFolderId,
        fields: "id, name, mimeType, parents, trashed, webViewLink",
        supportsAllDrives: true
      }),
      drive.files.get({
        fileId: destinationParentId,
        fields: "id, name, mimeType, trashed, webViewLink",
        supportsAllDrives: true
      })
    ]);
    const sourceMeta = sourceRes.data;
    const destMeta = destRes.data;
    if (sourceMeta.trashed) {
      throw new Error(`Source folder "${sourceMeta.name ?? sourceFolderId}" is in Trash.`);
    }
    if (sourceMeta.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error(`Source ID "${sourceFolderId}" is not a Google Drive folder.`);
    }
    if (destMeta.trashed) {
      throw new Error(`Destination folder "${destMeta.name ?? destinationParentId}" is in Trash.`);
    }
    if (destMeta.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error(`Destination ID "${destinationParentId}" is not a Google Drive folder.`);
    }
    const verifiedDest = {
      id: destMeta.id || destinationParentId,
      name: destMeta.name || DRIVE_CONTAINER_NAME,
      webViewLink: destMeta.webViewLink || buildDriveFolderUrl(destinationParentId),
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const previousParents = Array.isArray(sourceMeta.parents) ? sourceMeta.parents : [];
    const parentsToRemove = previousParents.filter((p) => p !== verifiedDest.id);
    const alreadyInside = previousParents.includes(verifiedDest.id) && parentsToRemove.length === 0 && (!newFolderName || newFolderName === sourceMeta.name);
    if (alreadyInside) {
      return {
        movedFolder: {
          id: sourceMeta.id || sourceFolderId,
          name: sourceMeta.name || sourceFolderId,
          webViewLink: sourceMeta.webViewLink || buildDriveFolderUrl(sourceFolderId),
          previousParents,
          parents: previousParents
        },
        destinationFolder: verifiedDest,
        alreadyInDestination: true,
        autoNormalizedDestination: Boolean(autoNormalizedDestination),
        movedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const updateRes = await drive.files.update({
      fileId: sourceFolderId,
      addParents: previousParents.includes(verifiedDest.id) ? void 0 : verifiedDest.id,
      removeParents: parentsToRemove.length > 0 ? parentsToRemove.join(",") : void 0,
      requestBody: newFolderName ? { name: newFolderName } : void 0,
      fields: "id, name, parents, webViewLink",
      supportsAllDrives: true
    });
    const updated = updateRes.data;
    return {
      movedFolder: {
        id: updated.id || sourceFolderId,
        name: updated.name || newFolderName || sourceMeta.name || sourceFolderId,
        webViewLink: updated.webViewLink || buildDriveFolderUrl(sourceFolderId),
        previousParents,
        parents: Array.isArray(updated.parents) ? updated.parents : [verifiedDest.id]
      },
      destinationFolder: verifiedDest,
      alreadyInDestination: false,
      autoNormalizedDestination: Boolean(autoNormalizedDestination),
      movedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  /**
   * Deletes a specific Drive file when explicitly confirmed by the signed-in user.
   */
  async deleteDriveFileWithOAuth(accessToken, fileId) {
    const cleanId = sanitizeFolderId(fileId);
    if (!cleanId) {
      throw new Error("Invalid Google Drive file ID.");
    }
    const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(cleanId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok && res.status !== 204) {
      const errText = await res.text();
      throw new Error(`Google Drive delete failed (${res.status}): ${errText}`);
    }
  }
  /**
   * Dynamically finds or creates a per-bot folder inside the target Drive category folder (Service Account path).
   */
  async ensureBotSubfolder(rootCategory, botId) {
    const drive = this.initClient();
    if (!drive) return null;
    const parentId = await this.resolveServiceAccountCategoryRoot(drive, rootCategory);
    if (!parentId) return null;
    const safeBot = sanitizeSegment(botId, "bot1").toLowerCase();
    const cacheKey = `${rootCategory}:${safeBot}`;
    const cached = this.botFolderCache.get(cacheKey);
    if (cached) return cached;
    const safeParentId = sanitizeFolderId(parentId);
    if (!safeParentId) return null;
    const escapedName = escapeDriveQueryLiteral(safeBot);
    const listRes = await drive.files.list({
      q: `'${safeParentId}' in parents and name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id, name)",
      spaces: "drive",
      pageSize: 1
    });
    const existingId = listRes.data.files?.[0]?.id;
    if (existingId) {
      this.botFolderCache.set(cacheKey, existingId);
      return existingId;
    }
    const createRes = await drive.files.create({
      requestBody: {
        name: safeBot,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId]
      },
      fields: "id"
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
  async saveArchiveRecord(record, options) {
    const safeCategory = sanitizeSegment(record.rootCategory, "Logs");
    const safeBot = sanitizeSegment(record.storeId, "bot1").toLowerCase();
    const safeFileName = sanitizeArchiveFileName(record.fileName || "record.json");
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
          createdAt: record.createdAt
        },
        payload: record.payload
      },
      null,
      2
    );
    const targetDir = path.resolve(LOCAL_MIRROR_ROOT, safeCategory, safeBot);
    const targetFile = path.resolve(targetDir, safeFileName);
    if (!targetDir.startsWith(LOCAL_MIRROR_ROOT + path.sep) || !targetFile.startsWith(targetDir + path.sep)) {
      throw new Error("Blocked invalid archive file path outside mirror root.");
    }
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(targetFile, jsonBody, "utf8");
    const localRelativePath = `${safeCategory}/${safeBot}/${safeFileName}`;
    if (options?.oauthAccessToken) {
      const suppliedRootId = safeCategory === "AppStorage" ? "" : sanitizeFolderId(options.userRootFolderIds?.[safeCategory]);
      const suppliedMasterAppStorageId = sanitizeFolderId(options.userRootFolderIds?.AppStorage) || getPrivateRootFolderIds().AppStorage;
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
        syncStatus: "synced_drive",
        driveFileId: uploaded.id,
        driveWebViewLink: uploaded.webViewLink,
        localRelativePath
      };
    }
    const drive = this.initClient();
    if (drive) {
      const folderId = await this.ensureBotSubfolder(safeCategory, safeBot);
      if (folderId) {
        const uploadRes = await drive.files.create({
          requestBody: {
            name: safeFileName,
            parents: [folderId],
            mimeType: "application/json"
          },
          media: {
            mimeType: "application/json",
            body: Readable.from([jsonBody])
          },
          fields: "id, webViewLink"
        });
        return {
          syncStatus: "synced_drive",
          driveFileId: uploadRes.data.id ?? void 0,
          driveWebViewLink: uploadRes.data.webViewLink ?? void 0,
          localRelativePath
        };
      }
    }
    return {
      syncStatus: "saved_local_mirror",
      localRelativePath
    };
  }
};
var googleDriveService = new GoogleDriveArchiveService();

// server/multiTenantManager.ts
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";

// src/utils/serviceStatusLogic.ts
function classifyBotPingOutcome(params) {
  if (params.networkError || params.httpStatus === 0) {
    return {
      connectivity: "unreachable",
      discordApiReachable: false,
      message: params.networkError || "Unable to reach Discord API v10 within timeout."
    };
  }
  if (params.hasVaultToken) {
    if (params.httpStatus === 200) {
      if (params.storeStatus === "maintenance" || params.storeStatus === "offline") {
        return {
          connectivity: "paused",
          discordApiReachable: true,
          message: `Token verified (${params.verifiedBotTag ?? "Discord Bot"}), but tenant is set to ${params.storeStatus}.`
        };
      }
      return {
        connectivity: "authenticated",
        discordApiReachable: true,
        message: `Live token authenticated via Discord API v10 as ${params.verifiedBotTag ?? "Discord Bot"}.`
      };
    }
    if (params.httpStatus === 401) {
      return {
        connectivity: "token_invalid",
        discordApiReachable: true,
        message: "Discord API v10 rejected the saved bot token (HTTP 401). Rotate token in Discord Setup."
      };
    }
    return {
      connectivity: "unreachable",
      discordApiReachable: false,
      message: `Discord API returned HTTP ${params.httpStatus} during bot verification.`
    };
  }
  if (params.httpStatus >= 200 && params.httpStatus < 300) {
    const gw = params.gatewayUrl || "wss://gateway.discord.gg";
    if (params.storeStatus === "maintenance" || params.storeStatus === "offline") {
      return {
        connectivity: "paused",
        discordApiReachable: true,
        message: `Discord Gateway (${gw}) reachable \xB7 Tenant currently in ${params.storeStatus}.`
      };
    }
    if (!params.tokenConfiguredFlag || params.storeStatus === "degraded") {
      return {
        connectivity: "token_missing",
        discordApiReachable: true,
        message: `Discord Gateway (${gw}) reachable \xB7 Save bot token in Discord Setup to authenticate.`
      };
    }
    return {
      connectivity: "gateway_reachable",
      discordApiReachable: true,
      message: `Discord Gateway (${gw}) reachable \xB7 Save live token in Discord Setup for @me auth.`
    };
  }
  return {
    connectivity: "unreachable",
    discordApiReachable: false,
    message: `Discord Gateway returned HTTP ${params.httpStatus}.`
  };
}

// src/utils/discordActivitySyncLogic.ts
function resolveDiscordPresenceStatus(params) {
  if (params.storeStatus !== "online") {
    return params.storeStatus === "maintenance" ? "idle" : "offline";
  }
  switch (params.connectionStatus) {
    case "authenticated":
    case "gateway_reachable":
      return "online";
    case "token_missing":
    case "paused":
      return "idle";
    case "token_invalid":
    case "unreachable":
      return "offline";
  }
}
function computeWorkspaceMessageCount(params) {
  const chats = Math.max(0, Math.floor(params.activeChatsToday || 0));
  const archived = Math.max(0, Math.floor(params.archivedChatCount || 0));
  const webhooks = Math.max(0, Math.floor(params.deliveredWebhookCount || 0));
  const tracked = Math.max(0, Math.floor(params.serverTrackedMessages || 0));
  return chats + archived + webhooks + tracked;
}
function summarizeDiscordActivitySync(entries) {
  let connectedBots = 0;
  let totalGuildsConnected = 0;
  let totalServerPresenceOnline = 0;
  let totalServerMembers = 0;
  let totalMessagesCount = 0;
  for (const entry of entries) {
    if (entry.discordApiReachable && entry.connectionStatus !== "token_invalid") {
      connectedBots += 1;
    }
    totalGuildsConnected += Math.max(0, entry.guildCount);
    totalServerPresenceOnline += Math.max(0, entry.onlinePresenceCount);
    totalServerMembers += Math.max(0, entry.totalMembersCount);
    totalMessagesCount += Math.max(0, entry.totalMessageCount);
  }
  return {
    totalActiveBots: entries.length,
    connectedBots,
    totalGuildsConnected,
    totalServerPresenceOnline,
    totalServerMembers,
    totalMessagesCount
  };
}

// server/multiTenantManager.ts
var VAULT_DIR = path2.resolve(process.cwd(), "data", "vault");
var MASTER_KEY_FILE = path2.join(VAULT_DIR, ".token-master.key");
var VAULT_STORE_FILE = path2.join(VAULT_DIR, "bot-tokens.enc.json");
var HEX_64_PATTERN = /^[0-9a-fA-F]{64}$/;
function resolveOrProvisionVaultKey() {
  const rawEnv = (process.env.TOKEN_ENCRYPTION_KEY ?? "").trim();
  if (HEX_64_PATTERN.test(rawEnv)) {
    return {
      key: Buffer.from(rawEnv, "hex"),
      source: "env",
      ignoredInvalidEnvKey: false
    };
  }
  const ignoredInvalidEnvKey = rawEnv.length > 0;
  if (ignoredInvalidEnvKey) {
    console.warn(
      "[TSNChatbot Vault] Ignoring invalid TOKEN_ENCRYPTION_KEY format (must be 64 hex chars). Using auto-managed AES-256-GCM key instead."
    );
  }
  try {
    fs2.mkdirSync(VAULT_DIR, { recursive: true, mode: 448 });
    if (fs2.existsSync(MASTER_KEY_FILE)) {
      const existingHex = fs2.readFileSync(MASTER_KEY_FILE, "utf8").trim();
      if (HEX_64_PATTERN.test(existingHex)) {
        return {
          key: Buffer.from(existingHex, "hex"),
          source: "auto_managed_vault",
          ignoredInvalidEnvKey
        };
      }
    }
    const generated = crypto2.randomBytes(32);
    fs2.writeFileSync(MASTER_KEY_FILE, generated.toString("hex") + "\n", {
      encoding: "utf8",
      mode: 384
    });
    return {
      key: generated,
      source: "auto_managed_vault",
      ignoredInvalidEnvKey
    };
  } catch {
    return {
      key: crypto2.randomBytes(32),
      source: "ephemeral_memory",
      ignoredInvalidEnvKey
    };
  }
}
var VAULT_KEY_STATE = resolveOrProvisionVaultKey();
var ENCRYPTION_KEY = VAULT_KEY_STATE.key;
function loadEncryptedTokenVault() {
  const map = /* @__PURE__ */ new Map();
  try {
    if (!fs2.existsSync(VAULT_STORE_FILE)) return map;
    const raw = fs2.readFileSync(VAULT_STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      for (const [storeId, entry] of Object.entries(parsed)) {
        if (entry && entry.ivHex && entry.authTagHex && entry.cipherHex) {
          map.set(storeId, entry);
        }
      }
    }
  } catch {
  }
  return map;
}
function persistEncryptedTokenVault(vault) {
  try {
    fs2.mkdirSync(VAULT_DIR, { recursive: true, mode: 448 });
    const obj = {};
    for (const [storeId, entry] of vault.entries()) {
      obj[storeId] = entry;
    }
    fs2.writeFileSync(VAULT_STORE_FILE, JSON.stringify(obj, null, 2), {
      encoding: "utf8",
      mode: 384
    });
  } catch {
  }
}
var encryptedTokenVault = loadEncryptedTokenVault();
function getTokenVaultHealth() {
  return {
    keySource: VAULT_KEY_STATE.source,
    ignoredInvalidEnvKey: VAULT_KEY_STATE.ignoredInvalidEnvKey,
    storedBotsCount: encryptedTokenVault.size
  };
}
function encryptAndStoreBotToken(storeId, rawToken) {
  const cleanToken = rawToken.trim();
  if (cleanToken.length < 24 || cleanToken.length > 200) {
    throw new Error("Discord bot token must be between 24 and 200 characters.");
  }
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(cleanToken, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const fingerprint = `${cleanToken.slice(0, 4)}...${cleanToken.slice(-4)}`;
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  encryptedTokenVault.set(storeId, {
    storeId,
    ivHex: iv.toString("hex"),
    authTagHex: authTag.toString("hex"),
    cipherHex: encrypted.toString("hex"),
    fingerprint,
    updatedAt
  });
  persistEncryptedTokenVault(encryptedTokenVault);
  return { fingerprint, updatedAt };
}
function getTokenVaultStatus(storeId) {
  const entry = encryptedTokenVault.get(storeId);
  if (!entry) {
    return { configured: false, fingerprint: "Not set" };
  }
  return {
    configured: true,
    fingerprint: entry.fingerprint,
    updatedAt: entry.updatedAt
  };
}
function decryptStoredBotToken(storeId) {
  const entry = encryptedTokenVault.get(storeId);
  if (!entry) return null;
  try {
    const decipher = crypto2.createDecipheriv(
      "aes-256-gcm",
      ENCRYPTION_KEY,
      Buffer.from(entry.ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(entry.authTagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(entry.cipherHex, "hex")),
      decipher.final()
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}
var DISCORD_API_USERS_ME = "https://discord.com/api/v10/users/@me";
var DISCORD_API_GATEWAY = "https://discord.com/api/v10/gateway";
async function pingBotAgainstDiscordApi(params) {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const startedAt = Date.now();
  const decryptedToken = decryptStoredBotToken(params.storeId);
  const hasVaultToken = Boolean(decryptedToken);
  try {
    const response = await fetch(
      hasVaultToken ? DISCORD_API_USERS_ME : DISCORD_API_GATEWAY,
      {
        method: "GET",
        headers: hasVaultToken ? {
          Authorization: `Bot ${decryptedToken}`,
          "User-Agent": "TSNChatbotControlStation (https://tsnchatbot.local, 1.0)"
        } : {
          "User-Agent": "TSNChatbotControlStation (https://tsnchatbot.local, 1.0)"
        },
        redirect: "manual",
        signal: AbortSignal.timeout(6e3)
      }
    );
    const latencyMs = Math.max(1, Date.now() - startedAt);
    let gatewayUrl;
    let verifiedBotTag;
    if (response.status >= 200 && response.status < 300) {
      const body = await response.json().catch(() => ({}));
      if (typeof body.url === "string") {
        gatewayUrl = body.url;
      }
      if (typeof body.username === "string") {
        verifiedBotTag = body.discriminator && body.discriminator !== "0" ? `${body.username}#${body.discriminator}` : body.username;
      }
    }
    const classified = classifyBotPingOutcome({
      hasVaultToken,
      storeStatus: params.status,
      tokenConfiguredFlag: params.tokenConfigured,
      httpStatus: response.status,
      gatewayUrl,
      verifiedBotTag
    });
    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      connectivity: classified.connectivity,
      discordApiReachable: classified.discordApiReachable,
      httpStatus: response.status,
      latencyMs,
      uptimePct: params.uptimePct,
      gatewayUrl,
      verifiedBotTag,
      checkedAt,
      message: classified.message
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const errMsg = err instanceof Error ? err.name === "TimeoutError" ? "Discord API v10 request timed out after 6s." : err.message.slice(0, 140) : "Discord API v10 unreachable.";
    const classified = classifyBotPingOutcome({
      hasVaultToken,
      storeStatus: params.status,
      tokenConfiguredFlag: params.tokenConfigured,
      httpStatus: 0,
      networkError: errMsg
    });
    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      connectivity: classified.connectivity,
      discordApiReachable: false,
      httpStatus: 0,
      latencyMs,
      uptimePct: params.uptimePct,
      checkedAt,
      message: classified.message
    };
  }
}
var DISCORD_API_USERS_GUILDS = "https://discord.com/api/v10/users/@me/guilds?with_counts=true";
var DISCORD_API_GATEWAY_BOT = "https://discord.com/api/v10/gateway/bot";
var DISCORD_SNOWFLAKE_PATTERN = /^\d{15,22}$/;
var serverTrackedMessageCounts = /* @__PURE__ */ new Map();
function recordDiscordMessageActivity(storeId, delta = 1) {
  const cleanId = storeId.trim();
  if (!cleanId) return;
  const safeDelta = Math.max(0, Math.min(100, Math.floor(delta)));
  if (safeDelta === 0) return;
  const prev = serverTrackedMessageCounts.get(cleanId) ?? 0;
  serverTrackedMessageCounts.set(cleanId, prev + safeDelta);
}
function getServerTrackedMessageCount(storeId) {
  return serverTrackedMessageCounts.get(storeId.trim()) ?? 0;
}
async function syncBotActivityFromDiscordApi(params) {
  const syncedAt = (/* @__PURE__ */ new Date()).toISOString();
  const startedAt = Date.now();
  const decryptedToken = decryptStoredBotToken(params.storeId);
  const hasLiveBotToken = Boolean(decryptedToken);
  const workspaceMessageCount = computeWorkspaceMessageCount({
    activeChatsToday: params.activeChatsToday,
    archivedChatCount: params.archivedChatCount,
    deliveredWebhookCount: params.deliveredWebhookCount,
    serverTrackedMessages: getServerTrackedMessageCount(params.storeId)
  });
  const baseHeaders = {
    "User-Agent": "TSNChatbotControlStation (https://tsnchatbot.local, 1.0)"
  };
  if (!hasLiveBotToken || !decryptedToken) {
    try {
      const gwRes = await fetch(DISCORD_API_GATEWAY, {
        method: "GET",
        headers: baseHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(5e3)
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const gwBody = gwRes.ok ? await gwRes.json().catch(() => ({})) : {};
      const classified = classifyBotPingOutcome({
        hasVaultToken: false,
        storeStatus: params.status,
        tokenConfiguredFlag: params.tokenConfigured,
        httpStatus: gwRes.status,
        gatewayUrl: typeof gwBody.url === "string" ? gwBody.url : void 0
      });
      return {
        storeId: params.storeId,
        storeName: params.storeName,
        botHandle: params.botHandle,
        applicationId: params.applicationId,
        connectionStatus: classified.connectivity,
        presenceStatus: resolveDiscordPresenceStatus({
          connectionStatus: classified.connectivity,
          storeStatus: params.status
        }),
        discordApiReachable: classified.discordApiReachable,
        hasLiveBotToken: false,
        httpStatus: gwRes.status,
        latencyMs,
        gatewayUrl: typeof gwBody.url === "string" ? gwBody.url : void 0,
        guildCount: 0,
        totalMembersCount: 0,
        onlinePresenceCount: 0,
        guilds: [],
        liveDiscordMessageCount: 0,
        workspaceMessageCount,
        totalMessageCount: workspaceMessageCount,
        messageSource: "workspace_telemetry",
        syncedAt,
        note: classified.message
      };
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const errMsg = err instanceof Error ? err.name === "TimeoutError" ? "Discord API v10 gateway timed out after 5s." : err.message.slice(0, 140) : "Discord API v10 unreachable.";
      return {
        storeId: params.storeId,
        storeName: params.storeName,
        botHandle: params.botHandle,
        applicationId: params.applicationId,
        connectionStatus: "unreachable",
        presenceStatus: "offline",
        discordApiReachable: false,
        hasLiveBotToken: false,
        httpStatus: 0,
        latencyMs,
        guildCount: 0,
        totalMembersCount: 0,
        onlinePresenceCount: 0,
        guilds: [],
        liveDiscordMessageCount: 0,
        workspaceMessageCount,
        totalMessageCount: workspaceMessageCount,
        messageSource: "workspace_telemetry",
        syncedAt,
        note: errMsg
      };
    }
  }
  const botHeaders = {
    ...baseHeaders,
    Authorization: `Bot ${decryptedToken}`
  };
  try {
    const [meRes, guildsRes, gwBotRes] = await Promise.all([
      fetch(DISCORD_API_USERS_ME, {
        method: "GET",
        headers: botHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(5500)
      }),
      fetch(DISCORD_API_USERS_GUILDS, {
        method: "GET",
        headers: botHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(5500)
      }),
      fetch(DISCORD_API_GATEWAY_BOT, {
        method: "GET",
        headers: botHeaders,
        redirect: "manual",
        signal: AbortSignal.timeout(5500)
      })
    ]);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    let verifiedBotTag;
    if (meRes.ok) {
      const meBody = await meRes.json().catch(() => ({}));
      if (typeof meBody.username === "string") {
        verifiedBotTag = meBody.discriminator && meBody.discriminator !== "0" ? `${meBody.username}#${meBody.discriminator}` : meBody.username;
      }
    }
    let gatewayUrl;
    let shardsRecommended;
    if (gwBotRes.ok) {
      const gwBotBody = await gwBotRes.json().catch(() => ({}));
      if (typeof gwBotBody.url === "string") gatewayUrl = gwBotBody.url;
      if (typeof gwBotBody.shards === "number") shardsRecommended = gwBotBody.shards;
    }
    const rawGuilds = guildsRes.ok ? await guildsRes.json().catch(() => []) : [];
    const safeGuilds = Array.isArray(rawGuilds) ? rawGuilds : [];
    const guilds = [];
    let liveDiscordMessageCount = 0;
    let totalMembersCount = 0;
    let onlinePresenceCount = 0;
    for (let i = 0; i < safeGuilds.length; i += 1) {
      const g = safeGuilds[i];
      const guildId = typeof g.id === "string" && DISCORD_SNOWFLAKE_PATTERN.test(g.id) ? g.id : "";
      if (!guildId) continue;
      const memberCount = typeof g.approximate_member_count === "number" && g.approximate_member_count >= 0 ? g.approximate_member_count : 0;
      const onlineCount = typeof g.approximate_presence_count === "number" && g.approximate_presence_count >= 0 ? g.approximate_presence_count : 0;
      totalMembersCount += memberCount;
      onlinePresenceCount += onlineCount;
      let recentMessagesSampled = 0;
      if (i < 2 && meRes.ok) {
        try {
          const chRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
            method: "GET",
            headers: botHeaders,
            redirect: "manual",
            signal: AbortSignal.timeout(3e3)
          });
          if (chRes.ok) {
            const channels = await chRes.json().catch(() => []);
            const firstTextChannel = Array.isArray(channels) ? channels.find(
              (c) => c && c.type === 0 && typeof c.id === "string" && DISCORD_SNOWFLAKE_PATTERN.test(c.id)
            ) : void 0;
            if (firstTextChannel?.id) {
              const msgRes = await fetch(
                `https://discord.com/api/v10/channels/${firstTextChannel.id}/messages?limit=50`,
                {
                  method: "GET",
                  headers: botHeaders,
                  redirect: "manual",
                  signal: AbortSignal.timeout(3e3)
                }
              );
              if (msgRes.ok) {
                const msgs = await msgRes.json().catch(() => []);
                if (Array.isArray(msgs)) {
                  recentMessagesSampled = msgs.length;
                }
              }
            }
          }
        } catch {
        }
      }
      liveDiscordMessageCount += recentMessagesSampled;
      guilds.push({
        guildId,
        guildName: typeof g.name === "string" && g.name.trim() ? g.name.trim().slice(0, 100) : `Server ${guildId.slice(-4)}`,
        memberCount,
        onlinePresenceCount: onlineCount,
        recentMessagesSampled
      });
    }
    const classified = classifyBotPingOutcome({
      hasVaultToken: true,
      storeStatus: params.status,
      tokenConfiguredFlag: params.tokenConfigured,
      httpStatus: meRes.status,
      gatewayUrl,
      verifiedBotTag
    });
    const totalMessageCount = liveDiscordMessageCount + workspaceMessageCount;
    const messageSource = liveDiscordMessageCount > 0 && workspaceMessageCount > 0 ? "hybrid" : liveDiscordMessageCount > 0 ? "discord_api_live" : "workspace_telemetry";
    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      applicationId: params.applicationId,
      connectionStatus: classified.connectivity,
      presenceStatus: resolveDiscordPresenceStatus({
        connectionStatus: classified.connectivity,
        storeStatus: params.status
      }),
      discordApiReachable: classified.discordApiReachable,
      hasLiveBotToken: true,
      httpStatus: meRes.status,
      latencyMs,
      verifiedBotTag,
      gatewayUrl,
      shardsRecommended,
      guildCount: guilds.length,
      totalMembersCount,
      onlinePresenceCount,
      guilds,
      liveDiscordMessageCount,
      workspaceMessageCount,
      totalMessageCount,
      messageSource,
      syncedAt,
      note: classified.connectivity === "authenticated" ? `${verifiedBotTag ?? params.botHandle} synced across ${guilds.length} Discord ${guilds.length === 1 ? "server" : "servers"} (${onlinePresenceCount.toLocaleString("en-US")} online).` : classified.message
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const errMsg = err instanceof Error ? err.name === "TimeoutError" ? "Discord API v10 activity sync timed out after 5.5s." : err.message.slice(0, 140) : "Discord API v10 unreachable.";
    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      applicationId: params.applicationId,
      connectionStatus: "unreachable",
      presenceStatus: "offline",
      discordApiReachable: false,
      hasLiveBotToken: true,
      httpStatus: 0,
      latencyMs,
      guildCount: 0,
      totalMembersCount: 0,
      onlinePresenceCount: 0,
      guilds: [],
      liveDiscordMessageCount: 0,
      workspaceMessageCount,
      totalMessageCount: workspaceMessageCount,
      messageSource: "workspace_telemetry",
      syncedAt,
      note: errMsg
    };
  }
}
var COURIER_META = {
  JNE: {
    displayName: "JNE Express",
    officialWebUrl: "https://www.jne.co.id/tracking-package"
  },
  JNT: {
    displayName: "J&T Express",
    officialWebUrl: "https://www.jet.co.id/track"
  },
  SICEPAT: {
    displayName: "SiCepat Ekspres",
    officialWebUrl: "https://www.sicepat.com/checkAwb"
  },
  ANTERAJA: {
    displayName: "AnterAja",
    officialWebUrl: "https://anteraja.id/tracking"
  }
};
function lookupExpeditionTracking(courierInput, awbInput) {
  const cleanAwb = awbInput.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (cleanAwb.length < 6) {
    throw new Error("Waybill / resi code must be at least 6 alphanumeric characters.");
  }
  const normalizedCourier = courierInput.trim().toUpperCase();
  const courierKey = normalizedCourier in COURIER_META ? normalizedCourier : "JNE";
  const meta = COURIER_META[courierKey];
  const now = /* @__PURE__ */ new Date();
  const formatTs = (hoursAgo) => {
    const d = new Date(now.getTime() - hoursAgo * 36e5);
    return `${d.toISOString().slice(0, 10)} ${String(d.getUTCHours()).padStart(2, "0")}:${String(
      d.getUTCMinutes()
    ).padStart(2, "0")} WIB`;
  };
  return {
    courier: courierKey,
    courierDisplayName: meta.displayName,
    waybillNumber: cleanAwb,
    currentStatus: "In Transit at Regional Sorting Facility",
    origin: "Jakarta Pusat Hub",
    destination: "Recipient City Distribution Center",
    estimatedDelivery: "Within 1\u20132 business days",
    officialWebUrl: meta.officialWebUrl,
    checkpoints: [
      {
        timestamp: formatTs(2),
        location: "Regional Gateway Sorting Hub",
        description: `Parcel ${cleanAwb} scanned and queued for destination branch dispatch.`,
        status: "in_transit"
      },
      {
        timestamp: formatTs(9),
        location: "Jakarta Main Consolidation Hub",
        description: "Manifest verified and departed via express linehaul.",
        status: "in_transit"
      },
      {
        timestamp: formatTs(16),
        location: "Origin Drop-off Counter",
        description: "Shipment picked up from TSNChatbot partner merchant.",
        status: "picked_up"
      }
    ]
  };
}

// server/accountAuthService.ts
import crypto5 from "node:crypto";
import fs4 from "node:fs/promises";
import path4 from "node:path";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "gen-lang-client-0959820895",
  appId: "1:195474872952:web:f86cabb3b0bcd352f5ab8d",
  apiKey: "AIzaSyD7j9bEBWHAvs4T_N9D7Nwb7jihQGpYjC4",
  authDomain: "gen-lang-client-0959820895.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-tsnchatbot-6082318b-ee36-4734-8f83-aee94ddc6fc9",
  storageBucket: "gen-lang-client-0959820895.firebasestorage.app",
  messagingSenderId: "195474872952",
  measurementId: "",
  oAuthClientId: "195474872952-qcd206c85fdj8lfdbu062uua3kvj2pn0.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// src/utils/businessIdVerificationLogic.ts
var OFFICIAL_GOV_REGISTRY_PORTALS = [
  {
    id: "oss-rba",
    agency: "Kementerian Investasi / BKPM",
    label: "OSS RBA (oss.go.id)",
    url: "https://oss.go.id/",
    purpose: "Official 13-digit NIB & Risk-Based Business Licensing registry"
  },
  {
    id: "ahu-kemenkumham",
    agency: "Ditjen AHU Kemenkumham",
    label: "AHU Profil Perusahaan (ahu.go.id)",
    url: "https://ahu.go.id/pencarian/profil-pt",
    purpose: "Official PT / CV / Legal Entity deed & status verification"
  },
  {
    id: "pse-komdigi",
    agency: "Kementerian Komdigi",
    label: "PSE Privat (pse.komdigi.go.id)",
    url: "https://pse.komdigi.go.id/",
    purpose: "Official Private Electronic System & Digital Merchant registry"
  },
  {
    id: "insw-kemenkeu",
    agency: "Kementerian Keuangan (INSW)",
    label: "INSW Portal (insw.go.id)",
    url: "https://www.insw.go.id/",
    purpose: "NIB, NPWP, and customs / trade license alignment portal"
  }
];
var PLACEHOLDER_TOKENS = /* @__PURE__ */ new Set([
  "test",
  "testing",
  "dummy",
  "sample",
  "example",
  "fake",
  "asdf",
  "qwerty",
  "none",
  "null",
  "undefined",
  "unknown",
  "na",
  "n/a",
  "12345",
  "123456",
  "1234567890123",
  "0123456789012",
  "9876543210987"
]);
function isTrivialDigitSequence(digits) {
  if (!digits) return true;
  if (/^(\d)\1+$/.test(digits)) return true;
  if (digits.length >= 8 && /^(\d\d)\1+\d?$/.test(digits)) return true;
  let asc = true;
  let desc = true;
  for (let i = 1; i < digits.length; i++) {
    const prev = digits.charCodeAt(i - 1) - 48;
    const curr = digits.charCodeAt(i) - 48;
    if ((prev + 1) % 10 !== curr) asc = false;
    if ((prev + 9) % 10 !== curr) desc = false;
  }
  if (digits.length >= 6 && (asc || desc)) return true;
  return false;
}
function sanitizeBusinessIdText(raw) {
  return (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
}
function parseAndValidateBusinessRegistrationId(rawInput) {
  const cleaned = sanitizeBusinessIdText(rawInput);
  if (!cleaned) {
    return {
      valid: false,
      documentType: "UNKNOWN",
      normalizedId: "",
      digitsOnly: "",
      reason: "Enter an official NIB (13 digits), SIUP, NPWP (15\u201316 digits), or AHU registration ID."
    };
  }
  const lower = cleaned.toLowerCase();
  const digitsOnly = cleaned.replace(/\D/g, "");
  if (PLACEHOLDER_TOKENS.has(lower) || /\b(test|dummy|fake|sample|asdf|qwerty)\b/i.test(cleaned)) {
    return {
      valid: false,
      documentType: "UNKNOWN",
      normalizedId: cleaned.toUpperCase(),
      digitsOnly,
      reason: "Placeholder or test values are not accepted. Enter your real official NIB, SIUP, NPWP, or AHU number."
    };
  }
  const upper = cleaned.toUpperCase();
  if (/^NIB[\s\-:/#]*/.test(upper)) {
    const rest = upper.replace(/^NIB[\s\-:/#]*/, "").replace(/[\s\-]/g, "");
    if (!/^\d{13}$/.test(rest)) {
      return {
        valid: false,
        documentType: "NIB",
        normalizedId: upper,
        digitsOnly: rest.replace(/\D/g, ""),
        reason: "Official Indonesian OSS-RBA NIB must contain exactly 13 digits (e.g., NIB-9120301849102)."
      };
    }
    if (isTrivialDigitSequence(rest)) {
      return {
        valid: false,
        documentType: "NIB",
        normalizedId: `NIB-${rest}`,
        digitsOnly: rest,
        reason: "That 13-digit sequence looks like a placeholder. Enter your real OSS-RBA NIB issued by oss.go.id."
      };
    }
    return {
      valid: true,
      documentType: "NIB",
      normalizedId: `NIB-${rest}`,
      digitsOnly: rest
    };
  }
  if (/^[\d\s\-.]{13,18}$/.test(cleaned) && digitsOnly.length === 13) {
    if (isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: "NIB",
        normalizedId: `NIB-${digitsOnly}`,
        digitsOnly,
        reason: "That 13-digit number appears to be a sequential or repeating placeholder, not a valid OSS-RBA NIB."
      };
    }
    return {
      valid: true,
      documentType: "NIB",
      normalizedId: `NIB-${digitsOnly}`,
      digitsOnly
    };
  }
  if (/^NPWP[\s\-:/#]*/.test(upper) || /^\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}$/.test(cleaned) || /^[\d\s\-.]{15,22}$/.test(cleaned) && (digitsOnly.length === 15 || digitsOnly.length === 16)) {
    if (digitsOnly.length !== 15 && digitsOnly.length !== 16) {
      return {
        valid: false,
        documentType: "NPWP",
        normalizedId: upper,
        digitsOnly,
        reason: "Official Indonesian NPWP must contain 15 digits (legacy) or 16 digits (NIK-integrated)."
      };
    }
    if (isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: "NPWP",
        normalizedId: `NPWP-${digitsOnly}`,
        digitsOnly,
        reason: "That NPWP number looks like a repeating or sequential placeholder."
      };
    }
    return {
      valid: true,
      documentType: "NPWP",
      normalizedId: `NPWP-${digitsOnly}`,
      digitsOnly
    };
  }
  if (/^AHU[\s\-:/#]+/.test(upper)) {
    if (digitsOnly.length < 5 || isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: "AHU",
        normalizedId: upper,
        digitsOnly,
        reason: "Official AHU registration ID must include the valid Ditjen AHU numeric serial (e.g., AHU-0012345.AH.01.01)."
      };
    }
    return {
      valid: true,
      documentType: "AHU",
      normalizedId: upper,
      digitsOnly
    };
  }
  if (upper.includes("SIUP") || /^\d{3,4}\/[A-Z0-9.\-]{2,20}\/[A-Z0-9.\-\/]{2,30}$/.test(upper)) {
    if (cleaned.length < 7 || digitsOnly.length < 4 || isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: "SIUP",
        normalizedId: upper,
        digitsOnly,
        reason: "Official SIUP license number must include the full permit code and serial digits (e.g., 503/0123/SIUP-K/2025)."
      };
    }
    return {
      valid: true,
      documentType: "SIUP",
      normalizedId: upper,
      digitsOnly
    };
  }
  return {
    valid: false,
    documentType: "UNKNOWN",
    normalizedId: upper,
    digitsOnly,
    reason: "Unrecognized Business ID format. Enter a 13-digit OSS-RBA NIB (e.g., 9120301849102), official SIUP permit (e.g., 503/0123/SIUP-K/2025), 15/16-digit NPWP, or AHU number."
  };
}
function isOfficialGovernmentHost(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "go.id" || host.endsWith(".go.id");
  } catch {
    return false;
  }
}
function isSafeHttpUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

// src/utils/rbacLogic.ts
var OWNER_ADMIN_EMAIL = "reynaldijulian05@gmail.com";
var MAX_WORKERS_PER_STORE = 3;
var MAX_STORES_PER_BUSINESS_OWNER = 5;
var VERIFICATION_CODE_TTL_MS = 5 * 60 * 1e3;
function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
function isOwnerEmail(email) {
  if (!email) return false;
  return normalizeEmail(email) === OWNER_ADMIN_EMAIL;
}
function resolveAccountCategory(account) {
  if (account.role === "owner" || isOwnerEmail(account.email)) {
    return "platform_owner";
  }
  if (account.accountCategory === "business_owner") {
    return "business_owner";
  }
  return "worker";
}
function getAccessibleStoreIds(account, storesOrIds) {
  const normalized = storesOrIds.map(
    (entry) => typeof entry === "string" ? { id: entry, ownerUid: void 0 } : entry
  );
  if (account.role === "owner") {
    return normalized.map((s) => s.id);
  }
  if (account.status !== "active") {
    return [];
  }
  if ("accountCategory" in account && account.accountCategory === "business_owner") {
    const ownedIds = new Set(account.assignedStoreIds.filter((id) => id !== "*"));
    return normalized.filter((s) => s.ownerUid && "uid" in account && s.ownerUid === account.uid || ownedIds.has(s.id)).map((s) => s.id);
  }
  if (!("accountCategory" in account) && account.assignedStoreIds.includes("*")) {
    return normalized.map((s) => s.id);
  }
  const assignedSet = new Set(account.assignedStoreIds.filter((id) => id !== "*"));
  return normalized.filter((s) => assignedSet.has(s.id)).map((s) => s.id);
}
function canBindWorkersForStore(account, store) {
  if (account.status !== "active") return false;
  const category = resolveAccountCategory(account);
  if (category === "platform_owner") return true;
  if (category !== "business_owner") return false;
  return store.ownerUid === account.uid || account.assignedStoreIds.filter((id) => id !== "*").includes(store.id);
}
var EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
var PHONE_PATTERN = /^\+?[0-9\-\s()]{8,20}$/;
var VALID_STARTER_OCCUPATIONS = [
  "student",
  "freelancer",
  "early_startup",
  "creator_hobbyist"
];
function parseAgeYears(dateOfBirth) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const parsed = /* @__PURE__ */ new Date(`${dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = /* @__PURE__ */ new Date();
  let age = now.getUTCFullYear() - parsed.getUTCFullYear();
  const m = now.getUTCMonth() - parsed.getUTCMonth();
  if (m < 0 || m === 0 && now.getUTCDate() < parsed.getUTCDate()) {
    age -= 1;
  }
  return age;
}
function validatePublicRegistrationInput(input) {
  const displayName = input.displayName.trim();
  const normalizedEmail = normalizeEmail(input.email);
  const password = input.password;
  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: "Display name must be between 2 and 100 characters." };
  }
  if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 160) {
    return { valid: false, error: "Please enter a valid email address." };
  }
  if (isOwnerEmail(normalizedEmail)) {
    return {
      valid: false,
      error: "reynaldijulian05@gmail.com is reserved exclusively for the verified Owner/Admin account. Please use Google Sign-In or Owner Login."
    };
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return { valid: false, error: "Password must be at least 8 characters long." };
  }
  const whatsapp = (input.whatsapp ?? "").trim().slice(0, 40);
  const businessNote = (input.businessNote ?? "").trim().slice(0, 200);
  return {
    valid: true,
    normalizedEmail,
    displayName,
    whatsapp: whatsapp || void 0,
    businessNote: businessNote || void 0
  };
}
function resolveBusinessPresenceMode(input) {
  if (input.businessPresenceMode === "physical" || input.businessPresenceMode === "online_digital" || input.businessPresenceMode === "physical_and_digital" || input.businessPresenceMode === "freelance_student") {
    return input.businessPresenceMode;
  }
  return input.hasPhysicalStore ? "physical" : "online_digital";
}
function validateBusinessOwnerRegistrationInput(input) {
  const base = validatePublicRegistrationInput({
    email: input.email,
    displayName: input.displayName,
    password: input.password,
    whatsapp: input.whatsapp
  });
  if (!base.valid || !base.normalizedEmail || !base.displayName) {
    return { valid: false, error: base.error };
  }
  const phone = (input.whatsapp ?? "").trim();
  if (!PHONE_PATTERN.test(phone)) {
    return {
      valid: false,
      error: "Business Owners must provide a valid mobile / WhatsApp number (8-20 digits)."
    };
  }
  const presenceMode = resolveBusinessPresenceMode(input);
  const dob = (input.dateOfBirth ?? "").trim();
  const age = parseAgeYears(dob);
  const minAge = presenceMode === "freelance_student" ? 13 : 17;
  if (age === null || age < minAge || age > 105) {
    return {
      valid: false,
      error: presenceMode === "freelance_student" ? "Enter a valid Date of Birth (minimum age 13 years for Student / Freelance Starter)." : "Enter a valid Date of Birth (minimum age 17 years for Physical / Commercial KYC)."
    };
  }
  const nationality = (input.nationality ?? "").trim().slice(0, 60);
  if (nationality.length < 2) {
    return { valid: false, error: "Nationality / citizenship is required." };
  }
  const businessType = (input.businessType ?? "").trim().slice(0, 80);
  if (businessType.length < 3) {
    return { valid: false, error: "Specify what kind of business or project you operate." };
  }
  const businessDescription = (input.businessDescription ?? "").trim().slice(0, 400);
  if (businessDescription.length < 12) {
    return {
      valid: false,
      error: "Provide a clear business description (at least 12 characters)."
    };
  }
  if (presenceMode === "physical") {
    const storeLocation = (input.storeLocation ?? "").trim().slice(0, 200);
    if (storeLocation.length < 6) {
      return {
        valid: false,
        error: "Enter your physical store street address and city."
      };
    }
    const operatingHoursNote = (input.operatingHoursNote ?? "").trim().slice(0, 160);
    if (operatingHoursNote.length < 5) {
      return {
        valid: false,
        error: "Enter your physical store operating hours (e.g., Mon\u2013Sat 09:00\u201320:00 WIB)."
      };
    }
    const businessRegistrationIdRaw2 = (input.businessRegistrationId ?? "").trim().slice(0, 80);
    if (!businessRegistrationIdRaw2) {
      return {
        valid: false,
        error: "For Physical Storefront businesses, enter your NIB (13-digit OSS), SIUP, or official Business Registration ID."
      };
    }
    const parsedPhysicalId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw2);
    if (!parsedPhysicalId.valid) {
      return {
        valid: false,
        error: parsedPhysicalId.reason ?? "For Physical Storefront businesses, enter a valid NIB, SIUP, NPWP, or AHU registration ID."
      };
    }
    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: true,
        businessPresenceMode: "physical",
        storeLocation,
        operatingHoursNote,
        businessRegistrationId: parsedPhysicalId.normalizedId
      }
    };
  }
  if (presenceMode === "physical_and_digital") {
    const storeLocation = (input.storeLocation ?? "").trim().slice(0, 200);
    if (storeLocation.length < 6) {
      return {
        valid: false,
        error: "Enter your physical store street address and city."
      };
    }
    const operatingHoursNote = (input.operatingHoursNote ?? "").trim().slice(0, 160);
    if (operatingHoursNote.length < 5) {
      return {
        valid: false,
        error: "Enter your physical store operating hours (e.g., Mon\u2013Sat 09:00\u201320:00 WIB)."
      };
    }
    const businessRegistrationIdRaw2 = (input.businessRegistrationId ?? "").trim().slice(0, 80);
    if (!businessRegistrationIdRaw2) {
      return {
        valid: false,
        error: "For Physical + Digital businesses, enter your NIB (13-digit OSS), SIUP, or official Business Registration ID."
      };
    }
    const parsedHybridId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw2);
    if (!parsedHybridId.valid) {
      return {
        valid: false,
        error: parsedHybridId.reason ?? "For Physical + Digital businesses, enter a valid NIB, SIUP, NPWP, or AHU registration ID."
      };
    }
    const onlineStoreUrl2 = (input.onlineStoreUrl ?? "").trim().slice(0, 200);
    if (!/^https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(onlineStoreUrl2)) {
      return {
        valid: false,
        error: "For Physical + Digital operations, enter your official HTTPS store or marketplace link."
      };
    }
    const fulfillmentPlan2 = (input.fulfillmentPlan ?? "").trim().slice(0, 200);
    if (fulfillmentPlan2.length < 8) {
      return {
        valid: false,
        error: "Describe both pickup counter and online delivery fulfillment workflows (min 8 chars)."
      };
    }
    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: true,
        businessPresenceMode: "physical_and_digital",
        storeLocation,
        operatingHoursNote,
        onlineStoreUrl: onlineStoreUrl2,
        fulfillmentPlan: fulfillmentPlan2,
        businessRegistrationId: parsedHybridId.normalizedId,
        supplierProof: (input.supplierProof ?? "").trim().slice(0, 200) || void 0
      }
    };
  }
  if (presenceMode === "freelance_student") {
    const starterOccupation = input.starterOccupation;
    if (!starterOccupation || !VALID_STARTER_OCCUPATIONS.includes(starterOccupation)) {
      return {
        valid: false,
        error: "Select your Primary Occupation (Student, Freelancer, Early Startup, or Independent Creator)."
      };
    }
    const starterProductCategory = (input.starterProductCategory ?? "").trim().slice(0, 80);
    if (starterProductCategory.length < 2) {
      return {
        valid: false,
        error: "Specify your Product Category (e.g., Handmade Crafts, Digital Goods, Food & Snacks)."
      };
    }
    const expectedBusinessModel = (input.expectedBusinessModel ?? "").trim().slice(0, 200);
    if (expectedBusinessModel.length < 8) {
      return {
        valid: false,
        error: "Describe your Expected Business Model (e.g., made-to-order commissions, digital downloads, weekend drops)."
      };
    }
    const productOrServiceOrigin = (input.productOrServiceOrigin ?? "").trim().slice(0, 240);
    if (productOrServiceOrigin.length < 12) {
      return {
        valid: false,
        error: "Explain what products or services you make or resell and where they come from (min 12 chars)."
      };
    }
    const primarySalesChannel = (input.primarySalesChannel ?? "").trim().slice(0, 160);
    if (primarySalesChannel.length < 4) {
      return {
        valid: false,
        error: "Provide your primary sales channel, social profile, or Discord server handle where customers reach you."
      };
    }
    const fulfillmentPlan2 = (input.fulfillmentPlan ?? "").trim().slice(0, 200);
    if (fulfillmentPlan2.length < 10) {
      return {
        valid: false,
        error: "Describe how buyers receive their order, turnaround time, and how disputes/refunds are handled."
      };
    }
    const guardianContact = (input.guardianOrSupervisorContact ?? "").trim().slice(0, 120);
    if (age < 17 && guardianContact.length < 8) {
      return {
        valid: false,
        error: "Founders under 17 must provide a parent, guardian, or faculty advisor name & reachable contact number."
      };
    }
    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: false,
        businessPresenceMode: "freelance_student",
        starterOccupation,
        starterProductCategory,
        expectedBusinessModel,
        productOrServiceOrigin,
        primarySalesChannel,
        fulfillmentPlan: fulfillmentPlan2,
        guardianOrSupervisorContact: guardianContact || void 0,
        onlineStoreUrl: (input.onlineStoreUrl ?? "").trim().slice(0, 200) || void 0,
        businessRegistrationId: (input.businessRegistrationId ?? "").trim().slice(0, 80) || void 0
      }
    };
  }
  const onlineStoreUrl = (input.onlineStoreUrl ?? "").trim().slice(0, 200);
  if (!/^https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(onlineStoreUrl)) {
    return {
      valid: false,
      error: "Without a physical store, provide a valid HTTPS official marketplace/website link for legitimacy verification."
    };
  }
  const businessRegistrationIdRaw = (input.businessRegistrationId ?? "").trim().slice(0, 80);
  let normalizedOptionalId;
  if (businessRegistrationIdRaw) {
    const parsedOnlineId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw);
    if (!parsedOnlineId.valid) {
      return {
        valid: false,
        error: parsedOnlineId.reason ?? "If providing an optional Business Registration ID, enter a valid NIB (13-digit OSS), SIUP, NPWP, or AHU number."
      };
    }
    normalizedOptionalId = parsedOnlineId.normalizedId;
  }
  const supplierProof = (input.supplierProof ?? "").trim().slice(0, 200);
  if (supplierProof.length < 8) {
    return {
      valid: false,
      error: "Without a physical store, explain your supplier or inventory verification source."
    };
  }
  const fulfillmentPlan = (input.fulfillmentPlan ?? "").trim().slice(0, 200);
  if (fulfillmentPlan.length < 8) {
    return {
      valid: false,
      error: "Without a physical store, describe your customer support & order fulfillment workflow."
    };
  }
  return {
    valid: true,
    sanitized: {
      displayName: base.displayName,
      email: base.normalizedEmail,
      whatsapp: phone,
      dateOfBirth: dob,
      nationality,
      businessType,
      businessDescription,
      hasPhysicalStore: false,
      businessPresenceMode: "online_digital",
      onlineStoreUrl,
      businessRegistrationId: normalizedOptionalId,
      supplierProof,
      fulfillmentPlan
    }
  };
}
function validateWorkerRegistrationInput(input) {
  const base = validatePublicRegistrationInput({
    email: input.email,
    displayName: input.displayName,
    password: input.password,
    whatsapp: input.whatsapp
  });
  if (!base.valid || !base.normalizedEmail || !base.displayName) {
    return { valid: false, error: base.error };
  }
  const phone = (input.whatsapp ?? "").trim();
  if (!PHONE_PATTERN.test(phone)) {
    return {
      valid: false,
      error: "Workers must provide a valid mobile / WhatsApp number."
    };
  }
  const dob = (input.dateOfBirth ?? "").trim();
  const age = parseAgeYears(dob);
  if (age === null || age < 17 || age > 105) {
    return {
      valid: false,
      error: "Enter a valid Date of Birth (minimum age 17 years)."
    };
  }
  const nationality = (input.nationality ?? "").trim().slice(0, 60);
  if (nationality.length < 2) {
    return { valid: false, error: "Nationality is required." };
  }
  const targetStoreId = (input.targetStoreId ?? "").trim().slice(0, 40);
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(targetStoreId)) {
    return {
      valid: false,
      error: "Enter the valid Store / Bot ID you are assigned to manage (e.g., bot1)."
    };
  }
  const boundInviteCode = (input.boundInviteCode ?? "").trim().toUpperCase().slice(0, 32);
  if (boundInviteCode.length < 6) {
    return {
      valid: false,
      error: "Enter the Special Worker Binding Code issued by your Business Owner."
    };
  }
  const jobRole = (input.jobRole ?? "").trim().slice(0, 80);
  if (jobRole.length < 2) {
    return { valid: false, error: "Specify your job role (e.g., Cashier, Stock Admin, Support)." };
  }
  return {
    valid: true,
    sanitized: {
      displayName: base.displayName,
      email: base.normalizedEmail,
      whatsapp: phone,
      dateOfBirth: dob,
      nationality,
      targetStoreId,
      boundInviteCode,
      jobRole,
      employerOwnerName: (input.employerOwnerName ?? "").trim().slice(0, 100) || void 0
    }
  };
}
function buildAccountDriveArchiveRecord(account, date = /* @__PURE__ */ new Date()) {
  const dateStamp = formatDateStamp(date);
  const { fileName, recordId, folderPath } = buildAccountArchiveFileName({
    uid: account.uid,
    displayName: account.displayName,
    role: account.role,
    dateStamp
  });
  const safeFolderSegment = account.role === "owner" ? "owner" : "users";
  return {
    id: `acc-drv-${account.uid}-${date.getTime()}`,
    fileName,
    rootCategory: "Accounts",
    folderPath,
    storeId: safeFolderSegment,
    storeName: account.role === "owner" ? "Owner Admin Account" : "Store User Accounts",
    customerId: account.uid,
    customerName: account.displayName,
    intentTag: "account-profile",
    recordType: "account",
    recordId,
    createdAt: date.toISOString(),
    syncStatus: account.driveSyncStatus ?? "saved_local_mirror",
    driveFileId: account.driveAccountFileId,
    payload: {
      schema: "TSNChatbot.AccountProfile.v2",
      uid: account.uid,
      email: account.email,
      contactEmail: account.contactEmail ?? null,
      displayName: account.displayName,
      role: account.role,
      accountCategory: resolveAccountCategory(account),
      status: account.status,
      authProvider: account.authProvider,
      assignedStoreIds: account.assignedStoreIds,
      whatsapp: account.whatsapp ?? null,
      businessType: account.businessType ?? null,
      businessPresenceMode: account.businessPresenceMode ?? null,
      starterOccupation: account.starterOccupation ?? null,
      starterProductCategory: account.starterProductCategory ?? null,
      expectedBusinessModel: account.expectedBusinessModel ?? null,
      primarySalesChannel: account.primarySalesChannel ?? null,
      businessNote: account.businessNote ?? null,
      jobRole: account.jobRole ?? null,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      lastLoginAt: account.lastLoginAt ?? null
    }
  };
}

// src/utils/securityTelemetryLogic.ts
var AI_OR_LLM_UA_PATTERNS = [
  { pattern: /gptbot|chatgpt-user|oai-searchbot|openai/i, label: "OpenAI / ChatGPT crawler" },
  { pattern: /claudebot|anthropic/i, label: "Anthropic Claude crawler" },
  { pattern: /perplexitybot/i, label: "Perplexity AI crawler" },
  { pattern: /google-extended|gemini|bard/i, label: "Automated AI agent UA" },
  { pattern: /langchain|autogpt|crewai|browser-use/i, label: "Autonomous AI agent framework" }
];
var SCRIPTED_BOT_UA_PATTERNS = [
  { pattern: /curl\/\d|wget\/\d|httpie|postmanruntime/i, label: "CLI / HTTP test client" },
  { pattern: /python-requests|aiohttp|httpx|urllib/i, label: "Python HTTP automation" },
  { pattern: /go-http-client|java\/\d|okhttp|axios\/\d|node-fetch|undici/i, label: "Headless HTTP script client" },
  { pattern: /phantomjs|slimerjs|scrapy|mechanize/i, label: "Scraper / automation engine" }
];
function normalizeIpAddress(rawIp) {
  const cleaned = (rawIp ?? "").trim();
  if (!cleaned) return "unknown";
  if (cleaned.startsWith("::ffff:")) {
    return cleaned.slice(7);
  }
  return cleaned.slice(0, 64);
}
function classifyIpVerification(rawIp) {
  const ip = normalizeIpAddress(rawIp);
  if (!ip || ip === "unknown") return "unknown";
  if (ip === "127.0.0.1" || ip === "::1" || ip === "localhost") {
    return "loopback_dev";
  }
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) || /^169\.254\./.test(ip) || /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(ip) || /^fc00:|^fd00:|^fe80:/i.test(ip)) {
    return "unverified_proxy";
  }
  const ipv4Ok = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip);
  const ipv6Ok = ip.includes(":") && /^[0-9a-fA-F:]+$/.test(ip);
  if (ipv4Ok || ipv6Ok) {
    return "verified_public";
  }
  return "unknown";
}
function evaluateSubmissionTelemetry(input) {
  const ipAddress = normalizeIpAddress(input.ipAddress);
  const ipVerificationStatus = classifyIpVerification(ipAddress);
  const userAgent = (input.userAgent ?? "").trim().slice(0, 240) || "Missing User-Agent";
  const honeypotTriggered = Boolean((input.honeypotValue ?? "").trim().length > 0);
  const fillMs = typeof input.formFillDurationMs === "number" && Number.isFinite(input.formFillDurationMs) ? Math.max(0, Math.round(input.formFillDurationMs)) : 0;
  let riskScore = 0;
  const signals = [];
  let aiUaMatched = false;
  let scriptUaMatched = false;
  for (const rule of AI_OR_LLM_UA_PATTERNS) {
    if (rule.pattern.test(userAgent)) {
      aiUaMatched = true;
      riskScore += 55;
      signals.push(`Automated AI user-agent signature (${rule.label})`);
      break;
    }
  }
  for (const rule of SCRIPTED_BOT_UA_PATTERNS) {
    if (rule.pattern.test(userAgent)) {
      scriptUaMatched = true;
      riskScore += 50;
      signals.push(`Scripted HTTP client (${rule.label})`);
      break;
    }
  }
  if (userAgent === "Missing User-Agent" || userAgent.length < 12) {
    scriptUaMatched = true;
    riskScore += 30;
    signals.push("Absent or unusually short User-Agent header");
  }
  if (honeypotTriggered) {
    riskScore += 60;
    signals.push("Hidden anti-bot trap field was populated");
  }
  if (!input.captchaPassed) {
    riskScore += 45;
    signals.push("Failed or skipped interactive human CAPTCHA challenge");
  }
  if (fillMs > 0 && fillMs < 1800) {
    riskScore += 25;
    signals.push(`Unusually rapid form completion (${fillMs}ms)`);
  }
  if (ipVerificationStatus === "unknown") {
    riskScore += 25;
    signals.push("Origin IP address could not be verified");
  } else if (ipVerificationStatus === "unverified_proxy") {
    riskScore += 18;
    signals.push("Origin IP routed through unverified internal/CGNAT network");
  }
  riskScore = Math.min(100, Math.max(0, riskScore));
  let classification = "human_verified";
  if (honeypotTriggered || aiUaMatched) {
    classification = aiUaMatched ? "automated_ai_ua" : "scripted_bot";
  } else if (scriptUaMatched || !input.captchaPassed) {
    classification = "scripted_bot";
  } else if (ipVerificationStatus === "unknown" || ipVerificationStatus === "unverified_proxy") {
    classification = "unverified_ip";
  } else if (fillMs > 0 && fillMs < 1800) {
    classification = "suspicious_timing";
  }
  if (signals.length === 0) {
    signals.push(
      ipVerificationStatus === "loopback_dev" ? "Human CAPTCHA passed on local verified browser session" : "Human CAPTCHA passed with verified public IP and browser signature"
    );
  }
  const blocked = honeypotTriggered || !input.captchaPassed || classification === "automated_ai_ua" || classification === "scripted_bot" && riskScore >= 65;
  return {
    id: input.id,
    submittedAt: input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString(),
    formType: input.formType,
    actorEmail: input.actorEmail,
    actorDisplayName: input.actorDisplayName,
    targetStoreId: input.targetStoreId,
    ownerUidScope: input.ownerUidScope,
    ipAddress,
    ipVerificationStatus,
    userAgent,
    captchaPassed: input.captchaPassed,
    honeypotTriggered,
    formFillDurationMs: fillMs,
    classification,
    riskScore,
    signals,
    blocked
  };
}

// src/utils/activitySecurityLogic.ts
var HEADLESS_OR_BOT_UA_RE = /headlesschrome|puppeteer|playwright|selenium|phantomjs|slimerjs|scrapy|curl\/\d|wget\/\d|python-requests|aiohttp|httpx|go-http-client|node-fetch|undici|gptbot|chatgpt-user|claudebot|anthropic|perplexitybot|langchain|autogpt|crewai|postmanruntime/i;
function fnv1aHex(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
}
function getHeaderSingle(headers, name) {
  if (!headers) return "";
  const target = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      if (Array.isArray(val)) return (val[0] ?? "").trim();
      return typeof val === "string" ? val.trim() : "";
    }
  }
  return "";
}
function cleanShort(raw, maxLen = 80) {
  if (!raw) return void 0;
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
  return cleaned || void 0;
}
function parseDeviceContextFromHeaders(headers, userAgent) {
  const webdriverVal = getHeaderSingle(headers, "x-device-webdriver");
  return {
    userAgent: (userAgent || "").trim().slice(0, 260) || "Missing User-Agent",
    platform: cleanShort(getHeaderSingle(headers, "x-device-platform"), 48),
    language: cleanShort(getHeaderSingle(headers, "x-device-language"), 24),
    timezone: cleanShort(getHeaderSingle(headers, "x-device-timezone"), 64),
    screenResolution: cleanShort(getHeaderSingle(headers, "x-device-screen"), 24),
    webdriver: webdriverVal === "1" || webdriverVal === "true"
  };
}
function parseBrowserName(ua) {
  if (/gptbot|chatgpt-user|claudebot|anthropic|perplexitybot|langchain|autogpt/i.test(ua)) {
    return "AI Agent Crawler";
  }
  if (/curl\/\d|wget\/\d|python-requests|aiohttp|httpx|go-http-client|node-fetch|undici/i.test(ua)) {
    return "Scripted HTTP Client";
  }
  if (/headlesschrome|puppeteer|playwright|selenium|phantomjs/i.test(ua)) {
    return "Headless Chromium";
  }
  if (/edg\//i.test(ua)) return "Microsoft Edge";
  if (/opr\//i.test(ua) || /opera/i.test(ua)) return "Opera";
  if (/firefox\//i.test(ua)) return "Firefox";
  if (/chrome\//i.test(ua) && !/edg\//i.test(ua)) return "Google Chrome";
  if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) return "Safari";
  if (!ua || ua === "Missing User-Agent") return "Unknown Client";
  return "Web Browser";
}
function parseOsName(ua, platform) {
  const combined = `${ua} ${platform ?? ""}`;
  if (/android/i.test(combined)) return "Android";
  if (/iphone|ipad|ipod|ios/i.test(combined)) return "iOS";
  if (/windows nt|win32|win64/i.test(combined)) return "Windows";
  if (/mac os x|macintosh|darwin/i.test(combined)) return "macOS";
  if (/linux|x11/i.test(combined)) return "Linux";
  if (HEADLESS_OR_BOT_UA_RE.test(ua)) return "Automated Runtime";
  return "Unknown OS";
}
function detectDeviceType(ua, webdriver) {
  if (webdriver || HEADLESS_OR_BOT_UA_RE.test(ua)) {
    return "headless_bot";
  }
  if (/ipad|tablet|playbook|silk/i.test(ua) || /android/i.test(ua) && !/mobile/i.test(ua)) {
    return "tablet";
  }
  if (/mobile|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    return "mobile";
  }
  return "desktop";
}
function buildDeviceFingerprint(params) {
  const ua = (params.clientContext?.userAgent || params.userAgent || "").trim();
  const browser = parseBrowserName(ua);
  const os = parseOsName(ua, params.clientContext?.platform);
  const deviceType = detectDeviceType(ua, params.clientContext?.webdriver);
  const timezone = cleanShort(params.clientContext?.timezone, 64);
  const language = cleanShort(params.clientContext?.language, 24);
  const screenResolution = cleanShort(params.clientContext?.screenResolution, 24);
  const seed = [
    browser,
    os,
    deviceType,
    params.clientContext?.platform ?? "",
    language ?? "",
    timezone ?? "",
    screenResolution ?? "",
    params.clientContext?.webdriver ? "wd1" : "wd0"
  ].join("|");
  const fingerprintId = `FP-${fnv1aHex(seed)}`;
  return {
    fingerprintId,
    browser,
    os,
    deviceType,
    timezone,
    language,
    screenResolution,
    userAgentSummary: `${browser} \xB7 ${os}${timezone ? ` \xB7 ${timezone}` : ""}`
  };
}
var PUBLIC_REGION_TABLE = [
  {
    country: "Indonesia",
    countryCode: "ID",
    region: "DKI Jakarta",
    city: "Jakarta",
    networkLabel: "Telkom / APAC Peering"
  },
  {
    country: "Indonesia",
    countryCode: "ID",
    region: "Jawa Barat",
    city: "Bandung",
    networkLabel: "ID Commercial ISP"
  },
  {
    country: "Indonesia",
    countryCode: "ID",
    region: "Jawa Timur",
    city: "Surabaya",
    networkLabel: "ID Broadband Gateway"
  },
  {
    country: "Singapore",
    countryCode: "SG",
    region: "Central Region",
    city: "Singapore",
    networkLabel: "APAC IX Backbone"
  },
  {
    country: "United States",
    countryCode: "US",
    region: "Virginia",
    city: "Ashburn",
    networkLabel: "US East Cloud Transit"
  },
  {
    country: "Germany",
    countryCode: "DE",
    region: "Hesse",
    city: "Frankfurt",
    networkLabel: "EU Central Backbone"
  }
];
function resolveIpGeoLocation(rawIp, headers) {
  const ip = normalizeIpAddress(rawIp);
  const trustLevel = classifyIpVerification(ip);
  if (trustLevel === "loopback_dev") {
    return {
      country: "Indonesia (Local Dev)",
      countryCode: "ID",
      region: "DKI Jakarta",
      city: "Local Dev Host",
      networkLabel: "Loopback Interface",
      trustLevel,
      displayLabel: "Local Dev Host, ID (Loopback)"
    };
  }
  if (trustLevel === "unverified_proxy") {
    return {
      country: "Private / Relay Network",
      countryCode: "ZZ",
      region: "Internal Subnet",
      city: "Unverified Proxy",
      networkLabel: "RFC1918 / CGNAT Relay",
      trustLevel,
      displayLabel: "Unverified Proxy / Private Relay"
    };
  }
  if (trustLevel === "unknown") {
    return {
      country: "Unknown Origin",
      countryCode: "XX",
      region: "Unresolved",
      city: "Unknown",
      networkLabel: "No Routable IP Header",
      trustLevel,
      displayLabel: "Unknown IP Origin"
    };
  }
  const headerCountry = getHeaderSingle(headers, "x-vercel-ip-country") || getHeaderSingle(headers, "cf-ipcountry") || getHeaderSingle(headers, "x-appengine-country");
  const headerCity = getHeaderSingle(headers, "x-vercel-ip-city") || getHeaderSingle(headers, "x-appengine-city");
  const headerRegion = getHeaderSingle(headers, "x-vercel-ip-country-region") || getHeaderSingle(headers, "x-appengine-region");
  if (headerCountry && headerCountry !== "XX" && headerCountry !== "T1") {
    const city = decodeURIComponent(headerCity || headerRegion || headerCountry);
    const countryCode = headerCountry.toUpperCase().slice(0, 4);
    const countryNames = {
      ID: "Indonesia",
      SG: "Singapore",
      US: "United States",
      MY: "Malaysia",
      JP: "Japan",
      AU: "Australia",
      DE: "Germany",
      GB: "United Kingdom"
    };
    const country = countryNames[countryCode] ?? countryCode;
    return {
      country,
      countryCode,
      region: headerRegion || country,
      city,
      networkLabel: "Edge Proxy Geo-Tag",
      trustLevel,
      displayLabel: `${city}, ${countryCode}`
    };
  }
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 36 && b >= 64 && b <= 95 || a === 180 && b >= 240 || a === 182 || a === 114) {
      const city = a === 180 || a === 182 ? "Surabaya" : "Jakarta";
      const region = city === "Surabaya" ? "Jawa Timur" : "DKI Jakarta";
      return {
        country: "Indonesia",
        countryCode: "ID",
        region,
        city,
        networkLabel: a === 36 ? "PT Telkom Indonesia (IndiHome)" : "Indonesia Mobile / ISP",
        trustLevel,
        displayLabel: `${city}, ID`
      };
    }
    if (a === 103 || a === 202 || a === 203) {
      const isSg = b % 3 === 0;
      const city = isSg ? "Singapore" : "Jakarta";
      const code = isSg ? "SG" : "ID";
      return {
        country: isSg ? "Singapore" : "Indonesia",
        countryCode: code,
        region: isSg ? "Central Region" : "DKI Jakarta",
        city,
        networkLabel: "APNIC Regional Block",
        trustLevel,
        displayLabel: `${city}, ${code}`
      };
    }
    if (a === 8 || a === 34 || a === 35 || a === 52 || a === 54 || a === 104) {
      return {
        country: "United States",
        countryCode: "US",
        region: "Cloud / Transit",
        city: "Ashburn",
        networkLabel: "Public Cloud / Transit ASN",
        trustLevel,
        displayLabel: "Ashburn, US (Cloud ASN)"
      };
    }
    const bucket = PUBLIC_REGION_TABLE[(a + b) % PUBLIC_REGION_TABLE.length];
    return {
      ...bucket,
      trustLevel,
      displayLabel: `${bucket.city}, ${bucket.countryCode}`
    };
  }
  return {
    country: "Global IPv6 Transit",
    countryCode: "ID",
    region: "APAC",
    city: "Jakarta",
    networkLabel: "IPv6 Edge",
    trustLevel,
    displayLabel: "Jakarta, ID (IPv6)"
  };
}
function evaluateLoginSecurityEvent(params) {
  let riskScore = 0;
  const riskReasons = [];
  if (params.outcome === "blocked_suspended") {
    riskScore += 80;
    riskReasons.push("Attempted sign-in on a suspended account");
  } else if (params.outcome === "blocked_bot") {
    riskScore += 85;
    riskReasons.push("Blocked automated bot or CAPTCHA failure");
  } else if (params.outcome === "failed_credentials") {
    riskScore += 45;
    riskReasons.push("Invalid email or password verification attempt");
  }
  if (params.fingerprint.deviceType === "headless_bot") {
    riskScore += 50;
    riskReasons.push(`Headless / automated runtime detected (${params.fingerprint.browser})`);
  }
  if (params.ipGeo.trustLevel === "unknown") {
    riskScore += 25;
    riskReasons.push("Origin IP address could not be verified");
  } else if (params.ipGeo.trustLevel === "unverified_proxy") {
    riskScore += 20;
    riskReasons.push("Traffic routed via unverified internal / CGNAT proxy");
  }
  const known = params.knownFingerprints ?? [];
  if (known.length > 0 && !known.includes(params.fingerprint.fingerprintId)) {
    riskScore += 25;
    riskReasons.push(`New unrecognized device fingerprint (${params.fingerprint.fingerprintId})`);
  }
  if (params.lastKnownIp && params.ipGeo.trustLevel === "verified_public") {
    const prevGeo = resolveIpGeoLocation(params.lastKnownIp);
    if (prevGeo.trustLevel === "verified_public" && prevGeo.countryCode !== params.ipGeo.countryCode) {
      riskScore += 22;
      riskReasons.push(
        `Country shift detected (${prevGeo.countryCode} -> ${params.ipGeo.countryCode})`
      );
    }
  }
  riskScore = Math.min(100, Math.max(0, riskScore));
  let category = "login_succeeded";
  if (params.outcome === "blocked_suspended" || params.outcome === "blocked_bot" || riskScore >= 75) {
    category = "login_blocked";
  } else if (params.outcome === "failed_credentials" || riskScore >= 35) {
    category = "login_suspicious";
  }
  if (riskReasons.length === 0) {
    riskReasons.push("Verified session fingerprint and IP origin");
  }
  return {
    category,
    suspiciousLogin: category !== "login_succeeded",
    riskScore,
    riskReasons
  };
}

// src/utils/accountSettingsLogic.ts
var EMAIL_PATTERN2 = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
var PHONE_PATTERN2 = /^[+\d][\d\s\-()]{5,34}$/;
function validateProfileSettingsInput(input, currentAccount) {
  const displayName = (input.displayName ?? "").trim();
  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: "Display name must be between 2 and 100 characters." };
  }
  const rawWhatsapp = (input.whatsapp ?? "").trim();
  if (rawWhatsapp && !PHONE_PATTERN2.test(rawWhatsapp)) {
    return {
      valid: false,
      error: "Enter a valid mobile / WhatsApp number (e.g., +62 812-3456-7890)."
    };
  }
  const whatsapp = rawWhatsapp.slice(0, 40) || void 0;
  const rawContactEmail = (input.contactEmail ?? "").trim();
  let contactEmail;
  if (rawContactEmail) {
    const normalizedContact = normalizeEmail(rawContactEmail);
    if (!EMAIL_PATTERN2.test(normalizedContact) || normalizedContact.length > 160) {
      return { valid: false, error: "Contact email address format is invalid." };
    }
    contactEmail = normalizedContact;
  }
  const businessNote = (input.businessNote ?? "").trim().slice(0, 200) || void 0;
  const currentNormalizedEmail = normalizeEmail(currentAccount.email);
  const requestedEmail = typeof input.email === "string" && input.email.trim().length > 0 ? normalizeEmail(input.email) : currentNormalizedEmail;
  const emailChanged = requestedEmail !== currentNormalizedEmail;
  if (emailChanged) {
    if (!EMAIL_PATTERN2.test(requestedEmail) || requestedEmail.length > 160) {
      return { valid: false, error: "Please enter a valid email address." };
    }
    if (currentAccount.role === "owner" || isOwnerEmail(currentNormalizedEmail)) {
      return {
        valid: false,
        error: "Primary Owner/Admin login email is permanently locked to reynaldijulian05@gmail.com. Use Notification / Contact Email instead."
      };
    }
    if (isOwnerEmail(requestedEmail)) {
      return {
        valid: false,
        error: "reynaldijulian05@gmail.com is reserved exclusively for the Owner/Admin account."
      };
    }
    if (currentAccount.authProvider === "google") {
      return {
        valid: false,
        error: "Google Sign-In accounts use their Google email for login. You can update your Notification / Contact Email instead."
      };
    }
    if (currentAccount.hasPassword && !(input.currentPasswordForEmailChange ?? "").length) {
      return {
        valid: false,
        error: "Enter your current password to confirm changing your login email address."
      };
    }
  }
  return {
    valid: true,
    displayName,
    nextEmail: requestedEmail,
    emailChanged,
    contactEmail,
    whatsapp,
    businessNote
  };
}
function validatePasswordChangeInput(input, options) {
  const minLength = options.isOwner ? 10 : 8;
  const currentPassword = input.currentPassword ?? "";
  const newPassword = input.newPassword ?? "";
  const confirmPassword = input.confirmPassword ?? "";
  if (options.hasExistingPassword && currentPassword.length === 0) {
    return { valid: false, error: "Current password is required to set a new password." };
  }
  if (newPassword.length < minLength || newPassword.length > 128) {
    return {
      valid: false,
      error: `New password must be at least ${minLength} characters long.`
    };
  }
  if (newPassword !== confirmPassword) {
    return { valid: false, error: "New password and confirmation do not match." };
  }
  if (options.hasExistingPassword && currentPassword === newPassword) {
    return {
      valid: false,
      error: "New password must be different from your current password."
    };
  }
  return { valid: true };
}

// server/multiTenantSecurityService.ts
import crypto3 from "node:crypto";
import fs3 from "node:fs/promises";
import path3 from "node:path";

// src/utils/posLogic.ts
function flattenStoreProducts(store) {
  const result = [];
  let idx = 1;
  for (const cat of store.categories) {
    for (const item of cat.items) {
      result.push({
        ...item,
        indexNumber: idx++,
        categoryName: cat.name
      });
    }
  }
  return result;
}
var DISCORD_PERMISSION_FLAGS = {
  VIEW_CHANNEL: {
    label: "View Channels",
    bit: 1n << 10n,
    description: "Read store channels and customer support tickets"
  },
  SEND_MESSAGES: {
    label: "Send Messages",
    bit: 1n << 11n,
    description: "Reply to customer inquiries and post order receipts"
  },
  EMBED_LINKS: {
    label: "Embed Links",
    bit: 1n << 14n,
    description: "Render rich product cards, images, and tracking embeds"
  },
  ATTACH_FILES: {
    label: "Attach Files",
    bit: 1n << 15n,
    description: "Send invoice receipts and QRIS payment images"
  },
  READ_MESSAGE_HISTORY: {
    label: "Read Message History",
    bit: 1n << 16n,
    description: "Keep multi-turn context across ongoing conversations"
  },
  ADD_REACTIONS: {
    label: "Add Reactions",
    bit: 1n << 6n,
    description: "Confirm quick item taps and ticket acknowledgements"
  },
  SEND_MESSAGES_IN_THREADS: {
    label: "Send Messages in Threads",
    bit: 1n << 38n,
    description: "Handle private per-customer checkout threads cleanly"
  },
  CREATE_PRIVATE_THREADS: {
    label: "Create Private Threads",
    bit: 1n << 36n,
    description: "Open isolated checkout rooms for sensitive payment proofs"
  }
};
var DEFAULT_PAYMENT_CATALOG = [
  {
    id: "qris",
    label: "QRIS (All Banks & E-Wallets)",
    providerType: "qris",
    accountHint: "NMID Verified \xB7 Instant Confirmation",
    subtitle: "Scan with GoPay, OVO, DANA, ShopeePay, BCA, Mandiri, BRI",
    enabled: true,
    order: 0
  },
  {
    id: "bca",
    label: "BCA Virtual Account (KlikBCA Bisnis)",
    providerType: "bank",
    accountHint: "Auto-Generated Per Order",
    subtitle: "Instant automated VA settlement",
    enabled: true,
    order: 1
  },
  {
    id: "mandiri",
    label: "Bank Mandiri Virtual Account",
    providerType: "bank",
    accountHint: "Livin\u2019 by Mandiri Compatible",
    subtitle: "Bank transfer with automatic reconciliation",
    enabled: false,
    order: 2
  },
  {
    id: "gopay",
    label: "GoPay Instant Checkout",
    providerType: "ewallet",
    accountHint: "Direct Mobile Deep-Link",
    subtitle: "One-tap approval via Gojek app",
    enabled: false,
    order: 3
  },
  {
    id: "dana",
    label: "DANA Digital Wallet",
    providerType: "ewallet",
    accountHint: "Direct E-Wallet Binding",
    subtitle: "Zero admin fee instant wallet payment",
    enabled: true,
    order: 4
  }
];

// src/utils/posQrLogic.ts
function computeEmvCoCrc16(payloadWithTag63Header) {
  let crc = 65535;
  for (let i = 0; i < payloadWithTag63Header.length; i += 1) {
    crc ^= (payloadWithTag63Header.charCodeAt(i) & 255) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 32768) !== 0) {
        crc = (crc << 1 ^ 4129) & 65535;
      } else {
        crc = crc << 1 & 65535;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function parseEmvCoTlvEntries(rawPayload) {
  const clean = rawPayload.trim();
  if (clean.length < 16) return null;
  const entries = [];
  let cursor = 0;
  while (cursor < clean.length) {
    if (cursor + 4 > clean.length) return null;
    const tag = clean.slice(cursor, cursor + 2);
    const lenStr = clean.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return null;
    }
    const len = Number(lenStr);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > clean.length) return null;
    const value = clean.slice(valueStart, valueEnd);
    entries.push({ tag, value });
    cursor = valueEnd;
  }
  return entries;
}
function validateEmvCoQrisPayload(rawPayload) {
  const trimmed = rawPayload.trim();
  const entries = parseEmvCoTlvEntries(trimmed);
  if (!entries) {
    return {
      valid: false,
      error: "Invalid EMVCo MPM QRIS TLV structure. Paste the exact string from QRMS / BCA Merchant."
    };
  }
  const byTag = new Map(entries.map((e) => [e.tag, e.value]));
  if (byTag.get("00") !== "01") {
    return { valid: false, error: 'EMVCo Tag 00 must be "01".' };
  }
  const hasMerchantAccount = entries.some((e) => {
    const num = Number(e.tag);
    return num >= 26 && num <= 51 && e.value.length >= 6;
  });
  if (!hasMerchantAccount) {
    return {
      valid: false,
      error: "EMVCo QRIS missing acquirer Merchant Account Information (Tag 26\u201351)."
    };
  }
  if (byTag.get("53") !== "360") {
    return { valid: false, error: 'QRIS Currency Code (Tag 53) must be "360" (IDR).' };
  }
  if (byTag.get("58") !== "ID") {
    return { valid: false, error: 'QRIS Country Code (Tag 58) must be "ID".' };
  }
  if (!byTag.get("59")) {
    return { valid: false, error: "QRIS Merchant Name (Tag 59) is required." };
  }
  if (!byTag.get("60")) {
    return { valid: false, error: "QRIS Merchant City (Tag 60) is required." };
  }
  const crcEntry = entries[entries.length - 1];
  if (!crcEntry || crcEntry.tag !== "63" || !/^[0-9A-F]{4}$/i.test(crcEntry.value)) {
    return { valid: false, error: "QRIS payload must end with Tag 63 4-character hex CRC." };
  }
  const bodyWithoutCrcVal = trimmed.slice(0, trimmed.length - 4);
  const expectedCrc = computeEmvCoCrc16(bodyWithoutCrcVal);
  if (crcEntry.value.toUpperCase() !== expectedCrc) {
    return {
      valid: false,
      error: `QRIS Tag 63 CRC-16 mismatch (expected ${expectedCrc}, got ${crcEntry.value.toUpperCase()}).`
    };
  }
  return {
    valid: true,
    merchantName: byTag.get("59"),
    merchantCity: byTag.get("60"),
    nmid: byTag.get("51")?.slice(0, 36)
  };
}
function validateMerchantPaymentCertificationInput(input) {
  if (!input.acquirerName.trim() || !input.merchantName.trim() || !input.merchantCity.trim()) {
    return {
      valid: false,
      error: "Acquirer / Bank name, Registered Merchant Name, and Merchant City are required."
    };
  }
  if (!/^\d{4}$/.test(input.settlementAccountLast4.trim())) {
    return {
      valid: false,
      error: "Provide the last 4 digits of the verified business settlement bank account."
    };
  }
  if (input.settlementHolderName.trim().length < 3) {
    return {
      valid: false,
      error: "Settlement account holder name is required for merchant verification."
    };
  }
  if (input.customBrandLogoDataUrl) {
    if (!/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(input.customBrandLogoDataUrl)) {
      return { valid: false, error: "Custom brand logo must be a PNG, JPG, or WEBP image." };
    }
  }
  if (input.mode === "qris_uploaded_image") {
    const img = (input.uploadedQrImageDataUrl ?? "").trim();
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(img)) {
      return {
        valid: false,
        error: "Upload your official QRIS image (PNG/JPG/WEBP from Merchant BCA / ASPI acquirer)."
      };
    }
    const nmid = (input.nmid ?? "").trim();
    if (nmid.length < 6) {
      return {
        valid: false,
        error: "Enter your official QRIS NMID / Acquirer Merchant ID (e.g., ID1020030040056)."
      };
    }
    return { valid: true };
  }
  if (input.mode === "qris_emvco_payload") {
    const raw = (input.emvcoStaticPayload ?? "").trim();
    const emvCheck = validateEmvCoQrisPayload(raw);
    if (!emvCheck.valid) {
      return { valid: false, error: emvCheck.error };
    }
    return { valid: true };
  }
  const corpId = (input.bcaCorporateId ?? "").trim();
  const vaNum = (input.virtualAccountNumber ?? "").replace(/\s+/g, "");
  if (corpId.length < 4 || corpId.length > 32) {
    return {
      valid: false,
      error: "Enter your certified KlikBCA Bisnis Corporate ID / BCA Company Code."
    };
  }
  if (!/^\d{8,20}$/.test(vaNum)) {
    return {
      valid: false,
      error: "Virtual Account number must be 8\u201320 numeric digits from your BCA / KlikBCA Bisnis agreement (placeholders like XXXX are blocked)."
    };
  }
  return { valid: true };
}

// src/utils/visualCaptchaSvg.ts
var CAPTCHA_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
var GLYPH_STROKES = {
  "0": [
    [
      [10, 2],
      [16, 4],
      [18, 15],
      [16, 26],
      [10, 28],
      [4, 26],
      [2, 15],
      [4, 4],
      [10, 2]
    ],
    [
      [5, 22],
      [15, 8]
    ]
  ],
  "1": [
    [
      [6, 7],
      [11, 2],
      [11, 28]
    ],
    [
      [5, 28],
      [17, 28]
    ]
  ],
  "2": [
    [
      [3, 8],
      [6, 3],
      [13, 2],
      [17, 6],
      [17, 11],
      [11, 18],
      [3, 28],
      [18, 28]
    ]
  ],
  "3": [
    [
      [4, 6],
      [9, 2],
      [15, 3],
      [17, 8],
      [14, 13],
      [9, 14]
    ],
    [
      [9, 14],
      [15, 16],
      [18, 21],
      [15, 27],
      [8, 28],
      [3, 25]
    ]
  ],
  "4": [
    [
      [14, 28],
      [14, 2],
      [3, 19],
      [18, 19]
    ]
  ],
  "5": [
    [
      [17, 2],
      [5, 2],
      [4, 13],
      [12, 12],
      [17, 16],
      [17, 23],
      [12, 28],
      [5, 27],
      [3, 24]
    ]
  ],
  "6": [
    [
      [15, 4],
      [10, 2],
      [5, 6],
      [3, 15],
      [4, 24],
      [10, 28],
      [16, 25],
      [17, 19],
      [13, 14],
      [6, 15],
      [3, 19]
    ]
  ],
  "7": [
    [
      [3, 3],
      [18, 3],
      [9, 28]
    ],
    [
      [7, 15],
      [15, 15]
    ]
  ],
  "8": [
    [
      [10, 14],
      [5, 11],
      [4, 6],
      [10, 2],
      [16, 6],
      [15, 11],
      [10, 14],
      [4, 18],
      [3, 24],
      [10, 28],
      [17, 24],
      [16, 18],
      [10, 14]
    ]
  ],
  "9": [
    [
      [17, 11],
      [14, 15],
      [8, 16],
      [3, 12],
      [4, 5],
      [10, 2],
      [16, 5],
      [17, 14],
      [15, 24],
      [10, 28],
      [5, 26]
    ]
  ],
  "+": [
    [
      [10, 7],
      [10, 23]
    ],
    [
      [2, 15],
      [18, 15]
    ]
  ],
  "-": [
    [
      [3, 15],
      [17, 15]
    ]
  ],
  "=": [
    [
      [3, 11],
      [17, 11]
    ],
    [
      [3, 19],
      [17, 19]
    ]
  ],
  "?": [
    [
      [4, 8],
      [7, 3],
      [13, 2],
      [17, 6],
      [16, 12],
      [11, 15],
      [10, 20]
    ],
    [
      [10, 25],
      [10, 28]
    ]
  ],
  A: [
    [
      [2, 28],
      [10, 2],
      [18, 28]
    ],
    [
      [5, 19],
      [15, 19]
    ]
  ],
  B: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [16, 12],
      [12, 14],
      [4, 14]
    ],
    [
      [12, 14],
      [17, 17],
      [18, 23],
      [13, 28],
      [4, 28]
    ]
  ],
  C: [
    [
      [17, 7],
      [12, 2],
      [6, 4],
      [3, 15],
      [6, 26],
      [12, 28],
      [17, 24]
    ]
  ],
  D: [
    [
      [4, 28],
      [4, 2],
      [12, 3],
      [17, 9],
      [17, 21],
      [12, 27],
      [4, 28]
    ]
  ],
  E: [
    [
      [17, 2],
      [4, 2],
      [4, 28],
      [17, 28]
    ],
    [
      [4, 15],
      [14, 15]
    ]
  ],
  F: [
    [
      [17, 2],
      [4, 2],
      [4, 28]
    ],
    [
      [4, 15],
      [14, 15]
    ]
  ],
  G: [
    [
      [17, 7],
      [12, 2],
      [5, 5],
      [3, 15],
      [5, 25],
      [12, 28],
      [17, 24],
      [17, 16],
      [11, 16]
    ]
  ],
  H: [
    [
      [4, 2],
      [4, 28]
    ],
    [
      [16, 2],
      [16, 28]
    ],
    [
      [4, 15],
      [16, 15]
    ]
  ],
  I: [
    [
      [6, 2],
      [14, 2]
    ],
    [
      [10, 2],
      [10, 28]
    ],
    [
      [6, 28],
      [14, 28]
    ]
  ],
  J: [
    [
      [6, 2],
      [17, 2]
    ],
    [
      [14, 2],
      [14, 22],
      [10, 28],
      [5, 27],
      [3, 22]
    ]
  ],
  K: [
    [
      [4, 2],
      [4, 28]
    ],
    [
      [17, 2],
      [4, 16],
      [17, 28]
    ]
  ],
  L: [
    [
      [4, 2],
      [4, 28],
      [17, 28]
    ]
  ],
  M: [
    [
      [2, 28],
      [4, 2],
      [10, 17],
      [16, 2],
      [18, 28]
    ]
  ],
  N: [
    [
      [4, 28],
      [4, 2],
      [16, 28],
      [16, 2]
    ]
  ],
  O: [
    [
      [10, 2],
      [16, 5],
      [18, 15],
      [16, 25],
      [10, 28],
      [4, 25],
      [2, 15],
      [4, 5],
      [10, 2]
    ]
  ],
  P: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [17, 12],
      [13, 16],
      [4, 16]
    ]
  ],
  Q: [
    [
      [10, 2],
      [16, 5],
      [18, 15],
      [16, 25],
      [10, 28],
      [4, 25],
      [2, 15],
      [4, 5],
      [10, 2]
    ],
    [
      [12, 21],
      [19, 29]
    ]
  ],
  R: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [17, 12],
      [12, 16],
      [4, 16]
    ],
    [
      [11, 16],
      [18, 28]
    ]
  ],
  S: [
    [
      [16, 6],
      [12, 2],
      [6, 3],
      [4, 8],
      [6, 13],
      [14, 16],
      [17, 21],
      [14, 27],
      [8, 28],
      [3, 24]
    ]
  ],
  T: [
    [
      [2, 2],
      [18, 2]
    ],
    [
      [10, 2],
      [10, 28]
    ]
  ],
  U: [
    [
      [4, 2],
      [4, 21],
      [7, 27],
      [13, 27],
      [16, 21],
      [16, 2]
    ]
  ],
  V: [
    [
      [3, 2],
      [10, 28],
      [17, 2]
    ]
  ],
  W: [
    [
      [2, 2],
      [6, 28],
      [10, 14],
      [14, 28],
      [18, 2]
    ]
  ],
  X: [
    [
      [3, 2],
      [17, 28]
    ],
    [
      [17, 2],
      [3, 28]
    ]
  ],
  Y: [
    [
      [3, 2],
      [10, 14],
      [17, 2]
    ],
    [
      [10, 14],
      [10, 28]
    ]
  ],
  Z: [
    [
      [3, 2],
      [17, 2],
      [3, 28],
      [17, 28]
    ]
  ]
};
function createSeededRng(seedHex) {
  let state = 2166136261;
  const input = seedHex || "tsn-captcha-seed";
  for (let i = 0; i < input.length; i++) {
    state ^= input.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  if (state === 0) state = 1831565813;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function encodeBase64Utf8(str) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
function round1(n) {
  return (Math.round(n * 10) / 10).toString();
}
function generateCaptchaCode(length, randomSeedHex) {
  const rng = createSeededRng(randomSeedHex);
  const count = Math.max(4, Math.min(10, Math.floor(length)));
  let code = "";
  for (let i = 0; i < count; i++) {
    const idx = Math.floor(rng() * CAPTCHA_CODE_ALPHABET.length);
    code += CAPTCHA_CODE_ALPHABET[idx];
  }
  return code;
}
function renderObfuscatedCaptchaSvg(secretText, seedHex = "9f4a21c8e7b3") {
  const rng = createSeededRng(`${seedHex}:${secretText.length}`);
  const chars = secretText.toUpperCase().split("");
  const charStep = 26;
  const paddingX = 20;
  const width = Math.max(220, paddingX * 2 + chars.length * charStep);
  const height = 74;
  const inkPalette = ["#0f172a", "#1e293b", "#1e1b4b", "#312e81", "#1e3a8a"];
  const bgLines = [];
  const fgLines = [];
  const speckles = [];
  const glyphPaths = [];
  for (let x = 14; x < width; x += 22) {
    const jitter = (rng() - 0.5) * 10;
    bgLines.push(
      `<path d="M ${round1(x)} 0 Q ${round1(x + jitter)} ${round1(height / 2)} ${round1(x - jitter)} ${height}" fill="none" stroke="#cbd5e1" stroke-width="0.9" opacity="0.55"/>`
    );
  }
  for (let y = 14; y < height; y += 18) {
    const jitter = (rng() - 0.5) * 8;
    bgLines.push(
      `<path d="M 0 ${round1(y)} Q ${round1(width / 2)} ${round1(y + jitter)} ${width} ${round1(y - jitter)}" fill="none" stroke="#cbd5e1" stroke-width="0.8" opacity="0.5"/>`
    );
  }
  chars.forEach((ch, idx) => {
    const strokes = GLYPH_STROKES[ch];
    if (!strokes) return;
    const cx = paddingX + idx * charStep + charStep * 0.45 + (rng() - 0.5) * 3.2;
    const cy = height * 0.52 + (rng() - 0.5) * 8;
    const angleRad = (rng() - 0.5) * 30 * Math.PI / 180;
    const scaleX = 0.92 + rng() * 0.22;
    const scaleY = 0.94 + rng() * 0.22;
    const skewX = (rng() - 0.5) * 0.16;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const ink = inkPalette[Math.floor(rng() * inkPalette.length)];
    const strokeWidth = 3.1 + rng() * 1.1;
    const transformPoint = (px, py) => {
      const lx = (px - 10) * scaleX + (py - 15) * skewX;
      const ly = (py - 15) * scaleY;
      const rx = lx * cosA - ly * sinA + cx + (rng() - 0.5) * 1.15;
      const ry = lx * sinA + ly * cosA + cy + (rng() - 0.5) * 1.15;
      return [rx, ry];
    };
    for (const stroke of strokes) {
      if (stroke.length < 2) continue;
      const pts = stroke.map(([px, py]) => transformPoint(px, py));
      let d = `M ${round1(pts[0][0])} ${round1(pts[0][1])}`;
      if (pts.length === 2) {
        const mx = (pts[0][0] + pts[1][0]) / 2 + (rng() - 0.5) * 2.1;
        const my = (pts[0][1] + pts[1][1]) / 2 + (rng() - 0.5) * 2.1;
        d += ` Q ${round1(mx)} ${round1(my)} ${round1(pts[1][0])} ${round1(pts[1][1])}`;
      } else {
        for (let i = 1; i < pts.length; i++) {
          const prev = pts[i - 1];
          const curr = pts[i];
          const mx = (prev[0] + curr[0]) / 2 + (rng() - 0.5) * 1.4;
          const my = (prev[1] + curr[1]) / 2 + (rng() - 0.5) * 1.4;
          d += ` Q ${round1(mx)} ${round1(my)} ${round1(curr[0])} ${round1(curr[1])}`;
        }
      }
      glyphPaths.push(
        `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${round1(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }
  });
  const curveCount = 4;
  for (let i = 0; i < curveCount; i++) {
    const y1 = 10 + rng() * (height - 20);
    const y2 = 10 + rng() * (height - 20);
    const cy1 = 4 + rng() * (height - 8);
    const cy2 = 4 + rng() * (height - 8);
    const cx1 = width * (0.25 + rng() * 0.2);
    const cx2 = width * (0.58 + rng() * 0.2);
    const strokeCol = i % 2 === 0 ? "#6366f1" : "#64748b";
    fgLines.push(
      `<path d="M 4 ${round1(y1)} C ${round1(cx1)} ${round1(cy1)} ${round1(cx2)} ${round1(cy2)} ${width - 4} ${round1(y2)}" fill="none" stroke="${strokeCol}" stroke-width="${round1(1.1 + rng() * 0.7)}" opacity="0.45"/>`
    );
  }
  for (let i = 0; i < 38; i++) {
    const x = 6 + rng() * (width - 12);
    const y = 6 + rng() * (height - 12);
    const r = 0.8 + rng() * 1.3;
    const fill = i % 3 === 0 ? "#4f46e5" : "#475569";
    speckles.push(
      `<circle cx="${round1(x)}" cy="${round1(y)}" r="${round1(r)}" fill="${fill}" opacity="0.38"/>`
    );
  }
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">`,
    `<defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f8fafc"/><stop offset="50%" stop-color="#eef2ff"/><stop offset="100%" stop-color="#f1f5f9"/></linearGradient></defs>`,
    `<rect width="${width}" height="${height}" rx="8" fill="url(#bg)"/>`,
    ...bgLines,
    ...glyphPaths,
    ...fgLines,
    ...speckles,
    `</svg>`
  ].join("");
  return {
    svg,
    dataUrl: `data:image/svg+xml;base64,${encodeBase64Utf8(svg)}`,
    width,
    height
  };
}

// src/utils/exploreDemoLogic.ts
var DEMO_SANDBOX_TTL_MS = 2 * 60 * 60 * 1e3;
var DEMO_STORE_ID_PREFIX = "demo-";
var DEMO_EMAIL_DOMAIN = "demo.tsnchatbot.local";
function isDemoStoreRecord(store) {
  return Boolean(store.isDemoStore || store.id.startsWith(DEMO_STORE_ID_PREFIX));
}
function isDemoAccountRecord(account) {
  return Boolean(
    account.isDemoAccount || account.uid.startsWith("demo-biz-") || account.uid.startsWith("demo-wrk-") || account.email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`)
  );
}
function isDemoTimestampExpired(expiresAtIso, nowMs = Date.now()) {
  if (!expiresAtIso || typeof expiresAtIso !== "string") return false;
  const parsed = Date.parse(expiresAtIso);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}
function isDemoAccountExpired(account, nowMs = Date.now()) {
  if (!isDemoAccountRecord(account)) return false;
  return isDemoTimestampExpired(account.demoExpiresAt, nowMs);
}
function isDemoStoreExpired(store, nowMs = Date.now()) {
  if (!isDemoStoreRecord(store)) return false;
  return isDemoTimestampExpired(store.demoExpiresAt, nowMs);
}
function buildDemoSandboxStoreTemplate(params) {
  const cleanStoreId = params.storeId.trim();
  return {
    id: cleanStoreId,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    maxWorkers: 3,
    storeName: "Nusantara Gadget Studio (Demo)",
    businessType: "Smartphones & Accessories (Demo Sandbox)",
    ownerName: params.ownerName,
    status: "online",
    operatingHours: "09:00 - 21:00 WIB (Mon-Sun)",
    greetingMessage: "Welcome to Nusantara Gadget Studio (Demo)! Ask about catalog items, stock availability, or place a sample order.",
    storeLocationEnabled: true,
    storeLocation: "Ruko Mangga Dua Mall Lt. 2, Jakarta Pusat (Demo Address)",
    originDistrictId: "dki-jakarta-pusat",
    requiresShipping: true,
    lowStockThreshold: 5,
    isDemoStore: true,
    demoExpiresAt: params.expiresAtIso,
    deliveryZones: [
      {
        id: `zone-${cleanStoreId}-jkt`,
        label: "Jabodetabek Same-Day Courier",
        distanceRange: "0 - 30 km",
        fee: 25e3,
        estimatedEta: "3 - 6 hours"
      },
      {
        id: `zone-${cleanStoreId}-reg`,
        label: "National Regular (JNE / J&T / SiCepat)",
        distanceRange: "Domestic Indonesia",
        fee: 22e3,
        estimatedEta: "1 - 3 business days"
      }
    ],
    categories: [
      {
        id: `cat-${cleanStoreId}-phones`,
        name: "Smartphones",
        items: [
          {
            id: `prod-${cleanStoreId}-a56`,
            name: "Galaxy A56 5G 128GB (Demo)",
            price: 5999e3,
            description: "120Hz AMOLED display, 5000mAh battery, official demo catalog item.",
            imageUrl: "/src/assets/images/product_galaxy_a56_1795789155222.jpg",
            stock: 18
          },
          {
            id: `prod-${cleanStoreId}-s25`,
            name: "Flagship Pro 512GB (Demo)",
            price: 16499e3,
            description: "Flagship titanium smartphone with telephoto optics and fast charging.",
            imageUrl: "",
            stock: 3
            // Deliberately below threshold (5) so Low-Stock Alerts light up immediately
          }
        ]
      },
      {
        id: `cat-${cleanStoreId}-acc`,
        name: "Chargers & Audio",
        items: [
          {
            id: `prod-${cleanStoreId}-45w`,
            name: "45W PD Super Fast Charger (Demo)",
            price: 449e3,
            description: "Dual USB-C GaN travel adapter with braided cable.",
            imageUrl: "",
            stock: 14
          },
          {
            id: `prod-${cleanStoreId}-buds`,
            name: "Studio ANC Wireless Earbuds (Demo)",
            price: 1299e3,
            description: "Active noise cancellation with 32h charging case.",
            imageUrl: "",
            stock: 4
          }
        ]
      }
    ],
    paymentMethods: DEFAULT_PAYMENT_CATALOG.map((item, idx) => ({
      ...item,
      enabled: item.id === "qris" || item.id === "bca" || item.id === "dana",
      order: idx
    })),
    channels: [
      {
        id: `ch-${cleanStoreId}-wa`,
        name: "WhatsApp Official (Demo)",
        type: "whatsapp",
        value: "6281200001234",
        logoBadge: "WA",
        accentHex: "#16A34A"
      },
      {
        id: `ch-${cleanStoreId}-ig`,
        name: "Instagram Shop (Demo)",
        type: "instagram",
        value: "https://instagram.com/tsnchatbot.demo",
        logoBadge: "IG",
        accentHex: "#E11D48"
      }
    ],
    supportContactLabel: "WhatsApp Demo Support Desk",
    supportContactUrl: "https://wa.me/6281200001234",
    discordConfig: {
      applicationId: params.applicationId,
      publicKey: params.publicKey,
      oauthClientId: params.applicationId,
      botHandle: `DemoStoreBot#${params.botPin}`,
      tokenConfigured: false,
      tokenFingerprint: "Demo Sandbox",
      intents: {
        messageContent: true,
        guildMembers: false,
        guildPresences: false
      },
      installType: "guild",
      selectedScopes: ["bot", "applications.commands"],
      selectedPermissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "EMBED_LINKS"]
    },
    stats: {
      activeChatsToday: 18,
      ordersThisMonth: 42,
      monthlyRevenueBase: 645e5,
      avgResponseMs: 245,
      uptimePct: 99.8
    }
  };
}

// server/multiTenantSecurityService.ts
var SECURITY_DIR = path3.resolve(process.cwd(), "data", "security");
var WORKER_BINDINGS_FILE = path3.resolve(SECURITY_DIR, "worker-bindings.json");
var STORE_REQUESTS_FILE = path3.resolve(SECURITY_DIR, "store-requests.json");
var TELEMETRY_FILE = path3.resolve(SECURITY_DIR, "submission-telemetry.json");
var ACTIVITY_LOGS_FILE = path3.resolve(SECURITY_DIR, "activity-logs.json");
var CUSTOM_STORES_FILE = path3.resolve(SECURITY_DIR, "custom-stores.json");
var MERCHANT_CERTS_FILE = path3.resolve(SECURITY_DIR, "merchant-certs.json");
var VERIFICATION_OTPS_FILE = path3.resolve(SECURITY_DIR, "verification-otps.json");
var EPHEMERAL_SECURITY_SECRET = crypto3.randomBytes(32).toString("hex");
function getSecuritySecret() {
  const envSecret = (process.env.AUTH_SESSION_SECRET ?? "").trim();
  return envSecret.length >= 16 ? envSecret : EPHEMERAL_SECURITY_SECRET;
}
function assertConfinedSecurityPath(filePath) {
  const resolved = path3.resolve(filePath);
  if (!resolved.startsWith(SECURITY_DIR + path3.sep)) {
    throw new Error("Blocked security state path outside confined directory.");
  }
}
async function readJsonArray(filePath) {
  assertConfinedSecurityPath(filePath);
  try {
    const raw = await fs3.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function writeJsonArray(filePath, data) {
  assertConfinedSecurityPath(filePath);
  await fs3.mkdir(SECURITY_DIR, { recursive: true });
  await fs3.writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
}
async function readJsonMap(filePath) {
  assertConfinedSecurityPath(filePath);
  try {
    const raw = await fs3.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
async function writeJsonMap(filePath, data) {
  assertConfinedSecurityPath(filePath);
  await fs3.mkdir(SECURITY_DIR, { recursive: true });
  await fs3.writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
}
var MultiTenantSecurityService = class {
  signPayload(payload) {
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = crypto3.createHmac("sha256", getSecuritySecret()).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
  }
  verifySignedPayload(token) {
    if (!token || typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expected = crypto3.createHmac("sha256", getSecuritySecret()).update(encoded).digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !crypto3.timingSafeEqual(a, b)) return null;
    try {
      return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
      return null;
    }
  }
  issueCaptchaChallenge(variant = "math") {
    const issuedAtMs = Date.now();
    const expiresAtMs = issuedAtMs + VERIFICATION_CODE_TTL_MS;
    const challengeId = `chg-${crypto3.randomBytes(5).toString("hex")}`;
    const seedHex = crypto3.randomBytes(12).toString("hex");
    if (variant === "code") {
      const code = generateCaptchaCode(6, crypto3.randomBytes(12).toString("hex"));
      const rendered2 = renderObfuscatedCaptchaSvg(code, seedHex);
      const challengeToken2 = this.signPayload({
        challengeId,
        variant: "code",
        expected: code,
        exp: expiresAtMs
      });
      return {
        challengeId,
        question: "Enter the 6-character security code shown in the image",
        hint: "Read the distorted anti-bot image and type all 6 characters (case-insensitive).",
        imageDataUrl: rendered2.dataUrl,
        challengeType: "code_image",
        issuedAt: new Date(issuedAtMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        challengeToken: challengeToken2
      };
    }
    const useSubtraction = crypto3.randomInt(0, 2) === 1;
    let a = crypto3.randomInt(3, 19);
    let b = crypto3.randomInt(2, 14);
    if (useSubtraction && b >= a) {
      const tmp = a;
      a = b + crypto3.randomInt(2, 9);
      b = tmp;
    }
    const answerNum = useSubtraction ? a - b : a + b;
    const expression = `${a}${useSubtraction ? "-" : "+"}${b}=?`;
    const rendered = renderObfuscatedCaptchaSvg(expression, seedHex);
    const challengeToken = this.signPayload({
      challengeId,
      variant: "math",
      expected: String(answerNum),
      exp: expiresAtMs
    });
    return {
      challengeId,
      question: "Solve the math expression shown in the security image",
      hint: "Read the distorted anti-bot image and enter the numeric result.",
      imageDataUrl: rendered.dataUrl,
      challengeType: "math_image",
      issuedAt: new Date(issuedAtMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      challengeToken
    };
  }
  verifyCaptchaChallengeDetailed(challengeToken, answer) {
    if (!challengeToken || typeof answer !== "string") return { valid: false };
    const parsed = this.verifySignedPayload(challengeToken);
    if (!parsed || Date.now() > parsed.exp) return { valid: false };
    const variant = parsed.variant === "code" ? "code" : "math";
    const trimmed = answer.trim();
    if (!trimmed) return { valid: false };
    if (variant === "code") {
      const normalizedInput = trimmed.replace(/\s+/g, "").toUpperCase();
      const expectedStr = String(parsed.expected).trim().toUpperCase();
      const aBuf = Buffer.from(normalizedInput, "utf8");
      const bBuf = Buffer.from(expectedStr, "utf8");
      if (aBuf.length !== bBuf.length || !crypto3.timingSafeEqual(aBuf, bBuf)) {
        return { valid: false };
      }
      return { valid: true, challengeId: parsed.challengeId, variant };
    }
    const numeric = Number(trimmed);
    const expectedNum = Number(parsed.expected);
    if (!Number.isFinite(numeric) || !Number.isFinite(expectedNum) || numeric !== expectedNum) {
      return { valid: false };
    }
    return { valid: true, challengeId: parsed.challengeId, variant };
  }
  verifyCaptchaChallenge(challengeToken, answer) {
    return this.verifyCaptchaChallengeDetailed(challengeToken, answer).valid;
  }
  verifyDoubleCaptchaChallenges(firstToken, firstAnswer, secondToken, secondAnswer) {
    const first = this.verifyCaptchaChallengeDetailed(firstToken, firstAnswer);
    const second = this.verifyCaptchaChallengeDetailed(secondToken, secondAnswer);
    if (!first.valid || !second.valid) return false;
    if (!first.challengeId || !second.challengeId) return false;
    return first.challengeId !== second.challengeId;
  }
  async recordSubmissionTelemetry(params) {
    const captchaPassed = params.requireSecondCaptcha ? this.verifyDoubleCaptchaChallenges(
      params.captchaToken,
      params.captchaAnswer,
      params.secondCaptchaToken,
      params.secondCaptchaAnswer
    ) : this.verifyCaptchaChallenge(params.captchaToken, params.captchaAnswer);
    const telemetry = evaluateSubmissionTelemetry({
      id: `tel-${Date.now()}-${crypto3.randomBytes(3).toString("hex")}`,
      formType: params.formType,
      actorEmail: params.actorEmail,
      actorDisplayName: params.actorDisplayName,
      targetStoreId: params.targetStoreId,
      ownerUidScope: params.ownerUidScope,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaPassed,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs
    });
    const existing = await readJsonArray(TELEMETRY_FILE);
    existing.unshift(telemetry);
    await writeJsonArray(TELEMETRY_FILE, existing.slice(0, 500));
    return telemetry;
  }
  async listTelemetryForActor(actor, allStores) {
    const records = await readJsonArray(TELEMETRY_FILE);
    if (actor.role === "owner" || isOwnerEmail(actor.email)) {
      return records;
    }
    if (resolveAccountCategory(actor) !== "business_owner") {
      return [];
    }
    const ownedIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return records.filter(
      (r) => r.ownerUidScope === actor.uid || r.targetStoreId && ownedIds.has(r.targetStoreId) || r.actorEmail && normalizeEmail(r.actorEmail) === normalizeEmail(actor.email)
    );
  }
  async appendActivityLog(params) {
    const entry = {
      id: `act-srv-${Date.now()}-${crypto3.randomBytes(3).toString("hex")}`,
      category: params.category,
      actor: (params.actor || "System").trim().slice(0, 160),
      storeId: params.storeId,
      storeName: params.storeName,
      title: params.title.trim().slice(0, 140),
      detail: params.detail.trim().slice(0, 500),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      ipAddress: params.ipAddress,
      geoLocation: params.geoLocation,
      deviceFingerprint: params.deviceFingerprint,
      suspiciousLogin: params.suspiciousLogin,
      riskScore: params.riskScore,
      riskReasons: params.riskReasons
    };
    const existing = await readJsonArray(ACTIVITY_LOGS_FILE);
    existing.unshift(entry);
    await writeJsonArray(ACTIVITY_LOGS_FILE, existing.slice(0, 300));
    return entry;
  }
  async listActivityLogsForActor(actor, allStores) {
    const entries = await readJsonArray(ACTIVITY_LOGS_FILE);
    if (actor.role === "owner" || isOwnerEmail(actor.email)) {
      return entries;
    }
    if (resolveAccountCategory(actor) !== "business_owner") {
      return [];
    }
    const ownedIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid || actor.assignedStoreIds.includes(s.id)).map((s) => s.id)
    );
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const workerEmails = new Set(
      bindings.filter((b) => b.ownerUid === actor.uid || ownedIds.has(b.storeId)).map((b) => normalizeEmail(b.workerEmail)).filter((email) => email && email !== "*")
    );
    const actorEmailLower = normalizeEmail(actor.email);
    return entries.filter((entry) => {
      if (entry.storeId && ownedIds.has(entry.storeId)) return true;
      const entryActor = normalizeEmail(entry.actor ?? "");
      if (entryActor === actorEmailLower) return true;
      if (workerEmails.has(entryActor)) return true;
      return false;
    });
  }
  async issueDualVerificationCodes(params) {
    const cleanEmail = normalizeEmail(params.email || params.actor.email || "");
    const cleanPhone = (params.phone || params.actor.whatsapp || "").trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      const err = new Error("A valid email address is required on the account to verify store creation.");
      err.statusCode = 400;
      throw err;
    }
    if (!/^\+?[0-9\-\s()]{8,20}$/.test(cleanPhone)) {
      const err = new Error("A valid mobile phone / WhatsApp number is required on the account before requesting verification codes.");
      err.statusCode = 400;
      throw err;
    }
    const telemetry = await this.recordSubmissionTelemetry({
      formType: "verification_code_request",
      actorEmail: cleanEmail,
      actorDisplayName: params.actor.displayName,
      ownerUidScope: params.actor.uid,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaToken: params.captchaToken,
      captchaAnswer: params.captchaAnswer,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs
    });
    if (telemetry.blocked || !telemetry.captchaPassed) {
      const err = new Error(
        "Human CAPTCHA verification failed or automated/bot behavior was detected."
      );
      err.statusCode = 403;
      throw err;
    }
    const emailCode = String(crypto3.randomInt(1e5, 999999));
    const phoneCode = String(crypto3.randomInt(1e5, 999999));
    const nowMs = Date.now();
    const expiresAtMs = nowMs + VERIFICATION_CODE_TTL_MS;
    const otpId = `otp-${crypto3.randomBytes(6).toString("hex")}`;
    const existing = await readJsonArray(VERIFICATION_OTPS_FILE);
    const filtered = existing.filter((item) => item.expiresAtMs > nowMs && item.uid !== params.actor.uid);
    filtered.push({
      id: otpId,
      uid: params.actor.uid,
      email: cleanEmail,
      phone: cleanPhone,
      emailCode,
      phoneCode,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAtMs,
      consumed: false
    });
    await writeJsonArray(VERIFICATION_OTPS_FILE, filtered);
    let deliveryMode = "sandbox_outbox";
    const resendApiKey = (process.env.RESEND_API_KEY ?? "").trim();
    const fromEmail = (process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev").trim();
    if (resendApiKey) {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [cleanEmail],
            subject: "TSNChatbot 5-Minute Store Creation Verification Code",
            text: `Your TSNChatbot Business Owner verification code is ${emailCode}. This code expires in 5 minutes.`
          }),
          signal: AbortSignal.timeout(8e3)
        });
        if (res.ok) {
          deliveryMode = "live_resend";
        }
      } catch {
      }
    }
    return {
      otpId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      ttlSeconds: 300,
      emailTarget: cleanEmail,
      phoneTarget: cleanPhone,
      deliveryMode,
      sandboxPreview: deliveryMode === "sandbox_outbox" ? { emailCode, phoneCode } : void 0,
      telemetry
    };
  }
  async consumeDualVerificationCodes(params) {
    const otps = await readJsonArray(VERIFICATION_OTPS_FILE);
    const nowMs = Date.now();
    const cleanEmail = normalizeEmail(params.email);
    const match = otps.find(
      (item) => item.uid === params.uid && !item.consumed && item.expiresAtMs >= nowMs && normalizeEmail(item.email) === cleanEmail && item.emailCode === params.emailCode.trim() && item.phoneCode === params.phoneCode.trim()
    );
    if (!match) return false;
    match.consumed = true;
    await writeJsonArray(VERIFICATION_OTPS_FILE, otps);
    return true;
  }
  async listMergedStores() {
    const customStores = await readJsonArray(CUSTOM_STORES_FILE);
    const nowMs = Date.now();
    const activeCustomStores = customStores.filter((store) => !isDemoStoreExpired(store, nowMs));
    if (activeCustomStores.length !== customStores.length) {
      await writeJsonArray(CUSTOM_STORES_FILE, activeCustomStores);
    }
    const certMap = await readJsonMap(MERCHANT_CERTS_FILE);
    const combined = [...activeCustomStores];
    return combined.map((store) => ({
      ...store,
      merchantPaymentCertification: certMap[store.id] ?? store.merchantPaymentCertification
    }));
  }
  async provisionDemoStoreAndStaffBinding(params) {
    const nowMs = Date.now();
    const customStores = await readJsonArray(CUSTOM_STORES_FILE);
    const activeCustomStores = customStores.filter((s) => !isDemoStoreExpired(s, nowMs));
    const activeDemoIds = new Set(
      activeCustomStores.filter((s) => s.id.startsWith(DEMO_STORE_ID_PREFIX)).map((s) => s.id)
    );
    const storeId = `${DEMO_STORE_ID_PREFIX}${params.storeSuffix}`;
    const applicationId = `129845019283${crypto3.randomInt(1e6, 9999999)}`;
    const publicKey = crypto3.randomBytes(32).toString("hex");
    const botPin = String(crypto3.randomInt(1e3, 9999));
    const demoStore = buildDemoSandboxStoreTemplate({
      storeId,
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail,
      ownerName: params.ownerDisplayName,
      applicationId,
      publicKey,
      botPin,
      expiresAtIso: params.expiresAtIso
    });
    activeCustomStores.push(demoStore);
    await writeJsonArray(CUSTOM_STORES_FILE, activeCustomStores);
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const prunedBindings = bindings.filter(
      (b) => !b.storeId.startsWith(DEMO_STORE_ID_PREFIX) || activeDemoIds.has(b.storeId)
    );
    const binding = {
      id: `bind-demo-${params.storeSuffix}`,
      storeId: demoStore.id,
      storeName: demoStore.storeName,
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail,
      inviteCode: `TSN-DEMO-${params.storeSuffix.toUpperCase()}`,
      workerUid: params.staffUid,
      workerEmail: params.staffEmail,
      workerDisplayName: params.staffDisplayName,
      jobRole: params.staffJobRole,
      status: "active",
      autoLoginEnabled: false,
      firstSignInCompleted: true,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
      boundAt: params.nowIso
    };
    prunedBindings.unshift(binding);
    await writeJsonArray(WORKER_BINDINGS_FILE, prunedBindings);
    return { store: demoStore, binding };
  }
  async saveMerchantCertificationForStore(params) {
    const stores = await this.listMergedStores();
    const target = stores.find((s) => s.id === params.storeId);
    if (!target) {
      const err = new Error("Store bot not found.");
      err.statusCode = 404;
      throw err;
    }
    if (!canBindWorkersForStore(params.actor, target)) {
      const err = new Error(
        "Only the Store Business Owner or Platform Owner can certify merchant payment QR credentials."
      );
      err.statusCode = 403;
      throw err;
    }
    const validation = validateMerchantPaymentCertificationInput(params.certification);
    if (!validation.valid) {
      const err = new Error(validation.error || "Invalid merchant certification input.");
      err.statusCode = 400;
      throw err;
    }
    const saved = {
      ...params.certification,
      certifiedByUid: params.actor.uid,
      certifiedByName: params.actor.displayName,
      certifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const certMap = await readJsonMap(MERCHANT_CERTS_FILE);
    certMap[target.id] = saved;
    await writeJsonMap(MERCHANT_CERTS_FILE, certMap);
    return saved;
  }
  async submitStoreCreationRequest(params) {
    const category = resolveAccountCategory(params.actor);
    if (category === "worker") {
      const err = new Error(
        "Worker accounts cannot create new store bots. Only Business Owners or the Platform Owner may request a new store."
      );
      err.statusCode = 403;
      throw err;
    }
    const telemetry = await this.recordSubmissionTelemetry({
      formType: "store_creation_request",
      actorEmail: params.email || params.actor.email,
      actorDisplayName: params.actor.displayName,
      ownerUidScope: params.actor.uid,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaToken: params.captchaToken,
      captchaAnswer: params.captchaAnswer,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs
    });
    if (telemetry.blocked || !telemetry.captchaPassed) {
      const err = new Error(
        "Store creation blocked: Human CAPTCHA verification failed or automated activity was detected."
      );
      err.statusCode = 403;
      throw err;
    }
    const codeValid = await this.consumeDualVerificationCodes({
      uid: params.actor.uid,
      email: params.email,
      phone: params.phone,
      emailCode: params.emailCode,
      phoneCode: params.phoneCode
    });
    if (!codeValid) {
      const err = new Error(
        "Email or Mobile Phone 5-minute verification code is invalid or expired. Request fresh codes first."
      );
      err.statusCode = 400;
      throw err;
    }
    const allStores = await this.listMergedStores();
    const existingRequests = await readJsonArray(STORE_REQUESTS_FILE);
    const ownedCount = allStores.filter((s) => s.ownerUid === params.actor.uid).length;
    const pendingCount = existingRequests.filter(
      (r) => r.requesterUid === params.actor.uid && r.status === "pending_owner_approval"
    ).length;
    if (ownedCount + pendingCount >= MAX_STORES_PER_BUSINESS_OWNER && category !== "platform_owner") {
      const err = new Error(
        `Store creation limit reached (${MAX_STORES_PER_BUSINESS_OWNER} bots max per Business Owner).`
      );
      err.statusCode = 403;
      throw err;
    }
    const storeName = params.proposedStoreName.trim().slice(0, 100);
    const businessType = params.businessType.trim().slice(0, 80);
    const businessDescription = params.businessDescription.trim().slice(0, 400);
    if (storeName.length < 3 || businessType.length < 3 || businessDescription.length < 10) {
      const err = new Error(
        "Provide a valid store name, business category, and business description."
      );
      err.statusCode = 400;
      throw err;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const requestId = `req-${Date.now()}-${crypto3.randomBytes(3).toString("hex")}`;
    const approvalToken = crypto3.randomBytes(24).toString("hex");
    const cleanOrigin = params.originBaseUrl.replace(/\/+$/, "");
    const approvalUrl = `${cleanOrigin}/api/store-requests/verify-link?token=${encodeURIComponent(
      approvalToken
    )}&action=approve`;
    const requestRecord = {
      id: requestId,
      requesterUid: params.actor.uid,
      requesterEmail: normalizeEmail(params.email),
      requesterPhone: params.phone.trim(),
      requesterName: params.actor.displayName,
      proposedStoreName: storeName,
      businessType,
      businessDescription,
      hasPhysicalStore: params.hasPhysicalStore,
      storeLocation: params.hasPhysicalStore ? (params.storeLocation ?? "").trim().slice(0, 200) : void 0,
      onlineStoreUrl: !params.hasPhysicalStore ? (params.onlineStoreUrl ?? "").trim().slice(0, 200) : void 0,
      businessRegistrationId: (params.businessRegistrationId ?? "").trim().slice(0, 80) || void 0,
      requiresShipping: Boolean(params.requiresShipping),
      emailVerifiedAt: nowIso,
      phoneVerifiedAt: nowIso,
      captchaPassed: true,
      approvalToken,
      approvalUrl,
      status: "pending_owner_approval",
      createdAt: nowIso,
      securityTelemetryId: telemetry.id,
      securityClassification: telemetry.classification,
      securityIpAddress: telemetry.ipAddress,
      securityRiskScore: telemetry.riskScore
    };
    existingRequests.unshift(requestRecord);
    await writeJsonArray(STORE_REQUESTS_FILE, existingRequests);
    const resendApiKey = (process.env.RESEND_API_KEY ?? "").trim();
    const fromEmail = (process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev").trim();
    if (resendApiKey) {
      void fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: fromEmail,
          to: ["reynaldijulian05@gmail.com"],
          subject: `[Approval Needed] New Store Bot Request: ${storeName}`,
          text: `Business Owner ${params.actor.displayName} (${params.email}) requested a new store bot "${storeName}".
Verify & Approve via URL: ${approvalUrl}`
        }),
        signal: AbortSignal.timeout(8e3)
      }).catch(() => {
      });
    }
    return { request: requestRecord, telemetry };
  }
  async listStoreRequestsForActor(actor) {
    const all = await readJsonArray(STORE_REQUESTS_FILE);
    if (actor.role === "owner" || isOwnerEmail(actor.email)) {
      return all;
    }
    if (resolveAccountCategory(actor) === "business_owner") {
      return all.filter((r) => r.requesterUid === actor.uid).map((r) => ({ ...r, approvalToken: "", approvalUrl: "" }));
    }
    return [];
  }
  async decideStoreRequest(params) {
    const requests = await readJsonArray(STORE_REQUESTS_FILE);
    const target = params.approvalToken ? requests.find((r) => r.approvalToken === params.approvalToken) : requests.find((r) => r.id === params.requestId);
    if (!target) {
      const err = new Error("Store creation verification request not found or invalid token.");
      err.statusCode = 404;
      throw err;
    }
    if (target.status !== "pending_owner_approval") {
      return { request: target };
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    target.reviewedByEmail = params.reviewerEmail;
    target.reviewedAt = nowIso;
    target.reviewNote = (params.reviewNote ?? "").trim().slice(0, 200) || void 0;
    if (params.decision === "reject") {
      target.status = "rejected";
      await writeJsonArray(STORE_REQUESTS_FILE, requests);
      return { request: target };
    }
    const existingStores = await this.listMergedStores();
    const numericIds = existingStores.map((s) => Number(s.id.replace(/^bot/i, ""))).filter((n) => Number.isFinite(n));
    const nextNum = (numericIds.length > 0 ? Math.max(...numericIds) : 6) + 1;
    const storeId = `bot${nextNum}`;
    const cleanSlug = target.proposedStoreName.replace(/[^a-zA-Z0-9]+/g, "").slice(0, 22) || `Store${nextNum}`;
    const newStore = {
      id: storeId,
      ownerUid: target.requesterUid,
      ownerEmail: target.requesterEmail,
      maxWorkers: MAX_WORKERS_PER_STORE,
      storeName: target.proposedStoreName,
      businessType: target.businessType,
      ownerName: target.requesterName,
      status: "online",
      operatingHours: "Monday through Saturday, 9:00 AM to 6:00 PM WIB",
      greetingMessage: `Hello, welcome to ${target.proposedStoreName}! Ask about our catalog, hours, or type a product number to order.`,
      storeLocationEnabled: target.hasPhysicalStore,
      storeLocation: target.storeLocation ?? "",
      requiresShipping: target.requiresShipping,
      lowStockThreshold: 10,
      deliveryZones: target.requiresShipping ? [
        {
          id: `zone-std-${storeId}`,
          label: "Standard National Courier (JNE / J&T / SiCepat)",
          distanceRange: "City & Intercity",
          fee: 2e4,
          estimatedEta: "1\u20133 business days"
        }
      ] : [],
      categories: [
        {
          id: `cat-${storeId}-1`,
          name: "Featured Catalog",
          items: [
            {
              id: `prod-${storeId}-1`,
              name: `${target.proposedStoreName} Starter Item`,
              price: 15e4,
              description: target.businessDescription,
              imageUrl: "/src/assets/images/product_galaxy_a56_1795789155222.jpg",
              stock: 20,
              isDigitalOnly: !target.requiresShipping
            }
          ]
        }
      ],
      paymentMethods: DEFAULT_PAYMENT_CATALOG.map((item, idx) => ({
        ...item,
        enabled: item.id === "qris" || item.id === "bca",
        order: idx
      })),
      channels: [
        {
          id: `ch-wa-${storeId}`,
          name: `WhatsApp ${target.proposedStoreName}`,
          type: "whatsapp",
          value: target.requesterPhone.replace(/[^0-9]/g, ""),
          logoBadge: "WA",
          accentHex: "#16A34A"
        }
      ],
      supportContactLabel: `WhatsApp ${target.requesterName}`,
      supportContactUrl: `https://wa.me/${target.requesterPhone.replace(/[^0-9]/g, "")}`,
      discordConfig: {
        applicationId: `1298450192837465${String(nextNum).padStart(3, "0")}`,
        publicKey: crypto3.randomBytes(32).toString("hex"),
        oauthClientId: `1298450192837465${String(nextNum).padStart(3, "0")}`,
        botHandle: `${cleanSlug}Bot#${crypto3.randomInt(1e3, 9999)}`,
        tokenConfigured: false,
        tokenFingerprint: "Not set",
        intents: { messageContent: true, guildMembers: false, guildPresences: false },
        installType: "guild",
        selectedScopes: ["bot", "applications.commands"],
        selectedPermissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "EMBED_LINKS"]
      },
      stats: {
        activeChatsToday: 0,
        ordersThisMonth: 0,
        monthlyRevenueBase: 0,
        avgResponseMs: 280,
        uptimePct: 100
      }
    };
    const customStores = await readJsonArray(CUSTOM_STORES_FILE);
    customStores.push(newStore);
    await writeJsonArray(CUSTOM_STORES_FILE, customStores);
    target.status = "approved";
    target.provisionedStoreId = storeId;
    await writeJsonArray(STORE_REQUESTS_FILE, requests);
    return { request: target, provisionedStore: newStore };
  }
  async listWorkerBindingsForActor(actor, allStores) {
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    if (actor.role === "owner" || isOwnerEmail(actor.email)) {
      return bindings;
    }
    if (resolveAccountCategory(actor) !== "business_owner") {
      return [];
    }
    const ownedStoreIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return bindings.filter(
      (b) => b.ownerUid === actor.uid || ownedStoreIds.has(b.storeId)
    );
  }
  async listBindingsForStore(storeId) {
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    return bindings.filter((b) => b.storeId === storeId && b.status !== "revoked");
  }
  async createWorkerBindingSlot(params) {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error(
        "Only the Store Business Owner or Platform Owner can bind workers for this store."
      );
      err.statusCode = 403;
      throw err;
    }
    const cleanEmail = params.workerEmail.trim() === "*" ? "*" : normalizeEmail(params.workerEmail);
    if (cleanEmail !== "*" && !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(cleanEmail)) {
      const err = new Error("Enter a valid worker email address (or * for open invite slot).");
      err.statusCode = 400;
      throw err;
    }
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const activeSlotsForStore = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== "revoked"
    );
    if (activeSlotsForStore.length >= MAX_WORKERS_PER_STORE) {
      const err = new Error(
        `Worker cap reached: ${params.store.storeName} (${params.store.id}) can only bind up to ${MAX_WORKERS_PER_STORE} worker accounts.`
      );
      err.statusCode = 403;
      throw err;
    }
    if (cleanEmail !== "*" && activeSlotsForStore.some((b) => b.workerEmail === cleanEmail)) {
      const err = new Error(
        "This worker email already has an active or pending binding on this store."
      );
      err.statusCode = 409;
      throw err;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const inviteCode = `TSN-${params.store.id.toUpperCase()}-${crypto3.randomBytes(3).toString("hex").toUpperCase()}`;
    const record = {
      id: `bind-${Date.now()}-${crypto3.randomBytes(3).toString("hex")}`,
      storeId: params.store.id,
      storeName: params.store.storeName,
      ownerUid: params.store.ownerUid,
      ownerEmail: params.store.ownerEmail ?? params.actor.email,
      inviteCode,
      workerEmail: cleanEmail,
      jobRole: (params.jobRole || "Store Staff").trim().slice(0, 80),
      status: "pending_registration",
      autoLoginEnabled: Boolean(params.autoLoginEnabled),
      firstSignInCompleted: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    bindings.unshift(record);
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return record;
  }
  async consumeBindingOnWorkerRegistration(params) {
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const activeSlotsForStore = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== "revoked"
    );
    const normalizedCode = params.inviteCode.trim().toUpperCase();
    const normalizedEmail = normalizeEmail(params.workerEmail);
    const matched = activeSlotsForStore.find(
      (b) => b.inviteCode.toUpperCase() === normalizedCode && b.status === "pending_registration" && (b.workerEmail === "*" || normalizeEmail(b.workerEmail) === normalizedEmail)
    );
    if (!matched) {
      const err = new Error(
        `Invalid or already-claimed Special Worker Binding Code for ${params.store.storeName} (${params.store.id}). Ask your Business Owner to bind your email slot first.`
      );
      err.statusCode = 403;
      throw err;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    matched.workerUid = params.workerUid;
    matched.workerEmail = normalizedEmail;
    matched.workerDisplayName = params.workerDisplayName;
    matched.jobRole = params.jobRole;
    matched.status = "active";
    matched.firstSignInCompleted = true;
    matched.boundAt = nowIso;
    matched.updatedAt = nowIso;
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return matched;
  }
  async markExistingWorkerActiveBinding(params) {
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const activeSlots = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== "revoked"
    );
    const cleanEmail = normalizeEmail(params.workerEmail);
    let existing = activeSlots.find(
      (b) => b.workerUid === params.workerUid || normalizeEmail(b.workerEmail) === cleanEmail
    );
    if (existing) {
      existing.workerUid = params.workerUid;
      existing.workerEmail = cleanEmail;
      existing.workerDisplayName = params.workerDisplayName;
      existing.status = "active";
      existing.firstSignInCompleted = true;
      if (typeof params.autoLoginEnabled === "boolean") {
        existing.autoLoginEnabled = params.autoLoginEnabled;
      }
      existing.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
      return existing;
    }
    if (activeSlots.length >= MAX_WORKERS_PER_STORE) {
      const err = new Error(
        `Store ${params.store.id} already reached the ${MAX_WORKERS_PER_STORE}-worker binding limit.`
      );
      err.statusCode = 403;
      throw err;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    existing = {
      id: `bind-${Date.now()}-${crypto3.randomBytes(3).toString("hex")}`,
      storeId: params.store.id,
      storeName: params.store.storeName,
      ownerUid: params.store.ownerUid,
      ownerEmail: params.store.ownerEmail ?? "",
      inviteCode: `TSN-${params.store.id.toUpperCase()}-${crypto3.randomBytes(3).toString("hex").toUpperCase()}`,
      workerUid: params.workerUid,
      workerEmail: cleanEmail,
      workerDisplayName: params.workerDisplayName,
      jobRole: params.jobRole || "Store Staff",
      status: "active",
      autoLoginEnabled: params.autoLoginEnabled ?? true,
      firstSignInCompleted: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      boundAt: nowIso
    };
    bindings.unshift(existing);
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return existing;
  }
  async updateWorkerBinding(params) {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error("Unauthorized to update worker bindings for this store.");
      err.statusCode = 403;
      throw err;
    }
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const target = bindings.find(
      (b) => b.id === params.bindingId && b.storeId === params.store.id && b.status !== "revoked"
    );
    if (!target) {
      const err = new Error("Worker binding slot not found.");
      err.statusCode = 404;
      throw err;
    }
    if (typeof params.autoLoginEnabled === "boolean") {
      target.autoLoginEnabled = params.autoLoginEnabled;
    }
    if (typeof params.jobRole === "string" && params.jobRole.trim().length >= 2) {
      target.jobRole = params.jobRole.trim().slice(0, 80);
    }
    target.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return target;
  }
  async revokeWorkerBinding(params) {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error("Unauthorized to revoke worker bindings for this store.");
      err.statusCode = 403;
      throw err;
    }
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const target = bindings.find(
      (b) => b.id === params.bindingId && b.storeId === params.store.id && b.status !== "revoked"
    );
    if (!target) {
      const err = new Error("Worker binding slot not found.");
      err.statusCode = 404;
      throw err;
    }
    target.status = "revoked";
    target.autoLoginEnabled = false;
    target.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return target;
  }
  async findAutoLoginBindingForWorker(workerUid, storeId) {
    const bindings = await readJsonArray(WORKER_BINDINGS_FILE);
    const match = bindings.find(
      (b) => b.workerUid === workerUid && b.storeId === storeId && b.status === "active" && b.autoLoginEnabled && b.firstSignInCompleted
    );
    if (!match) return null;
    const activeForStore = bindings.filter((b) => b.storeId === storeId && b.status !== "revoked").slice(0, MAX_WORKERS_PER_STORE);
    return activeForStore.some((b) => b.id === match.id) ? match : null;
  }
  signWorkerAutoLoginCookie(params) {
    return this.signPayload({
      workerUid: params.workerUid,
      storeId: params.storeId,
      bindingId: params.bindingId,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1e3
    });
  }
  verifyWorkerAutoLoginCookie(cookieVal) {
    if (!cookieVal) return null;
    const parsed = this.verifySignedPayload(cookieVal);
    if (!parsed || Date.now() > parsed.exp) return null;
    return {
      workerUid: parsed.workerUid,
      storeId: parsed.storeId,
      bindingId: parsed.bindingId
    };
  }
};
var multiTenantSecurityService = new MultiTenantSecurityService();

// server/businessRegistryVerifier.ts
import crypto4 from "node:crypto";
import { GoogleGenAI } from "@google/genai";
var VERIFICATION_TOKEN_TTL_MS = 15 * 60 * 1e3;
var EPHEMERAL_BIZ_VERIFY_SECRET = crypto4.randomBytes(32).toString("hex");
function getVerificationSigningSecret() {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? "").trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_BIZ_VERIFY_SECRET;
}
function signBusinessIdVerificationToken(payload) {
  const fullPayload = {
    ...payload,
    exp: Date.now() + VERIFICATION_TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = crypto4.createHmac("sha256", getVerificationSigningSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}
function verifySignedBusinessIdToken(token, expectedNormalizedId) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto4.createHmac("sha256", getVerificationSigningSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto4.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );
    if (!parsed || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    const canonicalExpected = parseAndValidateBusinessRegistrationId(expectedNormalizedId).normalizedId || expectedNormalizedId.trim();
    if (parsed.status === "invalid_format" || parsed.normalizedId.toUpperCase() !== canonicalExpected.toUpperCase()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
var OFFICIAL_OSS_PORTAL_URL = "https://oss.go.id/";
var OFFICIAL_AHU_PORTAL_URL = "https://ahu.go.id/";
async function probeFixedGovPortal(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(3500)
    });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}
function getServerGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
async function verifyBusinessIdAgainstOfficialSources(params) {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const parsed = parseAndValidateBusinessRegistrationId(params.businessRegistrationId);
  if (!parsed.valid) {
    return {
      status: "invalid_format",
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: false,
      summary: parsed.reason ?? "Invalid Business Registration ID format. Enter a valid 13-digit OSS NIB, SIUP, NPWP, or AHU number.",
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      checkedAt
    };
  }
  const [ossReachable, ahuReachable] = await Promise.all([
    probeFixedGovPortal(OFFICIAL_OSS_PORTAL_URL),
    probeFixedGovPortal(OFFICIAL_AHU_PORTAL_URL)
  ]);
  const portalStatus = { ossReachable, ahuReachable };
  const ai = getServerGeminiClient();
  if (!ai) {
    const summary = `${parsed.documentType} format (${parsed.normalizedId}) passed official Indonesian validation rules (oss.go.id ${ossReachable ? "online" : "unreachable"}, ahu.go.id ${ahuReachable ? "online" : "unreachable"}). Cross-check directly on the official government portals below.`;
    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: "format_valid_portal_check_required",
      summary,
      matchedGovernmentSourceCount: 0,
      checkedAt
    });
    return {
      status: "format_valid_portal_check_required",
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt
    };
  }
  const cleanBizName = sanitizeBusinessIdText(params.businessName ?? "");
  const cleanBizType = sanitizeBusinessIdText(params.businessType ?? "");
  const prompt = [
    "You are an Indonesian official business registry verification assistant.",
    "Use Google Search ONLY to check whether the following business registration ID and/or business name appears in official Indonesian government public records (such as oss.go.id, ahu.go.id, pse.komdigi.go.id, insw.go.id, pajak.go.id, kemenkumham.go.id, kemenkopukm.go.id, e-katalog.lkpp.go.id, bpom.go.id, or other official .go.id domains).",
    `Document Type: ${parsed.documentType}`,
    `Registration ID: ${parsed.normalizedId} (digits: ${parsed.digitsOnly || "none"})`,
    cleanBizName ? `Business Name / Store: ${cleanBizName}` : "Business Name / Store: (not provided)",
    cleanBizType ? `Business Category: ${cleanBizType}` : "",
    "",
    "Strict truthfulness rules:",
    "1. NEVER invent, guess, or fabricate a company record or NIB match.",
    "2. Remember that private UMKM/SME 13-digit NIB records in OSS RBA (oss.go.id) are often behind login and not indexed in public web search.",
    "3. Start your response with EXACTLY one tag on line 1:",
    "   - VERIFIED_OFFICIAL_MATCH (ONLY if you found an actual official .go.id source explicitly matching this ID or exact legal business entity)",
    "   - NOT_PUBLICLY_INDEXED (if no official .go.id public page explicitly confirms this ID/entity)",
    "4. On line 2, write 1\u20132 concise plain sentences summarizing what official .go.id sources (if any) were found."
  ].filter(Boolean).join("\n");
  try {
    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }]
      }
    });
    const rawText = (response.text ?? "").trim();
    const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const verdictTag = (lines[0] ?? "").toUpperCase();
    const explanation = lines.slice(1).join(" ").slice(0, 420) || "Live search completed across public Indonesian government registries.";
    const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = /* @__PURE__ */ new Set();
    const govSources = [];
    const otherSources = [];
    for (const chunk of rawChunks) {
      const uri = chunk.web?.uri?.trim();
      const title = (chunk.web?.title ?? "").trim() || "Official Registry Result";
      if (!uri || !isSafeHttpUrl(uri) || seen.has(uri)) continue;
      seen.add(uri);
      let domain = "";
      try {
        domain = new URL(uri).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (isOfficialGovernmentHost(uri) || /\.go\.id\b/i.test(title)) {
        govSources.push({ title, url: uri, domain });
      } else if (otherSources.length < 3) {
        otherSources.push({ title, url: uri, domain });
      }
    }
    const isVerified = verdictTag.includes("VERIFIED_OFFICIAL_MATCH") && govSources.length > 0;
    const finalStatus = isVerified ? "verified_official_source" : "format_valid_portal_check_required";
    const summary = isVerified ? explanation : `${parsed.documentType} format (${parsed.normalizedId}) passed official Indonesian structure checks, but no public .go.id listing was indexed in open web search. ${explanation} Cross-check directly on oss.go.id or ahu.go.id if needed.`;
    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: finalStatus,
      summary,
      matchedGovernmentSourceCount: govSources.length,
      checkedAt
    });
    return {
      status: finalStatus,
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: govSources.slice(0, 5),
      supportingSources: otherSources,
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Upstream lookup error";
    console.warn("[BusinessRegistryVerifier] Live government lookup failed:", errMsg);
    const summary = `${parsed.documentType} format (${parsed.normalizedId}) passed official structural validation, but live government web search could not complete right now. Verify manually on oss.go.id or ahu.go.id.`;
    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: "live_lookup_unavailable",
      summary,
      matchedGovernmentSourceCount: 0,
      checkedAt
    });
    return {
      status: "live_lookup_unavailable",
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt
    };
  }
}

// server/accountAuthService.ts
var ACCOUNTS_DIR = path4.resolve(process.cwd(), "data", "accounts");
var ACCOUNTS_FILE = path4.resolve(ACCOUNTS_DIR, "accounts.json");
var SESSION_TTL_MS = 24 * 60 * 60 * 1e3;
var EPHEMERAL_FALLBACK_SECRET = crypto5.randomBytes(32).toString("hex");
function getSessionSecret() {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? "").trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_FALLBACK_SECRET;
}
function hashPassword(password, saltHex) {
  const salt = saltHex ?? crypto5.randomBytes(16).toString("hex");
  const derived = crypto5.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash: derived };
}
function verifyPassword(password, salt, expectedHashHex) {
  const candidateHex = crypto5.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(expectedHashHex, "hex");
  if (a.length !== b.length) return false;
  return crypto5.timingSafeEqual(a, b);
}
function safeCompareSecret(aStr, bStr) {
  const a = crypto5.createHash("sha256").update(aStr).digest();
  const b = crypto5.createHash("sha256").update(bStr).digest();
  return crypto5.timingSafeEqual(a, b);
}
function toPublicProfile(record) {
  const isPlatformOwner = isOwnerEmail(record.email);
  const envOwnerPwdConfigured = isPlatformOwner && Boolean((process.env.OWNER_ADMIN_PASSWORD ?? "").trim());
  const category = resolveAccountCategory({
    email: record.email,
    role: isPlatformOwner ? "owner" : "user",
    accountCategory: record.accountCategory
  });
  return {
    uid: record.uid,
    email: record.email,
    contactEmail: record.contactEmail,
    displayName: record.displayName,
    role: isPlatformOwner ? "owner" : "user",
    accountCategory: category,
    status: isPlatformOwner ? "active" : record.status,
    authProvider: record.authProvider,
    hasPassword: Boolean(record.passwordHash && record.passwordSalt) || envOwnerPwdConfigured,
    assignedStoreIds: isPlatformOwner ? ["*"] : [...record.assignedStoreIds.filter((id) => id !== "*")],
    whatsapp: record.whatsapp,
    businessNote: record.businessNote,
    dateOfBirth: record.dateOfBirth,
    nationality: record.nationality,
    businessType: record.businessType,
    businessDescription: record.businessDescription,
    hasPhysicalStore: record.hasPhysicalStore,
    businessPresenceMode: record.businessPresenceMode,
    storeLocation: record.storeLocation,
    operatingHoursNote: record.operatingHoursNote,
    onlineStoreUrl: record.onlineStoreUrl,
    businessRegistrationId: record.businessRegistrationId,
    businessIdVerification: record.businessIdVerification,
    supplierProof: record.supplierProof,
    fulfillmentPlan: record.fulfillmentPlan,
    starterOccupation: record.starterOccupation,
    starterProductCategory: record.starterProductCategory,
    expectedBusinessModel: record.expectedBusinessModel,
    productOrServiceOrigin: record.productOrServiceOrigin,
    primarySalesChannel: record.primarySalesChannel,
    guardianOrSupervisorContact: record.guardianOrSupervisorContact,
    targetStoreId: record.targetStoreId,
    jobRole: record.jobRole,
    boundInviteCode: record.boundInviteCode,
    employerOwnerUid: record.employerOwnerUid,
    employerOwnerName: record.employerOwnerName,
    emailVerified: record.emailVerified,
    phoneVerified: record.phoneVerified,
    firstSignInCompleted: record.firstSignInCompleted,
    autoLoginEnabled: record.autoLoginEnabled,
    lastSubmissionClassification: record.lastSubmissionClassification,
    lastKnownIp: record.lastKnownIp,
    knownDeviceFingerprints: record.knownDeviceFingerprints,
    isDemoAccount: record.isDemoAccount,
    demoExpiresAt: record.demoExpiresAt,
    driveAccountFileId: record.driveAccountFileId,
    driveArchiveFileName: record.driveArchiveFileName,
    driveSyncStatus: record.driveSyncStatus,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastLoginAt: record.lastLoginAt
  };
}
function issueSessionToken(account) {
  const isPlatformOwner = isOwnerEmail(account.email);
  const category = resolveAccountCategory(account);
  const payload = {
    uid: account.uid,
    email: account.email,
    role: isPlatformOwner ? "owner" : "user",
    accountCategory: category,
    exp: Date.now() + SESSION_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto5.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `tsn_v1.${encoded}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "tsn_v1") return null;
  const [, encoded, providedSig] = parts;
  const expectedSig = crypto5.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto5.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );
    if (!parsed.uid || !parsed.email || typeof parsed.exp !== "number") return null;
    if (Date.now() > parsed.exp) return null;
    return {
      ...parsed,
      role: isOwnerEmail(parsed.email) ? "owner" : "user",
      accountCategory: isOwnerEmail(parsed.email) ? "platform_owner" : parsed.accountCategory ?? "worker"
    };
  } catch {
    return null;
  }
}
var AccountAuthService = class {
  constructor() {
    this.cache = null;
  }
  async loadRecords() {
    const nowMs = Date.now();
    if (this.cache) {
      const pruned = this.cache.filter((r) => !isDemoAccountExpired(r, nowMs));
      if (pruned.length !== this.cache.length) {
        await this.persistRecords(pruned);
      }
      return this.cache;
    }
    let loaded = [];
    try {
      const raw = await fs4.readFile(ACCOUNTS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        loaded = parsed;
      }
    } catch {
      loaded = [];
    }
    let changed = false;
    const activeLoaded = loaded.filter((r) => !isDemoAccountExpired(r, nowMs));
    if (activeLoaded.length !== loaded.length) {
      loaded = activeLoaded;
      changed = true;
    }
    const now = new Date(nowMs).toISOString();
    if (!loaded.some((item) => isOwnerEmail(item.email))) {
      const ownerRecord = {
        uid: "owner-reynaldi",
        email: OWNER_ADMIN_EMAIL,
        displayName: "Reynaldi Julian (Owner)",
        role: "owner",
        accountCategory: "platform_owner",
        status: "active",
        authProvider: "google",
        assignedStoreIds: ["*"],
        businessNote: "Sole Platform Owner / Admin Account",
        driveSyncStatus: "saved_local_mirror",
        createdAt: now,
        updatedAt: now
      };
      loaded.unshift(ownerRecord);
      changed = true;
      void this.archiveProfileToDrive(ownerRecord).catch(() => {
      });
    }
    const seedBizOwners = [
      {
        uid: "owner-biz-1",
        email: "raka.owner@nusantara.id",
        displayName: "Raka Pratama",
        role: "user",
        accountCategory: "business_owner",
        status: "active",
        authProvider: "password",
        assignedStoreIds: ["bot1", "bot4"],
        whatsapp: "+6281234567890",
        dateOfBirth: "1991-06-14",
        nationality: "Indonesia",
        businessType: "Android Smartphones & Gaming Gear",
        businessDescription: "Authorized electronics & esports accessories retail group (2 bots).",
        hasPhysicalStore: true,
        storeLocation: "Ruko Mangga Dua Mall Lt. 2 No. 18, Jakarta Pusat",
        businessRegistrationId: "NIB-9120408811002",
        businessNote: "Business Owner 1 (bot1, bot4)",
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: "saved_local_mirror",
        createdAt: "2026-11-23T09:00:00Z",
        updatedAt: "2026-11-23T09:00:00Z"
      },
      {
        uid: "owner-biz-2",
        email: "dewi.owner@kilat.id",
        displayName: "Dewi Kartika",
        role: "user",
        accountCategory: "business_owner",
        status: "active",
        authProvider: "password",
        assignedStoreIds: ["bot2", "bot5", "bot6"],
        whatsapp: "+6281987654321",
        dateOfBirth: "1993-02-19",
        nationality: "Indonesia",
        businessType: "PPOB Digital & Fiber Billing",
        businessDescription: "Automated PLN, pulsa, game voucher & internet billing merchant (3 bots).",
        hasPhysicalStore: false,
        onlineStoreUrl: "https://www.tokopedia.com/kilat-pulsa-ppob",
        businessRegistrationId: "NIB-8120309944120",
        supplierProof: "Verified H2H PPOB Aggregator Agreement",
        fulfillmentPlan: "Automated webhook delivery with 24/7 WhatsApp support",
        businessNote: "Business Owner 2 (bot2, bot5, bot6)",
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: "saved_local_mirror",
        createdAt: "2026-11-24T08:00:00Z",
        updatedAt: "2026-11-24T08:00:00Z"
      },
      {
        uid: "owner-biz-3",
        email: "kevin.owner@apex.id",
        displayName: "Kevin Wijaya",
        role: "user",
        accountCategory: "business_owner",
        status: "active",
        authProvider: "password",
        assignedStoreIds: ["bot3"],
        whatsapp: "+6281122334455",
        dateOfBirth: "1997-09-05",
        nationality: "Indonesia",
        businessType: "Esports Coaching & Boosting",
        businessDescription: "Competitive rank coaching & duo queue service desk (1 bot).",
        hasPhysicalStore: false,
        onlineStoreUrl: "https://instagram.com/apexboost.id",
        businessRegistrationId: "NPWP-4412088192000",
        supplierProof: "Contracted pro esports roster roster ID verification",
        fulfillmentPlan: "Discord private ticket queue with verified booster assignments",
        businessNote: "Business Owner 3 (bot3)",
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: "saved_local_mirror",
        createdAt: "2026-11-24T14:22:00Z",
        updatedAt: "2026-11-24T14:22:00Z"
      }
    ];
    for (const seed of seedBizOwners) {
      if (!loaded.some((r) => r.uid === seed.uid || normalizeEmail(r.email) === normalizeEmail(seed.email))) {
        loaded.push(seed);
        changed = true;
      }
    }
    if (changed) {
      await this.persistRecords(loaded);
    }
    this.cache = loaded;
    return loaded;
  }
  async persistRecords(records) {
    if (!ACCOUNTS_FILE.startsWith(ACCOUNTS_DIR + path4.sep)) {
      throw new Error("Blocked account persistence path outside confined data directory.");
    }
    await fs4.mkdir(ACCOUNTS_DIR, { recursive: true });
    await fs4.writeFile(ACCOUNTS_FILE, JSON.stringify(records, null, 2), "utf8");
    this.cache = records;
  }
  async archiveProfileToDrive(record, options) {
    const publicProfile = toPublicProfile(record);
    const archiveRecord = buildAccountDriveArchiveRecord(publicProfile);
    const saved = await googleDriveService.saveArchiveRecord(archiveRecord, options);
    record.driveSyncStatus = saved.syncStatus;
    record.driveArchiveFileName = archiveRecord.fileName;
    if (saved.driveFileId) {
      record.driveAccountFileId = saved.driveFileId;
    }
    return {
      ...archiveRecord,
      syncStatus: saved.syncStatus,
      driveFileId: saved.driveFileId,
      driveWebViewLink: saved.driveWebViewLink
    };
  }
  async getAccountByUid(uid) {
    const records = await this.loadRecords();
    const found = records.find((r) => r.uid === uid);
    return found ? toPublicProfile(found) : null;
  }
  async listAllAccounts() {
    const records = await this.loadRecords();
    return records.map(toPublicProfile);
  }
  async listAccountsForActor(actor, allStores) {
    const records = await this.loadRecords();
    if (actor.role === "owner" || isOwnerEmail(actor.email)) {
      return records.map(toPublicProfile);
    }
    if (resolveAccountCategory(actor) !== "business_owner") {
      return [];
    }
    const ownedStoreIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return records.filter((r) => {
      if (r.uid === actor.uid) return true;
      if (r.employerOwnerUid === actor.uid) return true;
      return r.assignedStoreIds.some((id) => ownedStoreIds.has(id));
    }).map(toPublicProfile);
  }
  async appendOwnedStoreToAccount(ownerUid, newStoreId) {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === ownerUid);
    if (!record) return null;
    if (!record.assignedStoreIds.includes(newStoreId) && !isOwnerEmail(record.email)) {
      record.assignedStoreIds = [...record.assignedStoreIds.filter((id) => id !== "*"), newStoreId];
      record.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await this.persistRecords(records);
    }
    return toPublicProfile(record);
  }
  async removeStoreFromAccountBindings(storeId, workerUid, workerEmail) {
    const records = await this.loadRecords();
    let changed = false;
    const cleanEmail = workerEmail ? normalizeEmail(workerEmail) : "";
    for (const rec of records) {
      if (isOwnerEmail(rec.email)) continue;
      if (workerUid && rec.uid === workerUid || cleanEmail && normalizeEmail(rec.email) === cleanEmail) {
        const nextIds = rec.assignedStoreIds.filter((id) => id !== storeId && id !== "*");
        if (nextIds.length !== rec.assignedStoreIds.length) {
          rec.assignedStoreIds = nextIds;
          rec.autoLoginEnabled = false;
          rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
          changed = true;
        }
      }
    }
    if (changed) {
      await this.persistRecords(records);
    }
  }
  async grantStoreToExistingWorker(params) {
    const records = await this.loadRecords();
    const cleanEmail = normalizeEmail(params.workerEmail);
    const target = records.find((r) => normalizeEmail(r.email) === cleanEmail);
    if (!target || isOwnerEmail(target.email) || target.accountCategory === "business_owner") {
      return null;
    }
    const nextIds = new Set(target.assignedStoreIds.filter((id) => id !== "*"));
    nextIds.add(params.store.id);
    target.accountCategory = "worker";
    target.assignedStoreIds = [...nextIds];
    target.targetStoreId = params.store.id;
    target.jobRole = params.jobRole;
    target.employerOwnerUid = params.store.ownerUid;
    target.employerOwnerName = params.store.ownerName;
    target.autoLoginEnabled = params.autoLoginEnabled;
    target.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await this.persistRecords(records);
    return toPublicProfile(target);
  }
  async registerPublicUser(input) {
    const category = input.accountCategory === "business_owner" ? "business_owner" : "worker";
    const formType = category === "business_owner" ? "register_business_owner" : "register_worker";
    const telemetry = await multiTenantSecurityService.recordSubmissionTelemetry({
      formType,
      actorEmail: input.email,
      actorDisplayName: input.displayName,
      targetStoreId: input.targetStoreId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      captchaToken: input.captchaToken,
      captchaAnswer: input.captchaAnswer,
      secondCaptchaToken: input.secondCaptchaToken,
      secondCaptchaAnswer: input.secondCaptchaAnswer,
      requireSecondCaptcha: true,
      honeypotValue: input.honeypot,
      formFillDurationMs: input.formFillDurationMs
    });
    const clientContext = parseDeviceContextFromHeaders(
      input.headers,
      input.userAgent ?? ""
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: input.userAgent ?? "",
      clientContext
    });
    const cleanIp = normalizeIpAddress(input.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, input.headers);
    if (telemetry.blocked || !telemetry.captchaPassed) {
      await multiTenantSecurityService.appendActivityLog({
        category: "login_blocked",
        actor: normalizeEmail(input.email || "anonymous@unverified"),
        storeId: input.targetStoreId,
        title: "Blocked Suspicious Registration Attempt",
        detail: `Blocked ${formType} attempt (${telemetry.classification}, risk ${telemetry.riskScore}/100): ${telemetry.signals.join("; ")}.`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: true,
        riskScore: telemetry.riskScore,
        riskReasons: telemetry.signals
      });
      const err = new Error(
        "Two-step anti-bot image verification failed: Please solve both Step 1 and Step 2 visual CAPTCHA challenges accurately."
      );
      err.statusCode = 403;
      throw err;
    }
    const records = await this.loadRecords();
    const allStores = await multiTenantSecurityService.listMergedStores();
    if (category === "business_owner") {
      const validation = validateBusinessOwnerRegistrationInput({
        displayName: input.displayName,
        email: input.email,
        password: input.password,
        whatsapp: input.whatsapp,
        dateOfBirth: input.dateOfBirth,
        nationality: input.nationality,
        businessType: input.businessType ?? "",
        businessDescription: input.businessDescription ?? "",
        hasPhysicalStore: input.hasPhysicalStore,
        businessPresenceMode: input.businessPresenceMode,
        storeLocation: input.storeLocation,
        operatingHoursNote: input.operatingHoursNote,
        onlineStoreUrl: input.onlineStoreUrl,
        businessRegistrationId: input.businessRegistrationId,
        supplierProof: input.supplierProof,
        fulfillmentPlan: input.fulfillmentPlan,
        starterOccupation: input.starterOccupation,
        starterProductCategory: input.starterProductCategory,
        expectedBusinessModel: input.expectedBusinessModel,
        productOrServiceOrigin: input.productOrServiceOrigin,
        primarySalesChannel: input.primarySalesChannel,
        guardianOrSupervisorContact: input.guardianOrSupervisorContact
      });
      if (!validation.valid || !validation.sanitized) {
        const err = new Error(validation.error || "Invalid Business Owner registration data.");
        err.statusCode = isOwnerEmail(input.email) ? 403 : 400;
        throw err;
      }
      const duplicate2 = records.find(
        (r) => normalizeEmail(r.email) === validation.sanitized.email
      );
      if (duplicate2) {
        const err = new Error("An account with this email is already registered.");
        err.statusCode = 409;
        throw err;
      }
      const { salt: salt2, hash: hash2 } = hashPassword(input.password);
      const now2 = (/* @__PURE__ */ new Date()).toISOString();
      const uid2 = `biz-${crypto5.randomBytes(6).toString("hex")}`;
      const requiresMandatoryGovCheck = validation.sanitized.businessPresenceMode === "physical" || validation.sanitized.businessPresenceMode === "physical_and_digital";
      let businessIdVerification;
      if (validation.sanitized.businessRegistrationId) {
        const signedPayload = verifySignedBusinessIdToken(
          input.businessIdVerificationToken,
          validation.sanitized.businessRegistrationId
        );
        if (requiresMandatoryGovCheck && !signedPayload) {
          const err = new Error(
            'Mandatory Government Business ID verification step required: Click "Verify Gov ID" to validate your NIB/SIUP against official government portals (oss.go.id / ahu.go.id) before creating your account.'
          );
          err.statusCode = 400;
          throw err;
        }
        if (signedPayload) {
          businessIdVerification = {
            status: signedPayload.status,
            documentType: signedPayload.documentType,
            normalizedId: signedPayload.normalizedId,
            summary: signedPayload.summary,
            matchedGovernmentSourceCount: signedPayload.matchedGovernmentSourceCount,
            checkedAt: signedPayload.checkedAt
          };
        } else {
          const verified = await verifyBusinessIdAgainstOfficialSources({
            businessRegistrationId: validation.sanitized.businessRegistrationId,
            businessName: validation.sanitized.displayName,
            businessType: validation.sanitized.businessType
          });
          businessIdVerification = {
            status: verified.status,
            documentType: verified.documentType,
            normalizedId: verified.normalizedId,
            summary: verified.summary,
            matchedGovernmentSourceCount: verified.matchedGovernmentSources.length,
            checkedAt: verified.checkedAt
          };
        }
      }
      const newRecord = {
        uid: uid2,
        email: validation.sanitized.email,
        displayName: validation.sanitized.displayName,
        role: "user",
        accountCategory: "business_owner",
        status: "active",
        authProvider: "password",
        // Isolated Business Owner starts with 0 stores until store request is OTP-verified and Owner-approved
        assignedStoreIds: [],
        whatsapp: validation.sanitized.whatsapp,
        dateOfBirth: validation.sanitized.dateOfBirth,
        nationality: validation.sanitized.nationality,
        businessType: validation.sanitized.businessType,
        businessDescription: validation.sanitized.businessDescription,
        hasPhysicalStore: validation.sanitized.hasPhysicalStore,
        businessPresenceMode: validation.sanitized.businessPresenceMode,
        storeLocation: validation.sanitized.storeLocation,
        operatingHoursNote: validation.sanitized.operatingHoursNote,
        onlineStoreUrl: validation.sanitized.onlineStoreUrl,
        businessRegistrationId: validation.sanitized.businessRegistrationId,
        businessIdVerification,
        supplierProof: validation.sanitized.supplierProof,
        fulfillmentPlan: validation.sanitized.fulfillmentPlan,
        starterOccupation: validation.sanitized.starterOccupation,
        starterProductCategory: validation.sanitized.starterProductCategory,
        expectedBusinessModel: validation.sanitized.expectedBusinessModel,
        productOrServiceOrigin: validation.sanitized.productOrServiceOrigin,
        primarySalesChannel: validation.sanitized.primarySalesChannel,
        guardianOrSupervisorContact: validation.sanitized.guardianOrSupervisorContact,
        businessNote: input.businessNote?.trim().slice(0, 200) || validation.sanitized.businessType,
        lastSubmissionClassification: telemetry.classification,
        lastKnownIp: cleanIp,
        knownDeviceFingerprints: [fingerprint.fingerprintId],
        firstSignInCompleted: true,
        passwordSalt: salt2,
        passwordHash: hash2,
        createdAt: now2,
        updatedAt: now2,
        lastLoginAt: now2
      };
      const driveArchive2 = await this.archiveProfileToDrive(newRecord);
      records.push(newRecord);
      await this.persistRecords(records);
      await multiTenantSecurityService.appendActivityLog({
        category: "account_registered",
        actor: newRecord.email,
        title: `Business Owner Registered (${validation.sanitized.businessPresenceMode})`,
        detail: `${newRecord.displayName} registered as ${validation.sanitized.businessPresenceMode} Business Owner (${validation.sanitized.businessType}).`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: telemetry.classification !== "human_verified",
        riskScore: telemetry.riskScore,
        riskReasons: telemetry.signals
      });
      const account2 = toPublicProfile(newRecord);
      return { account: account2, token: issueSessionToken(account2), driveArchive: driveArchive2, telemetry };
    }
    const workerVal = validateWorkerRegistrationInput({
      displayName: input.displayName,
      email: input.email,
      password: input.password,
      whatsapp: input.whatsapp,
      dateOfBirth: input.dateOfBirth,
      nationality: input.nationality,
      targetStoreId: input.targetStoreId ?? "",
      boundInviteCode: input.boundInviteCode ?? "",
      jobRole: input.jobRole ?? "",
      employerOwnerName: input.employerOwnerName
    });
    if (!workerVal.valid || !workerVal.sanitized) {
      const err = new Error(workerVal.error || "Invalid Worker registration data.");
      err.statusCode = isOwnerEmail(input.email) ? 403 : 400;
      throw err;
    }
    const duplicate = records.find(
      (r) => normalizeEmail(r.email) === workerVal.sanitized.email
    );
    if (duplicate) {
      const err = new Error("An account with this email is already registered.");
      err.statusCode = 409;
      throw err;
    }
    const targetStore = allStores.find(
      (s) => s.id.toLowerCase() === workerVal.sanitized.targetStoreId.toLowerCase()
    );
    if (!targetStore) {
      const err = new Error(
        `Store / Bot ID "${workerVal.sanitized.targetStoreId}" was not found. Ask your Business Owner for the exact Store ID.`
      );
      err.statusCode = 404;
      throw err;
    }
    const uid = `wrk-${crypto5.randomBytes(6).toString("hex")}`;
    const binding = await multiTenantSecurityService.consumeBindingOnWorkerRegistration({
      store: targetStore,
      inviteCode: workerVal.sanitized.boundInviteCode,
      workerEmail: workerVal.sanitized.email,
      workerUid: uid,
      workerDisplayName: workerVal.sanitized.displayName,
      jobRole: workerVal.sanitized.jobRole
    });
    const { salt, hash } = hashPassword(input.password);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const workerRecord = {
      uid,
      email: workerVal.sanitized.email,
      displayName: workerVal.sanitized.displayName,
      role: "user",
      accountCategory: "worker",
      status: "active",
      authProvider: "password",
      assignedStoreIds: [targetStore.id],
      whatsapp: workerVal.sanitized.whatsapp,
      dateOfBirth: workerVal.sanitized.dateOfBirth,
      nationality: workerVal.sanitized.nationality,
      targetStoreId: targetStore.id,
      jobRole: workerVal.sanitized.jobRole,
      boundInviteCode: binding.inviteCode,
      employerOwnerUid: targetStore.ownerUid,
      employerOwnerName: workerVal.sanitized.employerOwnerName || targetStore.ownerName,
      businessNote: `${workerVal.sanitized.jobRole} @ ${targetStore.storeName}`,
      firstSignInCompleted: true,
      autoLoginEnabled: binding.autoLoginEnabled,
      lastSubmissionClassification: telemetry.classification,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now
    };
    const driveArchive = await this.archiveProfileToDrive(workerRecord);
    records.push(workerRecord);
    await this.persistRecords(records);
    await multiTenantSecurityService.appendActivityLog({
      category: "account_registered",
      actor: workerRecord.email,
      storeId: targetStore.id,
      storeName: targetStore.storeName,
      title: "Bound Worker Registered",
      detail: `${workerRecord.displayName} joined ${targetStore.storeName} (${targetStore.id}) as ${workerRecord.jobRole}.`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: telemetry.classification !== "human_verified",
      riskScore: telemetry.riskScore,
      riskReasons: telemetry.signals
    });
    const account = toPublicProfile(workerRecord);
    return { account, token: issueSessionToken(account), driveArchive, telemetry };
  }
  async provisionExploreDemoAccounts(requestMeta) {
    const records = await this.loadRecords();
    const suffix = crypto5.randomBytes(4).toString("hex");
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + DEMO_SANDBOX_TTL_MS).toISOString();
    const ownerUid = `demo-biz-${suffix}`;
    const staffUid = `demo-wrk-${suffix}`;
    const ownerEmail = `demo.owner.${suffix}@${DEMO_EMAIL_DOMAIN}`;
    const staffEmail = `demo.staff.${suffix}@${DEMO_EMAIL_DOMAIN}`;
    const ownerDisplayName = "Demo Business Owner";
    const staffDisplayName = "Demo Store Staff";
    const staffJobRole = "POS Cashier & Dispatch Staff";
    const ownerPassword = `Demo!${crypto5.randomBytes(8).toString("base64url")}`;
    const staffPassword = `Staff!${crypto5.randomBytes(8).toString("base64url")}`;
    const { store, binding } = await multiTenantSecurityService.provisionDemoStoreAndStaffBinding({
      storeSuffix: suffix,
      ownerUid,
      ownerEmail,
      ownerDisplayName,
      staffUid,
      staffEmail,
      staffDisplayName,
      staffJobRole,
      nowIso,
      expiresAtIso
    });
    const ownerHash = hashPassword(ownerPassword);
    const staffHash = hashPassword(staffPassword);
    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const clientContext = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ""
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? "",
      clientContext
    });
    const ownerRecord = {
      uid: ownerUid,
      email: ownerEmail,
      displayName: ownerDisplayName,
      role: "user",
      accountCategory: "business_owner",
      status: "active",
      authProvider: "password",
      assignedStoreIds: [store.id],
      businessType: store.businessType,
      businessDescription: "Temporary Explore Demo sandbox storefront (no NIB or email verification required).",
      hasPhysicalStore: true,
      businessPresenceMode: "online_digital",
      businessNote: "Temporary Explore Demo Business Owner (2-hour sandbox)",
      emailVerified: true,
      phoneVerified: true,
      firstSignInCompleted: true,
      isDemoAccount: true,
      demoExpiresAt: expiresAtIso,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: ownerHash.salt,
      passwordHash: ownerHash.hash,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: nowIso
    };
    const staffRecord = {
      uid: staffUid,
      email: staffEmail,
      displayName: staffDisplayName,
      role: "user",
      accountCategory: "worker",
      status: "active",
      authProvider: "password",
      assignedStoreIds: [store.id],
      targetStoreId: store.id,
      jobRole: staffJobRole,
      boundInviteCode: binding.inviteCode,
      employerOwnerUid: ownerUid,
      employerOwnerName: ownerDisplayName,
      businessNote: `${staffJobRole} @ ${store.storeName}`,
      emailVerified: true,
      firstSignInCompleted: true,
      autoLoginEnabled: false,
      isDemoAccount: true,
      demoExpiresAt: expiresAtIso,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: staffHash.salt,
      passwordHash: staffHash.hash,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: nowIso
    };
    records.push(ownerRecord, staffRecord);
    await this.persistRecords(records);
    const ownerAccount = toPublicProfile(ownerRecord);
    const staffAccount = toPublicProfile(staffRecord);
    const ownerToken = issueSessionToken(ownerAccount);
    const staffToken = issueSessionToken(staffAccount);
    return {
      account: ownerAccount,
      token: ownerToken,
      demoCredentials: {
        storeId: store.id,
        storeName: store.storeName,
        expiresAt: expiresAtIso,
        businessOwner: {
          email: ownerEmail,
          password: ownerPassword,
          displayName: ownerAccount.displayName,
          account: ownerAccount,
          token: ownerToken
        },
        storeStaff: {
          email: staffEmail,
          password: staffPassword,
          displayName: staffAccount.displayName,
          jobRole: staffJobRole,
          account: staffAccount,
          token: staffToken
        }
      }
    };
  }
  async loginWithPassword(rawEmail, password, requestMeta) {
    const email = normalizeEmail(rawEmail);
    if (!email || typeof password !== "string" || password.length === 0) {
      const err = new Error("Email and password are required.");
      err.statusCode = 400;
      throw err;
    }
    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, requestMeta?.headers);
    const clientCtx = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ""
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? "",
      clientContext: clientCtx
    });
    const records = await this.loadRecords();
    const record = records.find((r) => normalizeEmail(r.email) === email);
    const recordAuthAttempt = async (outcome, targetRecord) => {
      const evalRes = evaluateLoginSecurityEvent({
        outcome,
        ipGeo: geoLocation,
        fingerprint,
        knownFingerprints: targetRecord?.knownDeviceFingerprints,
        lastKnownIp: targetRecord?.lastKnownIp
      });
      const storeId = targetRecord && targetRecord.assignedStoreIds.length > 0 && targetRecord.assignedStoreIds[0] !== "*" ? targetRecord.assignedStoreIds[0] : void 0;
      await multiTenantSecurityService.appendActivityLog({
        category: evalRes.category,
        actor: email,
        storeId,
        title: outcome === "succeeded" ? evalRes.suspiciousLogin ? "Sign-In Succeeded (Unrecognized Device / Location Alert)" : "Account Sign-In Verified" : outcome === "blocked_suspended" ? "Suspended Account Sign-In Blocked" : "Suspicious Failed Sign-In Attempt",
        detail: `${outcome === "succeeded" ? "Authenticated" : "Rejected"} email/password sign-in for ${email} from ${geoLocation.displayLabel} using ${fingerprint.browser} on ${fingerprint.os} (${fingerprint.fingerprintId}).`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: evalRes.suspiciousLogin,
        riskScore: evalRes.riskScore,
        riskReasons: evalRes.riskReasons
      });
    };
    if (isOwnerEmail(email)) {
      const envOwnerPassword = (process.env.OWNER_ADMIN_PASSWORD ?? "").trim();
      let ownerVerified = false;
      if (envOwnerPassword && safeCompareSecret(password, envOwnerPassword)) {
        ownerVerified = true;
      } else if (record?.passwordSalt && record?.passwordHash) {
        ownerVerified = verifyPassword(password, record.passwordSalt, record.passwordHash);
      } else {
        const err = new Error(
          "Owner password login is not configured yet. Sign in with Google as reynaldijulian05@gmail.com (or set OWNER_ADMIN_PASSWORD in server .env)."
        );
        err.statusCode = 401;
        throw err;
      }
      if (!ownerVerified || !record) {
        await recordAuthAttempt("failed_credentials", record);
        const err = new Error("Invalid Owner/Admin credentials.");
        err.statusCode = 401;
        throw err;
      }
      await recordAuthAttempt("succeeded", record);
      record.lastKnownIp = cleanIp;
      record.knownDeviceFingerprints = Array.from(
        /* @__PURE__ */ new Set([...record.knownDeviceFingerprints ?? [], fingerprint.fingerprintId])
      ).slice(-12);
      record.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
      record.updatedAt = record.lastLoginAt;
      await this.persistRecords(records);
      const account2 = toPublicProfile(record);
      return { account: account2, token: issueSessionToken(account2) };
    }
    if (!record || !record.passwordSalt || !record.passwordHash) {
      await recordAuthAttempt("failed_credentials", record);
      const err = new Error("Invalid email or password.");
      err.statusCode = 401;
      throw err;
    }
    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      await recordAuthAttempt("failed_credentials", record);
      const err = new Error("Invalid email or password.");
      err.statusCode = 401;
      throw err;
    }
    if (record.status === "suspended") {
      await recordAuthAttempt("blocked_suspended", record);
      const err = new Error(
        "This account has been suspended. Contact your Business Owner or reynaldijulian05@gmail.com."
      );
      err.statusCode = 403;
      throw err;
    }
    await recordAuthAttempt("succeeded", record);
    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      /* @__PURE__ */ new Set([...record.knownDeviceFingerprints ?? [], fingerprint.fingerprintId])
    ).slice(-12);
    record.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
    record.updatedAt = record.lastLoginAt;
    record.firstSignInCompleted = true;
    let autoLoginCookieValue;
    if (record.accountCategory === "worker" && record.assignedStoreIds.length > 0) {
      const primaryStoreId = record.assignedStoreIds[0];
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === primaryStoreId);
      if (targetStore) {
        const activeBinding = await multiTenantSecurityService.markExistingWorkerActiveBinding({
          store: targetStore,
          workerUid: record.uid,
          workerEmail: record.email,
          workerDisplayName: record.displayName,
          jobRole: record.jobRole
        });
        record.autoLoginEnabled = activeBinding.autoLoginEnabled;
        if (activeBinding.autoLoginEnabled) {
          autoLoginCookieValue = multiTenantSecurityService.signWorkerAutoLoginCookie({
            workerUid: record.uid,
            storeId: primaryStoreId,
            bindingId: activeBinding.id
          });
        }
      }
    }
    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account), autoLoginCookieValue };
  }
  async resumeBoundWorkerFromCookie(cookieVal, requestMeta) {
    const verified = multiTenantSecurityService.verifyWorkerAutoLoginCookie(cookieVal);
    if (!verified) return null;
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === verified.workerUid);
    if (!record || record.status !== "active" || isOwnerEmail(record.email) || record.accountCategory === "business_owner" || !record.firstSignInCompleted || !record.assignedStoreIds.includes(verified.storeId)) {
      return null;
    }
    const activeBinding = await multiTenantSecurityService.findAutoLoginBindingForWorker(
      verified.workerUid,
      verified.storeId
    );
    if (!activeBinding) return null;
    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, requestMeta?.headers);
    const clientCtx = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ""
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? "",
      clientContext: clientCtx
    });
    const evalRes = evaluateLoginSecurityEvent({
      outcome: "succeeded",
      ipGeo: geoLocation,
      fingerprint,
      knownFingerprints: record.knownDeviceFingerprints,
      lastKnownIp: record.lastKnownIp
    });
    await multiTenantSecurityService.appendActivityLog({
      category: evalRes.category,
      actor: record.email,
      storeId: verified.storeId,
      title: "Bound Worker Auto-Login Resumed",
      detail: `Resumed bound worker session for ${record.email} (${verified.storeId}) from ${geoLocation.displayLabel} \xB7 ${fingerprint.fingerprintId}.`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: evalRes.suspiciousLogin,
      riskScore: evalRes.riskScore,
      riskReasons: evalRes.riskReasons
    });
    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      /* @__PURE__ */ new Set([...record.knownDeviceFingerprints ?? [], fingerprint.fingerprintId])
    ).slice(-12);
    record.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account) };
  }
  async verifyFirebaseSession(params) {
    if (!params.idToken || typeof params.idToken !== "string") {
      const err = new Error("Firebase ID token is required.");
      err.statusCode = 400;
      throw err;
    }
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebase_applet_config_default.apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: params.idToken }),
        signal: AbortSignal.timeout(8e3)
      }
    );
    if (!lookupRes.ok) {
      const err = new Error("Unable to verify Firebase authentication token.");
      err.statusCode = 401;
      throw err;
    }
    const lookupData = await lookupRes.json();
    const fbUser = lookupData.users?.[0];
    if (!fbUser?.localId || !fbUser?.email) {
      const err = new Error("Verified Google account email not found.");
      err.statusCode = 401;
      throw err;
    }
    const email = normalizeEmail(fbUser.email);
    const isVerifiedOwner = isOwnerEmail(email) && fbUser.emailVerified === true;
    const cleanIp = normalizeIpAddress(params.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, params.headers);
    const clientCtx = parseDeviceContextFromHeaders(params.headers, params.userAgent ?? "");
    const fingerprint = buildDeviceFingerprint({
      userAgent: params.userAgent ?? "",
      clientContext: clientCtx
    });
    if (isOwnerEmail(email) && !fbUser.emailVerified) {
      const err = new Error("Owner Google email must be verified.");
      err.statusCode = 403;
      throw err;
    }
    const records = await this.loadRecords();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let record = records.find((r) => normalizeEmail(r.email) === email);
    if (record) {
      if (record.status === "suspended" && !isVerifiedOwner) {
        const evalBlocked = evaluateLoginSecurityEvent({
          outcome: "blocked_suspended",
          ipGeo: geoLocation,
          fingerprint,
          knownFingerprints: record.knownDeviceFingerprints,
          lastKnownIp: record.lastKnownIp
        });
        await multiTenantSecurityService.appendActivityLog({
          category: "login_blocked",
          actor: email,
          title: "Suspended Google Account Sign-In Blocked",
          detail: `Blocked Google sign-in attempt on suspended account ${email} from ${geoLocation.displayLabel} (${fingerprint.fingerprintId}).`,
          ipAddress: cleanIp,
          geoLocation,
          deviceFingerprint: fingerprint,
          suspiciousLogin: true,
          riskScore: evalBlocked.riskScore,
          riskReasons: evalBlocked.riskReasons
        });
        const err = new Error(
          "This account has been suspended by the Owner/Admin."
        );
        err.statusCode = 403;
        throw err;
      }
      record.displayName = fbUser.displayName?.trim() || record.displayName;
      record.role = isVerifiedOwner ? "owner" : "user";
      if (isVerifiedOwner) {
        record.accountCategory = "platform_owner";
        record.assignedStoreIds = ["*"];
      }
      record.emailVerified = true;
      record.firstSignInCompleted = true;
      record.lastLoginAt = now;
      record.updatedAt = now;
    } else {
      record = {
        uid: fbUser.localId,
        email,
        displayName: fbUser.displayName?.trim() || email.split("@")[0],
        role: isVerifiedOwner ? "owner" : "user",
        accountCategory: isVerifiedOwner ? "platform_owner" : "worker",
        status: "active",
        authProvider: "google",
        // Unbound Google users start with ZERO store access until bound to a store or approved as a Business Owner
        assignedStoreIds: isVerifiedOwner ? ["*"] : [],
        businessNote: isVerifiedOwner ? "Sole Platform Owner / Admin Account" : "Unbound Google User (Requires Store Binding)",
        emailVerified: true,
        firstSignInCompleted: true,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now
      };
      records.push(record);
    }
    const evalGoogle = evaluateLoginSecurityEvent({
      outcome: "succeeded",
      ipGeo: geoLocation,
      fingerprint,
      knownFingerprints: record.knownDeviceFingerprints,
      lastKnownIp: record.lastKnownIp
    });
    await multiTenantSecurityService.appendActivityLog({
      category: evalGoogle.category,
      actor: email,
      title: "Google OAuth Sign-In Verified",
      detail: `Verified Google session for ${email} from ${geoLocation.displayLabel} \xB7 ${fingerprint.browser} on ${fingerprint.os} (${fingerprint.fingerprintId}).`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: evalGoogle.suspiciousLogin,
      riskScore: evalGoogle.riskScore,
      riskReasons: evalGoogle.riskReasons
    });
    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      /* @__PURE__ */ new Set([...record.knownDeviceFingerprints ?? [], fingerprint.fingerprintId])
    ).slice(-12);
    const driveArchive = await this.archiveProfileToDrive(record, {
      oauthAccessToken: params.oauthAccessToken,
      userRootFolderIds: params.userRootFolderIds
    });
    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return {
      account,
      token: issueSessionToken(account),
      driveArchive
    };
  }
  async setOwnerBackupPassword(actorEmail, newPassword) {
    if (!isOwnerEmail(actorEmail)) {
      const err = new Error("Only the verified Owner/Admin can set the Owner backup password.");
      err.statusCode = 403;
      throw err;
    }
    if (typeof newPassword !== "string" || newPassword.length < 10 || newPassword.length > 128) {
      const err = new Error("Owner backup password must be at least 10 characters.");
      err.statusCode = 400;
      throw err;
    }
    const records = await this.loadRecords();
    const owner = records.find((r) => isOwnerEmail(r.email));
    if (!owner) {
      throw new Error("Owner account record not found.");
    }
    const { salt, hash } = hashPassword(newPassword);
    owner.passwordSalt = salt;
    owner.passwordHash = hash;
    owner.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await this.persistRecords(records);
  }
  async updateSelfProfile(actorUid, input, driveOptions) {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === actorUid);
    if (!record) {
      const err = new Error("Account not found.");
      err.statusCode = 404;
      throw err;
    }
    const currentProfile = toPublicProfile(record);
    const validation = validateProfileSettingsInput(input, currentProfile);
    if (!validation.valid || !validation.displayName) {
      const err = new Error(validation.error || "Invalid profile settings.");
      err.statusCode = 400;
      throw err;
    }
    if (validation.emailChanged && validation.nextEmail) {
      const duplicate = records.find(
        (r) => r.uid !== actorUid && normalizeEmail(r.email) === validation.nextEmail
      );
      if (duplicate) {
        const err = new Error(
          "Another account is already registered with that email address."
        );
        err.statusCode = 409;
        throw err;
      }
      if (record.passwordSalt && record.passwordHash) {
        const ok = verifyPassword(
          input.currentPasswordForEmailChange ?? "",
          record.passwordSalt,
          record.passwordHash
        );
        if (!ok) {
          const err = new Error("Current password is incorrect.");
          err.statusCode = 401;
          throw err;
        }
      }
      record.email = validation.nextEmail;
    }
    record.displayName = validation.displayName;
    record.whatsapp = validation.whatsapp;
    record.contactEmail = validation.contactEmail;
    record.businessNote = validation.businessNote;
    record.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);
    const updatedProfile = toPublicProfile(record);
    return {
      account: updatedProfile,
      token: issueSessionToken(updatedProfile),
      driveArchive
    };
  }
  async changeSelfPassword(actorUid, input) {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === actorUid);
    if (!record) {
      const err = new Error("Account not found.");
      err.statusCode = 404;
      throw err;
    }
    const isOwner = isOwnerEmail(record.email);
    const hasStoredHash = Boolean(record.passwordSalt && record.passwordHash);
    const envOwnerPassword = isOwner ? (process.env.OWNER_ADMIN_PASSWORD ?? "").trim() : "";
    const hasExistingPassword = hasStoredHash || Boolean(envOwnerPassword);
    const validation = validatePasswordChangeInput(input, {
      isOwner,
      hasExistingPassword
    });
    if (!validation.valid) {
      const err = new Error(validation.error || "Invalid password update.");
      err.statusCode = 400;
      throw err;
    }
    if (hasExistingPassword) {
      const currentPwd = input.currentPassword ?? "";
      let verified = false;
      if (hasStoredHash && record.passwordSalt && record.passwordHash) {
        verified = verifyPassword(currentPwd, record.passwordSalt, record.passwordHash);
      }
      if (!verified && envOwnerPassword) {
        verified = safeCompareSecret(currentPwd, envOwnerPassword);
      }
      if (!verified) {
        const err = new Error("Current password is incorrect.");
        err.statusCode = 401;
        throw err;
      }
    }
    const { salt, hash } = hashPassword(input.newPassword);
    record.passwordSalt = salt;
    record.passwordHash = hash;
    record.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await this.persistRecords(records);
    return { account: toPublicProfile(record) };
  }
  async updateAccountByOwner(targetUid, patch, driveOptions) {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === targetUid);
    if (!record) {
      const err = new Error("Account not found.");
      err.statusCode = 404;
      throw err;
    }
    const targetIsOwner = isOwnerEmail(record.email);
    if (typeof patch.displayName === "string" && patch.displayName.trim().length >= 2) {
      record.displayName = patch.displayName.trim().slice(0, 100);
    }
    if (typeof patch.whatsapp === "string") {
      record.whatsapp = patch.whatsapp.trim().slice(0, 40) || void 0;
    }
    if (typeof patch.businessNote === "string") {
      record.businessNote = patch.businessNote.trim().slice(0, 200) || void 0;
    }
    if (!targetIsOwner) {
      if (patch.status === "active" || patch.status === "suspended") {
        record.status = patch.status;
      }
      if (patch.accountCategory === "business_owner" || patch.accountCategory === "worker") {
        record.accountCategory = patch.accountCategory;
      }
      if (Array.isArray(patch.assignedStoreIds)) {
        const cleaned = patch.assignedStoreIds.filter((id) => typeof id === "string" && id.trim().length > 0 && id.trim() !== "*").map((id) => id.trim().slice(0, 40)).slice(0, 25);
        record.assignedStoreIds = cleaned;
      }
      record.role = "user";
    } else {
      record.role = "owner";
      record.accountCategory = "platform_owner";
      record.status = "active";
      record.assignedStoreIds = ["*"];
    }
    record.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);
    return { account: toPublicProfile(record), driveArchive };
  }
  async syncAccountToDrive(targetUid, driveOptions) {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === targetUid);
    if (!record) {
      const err = new Error("Account not found.");
      err.statusCode = 404;
      throw err;
    }
    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);
    return { account: toPublicProfile(record), driveArchive };
  }
  async deleteAccountByOwner(targetUid) {
    const records = await this.loadRecords();
    const target = records.find((r) => r.uid === targetUid);
    if (!target) {
      const err = new Error("Account not found.");
      err.statusCode = 404;
      throw err;
    }
    if (isOwnerEmail(target.email)) {
      const err = new Error("The sole Owner/Admin account cannot be deleted.");
      err.statusCode = 403;
      throw err;
    }
    const remaining = records.filter((r) => r.uid !== targetUid);
    await this.persistRecords(remaining);
  }
};
var accountAuthService = new AccountAuthService();

// server/lowStockEmailService.ts
import fs5 from "node:fs/promises";
import path5 from "node:path";

// src/utils/lowStockEmailDigest.ts
var EMAIL_PATTERN3 = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function validateDigestRecipientEmail(email) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized: "", error: "Recipient email address is required." };
  }
  if (normalized.length > 254 || !EMAIL_PATTERN3.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Enter a valid business owner email address (e.g. owner@example.com)."
    };
  }
  return { valid: true, normalized };
}
function escapeHtml(raw) {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function computeLowStockAlertSignature(alerts) {
  return [...alerts].map((a) => `${a.storeId}:${a.productId}:${a.currentStock}:${a.threshold}`).sort().join("|");
}
var SEVERITY_LABEL = {
  out_of_stock: "OUT OF STOCK",
  critical: "CRITICAL LOW",
  low: "LOW STOCK"
};
var SEVERITY_RANK = {
  out_of_stock: 0,
  critical: 1,
  low: 2
};
function buildLowStockDigestEmailContent(params) {
  const generatedAtIso = params.generatedAtIso ?? (/* @__PURE__ */ new Date()).toISOString();
  const storeFilterId = params.storeFilterId ?? "all";
  const filtered = params.alerts.filter((item) => {
    if (storeFilterId !== "all" && item.storeId !== storeFilterId) return false;
    if (params.includeOutOfStockOnly && item.severity !== "out_of_stock") return false;
    return true;
  }).sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    if (a.currentStock !== b.currentStock) return a.currentStock - b.currentStock;
    return a.productName.localeCompare(b.productName);
  });
  const outOfStockCount = filtered.filter((i) => i.severity === "out_of_stock").length;
  const criticalCount = filtered.filter((i) => i.severity === "critical").length;
  const affectedStores = Array.from(new Set(filtered.map((i) => `${i.storeId} (${i.storeName})`)));
  const triggerLabel = params.triggerSource === "auto_stock_drop" ? "Automated Threshold Trigger" : "Manual Executive Digest";
  const subjectSuffix = outOfStockCount > 0 ? ` (${outOfStockCount} Out of Stock)` : criticalCount > 0 ? ` (${criticalCount} Critical)` : "";
  const subject = filtered.length === 0 ? "[TSNChatbot] Inventory Digest \u2014 All Monitored Products Healthy" : `[TSNChatbot] Low-Stock Alert Digest \u2014 ${filtered.length} ${filtered.length === 1 ? "item" : "items"} below threshold${subjectSuffix}`;
  const dateStr = generatedAtIso.replace("T", " ").slice(0, 19) + " UTC";
  const textLines = [
    "TSNChatbot Main Station \u2014 Low-Stock Inventory Digest",
    `Generated: ${dateStr}`,
    `Trigger: ${triggerLabel}`,
    `Recipient: ${params.recipientEmail}`,
    `Monitored Alerts: ${filtered.length} (${outOfStockCount} out of stock, ${criticalCount} critical)`,
    ""
  ];
  if (filtered.length === 0) {
    textLines.push("All monitored store inventory quantities currently meet or exceed their POS thresholds.");
  } else {
    textLines.push("Items Requiring Restock:");
    for (const item of filtered) {
      const deficit = Math.max(0, item.threshold - item.currentStock);
      textLines.push(
        `- [${SEVERITY_LABEL[item.severity]}] ${item.storeId} \xB7 ${item.storeName} | ${item.productName} (${item.categoryName}) \u2014 ${item.currentStock} in stock (threshold ${item.threshold}, restock at least +${deficit})`
      );
    }
  }
  textLines.push("", "Open TSNChatbot Main Station -> Store POS & Catalog to restock inventory.");
  const textBody = textLines.join("\n");
  const rowsHtml = filtered.map((item) => {
    const deficit = Math.max(0, item.threshold - item.currentStock);
    const badgeColor = item.severity === "out_of_stock" || item.severity === "critical" ? "#be123c" : "#b45309";
    return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">
            <strong>${escapeHtml(item.productName)}</strong><br/>
            <span style="font-size:12px;color:#64748b;">${escapeHtml(item.storeId)} \xB7 ${escapeHtml(item.storeName)} \xB7 ${escapeHtml(item.categoryName)}</span>
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:${badgeColor};">
            ${escapeHtml(SEVERITY_LABEL[item.severity])}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:13px;text-align:right;color:#0f172a;">
            ${item.currentStock} / ${item.threshold}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:13px;text-align:right;color:#4f46e5;">
            +${deficit}
          </td>
        </tr>`;
  }).join("");
  const htmlBody = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;background:#f8fafc;">
        <div style="font-size:12px;font-weight:600;color:#4f46e5;text-transform:uppercase;letter-spacing:0.04em;">TSNChatbot Main Station</div>
        <h1 style="margin:6px 0 4px;font-size:20px;color:#0f172a;">Low-Stock Inventory Digest</h1>
        <p style="margin:0;font-size:13px;color:#475569;">${escapeHtml(triggerLabel)} \xB7 ${escapeHtml(dateStr)}</p>
      </div>
      <div style="padding:20px 24px;">
        <p style="margin:0 0 16px;font-size:14px;color:#334155;">
          ${filtered.length === 0 ? "All monitored inventory items currently meet or exceed their configured POS thresholds." : `<strong>${filtered.length}</strong> inventory ${filtered.length === 1 ? "item has" : "items have"} fallen below configured POS thresholds across <strong>${affectedStores.length}</strong> ${affectedStores.length === 1 ? "store" : "stores"}.`}
        </p>
        ${filtered.length > 0 ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="padding:10px 12px;text-align:left;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Product &amp; Store</th>
              <th style="padding:10px 12px;text-align:left;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Status</th>
              <th style="padding:10px 12px;text-align:right;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Stock / Min</th>
              <th style="padding:10px 12px;text-align:right;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Needed</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>` : ""}
      </div>
      <div style="padding:14px 24px;border-top:1px solid #e2e8f0;background:#f8fafc;font-size:12px;color:#64748b;">
        Sent to ${escapeHtml(params.recipientEmail)} by TSNChatbot Automated Inventory Watchdog.
      </div>
    </div>
  </body>
</html>`;
  return {
    recipientEmail: params.recipientEmail,
    subject,
    textBody,
    htmlBody,
    alertCount: filtered.length,
    outOfStockCount,
    criticalCount,
    affectedStores,
    items: filtered,
    alertSignature: computeLowStockAlertSignature(filtered)
  };
}

// server/lowStockEmailService.ts
var NOTIFICATIONS_DIR = path5.resolve(process.cwd(), "data", "notifications");
var DIGEST_LOG_FILE = path5.join(NOTIFICATIONS_DIR, "low-stock-digests.json");
var MAX_STORED_LOGS = 50;
function getProviderMeta() {
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  const fromEmail = (process.env.NOTIFICATION_FROM_EMAIL ?? "").trim() || "TSNChatbot Alerts <alerts@resend.dev>";
  if (apiKey) {
    return {
      providerMode: "live_resend",
      providerLabel: "Resend Transactional Email API",
      fromEmail,
      apiKey
    };
  }
  return {
    providerMode: "sandbox_outbox",
    providerLabel: "Local Digest Outbox (Add RESEND_API_KEY for live email)",
    fromEmail,
    apiKey: ""
  };
}
async function readStoredDigestLogs() {
  try {
    const raw = await fs5.readFile(DIGEST_LOG_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function writeStoredDigestLogs(logs) {
  await fs5.mkdir(NOTIFICATIONS_DIR, { recursive: true });
  await fs5.writeFile(
    DIGEST_LOG_FILE,
    JSON.stringify(logs.slice(0, MAX_STORED_LOGS), null, 2),
    "utf8"
  );
}
function sanitizeIncomingItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const cleaned = [];
  for (const entry of rawItems.slice(0, 100)) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry;
    const storeId = typeof obj.storeId === "string" ? obj.storeId.trim().slice(0, 64) : "";
    const storeName = typeof obj.storeName === "string" ? obj.storeName.trim().slice(0, 120) : "";
    const categoryName = typeof obj.categoryName === "string" ? obj.categoryName.trim().slice(0, 120) : "Catalog";
    const productId = typeof obj.productId === "string" ? obj.productId.trim().slice(0, 80) : "";
    const productName = typeof obj.productName === "string" ? obj.productName.trim().slice(0, 160) : "";
    const currentStock = typeof obj.currentStock === "number" && Number.isFinite(obj.currentStock) ? Math.max(0, Math.floor(obj.currentStock)) : 0;
    const threshold = typeof obj.threshold === "number" && Number.isFinite(obj.threshold) ? Math.max(1, Math.floor(obj.threshold)) : 5;
    if (!storeId || !productName) continue;
    const severity = currentStock <= 0 ? "out_of_stock" : currentStock <= Math.max(1, Math.floor(threshold / 2)) ? "critical" : "low";
    cleaned.push({
      storeId,
      storeName: storeName || storeId,
      categoryName,
      productId: productId || productName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      productName,
      currentStock,
      threshold,
      severity
    });
  }
  return cleaned;
}
async function getLowStockDigestStatus() {
  const provider = getProviderMeta();
  const logs = await readStoredDigestLogs();
  return {
    providerMode: provider.providerMode,
    providerLabel: provider.providerLabel,
    fromEmail: provider.fromEmail,
    logs
  };
}
async function dispatchLowStockDigestEmail(input) {
  const emailCheck = validateDigestRecipientEmail(input.recipientEmail);
  if (!emailCheck.valid) {
    const err = new Error(emailCheck.error || "Invalid recipient email address.");
    err.statusCode = 400;
    throw err;
  }
  const sanitizedItems = sanitizeIncomingItems(input.items);
  if (sanitizedItems.length === 0) {
    const err = new Error(
      "No low-stock items to include in the digest. All monitored inventory items are currently healthy."
    );
    err.statusCode = 400;
    throw err;
  }
  const triggerSource = input.triggerSource === "auto_stock_drop" ? "auto_stock_drop" : "manual_owner";
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const digest = buildLowStockDigestEmailContent({
    recipientEmail: emailCheck.normalized,
    alerts: sanitizedItems,
    storeFilterId: typeof input.storeFilterId === "string" ? input.storeFilterId : "all",
    includeOutOfStockOnly: Boolean(input.includeOutOfStockOnly),
    triggerSource,
    generatedAtIso: nowIso
  });
  if (digest.alertCount === 0) {
    const err = new Error(
      "No low-stock items match your active store or severity digest filter."
    );
    err.statusCode = 400;
    throw err;
  }
  const provider = getProviderMeta();
  const logId = `dig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  let status = "sent";
  let providerMessageId;
  let errorDetail;
  if (provider.providerMode === "live_resend") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1e4);
    try {
      const upstream = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: provider.fromEmail,
          to: [digest.recipientEmail],
          subject: digest.subject,
          html: digest.htmlBody,
          text: digest.textBody
        }),
        signal: controller.signal
      });
      const body = await upstream.json().catch(() => ({}));
      if (upstream.ok) {
        providerMessageId = typeof body.id === "string" ? body.id : void 0;
      } else {
        status = "failed";
        errorDetail = typeof body.message === "string" && body.message.trim() ? `Email provider HTTP ${upstream.status}: ${body.message.slice(0, 180)}` : `Email provider returned HTTP ${upstream.status}.`;
      }
    } catch (error) {
      status = "failed";
      errorDetail = error instanceof Error ? error.message : "Outbound email request timed out.";
    } finally {
      clearTimeout(timeout);
    }
  } else {
    providerMessageId = `outbox_${logId}`;
  }
  const logEntry = {
    id: logId,
    sentAt: nowIso,
    recipientEmail: digest.recipientEmail,
    subject: digest.subject,
    triggerSource,
    deliveryMode: provider.providerMode,
    status,
    alertCount: digest.alertCount,
    outOfStockCount: digest.outOfStockCount,
    criticalCount: digest.criticalCount,
    affectedStores: digest.affectedStores,
    items: digest.items,
    textPreview: digest.textBody,
    providerMessageId,
    errorDetail
  };
  const existing = await readStoredDigestLogs();
  await writeStoredDigestLogs([logEntry, ...existing]);
  return {
    log: logEntry,
    providerMode: provider.providerMode
  };
}

// server/dailyBackupScheduler.ts
import crypto6 from "node:crypto";
import fs6 from "node:fs/promises";
import path6 from "node:path";

// src/utils/dailyBackupLogic.ts
function getUtcDateKey(date = /* @__PURE__ */ new Date()) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
var DEFAULT_DAILY_BACKUP_SCHEDULE = {
  enabled: true,
  scheduleHourUtc: 2,
  // 02:00 UTC (09:00 WIB)
  scheduleMinuteUtc: 0,
  retentionLabel: "Daily JSON Archive (/Backups/<botId>/)"
};
function sanitizeDailyBackupSchedule(input, fallback = DEFAULT_DAILY_BACKUP_SCHEDULE) {
  const hour = typeof input.scheduleHourUtc === "number" && Number.isFinite(input.scheduleHourUtc) ? Math.min(23, Math.max(0, Math.floor(input.scheduleHourUtc))) : fallback.scheduleHourUtc;
  const minute = typeof input.scheduleMinuteUtc === "number" && Number.isFinite(input.scheduleMinuteUtc) ? Math.min(59, Math.max(0, Math.floor(input.scheduleMinuteUtc))) : fallback.scheduleMinuteUtc;
  const enabled = typeof input.enabled === "boolean" ? input.enabled : fallback.enabled;
  return {
    enabled,
    scheduleHourUtc: hour,
    scheduleMinuteUtc: minute,
    retentionLabel: fallback.retentionLabel
  };
}
function computeNextDailyBackupRunIso(now, config, lastRunDateKey) {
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
  if (lastRunDateKey === todayKey || candidate.getTime() <= now.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate.toISOString();
}
function shouldTriggerScheduledDailyBackup(now, config, lastRunDateKey) {
  if (!config.enabled) return false;
  const todayKey = getUtcDateKey(now);
  if (lastRunDateKey === todayKey) return false;
  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const scheduledMinutes = config.scheduleHourUtc * 60 + config.scheduleMinuteUtc;
  return currentMinutes >= scheduledMinutes;
}
function sanitizeUserAccountForBackup(account) {
  return {
    uid: account.uid,
    email: account.email,
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    assignedStoreIds: [...account.assignedStoreIds],
    whatsapp: account.whatsapp,
    updatedAt: account.updatedAt
  };
}
function buildDailyBotBackupArchiveRecord(params) {
  const now = params.date ?? /* @__PURE__ */ new Date();
  const dateKey = getUtcDateKey(now);
  const safeStoreId = sanitizeSegment(params.storeId, "bot1").toLowerCase();
  const safeStoreSlug = sanitizeSegment(params.storeName, "Store");
  const timeStampCompact = `${String(now.getUTCHours()).padStart(2, "0")}${String(
    now.getUTCMinutes()
  ).padStart(2, "0")}`;
  const fileName = `${safeStoreSlug}_${dateKey}_DAILY-BACKUP_${safeStoreId}_${timeStampCompact}_102.json`;
  return {
    id: `backup-${safeStoreId}-${dateKey}-${now.getTime()}`,
    fileName,
    rootCategory: "Backups",
    folderPath: `Backups/${safeStoreId}/`,
    storeId: safeStoreId,
    storeName: params.storeName,
    customerId: "daily-backup-scheduler",
    customerName: "Automated Daily Archive",
    intentTag: "order-detail",
    recordType: "log",
    recordId: `BKP-${safeStoreId.toUpperCase()}-${dateKey.replace(/-/g, "")}-102`,
    createdAt: now.toISOString(),
    syncStatus: "saved_local_mirror",
    payload: {
      schemaVersion: "1.0",
      backupType: "daily_store_archive",
      triggerSource: params.triggerSource,
      archivedDateUtc: dateKey,
      archivedAt: now.toISOString(),
      targetFolder: `/Backups/${safeStoreId}/`,
      store: {
        storeId: safeStoreId,
        storeName: params.storeName,
        ...params.storeMeta ?? {}
      },
      summary: {
        logsCount: params.logs.length,
        transactionsCount: params.transactions.length,
        customerRecordsCount: params.userData.customerRecords.length,
        assignedAccountsCount: params.userData.assignedAccounts.length
      },
      logs: params.logs,
      transactions: params.transactions,
      userData: params.userData
    }
  };
}

// server/dailyBackupScheduler.ts
var BACKUP_STATE_DIR = path6.resolve(process.cwd(), "data", "backups");
var BACKUP_STATUS_FILE = path6.join(BACKUP_STATE_DIR, "daily-backup-status.json");
var DRIVE_MIRROR_ROOT = path6.resolve(process.cwd(), "data", "drive-mirror");
var SCHEDULER_TICK_MS = 6e4;
async function readMirrorJsonFiles(category, botId) {
  const dir = path6.resolve(DRIVE_MIRROR_ROOT, category, botId);
  if (!dir.startsWith(DRIVE_MIRROR_ROOT + path6.sep)) {
    return [];
  }
  try {
    const entries = await fs6.readdir(dir, { withFileTypes: true });
    const jsonFiles = entries.filter((e) => e.isFile() && e.name.endsWith(".json")).slice(0, 200);
    const records = [];
    for (const file of jsonFiles) {
      try {
        const fullPath = path6.resolve(dir, file.name);
        if (!fullPath.startsWith(dir + path6.sep)) continue;
        const raw = await fs6.readFile(fullPath, "utf8");
        const parsed = JSON.parse(raw);
        records.push({
          fileName: file.name,
          source: "server_mirror",
          ...parsed
        });
      } catch {
      }
    }
    return records;
  } catch {
    return [];
  }
}
var DailyDriveBackupScheduler = class {
  constructor() {
    this.state = null;
    this.timer = null;
    this.isRunningBackup = false;
    this.activeRunPromise = null;
  }
  async loadState() {
    if (this.state) return this.state;
    try {
      const raw = await fs6.readFile(BACKUP_STATUS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      this.state = {
        schedule: sanitizeDailyBackupSchedule(
          parsed.schedule ?? DEFAULT_DAILY_BACKUP_SCHEDULE
        ),
        lastRunDateKey: typeof parsed.lastRunDateKey === "string" ? parsed.lastRunDateKey : null,
        recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns.slice(0, 14) : []
      };
      return this.state;
    } catch {
      this.state = {
        schedule: { ...DEFAULT_DAILY_BACKUP_SCHEDULE },
        lastRunDateKey: null,
        recentRuns: []
      };
      return this.state;
    }
  }
  async persistState() {
    if (!this.state) return;
    try {
      await fs6.mkdir(BACKUP_STATE_DIR, { recursive: true });
      await fs6.writeFile(
        BACKUP_STATUS_FILE,
        JSON.stringify(this.state, null, 2),
        "utf8"
      );
    } catch {
    }
  }
  start() {
    if (this.timer) return;
    void this.loadState().then(() => {
      void this.tickScheduler();
    });
    this.timer = setInterval(() => {
      void this.tickScheduler();
    }, SCHEDULER_TICK_MS);
    this.timer.unref();
  }
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  async tickScheduler() {
    if (this.isRunningBackup) return;
    const state = await this.loadState();
    const now = /* @__PURE__ */ new Date();
    if (shouldTriggerScheduledDailyBackup(now, state.schedule, state.lastRunDateKey)) {
      console.log(
        `[DailyBackupScheduler] Triggering automated daily store backup for ${getUtcDateKey(now)}...`
      );
      try {
        await this.runBackupNow({ triggerSource: "scheduled_daily" });
      } catch (err) {
        console.error(
          "[DailyBackupScheduler] Automated daily backup failed:",
          err instanceof Error ? err.message : err
        );
      }
    }
  }
  async getStatusSnapshot(options) {
    const state = await this.loadState();
    const driveStatus = googleDriveService.getStatus();
    const liveDriveReady = Boolean(options?.hasUserOAuthToken) || driveStatus.serviceAccountConnected;
    const lastRun = state.recentRuns[0] ?? null;
    const currentState = this.isRunningBackup ? "running" : lastRun ? lastRun.status : "idle";
    return {
      schedulerRunning: Boolean(this.timer),
      currentState,
      schedule: state.schedule,
      driveDeliveryMode: liveDriveReady ? "google_drive_live" : "local_mirror_ready",
      driveDeliveryLabel: options?.hasUserOAuthToken ? "Google Drive Live (Owner OAuth Session)" : driveStatus.serviceAccountConnected ? "Google Drive Live (24/7 Service Account)" : "Confined Server Mirror (Connect Google Drive OAuth or Service Account for Cloud Upload)",
      nextScheduledRunAt: computeNextDailyBackupRunIso(
        /* @__PURE__ */ new Date(),
        state.schedule,
        state.lastRunDateKey
      ),
      lastRunDateKey: state.lastRunDateKey,
      lastRun,
      recentRuns: state.recentRuns
    };
  }
  async updateSchedule(patch, options) {
    const state = await this.loadState();
    state.schedule = sanitizeDailyBackupSchedule(patch, state.schedule);
    await this.persistState();
    return this.getStatusSnapshot(options);
  }
  async runBackupNow(options) {
    if (this.activeRunPromise) {
      return this.activeRunPromise;
    }
    this.activeRunPromise = this.executeBackup(options).finally(() => {
      this.activeRunPromise = null;
      this.isRunningBackup = false;
    });
    return this.activeRunPromise;
  }
  async executeBackup(options) {
    this.isRunningBackup = true;
    const state = await this.loadState();
    const startedAtDate = /* @__PURE__ */ new Date();
    const startedAt = startedAtDate.toISOString();
    const dateKey = getUtcDateKey(startedAtDate);
    const runId = `bkp-run-${dateKey}-${crypto6.randomBytes(3).toString("hex")}`;
    const sourceStores = Array.isArray(options.storesSnapshot) && options.storesSnapshot.length > 0 ? options.storesSnapshot.filter((s) => isValidStoreId(s.id)).slice(0, 50) : [];
    const sourceOrders = Array.isArray(options.ordersSnapshot) && options.ordersSnapshot.length > 0 ? options.ordersSnapshot : [];
    const sourceArchiveFiles = Array.isArray(options.archiveFilesSnapshot) && options.archiveFilesSnapshot.length > 0 ? options.archiveFilesSnapshot : [];
    const allAccounts = await accountAuthService.listAllAccounts().catch(() => []);
    const sanitizedAccounts = allAccounts.map(sanitizeUserAccountForBackup);
    const botResults = [];
    const createdArchives = [];
    for (const store of sourceStores) {
      const safeStoreId = store.id.trim().toLowerCase();
      const mirrorLogs = await readMirrorJsonFiles("Logs", safeStoreId);
      const mirrorLogNames = new Set(mirrorLogs.map((l) => String(l.fileName ?? "")));
      const extraArchiveLogs = sourceArchiveFiles.filter(
        (f) => f.storeId.toLowerCase() === safeStoreId && f.rootCategory === "Logs" && !mirrorLogNames.has(f.fileName)
      ).map((f) => ({
        fileName: f.fileName,
        source: "workspace_ledger",
        intentTag: f.intentTag,
        recordId: f.recordId,
        customerName: f.customerName,
        createdAt: f.createdAt,
        payload: f.payload
      }));
      const combinedLogs = [...mirrorLogs, ...extraArchiveLogs];
      const storeTransactions = sourceOrders.filter(
        (ord) => ord.storeId.toLowerCase() === safeStoreId
      );
      const mirrorUserData = await readMirrorJsonFiles("UserData", safeStoreId);
      const mirrorUserNames = new Set(mirrorUserData.map((u) => String(u.fileName ?? "")));
      const extraArchiveUsers = sourceArchiveFiles.filter(
        (f) => f.storeId.toLowerCase() === safeStoreId && f.rootCategory === "UserData" && !mirrorUserNames.has(f.fileName)
      ).map((f) => ({
        fileName: f.fileName,
        source: "workspace_ledger",
        customerId: f.customerId,
        customerName: f.customerName,
        intentTag: f.intentTag,
        createdAt: f.createdAt,
        payload: f.payload
      }));
      const customerRecords = [...mirrorUserData, ...extraArchiveUsers];
      const assignedAccounts = sanitizedAccounts.filter(
        (acc) => acc.role === "owner" || acc.assignedStoreIds.includes("*") || acc.assignedStoreIds.includes(safeStoreId)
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
          assignedAccounts
        },
        storeMeta: {
          businessType: store.businessType,
          ownerName: store.ownerName,
          status: store.status,
          productCount: Array.isArray(store.categories) ? flattenStoreProducts(store).length : void 0
        }
      });
      const serializedBytes = Buffer.byteLength(
        JSON.stringify(archiveRecord.payload),
        "utf8"
      );
      try {
        const saved = await googleDriveService.saveArchiveRecord(archiveRecord, {
          oauthAccessToken: options.oauthAccessToken,
          userRootFolderIds: options.userRootFolderIds
        });
        const enrichedArchive = {
          ...archiveRecord,
          syncStatus: saved.syncStatus,
          driveFileId: saved.driveFileId,
          driveWebViewLink: saved.driveWebViewLink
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
            userData: customerRecords.length + assignedAccounts.length
          },
          sizeBytes: serializedBytes
        });
      } catch (err) {
        botResults.push({
          storeId: safeStoreId,
          storeName: store.storeName,
          folderPath: `/Backups/${safeStoreId}/`,
          fileName: archiveRecord.fileName,
          syncStatus: "failed",
          counts: {
            logs: combinedLogs.length,
            transactions: storeTransactions.length,
            userData: customerRecords.length + assignedAccounts.length
          },
          sizeBytes: serializedBytes,
          error: err instanceof Error ? err.message : "Backup write failed."
        });
      }
    }
    const syncedDriveCount = botResults.filter((b) => b.syncStatus === "synced_drive").length;
    const localMirrorCount = botResults.filter(
      (b) => b.syncStatus === "saved_local_mirror"
    ).length;
    const failedCount = botResults.filter((b) => b.syncStatus === "failed").length;
    const totalLogsArchived = botResults.reduce((acc, b) => acc + b.counts.logs, 0);
    const totalTransactionsArchived = botResults.reduce(
      (acc, b) => acc + b.counts.transactions,
      0
    );
    const totalUserRecordsArchived = botResults.reduce(
      (acc, b) => acc + b.counts.userData,
      0
    );
    const statusKind = failedCount === 0 ? "succeeded" : failedCount === botResults.length ? "failed" : "partial";
    const deliverySummary = syncedDriveCount > 0 && localMirrorCount === 0 ? `Uploaded ${syncedDriveCount} store archives to Google Drive /Backups/<botId>/.` : syncedDriveCount > 0 ? `Uploaded ${syncedDriveCount} to Google Drive and mirrored ${localMirrorCount} locally.` : `Archived ${localMirrorCount} store snapshots to confined /Backups/<botId>/ mirror.`;
    const runRecord = {
      runId,
      dateKey,
      startedAt,
      completedAt: (/* @__PURE__ */ new Date()).toISOString(),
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
      summaryNote: failedCount > 0 ? `${deliverySummary} (${failedCount} store ${failedCount === 1 ? "backup" : "backups"} failed.)` : deliverySummary
    };
    state.lastRunDateKey = dateKey;
    state.recentRuns = [runRecord, ...state.recentRuns].slice(0, 14);
    await this.persistState();
    const snapshot = await this.getStatusSnapshot({
      hasUserOAuthToken: Boolean(options.oauthAccessToken)
    });
    return {
      run: runRecord,
      createdArchives,
      status: snapshot
    };
  }
};
var dailyBackupScheduler = new DailyDriveBackupScheduler();

// src/utils/webhookLogic.ts
var ALLOWED_DISCORD_HOSTS = /* @__PURE__ */ new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com"
]);
var DISCORD_WEBHOOK_PATH_REGEX = /^\/api(?:\/v\d{1,2})?\/webhooks\/(\d{17,22})\/([A-Za-z0-9_-]{20,128})$/;
function validateDiscordWebhookUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "Discord Webhook URL is required." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: "Enter a valid HTTPS URL (e.g., https://discord.com/api/webhooks/123456789012345678/...)."
    };
  }
  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      error: "Only HTTPS Discord webhook URLs are permitted."
    };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return {
      valid: false,
      error: "Webhook URLs cannot include custom ports or embedded credentials."
    };
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_DISCORD_HOSTS.has(host)) {
    return {
      valid: false,
      error: "Webhook host must be an official Discord endpoint (discord.com or discordapp.com)."
    };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const match = DISCORD_WEBHOOK_PATH_REGEX.exec(cleanPath);
  if (!match) {
    return {
      valid: false,
      error: "URL path must match https://discord.com/api/webhooks/<webhook_id>/<webhook_token>."
    };
  }
  const [, webhookId, token] = match;
  const normalizedUrl = `https://${host}/api/webhooks/${webhookId}/${token}`;
  const maskedUrl = maskDiscordWebhookUrl(normalizedUrl);
  return { valid: true, normalizedUrl, maskedUrl, webhookId };
}
function maskDiscordWebhookUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const match = DISCORD_WEBHOOK_PATH_REGEX.exec(parsed.pathname.replace(/\/+$/, ""));
    if (!match) return "https://discord.com/api/webhooks/\u2022\u2022\u2022\u2022";
    const [, webhookId, token] = match;
    const shortId = webhookId.length > 8 ? `${webhookId.slice(0, 4)}...${webhookId.slice(-4)}` : webhookId;
    const tail = token.slice(-4);
    return `https://${parsed.hostname}/api/webhooks/${shortId}/\u2022\u2022\u2022\u2022${tail}`;
  } catch {
    return "https://discord.com/api/webhooks/\u2022\u2022\u2022\u2022";
  }
}

// server.ts
async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3e3;
  app.disable("x-powered-by");
  app.use(express.json({ limit: "25mb" }));
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });
  const loginLimiter = new SlidingWindowRateLimiter({
    maxRequests: 10,
    windowMs: 15 * 60 * 1e3
  });
  const registerLimiter = new SlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 15 * 60 * 1e3
  });
  const firebaseSessionLimiter = new SlidingWindowRateLimiter({
    maxRequests: 20,
    windowMs: 15 * 60 * 1e3
  });
  const passwordChangeLimiter = new SlidingWindowRateLimiter({
    maxRequests: 8,
    windowMs: 15 * 60 * 1e3
  });
  const apiActionLimiter = new SlidingWindowRateLimiter({
    maxRequests: 60,
    windowMs: 10 * 60 * 1e3
  });
  const demoSandboxLimiter = new SlidingWindowRateLimiter({
    maxRequests: 12,
    windowMs: 15 * 60 * 1e3
  });
  const getClientIp = (req) => {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0].trim().slice(0, 64);
    }
    return (req.ip || req.socket.remoteAddress || "unknown").slice(0, 64);
  };
  const enforceRateLimit = (limiter, key, res) => {
    const decision = limiter.check(key);
    if (!decision.allowed) {
      res.setHeader("Retry-After", String(decision.retryAfterSeconds));
      res.status(429).json({
        error: `Too many requests. Please wait ${decision.retryAfterSeconds} seconds before trying again.`
      });
      return false;
    }
    return true;
  };
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  const extractBearerSession = (req) => {
    const authHeader = req.headers.authorization ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    return verifySessionToken(token);
  };
  const extractOptionalDriveToken = (req) => {
    const raw = req.headers["x-drive-access-token"];
    return typeof raw === "string" && raw.trim() ? raw.trim() : void 0;
  };
  const requireActiveSession = async (req, res, options) => {
    const session = extractBearerSession(req);
    if (!session) {
      res.status(401).json({ error: "Authentication required. Please sign in." });
      return null;
    }
    const account = await accountAuthService.getAccountByUid(session.uid);
    if (!account) {
      res.status(401).json({ error: "Session is no longer valid. Please sign in again." });
      return null;
    }
    if (account.status !== "active") {
      res.status(403).json({
        error: "This account has been suspended by the Owner/Admin."
      });
      return null;
    }
    if (options?.ownerOnly && (account.role !== "owner" || !isOwnerEmail(account.email))) {
      res.status(403).json({ error: "Owner / Admin authorization required." });
      return null;
    }
    return { account };
  };
  const WORKER_AUTOLOGIN_COOKIE = "tsn_worker_autologin";
  const parseCookies = (cookieHeader) => {
    const out = {};
    if (!cookieHeader) return out;
    for (const pair of cookieHeader.split(";")) {
      const idx = pair.indexOf("=");
      if (idx <= 0) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
    return out;
  };
  const setWorkerAutoLoginCookie = (req, res, cookieValue) => {
    const isHttps = req.secure || String(req.headers["x-forwarded-proto"] ?? "").toLowerCase() === "https";
    const parts = [
      `${WORKER_AUTOLOGIN_COOKIE}=${encodeURIComponent(cookieValue)}`,
      "Path=/",
      "HttpOnly",
      `Max-Age=${7 * 24 * 60 * 60}`
    ];
    if (isHttps) {
      parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
      parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
  };
  const clearWorkerAutoLoginCookie = (req, res) => {
    const isHttps = req.secure || String(req.headers["x-forwarded-proto"] ?? "").toLowerCase() === "https";
    const parts = [
      `${WORKER_AUTOLOGIN_COOKIE}=`,
      "Path=/",
      "HttpOnly",
      "Max-Age=0"
    ];
    if (isHttps) {
      parts.push("Secure", "SameSite=None", "Partitioned");
    } else {
      parts.push("SameSite=Lax");
    }
    res.setHeader("Set-Cookie", parts.join("; "));
  };
  const buildRequestOriginBaseUrl = (req) => {
    const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol ?? "http").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `localhost:${PORT}`).split(",")[0].trim();
    return `${proto}://${host}`;
  };
  app.get("/api/security/challenge", (req, res) => {
    if (!enforceRateLimit(apiActionLimiter, `chg:${getClientIp(req)}`, res)) return;
    const variant = req.query.variant === "code" ? "code" : "math";
    res.json({ challenge: multiTenantSecurityService.issueCaptchaChallenge(variant) });
  });
  app.post("/api/security/verify-business-id", async (req, res) => {
    if (!enforceRateLimit(apiActionLimiter, `bizid:${getClientIp(req)}`, res)) return;
    try {
      const body = req.body ?? {};
      const rawId = typeof body.businessRegistrationId === "string" ? body.businessRegistrationId : "";
      const rawName = typeof body.businessName === "string" ? body.businessName : void 0;
      const rawType = typeof body.businessType === "string" ? body.businessType : void 0;
      const verification = await verifyBusinessIdAgainstOfficialSources({
        businessRegistrationId: rawId,
        businessName: rawName,
        businessType: rawType
      });
      res.json({ verification });
    } catch (error) {
      const err = error;
      res.status(500).json({ error: err.message || "Unable to verify business registration ID." });
    }
  });
  app.post("/api/auth/register", async (req, res) => {
    if (!enforceRateLimit(registerLimiter, `reg:${getClientIp(req)}`, res)) return;
    try {
      const body = req.body ?? {};
      const result = await accountAuthService.registerPublicUser({
        accountCategory: body.accountCategory === "business_owner" ? "business_owner" : "worker",
        email: typeof body.email === "string" ? body.email : "",
        displayName: typeof body.displayName === "string" ? body.displayName : "",
        password: typeof body.password === "string" ? body.password : "",
        whatsapp: typeof body.whatsapp === "string" ? body.whatsapp : "",
        dateOfBirth: typeof body.dateOfBirth === "string" ? body.dateOfBirth : "",
        nationality: typeof body.nationality === "string" ? body.nationality : "",
        businessNote: typeof body.businessNote === "string" ? body.businessNote : void 0,
        businessType: typeof body.businessType === "string" ? body.businessType : void 0,
        businessDescription: typeof body.businessDescription === "string" ? body.businessDescription : void 0,
        hasPhysicalStore: Boolean(body.hasPhysicalStore),
        businessPresenceMode: body.businessPresenceMode === "physical" || body.businessPresenceMode === "online_digital" || body.businessPresenceMode === "physical_and_digital" || body.businessPresenceMode === "freelance_student" ? body.businessPresenceMode : void 0,
        storeLocation: typeof body.storeLocation === "string" ? body.storeLocation : void 0,
        operatingHoursNote: typeof body.operatingHoursNote === "string" ? body.operatingHoursNote : void 0,
        onlineStoreUrl: typeof body.onlineStoreUrl === "string" ? body.onlineStoreUrl : void 0,
        businessRegistrationId: typeof body.businessRegistrationId === "string" ? body.businessRegistrationId : void 0,
        businessIdVerificationToken: typeof body.businessIdVerificationToken === "string" ? body.businessIdVerificationToken : void 0,
        supplierProof: typeof body.supplierProof === "string" ? body.supplierProof : void 0,
        fulfillmentPlan: typeof body.fulfillmentPlan === "string" ? body.fulfillmentPlan : void 0,
        starterOccupation: body.starterOccupation === "student" || body.starterOccupation === "freelancer" || body.starterOccupation === "early_startup" || body.starterOccupation === "creator_hobbyist" ? body.starterOccupation : void 0,
        starterProductCategory: typeof body.starterProductCategory === "string" ? body.starterProductCategory : void 0,
        expectedBusinessModel: typeof body.expectedBusinessModel === "string" ? body.expectedBusinessModel : void 0,
        productOrServiceOrigin: typeof body.productOrServiceOrigin === "string" ? body.productOrServiceOrigin : void 0,
        primarySalesChannel: typeof body.primarySalesChannel === "string" ? body.primarySalesChannel : void 0,
        guardianOrSupervisorContact: typeof body.guardianOrSupervisorContact === "string" ? body.guardianOrSupervisorContact : void 0,
        targetStoreId: typeof body.targetStoreId === "string" ? body.targetStoreId : void 0,
        boundInviteCode: typeof body.boundInviteCode === "string" ? body.boundInviteCode : void 0,
        jobRole: typeof body.jobRole === "string" ? body.jobRole : void 0,
        employerOwnerName: typeof body.employerOwnerName === "string" ? body.employerOwnerName : void 0,
        captchaToken: typeof body.captchaToken === "string" ? body.captchaToken : void 0,
        captchaAnswer: typeof body.captchaAnswer === "string" ? body.captchaAnswer : void 0,
        secondCaptchaToken: typeof body.secondCaptchaToken === "string" ? body.secondCaptchaToken : void 0,
        secondCaptchaAnswer: typeof body.secondCaptchaAnswer === "string" ? body.secondCaptchaAnswer : void 0,
        honeypot: typeof body.honeypot === "string" ? body.honeypot : "",
        formFillDurationMs: typeof body.formFillDurationMs === "number" ? body.formFillDurationMs : void 0,
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
        headers: req.headers
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Registration failed." });
    }
  });
  app.post("/api/auth/explore-demo", async (req, res) => {
    if (!enforceRateLimit(demoSandboxLimiter, `demo:${getClientIp(req)}`, res)) return;
    try {
      const result = await accountAuthService.provisionExploreDemoAccounts({
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
        headers: req.headers
      });
      clearWorkerAutoLoginCookie(req, res);
      res.status(201).json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 500).json({
        error: err.message || "Unable to provision Explore Demo workspace."
      });
    }
  });
  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body ?? {};
    const emailKey = typeof email === "string" ? email.trim().toLowerCase().slice(0, 120) : "";
    if (!enforceRateLimit(loginLimiter, `login:${getClientIp(req)}:${emailKey}`, res)) return;
    try {
      const result = await accountAuthService.loginWithPassword(
        typeof email === "string" ? email : "",
        typeof password === "string" ? password : "",
        {
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
          headers: req.headers
        }
      );
      if (result.autoLoginCookieValue) {
        setWorkerAutoLoginCookie(req, res, result.autoLoginCookieValue);
      } else {
        clearWorkerAutoLoginCookie(req, res);
      }
      res.json({ account: result.account, token: result.token });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 401).json({ error: err.message || "Login failed." });
    }
  });
  app.post("/api/auth/resume-bound-worker", async (req, res) => {
    if (req.headers["x-requested-with"] !== "TSNChatbot-App") {
      res.status(403).json({ error: "Missing required application header." });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieVal = cookies[WORKER_AUTOLOGIN_COOKIE];
    if (!cookieVal) {
      res.status(204).end();
      return;
    }
    const resumed = await accountAuthService.resumeBoundWorkerFromCookie(cookieVal, {
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
      headers: req.headers
    });
    if (!resumed) {
      clearWorkerAutoLoginCookie(req, res);
      res.status(204).end();
      return;
    }
    res.json(resumed);
  });
  app.post("/api/auth/logout", (req, res) => {
    clearWorkerAutoLoginCookie(req, res);
    res.json({ loggedOut: true });
  });
  app.post("/api/auth/firebase-session", async (req, res) => {
    if (!enforceRateLimit(firebaseSessionLimiter, `fb:${getClientIp(req)}`, res)) return;
    try {
      const { idToken, userRootFolderIds } = req.body;
      const result = await accountAuthService.verifyFirebaseSession({
        idToken: typeof idToken === "string" ? idToken : "",
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds,
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
        headers: req.headers
      });
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 401).json({
        error: err.message || "Google authentication verification failed."
      });
    }
  });
  app.get("/api/auth/me", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    res.json({ account: auth.account });
  });
  app.patch("/api/auth/me", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const {
        displayName,
        email,
        contactEmail,
        whatsapp,
        businessNote,
        currentPasswordForEmailChange,
        userRootFolderIds
      } = req.body;
      const result = await accountAuthService.updateSelfProfile(
        auth.account.uid,
        {
          displayName: typeof displayName === "string" ? displayName : "",
          email: typeof email === "string" ? email : void 0,
          contactEmail: typeof contactEmail === "string" ? contactEmail : void 0,
          whatsapp: typeof whatsapp === "string" ? whatsapp : void 0,
          businessNote: typeof businessNote === "string" ? businessNote : void 0,
          currentPasswordForEmailChange: typeof currentPasswordForEmailChange === "string" ? currentPasswordForEmailChange : void 0
        },
        {
          oauthAccessToken: extractOptionalDriveToken(req),
          userRootFolderIds
        }
      );
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Failed to update profile." });
    }
  });
  app.post("/api/auth/change-password", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(passwordChangeLimiter, `pwd:${auth.account.uid}`, res)) return;
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body;
      const result = await accountAuthService.changeSelfPassword(auth.account.uid, {
        currentPassword: typeof currentPassword === "string" ? currentPassword : "",
        newPassword: typeof newPassword === "string" ? newPassword : "",
        confirmPassword: typeof confirmPassword === "string" ? confirmPassword : ""
      });
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({
        error: err.message || "Failed to change password."
      });
    }
  });
  app.post("/api/auth/owner-password", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { password } = req.body;
      await accountAuthService.setOwnerBackupPassword(
        auth.account.email,
        typeof password === "string" ? password : ""
      );
      res.json({ updated: true });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Failed to update password." });
    }
  });
  app.get("/api/accounts", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === "worker") {
      res.status(403).json({ error: "Only Business Owners or Platform Owner can view managed team accounts." });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const accounts = await accountAuthService.listAccountsForActor(auth.account, allStores);
    res.json({ accounts });
  });
  app.patch("/api/accounts/:uid", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const {
        status,
        assignedStoreIds,
        accountCategory,
        displayName,
        whatsapp,
        businessNote,
        userRootFolderIds
      } = req.body;
      const result = await accountAuthService.updateAccountByOwner(
        req.params.uid,
        { status, assignedStoreIds, accountCategory, displayName, whatsapp, businessNote },
        {
          oauthAccessToken: extractOptionalDriveToken(req),
          userRootFolderIds
        }
      );
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Failed to update account." });
    }
  });
  app.post("/api/accounts/:uid/sync-drive", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { userRootFolderIds } = req.body ?? {};
      const result = await accountAuthService.syncAccountToDrive(req.params.uid, {
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds
      });
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 500).json({ error: err.message || "Drive account sync failed." });
    }
  });
  app.delete("/api/accounts/:uid", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      await accountAuthService.deleteAccountByOwner(req.params.uid);
      res.json({ deleted: true, uid: req.params.uid });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Failed to delete account." });
    }
  });
  app.get("/api/stores", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const allStores = await multiTenantSecurityService.listMergedStores();
    const allowedIds = new Set(getAccessibleStoreIds(auth.account, allStores));
    res.json({ stores: allStores.filter((s) => allowedIds.has(s.id)) });
  });
  app.post("/api/stores/:storeId/merchant-certification", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: "Invalid store ID." });
      return;
    }
    try {
      const body = req.body ?? {};
      const certification = await multiTenantSecurityService.saveMerchantCertificationForStore({
        storeId: req.params.storeId,
        actor: auth.account,
        certification: {
          mode: body.mode ?? "qris_emvco_payload",
          acquirerName: typeof body.acquirerName === "string" ? body.acquirerName.trim() : "",
          merchantName: typeof body.merchantName === "string" ? body.merchantName.trim() : "",
          merchantCity: typeof body.merchantCity === "string" ? body.merchantCity.trim() : "",
          nmid: typeof body.nmid === "string" ? body.nmid.trim() : void 0,
          bcaCorporateId: typeof body.bcaCorporateId === "string" ? body.bcaCorporateId.trim() : void 0,
          virtualAccountNumber: typeof body.virtualAccountNumber === "string" ? body.virtualAccountNumber.replace(/\s+/g, "") : void 0,
          settlementAccountLast4: typeof body.settlementAccountLast4 === "string" ? body.settlementAccountLast4.trim() : "",
          settlementHolderName: typeof body.settlementHolderName === "string" ? body.settlementHolderName.trim() : "",
          nibOrNpwp: typeof body.nibOrNpwp === "string" ? body.nibOrNpwp.trim() : void 0,
          uploadedQrImageDataUrl: typeof body.uploadedQrImageDataUrl === "string" ? body.uploadedQrImageDataUrl.trim() : void 0,
          customBrandLogoDataUrl: typeof body.customBrandLogoDataUrl === "string" ? body.customBrandLogoDataUrl.trim() : void 0,
          emvcoStaticPayload: typeof body.emvcoStaticPayload === "string" ? body.emvcoStaticPayload.trim() : void 0,
          counterLabel: typeof body.counterLabel === "string" ? body.counterLabel.trim() : void 0
        }
      });
      await multiTenantSecurityService.appendActivityLog({
        category: "qr_merchant_certified",
        actor: auth.account.email,
        storeId: req.params.storeId,
        title: "Merchant Payment Method & QR Certified",
        detail: `Certified ${certification.acquirerName} (${certification.mode}) for ${req.params.storeId} settling to ${certification.settlementHolderName} (**${certification.settlementAccountLast4}).`,
        ipAddress: getClientIp(req)
      });
      res.json({ certification });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Certification update failed." });
    }
  });
  app.post("/api/verification/send-codes", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(registerLimiter, `otp:${auth.account.uid}`, res)) return;
    try {
      const body = req.body ?? {};
      const result = await multiTenantSecurityService.issueDualVerificationCodes({
        actor: auth.account,
        email: typeof body.email === "string" ? body.email : auth.account.email,
        phone: typeof body.phone === "string" ? body.phone : auth.account.whatsapp ?? "",
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
        captchaToken: typeof body.captchaToken === "string" ? body.captchaToken : void 0,
        captchaAnswer: typeof body.captchaAnswer === "string" ? body.captchaAnswer : void 0,
        honeypotValue: typeof body.honeypot === "string" ? body.honeypot : "",
        formFillDurationMs: typeof body.formFillDurationMs === "number" ? body.formFillDurationMs : void 0
      });
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Failed to send verification codes." });
    }
  });
  app.get("/api/store-requests", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const requests = await multiTenantSecurityService.listStoreRequestsForActor(auth.account);
    res.json({ requests });
  });
  app.post("/api/store-requests", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `sreq:${auth.account.uid}`, res)) return;
    try {
      const body = req.body ?? {};
      const result = await multiTenantSecurityService.submitStoreCreationRequest({
        actor: auth.account,
        originBaseUrl: buildRequestOriginBaseUrl(req),
        proposedStoreName: typeof body.proposedStoreName === "string" ? body.proposedStoreName : "",
        businessType: typeof body.businessType === "string" ? body.businessType : "",
        businessDescription: typeof body.businessDescription === "string" ? body.businessDescription : "",
        hasPhysicalStore: Boolean(body.hasPhysicalStore),
        storeLocation: typeof body.storeLocation === "string" ? body.storeLocation : void 0,
        onlineStoreUrl: typeof body.onlineStoreUrl === "string" ? body.onlineStoreUrl : void 0,
        businessRegistrationId: typeof body.businessRegistrationId === "string" ? body.businessRegistrationId : void 0,
        requiresShipping: Boolean(body.requiresShipping),
        email: typeof body.email === "string" ? body.email : auth.account.email,
        phone: typeof body.phone === "string" ? body.phone : auth.account.whatsapp ?? "",
        emailCode: typeof body.emailCode === "string" ? body.emailCode : "",
        phoneCode: typeof body.phoneCode === "string" ? body.phoneCode : "",
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "",
        captchaToken: typeof body.captchaToken === "string" ? body.captchaToken : void 0,
        captchaAnswer: typeof body.captchaAnswer === "string" ? body.captchaAnswer : void 0,
        honeypotValue: typeof body.honeypot === "string" ? body.honeypot : "",
        formFillDurationMs: typeof body.formFillDurationMs === "number" ? body.formFillDurationMs : void 0
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Store creation request failed." });
    }
  });
  app.get("/api/store-requests/verify-link", async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
    const action = req.query.action === "reject" ? "reject" : "approve";
    if (!token || token.length < 16) {
      res.status(400).send("Invalid verification link token.");
      return;
    }
    try {
      const result = await multiTenantSecurityService.decideStoreRequest({
        approvalToken: token,
        decision: action,
        reviewerEmail: "reynaldijulian05@gmail.com",
        reviewNote: "Verified via Owner Mail Verification URL"
      });
      if (result.provisionedStore) {
        await accountAuthService.appendOwnedStoreToAccount(
          result.request.requesterUid,
          result.provisionedStore.id
        );
      }
      const safeStoreName = result.request.proposedStoreName.replace(/[<>&"']/g, "");
      const safeStoreId = (result.provisionedStore?.id ?? result.request.provisionedStoreId ?? "pending").replace(/[<>&"']/g, "");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(`<!doctype html><html><head><title>TSNChatbot Owner Verification</title></head><body style="font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;padding:40px;"><div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;"><h1 style="font-size:18px;margin:0 0 8px;">Store Request ${action === "approve" ? "Approved" : "Rejected"}</h1><p style="font-size:14px;color:#475569;line-height:1.5;"><strong>${safeStoreName}</strong> (${safeStoreId}) was ${result.request.status.replace(/_/g, " ")} via Owner Mail URL verification.</p><a href="/" style="display:inline-block;margin-top:16px;padding:10px 16px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Return to TSNChatbot</a></div></body></html>`);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 404).send("Store creation verification link not found or expired.");
    }
  });
  app.post("/api/store-requests/:requestId/decision", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { decision, reviewNote } = req.body ?? {};
      const result = await multiTenantSecurityService.decideStoreRequest({
        requestId: req.params.requestId,
        decision: decision === "reject" ? "reject" : "approve",
        reviewerEmail: auth.account.email,
        reviewNote
      });
      if (result.provisionedStore) {
        await accountAuthService.appendOwnedStoreToAccount(
          result.request.requesterUid,
          result.provisionedStore.id
        );
      }
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Unable to process decision." });
    }
  });
  app.get("/api/security/telemetry", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === "worker") {
      res.status(403).json({ error: "Workers cannot inspect platform security telemetry." });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const telemetry = await multiTenantSecurityService.listTelemetryForActor(auth.account, allStores);
    res.json({ telemetry });
  });
  app.get("/api/security/activity-logs", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === "worker") {
      res.status(403).json({ error: "Workers cannot inspect Main Station security activity logs." });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const logs = await multiTenantSecurityService.listActivityLogsForActor(auth.account, allStores);
    res.json({ logs });
  });
  app.get("/api/workers/bindings", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === "worker") {
      res.status(403).json({ error: "Only Business Owners or Platform Owner can view store worker bindings." });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const bindings = await multiTenantSecurityService.listWorkerBindingsForActor(auth.account, allStores);
    res.json({ bindings });
  });
  app.post("/api/stores/:storeId/workers/bind", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: "Invalid store ID." });
      return;
    }
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: "Store not found." });
        return;
      }
      const { workerEmail, jobRole, autoLoginEnabled, captchaToken, captchaAnswer } = req.body ?? {};
      if (!multiTenantSecurityService.verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
        res.status(403).json({
          error: "Visual image CAPTCHA verification failed. Solve the security image before issuing a worker binding code."
        });
        return;
      }
      const binding = await multiTenantSecurityService.createWorkerBindingSlot({
        actor: auth.account,
        store: targetStore,
        workerEmail: typeof workerEmail === "string" ? workerEmail : "",
        jobRole: typeof jobRole === "string" ? jobRole : "Store Staff",
        autoLoginEnabled: autoLoginEnabled !== false
      });
      let updatedWorkerAccount = null;
      if (binding.workerEmail !== "*") {
        updatedWorkerAccount = await accountAuthService.grantStoreToExistingWorker({
          store: targetStore,
          workerEmail: binding.workerEmail,
          jobRole: binding.jobRole,
          autoLoginEnabled: binding.autoLoginEnabled
        });
        if (updatedWorkerAccount) {
          await multiTenantSecurityService.markExistingWorkerActiveBinding({
            store: targetStore,
            workerUid: updatedWorkerAccount.uid,
            workerEmail: updatedWorkerAccount.email,
            workerDisplayName: updatedWorkerAccount.displayName,
            jobRole: binding.jobRole,
            autoLoginEnabled: binding.autoLoginEnabled
          });
        }
      }
      const latestBindings = await multiTenantSecurityService.listBindingsForStore(targetStore.id);
      const saved = latestBindings.find((b) => b.id === binding.id || b.workerEmail === binding.workerEmail) ?? binding;
      res.status(201).json({ binding: saved, workerAccount: updatedWorkerAccount });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Unable to bind worker slot." });
    }
  });
  app.patch("/api/stores/:storeId/workers/:bindingId", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: "Store not found." });
        return;
      }
      const { autoLoginEnabled, jobRole } = req.body ?? {};
      const updated = await multiTenantSecurityService.updateWorkerBinding({
        actor: auth.account,
        store: targetStore,
        bindingId: req.params.bindingId,
        autoLoginEnabled,
        jobRole
      });
      res.json({ binding: updated });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Unable to update worker binding." });
    }
  });
  app.delete("/api/stores/:storeId/workers/:bindingId", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: "Store not found." });
        return;
      }
      const revoked = await multiTenantSecurityService.revokeWorkerBinding({
        actor: auth.account,
        store: targetStore,
        bindingId: req.params.bindingId
      });
      await accountAuthService.removeStoreFromAccountBindings(
        targetStore.id,
        revoked.workerUid,
        revoked.workerEmail
      );
      res.json({ revoked });
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Unable to revoke worker binding." });
    }
  });
  app.get("/api/drive/status", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    res.json({
      ...googleDriveService.getStatus(),
      tokenVault: getTokenVaultHealth()
    });
  });
  app.get("/api/drive/owner-master-id", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    res.json({
      appStorageFolderId: googleDriveService.getOwnerMasterAppStorageId()
    });
  });
  app.post("/api/drive/bootstrap-folders", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const token = extractOptionalDriveToken(req) ?? "";
      const { storeIds, userRootFolderIds, includeAccountsSubfolders } = req.body ?? {};
      const cleanStoreIds = Array.isArray(storeIds) ? storeIds.filter((id) => isValidStoreId(id)).slice(0, 50) : ["bot1", "bot2", "bot3"];
      const masterAppStorageId = (userRootFolderIds?.AppStorage ?? "").trim();
      if (token && masterAppStorageId) {
        const arranged = await googleDriveService.verifyAndArrangeFromAppStorage({
          appStorageFolderId: masterAppStorageId,
          storeIds: cleanStoreIds,
          includeAccountsSubfolders: typeof includeAccountsSubfolders === "boolean" ? includeAccountsSubfolders : true,
          oauthAccessToken: token
        });
        res.json({ folders: arranged.folders, hierarchy: arranged.hierarchy, arranged });
        return;
      }
      if (token) {
        const hierarchy = await googleDriveService.bootstrapFullDriveHierarchy(token, {
          storeIds: cleanStoreIds,
          existingRootFolderIds: userRootFolderIds,
          includeAccountsSubfolders: typeof includeAccountsSubfolders === "boolean" ? includeAccountsSubfolders : true
        });
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }
      const status = googleDriveService.getStatus();
      if (status.serviceAccountConnected) {
        const hierarchy = await googleDriveService.bootstrapServiceAccountHierarchy(cleanStoreIds);
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }
      res.status(401).json({
        error: "Sign in with Google to automatically create folders and subfolders in your Drive."
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to initialize Drive folders.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/drive/provision-subfolders", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const token = extractOptionalDriveToken(req) ?? "";
      const { storeIds, userRootFolderIds, includeAccountsSubfolders } = req.body ?? {};
      const cleanStoreIds = Array.isArray(storeIds) ? storeIds.filter((id) => isValidStoreId(id)).slice(0, 50) : [];
      if (cleanStoreIds.length === 0 && includeAccountsSubfolders === false) {
        res.status(400).json({ error: "Provide at least one valid storeId to provision subfolders for." });
        return;
      }
      const masterAppStorageId = (userRootFolderIds?.AppStorage ?? "").trim();
      if (token && masterAppStorageId) {
        const arranged = await googleDriveService.verifyAndArrangeFromAppStorage({
          appStorageFolderId: masterAppStorageId,
          storeIds: cleanStoreIds,
          includeAccountsSubfolders: typeof includeAccountsSubfolders === "boolean" ? includeAccountsSubfolders : true,
          oauthAccessToken: token
        });
        res.json({ folders: arranged.folders, hierarchy: arranged.hierarchy, arranged });
        return;
      }
      if (token) {
        const hierarchy = await googleDriveService.bootstrapFullDriveHierarchy(token, {
          storeIds: cleanStoreIds,
          existingRootFolderIds: userRootFolderIds,
          includeAccountsSubfolders: typeof includeAccountsSubfolders === "boolean" ? includeAccountsSubfolders : true
        });
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }
      const status = googleDriveService.getStatus();
      if (status.serviceAccountConnected) {
        const hierarchy = await googleDriveService.bootstrapServiceAccountHierarchy(cleanStoreIds);
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }
      res.status(401).json({
        error: "Sign in with Google to automatically create subfolders in your Google Drive."
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to provision Google Drive subfolders.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/drive/verify-and-arrange", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);
      const { appStorageFolderId, storeIds, includeAccountsSubfolders } = req.body ?? {};
      const cleanStoreIds = Array.isArray(storeIds) ? storeIds.filter((id) => isValidStoreId(id)).slice(0, 50) : ["bot1", "bot2", "bot3"];
      const result = await googleDriveService.verifyAndArrangeFromAppStorage({
        appStorageFolderId,
        storeIds: cleanStoreIds,
        includeAccountsSubfolders: typeof includeAccountsSubfolders === "boolean" ? includeAccountsSubfolders : true,
        oauthAccessToken
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to verify and arrange folders inside App Storage.";
      res.status(400).json({ error: message });
    }
  });
  app.post("/api/drive/move-folder", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `drive-move:${auth.account.uid}`, res)) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);
      const { sourceFolderId, destinationParentId, newFolderName } = req.body ?? {};
      const result = await googleDriveService.moveFolderIntoParent({
        sourceFolderId: typeof sourceFolderId === "string" ? sourceFolderId : "",
        destinationParentId: typeof destinationParentId === "string" ? destinationParentId : "",
        newFolderName: typeof newFolderName === "string" ? newFolderName : void 0,
        oauthAccessToken
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to move Google Drive folder.";
      res.status(400).json({ error: message });
    }
  });
  app.post("/api/drive/sync", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `drive-sync:${auth.account.uid}`, res)) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);
      const body = req.body;
      const record = "record" in body && body.record ? body.record : body;
      const userRootFolderIds = "userRootFolderIds" in body ? body.userRootFolderIds : void 0;
      if (!record || !record.fileName || !record.storeId || !record.rootCategory) {
        res.status(400).json({ error: "Invalid archive record payload." });
        return;
      }
      const accessCheck = canAccountSyncDriveRecord({
        role: auth.account.role,
        status: auth.account.status,
        assignedStoreIds: auth.account.assignedStoreIds,
        rootCategory: record.rootCategory,
        storeId: record.storeId
      });
      if (!accessCheck.allowed) {
        res.status(403).json({ error: accessCheck.reason || "Access denied for this Drive folder." });
        return;
      }
      const result = await googleDriveService.saveArchiveRecord(record, {
        oauthAccessToken: auth.account.role === "owner" ? oauthAccessToken : void 0,
        userRootFolderIds: auth.account.role === "owner" ? userRootFolderIds : void 0
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to archive record.";
      res.status(500).json({ error: message });
    }
  });
  app.delete("/api/drive/files/:fileId", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      if (!isValidDriveItemId(req.params.fileId)) {
        res.status(400).json({ error: "Invalid Google Drive file ID." });
        return;
      }
      const token = extractOptionalDriveToken(req) ?? "";
      if (!token) {
        res.status(401).json({ error: "Sign in with Google to delete files from Google Drive." });
        return;
      }
      await googleDriveService.deleteDriveFileWithOAuth(token, req.params.fileId);
      res.json({ deleted: true, fileId: req.params.fileId });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to delete file from Google Drive.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/bots/:storeId/token", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const { storeId } = req.params;
      if (!isValidStoreId(storeId)) {
        res.status(400).json({ error: "Invalid store identifier." });
        return;
      }
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === storeId);
      if (!targetStore || !canBindWorkersForStore(auth.account, targetStore)) {
        res.status(403).json({ error: "Only the Business Owner of this store or Platform Owner can configure its bot token." });
        return;
      }
      const { token } = req.body;
      if (!token || typeof token !== "string") {
        res.status(400).json({ error: "Bot token is required." });
        return;
      }
      const saved = encryptAndStoreBotToken(storeId, token);
      res.json({
        storeId,
        tokenConfigured: true,
        fingerprint: saved.fingerprint,
        updatedAt: saved.updatedAt
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to store bot token.";
      res.status(400).json({ error: message });
    }
  });
  app.get("/api/bots/:storeId/token", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: "Invalid store identifier." });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const targetStore = allStores.find((s) => s.id === req.params.storeId);
    if (!targetStore || !canBindWorkersForStore(auth.account, targetStore)) {
      res.status(403).json({ error: "Access denied." });
      return;
    }
    res.json(getTokenVaultStatus(req.params.storeId));
  });
  app.post("/api/bots/ping", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (resolveAccountCategory(auth.account) === "worker") {
      res.status(403).json({ error: "Workers cannot ping gateway vaults." });
      return;
    }
    if (!enforceRateLimit(apiActionLimiter, `ping:${auth.account.uid}`, res)) return;
    try {
      const { bots } = req.body;
      if (!Array.isArray(bots) || bots.length === 0) {
        res.status(400).json({ error: "Provide at least one store bot to ping." });
        return;
      }
      const allowedStatuses = /* @__PURE__ */ new Set([
        "online",
        "degraded",
        "maintenance",
        "offline"
      ]);
      const sanitizedBots = bots.slice(0, 50).map((item, idx) => {
        const rawStatus = typeof item.status === "string" ? item.status : "online";
        const status = allowedStatuses.has(rawStatus) ? rawStatus : "online";
        return {
          storeId: typeof item.storeId === "string" && isValidStoreId(item.storeId) ? item.storeId.trim() : `bot${idx + 1}`,
          storeName: typeof item.storeName === "string" && item.storeName.trim() ? item.storeName.trim().slice(0, 120) : `Store ${idx + 1}`,
          botHandle: typeof item.botHandle === "string" && item.botHandle.trim() ? item.botHandle.trim().slice(0, 120) : "DiscordBot",
          status,
          tokenConfigured: Boolean(item.tokenConfigured),
          uptimePct: typeof item.uptimePct === "number" && Number.isFinite(item.uptimePct) ? Math.min(100, Math.max(0, item.uptimePct)) : 100
        };
      });
      const results = await Promise.all(
        sanitizedBots.map((bot) => pingBotAgainstDiscordApi(bot))
      );
      res.json({
        checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
        serverUptimeSeconds: Math.floor(process.uptime()),
        results
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Discord API connectivity check failed.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/bots/activity-sync", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (resolveAccountCategory(auth.account) === "worker") {
      res.status(403).json({ error: "Workers cannot access fleet Discord Activity Sync." });
      return;
    }
    if (!enforceRateLimit(apiActionLimiter, `activity-sync:${auth.account.uid}`, res)) return;
    try {
      const { activityHints } = req.body;
      const hintsMap = /* @__PURE__ */ new Map();
      if (Array.isArray(activityHints)) {
        for (const item of activityHints.slice(0, 60)) {
          if (item && typeof item.storeId === "string" && isValidStoreId(item.storeId)) {
            const toCount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(1e6, Math.floor(v)) : 0;
            hintsMap.set(item.storeId.trim(), {
              activeChatsToday: toCount(item.activeChatsToday),
              archivedChatCount: toCount(item.archivedChatCount),
              deliveredWebhookCount: toCount(item.deliveredWebhookCount)
            });
          }
        }
      }
      const allStores = await multiTenantSecurityService.listMergedStores();
      const allowedIds = new Set(getAccessibleStoreIds(auth.account, allStores));
      const activeStores = allStores.filter(
        (store) => allowedIds.has(store.id) && store.status === "online"
      );
      const bots = await Promise.all(
        activeStores.map((store) => {
          const hint = hintsMap.get(store.id);
          return syncBotActivityFromDiscordApi({
            storeId: store.id,
            storeName: store.storeName,
            botHandle: store.discordConfig.botHandle,
            applicationId: store.discordConfig.applicationId,
            status: store.status,
            tokenConfigured: store.discordConfig.tokenConfigured,
            activeChatsToday: hint?.activeChatsToday ?? store.stats.activeChatsToday ?? 0,
            archivedChatCount: hint?.archivedChatCount ?? 0,
            deliveredWebhookCount: hint?.deliveredWebhookCount ?? 0
          });
        })
      );
      const summary = summarizeDiscordActivitySync(bots);
      const discordGatewayReachable = bots.length === 0 ? true : bots.some((bot) => bot.discordApiReachable);
      res.json({
        syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
        discordGatewayReachable,
        ...summary,
        bots
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Discord activity sync failed.";
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/tracking/:courier/:awb", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const result = lookupExpeditionTracking(req.params.courier, req.params.awb);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Tracking lookup failed.";
      res.status(400).json({ error: message });
    }
  });
  app.post("/api/webhooks/discord/dispatch", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `webhook:${auth.account.uid}`, res)) return;
    const startedAt = Date.now();
    try {
      const { webhookUrl, payload, storeId } = req.body;
      if (typeof webhookUrl !== "string") {
        res.status(400).json({ ok: false, error: "Discord webhookUrl is required." });
        return;
      }
      const validation = validateDiscordWebhookUrl(webhookUrl);
      if (!validation.valid) {
        res.status(400).json({ ok: false, error: validation.error });
        return;
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        res.status(400).json({ ok: false, error: "Valid Discord JSON payload is required." });
        return;
      }
      const sanitizedPayload = {
        username: typeof payload.username === "string" ? payload.username.slice(0, 80) : "TSNChatbot Dispatch",
        content: typeof payload.content === "string" ? payload.content.slice(0, 1500) : void 0,
        embeds: Array.isArray(payload.embeds) ? payload.embeds.slice(0, 4) : []
      };
      const outboundHeaders = {
        "Content-Type": "application/json",
        "User-Agent": "TSNChatbot-WebhookDispatcher/1.0",
        Accept: "application/json"
      };
      const upstream = await fetch(validation.normalizedUrl, {
        method: "POST",
        headers: outboundHeaders,
        body: JSON.stringify(sanitizedPayload),
        redirect: "manual",
        signal: AbortSignal.timeout(8e3)
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const responseHeaders = {};
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === "set-cookie" || lower === "cookie" || lower === "authorization") {
          return;
        }
        responseHeaders[key] = value.slice(0, 300);
      });
      const rawText = (await upstream.text().catch(() => "")).slice(0, 4e3);
      let responseBody;
      if (!rawText) {
        responseBody = upstream.status === 204 ? { status: 204, message: "204 No Content (Discord accepted webhook payload)" } : { status: upstream.status, message: "Empty response body" };
      } else {
        try {
          responseBody = JSON.parse(rawText);
        } catch {
          responseBody = { rawText };
        }
      }
      if (upstream.status >= 200 && upstream.status < 300) {
        if (typeof storeId === "string" && isValidStoreId(storeId)) {
          recordDiscordMessageActivity(storeId, 1);
        }
        res.json({
          ok: true,
          httpStatus: upstream.status,
          latencyMs,
          targetUrlMasked: validation.maskedUrl,
          requestHeaders: outboundHeaders,
          responseHeaders,
          responseBody
        });
        return;
      }
      let errorMsg = `Discord webhook rejected payload (HTTP ${upstream.status}).`;
      if (responseBody && typeof responseBody === "object" && "message" in responseBody && typeof responseBody.message === "string") {
        const msg = responseBody.message.trim();
        if (msg) {
          errorMsg = `Discord HTTP ${upstream.status}: ${msg.slice(0, 180)}`;
        }
      }
      res.status(502).json({
        ok: false,
        httpStatus: upstream.status,
        latencyMs,
        targetUrlMasked: validation.maskedUrl,
        requestHeaders: outboundHeaders,
        responseHeaders,
        responseBody,
        error: errorMsg
      });
    } catch (error) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const message = error instanceof Error ? error.message : "Discord webhook dispatch timed out.";
      res.status(502).json({
        ok: false,
        httpStatus: 0,
        latencyMs,
        requestHeaders: {
          "Content-Type": "application/json",
          "User-Agent": "TSNChatbot-WebhookDispatcher/1.0"
        },
        responseHeaders: {},
        responseBody: { error: message },
        error: message
      });
    }
  });
  app.get("/api/notifications/low-stock-digest", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const status = await getLowStockDigestStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: "Unable to load low-stock email digest history." });
    }
  });
  app.post("/api/notifications/low-stock-digest", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const body = req.body;
      const result = await dispatchLowStockDigestEmail({
        recipientEmail: typeof body.recipientEmail === "string" ? body.recipientEmail : "",
        items: body.items,
        triggerSource: body.triggerSource,
        storeFilterId: body.storeFilterId,
        includeOutOfStockOnly: body.includeOutOfStockOnly
      });
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({
        error: err.message || "Unable to dispatch low-stock email digest."
      });
    }
  });
  app.get("/api/backups/daily-status", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const status = await dailyBackupScheduler.getStatusSnapshot({
        hasUserOAuthToken: Boolean(extractOptionalDriveToken(req))
      });
      res.json(status);
    } catch {
      res.status(500).json({ error: "Unable to load daily backup scheduler status." });
    }
  });
  app.patch("/api/backups/schedule", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { enabled, scheduleHourUtc, scheduleMinuteUtc } = req.body ?? {};
      const status = await dailyBackupScheduler.updateSchedule(
        { enabled, scheduleHourUtc, scheduleMinuteUtc },
        { hasUserOAuthToken: Boolean(extractOptionalDriveToken(req)) }
      );
      res.json(status);
    } catch {
      res.status(400).json({ error: "Unable to update daily backup schedule." });
    }
  });
  app.post("/api/backups/run-now", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `backup:${auth.account.uid}`, res)) return;
    try {
      const body = req.body ?? {};
      const result = await dailyBackupScheduler.runBackupNow({
        triggerSource: "manual_owner",
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds: body.userRootFolderIds,
        storesSnapshot: Array.isArray(body.stores) ? body.stores : void 0,
        ordersSnapshot: Array.isArray(body.orders) ? body.orders : void 0,
        archiveFilesSnapshot: Array.isArray(body.archiveFiles) ? body.archiveFiles : void 0
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Automated daily backup execution failed.";
      res.status(500).json({ error: message });
    }
  });
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path7.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path7.join(distPath, "index.html"));
    });
  }
  dailyBackupScheduler.start();
  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`TSNChatbot server running on http://0.0.0.0:${PORT}`);
  });
  const shutdown = (signal) => {
    console.log(`Received ${signal}; closing TSNChatbot HTTP server gracefully...`);
    dailyBackupScheduler.stop();
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 1e4).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
startServer();
