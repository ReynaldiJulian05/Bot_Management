import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  AccountCategory,
  AccountStatus,
  BusinessPresenceMode,
  DriveArchiveFile,
  ExploreDemoCredentials,
  FormSubmissionSecurityTelemetry,
  StarterOccupationType,
  StoreBot,
  UserAccountProfile,
} from '../src/types';
import {
  OWNER_ADMIN_EMAIL,
  buildAccountDriveArchiveRecord,
  isOwnerEmail,
  normalizeEmail,
  resolveAccountCategory,
  validateBusinessOwnerRegistrationInput,
  validateWorkerRegistrationInput,
} from '../src/utils/rbacLogic';
import {
  buildDeviceFingerprint,
  evaluateLoginSecurityEvent,
  parseDeviceContextFromHeaders,
  resolveIpGeoLocation,
} from '../src/utils/activitySecurityLogic';
import { normalizeIpAddress } from '../src/utils/securityTelemetryLogic';
import {
  validatePasswordChangeInput,
  validateProfileSettingsInput,
} from '../src/utils/accountSettingsLogic';
import {
  googleDriveService,
  type DriveRootFolderMap,
} from './googleDriveService';
import { multiTenantSecurityService } from './multiTenantSecurityService';
import {
  verifyBusinessIdAgainstOfficialSources,
  verifySignedBusinessIdToken,
} from './businessRegistryVerifier';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_SANDBOX_TTL_MS,
  isDemoAccountExpired,
} from '../src/utils/exploreDemoLogic';

interface StoredAccountRecord extends UserAccountProfile {
  passwordSalt?: string;
  passwordHash?: string;
}

interface SessionTokenPayload {
  uid: string;
  email: string;
  role: 'owner' | 'user';
  accountCategory: AccountCategory;
  exp: number;
}

