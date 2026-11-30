import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_ORDERS, INITIAL_STORES } from './testFixtures';
import type { OrderRecord, StoreBot } from '../types';
import {
  applyBulkStoreStatusUpdate,
  areAllStoresSelected,
  computeGlobalFleetMetrics,
  createActivityLogEntry,
  filterActivityLogs,
  toggleStoreSelection,
} from './stationDashboardLogic';

test('computeGlobalFleetMetrics aggregates active stores, monthly orders, and cumulative revenue across all bots', () => {
  const metrics = computeGlobalFleetMetrics(INITIAL_STORES, INITIAL_ORDERS);

  const expectedOnline = INITIAL_STORES.filter((s) => s.status === 'online').length;
  const expectedOrders = INITIAL_STORES.reduce((sum, s) => sum + s.stats.ordersThisMonth, 0);

  assert.equal(metrics.totalStores, INITIAL_STORES.length);
  assert.equal(metrics.activeStores, expectedOnline);
  assert.equal(metrics.attentionStores, INITIAL_STORES.length - expectedOnline);
  assert.equal(metrics.totalMonthlyOrders, expectedOrders);

  const expectedBase = INITIAL_STORES.reduce(
    (sum, s) => sum + (s.stats.monthlyRevenueBase ?? 0),
    0
  );
  const expectedLive = INITIAL_ORDERS.reduce((sum, o) => sum + o.total, 0);
  assert.equal(metrics.cumulativeRevenue, expectedBase + expectedLive);
  assert.equal(metrics.storeBreakdown.length, INITIAL_STORES.length);

  const shareSum = metrics.storeBreakdown.reduce((sum, s) => sum + s.revenueSharePct, 0);
  assert.ok(shareSum >= 99.5 && shareSum <= 100.5, `Expected shares near 100%, got ${shareSum}`);
});

test('computeGlobalFleetMetrics ignores error orders and reflects live status transitions and newly added stores', () => {
  const errorOrder: OrderRecord = {
    ...INITIAL_ORDERS[0],
    orderId: '20261127_CUST9999_101',
    purchaseCode: 'TSN-ERR-001',
    total: 99999999,
    status: 'error',
  };
  const newStore: StoreBot = {
    ...INITIAL_STORES[0],
    id: 'bot99',
    storeName: 'Kopi Nusantara Roasters',
    status: 'online',
    stats: {
      activeChatsToday: 5,
      ordersThisMonth: 12,
      monthlyRevenueBase: 1500000,
      avgResponseMs: 220,
      uptimePct: 100,
    },
  };

  const baseline = computeGlobalFleetMetrics(INITIAL_STORES, INITIAL_ORDERS);
  const updatedStores = [
    { ...INITIAL_STORES[0], status: 'maintenance' as const },
    ...INITIAL_STORES.slice(1),
    newStore,
  ];
  const updated = computeGlobalFleetMetrics(updatedStores, [...INITIAL_ORDERS, errorOrder]);

  assert.equal(updated.totalStores, INITIAL_STORES.length + 1);
  assert.equal(updated.activeStores, baseline.activeStores);
  assert.equal(updated.attentionStores, baseline.attentionStores + 1);
  assert.equal(updated.totalMonthlyOrders, baseline.totalMonthlyOrders + 12);
  assert.equal(updated.cumulativeRevenue, baseline.cumulativeRevenue + 1500000);
});

test('createActivityLogEntry and filterActivityLogs filter accurately by category group, store, and search query', () => {
  const logs = [
    createActivityLogEntry({
      category: 'store_created',
      title: 'Store Bot Created',
      detail: 'Registered Kopi Nusantara Roasters (bot4) for owner Andi.',
      storeId: 'bot4',
      storeName: 'Kopi Nusantara Roasters',
      timestampIso: '2026-11-27T11:00:00Z',
    }),
    createActivityLogEntry({
      category: 'bot_status_changed',
      title: 'Bot Status Changed',
      detail: 'Updated Nusantara Android Center (bot1) status to Maintenance.',
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      timestampIso: '2026-11-27T11:05:00Z',
    }),
    createActivityLogEntry({
      category: 'webhook_registered',
      title: 'Webhook Registered',
      detail: 'Added Discord webhook #ops-feed for Kilat Pulsa & PPOB.',
      storeId: 'bot2',
      storeName: 'Kilat Pulsa & PPOB',
      timestampIso: '2026-11-27T11:10:00Z',
    }),
  ];

  assert.equal(filterActivityLogs(logs, { group: 'all', storeId: 'all' }).length, 3);
  assert.equal(filterActivityLogs(logs, { group: 'stores', storeId: 'all' }).length, 1);
  assert.equal(filterActivityLogs(logs, { group: 'status', storeId: 'bot1' }).length, 1);
  assert.equal(filterActivityLogs(logs, { group: 'webhooks', storeId: 'bot1' }).length, 0);
  assert.equal(
    filterActivityLogs(logs, { group: 'all', storeId: 'all', searchQuery: '#ops-feed' }).length,
    1
  );
});

