// server.ts
import "dotenv/config";
import express from "express";
import path7 from "node:path";

// server/geminiService.ts
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

// src/utils/geminiUsageLogic.ts
var DEFAULT_GEMINI_QUOTA_CONFIG = {
  dailyTokenLimitPerStore: 25e4,
  dailyRequestLimitPerStore: 500,
  warningThresholdPct: 75
};
function getUtcDateKey(date = /* @__PURE__ */ new Date()) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
function normalizeTokenUsage(rawMetadata, fallbackInputChars, fallbackOutputChars) {
  const promptFromApi = typeof rawMetadata?.promptTokenCount === "number" && Number.isFinite(rawMetadata.promptTokenCount) && rawMetadata.promptTokenCount >= 0 ? Math.round(rawMetadata.promptTokenCount) : null;
  const outputFromApi = typeof rawMetadata?.candidatesTokenCount === "number" && Number.isFinite(rawMetadata.candidatesTokenCount) && rawMetadata.candidatesTokenCount >= 0 ? Math.round(rawMetadata.candidatesTokenCount) : null;
  const totalFromApi = typeof rawMetadata?.totalTokenCount === "number" && Number.isFinite(rawMetadata.totalTokenCount) && rawMetadata.totalTokenCount >= 0 ? Math.round(rawMetadata.totalTokenCount) : null;
  if (promptFromApi !== null || outputFromApi !== null || totalFromApi !== null) {
    const promptTokens2 = promptFromApi ?? 0;
    const outputTokens2 = outputFromApi ?? (totalFromApi !== null ? Math.max(0, totalFromApi - promptTokens2) : 0);
    const totalTokens = totalFromApi !== null ? Math.max(totalFromApi, promptTokens2 + outputTokens2) : promptTokens2 + outputTokens2;
    return {
      promptTokens: promptTokens2,
      outputTokens: outputTokens2,
      totalTokens,
      estimated: false
    };
  }
  const promptTokens = Math.max(1, Math.ceil(Math.max(0, fallbackInputChars) / 4));
  const outputTokens = Math.max(1, Math.ceil(Math.max(0, fallbackOutputChars) / 4));
  return {
    promptTokens,
    outputTokens,
    totalTokens: promptTokens + outputTokens,
    estimated: true
  };
}
function sanitizeQuotaConfig(input, fallback = DEFAULT_GEMINI_QUOTA_CONFIG) {
  const clamp = (val, min, max, def) => {
    if (typeof val !== "number" || !Number.isFinite(val)) return def;
    return Math.min(max, Math.max(min, Math.round(val)));
  };
  return {
    dailyTokenLimitPerStore: clamp(
      input.dailyTokenLimitPerStore,
      1e4,
      5e7,
      fallback.dailyTokenLimitPerStore
    ),
    dailyRequestLimitPerStore: clamp(
      input.dailyRequestLimitPerStore,
      10,
      1e5,
      fallback.dailyRequestLimitPerStore
    ),
    warningThresholdPct: clamp(
      input.warningThresholdPct,
      50,
      95,
      fallback.warningThresholdPct
    )
  };
}
function createEmptyStoreDailyUsage(storeId, storeName) {
  return {
    storeId,
    storeName,
    requestCount: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    byModel: {},
    byEndpoint: { chat: 0, media: 0, advisor: 0 }
  };
}
function createEmptyUsageSnapshot(dateKey = getUtcDateKey(), quotaConfig = DEFAULT_GEMINI_QUOTA_CONFIG) {
  return {
    dateKey,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    quotaConfig: sanitizeQuotaConfig(quotaConfig),
    stores: {}
  };
}
function recordGeminiUsageEvent(snapshot, event) {
  const timestamp = event.timestamp ?? (/* @__PURE__ */ new Date()).toISOString();
  const eventDateKey = getUtcDateKey(new Date(timestamp));
  const baseSnapshot = snapshot.dateKey === eventDateKey ? snapshot : createEmptyUsageSnapshot(eventDateKey, snapshot.quotaConfig);
  const safeStoreId = event.storeId.trim() || "fleet";
  const safeStoreName = event.storeName.trim() || safeStoreId;
  const existing = baseSnapshot.stores[safeStoreId] ?? createEmptyStoreDailyUsage(safeStoreId, safeStoreName);
  const promptInc = Math.max(0, Math.round(event.usage.promptTokens || 0));
  const outputInc = Math.max(0, Math.round(event.usage.outputTokens || 0));
  const totalInc = Math.max(
    promptInc + outputInc,
    Math.round(event.usage.totalTokens || 0)
  );
  const prevModelStats = existing.byModel[event.model] ?? { requests: 0, tokens: 0 };
  const nextByModel = {
    ...existing.byModel,
    [event.model]: {
      requests: prevModelStats.requests + 1,
      tokens: prevModelStats.tokens + totalInc
    }
  };
  const nextByEndpoint = {
    chat: existing.byEndpoint.chat + (event.endpoint === "chat" ? 1 : 0),
    media: existing.byEndpoint.media + (event.endpoint === "media" ? 1 : 0),
    advisor: existing.byEndpoint.advisor + (event.endpoint === "advisor" ? 1 : 0)
  };
  const updatedStore = {
    ...existing,
    storeName: safeStoreName,
    requestCount: existing.requestCount + 1,
    promptTokens: existing.promptTokens + promptInc,
    outputTokens: existing.outputTokens + outputInc,
    totalTokens: existing.totalTokens + totalInc,
    byModel: nextByModel,
    byEndpoint: nextByEndpoint,
    lastModelUsed: event.model,
    lastRequestAt: timestamp
  };
  return {
    ...baseSnapshot,
    updatedAt: timestamp,
    stores: {
      ...baseSnapshot.stores,
      [safeStoreId]: updatedStore
    }
  };
}

