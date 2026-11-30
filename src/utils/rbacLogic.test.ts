import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WORKERS_PER_STORE,
  OWNER_ADMIN_EMAIL,
  buildAccountDriveArchiveRecord,
  canAccessTab,
  canEditStorePaymentCertification,
  canManageStore,
  getAccessibleStoreIds,
  getDefaultTabForRole,
  isOwnerEmail,
  isWorkerWithinStoreQuota,
  resolveRoleForEmail,
  summarizeAccounts,
  validateBusinessOwnerRegistrationInput,
  validatePublicRegistrationInput,
  validateWorkerRegistrationInput,
} from './rbacLogic';
import type { StoreBot, UserAccountProfile } from '../types';

test('resolveRoleForEmail strictly grants owner ONLY to reynaldijulian05@gmail.com', () => {
  assert.equal(resolveRoleForEmail('reynaldijulian05@gmail.com'), 'owner');
  assert.equal(resolveRoleForEmail('  REYNALDIJULIAN05@GMAIL.COM  '), 'owner');
  assert.equal(isOwnerEmail('reynaldijulian05@gmail.com'), true);

  assert.equal(resolveRoleForEmail('admin@tsnchatbot.id'), 'user');
  assert.equal(resolveRoleForEmail('reynaldijulian05+alt@gmail.com'), 'user');
  assert.equal(resolveRoleForEmail('staff@store.com'), 'user');
  assert.equal(isOwnerEmail('owner@gmail.com'), false);
});

test('canAccessTab separates Platform Owner, Business Owner, and Worker capabilities', () => {
  assert.equal(canAccessTab('owner', 'drive'), true);
  assert.equal(canAccessTab('owner', 'accounts'), true);
  assert.equal(getDefaultTabForRole('owner'), 'station');

  const businessOwner: Pick<UserAccountProfile, 'email' | 'role' | 'accountCategory'> = {
    email: 'raka@nusantara.id',
    role: 'user',
    accountCategory: 'business_owner',
  };
  assert.equal(canAccessTab(businessOwner, 'station'), true);
  assert.equal(canAccessTab(businessOwner, 'analytics'), true);
  assert.equal(canAccessTab(businessOwner, 'accounts'), true);
  assert.equal(canAccessTab(businessOwner, 'architecture'), true);
  assert.equal(canAccessTab(businessOwner, 'drive'), false);
  assert.equal(getDefaultTabForRole(businessOwner), 'station');

  const worker: Pick<UserAccountProfile, 'email' | 'role' | 'accountCategory'> = {
    email: 'kasir@nusantara.id',
    role: 'user',
    accountCategory: 'worker',
  };
  assert.equal(canAccessTab(worker, 'pos'), true);
  assert.equal(canAccessTab(worker, 'simulator'), true);
  assert.equal(canAccessTab(worker, 'tracking'), true);
  assert.equal(canAccessTab(worker, 'settings'), true);
  assert.equal(canAccessTab(worker, 'station'), false);
  assert.equal(canAccessTab(worker, 'analytics'), false);
  assert.equal(canAccessTab(worker, 'accounts'), false);
  assert.equal(canAccessTab(worker, 'drive'), false);
  assert.equal(getDefaultTabForRole(worker), 'pos');
});

