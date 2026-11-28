import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  AccountStatus,
  DriveArchiveFile,
  UserAccountProfile,
} from '../src/types';
import {
  OWNER_ADMIN_EMAIL,
  buildAccountDriveArchiveRecord,
  isOwnerEmail,
  normalizeEmail,
  validatePublicRegistrationInput,
} from '../src/utils/rbacLogic';
import {
  validatePasswordChangeInput,
  validateProfileSettingsInput,
} from '../src/utils/accountSettingsLogic';
import {
  googleDriveService,
  type DriveRootFolderMap,
} from './googleDriveService';

interface StoredAccountRecord extends UserAccountProfile {
  passwordSalt?: string;
  passwordHash?: string;
}

interface SessionTokenPayload {
  uid: string;
  email: string;
  role: 'owner' | 'user';
  exp: number;
}

const ACCOUNTS_DIR = path.resolve(process.cwd(), 'data', 'accounts');
const ACCOUNTS_FILE = path.resolve(ACCOUNTS_DIR, 'accounts.json');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

// Runtime secret derived from env or per-process ephemeral key (never hardcoded)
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
  const envOwnerPwdConfigured =
    isOwnerEmail(record.email) && Boolean((process.env.OWNER_ADMIN_PASSWORD ?? '').trim());
  return {
    uid: record.uid,
    email: record.email,
    contactEmail: record.contactEmail,
    displayName: record.displayName,
    role: isOwnerEmail(record.email) ? 'owner' : 'user',
    status: isOwnerEmail(record.email) ? 'active' : record.status,
    authProvider: record.authProvider,
    hasPassword: Boolean(record.passwordHash && record.passwordSalt) || envOwnerPwdConfigured,
    assignedStoreIds: isOwnerEmail(record.email) ? ['*'] : [...record.assignedStoreIds],
    whatsapp: record.whatsapp,
    businessNote: record.businessNote,
    driveAccountFileId: record.driveAccountFileId,
    driveArchiveFileName: record.driveArchiveFileName,
    driveSyncStatus: record.driveSyncStatus,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastLoginAt: record.lastLoginAt,
  };
}

export function issueSessionToken(account: UserAccountProfile): string {
  const payload: SessionTokenPayload = {
    uid: account.uid,
    email: account.email,
    role: isOwnerEmail(account.email) ? 'owner' : 'user',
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
    };
  } catch {
    return null;
  }
}

class AccountAuthService {
  private cache: StoredAccountRecord[] | null = null;

