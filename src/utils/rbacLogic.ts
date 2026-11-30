import type {
  AccountCategory,
  AccountRole,
  BusinessPresenceMode,
  DriveArchiveFile,
  StarterOccupationType,
  StoreBot,
  UserAccountProfile,
  WorkspaceNavTab,
} from '../types';
import { buildAccountArchiveFileName, formatDateStamp } from './driveNaming';
import { parseAndValidateBusinessRegistrationId } from './businessIdVerificationLogic';

/**
 * Sole Platform Owner/Admin email address.
 * Every other account is strictly non-platform-owner and cannot obtain platform-wide admin privileges.
 */
export const OWNER_ADMIN_EMAIL = 'reynaldijulian05@gmail.com';

export const MAX_WORKERS_PER_STORE = 3;
export const MAX_STORES_PER_BUSINESS_OWNER = 5;
export const VERIFICATION_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const ALL_WORKSPACE_TABS: readonly WorkspaceNavTab[] = [
  'station',
  'analytics',
  'pos',
  'simulator',
  'tracking',
  'drive',
  'architecture',
  'accounts',
  'settings',
] as const;

export const BUSINESS_OWNER_ALLOWED_TABS: readonly WorkspaceNavTab[] = [
  'station',
  'analytics',
  'pos',
  'simulator',
  'tracking',
  'architecture',
  'accounts',
  'settings',
] as const;

/**
 * Workers are strictly limited to POS stock/catalog/social links, Discord Bot Simulator,
 * Expedition Tracking, and personal Settings — never Main Station, Analytics, Merchant Certification,
 * Worker Binding Admin, Token Vault, or Store Creation.
 */
export const WORKER_ALLOWED_TABS: readonly WorkspaceNavTab[] = [
  'pos',
  'simulator',
  'tracking',
  'settings',
] as const;

export const USER_ALLOWED_TABS: readonly WorkspaceNavTab[] = WORKER_ALLOWED_TABS;

export const OWNER_ONLY_TABS: readonly WorkspaceNavTab[] = [
  'station',
  'analytics',
  'drive',
  'architecture',
  'accounts',
] as const;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return normalizeEmail(email) === OWNER_ADMIN_EMAIL;
}

/**
 * Resolves account role strictly by email allowlist.
 * Only reynaldijulian05@gmail.com may ever receive 'owner'.
 */
export function resolveRoleForEmail(email: string): AccountRole {
  return isOwnerEmail(email) ? 'owner' : 'user';
}

export function resolveAccountCategory(
  account: Pick<UserAccountProfile, 'email' | 'role' | 'accountCategory'>
): AccountCategory {
  if (account.role === 'owner' || isOwnerEmail(account.email)) {
    return 'platform_owner';
  }
  if (account.accountCategory === 'business_owner') {
    return 'business_owner';
  }
  return 'worker';
}

export function canAccessTab(
  roleOrAccount:
    | AccountRole
    | Pick<UserAccountProfile, 'email' | 'role' | 'accountCategory'>,
  tab: WorkspaceNavTab
): boolean {
  if (typeof roleOrAccount === 'string') {
    if (roleOrAccount === 'owner') return ALL_WORKSPACE_TABS.includes(tab);
    return USER_ALLOWED_TABS.includes(tab);
  }

  const category = resolveAccountCategory(roleOrAccount);
  if (category === 'platform_owner') {
    return ALL_WORKSPACE_TABS.includes(tab);
  }
  if (category === 'business_owner') {
    return BUSINESS_OWNER_ALLOWED_TABS.includes(tab);
  }
  return WORKER_ALLOWED_TABS.includes(tab);
}

export function getDefaultTabForRole(
  roleOrAccount:
    | AccountRole
    | Pick<UserAccountProfile, 'email' | 'role' | 'accountCategory'>
): WorkspaceNavTab {
  if (typeof roleOrAccount === 'string') {
    return roleOrAccount === 'owner' ? 'station' : 'pos';
  }
  const category = resolveAccountCategory(roleOrAccount);
  return category === 'worker' ? 'pos' : 'station';
}

