import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateCustomerCrmProfiles,
  filterCustomerCrmProfiles,
  scoreArchiveInteractionSentiment,
  summarizeCustomerCrm,
} from './customerCrmLogic';
import { INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS } from '../data/seedStores';
import type { DriveArchiveFile } from '../types';

test('scoreArchiveInteractionSentiment distinguishes positive orders from payment disputes', () => {
  const positiveArchive: DriveArchiveFile = {
    id: 't1',
    fileName: 'Store_20261127_C1_Test_order-detail_20261127_C1_101.json',
    rootCategory: 'UserData',
    folderPath: 'UserData/bot1/',
    storeId: 'bot1',
    storeName: 'Nusantara Android Center',
    customerId: 'C1',
    customerName: 'Ayu',
    intentTag: 'order-detail',
    recordType: 'order',
    recordId: '20261127_C1_101',
    createdAt: '2026-11-27T10:00:00Z',
    syncStatus: 'saved_local_mirror',
    payload: {
      note: 'Fast instant delivery, thank you!',
    },
  };

  const disputeArchive: DriveArchiveFile = {
    ...positiveArchive,
    id: 't2',
    intentTag: 'payment-dispute',
    recordType: 'log',
    payload: {
      note: 'Customer already paid via BCA VA but transaction failed and error escalated.',
    },
  };

  const pos = scoreArchiveInteractionSentiment(positiveArchive);
  const neg = scoreArchiveInteractionSentiment(disputeArchive);

  assert.equal(pos.band, 'positive');
  assert.ok(pos.score >= 85);
  assert.equal(neg.band, 'attention');
  assert.ok(neg.score <= 30);
});

test('aggregateCustomerCrmProfiles deduplicates purchases, excludes SYSTEM, and aggregates contacts', () => {
  const profiles = aggregateCustomerCrmProfiles(INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS);

  // SYSTEM watchdog log in INITIAL_DRIVE_ARCHIVE must not appear as a customer
  assert.equal(
    profiles.some((p) => p.customerId === 'SYSTEM'),
    false
  );

  // Budi Santoso appears in both INITIAL_ORDERS and INITIAL_DRIVE_ARCHIVE (order + chat)
  const budi = profiles.find((p) => p.customerId === 'CUST4821');
  assert.ok(budi);
  assert.equal(budi.customerName, 'Budi Santoso');
  assert.equal(budi.totalOrders, 1); // deduplicated!
  assert.equal(budi.totalSpentIDR, 6526000);
  assert.equal(budi.interactionCount, 2);
  assert.ok(budi.shippingAddress?.includes('Kemang Raya'));

  // Bagas T has an archive-only order (arc-14) not present in INITIAL_ORDERS
  const bagas = profiles.find((p) => p.customerId === 'CUST3348');
  assert.ok(bagas);
  assert.equal(bagas.totalOrders, 1);
  assert.equal(bagas.totalSpentIDR, 185000);
  assert.equal(bagas.interactionCount, 2);

  // Farhan R has a payment-dispute log and should be flagged Needs Attention
  const farhan = profiles.find((p) => p.customerId === 'CUST8042');
  assert.ok(farhan);
  assert.equal(farhan.sentimentBand, 'attention');
  assert.ok(farhan.sentimentScore < 45);
});

test('filterCustomerCrmProfiles and summarizeCustomerCrm compute accurate filtered views and KPIs', () => {
  const profiles = aggregateCustomerCrmProfiles(INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS);
  const summary = summarizeCustomerCrm(profiles);

  assert.ok(summary.uniqueCustomers >= 8);
  assert.equal(summary.totalArchivedPurchases, 4);
  assert.ok(summary.attentionCustomersCount >= 1);
  assert.ok(summary.avgSentimentScore > 0 && summary.avgSentimentScore <= 100);

  const bot2Only = filterCustomerCrmProfiles(profiles, {
    searchQuery: '',
    storeId: 'bot2',
    sentimentBand: 'all',
  });
  assert.ok(bot2Only.length >= 3);
  assert.ok(bot2Only.every((p) => p.storesVisited.some((s) => s.storeId === 'bot2')));

  const attentionOnly = filterCustomerCrmProfiles(profiles, {
    searchQuery: 'farhan',
    storeId: 'all',
    sentimentBand: 'attention',
  });
  assert.equal(attentionOnly.length, 1);
  assert.equal(attentionOnly[0].customerId, 'CUST8042');
});
