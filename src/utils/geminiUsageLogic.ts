import type {
  GeminiDailyUsageSnapshot,
  GeminiModelChoice,
  GeminiQuotaHealthStatus,
  GeminiStoreDailyUsage,
  GeminiTokenUsageMetrics,
  GeminiUsageEndpointKind,
  GeminiUsageQuotaConfig,
  StoreBot,
} from '../types';

export const DEFAULT_GEMINI_QUOTA_CONFIG: GeminiUsageQuotaConfig = {
  dailyTokenLimitPerStore: 250_000,
  dailyRequestLimitPerStore: 500,
  warningThresholdPct: 75,
};

export interface GeminiUsageEventInput {
  storeId: string;
  storeName: string;
  model: GeminiModelChoice;
  endpoint: GeminiUsageEndpointKind;
  usage: GeminiTokenUsageMetrics;
  timestamp?: string;
}

export interface GeminiStoreUsageRow {
  storeId: string;
  storeName: string;
  requestCount: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokenQuotaPct: number;
  requestQuotaPct: number;
  peakUtilizationPct: number;
  quotaStatus: GeminiQuotaHealthStatus;
  topModel: string;
  lastModelUsed?: GeminiModelChoice;
  lastRequestAt?: string;
  byModel: Record<string, { requests: number; tokens: number }>;
  byEndpoint: Record<GeminiUsageEndpointKind, number>;
}

export interface FleetGeminiUsageSummary {
  dateKey: string;
  totalRequestsToday: number;
  totalPromptTokensToday: number;
  totalOutputTokensToday: number;
  totalTokensToday: number;
  fleetTokenQuotaTotal: number;
  fleetTokenUtilizationPct: number;
  warningStoresCount: number;
  exceededStoresCount: number;
  peakStore: { storeId: string; storeName: string; totalTokens: number } | null;
  rows: GeminiStoreUsageRow[];
}

export function getUtcDateKey(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Computes safe non-negative token counts from SDK usageMetadata or estimates
 * tokens (~4 chars/token) when an upstream response omits usageMetadata.
 */
export function normalizeTokenUsage(
  rawMetadata:
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      }
    | undefined
    | null,
  fallbackInputChars: number,
  fallbackOutputChars: number
): GeminiTokenUsageMetrics {
  const promptFromApi =
    typeof rawMetadata?.promptTokenCount === 'number' &&
    Number.isFinite(rawMetadata.promptTokenCount) &&
    rawMetadata.promptTokenCount >= 0
      ? Math.round(rawMetadata.promptTokenCount)
      : null;

  const outputFromApi =
    typeof rawMetadata?.candidatesTokenCount === 'number' &&
    Number.isFinite(rawMetadata.candidatesTokenCount) &&
    rawMetadata.candidatesTokenCount >= 0
      ? Math.round(rawMetadata.candidatesTokenCount)
      : null;

  const totalFromApi =
    typeof rawMetadata?.totalTokenCount === 'number' &&
    Number.isFinite(rawMetadata.totalTokenCount) &&
    rawMetadata.totalTokenCount >= 0
      ? Math.round(rawMetadata.totalTokenCount)
      : null;

  if (promptFromApi !== null || outputFromApi !== null || totalFromApi !== null) {
    const promptTokens = promptFromApi ?? 0;
    const outputTokens =
      outputFromApi ?? (totalFromApi !== null ? Math.max(0, totalFromApi - promptTokens) : 0);
    const totalTokens =
      totalFromApi !== null
        ? Math.max(totalFromApi, promptTokens + outputTokens)
        : promptTokens + outputTokens;

    return {
      promptTokens,
      outputTokens,
      totalTokens,
      estimated: false,
    };
  }

  const promptTokens = Math.max(1, Math.ceil(Math.max(0, fallbackInputChars) / 4));
  const outputTokens = Math.max(1, Math.ceil(Math.max(0, fallbackOutputChars) / 4));
  return {
    promptTokens,
    outputTokens,
    totalTokens: promptTokens + outputTokens,
    estimated: true,
  };
}

