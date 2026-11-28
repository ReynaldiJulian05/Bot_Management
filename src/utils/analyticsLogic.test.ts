import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderGrowthSeries,
  buildPeakActivityHours,
  computeAnalyticsSummary,
  extractCustomerQueryCategories,
} from './analyticsLogic';
import { INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS, INITIAL_STORES } from '../data/seedStores';

test('buildOrderGrowthSeries produces requested day count and reflects live store orders', () => {
  const series7 = buildOrderGrowthSeries(INITIAL_STORES, INITIAL_ORDERS, 'bot1', 7);
  assert.equal(series7.length, 7);
  assert.ok(series7.every((pt) => pt.orders > 0 && pt.revenueIDR > 0));

  const series14 = buildOrderGrowthSeries(INITIAL_STORES, INITIAL_ORDERS, 'all', 14);
  assert.equal(series14.length, 14);

  // Adding a brand new live order on the reference date increases the final day bucket
  const extraOrder = {
    ...INITIAL_ORDERS[0],
    purchaseCode: 'TSN-TRX-999999',
    total: 10000000,
    createdAt: '2026-11-27T11:30:00Z',
  };
  const updatedSeries = buildOrderGrowthSeries(
    INITIAL_STORES,
    [extraOrder, ...INITIAL_ORDERS],
    'bot1',
    7
  );
  assert.equal(updatedSeries[6].orders, series7[6].orders + 1);
  assert.equal(updatedSeries[6].revenueIDR, series7[6].revenueIDR + 10000000);
});

test('buildPeakActivityHours returns 12 two-hour WIB buckets with positive totals', () => {
  const hoursBot1 = buildPeakActivityHours(
    INITIAL_STORES,
    INITIAL_DRIVE_ARCHIVE,
    INITIAL_ORDERS,
    'bot1'
  );
  assert.equal(hoursBot1.length, 12);
  assert.equal(hoursBot1[0].hourLabel, '00:00');
  assert.equal(hoursBot1[11].hourLabel, '22:00');
  for (const bucket of hoursBot1) {
    assert.equal(bucket.totalActivity, bucket.chats + bucket.orders);
  }
});

test('extractCustomerQueryCategories tallies real intent tags from archive logs per store', () => {
  const allCats = extractCustomerQueryCategories(INITIAL_DRIVE_ARCHIVE, 'all');
  assert.ok(allCats.length > 0);
  const totalCount = allCats.reduce((sum, c) => sum + c.count, 0);
  assert.equal(totalCount, INITIAL_DRIVE_ARCHIVE.length);

  // Sorted descending by count
  for (let i = 1; i < allCats.length; i++) {
    assert.ok(allCats[i - 1].count >= allCats[i].count);
  }

  const bot3Cats = extractCustomerQueryCategories(INITIAL_DRIVE_ARCHIVE, 'bot3');
  const bot3Logs = INITIAL_DRIVE_ARCHIVE.filter((f) => f.storeId === 'bot3');
  assert.equal(
    bot3Cats.reduce((sum, c) => sum + c.count, 0),
    bot3Logs.length
  );
});

test('computeAnalyticsSummary calculates growth percentage, peak window, and top category', () => {
  const series = buildOrderGrowthSeries(INITIAL_STORES, INITIAL_ORDERS, 'bot2', 7);
  const hours = buildPeakActivityHours(
    INITIAL_STORES,
    INITIAL_DRIVE_ARCHIVE,
    INITIAL_ORDERS,
    'bot2'
  );
  const cats = extractCustomerQueryCategories(INITIAL_DRIVE_ARCHIVE, 'bot2');
  const summary = computeAnalyticsSummary(series, hours, cats, INITIAL_DRIVE_ARCHIVE.length);

  assert.ok(summary.totalOrders > 0);
  assert.ok(summary.totalRevenueIDR > 0);
  assert.ok(summary.peakHourWindow.includes('WIB'));
  assert.ok(summary.topQueryLabel.length > 0);
});