test('applyBulkStoreStatusUpdate transitions all or selected stores and skips unchanged stores', () => {
  const allMaint = applyBulkStoreStatusUpdate(INITIAL_STORES, [], 'maintenance');
  assert.equal(allMaint.changedStores.length, INITIAL_STORES.length);
  assert.ok(allMaint.updatedStores.every((s) => s.status === 'maintenance'));

  const repeatMaint = applyBulkStoreStatusUpdate(allMaint.updatedStores, [], 'maintenance');
  assert.equal(repeatMaint.changedStores.length, 0);

  const partialOnline = applyBulkStoreStatusUpdate(
    allMaint.updatedStores,
    ['bot1', 'bot2'],
    'online'
  );
  assert.equal(partialOnline.changedStores.length, 2);
  assert.equal(partialOnline.updatedStores.find((s) => s.id === 'bot1')?.status, 'online');
  assert.equal(partialOnline.updatedStores.find((s) => s.id === 'bot2')?.status, 'online');
  assert.equal(partialOnline.updatedStores.find((s) => s.id === 'bot3')?.status, 'maintenance');
});

test('toggleStoreSelection and areAllStoresSelected track table checkbox selection cleanly', () => {
  let selected: string[] = [];
  selected = toggleStoreSelection(selected, 'bot1');
  assert.deepEqual(selected, ['bot1']);
  assert.equal(areAllStoresSelected(selected, ['bot1', 'bot2']), false);

  selected = toggleStoreSelection(selected, 'bot2');
  assert.equal(areAllStoresSelected(selected, ['bot1', 'bot2']), true);

  selected = toggleStoreSelection(selected, 'bot1');
  assert.deepEqual(selected, ['bot2']);
});

import {
  buildSystemActivityCsvFilename,
  buildSystemActivityLogCsv,
  sanitizeCsvCell,
} from './stationDashboardLogic';

test('sanitizeCsvCell and buildSystemActivityLogCsv escape RFC 4180 quotes and neutralize formula injection', () => {
  assert.equal(sanitizeCsvCell('=cmd|"/C calc"!A0'), '"\'=cmd|""/C calc""!A0"');
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('Normal text, with comma'), '"Normal text, with comma"');

  const logs = [
    createActivityLogEntry({
      category: 'webhook_deleted',
      title: 'Webhook Removed',
      detail: 'Removed endpoint "Ops, Alert" after rotation.',
      actor: '=malicious@actor.id',
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      timestampIso: '2026-11-28T07:00:00.000Z',
    }),
  ];

  const csv = buildSystemActivityLogCsv(logs);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('Log ID,Timestamp (UTC),Category,'));
  assert.ok(lines[1].includes("'=malicious@actor.id"));
  assert.ok(lines[1].includes('"Removed endpoint ""Ops, Alert"" after rotation."'));

  const filename = buildSystemActivityCsvFilename({
    storeId: 'bot1',
    group: 'webhooks',
    dateIso: '2026-11-28T07:00:00.000Z',
  });
  assert.equal(filename, 'tsnchatbot-system-activity-bot1-webhooks-2026-11-28.csv');
});