test('Business Owners only see their own bots and never another owner stores; unbound workers see zero stores', () => {
  const fleet: Array<Pick<StoreBot, 'id' | 'ownerUid'>> = [
    { id: 'bot1', ownerUid: 'owner-biz-1' },
    { id: 'bot4', ownerUid: 'owner-biz-1' },
    { id: 'bot2', ownerUid: 'owner-biz-2' },
    { id: 'bot5', ownerUid: 'owner-biz-2' },
    { id: 'bot6', ownerUid: 'owner-biz-2' },
    { id: 'bot3', ownerUid: 'owner-biz-3' },
  ];

  const owner1: UserAccountProfile = {
    uid: 'owner-biz-1',
    email: 'raka@nusantara.id',
    displayName: 'Raka Pratama',
    role: 'user',
    accountCategory: 'business_owner',
    status: 'active',
    authProvider: 'password',
    assignedStoreIds: ['bot1', 'bot4'],
    createdAt: '2026-11-28T00:00:00Z',
    updatedAt: '2026-11-28T00:00:00Z',
  };

  assert.deepEqual(getAccessibleStoreIds(owner1, fleet), ['bot1', 'bot4']);
  assert.equal(canManageStore(owner1, fleet[0]), true);
  assert.equal(canManageStore(owner1, fleet[2]), false);
  assert.equal(canEditStorePaymentCertification(owner1, fleet[0]), true);
  assert.equal(canEditStorePaymentCertification(owner1, fleet[2]), false);

  const workerBot1: UserAccountProfile = {
    ...owner1,
    uid: 'worker-1',
    email: 'siti@nusantara.id',
    accountCategory: 'worker',
    assignedStoreIds: ['bot1'],
  };
  assert.deepEqual(getAccessibleStoreIds(workerBot1, fleet), ['bot1']);
  assert.equal(canEditStorePaymentCertification(workerBot1, fleet[0]), false);

  const unboundUser: UserAccountProfile = {
    ...workerBot1,
    uid: 'unbound-1',
    assignedStoreIds: [],
  };
  assert.deepEqual(getAccessibleStoreIds(unboundUser, fleet), []);

  assert.equal(MAX_WORKERS_PER_STORE, 3);
  assert.equal(isWorkerWithinStoreQuota(2), true);
  assert.equal(isWorkerWithinStoreQuota(3), false);
});

test('validateBusinessOwnerRegistrationInput keeps NIB/SIUP optional for Digital-Only while enforcing URL, supplier, and fulfillment checks', () => {
  const missingExtra = validateBusinessOwnerRegistrationInput({
    displayName: 'Online Seller',
    email: 'online@seller.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1995-05-10',
    nationality: 'Indonesia',
    businessType: 'Digital Goods & PPOB',
    businessDescription: 'Selling verified prepaid digital vouchers and PLN tokens.',
    hasPhysicalStore: false,
  });
  assert.equal(missingExtra.valid, false);
  assert.match(missingExtra.error ?? '', /Without a physical store/i);

  // Digital-Only WITHOUT businessRegistrationId should now succeed cleanly
  const validOnlineNoNib = validateBusinessOwnerRegistrationInput({
    displayName: 'Dewi Kartika',
    email: 'dewi@kilat.id',
    password: 'StrongPassword123',
    whatsapp: '+6281987654321',
    dateOfBirth: '1993-02-14',
    nationality: 'Indonesia',
    businessType: 'PPOB & Digital Voucher',
    businessDescription: 'Licensed prepaid electricity token and cellular credit merchant.',
    hasPhysicalStore: false,
    onlineStoreUrl: 'https://tokopedia.com/kilat-pulsa-ppob',
    supplierProof: 'Official H2H Distributor Agreement with PT Mitra PPOB Nusantara',
    fulfillmentPlan: 'Automated webhook voucher delivery in under 30 seconds via WhatsApp CS backup',
  });
  assert.equal(validOnlineNoNib.valid, true);
  assert.equal(validOnlineNoNib.sanitized?.businessPresenceMode, 'online_digital');
  assert.equal(validOnlineNoNib.sanitized?.businessRegistrationId, undefined);

  // Digital-Only WITH a bogus placeholder ID should be rejected
  const invalidOnlineDummyNib = validateBusinessOwnerRegistrationInput({
    displayName: 'Dewi Kartika',
    email: 'dewi@kilat.id',
    password: 'StrongPassword123',
    whatsapp: '+6281987654321',
    dateOfBirth: '1993-02-14',
    nationality: 'Indonesia',
    businessType: 'PPOB & Digital Voucher',
    businessDescription: 'Licensed prepaid electricity token and cellular credit merchant.',
    hasPhysicalStore: false,
    onlineStoreUrl: 'https://tokopedia.com/kilat-pulsa-ppob',
    businessRegistrationId: '1234567890123',
    supplierProof: 'Official H2H Distributor Agreement with PT Mitra PPOB Nusantara',
    fulfillmentPlan: 'Automated webhook voucher delivery in under 30 seconds via WhatsApp CS backup',
  });
  assert.equal(invalidOnlineDummyNib.valid, false);

  // Digital-Only WITH a valid 13-digit OSS NIB succeeds
  const validOnlineWithNib = validateBusinessOwnerRegistrationInput({
    displayName: 'Dewi Kartika',
    email: 'dewi@kilat.id',
    password: 'StrongPassword123',
    whatsapp: '+6281987654321',
    dateOfBirth: '1993-02-14',
    nationality: 'Indonesia',
    businessType: 'PPOB & Digital Voucher',
    businessDescription: 'Licensed prepaid electricity token and cellular credit merchant.',
    hasPhysicalStore: false,
    onlineStoreUrl: 'https://tokopedia.com/kilat-pulsa-ppob',
    businessRegistrationId: 'NIB-9120408812345',
    supplierProof: 'Official H2H Distributor Agreement with PT Mitra PPOB Nusantara',
    fulfillmentPlan: 'Automated webhook voucher delivery in under 30 seconds via WhatsApp CS backup',
  });
  assert.equal(validOnlineWithNib.valid, true);
  assert.equal(validOnlineWithNib.sanitized?.businessRegistrationId, 'NIB-9120408812345');
});

