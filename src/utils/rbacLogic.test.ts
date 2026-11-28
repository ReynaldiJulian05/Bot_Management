import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OWNER_ADMIN_EMAIL,
  buildAccountDriveArchiveRecord,
  canAccessTab,
  canManageStore,
  getAccessibleStoreIds,
  getDefaultTabForRole,
  isOwnerEmail,
  resolveRoleForEmail,
  summarizeAccounts,
  validatePublicRegistrationInput,
} from './rbacLogic';
import type { UserAccountProfile } from '../types';

test('resolveRoleForEmail strictly grants owner ONLY to reynaldijulian05@gmail.com', () => {
  assert.equal(resolveRoleForEmail('reynaldijulian05@gmail.com'), 'owner');
  assert.equal(resolveRoleForEmail('  REYNALDIJULIAN05@GMAIL.COM  '), 'owner');
  assert.equal(isOwnerEmail('reynaldijulian05@gmail.com'), true);

  // Any other email MUST strictly be 'user'
  assert.equal(resolveRoleForEmail('admin@tsnchatbot.id'), 'user');
  assert.equal(resolveRoleForEmail('reynaldijulian05+alt@gmail.com'), 'user');
  assert.equal(resolveRoleForEmail('staff@store.com'), 'user');
  assert.equal(isOwnerEmail('owner@gmail.com'), false);
});

test('canAccessTab grants Owner full access and restricts User to store/stock/social tools', () => {
  assert.equal(canAccessTab('owner', 'station'), true);
  assert.equal(canAccessTab('owner', 'analytics'), true);
  assert.equal(canAccessTab('owner', 'pos'), true);
  assert.equal(canAccessTab('owner', 'simulator'), true);
  assert.equal(canAccessTab('owner', 'tracking'), true);
  assert.equal(canAccessTab('owner', 'drive'), true);
  assert.equal(canAccessTab('owner', 'architecture'), true);
  assert.equal(canAccessTab('owner', 'accounts'), true);
  assert.equal(canAccessTab('owner', 'settings'), true);
  assert.equal(getDefaultTabForRole('owner'), 'station');

  // Public/Store users
  assert.equal(canAccessTab('user', 'pos'), true);
  assert.equal(canAccessTab('user', 'simulator'), true);
  assert.equal(canAccessTab('user', 'tracking'), true);
  assert.equal(canAccessTab('user', 'settings'), true);
  assert.equal(canAccessTab('user', 'station'), false);
  assert.equal(canAccessTab('user', 'analytics'), false);
  assert.equal(canAccessTab('user', 'drive'), false);
  assert.equal(canAccessTab('user', 'architecture'), false);
  assert.equal(canAccessTab('user', 'accounts'), false);
  assert.equal(getDefaultTabForRole('user'), 'pos');
});

test('validatePublicRegistrationInput blocks public signup for reynaldijulian05@gmail.com and short passwords', () => {
  const blockedOwner = validatePublicRegistrationInput({
    email: OWNER_ADMIN_EMAIL.toUpperCase(),
    displayName: 'Impersonator',
    password: 'StrongPassword123',
  });
  assert.equal(blockedOwner.valid, false);
  assert.match(blockedOwner.error ?? '', /reserved exclusively/i);

  const shortPwd = validatePublicRegistrationInput({
    email: 'staff@toko.id',
    displayName: 'Staff Toko',
    password: '123',
  });
  assert.equal(shortPwd.valid, false);

  const valid = validatePublicRegistrationInput({
    email: '  Siti.Staff@Toko.id ',
    displayName: 'Siti Rahma',
    password: 'StorePassword2026',
    whatsapp: '+628123456789',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalizedEmail, 'siti.staff@toko.id');
  assert.equal(valid.displayName, 'Siti Rahma');
});

test('canManageStore & getAccessibleStoreIds enforce assignedStoreIds and suspended lock', () => {
  const allStores = ['bot1', 'bot2', 'bot3'];

  assert.deepEqual(
    getAccessibleStoreIds({ role: 'owner', status: 'active', assignedStoreIds: [] }, allStores),
    ['bot1', 'bot2', 'bot3']
  );

  assert.equal(
    canManageStore({ role: 'user', status: 'active', assignedStoreIds: ['bot1', 'bot3'] }, 'bot1'),
    true
  );
  assert.equal(
    canManageStore({ role: 'user', status: 'active', assignedStoreIds: ['bot1', 'bot3'] }, 'bot2'),
    false
  );
  assert.deepEqual(
    getAccessibleStoreIds(
      { role: 'user', status: 'suspended', assignedStoreIds: ['*'] },
      allStores
    ),
    []
  );
});

test('buildAccountDriveArchiveRecord places sanitized profile under Accounts/ with suffix 104 and zero secrets', () => {
  const profile: UserAccountProfile = {
    uid: 'usr-1001',
    email: 'kasir@toko.id',
    displayName: 'Dina Kasir',
    role: 'user',
    status: 'active',
    authProvider: 'password',
    assignedStoreIds: ['bot1', 'bot2'],
    whatsapp: '+62811223344',
    createdAt: '2026-11-28T01:00:00.000Z',
    updatedAt: '2026-11-28T01:00:00.000Z',
  };

  const record = buildAccountDriveArchiveRecord(profile, new Date('2026-11-28T10:00:00.000Z'));
  assert.equal(record.rootCategory, 'Accounts');
  assert.equal(record.folderPath, 'Accounts/users/');
  assert.equal(record.recordType, 'account');
  assert.equal(record.recordId.endsWith('_104'), true);
  assert.match(record.fileName, /^Accounts_20261128_usr-1001_DinaKasir_account-profile_.*_104\.json$/);
  assert.equal('password' in record.payload, false);
  assert.equal('passwordHash' in record.payload, false);
  assert.equal(record.payload.role, 'user');
});

test('summarizeAccounts computes exact KPI counts', () => {
  const accounts: UserAccountProfile[] = [
    {
      uid: 'owner-1',
      email: OWNER_ADMIN_EMAIL,
      displayName: 'Reynaldi Julian',
      role: 'owner',
      status: 'active',
      authProvider: 'google',
      assignedStoreIds: ['*'],
      driveSyncStatus: 'synced_drive',
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      uid: 'user-1',
      email: 'a@store.id',
      displayName: 'Staff A',
      role: 'user',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: ['bot1'],
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      uid: 'user-2',
      email: 'b@store.id',
      displayName: 'Staff B',
      role: 'user',
      status: 'suspended',
      authProvider: 'password',
      assignedStoreIds: ['bot2'],
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
  ];
  const summary = summarizeAccounts(accounts);
  assert.deepEqual(summary, {
    totalAccounts: 3,
    ownerCount: 1,
    activeUsersCount: 1,
    suspendedUsersCount: 1,
    syncedToDriveCount: 1,
  });
});