// src/utils/posLogic.ts
function formatIDR(amount) {
  const rounded = Math.max(0, Math.round(amount));
  return `Rp ${rounded.toLocaleString("id-ID")}`;
}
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
function getSortedPaymentMethods(methods) {
  return [...methods].sort((a, b) => a.order - b.order);
}
function getActivePaymentMethods(methods) {
  return getSortedPaymentMethods(methods).filter((m) => m.enabled);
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

// server/geminiService.ts
var ALLOWED_MODELS = /* @__PURE__ */ new Set([
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "gemini-4-carbon",
  "gemini-3.1-flash-lite"
]);
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function buildStoreSystemInstruction(store) {
  const flatProducts = flattenStoreProducts(store);
  const catalogBlock = flatProducts.length > 0 ? flatProducts.map(
    (p) => `#${p.indexNumber}. [${p.categoryName}] ${p.name} \u2014 ${formatIDR(p.price)} (Stock: ${p.stock}). ${p.description}`
  ).join("\n") : "No products configured yet.";
  const activePayments = getActivePaymentMethods(store.paymentMethods).map((m, i) => `${i + 1}. ${m.label} (${m.accountHint})`).join("\n");
  const deliveryBlock = store.requiresShipping ? `Physical shipping is REQUIRED. Store location: ${store.storeLocationEnabled && store.storeLocation ? store.storeLocation : "Configured on dispatch"}.
Delivery zones:
${store.deliveryZones.map((z) => `- ${z.label} (${z.distanceRange}): ${formatIDR(z.fee)}, ETA ${z.estimatedEta}`).join("\n")}` : "Digital / service delivery ONLY \u2014 DO NOT ask for a shipping address or charge any delivery fee.";
  const channelsBlock = store.channels.map((c) => `- ${c.name} (${c.type}): ${c.value}`).join("\n");
  return [
    `You are the official Discord business assistant for "${store.storeName}" (${store.businessType}), powered by TSNChatbot.`,
    `Operating hours: ${store.operatingHours}.`,
    `Greeting style: ${store.greetingMessage}`,
    `Store Catalog (customers can tap cards, type item numbers like "1" or "1 and 2", or use the order menu):`,
    catalogBlock,
    `Accepted Payment Methods (in store owner priority order):
${activePayments || "Configured by store owner"}`,
    `Shipping & Delivery Policy:
${deliveryBlock}`,
    `Official Channels & Marketplaces:
${channelsBlock || "Contact store admin"}`,
    `Transaction Error Protocol: If a customer says a transaction failed or errored, tell them to try refreshing the transaction first; if they have already paid, ask them to click the "Report Paid Issue to Admin" button which forwards their Purchased Code and Internet Transaction Journal directly to ${store.supportContactLabel}.`,
    `Package Tracking Protocol: For physical orders, customers can check real-time expedition location (JNE, J&T, SiCepat, AnterAja) directly in web view without downloading any extra app.`,
    `Keep replies friendly, concise (2-5 short sentences or a clean numbered list), accurate to the store catalog, and in the same language the customer uses (English or Indonesian).`
  ].join("\n\n");
}
async function runStoreChat(params) {
  const ai = getGeminiClient();
  const useHighThinking = Boolean(params.enableHighThinking) || params.model === "gemini-4-carbon";
  const chosenModel = useHighThinking ? "gemini-4-carbon" : ALLOWED_MODELS.has(params.model) ? params.model : "gemini-4-hydrogen";
  const systemInstruction = buildStoreSystemInstruction(params.store);
  const formattedHistory = params.history.slice(-16).map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.content }]
  }));
  const contents = [
    ...formattedHistory,
    { role: "user", parts: [{ text: params.message }] }
  ];
  const config = {
    systemInstruction
  };
  if (useHighThinking) {
    config.thinkingConfig = {
      thinkingLevel: ThinkingLevel.HIGH
    };
  }
  const response = await ai.models.generateContent({
    model: chosenModel,
    contents,
    config
  });
  const text = (response.text ?? "").trim();
  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }
  const inputChars = systemInstruction.length + params.message.length + params.history.slice(-16).reduce((acc, turn) => acc + turn.content.length, 0);
  const usage = normalizeTokenUsage(response.usageMetadata, inputChars, text.length);
  return {
    text,
    modelUsed: chosenModel,
    thinkingUsed: useHighThinking,
    usage
  };
}
async function analyzeMediaWithNeon(params) {
  const ai = getGeminiClient();
  const defaultPrompt = params.mediaKind === "video" ? `Analyze this customer/merchant video for ${params.storeName}. Identify key visual details, timestamps or events, product condition or unboxing verification, and actionable next steps for customer support.` : `Analyze this uploaded image for ${params.storeName}. If it is a payment receipt or transfer proof, extract payment method, amount, timestamp, and reference ID. If it is a product photo or damage report, describe key specs, condition, and suggested catalog or support action.`;
  const response = await ai.models.generateContent({
    model: "gemini-4-neon",
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Data
          }
        },
        {
          text: params.prompt.trim() || defaultPrompt
        }
      ]
    }
  });
  const analysis = (response.text ?? "").trim();
  if (!analysis) {
    throw new Error("Gemini 4 Neon returned an empty media analysis.");
  }
  const promptText = params.prompt.trim() || defaultPrompt;
  const mediaFallbackChars = promptText.length + (params.mediaKind === "video" ? 4800 : 1600);
  const usage = normalizeTokenUsage(
    response.usageMetadata,
    mediaFallbackChars,
    analysis.length
  );
  return {
    analysis,
    modelUsed: "gemini-4-neon",
    usage
  };
}
async function runHighThinkingAdvisor(params) {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: "gemini-4-carbon",
    contents: `Fleet Context:
${params.storeSummary}

Vendor Architecture / Operations Question:
${params.question}`,
    config: {
      systemInstruction: "You are the Lead Systems Architect for TSNChatbot, a multi-tenant white-label Discord bot vendor platform. Provide concrete, production-ready technical advice covering Discord Developer Portal setup (OAuth2, Scopes, Intents, Public Key, Interactions), Node.js multi-tenant token security, sharding, and Google Drive Service Account log pipelines. Use clear headings and practical steps.",
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.HIGH
      }
    }
  });
  const answer = (response.text ?? "").trim();
  if (!answer) {
    throw new Error("Gemini 4 Carbon returned an empty architectural response.");
  }
  const usage = normalizeTokenUsage(
    response.usageMetadata,
    params.question.length + params.storeSummary.length + 400,
    answer.length
  );
  return {
    answer,
    modelUsed: "gemini-4-carbon",
    usage
  };
}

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