test('validateBusinessOwnerRegistrationInput supports physical (with required hours & official NIB/SIUP), physical_and_digital, and freelance_student modes', () => {
  const missingHoursPhysical = validateBusinessOwnerRegistrationInput({
    displayName: 'Budi Santoso',
    email: 'budi@cafe.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1990-04-12',
    nationality: 'Indonesia',
    businessType: 'Specialty Coffee Counter',
    businessDescription: 'Fresh pour-over coffee counter with grab-and-go Discord preorders.',
    businessPresenceMode: 'physical',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Senopati No. 44, Jakarta Selatan',
  });
  assert.equal(missingHoursPhysical.valid, false);
  assert.match(missingHoursPhysical.error ?? '', /operating hours/i);

  const missingNibPhysical = validateBusinessOwnerRegistrationInput({
    displayName: 'Budi Santoso',
    email: 'budi@cafe.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1990-04-12',
    nationality: 'Indonesia',
    businessType: 'Specialty Coffee Counter',
    businessDescription: 'Fresh pour-over coffee counter with grab-and-go Discord preorders.',
    businessPresenceMode: 'physical',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Senopati No. 44, Jakarta Selatan',
    operatingHoursNote: 'Mon–Sun 08:00–21:00 WIB',
  });
  assert.equal(missingNibPhysical.valid, false);
  assert.match(missingNibPhysical.error ?? '', /NIB|SIUP|Business Registration ID/i);

  const fakeNibPhysical = validateBusinessOwnerRegistrationInput({
    displayName: 'Budi Santoso',
    email: 'budi@cafe.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1990-04-12',
    nationality: 'Indonesia',
    businessType: 'Specialty Coffee Counter',
    businessDescription: 'Fresh pour-over coffee counter with grab-and-go Discord preorders.',
    businessPresenceMode: 'physical',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Senopati No. 44, Jakarta Selatan',
    operatingHoursNote: 'Mon–Sun 08:00–21:00 WIB',
    businessRegistrationId: '0000000000000',
  });
  assert.equal(fakeNibPhysical.valid, false);

  const validPhysical = validateBusinessOwnerRegistrationInput({
    displayName: 'Budi Santoso',
    email: 'budi@cafe.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1990-04-12',
    nationality: 'Indonesia',
    businessType: 'Specialty Coffee Counter',
    businessDescription: 'Fresh pour-over coffee counter with grab-and-go Discord preorders.',
    businessPresenceMode: 'physical',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Senopati No. 44, Jakarta Selatan',
    operatingHoursNote: 'Mon–Sun 08:00–21:00 WIB',
    businessRegistrationId: 'NIB-9120301849102',
  });
  assert.equal(validPhysical.valid, true);
  assert.equal(validPhysical.sanitized?.businessPresenceMode, 'physical');
  assert.equal(validPhysical.sanitized?.operatingHoursNote, 'Mon–Sun 08:00–21:00 WIB');
  assert.equal(validPhysical.sanitized?.businessRegistrationId, 'NIB-9120301849102');

  const missingNibHybrid = validateBusinessOwnerRegistrationInput({
    displayName: 'Rina Wijaya',
    email: 'rina@hybridsnacks.id',
    password: 'StrongPassword123',
    whatsapp: '+6281299988877',
    dateOfBirth: '1992-07-19',
    nationality: 'Indonesia',
    businessType: 'Bakery & Online Gift Hampers',
    businessDescription: 'Walk-in bakery storefront with nationwide online courier dispatch.',
    businessPresenceMode: 'physical_and_digital',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Dago No. 88, Bandung',
    operatingHoursNote: 'Mon–Sat 09:00–20:00 WIB',
    onlineStoreUrl: 'https://tokopedia.com/rinabakery',
    fulfillmentPlan: 'Walk-in counter pickup plus same-day JNE/SiCepat courier dispatch.',
  });
  assert.equal(missingNibHybrid.valid, false);
  assert.match(missingNibHybrid.error ?? '', /NIB|SIUP|Business Registration ID/i);

  const validHybrid = validateBusinessOwnerRegistrationInput({
    displayName: 'Rina Wijaya',
    email: 'rina@hybridsnacks.id',
    password: 'StrongPassword123',
    whatsapp: '+6281299988877',
    dateOfBirth: '1992-07-19',
    nationality: 'Indonesia',
    businessType: 'Bakery & Online Gift Hampers',
    businessDescription: 'Walk-in bakery storefront with nationwide online courier dispatch.',
    businessPresenceMode: 'physical_and_digital',
    hasPhysicalStore: true,
    storeLocation: 'Jl. Dago No. 88, Bandung',
    operatingHoursNote: 'Mon–Sat 09:00–20:00 WIB',
    businessRegistrationId: 'SIUP-503/2026-BDG',
    onlineStoreUrl: 'https://tokopedia.com/rinabakery',
    fulfillmentPlan: 'Walk-in counter pickup plus same-day JNE/SiCepat courier dispatch.',
  });
  assert.equal(validHybrid.valid, true);
  assert.equal(validHybrid.sanitized?.businessPresenceMode, 'physical_and_digital');
  assert.equal(validHybrid.sanitized?.hasPhysicalStore, true);
  assert.equal(validHybrid.sanitized?.businessRegistrationId, 'SIUP-503/2026-BDG');

  // Student founder age 15 without NIB/NPWP: missing guardian contact fails cleanly
  const underageMissingVetting = validateBusinessOwnerRegistrationInput({
    displayName: 'Alya Putri',
    email: 'alya.crafts@student.id',
    password: 'StrongPassword123',
    whatsapp: '+6281355566677',
    dateOfBirth: '2011-05-10',
    nationality: 'Indonesia',
    businessType: 'Custom Keychain & Digital Stickers',
    businessDescription: 'Handmade acrylic keychains and custom digital emotes made after school.',
    businessPresenceMode: 'freelance_student',
    hasPhysicalStore: false,
    starterOccupation: 'student',
    starterProductCategory: 'Handmade Crafts & Digital Art',
    expectedBusinessModel: 'Pre-order custom commissions with 50% deposit and Friday batch delivery.',
    productOrServiceOrigin: 'Hand-drawn original artwork printed via local print shop in Bandung',
    primarySalesChannel: '@alyacrafts.id on Instagram & Discord',
    fulfillmentPlan: 'Packed every Friday & Saturday after school with photo proof sent via chat',
  });
  assert.equal(underageMissingVetting.valid, false);
  assert.match(underageMissingVetting.error ?? '', /under 17/i);

  // Freelance/Student missing expectedBusinessModel fails cleanly
  const missingModel = validateBusinessOwnerRegistrationInput({
    displayName: 'Alya Putri',
    email: 'alya.crafts@student.id',
    password: 'StrongPassword123',
    whatsapp: '+6281355566677',
    dateOfBirth: '2011-05-10',
    nationality: 'Indonesia',
    businessType: 'Custom Keychain & Digital Stickers',
    businessDescription: 'Handmade acrylic keychains and custom digital emotes made after school.',
    businessPresenceMode: 'freelance_student',
    hasPhysicalStore: false,
    starterOccupation: 'student',
    starterProductCategory: 'Handmade Crafts',
    expectedBusinessModel: '',
    productOrServiceOrigin: 'Hand-drawn original artwork printed via local print shop in Bandung',
    primarySalesChannel: '@alyacrafts.id on Instagram & Discord',
    fulfillmentPlan: 'Packed every Friday & Saturday after school with photo proof sent via chat',
    guardianOrSupervisorContact: 'Ibu Sari (Parent) +628112223344',
  });
  assert.equal(missingModel.valid, false);
  assert.match(missingModel.error ?? '', /Expected Business Model/i);

  const validStudentStarter = validateBusinessOwnerRegistrationInput({
    displayName: 'Alya Putri',
    email: 'alya.crafts@student.id',
    password: 'StrongPassword123',
    whatsapp: '+6281355566677',
    dateOfBirth: '2011-05-10',
    nationality: 'Indonesia',
    businessType: 'Custom Keychain & Digital Stickers',
    businessDescription: 'Handmade acrylic keychains and custom digital emotes made after school.',
    businessPresenceMode: 'freelance_student',
    hasPhysicalStore: false,
    starterOccupation: 'student',
    starterProductCategory: 'Handmade Crafts & Digital Art',
    expectedBusinessModel: 'Pre-order custom commissions with 50% deposit and Friday batch delivery.',
    productOrServiceOrigin: 'Hand-drawn original artwork printed via local print shop in Bandung',
    primarySalesChannel: '@alyacrafts.id on Instagram & Discord',
    fulfillmentPlan: 'Packed every Friday & Saturday after school with photo proof sent via chat',
    guardianOrSupervisorContact: 'Ibu Sari (Parent) +628112223344',
  });
  assert.equal(validStudentStarter.valid, true);
  assert.equal(validStudentStarter.sanitized?.businessPresenceMode, 'freelance_student');
  assert.equal(validStudentStarter.sanitized?.starterProductCategory, 'Handmade Crafts & Digital Art');
  assert.equal(validStudentStarter.sanitized?.businessRegistrationId, undefined);
});