test('filterActivityLogs and CSV export support Geo-IP tagging, Device Fingerprints, and Suspicious Only filtering', () => {
  const suspiciousEntry = createActivityLogEntry({
    category: 'login_suspicious',
    title: 'Suspicious Sign-In Attempt',
    detail: 'Failed credential check from unrecognized browser.',
    actor: 'raka@nusantara.id',
    storeId: 'bot1',
    ipAddress: '35.190.12.4',
    geoLocation: {
      country: 'United States',
      countryCode: 'US',
      region: 'Cloud / Transit',
      city: 'Ashburn',
      networkLabel: 'Cloud ASN',
      trustLevel: 'verified_public',
      displayLabel: 'Ashburn, US (Cloud ASN)',
    },
    deviceFingerprint: {
      fingerprintId: 'FP-A1B2C3D4',
      browser: 'Headless Chromium',
      os: 'Linux',
      deviceType: 'headless_bot',
      userAgentSummary: 'Headless Chromium · Linux',
    },
    suspiciousLogin: true,
    riskScore: 70,
    riskReasons: ['Invalid email or password verification attempt'],
    timestampIso: '2026-11-28T09:15:00.000Z',
  });

  const normalEntry = createActivityLogEntry({
    category: 'login_succeeded',
    title: 'Account Sign-In Verified',
    detail: 'Verified sign-in from recognized device.',
    actor: 'siti@nusantara.id',
    ipAddress: '36.74.12.88',
    geoLocation: {
      country: 'Indonesia',
      countryCode: 'ID',
      region: 'DKI Jakarta',
      city: 'Jakarta',
      networkLabel: 'Telkom',
      trustLevel: 'verified_public',
      displayLabel: 'Jakarta, ID',
    },
    deviceFingerprint: {
      fingerprintId: 'FP-11223344',
      browser: 'Google Chrome',
      os: 'Windows',
      deviceType: 'desktop',
      userAgentSummary: 'Google Chrome · Windows',
    },
    suspiciousLogin: false,
    riskScore: 0,
    timestampIso: '2026-11-28T09:10:00.000Z',
  });

  const combined = [suspiciousEntry, normalEntry];
  assert.equal(filterActivityLogs(combined, { group: 'security', storeId: 'all' }).length, 2);
  assert.equal(
    filterActivityLogs(combined, { group: 'security', storeId: 'all', suspiciousOnly: true }).length,
    1
  );
  assert.equal(
    filterActivityLogs(combined, { group: 'all', storeId: 'all', searchQuery: 'FP-A1B2C3D4' }).length,
    1
  );
  assert.equal(
    filterActivityLogs(combined, { group: 'all', storeId: 'all', searchQuery: 'Jakarta, ID' }).length,
    1
  );

  const csv = buildSystemActivityLogCsv([suspiciousEntry]);
  assert.ok(csv.includes('IP Address,Geo Location,IP Trust Level,Device Fingerprint,Browser / OS,Suspicious Flag,Risk Reasons'));
  assert.ok(csv.includes('FP-A1B2C3D4'));
  assert.ok(csv.includes('Ashburn, US (Cloud ASN)'));
});

test('filterActivityLogs supports dropdown categoryFilter for security, webhook, store_update, and exact event categories', () => {
  const logs = [
    createActivityLogEntry({
      category: 'login_blocked',
      title: 'Blocked Sign-In',
      detail: 'Blocked suspicious automated sign-in.',
      actor: 'bot@attacker.tld',
    }),
    createActivityLogEntry({
      category: 'webhook_tested',
      title: 'Webhook Test Dispatched',
      detail: 'Sent live webhook ping.',
      storeId: 'bot1',
    }),
    createActivityLogEntry({
      category: 'pos_updated',
      title: 'POS Catalog Saved',
      detail: 'Updated pricing and shipping fees.',
      storeId: 'bot1',
    }),
    createActivityLogEntry({
      category: 'qr_merchant_certified',
      title: 'Merchant QR Certified',
      detail: 'Certified NMID & KlikBCA VA.',
      storeId: 'bot1',
    }),
  ];

  assert.equal(filterActivityLogs(logs, { group: 'all', storeId: 'all', categoryFilter: 'security' }).length, 1);
  assert.equal(filterActivityLogs(logs, { group: 'all', storeId: 'all', categoryFilter: 'webhook' }).length, 1);
  assert.equal(filterActivityLogs(logs, { group: 'all', storeId: 'all', categoryFilter: 'store_update' }).length, 2);
  assert.equal(filterActivityLogs(logs, { group: 'all', storeId: 'all', categoryFilter: 'pos_updated' }).length, 1);
});

import {
  computeStoreLastActivityMap,
  countStoresByStatus,
  filterAndSortStores,
} from './stationDashboardLogic';

