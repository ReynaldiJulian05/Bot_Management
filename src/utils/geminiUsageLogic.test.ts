import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GEMINI_QUOTA_CONFIG,
  createEmptyUsageSnapshot,
  evaluateQuotaStatus,
  formatCompactTokenCount,
  getUtcDateKey,
  normalizeTokenUsage,
  recordGeminiUsageEvent,
  sanitizeQuotaConfig,
  summarizeFleetGeminiUsage,
} from './geminiUsageLogic';

test('getUtcDateKey formats UTC YYYY-MM-DD consistently', () => {
  assert.equal(getUtcDateKey(new Date('2026-11-28T23:55:00.000Z')), '2026-11-28');
  assert.equal(getUtcDateKey(new Date('2026-01-05T00:01:00.000Z')), '2026-01-05');
});

test('normalizeTokenUsage uses exact SDK metadata when present and estimates cleanly when absent', () => {
  const exact = normalizeTokenUsage(
    { promptTokenCount: 420, candidatesTokenCount: 185, totalTokenCount: 605 },
    100,
    100
  );
  assert.deepEqual(exact, {
    promptTokens: 420,
    outputTokens: 185,
    totalTokens: 605,
    estimated: false,
  });

  const estimated = normalizeTokenUsage(undefined, 800, 400);
  assert.equal(estimated.promptTokens, 200);
  assert.equal(estimated.outputTokens, 100);
  assert.equal(estimated.totalTokens, 300);
  assert.equal(estimated.estimated, true);
});

test('recordGeminiUsageEvent accumulates per-store requests, tokens, models, and rolls over on new UTC day', () => {
  let snap = createEmptyUsageSnapshot('2026-11-28', DEFAULT_GEMINI_QUOTA_CONFIG);

  snap = recordGeminiUsageEvent(snap, {
    storeId: 'bot1',
    storeName: 'Nusantara Gadget Store',
    model: 'gemini-4-hydrogen',
    endpoint: 'chat',
    usage: { promptTokens: 500, outputTokens: 250, totalTokens: 750 },
    timestamp: '2026-11-28T08:00:00.000Z',
  });

  snap = recordGeminiUsageEvent(snap, {
    storeId: 'bot1',
    storeName: 'Nusantara Gadget Store',
    model: 'gemini-4-neon',
    endpoint: 'media',
    usage: { promptTokens: 1200, outputTokens: 300, totalTokens: 1500 },
    timestamp: '2026-11-28T08:05:00.000Z',
  });

  assert.equal(snap.stores.bot1.requestCount, 2);
  assert.equal(snap.stores.bot1.promptTokens, 1700);
  assert.equal(snap.stores.bot1.outputTokens, 550);
  assert.equal(snap.stores.bot1.totalTokens, 2250);
  assert.equal(snap.stores.bot1.byEndpoint.chat, 1);
  assert.equal(snap.stores.bot1.byEndpoint.media, 1);
  assert.equal(snap.stores.bot1.byModel['gemini-4-neon'].tokens, 1500);

  // Next UTC day resets counters cleanly while preserving quota config
  snap = recordGeminiUsageEvent(snap, {
    storeId: 'bot2',
    storeName: 'Kilat TopUp Digital',
    model: 'gemini-4-hydrogen',
    endpoint: 'chat',
    usage: { promptTokens: 300, outputTokens: 150, totalTokens: 450 },
    timestamp: '2026-11-29T00:01:00.000Z',
  });

  assert.equal(snap.dateKey, '2026-11-29');
  assert.equal(snap.stores.bot1, undefined);
  assert.equal(snap.stores.bot2.requestCount, 1);
  assert.equal(snap.stores.bot2.totalTokens, 450);
});

test('summarizeFleetGeminiUsage ranks stores, computes quota statuses, and includes idle stores', () => {
  let snap = createEmptyUsageSnapshot('2026-11-28', {
    dailyTokenLimitPerStore: 100_000,
    dailyRequestLimitPerStore: 100,
    warningThresholdPct: 75,
  });

  snap = recordGeminiUsageEvent(snap, {
    storeId: 'bot1',
    storeName: 'Nusantara Gadget Store',
    model: 'gemini-4-hydrogen',
    endpoint: 'chat',
    usage: { promptTokens: 60_000, outputTokens: 20_000, totalTokens: 80_000 },
    timestamp: '2026-11-28T10:00:00.000Z',
  });

  snap = recordGeminiUsageEvent(snap, {
    storeId: 'bot2',
    storeName: 'Kilat TopUp Digital',
    model: 'gemini-4-carbon',
    endpoint: 'chat',
    usage: { promptTokens: 70_000, outputTokens: 40_000, totalTokens: 110_000 },
    timestamp: '2026-11-28T10:05:00.000Z',
  });

  const summary = summarizeFleetGeminiUsage(
    [
      { id: 'bot1', storeName: 'Nusantara Gadget Store' },
      { id: 'bot2', storeName: 'Kilat TopUp Digital' },
      { id: 'bot3', storeName: 'Maju Jaya Bakery' },
    ],
    snap
  );

  assert.equal(summary.totalRequestsToday, 2);
  assert.equal(summary.totalTokensToday, 190_000);
  assert.equal(summary.warningStoresCount, 1);
  assert.equal(summary.exceededStoresCount, 1);
  assert.equal(summary.peakStore?.storeId, 'bot2');
  assert.equal(summary.rows.length, 3);
  assert.equal(summary.rows[0].storeId, 'bot2');
  assert.equal(summary.rows[0].quotaStatus, 'exceeded');
  assert.equal(summary.rows[1].storeId, 'bot1');
  assert.equal(summary.rows[1].quotaStatus, 'warning');
  assert.equal(summary.rows[2].storeId, 'bot3');
  assert.equal(summary.rows[2].quotaStatus, 'healthy');
  assert.equal(summary.rows[2].totalTokens, 0);
});

test('evaluateQuotaStatus, sanitizeQuotaConfig, and formatCompactTokenCount handle boundaries', () => {
  assert.equal(evaluateQuotaStatus(50, 20, 75), 'healthy');
  assert.equal(evaluateQuotaStatus(75, 10, 75), 'warning');
  assert.equal(evaluateQuotaStatus(10, 100, 75), 'exceeded');

  const sanitized = sanitizeQuotaConfig({
    dailyTokenLimitPerStore: 500, // clamped to 10_000 min
    dailyRequestLimitPerStore: 999_999, // clamped to 100_000 max
    warningThresholdPct: 80,
  });
  assert.equal(sanitized.dailyTokenLimitPerStore, 10_000);
  assert.equal(sanitized.dailyRequestLimitPerStore, 100_000);
  assert.equal(sanitized.warningThresholdPct, 80);

  assert.equal(formatCompactTokenCount(842), '842');
  assert.equal(formatCompactTokenCount(14_520), '14.5K');
  assert.equal(formatCompactTokenCount(1_250_000), '1.25M');
});