test('validateWorkerRegistrationInput enforces targetStoreId, Special Bind Code, and jobRole', () => {
  const missingCode = validateWorkerRegistrationInput({
    displayName: 'Budi Staff',
    email: 'budi@staff.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1998-08-19',
    nationality: 'Indonesia',
    targetStoreId: 'bot1',
    boundInviteCode: 'AB',
    jobRole: 'Cashier',
  });
  assert.equal(missingCode.valid, false);

  const validWorker = validateWorkerRegistrationInput({
    displayName: 'Siti Kasir',
    email: 'siti@nusantara.id',
    password: 'StrongPassword123',
    whatsapp: '+6281234567890',
    dateOfBirth: '1999-03-11',
    nationality: 'Indonesia',
    targetStoreId: 'bot1',
    boundInviteCode: 'TSN-WRK-904122',
    jobRole: 'Inventory & POS Cashier',
    employerOwnerName: 'Raka Pratama',
  });
  assert.equal(validWorker.valid, true);
  assert.equal(validWorker.sanitized?.boundInviteCode, 'TSN-WRK-904122');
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
});

test('buildAccountDriveArchiveRecord places sanitized profile under Accounts/ with zero secrets', () => {
  const profile: UserAccountProfile = {
    uid: 'usr-1001',
    email: 'kasir@toko.id',
    displayName: 'Dina Kasir',
    role: 'user',
    accountCategory: 'worker',
    status: 'active',
    authProvider: 'password',
    assignedStoreIds: ['bot1'],
    whatsapp: '+62811223344',
    createdAt: '2026-11-28T01:00:00.000Z',
    updatedAt: '2026-11-28T01:00:00.000Z',
  };

  const record = buildAccountDriveArchiveRecord(profile, new Date('2026-11-28T10:00:00.000Z'));
  assert.equal(record.rootCategory, 'Accounts');
  assert.equal(record.folderPath, 'Accounts/users/');
  assert.equal(record.recordType, 'account');
  assert.equal('password' in record.payload, false);
  assert.equal(record.payload.accountCategory, 'worker');
});

test('summarizeAccounts computes exact counts across categories', () => {
  const accounts: UserAccountProfile[] = [
    {
      uid: 'owner-1',
      email: OWNER_ADMIN_EMAIL,
      displayName: 'Reynaldi Julian',
      role: 'owner',
      accountCategory: 'platform_owner',
      status: 'active',
      authProvider: 'google',
      assignedStoreIds: ['*'],
      driveSyncStatus: 'synced_drive',
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      uid: 'biz-1',
      email: 'raka@nusantara.id',
      displayName: 'Raka Pratama',
      role: 'user',
      accountCategory: 'business_owner',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: ['bot1', 'bot4'],
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      uid: 'wrk-1',
      email: 'b@store.id',
      displayName: 'Staff B',
      role: 'user',
      accountCategory: 'worker',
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
    businessOwnerCount: 1,
    workerCount: 1,
    activeUsersCount: 1,
    suspendedUsersCount: 1,
    syncedToDriveCount: 1,
  });
});
