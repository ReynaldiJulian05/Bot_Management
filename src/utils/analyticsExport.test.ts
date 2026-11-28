import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyticsCsvReport,
  buildAnalyticsReportPayload,
  buildReportFileSlug,
  computeMonthlyOrderSummaries,
  computeTopSellingProducts,
  extractInteractionSummaryText,
} from './analyticsExport';
import {
  buildOrderGrowthSeries,
  buildPeakActivityHours,
  computeAnalyticsSummary,
  extractCustomerQueryCategories,
} from './analyticsLogic';
import { INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS, INITIAL_STORES } from '../data/seedStores';

test('buildAnalyticsCsvReport produces structured CSV containing monthly summaries, top products, orders, and interactions for scoped store', () => {
  const scopeId = 'bot1';
  const growthSeries = buildOrderGrowthSeries(INITIAL_STORES, INITIAL_ORDERS, scopeId, 7);
  const activityHours = buildPeakActivityHours(
    INITIAL_STORES,
    INITIAL_DRIVE_ARCHIVE,
    INITIAL_ORDERS,
    scopeId
  );
  const queryCategories = extractCustomerQueryCategories(INITIAL_DRIVE_ARCHIVE, scopeId);
  const scopedLogsCount = INITIAL_DRIVE_ARCHIVE.filter((f) => f.storeId === scopeId).length;
  const summary = computeAnalyticsSummary(
    growthSeries,
    activityHours,
    queryCategories,
    scopedLogsCount
  );

  const payload = buildAnalyticsReportPayload({
    stores: INITIAL_STORES,
    scopeId,
    rangeDays: 7,
    summary,
    growthSeries,
    activityHours,
    queryCategories,
    orders: INITIAL_ORDERS,
    archiveFiles: INITIAL_DRIVE_ARCHIVE,
    reportMonthLabel: 'November 2026',
    generatedAtIso: '2026-11-27T22:00:00Z',
  });

  const csv = buildAnalyticsCsvReport(payload);
  assert.ok(csv.includes('SECTION 1: EXECUTIVE SUMMARY'));
  assert.ok(csv.includes('SECTION 1B: MONTHLY ORDER SUMMARIES BY STORE'));
  assert.ok(csv.includes('SECTION 1C: TOP-SELLING PRODUCTS'));
  assert.ok(csv.includes('SECTION 2: DAILY ORDER GROWTH'));
  assert.ok(csv.includes('SECTION 5: STORE ORDER RECORDS'));
  assert.ok(csv.includes('SECTION 6: CUSTOMER INTERACTION & DRIVE ARCHIVE LOGS'));
  assert.ok(csv.includes('November 2026'));
  assert.ok(csv.includes('Nusantara Android Center (bot1)'));
  assert.ok(csv.includes('TSN-TRX-884120'));
  assert.ok(csv.includes('Budi Santoso'));
  // Should NOT include bot2 orders in bot1 scoped report
  assert.equal(csv.includes('TSN-TRX-884145'), false);
});

test('computeMonthlyOrderSummaries aggregates monthly order counts, revenue, and AOV per store', () => {
  const allSummaries = computeMonthlyOrderSummaries(INITIAL_STORES, INITIAL_ORDERS, 'all');
  assert.equal(allSummaries.length, INITIAL_STORES.length);
  for (const row of allSummaries) {
    assert.ok(row.monthlyOrders > 0);
    assert.ok(row.monthlyRevenueIDR > 0);
    assert.ok(row.avgOrderValueIDR > 0);
    assert.ok(row.fulfillmentRatePct >= 0 && row.fulfillmentRatePct <= 100);
  }

  const singleSummary = computeMonthlyOrderSummaries(INITIAL_STORES, INITIAL_ORDERS, 'bot1');
  assert.equal(singleSummary.length, 1);
  assert.equal(singleSummary[0].storeId, 'bot1');
});

test('computeTopSellingProducts ranks scoped products by revenue descending and computes share percentages', () => {
  const topBot1 = computeTopSellingProducts(INITIAL_STORES, INITIAL_ORDERS, 'bot1', 5);
  assert.ok(topBot1.length > 0);
  assert.equal(topBot1[0].rank, 1);
  assert.equal(topBot1.every((p) => p.storeId === 'bot1'), true);
  for (let i = 1; i < topBot1.length; i++) {
    assert.ok(topBot1[i - 1].revenueIDR >= topBot1[i].revenueIDR);
    assert.equal(topBot1[i].rank, i + 1);
  }

  const topAll = computeTopSellingProducts(INITIAL_STORES, INITIAL_ORDERS, 'all', 10);
  assert.ok(topAll.length >= topBot1.length);
});

test('extractInteractionSummaryText extracts human-readable context from DriveArchiveFile payload', () => {
  const firstLog = INITIAL_DRIVE_ARCHIVE[0];
  const summaryText = extractInteractionSummaryText(firstLog);
  assert.ok(summaryText.length > 4);
  assert.ok(summaryText.length <= 140);
});

test('buildReportFileSlug produces clean filename for single store and fleet scopes', () => {
  const singlePdf = buildReportFileSlug('bot1', 'Nusantara Android Center', 'pdf');
  assert.match(singlePdf, /^TSNChatbot_Report_Nusantara_Android_Center_\d{8}\.pdf$/);

  const allCsv = buildReportFileSlug('all', 'All Registered Stores (3)', 'csv');
  assert.match(allCsv, /^TSNChatbot_Report_AllStores_\d{8}\.csv$/);
});