test('filterAndSortStores filters by name or ID, filters by status tabs, and sorts alphabetically or by recent activity', () => {
  const sampleStores: StoreBot[] = [
    { ...INITIAL_STORES[0], id: 'bot-a', storeName: 'Zebra Gadgets', status: 'online' },
    { ...INITIAL_STORES[1], id: 'bot-b', storeName: 'Alpha Bakery', status: 'maintenance' },
    { ...INITIAL_STORES[2], id: 'bot-c', storeName: 'Mango Audio', status: 'offline' },
  ];

  const counts = countStoresByStatus(sampleStores);
  assert.deepEqual(counts, {
    all: 3,
    online: 1,
    offline: 1,
    maintenance: 1,
    degraded: 0,
  });

  // Search by name or ID
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: 'alpha',
      statusFilter: 'all',
      sortBy: 'name_asc',
    }).map((s) => s.id),
    ['bot-b']
  );
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: 'bot-c',
      statusFilter: 'all',
      sortBy: 'name_asc',
    }).map((s) => s.id),
    ['bot-c']
  );

  // Filter by status
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: '',
      statusFilter: 'maintenance',
      sortBy: 'name_asc',
    }).map((s) => s.id),
    ['bot-b']
  );
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: '',
      statusFilter: 'offline',
      sortBy: 'name_asc',
    }).map((s) => s.id),
    ['bot-c']
  );

  // Alphabetical A-Z and Z-A
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: '',
      statusFilter: 'all',
      sortBy: 'name_asc',
    }).map((s) => s.storeName),
    ['Alpha Bakery', 'Mango Audio', 'Zebra Gadgets']
  );
  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: '',
      statusFilter: 'all',
      sortBy: 'name_desc',
    }).map((s) => s.storeName),
    ['Zebra Gadgets', 'Mango Audio', 'Alpha Bakery']
  );

  // Recent activity timestamp resolution across orders, archives, and system activity logs
  const lastActivityByStoreId = computeStoreLastActivityMap(
    sampleStores,
    [{ ...INITIAL_ORDERS[0], storeId: 'bot-a', createdAt: '2026-11-28T10:00:00Z' }],
    [],
    [
      createActivityLogEntry({
        category: 'pos_updated',
        title: 'POS Updated',
        detail: 'Updated price',
        storeId: 'bot-c',
        timestampIso: '2026-11-29T12:00:00Z',
      }),
    ]
  );

  assert.equal(lastActivityByStoreId['bot-c'], '2026-11-29T12:00:00Z');
  assert.equal(lastActivityByStoreId['bot-a'], '2026-11-28T10:00:00Z');
  assert.equal(lastActivityByStoreId['bot-b'], null);

  assert.deepEqual(
    filterAndSortStores({
      stores: sampleStores,
      searchQuery: '',
      statusFilter: 'all',
      sortBy: 'recent_activity',
      lastActivityByStoreId,
    }).map((s) => s.id),
    ['bot-c', 'bot-a', 'bot-b']
  );
});

import { buildStoreSevenDayOrderVolume } from './stationDashboardLogic';

test('buildStoreSevenDayOrderVolume returns 7 daily points, accurate 7-day total, and trend direction', () => {
  const refDate = new Date('2026-11-27T12:00:00Z');
  const baseline = buildStoreSevenDayOrderVolume(INITIAL_STORES[0], [], refDate);
  assert.equal(baseline.points.length, 7);
  assert.equal(
    baseline.totalOrders7d,
    baseline.points.reduce((sum, p) => sum + p.orders, 0)
  );

  // Adding multiple live orders on the latest day increments the 7th day point and 7-day total
  const extraOrders: OrderRecord[] = Array.from({ length: 8 }, (_, idx) => ({
    ...INITIAL_ORDERS[0],
    orderId: `20261127_CUST900${idx}_101`,
    purchaseCode: `TSN-MINI-${idx}`,
    storeId: INITIAL_STORES[0].id,
    createdAt: '2026-11-27T09:00:00Z',
  }));
  const boosted = buildStoreSevenDayOrderVolume(INITIAL_STORES[0], extraOrders, refDate);
  assert.equal(boosted.totalOrders7d, baseline.totalOrders7d + 8);
  assert.equal(boosted.latestOrders, baseline.latestOrders + 8);
  assert.equal(boosted.trend, 'up');
  assert.ok(boosted.deltaPct > 0);
});





