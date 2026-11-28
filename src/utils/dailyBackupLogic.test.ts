import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAILY_BACKUP_SCHEDULE,
  buildDailyBotBackupArchiveRecord,
  computeNextDailyBackupRunIso,
  formatUtcHourMinute,
  sanitizeDailyBackupSchedule,
  sanitizeUserAccountForBackup,
  shouldTriggerScheduledDailyBackup,
} from './dailyBackupLogic';
import type { OrderRecord, UserAccountProfile } from '../types';

test('computeNextDailyBackupRunIso schedules today if upcoming, otherwise tomorrow', () => {
  const beforeSlot = new Date('2026-11-28T01:15:00.000Z');
  assert.equal(
    computeNextDailyBackupRunIso(beforeSlot, DEFAULT_DAILY_BACKUP_SCHEDULE, null),
    '2026-11-28T02:00:00.000Z'
  );

  const afterSlot = new Date('2026-11-28T03:30:00.000Z');
  assert.equal(
    computeNextDailyBackupRunIso(afterSlot, DEFAULT_DAILY_BACKUP_SCHEDULE, null),
    '2026-11-29T02:00:00.000Z'
  );

  // Already ran today before slot -> moves to next day
  assert.equal(
    computeNextDailyBackupRunIso(beforeSlot, DEFAULT_DAILY_BACKUP_SCHEDULE, '2026-11-28'),
    '2026-11-29T02:00:00.000Z'
  );

  // Disabled returns null
  assert.equal(
    computeNextDailyBackupRunIso(
      beforeSlot,
      { ...DEFAULT_DAILY_BACKUP_SCHEDULE, enabled: false },
      null
    ),
    null
  );
});

test('shouldTriggerScheduledDailyBackup fires once per UTC day at or after scheduled slot', () => {
  const cfg = { ...DEFAULT_DAILY_BACKUP_SCHEDULE, scheduleHourUtc: 2, scheduleMinuteUtc: 30 };

  assert.equal(
    shouldTriggerScheduledDailyBackup(new Date('2026-11-28T02:29:00.000Z'), cfg, null),
    false
  );
  assert.equal(
    shouldTriggerScheduledDailyBackup(new Date('2026-11-28T02:30:00.000Z'), cfg, null),
    true
  );
  assert.equal(
    shouldTriggerScheduledDailyBackup(new Date('2026-11-28T05:00:00.000Z'), cfg, '2026-11-28'),
    false
  );
  assert.equal(
    shouldTriggerScheduledDailyBackup(new Date('2026-11-29T02:35:00.000Z'), cfg, '2026-11-28'),
    true
  );
});

test('buildDailyBotBackupArchiveRecord targets /Backups/<botId>/ and bundles logs, transactions, and sanitized userData', () => {
  const sampleOrder: OrderRecord = {
    orderId: 'ORD-20261128-9901',
    purchaseCode: 'TSN-9901',
    transactionJournalId: 'ITJ-20261128-9901',
    storeId: 'bot1',
    storeName: 'Nusantara Gadget Store',
    customerId: 'cust-1',
    customerName: 'Raka',
    items: [
      {
        productId: 'p1',
        productName: 'Galaxy A56',
        categoryName: 'Smartphones',
        quantity: 1,
        unitPrice: 5500000,
      },
    ],
    subtotal: 5500000,
    deliveryFee: 25000,
    total: 5525000,
    paymentMethodLabel: 'QRIS Instant',
    requiresShipping: true,
    status: 'paid',
    createdAt: '2026-11-28T04:00:00.000Z',
    driveFileName: 'NusantaraGadgetStore_2026-11-28_order-detail_cust-1_101.json',
  };

  const rawAccount: UserAccountProfile & { passwordHash?: string } = {
    uid: 'usr-123',
    email: 'staff@example.com',
    displayName: 'Store Staff',
    role: 'user',
    status: 'active',
    authProvider: 'password',
    assignedStoreIds: ['bot1'],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    passwordHash: 'secret-should-never-leak',
  };

  const sanitizedUser = sanitizeUserAccountForBackup(rawAccount);
  assert.equal('passwordHash' in sanitizedUser, false);

  const archive = buildDailyBotBackupArchiveRecord({
    storeId: 'bot1',
    storeName: 'Nusantara Gadget Store',
    date: new Date('2026-11-28T02:00:00.000Z'),
    triggerSource: 'scheduled_daily',
    logs: [{ fileName: 'log-1.json', intentTag: 'inquiry' }],
    transactions: [sampleOrder],
    userData: {
      customerRecords: [{ customerId: 'cust-1', fileName: 'user-1.json' }],
      assignedAccounts: [sanitizedUser],
    },
  });

  assert.equal(archive.rootCategory, 'Backups');
  assert.equal(archive.folderPath, 'Backups/bot1/');
  assert.match(archive.fileName, /^NusantaraGadgetStore_2026-11-28_DAILY-BACKUP_bot1_0200_102\.json$/);
  const payload = archive.payload as {
    targetFolder: string;
    summary: { logsCount: number; transactionsCount: number; customerRecordsCount: number; assignedAccountsCount: number };
  };
  assert.equal(payload.targetFolder, '/Backups/bot1/');
  assert.equal(payload.summary.logsCount, 1);
  assert.equal(payload.summary.transactionsCount, 1);
  assert.equal(payload.summary.customerRecordsCount, 1);
  assert.equal(payload.summary.assignedAccountsCount, 1);
});

test('sanitizeDailyBackupSchedule clamps hours/minutes and formatUtcHourMinute pads cleanly', () => {
  const clamped = sanitizeDailyBackupSchedule({
    enabled: true,
    scheduleHourUtc: 29,
    scheduleMinuteUtc: -5,
  });
  assert.equal(clamped.scheduleHourUtc, 23);
  assert.equal(clamped.scheduleMinuteUtc, 0);
  assert.equal(formatUtcHourMinute(2, 5), '02:05 UTC');
});
