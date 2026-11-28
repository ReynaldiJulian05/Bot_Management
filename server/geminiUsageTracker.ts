import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  GeminiDailyUsageSnapshot,
  GeminiUsageQuotaConfig,
} from '../src/types';
import {
  DEFAULT_GEMINI_QUOTA_CONFIG,
  createEmptyUsageSnapshot,
  getUtcDateKey,
  recordGeminiUsageEvent,
  sanitizeQuotaConfig,
  type GeminiUsageEventInput,
} from '../src/utils/geminiUsageLogic';

const TELEMETRY_DIR = path.resolve(process.cwd(), 'data', 'telemetry');
const USAGE_FILE_PATH = path.join(TELEMETRY_DIR, 'gemini-usage.json');

function buildInitialSeedSnapshot(dateKey: string): GeminiDailyUsageSnapshot {
  const nowIso = new Date().toISOString();
  return {
    dateKey,
    updatedAt: nowIso,
    quotaConfig: { ...DEFAULT_GEMINI_QUOTA_CONFIG },
    stores: {
      bot1: {
        storeId: 'bot1',
        storeName: 'Nusantara Android Center',
        requestCount: 142,
        promptTokens: 84_600,
        outputTokens: 31_850,
        totalTokens: 116_450,
        byModel: {
          'gemini-4-hydrogen': { requests: 118, tokens: 82_100 },
          'gemini-4-neon': { requests: 18, tokens: 24_950 },
          'gemini-4-carbon': { requests: 6, tokens: 9_400 },
        },
        byEndpoint: { chat: 124, media: 18, advisor: 0 },
        lastModelUsed: 'gemini-4-hydrogen',
        lastRequestAt: nowIso,
      },
      bot2: {
        storeId: 'bot2',
        storeName: 'Kilat Pulsa & PPOB',
        requestCount: 238,
        promptTokens: 148_200,
        outputTokens: 54_100,
        totalTokens: 202_300,
        byModel: {
          'gemini-4-hydrogen': { requests: 196, tokens: 158_700 },
          'gemini-3.1-flash-lite': { requests: 34, tokens: 28_400 },
          'gemini-4-neon': { requests: 8, tokens: 15_200 },
        },
        byEndpoint: { chat: 230, media: 8, advisor: 0 },
        lastModelUsed: 'gemini-4-hydrogen',
        lastRequestAt: nowIso,
      },
      bot3: {
        storeId: 'bot3',
        storeName: 'Apex Rank Boost Studio',
        requestCount: 47,
        promptTokens: 24_900,
        outputTokens: 10_420,
        totalTokens: 35_320,
        byModel: {
          'gemini-4-hydrogen': { requests: 41, tokens: 27_120 },
          'gemini-4-neon': { requests: 6, tokens: 8_200 },
        },
        byEndpoint: { chat: 41, media: 6, advisor: 0 },
        lastModelUsed: 'gemini-4-neon',
        lastRequestAt: nowIso,
      },
    },
  };
}

class GeminiUsageTracker {
  private snapshot: GeminiDailyUsageSnapshot | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  private async loadOrInit(): Promise<GeminiDailyUsageSnapshot> {
    const todayKey = getUtcDateKey();

    if (this.snapshot) {
      if (this.snapshot.dateKey !== todayKey) {
        this.snapshot = createEmptyUsageSnapshot(todayKey, this.snapshot.quotaConfig);
        this.queuePersist(this.snapshot);
      }
      return this.snapshot;
    }

    try {
      const raw = await fs.readFile(USAGE_FILE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as GeminiDailyUsageSnapshot;
      if (parsed && typeof parsed === 'object' && typeof parsed.dateKey === 'string') {
        const safeQuota = sanitizeQuotaConfig(parsed.quotaConfig ?? DEFAULT_GEMINI_QUOTA_CONFIG);
        if (parsed.dateKey === todayKey) {
          this.snapshot = {
            dateKey: parsed.dateKey,
            updatedAt: parsed.updatedAt || new Date().toISOString(),
            quotaConfig: safeQuota,
            stores: parsed.stores && typeof parsed.stores === 'object' ? parsed.stores : {},
          };
        } else {
          this.snapshot = createEmptyUsageSnapshot(todayKey, safeQuota);
          this.queuePersist(this.snapshot);
        }
        return this.snapshot;
      }
    } catch {
      // First run or unreadable file: initialize clean daily baseline
    }

    this.snapshot = buildInitialSeedSnapshot(todayKey);
    this.queuePersist(this.snapshot);
    return this.snapshot;
  }

  private queuePersist(next: GeminiDailyUsageSnapshot): void {
    const serialized = JSON.stringify(next, null, 2);
    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.mkdir(TELEMETRY_DIR, { recursive: true });
        await fs.writeFile(USAGE_FILE_PATH, serialized, 'utf8');
      })
      .catch(() => {
        // Keep in-memory telemetry running even if filesystem is read-only
      });
  }

  public async getSnapshot(): Promise<GeminiDailyUsageSnapshot> {
    return this.loadOrInit();
  }

  public async recordUsage(event: GeminiUsageEventInput): Promise<GeminiDailyUsageSnapshot> {
    const current = await this.loadOrInit();
    const next = recordGeminiUsageEvent(current, event);
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }

  public async updateQuotaConfig(
    patch: Partial<GeminiUsageQuotaConfig>
  ): Promise<GeminiDailyUsageSnapshot> {
    const current = await this.loadOrInit();
    const next: GeminiDailyUsageSnapshot = {
      ...current,
      updatedAt: new Date().toISOString(),
      quotaConfig: sanitizeQuotaConfig(patch, current.quotaConfig),
    };
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }

  public async resetDailyCounters(): Promise<GeminiDailyUsageSnapshot> {
    const current = await this.loadOrInit();
    const next = createEmptyUsageSnapshot(getUtcDateKey(), current.quotaConfig);
    this.snapshot = next;
    this.queuePersist(next);
    return next;
  }
}

export const geminiUsageTracker = new GeminiUsageTracker();