export function sanitizeQuotaConfig(
  input: Partial<GeminiUsageQuotaConfig>,
  fallback: GeminiUsageQuotaConfig = DEFAULT_GEMINI_QUOTA_CONFIG
): GeminiUsageQuotaConfig {
  const clamp = (val: unknown, min: number, max: number, def: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return def;
    return Math.min(max, Math.max(min, Math.round(val)));
  };

  return {
    dailyTokenLimitPerStore: clamp(
      input.dailyTokenLimitPerStore,
      10_000,
      50_000_000,
      fallback.dailyTokenLimitPerStore
    ),
    dailyRequestLimitPerStore: clamp(
      input.dailyRequestLimitPerStore,
      10,
      100_000,
      fallback.dailyRequestLimitPerStore
    ),
    warningThresholdPct: clamp(
      input.warningThresholdPct,
      50,
      95,
      fallback.warningThresholdPct
    ),
  };
}

export function evaluateQuotaStatus(
  tokenPct: number,
  requestPct: number,
  warningThresholdPct: number = DEFAULT_GEMINI_QUOTA_CONFIG.warningThresholdPct
): GeminiQuotaHealthStatus {
  const peak = Math.max(tokenPct, requestPct);
  if (peak >= 100) return 'exceeded';
  if (peak >= warningThresholdPct) return 'warning';
  return 'healthy';
}

export function createEmptyStoreDailyUsage(
  storeId: string,
  storeName: string
): GeminiStoreDailyUsage {
  return {
    storeId,
    storeName,
    requestCount: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    byModel: {},
    byEndpoint: { chat: 0, media: 0, advisor: 0 },
  };
}

export function createEmptyUsageSnapshot(
  dateKey: string = getUtcDateKey(),
  quotaConfig: GeminiUsageQuotaConfig = DEFAULT_GEMINI_QUOTA_CONFIG
): GeminiDailyUsageSnapshot {
  return {
    dateKey,
    updatedAt: new Date().toISOString(),
    quotaConfig: sanitizeQuotaConfig(quotaConfig),
    stores: {},
  };
}

/**
 * Pure reducer that applies a single completed Gemini API call to a daily snapshot,
 * rolling over automatically if the event falls on a newer UTC date.
 */
export function recordGeminiUsageEvent(
  snapshot: GeminiDailyUsageSnapshot,
  event: GeminiUsageEventInput
): GeminiDailyUsageSnapshot {
  const timestamp = event.timestamp ?? new Date().toISOString();
  const eventDateKey = getUtcDateKey(new Date(timestamp));

  const baseSnapshot =
    snapshot.dateKey === eventDateKey
      ? snapshot
      : createEmptyUsageSnapshot(eventDateKey, snapshot.quotaConfig);

  const safeStoreId = event.storeId.trim() || 'fleet';
  const safeStoreName = event.storeName.trim() || safeStoreId;
  const existing =
    baseSnapshot.stores[safeStoreId] ?? createEmptyStoreDailyUsage(safeStoreId, safeStoreName);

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
      tokens: prevModelStats.tokens + totalInc,
    },
  };

  const nextByEndpoint: Record<GeminiUsageEndpointKind, number> = {
    chat: existing.byEndpoint.chat + (event.endpoint === 'chat' ? 1 : 0),
    media: existing.byEndpoint.media + (event.endpoint === 'media' ? 1 : 0),
    advisor: existing.byEndpoint.advisor + (event.endpoint === 'advisor' ? 1 : 0),
  };

  const updatedStore: GeminiStoreDailyUsage = {
    ...existing,
    storeName: safeStoreName,
    requestCount: existing.requestCount + 1,
    promptTokens: existing.promptTokens + promptInc,
    outputTokens: existing.outputTokens + outputInc,
    totalTokens: existing.totalTokens + totalInc,
    byModel: nextByModel,
    byEndpoint: nextByEndpoint,
    lastModelUsed: event.model,
    lastRequestAt: timestamp,
  };

  return {
    ...baseSnapshot,
    updatedAt: timestamp,
    stores: {
      ...baseSnapshot.stores,
      [safeStoreId]: updatedStore,
    },
  };
}

/**
 * Merges registered fleet stores with the server usage snapshot so every store bot
 * appears in the Main Station counter table (even with 0 requests today).
 */