// src/utils/driveFolderPlan.ts
var DRIVE_ROOT_DISPLAY_NAMES = {
  AppStorage: "App Storage",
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
    containerName: "TSNChatbot_Cloud",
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

// src/utils/driveFolderId.ts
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
function buildMasterDriveEnvSnippet(input) {
  const masterId = extractGoogleDriveFolderId(input.appStorageFolderId);
  const lines = [
    "# Primary Master Google Drive Folder (all subfolders auto-arranged inside this ID)",
    `GOOGLE_DRIVE_APP_STORAGE_ID="${masterId}"`
  ];
  if (input.derivedFolders) {
    lines.push(
      "",
      "# Auto-arranged child folder IDs (optional \u2014 server resolves these automatically from GOOGLE_DRIVE_APP_STORAGE_ID)",
      `# GOOGLE_DRIVE_LOGS_ID="${input.derivedFolders.Logs ?? ""}"`,
      `# GOOGLE_DRIVE_USERDATA_ID="${input.derivedFolders.UserData ?? ""}"`,
      `# GOOGLE_DRIVE_BACKUPS_ID="${input.derivedFolders.Backups ?? ""}"`,
      `# GOOGLE_DRIVE_ACCOUNTS_ID="${input.derivedFolders.Accounts ?? ""}"`,
      `# GOOGLE_DRIVE_NOTIFICATIONS_ID="${input.derivedFolders.Notifications ?? ""}"`
    );
  }
  return lines.join("\n");
}

// server/googleDriveService.ts
var LOCAL_MIRROR_ROOT = path.resolve(process.cwd(), "data", "drive-mirror");
var DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
var DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
function getPrivateRootFolderIds() {
  return {
    AppStorage: extractGoogleDriveFolderId(process.env.GOOGLE_DRIVE_APP_STORAGE_ID ?? ""),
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
    name: meta.name || "App Storage",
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
    const folderName = rootCategory === "AppStorage" ? "StoreConfigs" : DRIVE_ROOT_DISPLAY_NAMES[rootCategory];
    const childMeta = await this.ensureServiceAccountChildFolder(
      drive,
      roots.AppStorage,
      folderName
    );
    return childMeta.id;
  }
  /**
   * Verifies the master App Storage folder ID directly against Google Drive,
   * rearranges/creates all required category folders (App Storage, Logs, UserData, Backups, Accounts, Notifications)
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
        storeConfigsMeta2,
        logsMeta2,
        userDataMeta2,
        backupsMeta2,
        accountsMeta2,
        notificationsMeta2,
        envTemplatesMeta2
      ] = await Promise.all([
        ensureOAuthFolderMeta(token, "StoreConfigs", verifiedRoot2.id),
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
        AppStorage: storeConfigsMeta2.id,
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
              displayPath: item.rootCategory === "AppStorage" ? `StoreConfigs/${item.folderName}/` : item.displayPath,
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
          note: "Secret-free TSNChatbot Google Drive folder map. Never store API keys, Discord tokens, or passwords in Drive.",
          verifiedAt: verifiedRoot2.verifiedAt,
          masterAppStorage: {
            envVar: "GOOGLE_DRIVE_APP_STORAGE_ID",
            id: verifiedRoot2.id,
            name: verifiedRoot2.name,
            webViewLink: verifiedRoot2.webViewLink
          },
          categoryFolders: {
            StoreConfigs: storeConfigsMeta2.id,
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
        storeConfigsMeta2,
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
          StoreConfigs: storeConfigsMeta2.id,
          StoreConfigsLink: storeConfigsMeta2.webViewLink,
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
      name: fileMeta.name || "App Storage",
      webViewLink: fileMeta.webViewLink || buildDriveFolderUrl(masterId),
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const [
      storeConfigsMeta,
      logsMeta,
      userDataMeta,
      backupsMeta,
      accountsMeta,
      notificationsMeta,
      envTemplatesMeta
    ] = await Promise.all([
      this.ensureServiceAccountChildFolder(drive, verifiedRoot.id, "StoreConfigs"),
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
      AppStorage: storeConfigsMeta.id,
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
        displayPath: item.rootCategory === "AppStorage" ? `StoreConfigs/${item.folderName}/` : item.displayPath,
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
      storeConfigsMeta,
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
        StoreConfigs: storeConfigsMeta.id,
        StoreConfigsLink: storeConfigsMeta.webViewLink,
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
   * TSNChatbot_Cloud / (App Storage, Logs, UserData, Backups, Accounts)
   */
  async bootstrapUserDriveFolders(accessToken) {
    const parentRootId = await ensureOAuthFolder(accessToken, "TSNChatbot_Cloud");
    const [AppStorage, Logs, UserData, Backups, Accounts] = await Promise.all([
      ensureOAuthFolder(accessToken, "App Storage", parentRootId),
      ensureOAuthFolder(accessToken, "Logs", parentRootId),
      ensureOAuthFolder(accessToken, "UserData", parentRootId),
      ensureOAuthFolder(accessToken, "Backups", parentRootId),
      ensureOAuthFolder(accessToken, "Accounts", parentRootId)
    ]);
    return { AppStorage, Logs, UserData, Backups, Accounts };
  }
  /**
   * Automatically provisions the complete Google Drive folder + subfolder tree for the signed-in user:
   * - Respects any user-supplied existing root folder IDs; creates missing roots inside TSNChatbot_Cloud
   * - Creates every per-store bot subfolder (bot1, bot2, ..., botN) inside App Storage, Logs, UserData, Backups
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
      const suppliedMasterAppStorageId = sanitizeFolderId(
        options.userRootFolderIds?.AppStorage
      );
      let categoryParentId = suppliedRootId;
      if (!categoryParentId && suppliedMasterAppStorageId) {
        const folderName = safeCategory === "AppStorage" ? "StoreConfigs" : DRIVE_ROOT_DISPLAY_NAMES[safeCategory];
        categoryParentId = await ensureOAuthFolder(
          options.oauthAccessToken,
          folderName,
          suppliedMasterAppStorageId
        );
      }
      if (!categoryParentId) {
        const containerId = await ensureOAuthFolder(
          options.oauthAccessToken,
          "TSNChatbot_Cloud"
        );
        const categoryDisplay = safeCategory === "AppStorage" ? "App Storage" : safeCategory;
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

// src/data/seedStores.ts
var DEFAULT_PAYMENT_CATALOG = [
  {
    id: "qris",
    label: "QRIS (All Banks & E-Wallets)",
    providerType: "qris",
    accountHint: "Instant Dynamic QR",
    subtitle: "Zero admin fee \xB7 Instant verification"
  },
  {
    id: "bca",
    label: "BCA Virtual Account",
    providerType: "bank",
    accountHint: "VA 3901-8820-XXXX",
    subtitle: "Automatic settlement via KlikBCA / m-BCA"
  },
  {
    id: "dana",
    label: "DANA E-Wallet",
    providerType: "ewallet",
    accountHint: "Linked DANA Checkout",
    subtitle: "One-tap approval in DANA app"
  },
  {
    id: "gopay",
    label: "GoPay",
    providerType: "ewallet",
    accountHint: "GoPay Instant Debit",
    subtitle: "Fast checkout with Gojek app"
  },
  {
    id: "ovo",
    label: "OVO Cash",
    providerType: "ewallet",
    accountHint: "Push Notification Pay",
    subtitle: "Approve payment within 55 seconds"
  },
  {
    id: "mandiri",
    label: "Bank Mandiri Bill Payment",
    providerType: "bank",
    accountHint: "Livin by Mandiri VA",
    subtitle: "Real-time virtual account verification"
  },
  {
    id: "bni",
    label: "BNI Virtual Account",
    providerType: "bank",
    accountHint: "BNI Mobile / ATM",
    subtitle: "24/7 automatic reconciliation"
  },
  {
    id: "shopeepay",
    label: "ShopeePay",
    providerType: "ewallet",
    accountHint: "ShopeePay Deep Link",
    subtitle: "Instant balance deduction"
  }
];
function buildStorePayments(enabledIds) {
  const ordered = [
    ...enabledIds.map((id) => DEFAULT_PAYMENT_CATALOG.find((p) => p.id === id)).filter((p) => Boolean(p)),
    ...DEFAULT_PAYMENT_CATALOG.filter((p) => !enabledIds.includes(p.id))
  ];
  return ordered.map((item, idx) => ({
    ...item,
    enabled: enabledIds.includes(item.id),
    order: idx
  }));
}
var INITIAL_STORES = [
  {
    id: "bot1",
    storeName: "Nusantara Android Center",
    businessType: "Android Smartphone & Electronics Retail",
    ownerName: "Raka Pratama",
    status: "online",
    operatingHours: "Monday through Friday, 9:00 AM to 5:00 PM WIB",
    greetingMessage: "Hello, welcome to Nusantara Android Center! Did you need anything? Ask about our operating hours, Samsung smartphones, or type a product number to order.",
    storeLocationEnabled: true,
    storeLocation: "Ruko Mangga Dua Mall Lt. 2 No. 18, Jakarta Pusat",
    requiresShipping: true,
    lowStockThreshold: 10,
    deliveryZones: [
      {
        id: "zone-local",
        label: "Same-Day Local Courier",
        distanceRange: "0 \u2013 5 km from store",
        fee: 15e3,
        estimatedEta: "2\u20133 hours"
      },
      {
        id: "zone-metro",
        label: "Jabodetabek Express",
        distanceRange: "5 \u2013 25 km from store",
        fee: 28e3,
        estimatedEta: "Same day / Next day"
      },
      {
        id: "zone-national",
        label: "National Expedition (JNE / J&T / SiCepat)",
        distanceRange: "Outside Metro (>25 km)",
        fee: 45e3,
        estimatedEta: "2\u20134 business days"
      }
    ],
    categories: [
      {
        id: "cat-smartphones",
        name: "Android Smartphones",
        items: [
          {
            id: "prod-s25-ultra",
            name: "Samsung Galaxy S25 Ultra 256GB",
            price: 18499e3,
            description: "Titanium frame, 200MP pro camera array, integrated S-Pen, 5000mAh battery, official SEIN 1-year warranty.",
            imageUrl: "/src/assets/images/product_galaxy_s25_ultra_1795789154113.jpg",
            stock: 8
          },
          {
            id: "prod-a56-5g",
            name: "Samsung Galaxy A56 5G 128GB",
            price: 5999e3,
            description: "6.6-inch 120Hz Super AMOLED, IP67 water resistance, 50MP OIS camera, Awesome Graphite finish.",
            imageUrl: "/src/assets/images/product_galaxy_a56_1795789155222.jpg",
            stock: 19
          }
        ]
      },
      {
        id: "cat-accessories",
        name: "Power & Accessories",
        items: [
          {
            id: "prod-45w-charger",
            name: "Samsung 45W Super Fast Charger + USB-C Cable",
            price: 499e3,
            description: "Original 45W PD 3.0 travel adapter with 5A braided USB-C to USB-C cable (1.8m).",
            imageUrl: "/src/assets/images/product_fast_charger_1795789155506.jpg",
            stock: 42
          }
        ]
      }
    ],
    paymentMethods: buildStorePayments(["qris", "bca", "dana"]),
    channels: [
      {
        id: "ch-wa-1",
        name: "WhatsApp Official CS",
        type: "whatsapp",
        value: "6281234567890",
        logoBadge: "WA",
        accentHex: "#16A34A"
      },
      {
        id: "ch-tokped-1",
        name: "Tokopedia Official Store",
        type: "tokopedia",
        value: "https://www.tokopedia.com/nusantara-android",
        logoBadge: "TP",
        accentHex: "#059669"
      },
      {
        id: "ch-shopee-1",
        name: "Shopee Mall Partner",
        type: "shopee",
        value: "https://shopee.co.id/nusantara.android",
        logoBadge: "SP",
        accentHex: "#EA580C"
      }
    ],
    supportContactLabel: "WhatsApp Admin Nusantara Android",
    supportContactUrl: "https://wa.me/6281234567890",
    discordConfig: {
      applicationId: "1298450192837465101",
      publicKey: "e4f9a2b7c8d103948572a61b0f9e8d7c6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d",
      oauthClientId: "1298450192837465101",
      botHandle: "NusantaraAndroidBot#4012",
      tokenConfigured: true,
      tokenFingerprint: "MTI5...k8Qp",
      intents: {
        messageContent: true,
        guildMembers: true,
        guildPresences: false
      },
      installType: "guild",
      selectedScopes: ["bot", "applications.commands"],
      selectedPermissions: [
        "VIEW_CHANNEL",
        "SEND_MESSAGES",
        "EMBED_LINKS",
        "ATTACH_FILES",
        "READ_MESSAGE_HISTORY",
        "SEND_MESSAGES_IN_THREADS"
      ]
    },
    stats: {
      activeChatsToday: 47,
      ordersThisMonth: 128,
      monthlyRevenueBase: 1425e5,
      avgResponseMs: 310,
      uptimePct: 99.94
    }
  },
  {
    id: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    businessType: "Jasa Jual Beli Pulsa & Token Listrik",
    ownerName: "Dewi Kartika",
    status: "online",
    operatingHours: "Daily 07:00 AM to 11:00 PM WIB (Auto-bot 24/7)",
    greetingMessage: "Hello, welcome to Kilat Pulsa & PPOB! Need Token Listrik PLN or mobile credit? Tap a product or type the item number to checkout instantly.",
    storeLocationEnabled: false,
    storeLocation: "",
    requiresShipping: false,
    lowStockThreshold: 50,
    deliveryZones: [],
    categories: [
      {
        id: "cat-pln",
        name: "Token Listrik PLN",
        items: [
          {
            id: "prod-pln-50",
            name: "Token Listrik PLN 50.000",
            price: 52500,
            description: "Instant 20-digit PLN prepaid meter token delivered straight to your Discord DM within 15 seconds.",
            imageUrl: "/src/assets/images/product_pln_token_1795789156631.jpg",
            stock: 999,
            isDigitalOnly: true
          },
          {
            id: "prod-pln-100",
            name: "Token Listrik PLN 100.000",
            price: 102500,
            description: "Prepaid PLN kWh token Rp 100.000 nominal. Include your 11/12-digit meter ID at checkout.",
            imageUrl: "/src/assets/images/product_pln_token_1795789156631.jpg",
            stock: 999,
            isDigitalOnly: true
          },
          {
            id: "prod-pln-200",
            name: "Token Listrik PLN 200.000",
            price: 202500,
            description: "Prepaid PLN kWh token Rp 200.000 nominal with official PPOB receipt serial number.",
            imageUrl: "/src/assets/images/product_pln_token_1795789156631.jpg",
            stock: 999,
            isDigitalOnly: true
          }
        ]
      },
      {
        id: "cat-pulsa",
        name: "Pulsa & Data Packages",
        items: [
          {
            id: "prod-tsel-15gb",
            name: "Telkomsel Combo Sakti 15GB (30 Days)",
            price: 58e3,
            description: "All-network 4G/5G quota + 100 mins voice call. Instant top-up.",
            imageUrl: "/src/assets/images/product_galaxy_a56_1795789155222.jpg",
            stock: 500,
            isDigitalOnly: true
          }
        ]
      }
    ],
    paymentMethods: buildStorePayments(["qris", "bca", "dana"]),
    channels: [
      {
        id: "ch-wa-2",
        name: "WhatsApp Kilat CS",
        type: "whatsapp",
        value: "6281987654321",
        logoBadge: "WA",
        accentHex: "#16A34A"
      },
      {
        id: "ch-tokped-2",
        name: "Tokopedia Kilat Pulsa",
        type: "tokopedia",
        value: "https://www.tokopedia.com/kilat-pulsa-ppob",
        logoBadge: "TP",
        accentHex: "#059669"
      },
      {
        id: "ch-shopee-2",
        name: "Shopee Kilat Digital",
        type: "shopee",
        value: "https://shopee.co.id/kilat.pulsa",
        logoBadge: "SP",
        accentHex: "#EA580C"
      }
    ],
    supportContactLabel: "WhatsApp Admin Kilat Pulsa",
    supportContactUrl: "https://wa.me/6281987654321",
    discordConfig: {
      applicationId: "1298450192837465202",
      publicKey: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
      oauthClientId: "1298450192837465202",
      botHandle: "KilatPulsaBot#7721",
      tokenConfigured: true,
      tokenFingerprint: "MTI5...m2Vz",
      intents: {
        messageContent: true,
        guildMembers: false,
        guildPresences: false
      },
      installType: "guild",
      selectedScopes: ["bot", "applications.commands"],
      selectedPermissions: ["VIEW_CHANNEL", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES"]
    },
    stats: {
      activeChatsToday: 92,
      ordersThisMonth: 416,
      monthlyRevenueBase: 364e5,
      avgResponseMs: 245,
      uptimePct: 99.98
    }
  },
  {
    id: "bot3",
    storeName: "Apex Rank Boost Studio",
    businessType: "Game Account Boosting & Coaching",
    ownerName: "Kevin Wijaya",
    status: "degraded",
    operatingHours: "Monday through Sunday, 10:00 AM to 12:00 AM WIB",
    greetingMessage: "Welcome to Apex Rank Boost Studio! No shipping required \u2014 pick your rank package below and our verified pro boosters start immediately.",
    storeLocationEnabled: false,
    storeLocation: "",
    requiresShipping: false,
    lowStockThreshold: 18,
    deliveryZones: [],
    categories: [
      {
        id: "cat-boost",
        name: "Ranked Carry Packages",
        items: [
          {
            id: "prod-mythic-carry",
            name: "Mythic Glory 25-Star Pilot Package",
            price: 34e4,
            description: "High-WR verified booster, VPN region match, live Discord progress updates, zero delivery fee.",
            imageUrl: "/src/assets/images/product_rank_boost_1795789159251.jpg",
            stock: 15,
            isDigitalOnly: true
          },
          {
            id: "prod-placement-10",
            name: "10 Placement Matches Duo Queue",
            price: 185e3,
            description: "Play alongside a pro player in voice channel. No account sharing required.",
            imageUrl: "/src/assets/images/product_rank_boost_1795789159251.jpg",
            stock: 25,
            isDigitalOnly: true
          }
        ]
      }
    ],
    paymentMethods: buildStorePayments(["qris", "dana", "gopay"]),
    channels: [
      {
        id: "ch-wa-3",
        name: "WhatsApp Boost Desk",
        type: "whatsapp",
        value: "6281122334455",
        logoBadge: "WA",
        accentHex: "#16A34A"
      },
      {
        id: "ch-ig-3",
        name: "Instagram @apexboost.id",
        type: "instagram",
        value: "https://instagram.com/apexboost.id",
        logoBadge: "IG",
        accentHex: "#DB2777"
      }
    ],
    supportContactLabel: "WhatsApp Admin Apex Boost",
    supportContactUrl: "https://wa.me/6281122334455",
    discordConfig: {
      applicationId: "1298450192837465303",
      publicKey: "1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d",
      oauthClientId: "1298450192837465303",
      botHandle: "ApexBoostDesk#9910",
      tokenConfigured: false,
      tokenFingerprint: "Not set",
      intents: {
        messageContent: true,
        guildMembers: true,
        guildPresences: false
      },
      installType: "both",
      selectedScopes: ["bot", "applications.commands"],
      selectedPermissions: [
        "VIEW_CHANNEL",
        "SEND_MESSAGES",
        "EMBED_LINKS",
        "CREATE_PRIVATE_THREADS",
        "SEND_MESSAGES_IN_THREADS"
      ]
    },
    stats: {
      activeChatsToday: 18,
      ordersThisMonth: 64,
      monthlyRevenueBase: 192e5,
      avgResponseMs: 680,
      uptimePct: 97.4
    }
  }
];
var INITIAL_ORDERS = [
  {
    orderId: "20261127_CUST4821_101",
    purchaseCode: "TSN-TRX-884120",
    transactionJournalId: "ITJ-20261127-90418",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST4821",
    customerName: "Budi Santoso",
    items: [
      {
        productId: "prod-a56-5g",
        productName: "Samsung Galaxy A56 5G 128GB",
        categoryName: "Android Smartphones",
        unitPrice: 5999e3,
        quantity: 1
      },
      {
        productId: "prod-45w-charger",
        productName: "Samsung 45W Super Fast Charger + USB-C Cable",
        categoryName: "Power & Accessories",
        unitPrice: 499e3,
        quantity: 1
      }
    ],
    subtotal: 6498e3,
    deliveryFee: 28e3,
    total: 6526e3,
    requiresShipping: true,
    shippingAddress: "Jl. Kemang Raya No. 44, Jakarta Selatan",
    deliveryZoneLabel: "Jabodetabek Express (5 \u2013 25 km from store)",
    courierCode: "JNE",
    waybillNumber: "JNE01288491022",
    paymentMethodLabel: "QRIS (All Banks & E-Wallets)",
    status: "paid",
    createdAt: "2026-11-27T09:14:00Z",
    driveFileName: "NusantaraAndroidCenter_20261127_CUST4821_BudiSantoso_order-detail_20261127_CUST4821_101.json"
  },
  {
    orderId: "20261127_CUST9034_101",
    purchaseCode: "TSN-TRX-884145",
    transactionJournalId: "ITJ-20261127-90512",
    storeId: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    customerId: "CUST9034",
    customerName: "Siti Rahma",
    items: [
      {
        productId: "prod-pln-100",
        productName: "Token Listrik PLN 100.000",
        categoryName: "Token Listrik PLN",
        unitPrice: 102500,
        quantity: 1
      }
    ],
    subtotal: 102500,
    deliveryFee: 0,
    total: 102500,
    requiresShipping: false,
    paymentMethodLabel: "BCA Virtual Account",
    status: "paid",
    createdAt: "2026-11-27T10:02:00Z",
    driveFileName: "KilatPulsaPPOB_20261127_CUST9034_SitiRahma_order-detail_20261127_CUST9034_101.json"
  }
];
var INITIAL_DRIVE_ARCHIVE = [
  {
    id: "arc-1",
    fileName: "NusantaraAndroidCenter_20261127_CUST4821_BudiSantoso_order-detail_20261127_CUST4821_101.json",
    rootCategory: "UserData",
    folderPath: "UserData/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST4821",
    customerName: "Budi Santoso",
    intentTag: "order-detail",
    recordType: "order",
    recordId: "20261127_CUST4821_101",
    createdAt: "2026-11-27T09:14:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      purchaseCode: "TSN-TRX-884120",
      transactionJournalId: "ITJ-20261127-90418",
      totalIDR: 6526e3,
      paymentMethod: "QRIS",
      waybillNumber: "JNE01288491022",
      contact: {
        discordHandle: "@budi.santoso#4821",
        whatsapp: "+62 812-8841-2090",
        email: "budi.santoso@example.id",
        shippingAddress: "Jl. Kemang Raya No. 44, Jakarta Selatan"
      }
    }
  },
  {
    id: "arc-2",
    fileName: "NusantaraAndroidCenter_20261127_CUST4821_BudiSantoso_question_20261127_CUST4821_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST4821",
    customerName: "Budi Santoso",
    intentTag: "question",
    recordType: "chat",
    recordId: "20261127_CUST4821_103",
    createdAt: "2026-11-27T09:10:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "What are your operating hours?" },
        { role: "assistant", text: "We are open Monday through Friday, 9:00 AM to 5:00 PM WIB." }
      ]
    }
  },
  {
    id: "arc-3",
    fileName: "KilatPulsaPPOB_20261127_CUST9034_SitiRahma_order-detail_20261127_CUST9034_101.json",
    rootCategory: "UserData",
    folderPath: "UserData/bot2/",
    storeId: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    customerId: "CUST9034",
    customerName: "Siti Rahma",
    intentTag: "order-detail",
    recordType: "order",
    recordId: "20261127_CUST9034_101",
    createdAt: "2026-11-27T10:02:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      purchaseCode: "TSN-TRX-884145",
      transactionJournalId: "ITJ-20261127-90512",
      totalIDR: 102500,
      paymentMethod: "BCA Virtual Account",
      digitalDelivery: true,
      contact: {
        discordHandle: "@sitirahma#9034",
        whatsapp: "+62 813-9034-5512",
        email: "siti.rahma@example.id"
      }
    }
  },
  {
    id: "arc-4",
    fileName: "ApexRankBoostStudio_20261127_SYSTEM_GatewayWatchdog_complaint_20261127_SYSTEM_102.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot3/",
    storeId: "bot3",
    storeName: "Apex Rank Boost Studio",
    customerId: "SYSTEM",
    customerName: "GatewayWatchdog",
    intentTag: "complaint",
    recordType: "log",
    recordId: "20261127_SYSTEM_102",
    createdAt: "2026-11-27T10:15:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      event: "BOT_TOKEN_NOT_CONFIGURED",
      severity: "warning",
      message: "Bot token missing in encrypted vault; running in simulator-only standby."
    }
  },
  {
    id: "arc-5",
    fileName: "NusantaraAndroidCenter_20261127_CUST5109_AndiWijaya_product-inquiry_20261127_CUST5109_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST5109",
    customerName: "Andi Wijaya",
    intentTag: "product-inquiry",
    recordType: "chat",
    recordId: "20261127_CUST5109_103",
    createdAt: "2026-11-27T05:22:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      contact: {
        discordHandle: "@andiwijaya#5109",
        whatsapp: "+62 811-5109-4421",
        email: "andi.wijaya@example.id"
      },
      transcript: [
        { role: "user", text: "Do you have Samsung Galaxy S25 Ultra 256GB in stock?" },
        { role: "assistant", text: "Yes! We have 8 units in stock at Rp 18.499.000 with SEIN warranty." }
      ]
    }
  },
  {
    id: "arc-6",
    fileName: "NusantaraAndroidCenter_20261127_CUST6214_RinaPutri_tracking_20261127_CUST6214_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST6214",
    customerName: "Rina Putri",
    intentTag: "tracking",
    recordType: "chat",
    recordId: "20261127_CUST6214_103",
    createdAt: "2026-11-27T07:40:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "Can I check my JNE package location JNE01288491022?" },
        { role: "assistant", text: "Your JNE shipment is Out for Delivery in South Jakarta today." }
      ]
    }
  },
  {
    id: "arc-7",
    fileName: "NusantaraAndroidCenter_20261127_CUST7011_DamarK_product-inquiry_20261127_CUST7011_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST7011",
    customerName: "Damar K",
    intentTag: "product-inquiry",
    recordType: "chat",
    recordId: "20261127_CUST7011_103",
    createdAt: "2026-11-27T06:05:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "What 45W Samsung fast charger models do you sell?" },
        { role: "assistant", text: "Item #3 is the original Samsung 45W Super Fast Charger + USB-C Cable for Rp 499.000." }
      ]
    }
  },
  {
    id: "arc-8",
    fileName: "NusantaraAndroidCenter_20261127_CUST8042_FarhanR_payment-dispute_20261127_CUST8042_102.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot1/",
    storeId: "bot1",
    storeName: "Nusantara Android Center",
    customerId: "CUST8042",
    customerName: "Farhan R",
    intentTag: "payment-dispute",
    recordType: "log",
    recordId: "20261127_CUST8042_102",
    createdAt: "2026-11-27T08:15:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      event: "PAYMENT_DISPUTE_ESCALATED",
      note: "Customer already paid via BCA VA; forwarded Internet Transaction Journal to WhatsApp CS.",
      contact: {
        discordHandle: "@farhan.r#8042",
        whatsapp: "+62 857-8042-1193",
        email: "farhan.rizky@example.id"
      }
    }
  },
  {
    id: "arc-9",
    fileName: "KilatPulsaPPOB_20261127_CUST3190_HendraS_order-detail_20261127_CUST3190_101.json",
    rootCategory: "UserData",
    folderPath: "UserData/bot2/",
    storeId: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    customerId: "CUST3190",
    customerName: "Hendra S",
    intentTag: "order-detail",
    recordType: "order",
    recordId: "20261127_CUST3190_101",
    createdAt: "2026-11-27T11:30:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      purchaseCode: "TSN-TRX-884210",
      totalIDR: 52500,
      paymentMethod: "QRIS",
      item: "Token Listrik PLN 50.000",
      contact: {
        discordHandle: "@hendra.s#3190",
        whatsapp: "+62 812-3190-7780",
        email: "hendra.setiawan@example.id"
      }
    }
  },
  {
    id: "arc-10",
    fileName: "KilatPulsaPPOB_20261127_CUST4412_LinaM_product-inquiry_20261127_CUST4412_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot2/",
    storeId: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    customerId: "CUST4412",
    customerName: "Lina M",
    intentTag: "product-inquiry",
    recordType: "chat",
    recordId: "20261127_CUST4412_103",
    createdAt: "2026-11-27T12:10:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "How much is Token Listrik PLN 200k?" },
        { role: "assistant", text: "Token Listrik PLN 200.000 is Rp 202.500 with instant 15-second DM delivery." }
      ]
    }
  },
  {
    id: "arc-11",
    fileName: "KilatPulsaPPOB_20261127_CUST5521_YogaP_question_20261127_CUST5521_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot2/",
    storeId: "bot2",
    storeName: "Kilat Pulsa & PPOB",
    customerId: "CUST5521",
    customerName: "Yoga P",
    intentTag: "question",
    recordType: "chat",
    recordId: "20261127_CUST5521_103",
    createdAt: "2026-11-27T01:45:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "Can I pay with DANA or QRIS?" },
        { role: "assistant", text: "Yes, we accept QRIS, BCA Virtual Account, and DANA." }
      ]
    }
  },
  {
    id: "arc-12",
    fileName: "ApexRankBoostStudio_20261127_CUST2190_RezaG_product-inquiry_20261127_CUST2190_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot3/",
    storeId: "bot3",
    storeName: "Apex Rank Boost Studio",
    customerId: "CUST2190",
    customerName: "Reza G",
    intentTag: "product-inquiry",
    recordType: "chat",
    recordId: "20261127_CUST2190_103",
    createdAt: "2026-11-27T13:20:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "How long does Mythic Glory 25-star carry take?" },
        { role: "assistant", text: "Usually 2-3 days with live Discord progress updates and zero shipping fee." }
      ]
    }
  },
  {
    id: "arc-13",
    fileName: "ApexRankBoostStudio_20261127_CUST3348_BagasT_question_20261127_CUST3348_103.json",
    rootCategory: "Logs",
    folderPath: "Logs/bot3/",
    storeId: "bot3",
    storeName: "Apex Rank Boost Studio",
    customerId: "CUST3348",
    customerName: "Bagas T",
    intentTag: "question",
    recordType: "chat",
    recordId: "20261127_CUST3348_103",
    createdAt: "2026-11-27T14:05:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      transcript: [
        { role: "user", text: "Do I need to share my password for 10 placement duo queue?" },
        { role: "assistant", text: "No account sharing required for Duo Queue! You play alongside our pro." }
      ]
    }
  },
  {
    id: "arc-14",
    fileName: "ApexRankBoostStudio_20261127_CUST3348_BagasT_order-detail_20261127_CUST3348_101.json",
    rootCategory: "UserData",
    folderPath: "UserData/bot3/",
    storeId: "bot3",
    storeName: "Apex Rank Boost Studio",
    customerId: "CUST3348",
    customerName: "Bagas T",
    intentTag: "order-detail",
    recordType: "order",
    recordId: "20261127_CUST3348_101",
    createdAt: "2026-11-27T14:25:00Z",
    syncStatus: "saved_local_mirror",
    payload: {
      purchaseCode: "TSN-TRX-884301",
      totalIDR: 185e3,
      paymentMethod: "DANA E-Wallet",
      digitalDelivery: true,
      contact: {
        discordHandle: "@bagas.t#3348",
        whatsapp: "+62 878-3348-9021",
        email: "bagas.tri@example.id"
      }
    }
  }
];
var SAMPLE_TRACKING_RESULTS = {
  JNE01288491022: {
    courier: "JNE",
    courierDisplayName: "JNE Express",
    waybillNumber: "JNE01288491022",
    currentStatus: "Out for Delivery to Recipient",
    origin: "Jakarta Pusat (Mangga Dua Hub)",
    destination: "Jakarta Selatan (Kemang)",
    estimatedDelivery: "Today, 14:00 \u2013 17:00 WIB",
    officialWebUrl: "https://www.jne.co.id/tracking-package",
    checkpoints: [
      {
        timestamp: "2026-11-27 11:20 WIB",
        location: "JKT-SELATAN Delivery Hub",
        description: "With delivery courier \u2014 on the way to recipient address.",
        status: "out_for_delivery"
      },
      {
        timestamp: "2026-11-27 06:45 WIB",
        location: "Jakarta Gateway Sorting Center",
        description: "Departed transit facility toward South Jakarta branch.",
        status: "in_transit"
      },
      {
        timestamp: "2026-11-26 19:30 WIB",
        location: "Mangga Dua Counter, Jakarta Pusat",
        description: "Shipment received and verified from Nusantara Android Center.",
        status: "picked_up"
      }
    ]
  },
  JP8842109451: {
    courier: "JNT",
    courierDisplayName: "J&T Express",
    waybillNumber: "JP8842109451",
    currentStatus: "In Transit at Bandung Gateway",
    origin: "Jakarta Pusat",
    destination: "Bandung, Jawa Barat",
    estimatedDelivery: "Tomorrow, 10:00 \u2013 16:00 WIB",
    officialWebUrl: "https://www.jet.co.id/track",
    checkpoints: [
      {
        timestamp: "2026-11-27 08:15 WIB",
        location: "Bandung Drop Center",
        description: "Package arrived at destination city sorting facility.",
        status: "in_transit"
      },
      {
        timestamp: "2026-11-26 21:05 WIB",
        location: "Jakarta Hub",
        description: "Dispatched via express intercity linehaul.",
        status: "in_transit"
      },
      {
        timestamp: "2026-11-26 16:40 WIB",
        location: "Mangga Dua Drop Point",
        description: "Picked up from merchant.",
        status: "picked_up"
      }
    ]
  }
};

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
  if (SAMPLE_TRACKING_RESULTS[cleanAwb]) {
    return SAMPLE_TRACKING_RESULTS[cleanAwb];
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
import crypto3 from "node:crypto";
import fs3 from "node:fs/promises";
import path3 from "node:path";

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

// src/utils/rbacLogic.ts
var OWNER_ADMIN_EMAIL = "reynaldijulian05@gmail.com";
function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
function isOwnerEmail(email) {
  if (!email) return false;
  return normalizeEmail(email) === OWNER_ADMIN_EMAIL;
}
var EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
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
      schema: "TSNChatbot.AccountProfile.v1",
      uid: account.uid,
      email: account.email,
      contactEmail: account.contactEmail ?? null,
      displayName: account.displayName,
      role: account.role,
      status: account.status,
      authProvider: account.authProvider,
      assignedStoreIds: account.assignedStoreIds,
      whatsapp: account.whatsapp ?? null,
      businessNote: account.businessNote ?? null,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      lastLoginAt: account.lastLoginAt ?? null
    }
  };
}

// src/utils/accountSettingsLogic.ts
var EMAIL_PATTERN2 = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
var PHONE_PATTERN = /^[+\d][\d\s\-()]{5,34}$/;
function validateProfileSettingsInput(input, currentAccount) {
  const displayName = (input.displayName ?? "").trim();
  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: "Display name must be between 2 and 100 characters." };
  }
  const rawWhatsapp = (input.whatsapp ?? "").trim();
  if (rawWhatsapp && !PHONE_PATTERN.test(rawWhatsapp)) {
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

// server/accountAuthService.ts
var ACCOUNTS_DIR = path3.resolve(process.cwd(), "data", "accounts");
var ACCOUNTS_FILE = path3.resolve(ACCOUNTS_DIR, "accounts.json");
var SESSION_TTL_MS = 24 * 60 * 60 * 1e3;
var EPHEMERAL_FALLBACK_SECRET = crypto3.randomBytes(32).toString("hex");
function getSessionSecret() {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? "").trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_FALLBACK_SECRET;
}
function hashPassword(password, saltHex) {
  const salt = saltHex ?? crypto3.randomBytes(16).toString("hex");
  const derived = crypto3.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash: derived };
}
function verifyPassword(password, salt, expectedHashHex) {
  const candidateHex = crypto3.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(expectedHashHex, "hex");
  if (a.length !== b.length) return false;
  return crypto3.timingSafeEqual(a, b);
}
function safeCompareSecret(aStr, bStr) {
  const a = crypto3.createHash("sha256").update(aStr).digest();
  const b = crypto3.createHash("sha256").update(bStr).digest();
  return crypto3.timingSafeEqual(a, b);
}
function toPublicProfile(record) {
  const envOwnerPwdConfigured = isOwnerEmail(record.email) && Boolean((process.env.OWNER_ADMIN_PASSWORD ?? "").trim());
  return {
    uid: record.uid,
    email: record.email,
    contactEmail: record.contactEmail,
    displayName: record.displayName,
    role: isOwnerEmail(record.email) ? "owner" : "user",
    status: isOwnerEmail(record.email) ? "active" : record.status,
    authProvider: record.authProvider,
    hasPassword: Boolean(record.passwordHash && record.passwordSalt) || envOwnerPwdConfigured,
    assignedStoreIds: isOwnerEmail(record.email) ? ["*"] : [...record.assignedStoreIds],
    whatsapp: record.whatsapp,
    businessNote: record.businessNote,
    driveAccountFileId: record.driveAccountFileId,
    driveArchiveFileName: record.driveArchiveFileName,
    driveSyncStatus: record.driveSyncStatus,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastLoginAt: record.lastLoginAt
  };
}
function issueSessionToken(account) {
  const payload = {
    uid: account.uid,
    email: account.email,
    role: isOwnerEmail(account.email) ? "owner" : "user",
    exp: Date.now() + SESSION_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto3.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `tsn_v1.${encoded}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "tsn_v1") return null;
  const [, encoded, providedSig] = parts;
  const expectedSig = crypto3.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto3.timingSafeEqual(a, b)) {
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
      role: isOwnerEmail(parsed.email) ? "owner" : "user"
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
    if (this.cache) return this.cache;
    let loaded = [];
    try {
      const raw = await fs3.readFile(ACCOUNTS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        loaded = parsed;
      }
    } catch {
      loaded = [];
    }
    const hasOwner = loaded.some((item) => isOwnerEmail(item.email));
    if (!hasOwner) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const ownerRecord = {
        uid: "owner-reynaldi",
        email: OWNER_ADMIN_EMAIL,
        displayName: "Reynaldi Julian (Owner)",
        role: "owner",
        status: "active",
        authProvider: "google",
        assignedStoreIds: ["*"],
        businessNote: "Sole Owner / Admin Account",
        driveSyncStatus: "saved_local_mirror",
        createdAt: now,
        updatedAt: now
      };
      loaded.unshift(ownerRecord);
      await this.persistRecords(loaded);
      void this.archiveProfileToDrive(ownerRecord).catch(() => {
      });
    }
    this.cache = loaded;
    return loaded;
  }
  async persistRecords(records) {
    if (!ACCOUNTS_FILE.startsWith(ACCOUNTS_DIR + path3.sep)) {
      throw new Error("Blocked account persistence path outside confined data directory.");
    }
    await fs3.mkdir(ACCOUNTS_DIR, { recursive: true });
    await fs3.writeFile(ACCOUNTS_FILE, JSON.stringify(records, null, 2), "utf8");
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
  async registerPublicUser(input) {
    const validation = validatePublicRegistrationInput(input);
    if (!validation.valid || !validation.normalizedEmail || !validation.displayName) {
      const statusError = new Error(validation.error || "Invalid registration input.");
      statusError.statusCode = isOwnerEmail(input.email) ? 403 : 400;
      throw statusError;
    }
    const records = await this.loadRecords();
    const existing = records.find(
      (r) => normalizeEmail(r.email) === validation.normalizedEmail
    );
    if (existing) {
      const err = new Error("An account with this email is already registered.");
      err.statusCode = 409;
      throw err;
    }
    const { salt, hash } = hashPassword(input.password);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const uid = `usr-${crypto3.randomBytes(6).toString("hex")}`;
    const newRecord = {
      uid,
      email: validation.normalizedEmail,
      displayName: validation.displayName,
      role: "user",
      status: "active",
      authProvider: "password",
      assignedStoreIds: ["*"],
      whatsapp: validation.whatsapp,
      businessNote: validation.businessNote ?? "Store Operations Staff",
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now
    };
    const driveArchive = await this.archiveProfileToDrive(newRecord);
    records.push(newRecord);
    await this.persistRecords(records);
    const account = toPublicProfile(newRecord);
    const token = issueSessionToken(account);
    return { account, token, driveArchive };
  }
  async loginWithPassword(rawEmail, password) {
    const email = normalizeEmail(rawEmail);
    if (!email || typeof password !== "string" || password.length === 0) {
      const err = new Error("Email and password are required.");
      err.statusCode = 400;
      throw err;
    }
    const records = await this.loadRecords();
    const record = records.find((r) => normalizeEmail(r.email) === email);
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
        const err = new Error("Invalid Owner/Admin credentials.");
        err.statusCode = 401;
        throw err;
      }
      record.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
      record.updatedAt = record.lastLoginAt;
      await this.persistRecords(records);
      const account2 = toPublicProfile(record);
      return { account: account2, token: issueSessionToken(account2) };
    }
    if (!record || !record.passwordSalt || !record.passwordHash) {
      const err = new Error("Invalid email or password.");
      err.statusCode = 401;
      throw err;
    }
    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      const err = new Error("Invalid email or password.");
      err.statusCode = 401;
      throw err;
    }
    if (record.status === "suspended") {
      const err = new Error(
        "This account has been suspended by the Owner/Admin. Contact reynaldijulian05@gmail.com for assistance."
      );
      err.statusCode = 403;
      throw err;
    }
    record.lastLoginAt = (/* @__PURE__ */ new Date()).toISOString();
    record.updatedAt = record.lastLoginAt;
    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account) };
  }
  /**
   * Verifies a Firebase Auth ID token directly against Firebase Identity Toolkit,
   * enforces strict sole-owner check (emailVerified && email === reynaldijulian05@gmail.com),
   * upserts the account profile, and archives the sanitized profile into Google Drive Accounts/.
   */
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
        const err = new Error(
          "This account has been suspended by the Owner/Admin."
        );
        err.statusCode = 403;
        throw err;
      }
      record.displayName = fbUser.displayName?.trim() || record.displayName;
      record.role = isVerifiedOwner ? "owner" : "user";
      record.lastLoginAt = now;
      record.updatedAt = now;
    } else {
      record = {
        uid: fbUser.localId,
        email,
        displayName: fbUser.displayName?.trim() || email.split("@")[0],
        role: isVerifiedOwner ? "owner" : "user",
        status: "active",
        authProvider: "google",
        assignedStoreIds: ["*"],
        businessNote: isVerifiedOwner ? "Sole Owner / Admin Account" : "Google Store User",
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now
      };
      records.push(record);
    }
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
  /**
   * Self-service profile update for the currently authenticated Owner/Admin or Store User.
   * Updates displayName, mobile/WhatsApp number, contactEmail, businessNote, and (for password-based Store Users)
   * login email after confirming current password. Automatically re-archives sanitized profile to Drive Accounts/.
   */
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
  /**
   * Self-service password change (or initial password setup for Google-authenticated accounts).
   * Verifies current password when an existing password hash or OWNER_ADMIN_PASSWORD is set.
   */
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
      if (Array.isArray(patch.assignedStoreIds)) {
        const cleaned = patch.assignedStoreIds.filter((id) => typeof id === "string" && id.trim().length > 0).map((id) => id.trim().slice(0, 40)).slice(0, 25);
        record.assignedStoreIds = cleaned;
      }
      record.role = "user";
    } else {
      record.role = "owner";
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
import fs4 from "node:fs/promises";
import path4 from "node:path";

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
var NOTIFICATIONS_DIR = path4.resolve(process.cwd(), "data", "notifications");
var DIGEST_LOG_FILE = path4.join(NOTIFICATIONS_DIR, "low-stock-digests.json");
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
    const raw = await fs4.readFile(DIGEST_LOG_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
async function writeStoredDigestLogs(logs) {
  await fs4.mkdir(NOTIFICATIONS_DIR, { recursive: true });
  await fs4.writeFile(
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

// server/geminiUsageTracker.ts
import fs5 from "node:fs/promises";
import path5 from "node:path";
var TELEMETRY_DIR = path5.resolve(process.cwd(), "data", "telemetry");
var USAGE_FILE_PATH = path5.join(TELEMETRY_DIR, "gemini-usage.json");
function buildInitialSeedSnapshot(dateKey) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  return {
    dateKey,
    updatedAt: nowIso,
    quotaConfig: { ...DEFAULT_GEMINI_QUOTA_CONFIG },
    stores: {
      bot1: {
        storeId: "bot1",
        storeName: "Nusantara Gadget Store",
        requestCount: 142,
        promptTokens: 84600,
        outputTokens: 31850,
        totalTokens: 116450,
        byModel: {
          "gemini-4-hydrogen": { requests: 118, tokens: 82100 },
          "gemini-4-neon": { requests: 18, tokens: 24950 },
          "gemini-4-carbon": { requests: 6, tokens: 9400 }
        },
        byEndpoint: { chat: 124, media: 18, advisor: 0 },
        lastModelUsed: "gemini-4-hydrogen",
        lastRequestAt: nowIso
      },
      bot2: {
        storeId: "bot2",
        storeName: "Kilat TopUp Digital",
        requestCount: 238,
        promptTokens: 148200,
        outputTokens: 54100,
        totalTokens: 202300,
        byModel: {
          "gemini-4-hydrogen": { requests: 196, tokens: 158700 },
          "gemini-3.1-flash-lite": { requests: 34, tokens: 28400 },
          "gemini-4-neon": { requests: 8, tokens: 15200 }
        },
        byEndpoint: { chat: 230, media: 8, advisor: 0 },
        lastModelUsed: "gemini-4-hydrogen",
        lastRequestAt: nowIso
      },
      bot3: {
        storeId: "bot3",
        storeName: "Maju Jaya Bakery & Hampers",
        requestCount: 47,
        promptTokens: 24900,
        outputTokens: 10420,
        totalTokens: 35320,
        byModel: {
          "gemini-4-hydrogen": { requests: 41, tokens: 27120 },
          "gemini-4-neon": { requests: 6, tokens: 8200 }
        },
        byEndpoint: { chat: 41, media: 6, advisor: 0 },
        lastModelUsed: "gemini-4-neon",
        lastRequestAt: nowIso
      }
    }
  };
}
var GeminiUsageTracker = class {
  constructor() {
    this.snapshot = null;
    this.writeQueue = Promise.resolve();
  }
  async loadOrInit() {
    const todayKey = getUtcDateKey();
    if (this.snapshot) {
      if (this.snapshot.dateKey !== todayKey) {
        this.snapshot = createEmptyUsageSnapshot(todayKey, this.snapshot.quotaConfig);
        this.queuePersist(this.snapshot);
      }
      return this.snapshot;
    }
    try {
      const raw = await fs5.readFile(USAGE_FILE_PATH, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && typeof parsed.dateKey === "string") {
        const safeQuota = sanitizeQuotaConfig(parsed.quotaConfig ?? DEFAULT_GEMINI_QUOTA_CONFIG);
        if (parsed.dateKey === todayKey) {
          this.snapshot = {
            dateKey: parsed.dateKey,
            updatedAt: parsed.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
            quotaConfig: safeQuota,
            stores: parsed.stores && typeof parsed.stores === "object" ? parsed.stores : {}
          };
        } else {
          this.snapshot = createEmptyUsageSnapshot(todayKey, safeQuota);
          this.queuePersist(this.snapshot);
        }
        return this.snapshot;
      }
    } catch {
    }
    this.snapshot = buildInitialSeedSnapshot(todayKey);
    this.queuePersist(this.snapshot);
    return this.snapshot;
  }
  queuePersist(next) {
    const serialized = JSON.stringify(next, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await fs5.mkdir(TELEMETRY_DIR, { recursive: true });
      await fs5.writeFile(USAGE_FILE_PATH, serialized, "utf8");
    }).catch(() => {
    });
  }
  async getSnapshot() {
    return this.loadOrInit();
  }
  async recordUsage(event) {
    const current = await this.loadOrInit();
    const next = recordGeminiUsageEvent(current, event);
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }
  async updateQuotaConfig(patch) {
    const current = await this.loadOrInit();
    const next = {
      ...current,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      quotaConfig: sanitizeQuotaConfig(patch, current.quotaConfig)
    };
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }
  async resetDailyCounters() {
    const current = await this.loadOrInit();
    const next = createEmptyUsageSnapshot(getUtcDateKey(), current.quotaConfig);
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }
};
var geminiUsageTracker = new GeminiUsageTracker();

// server/dailyBackupScheduler.ts
import crypto4 from "node:crypto";
import fs6 from "node:fs/promises";
import path6 from "node:path";

// src/utils/dailyBackupLogic.ts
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
    const runId = `bkp-run-${dateKey}-${crypto4.randomBytes(3).toString("hex")}`;
    const sourceStores = Array.isArray(options.storesSnapshot) && options.storesSnapshot.length > 0 ? options.storesSnapshot.filter((s) => isValidStoreId(s.id)).slice(0, 50) : INITIAL_STORES;
    const sourceOrders = Array.isArray(options.ordersSnapshot) && options.ordersSnapshot.length > 0 ? options.ordersSnapshot : INITIAL_ORDERS;
    const sourceArchiveFiles = Array.isArray(options.archiveFilesSnapshot) && options.archiveFilesSnapshot.length > 0 ? options.archiveFilesSnapshot : INITIAL_DRIVE_ARCHIVE;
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
var ALLOWED_MEDIA_MIME_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);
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
  app.post("/api/auth/register", async (req, res) => {
    if (!enforceRateLimit(registerLimiter, `reg:${getClientIp(req)}`, res)) return;
    try {
      const { email, displayName, password, whatsapp, businessNote } = req.body;
      const result = await accountAuthService.registerPublicUser({
        email: typeof email === "string" ? email : "",
        displayName: typeof displayName === "string" ? displayName : "",
        password: typeof password === "string" ? password : "",
        whatsapp: typeof whatsapp === "string" ? whatsapp : void 0,
        businessNote: typeof businessNote === "string" ? businessNote : void 0
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 400).json({ error: err.message || "Registration failed." });
    }
  });
  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body ?? {};
    const emailKey = typeof email === "string" ? email.trim().toLowerCase().slice(0, 120) : "";
    if (!enforceRateLimit(loginLimiter, `login:${getClientIp(req)}:${emailKey}`, res)) return;
    try {
      const result = await accountAuthService.loginWithPassword(
        typeof email === "string" ? email : "",
        typeof password === "string" ? password : ""
      );
      res.json(result);
    } catch (error) {
      const err = error;
      res.status(err.statusCode ?? 401).json({ error: err.message || "Login failed." });
    }
  });
  app.post("/api/auth/firebase-session", async (req, res) => {
    if (!enforceRateLimit(firebaseSessionLimiter, `fb:${getClientIp(req)}`, res)) return;
    try {
      const { idToken, userRootFolderIds } = req.body;
      const result = await accountAuthService.verifyFirebaseSession({
        idToken: typeof idToken === "string" ? idToken : "",
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds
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
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    const accounts = await accountAuthService.listAllAccounts();
    res.json({ accounts });
  });
  app.patch("/api/accounts/:uid", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { status, assignedStoreIds, displayName, whatsapp, businessNote, userRootFolderIds } = req.body;
      const result = await accountAuthService.updateAccountByOwner(
        req.params.uid,
        { status, assignedStoreIds, displayName, whatsapp, businessNote },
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
  app.post("/api/chat", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `chat:${auth.account.uid}`, res)) return;
    try {
      const { store, history, message, model, enableHighThinking } = req.body;
      if (!store || typeof store.storeName !== "string") {
        res.status(400).json({ error: "Valid store configuration is required." });
        return;
      }
      if (auth.account.role !== "owner" && typeof store.id === "string" && !auth.account.assignedStoreIds.includes("*") && !auth.account.assignedStoreIds.includes(store.id)) {
        res.status(403).json({ error: "You do not have access to simulate this store." });
        return;
      }
      if (!message || typeof message !== "string" || message.trim().length === 0) {
        res.status(400).json({ error: "Message text is required." });
        return;
      }
      const result = await runStoreChat({
        store,
        history: Array.isArray(history) ? history : [],
        message: message.trim().slice(0, 4e3),
        model: model ?? "gemini-4-hydrogen",
        enableHighThinking: Boolean(enableHighThinking)
      });
      const trackedStoreId = typeof store.id === "string" && isValidStoreId(store.id) ? store.id : "fleet";
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName: store.storeName.slice(0, 120),
        model: result.modelUsed,
        endpoint: "chat",
        usage: result.usage
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gemini chat request failed.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/analyze-media", async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `media:${auth.account.uid}`, res)) return;
    try {
      const { base64Data, mimeType, prompt, storeId, storeName, mediaKind } = req.body;
      if (!base64Data || typeof base64Data !== "string") {
        res.status(400).json({ error: "Base64 media payload is required." });
        return;
      }
      const normalizedMime = typeof mimeType === "string" ? mimeType.trim().toLowerCase() : "";
      if (!ALLOWED_MEDIA_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: "Only JPEG, PNG, WebP, GIF, MP4, WebM, and QuickTime media types are supported."
        });
        return;
      }
      const safeStoreName = typeof storeName === "string" && storeName.trim() ? storeName.trim().slice(0, 120) : "TSNChatbot Store";
      const result = await analyzeMediaWithNeon({
        base64Data,
        mimeType: normalizedMime,
        prompt: typeof prompt === "string" ? prompt.slice(0, 1500) : "",
        storeName: safeStoreName,
        mediaKind: mediaKind === "video" || normalizedMime.startsWith("video/") ? "video" : "image"
      });
      const trackedStoreId = typeof storeId === "string" && isValidStoreId(storeId) ? storeId : "fleet";
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName: safeStoreName,
        model: result.modelUsed,
        endpoint: "media",
        usage: result.usage
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gemini 4 Neon media analysis failed.";
      res.status(500).json({ error: message });
    }
  });
  app.post("/api/advisor", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `advisor:${auth.account.uid}`, res)) return;
    try {
      const { question, storeSummary, storeId, storeName } = req.body;
      if (!question || typeof question !== "string" || !question.trim()) {
        res.status(400).json({ error: "Question is required for the architecture advisor." });
        return;
      }
      const result = await runHighThinkingAdvisor({
        question: question.trim().slice(0, 3e3),
        storeSummary: typeof storeSummary === "string" ? storeSummary.slice(0, 4e3) : ""
      });
      const trackedStoreId = typeof storeId === "string" && isValidStoreId(storeId) ? storeId : "bot1";
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName: typeof storeName === "string" && storeName.trim() ? storeName.trim().slice(0, 120) : "Fleet Architecture Advisor",
        model: result.modelUsed,
        endpoint: "advisor",
        usage: result.usage
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gemini 4 Carbon advisor request failed.";
      res.status(500).json({ error: message });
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
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { storeId } = req.params;
      if (!isValidStoreId(storeId)) {
        res.status(400).json({ error: "Invalid store identifier." });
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
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: "Invalid store identifier." });
      return;
    }
    res.json(getTokenVaultStatus(req.params.storeId));
  });
  app.post("/api/bots/ping", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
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
      const { webhookUrl, payload } = req.body;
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
  app.get("/api/telemetry/gemini-usage", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const snapshot = await geminiUsageTracker.getSnapshot();
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: "Unable to load Gemini AI usage telemetry." });
    }
  });
  app.patch("/api/telemetry/gemini-usage/quotas", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { dailyTokenLimitPerStore, dailyRequestLimitPerStore, warningThresholdPct } = req.body ?? {};
      const snapshot = await geminiUsageTracker.updateQuotaConfig({
        dailyTokenLimitPerStore,
        dailyRequestLimitPerStore,
        warningThresholdPct
      });
      res.json(snapshot);
    } catch {
      res.status(400).json({ error: "Unable to update Gemini usage quotas." });
    }
  });
  app.post("/api/telemetry/gemini-usage/reset", async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const snapshot = await geminiUsageTracker.resetDailyCounters();
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: "Unable to reset daily Gemini usage counters." });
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
