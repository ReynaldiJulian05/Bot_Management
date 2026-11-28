import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  canAccountSyncDriveRecord,
  isValidDriveItemId,
  isValidStoreId,
  sanitizeArchiveFileName,
} from './rateLimitLogic';

test('SlidingWindowRateLimiter allows up to maxRequests then blocks until window slides', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 3, windowMs: 10_000 });
  const t0 = 1_000_000;

  assert.equal(limiter.check('127.0.0.1:login', t0).allowed, true);
  assert.equal(limiter.check('127.0.0.1:login', t0 + 1000).allowed, true);
  const third = limiter.check('127.0.0.1:login', t0 + 2000);
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);

  const fourth = limiter.check('127.0.0.1:login', t0 + 3000);
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.retryAfterSeconds, 7);

  // Different key is unaffected
  assert.equal(limiter.check('10.0.0.2:login', t0 + 3000).allowed, true);

  // Once window slides past t0 + 10_000, slot frees up
  const afterWindow = limiter.check('127.0.0.1:login', t0 + 10_001);
  assert.equal(afterWindow.allowed, true);
});

test('isValidStoreId and isValidDriveItemId block traversal and malformed IDs', () => {
  assert.equal(isValidStoreId('bot1'), true);
  assert.equal(isValidStoreId('store_alpha-2'), true);
  assert.equal(isValidStoreId('../etc'), false);
  assert.equal(isValidStoreId('bot1/../../secret'), false);
  assert.equal(isValidStoreId(''), false);

  assert.equal(isValidDriveItemId('1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT'), true);
  assert.equal(isValidDriveItemId("123' or '1'='1"), false);
  assert.equal(isValidDriveItemId('../../secret'), false);
  assert.equal(isValidDriveItemId('short'), false);
});

test('sanitizeArchiveFileName neutralizes path traversal and enforces json extension', () => {
  const traversal = sanitizeArchiveFileName('../../../../etc/passwd');
  assert.equal(traversal.includes('..'), false);
  assert.equal(traversal.includes('/'), false);
  assert.equal(traversal.endsWith('.json'), true);

  const dotsOnly = sanitizeArchiveFileName('....');
  assert.equal(dotsOnly.includes('..'), false);
  assert.equal(dotsOnly.endsWith('.json'), true);

  assert.equal(
    sanitizeArchiveFileName('StoreA_2026-01-01_C01_Budi_chat103.json'),
    'StoreA_2026-01-01_C01_Budi_chat103.json'
  );
});

test('canAccountSyncDriveRecord enforces role, active status, category, and store isolation', () => {
  // Owner can sync any category
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'owner',
      status: 'active',
      assignedStoreIds: ['*'],
      rootCategory: 'Accounts',
      storeId: 'owner',
    }).allowed,
    true
  );

  // Store user can sync Logs/UserData for assigned store
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'user',
      status: 'active',
      assignedStoreIds: ['bot1'],
      rootCategory: 'Logs',
      storeId: 'bot1',
    }).allowed,
    true
  );

  // Store user CANNOT write to Accounts or Backups
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'user',
      status: 'active',
      assignedStoreIds: ['*'],
      rootCategory: 'Accounts',
      storeId: 'bot1',
    }).allowed,
    false
  );
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'user',
      status: 'active',
      assignedStoreIds: ['*'],
      rootCategory: 'Backups',
      storeId: 'bot1',
    }).allowed,
    false
  );

  // Store user CANNOT write to unassigned store
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'user',
      status: 'active',
      assignedStoreIds: ['bot1'],
      rootCategory: 'UserData',
      storeId: 'bot2',
    }).allowed,
    false
  );

  // Suspended user is always blocked
  assert.equal(
    canAccountSyncDriveRecord({
      role: 'user',
      status: 'suspended',
      assignedStoreIds: ['*'],
      rootCategory: 'Logs',
      storeId: 'bot1',
    }).allowed,
    false
  );
});