export function canManageStore(
  account: Pick<
    UserAccountProfile,
    'uid' | 'email' | 'role' | 'accountCategory' | 'status' | 'assignedStoreIds'
  > | Pick<UserAccountProfile, 'role' | 'status' | 'assignedStoreIds'>,
  storeOrId: string | Pick<StoreBot, 'id' | 'ownerUid'>
): boolean {
  if (account.role === 'owner') return true;
  if (account.status !== 'active') return false;

  const storeId = typeof storeOrId === 'string' ? storeOrId : storeOrId.id;
  const storeOwnerUid = typeof storeOrId === 'string' ? undefined : storeOrId.ownerUid;

  if ('accountCategory' in account && account.accountCategory === 'business_owner') {
    if (storeOwnerUid && 'uid' in account && storeOwnerUid === account.uid) {
      return true;
    }
    return account.assignedStoreIds.filter((id) => id !== '*').includes(storeId);
  }

  // Workers (and legacy test objects): never grant access if '*' wildcard is absent unless explicitly matched
  if (!('accountCategory' in account) && account.assignedStoreIds.includes('*')) {
    return true;
  }
  return account.assignedStoreIds.filter((id) => id !== '*').includes(storeId);
}

export function getAccessibleStoreIds(
  account:
    | Pick<
        UserAccountProfile,
        'uid' | 'email' | 'role' | 'accountCategory' | 'status' | 'assignedStoreIds'
      >
    | Pick<UserAccountProfile, 'role' | 'status' | 'assignedStoreIds'>,
  storesOrIds: Array<string | Pick<StoreBot, 'id' | 'ownerUid'>>
): string[] {
  const normalized = storesOrIds.map((entry) =>
    typeof entry === 'string' ? { id: entry, ownerUid: undefined } : entry
  );

  if (account.role === 'owner') {
    return normalized.map((s) => s.id);
  }
  if (account.status !== 'active') {
    return [];
  }

  if ('accountCategory' in account && account.accountCategory === 'business_owner') {
    const ownedIds = new Set(account.assignedStoreIds.filter((id) => id !== '*'));
    return normalized
      .filter((s) => (s.ownerUid && 'uid' in account && s.ownerUid === account.uid) || ownedIds.has(s.id))
      .map((s) => s.id);
  }

  if (!('accountCategory' in account) && account.assignedStoreIds.includes('*')) {
    return normalized.map((s) => s.id);
  }

  const assignedSet = new Set(account.assignedStoreIds.filter((id) => id !== '*'));
  return normalized.filter((s) => assignedSet.has(s.id)).map((s) => s.id);
}

export function canBindWorkersForStore(
  account: Pick<
    UserAccountProfile,
    'uid' | 'email' | 'role' | 'accountCategory' | 'status' | 'assignedStoreIds'
  >,
  store: Pick<StoreBot, 'id' | 'ownerUid'>
): boolean {
  if (account.status !== 'active') return false;
  const category = resolveAccountCategory(account);
  if (category === 'platform_owner') return true;
  if (category !== 'business_owner') return false;
  return (
    store.ownerUid === account.uid ||
    account.assignedStoreIds.filter((id) => id !== '*').includes(store.id)
  );
}

export function canEditStorePaymentCertification(
  account: Pick<
    UserAccountProfile,
    'uid' | 'email' | 'role' | 'accountCategory' | 'status' | 'assignedStoreIds'
  >,
  store: Pick<StoreBot, 'id' | 'ownerUid'>
): boolean {
  return canBindWorkersForStore(account, store);
}

export function isWorkerWithinStoreQuota(activeOrPendingWorkerCount: number): boolean {
  return activeOrPendingWorkerCount < MAX_WORKERS_PER_STORE;
}

export interface RegistrationValidationResult {
  valid: boolean;
  error?: string;
  normalizedEmail?: string;
  displayName?: string;
  whatsapp?: string;
  businessNote?: string;
}

const EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const PHONE_PATTERN = /^\+?[0-9\-\s()]{8,20}$/;
const VALID_STARTER_OCCUPATIONS: readonly StarterOccupationType[] = [
  'student',
  'freelancer',
  'early_startup',
  'creator_hobbyist',
] as const;

export function parseAgeYears(dateOfBirth: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const parsed = new Date(`${dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - parsed.getUTCFullYear();
  const m = now.getUTCMonth() - parsed.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < parsed.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export function validatePublicRegistrationInput(input: {
  email: string;
  displayName: string;
  password: string;
  whatsapp?: string;
  businessNote?: string;
}): RegistrationValidationResult {
  const displayName = input.displayName.trim();
  const normalizedEmail = normalizeEmail(input.email);
  const password = input.password;

  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: 'Display name must be between 2 and 100 characters.' };
  }
  if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 160) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (isOwnerEmail(normalizedEmail)) {
    return {
      valid: false,
      error:
        'reynaldijulian05@gmail.com is reserved exclusively for the verified Owner/Admin account. Please use Google Sign-In or Owner Login.',
    };
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }

  const whatsapp = (input.whatsapp ?? '').trim().slice(0, 40);
  const businessNote = (input.businessNote ?? '').trim().slice(0, 200);

  return {
    valid: true,
    normalizedEmail,
    displayName,
    whatsapp: whatsapp || undefined,
    businessNote: businessNote || undefined,
  };
}

export interface BusinessOwnerRegistrationInput {
  displayName: string;
  email: string;
  password: string;
  whatsapp: string;
  dateOfBirth: string;
  nationality: string;
  businessType: string;
  businessDescription: string;
  hasPhysicalStore?: boolean;
  businessPresenceMode?: BusinessPresenceMode;
  storeLocation?: string;
  operatingHoursNote?: string;
  onlineStoreUrl?: string;
  businessRegistrationId?: string;
  supplierProof?: string;
  fulfillmentPlan?: string;
  starterOccupation?: StarterOccupationType;
  starterProductCategory?: string;
  expectedBusinessModel?: string;
  productOrServiceOrigin?: string;
  primarySalesChannel?: string;
  guardianOrSupervisorContact?: string;
}

export interface BusinessOwnerValidationResult {
  valid: boolean;
  error?: string;
  sanitized?: {
    displayName: string;
    email: string;
    whatsapp: string;
    dateOfBirth: string;
    nationality: string;
    businessType: string;
    businessDescription: string;
    hasPhysicalStore: boolean;
    businessPresenceMode: BusinessPresenceMode;
    storeLocation?: string;
    operatingHoursNote?: string;
    onlineStoreUrl?: string;
    businessRegistrationId?: string;
    supplierProof?: string;
    fulfillmentPlan?: string;
    starterOccupation?: StarterOccupationType;
    starterProductCategory?: string;
    expectedBusinessModel?: string;
    productOrServiceOrigin?: string;
    primarySalesChannel?: string;
    guardianOrSupervisorContact?: string;
  };
}

export function resolveBusinessPresenceMode(input: {
  businessPresenceMode?: BusinessPresenceMode;
  hasPhysicalStore?: boolean;
}): BusinessPresenceMode {
  if (
    input.businessPresenceMode === 'physical' ||
    input.businessPresenceMode === 'online_digital' ||
    input.businessPresenceMode === 'physical_and_digital' ||
    input.businessPresenceMode === 'freelance_student'
  ) {
    return input.businessPresenceMode;
  }
  return input.hasPhysicalStore ? 'physical' : 'online_digital';
}

export function validateBusinessOwnerRegistrationInput(
  input: BusinessOwnerRegistrationInput
): BusinessOwnerValidationResult {
  const base = validatePublicRegistrationInput({
    email: input.email,
    displayName: input.displayName,
    password: input.password,
    whatsapp: input.whatsapp,
  });
  if (!base.valid || !base.normalizedEmail || !base.displayName) {
    return { valid: false, error: base.error };
  }

  const phone = (input.whatsapp ?? '').trim();
  if (!PHONE_PATTERN.test(phone)) {
    return {
      valid: false,
      error: 'Business Owners must provide a valid mobile / WhatsApp number (8-20 digits).',
    };
  }

  const presenceMode = resolveBusinessPresenceMode(input);
  const dob = (input.dateOfBirth ?? '').trim();
  const age = parseAgeYears(dob);
  const minAge = presenceMode === 'freelance_student' ? 13 : 17;

  if (age === null || age < minAge || age > 105) {
    return {
      valid: false,
      error:
        presenceMode === 'freelance_student'
          ? 'Enter a valid Date of Birth (minimum age 13 years for Student / Freelance Starter).'
          : 'Enter a valid Date of Birth (minimum age 17 years for Physical / Commercial KYC).',
    };
  }

  const nationality = (input.nationality ?? '').trim().slice(0, 60);
  if (nationality.length < 2) {
    return { valid: false, error: 'Nationality / citizenship is required.' };
  }

  const businessType = (input.businessType ?? '').trim().slice(0, 80);
  if (businessType.length < 3) {
    return { valid: false, error: 'Specify what kind of business or project you operate.' };
  }

  const businessDescription = (input.businessDescription ?? '').trim().slice(0, 400);
  if (businessDescription.length < 12) {
    return {
      valid: false,
      error: 'Provide a clear business description (at least 12 characters).',
    };
  }

  if (presenceMode === 'physical') {
    const storeLocation = (input.storeLocation ?? '').trim().slice(0, 200);
    if (storeLocation.length < 6) {
      return {
        valid: false,
        error: 'Enter your physical store street address and city.',
      };
    }
    const operatingHoursNote = (input.operatingHoursNote ?? '').trim().slice(0, 160);
    if (operatingHoursNote.length < 5) {
      return {
        valid: false,
        error: 'Enter your physical store operating hours (e.g., Mon–Sat 09:00–20:00 WIB).',
      };
    }
    const businessRegistrationIdRaw = (input.businessRegistrationId ?? '').trim().slice(0, 80);
    if (!businessRegistrationIdRaw) {
      return {
        valid: false,
        error:
          'For Physical Storefront businesses, enter your NIB (13-digit OSS), SIUP, or official Business Registration ID.',
      };
    }
    const parsedPhysicalId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw);
    if (!parsedPhysicalId.valid) {
      return {
        valid: false,
        error:
          parsedPhysicalId.reason ??
          'For Physical Storefront businesses, enter a valid NIB, SIUP, NPWP, or AHU registration ID.',
      };
    }
    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: true,
        businessPresenceMode: 'physical',
        storeLocation,
        operatingHoursNote,
        businessRegistrationId: parsedPhysicalId.normalizedId,
      },
    };
  }

  if (presenceMode === 'physical_and_digital') {
    const storeLocation = (input.storeLocation ?? '').trim().slice(0, 200);
    if (storeLocation.length < 6) {
      return {
        valid: false,
        error: 'Enter your physical store street address and city.',
      };
    }
    const operatingHoursNote = (input.operatingHoursNote ?? '').trim().slice(0, 160);
    if (operatingHoursNote.length < 5) {
      return {
        valid: false,
        error: 'Enter your physical store operating hours (e.g., Mon–Sat 09:00–20:00 WIB).',
      };
    }
    const businessRegistrationIdRaw = (input.businessRegistrationId ?? '').trim().slice(0, 80);
    if (!businessRegistrationIdRaw) {
      return {
        valid: false,
        error:
          'For Physical + Digital businesses, enter your NIB (13-digit OSS), SIUP, or official Business Registration ID.',
      };
    }
    const parsedHybridId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw);
    if (!parsedHybridId.valid) {
      return {
        valid: false,
        error:
          parsedHybridId.reason ??
          'For Physical + Digital businesses, enter a valid NIB, SIUP, NPWP, or AHU registration ID.',
      };
    }
    const onlineStoreUrl = (input.onlineStoreUrl ?? '').trim().slice(0, 200);
    if (!/^https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(onlineStoreUrl)) {
      return {
        valid: false,
        error:
          'For Physical + Digital operations, enter your official HTTPS store or marketplace link.',
      };
    }
    const fulfillmentPlan = (input.fulfillmentPlan ?? '').trim().slice(0, 200);
    if (fulfillmentPlan.length < 8) {
      return {
        valid: false,
        error:
          'Describe both pickup counter and online delivery fulfillment workflows (min 8 chars).',
      };
    }
    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: true,
        businessPresenceMode: 'physical_and_digital',
        storeLocation,
        operatingHoursNote,
        onlineStoreUrl,
        fulfillmentPlan,
        businessRegistrationId: parsedHybridId.normalizedId,
        supplierProof: (input.supplierProof ?? '').trim().slice(0, 200) || undefined,
      },
    };
  }

  if (presenceMode === 'freelance_student') {
    const starterOccupation = input.starterOccupation;
    if (!starterOccupation || !VALID_STARTER_OCCUPATIONS.includes(starterOccupation)) {
      return {
        valid: false,
        error:
          'Select your Primary Occupation (Student, Freelancer, Early Startup, or Independent Creator).',
      };
    }
    const starterProductCategory = (input.starterProductCategory ?? '').trim().slice(0, 80);
    if (starterProductCategory.length < 2) {
      return {
        valid: false,
        error:
          'Specify your Product Category (e.g., Handmade Crafts, Digital Goods, Food & Snacks).',
      };
    }
    const expectedBusinessModel = (input.expectedBusinessModel ?? '').trim().slice(0, 200);
    if (expectedBusinessModel.length < 8) {
      return {
        valid: false,
        error:
          'Describe your Expected Business Model (e.g., made-to-order commissions, digital downloads, weekend drops).',
      };
    }
    const productOrServiceOrigin = (input.productOrServiceOrigin ?? '').trim().slice(0, 240);
    if (productOrServiceOrigin.length < 12) {
      return {
        valid: false,
        error:
          'Explain what products or services you make or resell and where they come from (min 12 chars).',
      };
    }
    const primarySalesChannel = (input.primarySalesChannel ?? '').trim().slice(0, 160);
    if (primarySalesChannel.length < 4) {
      return {
        valid: false,
        error:
          'Provide your primary sales channel, social profile, or Discord server handle where customers reach you.',
      };
    }
    const fulfillmentPlan = (input.fulfillmentPlan ?? '').trim().slice(0, 200);
    if (fulfillmentPlan.length < 10) {
      return {
        valid: false,
        error:
          'Describe how buyers receive their order, turnaround time, and how disputes/refunds are handled.',
      };
    }

    const guardianContact = (input.guardianOrSupervisorContact ?? '').trim().slice(0, 120);
    if (age < 17 && guardianContact.length < 8) {
      return {
        valid: false,
        error:
          'Founders under 17 must provide a parent, guardian, or faculty advisor name & reachable contact number.',
      };
    }

    return {
      valid: true,
      sanitized: {
        displayName: base.displayName,
        email: base.normalizedEmail,
        whatsapp: phone,
        dateOfBirth: dob,
        nationality,
        businessType,
        businessDescription,
        hasPhysicalStore: false,
        businessPresenceMode: 'freelance_student',
        starterOccupation,
        starterProductCategory,
        expectedBusinessModel,
        productOrServiceOrigin,
        primarySalesChannel,
        fulfillmentPlan,
        guardianOrSupervisorContact: guardianContact || undefined,
        onlineStoreUrl: (input.onlineStoreUrl ?? '').trim().slice(0, 200) || undefined,
        businessRegistrationId:
          (input.businessRegistrationId ?? '').trim().slice(0, 80) || undefined,
      },
    };
  }

  // Online / Digital Only -> NIB / SIUP / Business ID is optional; validate official format only if provided
  const onlineStoreUrl = (input.onlineStoreUrl ?? '').trim().slice(0, 200);
  if (!/^https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(onlineStoreUrl)) {
    return {
      valid: false,
      error:
        'Without a physical store, provide a valid HTTPS official marketplace/website link for legitimacy verification.',
    };
  }
  const businessRegistrationIdRaw = (input.businessRegistrationId ?? '').trim().slice(0, 80);
  let normalizedOptionalId: string | undefined;
  if (businessRegistrationIdRaw) {
    const parsedOnlineId = parseAndValidateBusinessRegistrationId(businessRegistrationIdRaw);
    if (!parsedOnlineId.valid) {
      return {
        valid: false,
        error:
          parsedOnlineId.reason ??
          'If providing an optional Business Registration ID, enter a valid NIB (13-digit OSS), SIUP, NPWP, or AHU number.',
      };
    }
    normalizedOptionalId = parsedOnlineId.normalizedId;
  }
  const supplierProof = (input.supplierProof ?? '').trim().slice(0, 200);
  if (supplierProof.length < 8) {
    return {
      valid: false,
      error:
        'Without a physical store, explain your supplier or inventory verification source.',
    };
  }
  const fulfillmentPlan = (input.fulfillmentPlan ?? '').trim().slice(0, 200);
  if (fulfillmentPlan.length < 8) {
    return {
      valid: false,
      error:
        'Without a physical store, describe your customer support & order fulfillment workflow.',
    };
  }

  return {
    valid: true,
    sanitized: {
      displayName: base.displayName,
      email: base.normalizedEmail,
      whatsapp: phone,
      dateOfBirth: dob,
      nationality,
      businessType,
      businessDescription,
      hasPhysicalStore: false,
      businessPresenceMode: 'online_digital',
      onlineStoreUrl,
      businessRegistrationId: normalizedOptionalId,
      supplierProof,
      fulfillmentPlan,
    },
  };
}

export interface WorkerRegistrationInput {
  displayName: string;
  email: string;
  password: string;
  whatsapp: string;
  dateOfBirth: string;
  nationality: string;
  targetStoreId: string;
  boundInviteCode: string;
  jobRole: string;
  employerOwnerName?: string;
}

export interface WorkerValidationResult {
  valid: boolean;
  error?: string;
  sanitized?: {
    displayName: string;
    email: string;
    whatsapp: string;
    dateOfBirth: string;
    nationality: string;
    targetStoreId: string;
    boundInviteCode: string;
    jobRole: string;
    employerOwnerName?: string;
  };
}

export function validateWorkerRegistrationInput(
  input: WorkerRegistrationInput
): WorkerValidationResult {
  const base = validatePublicRegistrationInput({
    email: input.email,
    displayName: input.displayName,
    password: input.password,
    whatsapp: input.whatsapp,
  });
  if (!base.valid || !base.normalizedEmail || !base.displayName) {
    return { valid: false, error: base.error };
  }

  const phone = (input.whatsapp ?? '').trim();
  if (!PHONE_PATTERN.test(phone)) {
    return {
      valid: false,
      error: 'Workers must provide a valid mobile / WhatsApp number.',
    };
  }

  const dob = (input.dateOfBirth ?? '').trim();
  const age = parseAgeYears(dob);
  if (age === null || age < 17 || age > 105) {
    return {
      valid: false,
      error: 'Enter a valid Date of Birth (minimum age 17 years).',
    };
  }

  const nationality = (input.nationality ?? '').trim().slice(0, 60);
  if (nationality.length < 2) {
    return { valid: false, error: 'Nationality is required.' };
  }

  const targetStoreId = (input.targetStoreId ?? '').trim().slice(0, 40);
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(targetStoreId)) {
    return {
      valid: false,
      error: 'Enter the valid Store / Bot ID you are assigned to manage (e.g., bot1).',
    };
  }

  const boundInviteCode = (input.boundInviteCode ?? '').trim().toUpperCase().slice(0, 32);
  if (boundInviteCode.length < 6) {
    return {
      valid: false,
      error: 'Enter the Special Worker Binding Code issued by your Business Owner.',
    };
  }

  const jobRole = (input.jobRole ?? '').trim().slice(0, 80);
  if (jobRole.length < 2) {
    return { valid: false, error: 'Specify your job role (e.g., Cashier, Stock Admin, Support).' };
  }

  return {
    valid: true,
    sanitized: {
      displayName: base.displayName,
      email: base.normalizedEmail,
      whatsapp: phone,
      dateOfBirth: dob,
      nationality,
      targetStoreId,
      boundInviteCode,
      jobRole,
      employerOwnerName: (input.employerOwnerName ?? '').trim().slice(0, 100) || undefined,
    },
  };
}

/**
 * Builds a strictly sanitized Google Drive archive record for the `Accounts/` folder.
 * Never includes password hashes, salts, OAuth tokens, or session secrets.
 */
export function buildAccountDriveArchiveRecord(
  account: UserAccountProfile,
  date: Date = new Date()
): DriveArchiveFile {
  const dateStamp = formatDateStamp(date);
  const { fileName, recordId, folderPath } = buildAccountArchiveFileName({
    uid: account.uid,
    displayName: account.displayName,
    role: account.role,
    dateStamp,
  });

  const safeFolderSegment = account.role === 'owner' ? 'owner' : 'users';

  return {
    id: `acc-drv-${account.uid}-${date.getTime()}`,
    fileName,
    rootCategory: 'Accounts',
    folderPath,
    storeId: safeFolderSegment,
    storeName: account.role === 'owner' ? 'Owner Admin Account' : 'Store User Accounts',
    customerId: account.uid,
    customerName: account.displayName,
    intentTag: 'account-profile',
    recordType: 'account',
    recordId,
    createdAt: date.toISOString(),
    syncStatus: account.driveSyncStatus ?? 'saved_local_mirror',
    driveFileId: account.driveAccountFileId,
    payload: {
      schema: 'TSNChatbot.AccountProfile.v2',
      uid: account.uid,
      email: account.email,
      contactEmail: account.contactEmail ?? null,
      displayName: account.displayName,
      role: account.role,
      accountCategory: resolveAccountCategory(account),
      status: account.status,
      authProvider: account.authProvider,
      assignedStoreIds: account.assignedStoreIds,
      whatsapp: account.whatsapp ?? null,
      businessType: account.businessType ?? null,
      businessPresenceMode: account.businessPresenceMode ?? null,
      starterOccupation: account.starterOccupation ?? null,
      starterProductCategory: account.starterProductCategory ?? null,
      expectedBusinessModel: account.expectedBusinessModel ?? null,
      primarySalesChannel: account.primarySalesChannel ?? null,
      businessNote: account.businessNote ?? null,
      jobRole: account.jobRole ?? null,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      lastLoginAt: account.lastLoginAt ?? null,
    },
  };
}

export interface AccountsSummaryMetrics {
  totalAccounts: number;
  ownerCount: number;
  businessOwnerCount: number;
  workerCount: number;
  activeUsersCount: number;
  suspendedUsersCount: number;
  syncedToDriveCount: number;
}

export function summarizeAccounts(accounts: UserAccountProfile[]): AccountsSummaryMetrics {
  let ownerCount = 0;
  let businessOwnerCount = 0;
  let workerCount = 0;
  let activeUsersCount = 0;
  let suspendedUsersCount = 0;
  let syncedToDriveCount = 0;

  for (const acc of accounts) {
    const category = resolveAccountCategory(acc);
    if (category === 'platform_owner') {
      ownerCount += 1;
    } else {
      if (category === 'business_owner') businessOwnerCount += 1;
      else workerCount += 1;
      if (acc.status === 'active') activeUsersCount += 1;
      else suspendedUsersCount += 1;
    }
    if (acc.driveSyncStatus === 'synced_drive' || Boolean(acc.driveAccountFileId)) {
      syncedToDriveCount += 1;
    }
  }

  return {
    totalAccounts: accounts.length,
    ownerCount,
    businessOwnerCount,
    workerCount,
    activeUsersCount,
    suspendedUsersCount,
    syncedToDriveCount,
  };
}