const ACCOUNTS_DIR = path.resolve(process.cwd(), 'data', 'accounts');
const ACCOUNTS_FILE = path.resolve(ACCOUNTS_DIR, 'accounts.json');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? '').trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_FALLBACK_SECRET;
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const candidateHex = crypto.scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(candidateHex, 'hex');
  const b = Buffer.from(expectedHashHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function safeCompareSecret(aStr: string, bStr: string): boolean {
  const a = crypto.createHash('sha256').update(aStr).digest();
  const b = crypto.createHash('sha256').update(bStr).digest();
  return crypto.timingSafeEqual(a, b);
}

function toPublicProfile(record: StoredAccountRecord): UserAccountProfile {
  const isPlatformOwner = isOwnerEmail(record.email);
  const envOwnerPwdConfigured =
    isPlatformOwner && Boolean((process.env.OWNER_ADMIN_PASSWORD ?? '').trim());
  const category = resolveAccountCategory({
    email: record.email,
    role: isPlatformOwner ? 'owner' : 'user',
    accountCategory: record.accountCategory,
  });

  return {
    uid: record.uid,
    email: record.email,
    contactEmail: record.contactEmail,
    displayName: record.displayName,
    role: isPlatformOwner ? 'owner' : 'user',
    accountCategory: category,
    status: isPlatformOwner ? 'active' : record.status,
    authProvider: record.authProvider,
    hasPassword: Boolean(record.passwordHash && record.passwordSalt) || envOwnerPwdConfigured,
    assignedStoreIds: isPlatformOwner
      ? ['*']
      : [...record.assignedStoreIds.filter((id) => id !== '*')],
    whatsapp: record.whatsapp,
    businessNote: record.businessNote,
    dateOfBirth: record.dateOfBirth,
    nationality: record.nationality,
    businessType: record.businessType,
    businessDescription: record.businessDescription,
    hasPhysicalStore: record.hasPhysicalStore,
    businessPresenceMode: record.businessPresenceMode,
    storeLocation: record.storeLocation,
    operatingHoursNote: record.operatingHoursNote,
    onlineStoreUrl: record.onlineStoreUrl,
    businessRegistrationId: record.businessRegistrationId,
    businessIdVerification: record.businessIdVerification,
    supplierProof: record.supplierProof,
    fulfillmentPlan: record.fulfillmentPlan,
    starterOccupation: record.starterOccupation,
    starterProductCategory: record.starterProductCategory,
    expectedBusinessModel: record.expectedBusinessModel,
    productOrServiceOrigin: record.productOrServiceOrigin,
    primarySalesChannel: record.primarySalesChannel,
    guardianOrSupervisorContact: record.guardianOrSupervisorContact,
    targetStoreId: record.targetStoreId,
    jobRole: record.jobRole,
    boundInviteCode: record.boundInviteCode,
    employerOwnerUid: record.employerOwnerUid,
    employerOwnerName: record.employerOwnerName,
    emailVerified: record.emailVerified,
    phoneVerified: record.phoneVerified,
    firstSignInCompleted: record.firstSignInCompleted,
    autoLoginEnabled: record.autoLoginEnabled,
    lastSubmissionClassification: record.lastSubmissionClassification,
    lastKnownIp: record.lastKnownIp,
    knownDeviceFingerprints: record.knownDeviceFingerprints,
    isDemoAccount: record.isDemoAccount,
    demoExpiresAt: record.demoExpiresAt,
    driveAccountFileId: record.driveAccountFileId,
    driveArchiveFileName: record.driveArchiveFileName,
    driveSyncStatus: record.driveSyncStatus,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastLoginAt: record.lastLoginAt,
  };
}

export function issueSessionToken(account: UserAccountProfile): string {
  const isPlatformOwner = isOwnerEmail(account.email);
  const category = resolveAccountCategory(account);
  const payload: SessionTokenPayload = {
    uid: account.uid,
    email: account.email,
    role: isPlatformOwner ? 'owner' : 'user',
    accountCategory: category,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `tsn_v1.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'tsn_v1') return null;
  const [, encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionTokenPayload;
    if (!parsed.uid || !parsed.email || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return {
      ...parsed,
      role: isOwnerEmail(parsed.email) ? 'owner' : 'user',
      accountCategory: isOwnerEmail(parsed.email)
        ? 'platform_owner'
        : parsed.accountCategory ?? 'worker',
    };
  } catch {
    return null;
  }
}

export interface RegisterPublicAccountPayload {
  accountCategory: 'business_owner' | 'worker';
  email: string;
  displayName: string;
  password: string;
  whatsapp: string;
  dateOfBirth: string;
  nationality: string;
  businessNote?: string;
  // Business Owner fields
  businessType?: string;
  businessDescription?: string;
  hasPhysicalStore?: boolean;
  businessPresenceMode?: BusinessPresenceMode;
  storeLocation?: string;
  operatingHoursNote?: string;
  onlineStoreUrl?: string;
  businessRegistrationId?: string;
  businessIdVerificationToken?: string;
  supplierProof?: string;
  fulfillmentPlan?: string;
  starterOccupation?: StarterOccupationType;
  starterProductCategory?: string;
  expectedBusinessModel?: string;
  productOrServiceOrigin?: string;
  primarySalesChannel?: string;
  guardianOrSupervisorContact?: string;
  // Worker fields
  targetStoreId?: string;
  boundInviteCode?: string;
  jobRole?: string;
  employerOwnerName?: string;
  // Anti-bot verification & device metadata
  captchaToken?: string;
  captchaAnswer?: string;
  secondCaptchaToken?: string;
  secondCaptchaAnswer?: string;
  honeypot?: string;
  formFillDurationMs?: number;
  ipAddress?: string;
  userAgent?: string;
  headers?: Record<string, string | string[] | undefined>;
}

class AccountAuthService {
  private cache: StoredAccountRecord[] | null = null;

  private async loadRecords(): Promise<StoredAccountRecord[]> {
    const nowMs = Date.now();
    if (this.cache) {
      const pruned = this.cache.filter((r) => !isDemoAccountExpired(r, nowMs));
      if (pruned.length !== this.cache.length) {
        await this.persistRecords(pruned);
      }
      return this.cache;
    }

    let loaded: StoredAccountRecord[] = [];
    try {
      const raw = await fs.readFile(ACCOUNTS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        loaded = parsed as StoredAccountRecord[];
      }
    } catch {
      loaded = [];
    }

    let changed = false;
    const activeLoaded = loaded.filter((r) => !isDemoAccountExpired(r, nowMs));
    if (activeLoaded.length !== loaded.length) {
      loaded = activeLoaded;
      changed = true;
    }
    const now = new Date(nowMs).toISOString();

    if (!loaded.some((item) => isOwnerEmail(item.email))) {
      const ownerRecord: StoredAccountRecord = {
        uid: 'owner-reynaldi',
        email: OWNER_ADMIN_EMAIL,
        displayName: 'Reynaldi Julian (Owner)',
        role: 'owner',
        accountCategory: 'platform_owner',
        status: 'active',
        authProvider: 'google',
        assignedStoreIds: ['*'],
        businessNote: 'Sole Platform Owner / Admin Account',
        driveSyncStatus: 'saved_local_mirror',
        createdAt: now,
        updatedAt: now,
      };
      loaded.unshift(ownerRecord);
      changed = true;
      void this.archiveProfileToDrive(ownerRecord).catch(() => {});
    }

    // Seed isolated Business Owner metadata profiles (strictly NO hardcoded passwords)
    const seedBizOwners: Array<StoredAccountRecord> = [
      {
        uid: 'owner-biz-1',
        email: 'raka.owner@nusantara.id',
        displayName: 'Raka Pratama',
        role: 'user',
        accountCategory: 'business_owner',
        status: 'active',
        authProvider: 'password',
        assignedStoreIds: ['bot1', 'bot4'],
        whatsapp: '+6281234567890',
        dateOfBirth: '1991-06-14',
        nationality: 'Indonesia',
        businessType: 'Android Smartphones & Gaming Gear',
        businessDescription: 'Authorized electronics & esports accessories retail group (2 bots).',
        hasPhysicalStore: true,
        storeLocation: 'Ruko Mangga Dua Mall Lt. 2 No. 18, Jakarta Pusat',
        businessRegistrationId: 'NIB-9120408811002',
        businessNote: 'Business Owner 1 (bot1, bot4)',
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: 'saved_local_mirror',
        createdAt: '2026-11-23T09:00:00Z',
        updatedAt: '2026-11-23T09:00:00Z',
      },
      {
        uid: 'owner-biz-2',
        email: 'dewi.owner@kilat.id',
        displayName: 'Dewi Kartika',
        role: 'user',
        accountCategory: 'business_owner',
        status: 'active',
        authProvider: 'password',
        assignedStoreIds: ['bot2', 'bot5', 'bot6'],
        whatsapp: '+6281987654321',
        dateOfBirth: '1993-02-19',
        nationality: 'Indonesia',
        businessType: 'PPOB Digital & Fiber Billing',
        businessDescription: 'Automated PLN, pulsa, game voucher & internet billing merchant (3 bots).',
        hasPhysicalStore: false,
        onlineStoreUrl: 'https://www.tokopedia.com/kilat-pulsa-ppob',
        businessRegistrationId: 'NIB-8120309944120',
        supplierProof: 'Verified H2H PPOB Aggregator Agreement',
        fulfillmentPlan: 'Automated webhook delivery with 24/7 WhatsApp support',
        businessNote: 'Business Owner 2 (bot2, bot5, bot6)',
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: 'saved_local_mirror',
        createdAt: '2026-11-24T08:00:00Z',
        updatedAt: '2026-11-24T08:00:00Z',
      },
      {
        uid: 'owner-biz-3',
        email: 'kevin.owner@apex.id',
        displayName: 'Kevin Wijaya',
        role: 'user',
        accountCategory: 'business_owner',
        status: 'active',
        authProvider: 'password',
        assignedStoreIds: ['bot3'],
        whatsapp: '+6281122334455',
        dateOfBirth: '1997-09-05',
        nationality: 'Indonesia',
        businessType: 'Esports Coaching & Boosting',
        businessDescription: 'Competitive rank coaching & duo queue service desk (1 bot).',
        hasPhysicalStore: false,
        onlineStoreUrl: 'https://instagram.com/apexboost.id',
        businessRegistrationId: 'NPWP-4412088192000',
        supplierProof: 'Contracted pro esports roster roster ID verification',
        fulfillmentPlan: 'Discord private ticket queue with verified booster assignments',
        businessNote: 'Business Owner 3 (bot3)',
        emailVerified: true,
        phoneVerified: true,
        driveSyncStatus: 'saved_local_mirror',
        createdAt: '2026-11-24T14:22:00Z',
        updatedAt: '2026-11-24T14:22:00Z',
      },
    ];

    for (const seed of seedBizOwners) {
      if (!loaded.some((r) => r.uid === seed.uid || normalizeEmail(r.email) === normalizeEmail(seed.email))) {
        loaded.push(seed);
        changed = true;
      }
    }

    if (changed) {
      await this.persistRecords(loaded);
    }

    this.cache = loaded;
    return loaded;
  }

  private async persistRecords(records: StoredAccountRecord[]): Promise<void> {
    if (!ACCOUNTS_FILE.startsWith(ACCOUNTS_DIR + path.sep)) {
      throw new Error('Blocked account persistence path outside confined data directory.');
    }
    await fs.mkdir(ACCOUNTS_DIR, { recursive: true });
    await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(records, null, 2), 'utf8');
    this.cache = records;
  }

  private async archiveProfileToDrive(
    record: StoredAccountRecord,
    options?: {
      oauthAccessToken?: string;
      userRootFolderIds?: Partial<DriveRootFolderMap>;
    }
  ): Promise<DriveArchiveFile> {
    const publicProfile = toPublicProfile(record);
    const archiveRecord = buildAccountDriveArchiveRecord(publicProfile);
    const saved = await googleDriveService.saveArchiveRecord(archiveRecord, options);

    record.driveSyncStatus = saved.syncStatus;
    record.driveArchiveFileName = archiveRecord.fileName;
    if (saved.driveFileId) {
      record.driveAccountFileId = saved.driveFileId;
    }

    return {
      ...archiveRecord,
      syncStatus: saved.syncStatus,
      driveFileId: saved.driveFileId,
      driveWebViewLink: saved.driveWebViewLink,
    };
  }

  public async getAccountByUid(uid: string): Promise<UserAccountProfile | null> {
    const records = await this.loadRecords();
    const found = records.find((r) => r.uid === uid);
    return found ? toPublicProfile(found) : null;
  }

  public async listAllAccounts(): Promise<UserAccountProfile[]> {
    const records = await this.loadRecords();
    return records.map(toPublicProfile);
  }

  public async listAccountsForActor(
    actor: UserAccountProfile,
    allStores: StoreBot[]
  ): Promise<UserAccountProfile[]> {
    const records = await this.loadRecords();
    if (actor.role === 'owner' || isOwnerEmail(actor.email)) {
      return records.map(toPublicProfile);
    }
    if (resolveAccountCategory(actor) !== 'business_owner') {
      return [];
    }
    const ownedStoreIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return records
      .filter((r) => {
        if (r.uid === actor.uid) return true;
        if (r.employerOwnerUid === actor.uid) return true;
        return r.assignedStoreIds.some((id) => ownedStoreIds.has(id));
      })
      .map(toPublicProfile);
  }

  public async appendOwnedStoreToAccount(
    ownerUid: string,
    newStoreId: string
  ): Promise<UserAccountProfile | null> {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === ownerUid);
    if (!record) return null;

    if (!record.assignedStoreIds.includes(newStoreId) && !isOwnerEmail(record.email)) {
      record.assignedStoreIds = [...record.assignedStoreIds.filter((id) => id !== '*'), newStoreId];
      record.updatedAt = new Date().toISOString();
      await this.persistRecords(records);
    }
    return toPublicProfile(record);
  }

  public async removeStoreFromAccountBindings(storeId: string, workerUid?: string, workerEmail?: string): Promise<void> {
    const records = await this.loadRecords();
    let changed = false;
    const cleanEmail = workerEmail ? normalizeEmail(workerEmail) : '';
    for (const rec of records) {
      if (isOwnerEmail(rec.email)) continue;
      if (
        (workerUid && rec.uid === workerUid) ||
        (cleanEmail && normalizeEmail(rec.email) === cleanEmail)
      ) {
        const nextIds = rec.assignedStoreIds.filter((id) => id !== storeId && id !== '*');
        if (nextIds.length !== rec.assignedStoreIds.length) {
          rec.assignedStoreIds = nextIds;
          rec.autoLoginEnabled = false;
          rec.updatedAt = new Date().toISOString();
          changed = true;
        }
      }
    }
    if (changed) {
      await this.persistRecords(records);
    }
  }

  public async grantStoreToExistingWorker(params: {
    store: StoreBot;
    workerEmail: string;
    jobRole: string;
    autoLoginEnabled: boolean;
  }): Promise<UserAccountProfile | null> {
    const records = await this.loadRecords();
    const cleanEmail = normalizeEmail(params.workerEmail);
    const target = records.find((r) => normalizeEmail(r.email) === cleanEmail);
    if (!target || isOwnerEmail(target.email) || target.accountCategory === 'business_owner') {
      return null;
    }

    const nextIds = new Set(target.assignedStoreIds.filter((id) => id !== '*'));
    nextIds.add(params.store.id);
    target.accountCategory = 'worker';
    target.assignedStoreIds = [...nextIds];
    target.targetStoreId = params.store.id;
    target.jobRole = params.jobRole;
    target.employerOwnerUid = params.store.ownerUid;
    target.employerOwnerName = params.store.ownerName;
    target.autoLoginEnabled = params.autoLoginEnabled;
    target.updatedAt = new Date().toISOString();
    await this.persistRecords(records);
    return toPublicProfile(target);
  }

  public async registerPublicUser(input: RegisterPublicAccountPayload): Promise<{
    account: UserAccountProfile;
    token: string;
    driveArchive: DriveArchiveFile;
    telemetry: FormSubmissionSecurityTelemetry;
  }> {
    const category =
      input.accountCategory === 'business_owner' ? 'business_owner' : 'worker';
    const formType =
      category === 'business_owner' ? 'register_business_owner' : 'register_worker';

    const telemetry = await multiTenantSecurityService.recordSubmissionTelemetry({
      formType,
      actorEmail: input.email,
      actorDisplayName: input.displayName,
      targetStoreId: input.targetStoreId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      captchaToken: input.captchaToken,
      captchaAnswer: input.captchaAnswer,
      secondCaptchaToken: input.secondCaptchaToken,
      secondCaptchaAnswer: input.secondCaptchaAnswer,
      requireSecondCaptcha: true,
      honeypotValue: input.honeypot,
      formFillDurationMs: input.formFillDurationMs,
    });

    const clientContext = parseDeviceContextFromHeaders(
      input.headers,
      input.userAgent ?? ''
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: input.userAgent ?? '',
      clientContext,
    });
    const cleanIp = normalizeIpAddress(input.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, input.headers);

    if (telemetry.blocked || !telemetry.captchaPassed) {
      await multiTenantSecurityService.appendActivityLog({
        category: 'login_blocked',
        actor: normalizeEmail(input.email || 'anonymous@unverified'),
        storeId: input.targetStoreId,
        title: 'Blocked Suspicious Registration Attempt',
        detail: `Blocked ${formType} attempt (${telemetry.classification}, risk ${telemetry.riskScore}/100): ${telemetry.signals.join('; ')}.`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: true,
        riskScore: telemetry.riskScore,
        riskReasons: telemetry.signals,
      });
      const err = new Error(
        'Two-step anti-bot image verification failed: Please solve both Step 1 and Step 2 visual CAPTCHA challenges accurately.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const records = await this.loadRecords();
    const allStores = await multiTenantSecurityService.listMergedStores();

    if (category === 'business_owner') {
      const validation = validateBusinessOwnerRegistrationInput({
        displayName: input.displayName,
        email: input.email,
        password: input.password,
        whatsapp: input.whatsapp,
        dateOfBirth: input.dateOfBirth,
        nationality: input.nationality,
        businessType: input.businessType ?? '',
        businessDescription: input.businessDescription ?? '',
        hasPhysicalStore: input.hasPhysicalStore,
        businessPresenceMode: input.businessPresenceMode,
        storeLocation: input.storeLocation,
        operatingHoursNote: input.operatingHoursNote,
        onlineStoreUrl: input.onlineStoreUrl,
        businessRegistrationId: input.businessRegistrationId,
        supplierProof: input.supplierProof,
        fulfillmentPlan: input.fulfillmentPlan,
        starterOccupation: input.starterOccupation,
        starterProductCategory: input.starterProductCategory,
        expectedBusinessModel: input.expectedBusinessModel,
        productOrServiceOrigin: input.productOrServiceOrigin,
        primarySalesChannel: input.primarySalesChannel,
        guardianOrSupervisorContact: input.guardianOrSupervisorContact,
      });

      if (!validation.valid || !validation.sanitized) {
        const err = new Error(validation.error || 'Invalid Business Owner registration data.') as Error & {
          statusCode?: number;
        };
        err.statusCode = isOwnerEmail(input.email) ? 403 : 400;
        throw err;
      }

      const duplicate = records.find(
        (r) => normalizeEmail(r.email) === validation.sanitized!.email
      );
      if (duplicate) {
        const err = new Error('An account with this email is already registered.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 409;
        throw err;
      }

      const { salt, hash } = hashPassword(input.password);
      const now = new Date().toISOString();
      const uid = `biz-${crypto.randomBytes(6).toString('hex')}`;

      const requiresMandatoryGovCheck =
        validation.sanitized.businessPresenceMode === 'physical' ||
        validation.sanitized.businessPresenceMode === 'physical_and_digital';

      let businessIdVerification: StoredAccountRecord['businessIdVerification'];
      if (validation.sanitized.businessRegistrationId) {
        const signedPayload = verifySignedBusinessIdToken(
          input.businessIdVerificationToken,
          validation.sanitized.businessRegistrationId
        );

        if (requiresMandatoryGovCheck && !signedPayload) {
          const err = new Error(
            'Mandatory Government Business ID verification step required: Click "Verify Gov ID" to validate your NIB/SIUP against official government portals (oss.go.id / ahu.go.id) before creating your account.'
          ) as Error & { statusCode?: number };
          err.statusCode = 400;
          throw err;
        }

        if (signedPayload) {
          businessIdVerification = {
            status: signedPayload.status,
            documentType: signedPayload.documentType,
            normalizedId: signedPayload.normalizedId,
            summary: signedPayload.summary,
            matchedGovernmentSourceCount: signedPayload.matchedGovernmentSourceCount,
            checkedAt: signedPayload.checkedAt,
          };
        } else {
          const verified = await verifyBusinessIdAgainstOfficialSources({
            businessRegistrationId: validation.sanitized.businessRegistrationId,
            businessName: validation.sanitized.displayName,
            businessType: validation.sanitized.businessType,
          });
          businessIdVerification = {
            status: verified.status,
            documentType: verified.documentType,
            normalizedId: verified.normalizedId,
            summary: verified.summary,
            matchedGovernmentSourceCount: verified.matchedGovernmentSources.length,
            checkedAt: verified.checkedAt,
          };
        }
      }

      const newRecord: StoredAccountRecord = {
        uid,
        email: validation.sanitized.email,
        displayName: validation.sanitized.displayName,
        role: 'user',
        accountCategory: 'business_owner',
        status: 'active',
        authProvider: 'password',
        // Isolated Business Owner starts with 0 stores until store request is OTP-verified and Owner-approved
        assignedStoreIds: [],
        whatsapp: validation.sanitized.whatsapp,
        dateOfBirth: validation.sanitized.dateOfBirth,
        nationality: validation.sanitized.nationality,
        businessType: validation.sanitized.businessType,
        businessDescription: validation.sanitized.businessDescription,
        hasPhysicalStore: validation.sanitized.hasPhysicalStore,
        businessPresenceMode: validation.sanitized.businessPresenceMode,
        storeLocation: validation.sanitized.storeLocation,
        operatingHoursNote: validation.sanitized.operatingHoursNote,
        onlineStoreUrl: validation.sanitized.onlineStoreUrl,
        businessRegistrationId: validation.sanitized.businessRegistrationId,
        businessIdVerification,
        supplierProof: validation.sanitized.supplierProof,
        fulfillmentPlan: validation.sanitized.fulfillmentPlan,
        starterOccupation: validation.sanitized.starterOccupation,
        starterProductCategory: validation.sanitized.starterProductCategory,
        expectedBusinessModel: validation.sanitized.expectedBusinessModel,
        productOrServiceOrigin: validation.sanitized.productOrServiceOrigin,
        primarySalesChannel: validation.sanitized.primarySalesChannel,
        guardianOrSupervisorContact: validation.sanitized.guardianOrSupervisorContact,
        businessNote: input.businessNote?.trim().slice(0, 200) || validation.sanitized.businessType,
        lastSubmissionClassification: telemetry.classification,
        lastKnownIp: cleanIp,
        knownDeviceFingerprints: [fingerprint.fingerprintId],
        firstSignInCompleted: true,
        passwordSalt: salt,
        passwordHash: hash,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };

      const driveArchive = await this.archiveProfileToDrive(newRecord);
      records.push(newRecord);
      await this.persistRecords(records);

      await multiTenantSecurityService.appendActivityLog({
        category: 'account_registered',
        actor: newRecord.email,
        title: `Business Owner Registered (${validation.sanitized.businessPresenceMode})`,
        detail: `${newRecord.displayName} registered as ${validation.sanitized.businessPresenceMode} Business Owner (${validation.sanitized.businessType}).`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: telemetry.classification !== 'human_verified',
        riskScore: telemetry.riskScore,
        riskReasons: telemetry.signals,
      });

      const account = toPublicProfile(newRecord);
      return { account, token: issueSessionToken(account), driveArchive, telemetry };
    }

    // Worker / Store Staff registration -> requires valid target store + owner-issued Special Binding Code
    const workerVal = validateWorkerRegistrationInput({
      displayName: input.displayName,
      email: input.email,
      password: input.password,
      whatsapp: input.whatsapp,
      dateOfBirth: input.dateOfBirth,
      nationality: input.nationality,
      targetStoreId: input.targetStoreId ?? '',
      boundInviteCode: input.boundInviteCode ?? '',
      jobRole: input.jobRole ?? '',
      employerOwnerName: input.employerOwnerName,
    });

    if (!workerVal.valid || !workerVal.sanitized) {
      const err = new Error(workerVal.error || 'Invalid Worker registration data.') as Error & {
        statusCode?: number;
      };
      err.statusCode = isOwnerEmail(input.email) ? 403 : 400;
      throw err;
    }

    const duplicate = records.find(
      (r) => normalizeEmail(r.email) === workerVal.sanitized!.email
    );
    if (duplicate) {
      const err = new Error('An account with this email is already registered.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 409;
      throw err;
    }

    const targetStore = allStores.find(
      (s) => s.id.toLowerCase() === workerVal.sanitized!.targetStoreId.toLowerCase()
    );
    if (!targetStore) {
      const err = new Error(
        `Store / Bot ID "${workerVal.sanitized.targetStoreId}" was not found. Ask your Business Owner for the exact Store ID.`
      ) as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const uid = `wrk-${crypto.randomBytes(6).toString('hex')}`;
    const binding = await multiTenantSecurityService.consumeBindingOnWorkerRegistration({
      store: targetStore,
      inviteCode: workerVal.sanitized.boundInviteCode,
      workerEmail: workerVal.sanitized.email,
      workerUid: uid,
      workerDisplayName: workerVal.sanitized.displayName,
      jobRole: workerVal.sanitized.jobRole,
    });

    const { salt, hash } = hashPassword(input.password);
    const now = new Date().toISOString();

    const workerRecord: StoredAccountRecord = {
      uid,
      email: workerVal.sanitized.email,
      displayName: workerVal.sanitized.displayName,
      role: 'user',
      accountCategory: 'worker',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: [targetStore.id],
      whatsapp: workerVal.sanitized.whatsapp,
      dateOfBirth: workerVal.sanitized.dateOfBirth,
      nationality: workerVal.sanitized.nationality,
      targetStoreId: targetStore.id,
      jobRole: workerVal.sanitized.jobRole,
      boundInviteCode: binding.inviteCode,
      employerOwnerUid: targetStore.ownerUid,
      employerOwnerName: workerVal.sanitized.employerOwnerName || targetStore.ownerName,
      businessNote: `${workerVal.sanitized.jobRole} @ ${targetStore.storeName}`,
      firstSignInCompleted: true,
      autoLoginEnabled: binding.autoLoginEnabled,
      lastSubmissionClassification: telemetry.classification,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    const driveArchive = await this.archiveProfileToDrive(workerRecord);
    records.push(workerRecord);
    await this.persistRecords(records);

    await multiTenantSecurityService.appendActivityLog({
      category: 'account_registered',
      actor: workerRecord.email,
      storeId: targetStore.id,
      storeName: targetStore.storeName,
      title: 'Bound Worker Registered',
      detail: `${workerRecord.displayName} joined ${targetStore.storeName} (${targetStore.id}) as ${workerRecord.jobRole}.`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: telemetry.classification !== 'human_verified',
      riskScore: telemetry.riskScore,
      riskReasons: telemetry.signals,
    });

    const account = toPublicProfile(workerRecord);
    return { account, token: issueSessionToken(account), driveArchive, telemetry };
  }

  public async provisionExploreDemoAccounts(requestMeta?: {
    ipAddress?: string;
    userAgent?: string;
    headers?: Record<string, string | string[] | undefined>;
  }): Promise<{
    account: UserAccountProfile;
    token: string;
    demoCredentials: ExploreDemoCredentials;
  }> {
    const records = await this.loadRecords();
    const suffix = crypto.randomBytes(4).toString('hex');
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + DEMO_SANDBOX_TTL_MS).toISOString();

    const ownerUid = `demo-biz-${suffix}`;
    const staffUid = `demo-wrk-${suffix}`;
    const ownerEmail = `demo.owner.${suffix}@${DEMO_EMAIL_DOMAIN}`;
    const staffEmail = `demo.staff.${suffix}@${DEMO_EMAIL_DOMAIN}`;
    const ownerDisplayName = 'Demo Business Owner';
    const staffDisplayName = 'Demo Store Staff';
    const staffJobRole = 'POS Cashier & Dispatch Staff';

    const ownerPassword = `Demo!${crypto.randomBytes(8).toString('base64url')}`;
    const staffPassword = `Staff!${crypto.randomBytes(8).toString('base64url')}`;

    const { store, binding } = await multiTenantSecurityService.provisionDemoStoreAndStaffBinding({
      storeSuffix: suffix,
      ownerUid,
      ownerEmail,
      ownerDisplayName,
      staffUid,
      staffEmail,
      staffDisplayName,
      staffJobRole,
      nowIso,
      expiresAtIso,
    });

    const ownerHash = hashPassword(ownerPassword);
    const staffHash = hashPassword(staffPassword);

    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const clientContext = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ''
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? '',
      clientContext,
    });

    const ownerRecord: StoredAccountRecord = {
      uid: ownerUid,
      email: ownerEmail,
      displayName: ownerDisplayName,
      role: 'user',
      accountCategory: 'business_owner',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: [store.id],
      businessType: store.businessType,
      businessDescription: 'Temporary Explore Demo sandbox storefront (no NIB or email verification required).',
      hasPhysicalStore: true,
      businessPresenceMode: 'online_digital',
      businessNote: 'Temporary Explore Demo Business Owner (2-hour sandbox)',
      emailVerified: true,
      phoneVerified: true,
      firstSignInCompleted: true,
      isDemoAccount: true,
      demoExpiresAt: expiresAtIso,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: ownerHash.salt,
      passwordHash: ownerHash.hash,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: nowIso,
    };

    const staffRecord: StoredAccountRecord = {
      uid: staffUid,
      email: staffEmail,
      displayName: staffDisplayName,
      role: 'user',
      accountCategory: 'worker',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: [store.id],
      targetStoreId: store.id,
      jobRole: staffJobRole,
      boundInviteCode: binding.inviteCode,
      employerOwnerUid: ownerUid,
      employerOwnerName: ownerDisplayName,
      businessNote: `${staffJobRole} @ ${store.storeName}`,
      emailVerified: true,
      firstSignInCompleted: true,
      autoLoginEnabled: false,
      isDemoAccount: true,
      demoExpiresAt: expiresAtIso,
      lastKnownIp: cleanIp,
      knownDeviceFingerprints: [fingerprint.fingerprintId],
      passwordSalt: staffHash.salt,
      passwordHash: staffHash.hash,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: nowIso,
    };

    records.push(ownerRecord, staffRecord);
    await this.persistRecords(records);

    const ownerAccount = toPublicProfile(ownerRecord);
    const staffAccount = toPublicProfile(staffRecord);
    const ownerToken = issueSessionToken(ownerAccount);
    const staffToken = issueSessionToken(staffAccount);

    return {
      account: ownerAccount,
      token: ownerToken,
      demoCredentials: {
        storeId: store.id,
        storeName: store.storeName,
        expiresAt: expiresAtIso,
        businessOwner: {
          email: ownerEmail,
          password: ownerPassword,
          displayName: ownerAccount.displayName,
          account: ownerAccount,
          token: ownerToken,
        },
        storeStaff: {
          email: staffEmail,
          password: staffPassword,
          displayName: staffAccount.displayName,
          jobRole: staffJobRole,
          account: staffAccount,
          token: staffToken,
        },
      },
    };
  }

  public async loginWithPassword(
    rawEmail: string,
    password: string,
    requestMeta?: {
      ipAddress?: string;
      userAgent?: string;
      headers?: Record<string, string | string[] | undefined>;
    }
  ): Promise<{
    account: UserAccountProfile;
    token: string;
    autoLoginCookieValue?: string;
  }> {
    const email = normalizeEmail(rawEmail);
    if (!email || typeof password !== 'string' || password.length === 0) {
      const err = new Error('Email and password are required.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, requestMeta?.headers);
    const clientCtx = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ''
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? '',
      clientContext: clientCtx,
    });

    const records = await this.loadRecords();
    const record = records.find((r) => normalizeEmail(r.email) === email);

    const recordAuthAttempt = async (
      outcome: 'succeeded' | 'failed_credentials' | 'blocked_suspended' | 'blocked_bot',
      targetRecord?: StoredAccountRecord
    ) => {
      const evalRes = evaluateLoginSecurityEvent({
        outcome,
        ipGeo: geoLocation,
        fingerprint,
        knownFingerprints: targetRecord?.knownDeviceFingerprints,
        lastKnownIp: targetRecord?.lastKnownIp,
      });
      const storeId =
        targetRecord && targetRecord.assignedStoreIds.length > 0 && targetRecord.assignedStoreIds[0] !== '*'
          ? targetRecord.assignedStoreIds[0]
          : undefined;
      await multiTenantSecurityService.appendActivityLog({
        category: evalRes.category,
        actor: email,
        storeId,
        title:
          outcome === 'succeeded'
            ? evalRes.suspiciousLogin
              ? 'Sign-In Succeeded (Unrecognized Device / Location Alert)'
              : 'Account Sign-In Verified'
            : outcome === 'blocked_suspended'
              ? 'Suspended Account Sign-In Blocked'
              : 'Suspicious Failed Sign-In Attempt',
        detail: `${
          outcome === 'succeeded' ? 'Authenticated' : 'Rejected'
        } email/password sign-in for ${email} from ${geoLocation.displayLabel} using ${fingerprint.browser} on ${fingerprint.os} (${fingerprint.fingerprintId}).`,
        ipAddress: cleanIp,
        geoLocation,
        deviceFingerprint: fingerprint,
        suspiciousLogin: evalRes.suspiciousLogin,
        riskScore: evalRes.riskScore,
        riskReasons: evalRes.riskReasons,
      });
    };

    if (isOwnerEmail(email)) {
      const envOwnerPassword = (process.env.OWNER_ADMIN_PASSWORD ?? '').trim();
      let ownerVerified = false;

      if (envOwnerPassword && safeCompareSecret(password, envOwnerPassword)) {
        ownerVerified = true;
      } else if (record?.passwordSalt && record?.passwordHash) {
        ownerVerified = verifyPassword(password, record.passwordSalt, record.passwordHash);
      } else {
        const err = new Error(
          'Owner password login is not configured yet. Sign in with Google as reynaldijulian05@gmail.com (or set OWNER_ADMIN_PASSWORD in server .env).'
        ) as Error & { statusCode?: number };
        err.statusCode = 401;
        throw err;
      }

      if (!ownerVerified || !record) {
        await recordAuthAttempt('failed_credentials', record);
        const err = new Error('Invalid Owner/Admin credentials.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 401;
        throw err;
      }

      await recordAuthAttempt('succeeded', record);
      record.lastKnownIp = cleanIp;
      record.knownDeviceFingerprints = Array.from(
        new Set([...(record.knownDeviceFingerprints ?? []), fingerprint.fingerprintId])
      ).slice(-12);
      record.lastLoginAt = new Date().toISOString();
      record.updatedAt = record.lastLoginAt;
      await this.persistRecords(records);

      const account = toPublicProfile(record);
      return { account, token: issueSessionToken(account) };
    }

    if (!record || !record.passwordSalt || !record.passwordHash) {
      await recordAuthAttempt('failed_credentials', record);
      const err = new Error('Invalid email or password.') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }

    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      await recordAuthAttempt('failed_credentials', record);
      const err = new Error('Invalid email or password.') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }

    if (record.status === 'suspended') {
      await recordAuthAttempt('blocked_suspended', record);
      const err = new Error(
        'This account has been suspended. Contact your Business Owner or reynaldijulian05@gmail.com.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    await recordAuthAttempt('succeeded', record);
    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      new Set([...(record.knownDeviceFingerprints ?? []), fingerprint.fingerprintId])
    ).slice(-12);
    record.lastLoginAt = new Date().toISOString();
    record.updatedAt = record.lastLoginAt;
    record.firstSignInCompleted = true;

    let autoLoginCookieValue: string | undefined;
    if (record.accountCategory === 'worker' && record.assignedStoreIds.length > 0) {
      const primaryStoreId = record.assignedStoreIds[0];
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === primaryStoreId);
      if (targetStore) {
        const activeBinding = await multiTenantSecurityService.markExistingWorkerActiveBinding({
          store: targetStore,
          workerUid: record.uid,
          workerEmail: record.email,
          workerDisplayName: record.displayName,
          jobRole: record.jobRole,
        });
        record.autoLoginEnabled = activeBinding.autoLoginEnabled;
        if (activeBinding.autoLoginEnabled) {
          autoLoginCookieValue = multiTenantSecurityService.signWorkerAutoLoginCookie({
            workerUid: record.uid,
            storeId: primaryStoreId,
            bindingId: activeBinding.id,
          });
        }
      }
    }

    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account), autoLoginCookieValue };
  }

  public async resumeBoundWorkerFromCookie(
    cookieVal?: string,
    requestMeta?: {
      ipAddress?: string;
      userAgent?: string;
      headers?: Record<string, string | string[] | undefined>;
    }
  ): Promise<{
    account: UserAccountProfile;
    token: string;
  } | null> {
    const verified = multiTenantSecurityService.verifyWorkerAutoLoginCookie(cookieVal);
    if (!verified) return null;

    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === verified.workerUid);
    if (
      !record ||
      record.status !== 'active' ||
      isOwnerEmail(record.email) ||
      record.accountCategory === 'business_owner' ||
      !record.firstSignInCompleted ||
      !record.assignedStoreIds.includes(verified.storeId)
    ) {
      return null;
    }

    const activeBinding = await multiTenantSecurityService.findAutoLoginBindingForWorker(
      verified.workerUid,
      verified.storeId
    );
    if (!activeBinding) return null;

    const cleanIp = normalizeIpAddress(requestMeta?.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, requestMeta?.headers);
    const clientCtx = parseDeviceContextFromHeaders(
      requestMeta?.headers,
      requestMeta?.userAgent ?? ''
    );
    const fingerprint = buildDeviceFingerprint({
      userAgent: requestMeta?.userAgent ?? '',
      clientContext: clientCtx,
    });
    const evalRes = evaluateLoginSecurityEvent({
      outcome: 'succeeded',
      ipGeo: geoLocation,
      fingerprint,
      knownFingerprints: record.knownDeviceFingerprints,
      lastKnownIp: record.lastKnownIp,
    });
    await multiTenantSecurityService.appendActivityLog({
      category: evalRes.category,
      actor: record.email,
      storeId: verified.storeId,
      title: 'Bound Worker Auto-Login Resumed',
      detail: `Resumed bound worker session for ${record.email} (${verified.storeId}) from ${geoLocation.displayLabel} · ${fingerprint.fingerprintId}.`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: evalRes.suspiciousLogin,
      riskScore: evalRes.riskScore,
      riskReasons: evalRes.riskReasons,
    });

    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      new Set([...(record.knownDeviceFingerprints ?? []), fingerprint.fingerprintId])
    ).slice(-12);
    record.lastLoginAt = new Date().toISOString();
    await this.persistRecords(records);
    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account) };
  }

  public async verifyFirebaseSession(params: {
    idToken: string;
    oauthAccessToken?: string;
    userRootFolderIds?: Partial<DriveRootFolderMap>;
    ipAddress?: string;
    userAgent?: string;
    headers?: Record<string, string | string[] | undefined>;
  }): Promise<{
    account: UserAccountProfile;
    token: string;
    driveArchive: DriveArchiveFile;
  }> {
    if (!params.idToken || typeof params.idToken !== 'string') {
      const err = new Error('Firebase ID token is required.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: params.idToken }),
        signal: AbortSignal.timeout(8000),
      }
    );

    if (!lookupRes.ok) {
      const err = new Error('Unable to verify Firebase authentication token.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 401;
      throw err;
    }

    const lookupData = (await lookupRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };

    const fbUser = lookupData.users?.[0];
    if (!fbUser?.localId || !fbUser?.email) {
      const err = new Error('Verified Google account email not found.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 401;
      throw err;
    }

    const email = normalizeEmail(fbUser.email);
    const isVerifiedOwner = isOwnerEmail(email) && fbUser.emailVerified === true;

    const cleanIp = normalizeIpAddress(params.ipAddress);
    const geoLocation = resolveIpGeoLocation(cleanIp, params.headers);
    const clientCtx = parseDeviceContextFromHeaders(params.headers, params.userAgent ?? '');
    const fingerprint = buildDeviceFingerprint({
      userAgent: params.userAgent ?? '',
      clientContext: clientCtx,
    });

    if (isOwnerEmail(email) && !fbUser.emailVerified) {
      const err = new Error('Owner Google email must be verified.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }

    const records = await this.loadRecords();
    const now = new Date().toISOString();
    let record = records.find((r) => normalizeEmail(r.email) === email);

    if (record) {
      if (record.status === 'suspended' && !isVerifiedOwner) {
        const evalBlocked = evaluateLoginSecurityEvent({
          outcome: 'blocked_suspended',
          ipGeo: geoLocation,
          fingerprint,
          knownFingerprints: record.knownDeviceFingerprints,
          lastKnownIp: record.lastKnownIp,
        });
        await multiTenantSecurityService.appendActivityLog({
          category: 'login_blocked',
          actor: email,
          title: 'Suspended Google Account Sign-In Blocked',
          detail: `Blocked Google sign-in attempt on suspended account ${email} from ${geoLocation.displayLabel} (${fingerprint.fingerprintId}).`,
          ipAddress: cleanIp,
          geoLocation,
          deviceFingerprint: fingerprint,
          suspiciousLogin: true,
          riskScore: evalBlocked.riskScore,
          riskReasons: evalBlocked.riskReasons,
        });
        const err = new Error(
          'This account has been suspended by the Owner/Admin.'
        ) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }
      record.displayName = fbUser.displayName?.trim() || record.displayName;
      record.role = isVerifiedOwner ? 'owner' : 'user';
      if (isVerifiedOwner) {
        record.accountCategory = 'platform_owner';
        record.assignedStoreIds = ['*'];
      }
      record.emailVerified = true;
      record.firstSignInCompleted = true;
      record.lastLoginAt = now;
      record.updatedAt = now;
    } else {
      record = {
        uid: fbUser.localId,
        email,
        displayName: fbUser.displayName?.trim() || email.split('@')[0],
        role: isVerifiedOwner ? 'owner' : 'user',
        accountCategory: isVerifiedOwner ? 'platform_owner' : 'worker',
        status: 'active',
        authProvider: 'google',
        // Unbound Google users start with ZERO store access until bound to a store or approved as a Business Owner
        assignedStoreIds: isVerifiedOwner ? ['*'] : [],
        businessNote: isVerifiedOwner
          ? 'Sole Platform Owner / Admin Account'
          : 'Unbound Google User (Requires Store Binding)',
        emailVerified: true,
        firstSignInCompleted: true,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };
      records.push(record);
    }

    const evalGoogle = evaluateLoginSecurityEvent({
      outcome: 'succeeded',
      ipGeo: geoLocation,
      fingerprint,
      knownFingerprints: record.knownDeviceFingerprints,
      lastKnownIp: record.lastKnownIp,
    });
    await multiTenantSecurityService.appendActivityLog({
      category: evalGoogle.category,
      actor: email,
      title: 'Google OAuth Sign-In Verified',
      detail: `Verified Google session for ${email} from ${geoLocation.displayLabel} · ${fingerprint.browser} on ${fingerprint.os} (${fingerprint.fingerprintId}).`,
      ipAddress: cleanIp,
      geoLocation,
      deviceFingerprint: fingerprint,
      suspiciousLogin: evalGoogle.suspiciousLogin,
      riskScore: evalGoogle.riskScore,
      riskReasons: evalGoogle.riskReasons,
    });

    record.lastKnownIp = cleanIp;
    record.knownDeviceFingerprints = Array.from(
      new Set([...(record.knownDeviceFingerprints ?? []), fingerprint.fingerprintId])
    ).slice(-12);

    const driveArchive = await this.archiveProfileToDrive(record, {
      oauthAccessToken: params.oauthAccessToken,
      userRootFolderIds: params.userRootFolderIds,
    });
    await this.persistRecords(records);

    const account = toPublicProfile(record);
    return {
      account,
      token: issueSessionToken(account),
      driveArchive,
    };
  }

  public async setOwnerBackupPassword(
    actorEmail: string,
    newPassword: string
  ): Promise<void> {
    if (!isOwnerEmail(actorEmail)) {
      const err = new Error('Only the verified Owner/Admin can set the Owner backup password.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 128) {
      const err = new Error('Owner backup password must be at least 10 characters.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    const records = await this.loadRecords();
    const owner = records.find((r) => isOwnerEmail(r.email));
    if (!owner) {
      throw new Error('Owner account record not found.');
    }

    const { salt, hash } = hashPassword(newPassword);
    owner.passwordSalt = salt;
    owner.passwordHash = hash;
    owner.updatedAt = new Date().toISOString();
    await this.persistRecords(records);
  }

  public async updateSelfProfile(
    actorUid: string,
    input: {
      displayName: string;
      email?: string;
      contactEmail?: string;
      whatsapp?: string;
      businessNote?: string;
      currentPasswordForEmailChange?: string;
    },
    driveOptions?: {
      oauthAccessToken?: string;
      userRootFolderIds?: Partial<DriveRootFolderMap>;
    }
  ): Promise<{
    account: UserAccountProfile;
    token: string;
    driveArchive: DriveArchiveFile;
  }> {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === actorUid);
    if (!record) {
      const err = new Error('Account not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const currentProfile = toPublicProfile(record);
    const validation = validateProfileSettingsInput(input, currentProfile);
    if (!validation.valid || !validation.displayName) {
      const err = new Error(validation.error || 'Invalid profile settings.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    if (validation.emailChanged && validation.nextEmail) {
      const duplicate = records.find(
        (r) => r.uid !== actorUid && normalizeEmail(r.email) === validation.nextEmail
      );
      if (duplicate) {
        const err = new Error(
          'Another account is already registered with that email address.'
        ) as Error & { statusCode?: number };
        err.statusCode = 409;
        throw err;
      }

      if (record.passwordSalt && record.passwordHash) {
        const ok = verifyPassword(
          input.currentPasswordForEmailChange ?? '',
          record.passwordSalt,
          record.passwordHash
        );
        if (!ok) {
          const err = new Error('Current password is incorrect.') as Error & {
            statusCode?: number;
          };
          err.statusCode = 401;
          throw err;
        }
      }
      record.email = validation.nextEmail;
    }

    record.displayName = validation.displayName;
    record.whatsapp = validation.whatsapp;
    record.contactEmail = validation.contactEmail;
    record.businessNote = validation.businessNote;
    record.updatedAt = new Date().toISOString();

    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);

    const updatedProfile = toPublicProfile(record);
    return {
      account: updatedProfile,
      token: issueSessionToken(updatedProfile),
      driveArchive,
    };
  }

  public async changeSelfPassword(
    actorUid: string,
    input: {
      currentPassword?: string;
      newPassword: string;
      confirmPassword: string;
    }
  ): Promise<{ account: UserAccountProfile }> {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === actorUid);
    if (!record) {
      const err = new Error('Account not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const isOwner = isOwnerEmail(record.email);
    const hasStoredHash = Boolean(record.passwordSalt && record.passwordHash);
    const envOwnerPassword = isOwner ? (process.env.OWNER_ADMIN_PASSWORD ?? '').trim() : '';
    const hasExistingPassword = hasStoredHash || Boolean(envOwnerPassword);

    const validation = validatePasswordChangeInput(input, {
      isOwner,
      hasExistingPassword,
    });
    if (!validation.valid) {
      const err = new Error(validation.error || 'Invalid password update.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    if (hasExistingPassword) {
      const currentPwd = input.currentPassword ?? '';
      let verified = false;
      if (hasStoredHash && record.passwordSalt && record.passwordHash) {
        verified = verifyPassword(currentPwd, record.passwordSalt, record.passwordHash);
      }
      if (!verified && envOwnerPassword) {
        verified = safeCompareSecret(currentPwd, envOwnerPassword);
      }
      if (!verified) {
        const err = new Error('Current password is incorrect.') as Error & { statusCode?: number };
        err.statusCode = 401;
        throw err;
      }
    }

    const { salt, hash } = hashPassword(input.newPassword);
    record.passwordSalt = salt;
    record.passwordHash = hash;
    record.updatedAt = new Date().toISOString();
    await this.persistRecords(records);

    return { account: toPublicProfile(record) };
  }

  public async updateAccountByOwner(
    targetUid: string,
    patch: {
      status?: AccountStatus;
      assignedStoreIds?: string[];
      accountCategory?: AccountCategory;
      displayName?: string;
      whatsapp?: string;
      businessNote?: string;
    },
    driveOptions?: {
      oauthAccessToken?: string;
      userRootFolderIds?: Partial<DriveRootFolderMap>;
    }
  ): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === targetUid);
    if (!record) {
      const err = new Error('Account not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const targetIsOwner = isOwnerEmail(record.email);

    if (typeof patch.displayName === 'string' && patch.displayName.trim().length >= 2) {
      record.displayName = patch.displayName.trim().slice(0, 100);
    }
    if (typeof patch.whatsapp === 'string') {
      record.whatsapp = patch.whatsapp.trim().slice(0, 40) || undefined;
    }
    if (typeof patch.businessNote === 'string') {
      record.businessNote = patch.businessNote.trim().slice(0, 200) || undefined;
    }

    if (!targetIsOwner) {
      if (patch.status === 'active' || patch.status === 'suspended') {
        record.status = patch.status;
      }
      if (patch.accountCategory === 'business_owner' || patch.accountCategory === 'worker') {
        record.accountCategory = patch.accountCategory;
      }
      if (Array.isArray(patch.assignedStoreIds)) {
        const cleaned = patch.assignedStoreIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.trim() !== '*')
          .map((id) => id.trim().slice(0, 40))
          .slice(0, 25);
        record.assignedStoreIds = cleaned;
      }
      record.role = 'user';
    } else {
      record.role = 'owner';
      record.accountCategory = 'platform_owner';
      record.status = 'active';
      record.assignedStoreIds = ['*'];
    }

    record.updatedAt = new Date().toISOString();
    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);

    return { account: toPublicProfile(record), driveArchive };
  }

  public async syncAccountToDrive(
    targetUid: string,
    driveOptions?: {
      oauthAccessToken?: string;
      userRootFolderIds?: Partial<DriveRootFolderMap>;
    }
  ): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
    const records = await this.loadRecords();
    const record = records.find((r) => r.uid === targetUid);
    if (!record) {
      const err = new Error('Account not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const driveArchive = await this.archiveProfileToDrive(record, driveOptions);
    await this.persistRecords(records);
    return { account: toPublicProfile(record), driveArchive };
  }

  public async deleteAccountByOwner(targetUid: string): Promise<void> {
    const records = await this.loadRecords();
    const target = records.find((r) => r.uid === targetUid);
    if (!target) {
      const err = new Error('Account not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    if (isOwnerEmail(target.email)) {
      const err = new Error('The sole Owner/Admin account cannot be deleted.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }

    const remaining = records.filter((r) => r.uid !== targetUid);
    await this.persistRecords(remaining);
  }
}

export const accountAuthService = new AccountAuthService();