export function summarizeFleetGeminiUsage(
  stores: Pick<StoreBot, 'id' | 'storeName'>[],
  snapshot: GeminiDailyUsageSnapshot
): FleetGeminiUsageSummary {
  const quota = sanitizeQuotaConfig(snapshot.quotaConfig);
  const storeMap = new Map<string, GeminiStoreDailyUsage>();

  for (const store of stores) {
    const tracked = snapshot.stores[store.id];
    storeMap.set(
      store.id,
      tracked
        ? { ...tracked, storeName: store.storeName }
        : createEmptyStoreDailyUsage(store.id, store.storeName)
    );
  }

  for (const [id, tracked] of Object.entries(snapshot.stores)) {
    if (!storeMap.has(id)) {
      storeMap.set(id, tracked);
    }
  }

  const rows: GeminiStoreUsageRow[] = Array.from(storeMap.values()).map((entry) => {
    const tokenQuotaPct =
      quota.dailyTokenLimitPerStore > 0
        ? Math.round((entry.totalTokens / quota.dailyTokenLimitPerStore) * 1000) / 10
        : 0;
    const requestQuotaPct =
      quota.dailyRequestLimitPerStore > 0
        ? Math.round((entry.requestCount / quota.dailyRequestLimitPerStore) * 1000) / 10
        : 0;
    const peakUtilizationPct = Math.max(tokenQuotaPct, requestQuotaPct);
    const quotaStatus = evaluateQuotaStatus(
      tokenQuotaPct,
      requestQuotaPct,
      quota.warningThresholdPct
    );

    let topModel = entry.lastModelUsed ?? '—';
    let highestModelTokens = -1;
    for (const [modelName, stats] of Object.entries(entry.byModel)) {
      if (stats.tokens > highestModelTokens) {
        highestModelTokens = stats.tokens;
        topModel = modelName;
      }
    }

    return {
      storeId: entry.storeId,
      storeName: entry.storeName,
      requestCount: entry.requestCount,
      promptTokens: entry.promptTokens,
      outputTokens: entry.outputTokens,
      totalTokens: entry.totalTokens,
      tokenQuotaPct,
      requestQuotaPct,
      peakUtilizationPct,
      quotaStatus,
      topModel,
      lastModelUsed: entry.lastModelUsed,
      lastRequestAt: entry.lastRequestAt,
      byModel: entry.byModel,
      byEndpoint: entry.byEndpoint,
    };
  });

  // Sort by highest token consumption first, then storeId
  rows.sort((a, b) => b.totalTokens - a.totalTokens || a.storeId.localeCompare(b.storeId));

  let totalRequestsToday = 0;
  let totalPromptTokensToday = 0;
  let totalOutputTokensToday = 0;
  let totalTokensToday = 0;
  let warningStoresCount = 0;
  let exceededStoresCount = 0;

  for (const row of rows) {
    totalRequestsToday += row.requestCount;
    totalPromptTokensToday += row.promptTokens;
    totalOutputTokensToday += row.outputTokens;
    totalTokensToday += row.totalTokens;
    if (row.quotaStatus === 'warning') warningStoresCount += 1;
    if (row.quotaStatus === 'exceeded') exceededStoresCount += 1;
  }

  const fleetTokenQuotaTotal = Math.max(1, rows.length) * quota.dailyTokenLimitPerStore;
  const fleetTokenUtilizationPct =
    Math.round((totalTokensToday / fleetTokenQuotaTotal) * 1000) / 10;

  const peakRow = rows.find((r) => r.totalTokens > 0) ?? null;

  return {
    dateKey: snapshot.dateKey,
    totalRequestsToday,
    totalPromptTokensToday,
    totalOutputTokensToday,
    totalTokensToday,
    fleetTokenQuotaTotal,
    fleetTokenUtilizationPct,
    warningStoresCount,
    exceededStoresCount,
    peakStore: peakRow
      ? {
          storeId: peakRow.storeId,
          storeName: peakRow.storeName,
          totalTokens: peakRow.totalTokens,
        }
      : null,
    rows,
  };
}

export function formatCompactTokenCount(value: number): string {
  const safe = Math.max(0, Math.round(value || 0));
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(2)}M`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(1)}K`;
  }
  return safe.toLocaleString('en-US');
}
