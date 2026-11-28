import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_ORDERS, INITIAL_STORES } from '../data/seedStores';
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

  assert.equal(metrics.totalStores, 3);
  assert.equal(metrics.activeStores, 2);
  assert.equal(metrics.attentionStores, 1);
  assert.equal(metrics.totalMonthlyOrders, 128 + 416 + 64);

  const expectedBase = INITIAL_STORES.reduce(
    (sum, s) => sum + (s.stats.monthlyRevenueBase ?? 0),
    0
  );
  const expectedLive = INITIAL_ORDERS.reduce((sum, o) => sum + o.total, 0);
  assert.equal(metrics.cumulativeRevenue, expectedBase + expectedLive);
  assert.equal(metrics.storeBreakdown.length, 3);
  assert.equal(metrics.storeBreakdown[0].storeId, 'bot1');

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
    id: 'bot4',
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
    INITIAL_STORES[1],
    INITIAL_STORES[2],
    newStore,
  ];
  const updated = computeGlobalFleetMetrics(updatedStores, [...INITIAL_ORDERS, errorOrder]);

  // bot1 left online (-1), bot4 joined online (+1) -> activeStores stays 2 of 4
  assert.equal(updated.totalStores, 4);
  assert.equal(updated.activeStores, 2);
  assert.equal(updated.attentionStores, 2);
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
  // All stores -> maintenance
  const allMaint = applyBulkStoreStatusUpdate(INITIAL_STORES, [], 'maintenance');
  assert.equal(allMaint.changedStores.length, 3);
  assert.ok(allMaint.updatedStores.every((s) => s.status === 'maintenance'));

  // Re-applying maintenance produces 0 redundant changes
  const repeatMaint = applyBulkStoreStatusUpdate(allMaint.updatedStores, [], 'maintenance');
  assert.equal(repeatMaint.changedStores.length, 0);

  // Selective restore of bot1 and bot2 only -> online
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