  private async loadRecords(): Promise<StoredAccountRecord[]> {
    if (this.cache) return this.cache;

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

    // Ensure the sole reserved Owner/Admin profile exists (without any hardcoded password)
    const hasOwner = loaded.some((item) => isOwnerEmail(item.email));
    if (!hasOwner) {
      const now = new Date().toISOString();
      const ownerRecord: StoredAccountRecord = {
        uid: 'owner-reynaldi',
        email: OWNER_ADMIN_EMAIL,
        displayName: 'Reynaldi Julian (Owner)',
        role: 'owner',
        status: 'active',
        authProvider: 'google',
        assignedStoreIds: ['*'],
        businessNote: 'Sole Owner / Admin Account',
        driveSyncStatus: 'saved_local_mirror',
        createdAt: now,
        updatedAt: now,
      };
      loaded.unshift(ownerRecord);
      await this.persistRecords(loaded);
      // Also archive sanitized owner record into Accounts/ local mirror
      void this.archiveProfileToDrive(ownerRecord).catch(() => {});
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

  public async registerPublicUser(input: {
    email: string;
    displayName: string;
    password: string;
    whatsapp?: string;
    businessNote?: string;
  }): Promise<{
    account: UserAccountProfile;
    token: string;
    driveArchive: DriveArchiveFile;
  }> {
    const validation = validatePublicRegistrationInput(input);
    if (!validation.valid || !validation.normalizedEmail || !validation.displayName) {
      const statusError = new Error(validation.error || 'Invalid registration input.') as Error & {
        statusCode?: number;
      };
      statusError.statusCode = isOwnerEmail(input.email) ? 403 : 400;
      throw statusError;
    }

    const records = await this.loadRecords();
    const existing = records.find(
      (r) => normalizeEmail(r.email) === validation.normalizedEmail
    );
    if (existing) {
      const err = new Error('An account with this email is already registered.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 409;
      throw err;
    }

    const { salt, hash } = hashPassword(input.password);
    const now = new Date().toISOString();
    const uid = `usr-${crypto.randomBytes(6).toString('hex')}`;

    // Strictly force 'user' role for all public registrations
    const newRecord: StoredAccountRecord = {
      uid,
      email: validation.normalizedEmail,
      displayName: validation.displayName,
      role: 'user',
      status: 'active',
      authProvider: 'password',
      assignedStoreIds: ['*'],
      whatsapp: validation.whatsapp,
      businessNote: validation.businessNote ?? 'Store Operations Staff',
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };

    const driveArchive = await this.archiveProfileToDrive(newRecord);
    records.push(newRecord);
    await this.persistRecords(records);

    const account = toPublicProfile(newRecord);
    const token = issueSessionToken(account);
    return { account, token, driveArchive };
  }

  public async loginWithPassword(
    rawEmail: string,
    password: string
  ): Promise<{ account: UserAccountProfile; token: string }> {
    const email = normalizeEmail(rawEmail);
    if (!email || typeof password !== 'string' || password.length === 0) {
      const err = new Error('Email and password are required.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const records = await this.loadRecords();
    const record = records.find((r) => normalizeEmail(r.email) === email);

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
        const err = new Error('Invalid Owner/Admin credentials.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 401;
        throw err;
      }

      record.lastLoginAt = new Date().toISOString();
      record.updatedAt = record.lastLoginAt;
      await this.persistRecords(records);

      const account = toPublicProfile(record);
      return { account, token: issueSessionToken(account) };
    }

    if (!record || !record.passwordSalt || !record.passwordHash) {
      const err = new Error('Invalid email or password.') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }

    if (!verifyPassword(password, record.passwordSalt, record.passwordHash)) {
      const err = new Error('Invalid email or password.') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }

    if (record.status === 'suspended') {
      const err = new Error(
        'This account has been suspended by the Owner/Admin. Contact reynaldijulian05@gmail.com for assistance.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    record.lastLoginAt = new Date().toISOString();
    record.updatedAt = record.lastLoginAt;
    await this.persistRecords(records);

    const account = toPublicProfile(record);
    return { account, token: issueSessionToken(account) };
  }

  /**
   * Verifies a Firebase Auth ID token directly against Firebase Identity Toolkit,
   * enforces strict sole-owner check (emailVerified && email === reynaldijulian05@gmail.com),
   * upserts the account profile, and archives the sanitized profile into Google Drive Accounts/.
   */
  public async verifyFirebaseSession(params: {
    idToken: string;
    oauthAccessToken?: string;
    userRootFolderIds?: Partial<DriveRootFolderMap>;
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
        const err = new Error(
          'This account has been suspended by the Owner/Admin.'
        ) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }
      record.displayName = fbUser.displayName?.trim() || record.displayName;
      record.role = isVerifiedOwner ? 'owner' : 'user';
      record.lastLoginAt = now;
      record.updatedAt = now;
    } else {
      record = {
        uid: fbUser.localId,
        email,
        displayName: fbUser.displayName?.trim() || email.split('@')[0],
        role: isVerifiedOwner ? 'owner' : 'user',
        status: 'active',
        authProvider: 'google',
        assignedStoreIds: ['*'],
        businessNote: isVerifiedOwner ? 'Sole Owner / Admin Account' : 'Google Store User',
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };
      records.push(record);
    }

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

  /**
   * Self-service profile update for the currently authenticated Owner/Admin or Store User.
   * Updates displayName, mobile/WhatsApp number, contactEmail, businessNote, and (for password-based Store Users)
   * login email after confirming current password. Automatically re-archives sanitized profile to Drive Accounts/.
   */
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
      // Double-check uniqueness and verify current password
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

  /**
   * Self-service password change (or initial password setup for Google-authenticated accounts).
   * Verifies current password when an existing password hash or OWNER_ADMIN_PASSWORD is set.
   */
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
      if (Array.isArray(patch.assignedStoreIds)) {
        const cleaned = patch.assignedStoreIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim().slice(0, 40))
          .slice(0, 25);
        record.assignedStoreIds = cleaned;
      }
      // Strictly never allow elevating any non-owner email to owner
      record.role = 'user';
    } else {
      record.role = 'owner';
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
