import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { googleDriveService } from './server/googleDriveService';
import {
  encryptAndStoreBotToken,
  getTokenVaultHealth,
  getTokenVaultStatus,
  lookupExpeditionTracking,
  pingBotAgainstDiscordApi,
  recordDiscordMessageActivity,
  syncBotActivityFromDiscordApi,
} from './server/multiTenantManager';
import {
  accountAuthService,
  verifySessionToken,
  type RegisterPublicAccountPayload,
} from './server/accountAuthService';
import {
  dispatchLowStockDigestEmail,
  getLowStockDigestStatus,
} from './server/lowStockEmailService';
import { dailyBackupScheduler } from './server/dailyBackupScheduler';
import { multiTenantSecurityService } from './server/multiTenantSecurityService';
import { verifyBusinessIdAgainstOfficialSources } from './server/businessRegistryVerifier';
import type {
  AccountCategory,
  AccountStatus,
  BotHealthStatus,
  DriveArchiveFile,
  MerchantCertificationMode,
  OrderRecord,
  StoreBot,
  UserAccountProfile,
} from './src/types';
import {
  canBindWorkersForStore,
  getAccessibleStoreIds,
  isOwnerEmail,
  resolveAccountCategory,
} from './src/utils/rbacLogic';
import {
  SlidingWindowRateLimiter,
  canAccountSyncDriveRecord,
  isValidDriveItemId,
  isValidStoreId,
} from './src/utils/rateLimitLogic';
import { summarizeDiscordActivitySync } from './src/utils/discordActivitySyncLogic';
import { validateDiscordWebhookUrl } from './src/utils/webhookLogic';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // Safe HTTP security headers (explicitly omitting X-Frame-Options for iframe preview compatibility)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Sliding-window rate limiters to protect against brute-force logins, spam registrations, and quota abuse
  const loginLimiter = new SlidingWindowRateLimiter({
    maxRequests: 10,
    windowMs: 15 * 60 * 1000,
  });
  const registerLimiter = new SlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 15 * 60 * 1000,
  });
  const firebaseSessionLimiter = new SlidingWindowRateLimiter({
    maxRequests: 20,
    windowMs: 15 * 60 * 1000,
  });
  const passwordChangeLimiter = new SlidingWindowRateLimiter({
    maxRequests: 8,
    windowMs: 15 * 60 * 1000,
  });
  const apiActionLimiter = new SlidingWindowRateLimiter({
    maxRequests: 60,
    windowMs: 10 * 60 * 1000,
  });
  const demoSandboxLimiter = new SlidingWindowRateLimiter({
    maxRequests: 12,
    windowMs: 15 * 60 * 1000,
  });

  const getClientIp = (req: express.Request): string => {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim().slice(0, 64);
    }
    return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  };

  const enforceRateLimit = (
    limiter: SlidingWindowRateLimiter,
    key: string,
    res: express.Response
  ): boolean => {
    const decision = limiter.check(key);
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      res.status(429).json({
        error: `Too many requests. Please wait ${decision.retryAfterSeconds} seconds before trying again.`,
      });
      return false;
    }
    return true;
  };

  // Minimal 24/7 Health & uptime probe (never exposes internal secrets, vault counts, or error details)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  const extractBearerSession = (req: express.Request) => {
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    return verifySessionToken(token);
  };

  const extractOptionalDriveToken = (req: express.Request): string | undefined => {
    const raw = req.headers['x-drive-access-token'];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  };

  /**
   * Verifies the signed session token AND confirms the account still exists and is active
   * in persistent storage — immediately revoking access if an Owner suspends or deletes a user.
   */
  const requireActiveSession = async (
    req: express.Request,
    res: express.Response,
    options?: { ownerOnly?: boolean }
  ): Promise<{ account: UserAccountProfile } | null> => {
    const session = extractBearerSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return null;
    }

    const account = await accountAuthService.getAccountByUid(session.uid);
    if (!account) {
      res.status(401).json({ error: 'Session is no longer valid. Please sign in again.' });
      return null;
    }

    if (account.status !== 'active') {
      res.status(403).json({
        error: 'This account has been suspended by the Owner/Admin.',
      });
      return null;
    }

    if (options?.ownerOnly && (account.role !== 'owner' || !isOwnerEmail(account.email))) {
      res.status(403).json({ error: 'Owner / Admin authorization required.' });
      return null;
    }

    return { account };
  };

  const WORKER_AUTOLOGIN_COOKIE = 'tsn_worker_autologin';

  const parseCookies = (cookieHeader?: string): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const pair of cookieHeader.split(';')) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
    return out;
  };

  const setWorkerAutoLoginCookie = (
    req: express.Request,
    res: express.Response,
    cookieValue: string
  ) => {
    const isHttps =
      req.secure || String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https';
    const parts = [
      `${WORKER_AUTOLOGIN_COOKIE}=${encodeURIComponent(cookieValue)}`,
      'Path=/',
      'HttpOnly',
      `Max-Age=${7 * 24 * 60 * 60}`,
    ];
    if (isHttps) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  };

  const clearWorkerAutoLoginCookie = (req: express.Request, res: express.Response) => {
    const isHttps =
      req.secure || String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https';
    const parts = [
      `${WORKER_AUTOLOGIN_COOKIE}=`,
      'Path=/',
      'HttpOnly',
      'Max-Age=0',
    ];
    if (isHttps) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  };

  const buildRequestOriginBaseUrl = (req: express.Request): string => {
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'http')
      .split(',')[0]
      .trim();
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? `localhost:${PORT}`)
      .split(',')[0]
      .trim();
    return `${proto}://${host}`;
  };

  // Security Anti-Bot Visual Image CAPTCHA Challenge (math or alphanumeric code)
  app.get('/api/security/challenge', (req, res) => {
    if (!enforceRateLimit(apiActionLimiter, `chg:${getClientIp(req)}`, res)) return;
    const variant = req.query.variant === 'code' ? 'code' : 'math';
    res.json({ challenge: multiTenantSecurityService.issueCaptchaChallenge(variant) });
  });

  // Official Indonesian Business Registration ID (NIB / SIUP / NPWP / AHU) Verification against Government Sources
  app.post('/api/security/verify-business-id', async (req, res) => {
    if (!enforceRateLimit(apiActionLimiter, `bizid:${getClientIp(req)}`, res)) return;
    try {
      const body = (req.body ?? {}) as {
        businessRegistrationId?: unknown;
        businessName?: unknown;
        businessType?: unknown;
      };
      const rawId =
        typeof body.businessRegistrationId === 'string' ? body.businessRegistrationId : '';
      const rawName = typeof body.businessName === 'string' ? body.businessName : undefined;
      const rawType = typeof body.businessType === 'string' ? body.businessType : undefined;

      const verification = await verifyBusinessIdAgainstOfficialSources({
        businessRegistrationId: rawId,
        businessName: rawName,
        businessType: rawType,
      });
      res.json({ verification });
    } catch (error) {
      const err = error as Error;
      res.status(500).json({ error: err.message || 'Unable to verify business registration ID.' });
    }
  });

  // Public Two-Role Registration (Business Owner vs Bound Worker; blocks reserved Platform Owner email)
  app.post('/api/auth/register', async (req, res) => {
    if (!enforceRateLimit(registerLimiter, `reg:${getClientIp(req)}`, res)) return;
    try {
      const body = (req.body ?? {}) as Partial<RegisterPublicAccountPayload>;
      const result = await accountAuthService.registerPublicUser({
        accountCategory:
          body.accountCategory === 'business_owner' ? 'business_owner' : 'worker',
        email: typeof body.email === 'string' ? body.email : '',
        displayName: typeof body.displayName === 'string' ? body.displayName : '',
        password: typeof body.password === 'string' ? body.password : '',
        whatsapp: typeof body.whatsapp === 'string' ? body.whatsapp : '',
        dateOfBirth: typeof body.dateOfBirth === 'string' ? body.dateOfBirth : '',
        nationality: typeof body.nationality === 'string' ? body.nationality : '',
        businessNote: typeof body.businessNote === 'string' ? body.businessNote : undefined,
        businessType: typeof body.businessType === 'string' ? body.businessType : undefined,
        businessDescription:
          typeof body.businessDescription === 'string' ? body.businessDescription : undefined,
        hasPhysicalStore: Boolean(body.hasPhysicalStore),
        businessPresenceMode:
          body.businessPresenceMode === 'physical' ||
          body.businessPresenceMode === 'online_digital' ||
          body.businessPresenceMode === 'physical_and_digital' ||
          body.businessPresenceMode === 'freelance_student'
            ? body.businessPresenceMode
            : undefined,
        storeLocation: typeof body.storeLocation === 'string' ? body.storeLocation : undefined,
        operatingHoursNote:
          typeof body.operatingHoursNote === 'string' ? body.operatingHoursNote : undefined,
        onlineStoreUrl: typeof body.onlineStoreUrl === 'string' ? body.onlineStoreUrl : undefined,
        businessRegistrationId:
          typeof body.businessRegistrationId === 'string'
            ? body.businessRegistrationId
            : undefined,
        businessIdVerificationToken:
          typeof body.businessIdVerificationToken === 'string'
            ? body.businessIdVerificationToken
            : undefined,
        supplierProof: typeof body.supplierProof === 'string' ? body.supplierProof : undefined,
        fulfillmentPlan:
          typeof body.fulfillmentPlan === 'string' ? body.fulfillmentPlan : undefined,
        starterOccupation:
          body.starterOccupation === 'student' ||
          body.starterOccupation === 'freelancer' ||
          body.starterOccupation === 'early_startup' ||
          body.starterOccupation === 'creator_hobbyist'
            ? body.starterOccupation
            : undefined,
        starterProductCategory:
          typeof body.starterProductCategory === 'string'
            ? body.starterProductCategory
            : undefined,
        expectedBusinessModel:
          typeof body.expectedBusinessModel === 'string'
            ? body.expectedBusinessModel
            : undefined,
        productOrServiceOrigin:
          typeof body.productOrServiceOrigin === 'string'
            ? body.productOrServiceOrigin
            : undefined,
        primarySalesChannel:
          typeof body.primarySalesChannel === 'string' ? body.primarySalesChannel : undefined,
        guardianOrSupervisorContact:
          typeof body.guardianOrSupervisorContact === 'string'
            ? body.guardianOrSupervisorContact
            : undefined,
        targetStoreId: typeof body.targetStoreId === 'string' ? body.targetStoreId : undefined,
        boundInviteCode:
          typeof body.boundInviteCode === 'string' ? body.boundInviteCode : undefined,
        jobRole: typeof body.jobRole === 'string' ? body.jobRole : undefined,
        employerOwnerName:
          typeof body.employerOwnerName === 'string' ? body.employerOwnerName : undefined,
        captchaToken: typeof body.captchaToken === 'string' ? body.captchaToken : undefined,
        captchaAnswer: typeof body.captchaAnswer === 'string' ? body.captchaAnswer : undefined,
        secondCaptchaToken:
          typeof body.secondCaptchaToken === 'string' ? body.secondCaptchaToken : undefined,
        secondCaptchaAnswer:
          typeof body.secondCaptchaAnswer === 'string' ? body.secondCaptchaAnswer : undefined,
        honeypot: typeof body.honeypot === 'string' ? body.honeypot : '',
        formFillDurationMs:
          typeof body.formFillDurationMs === 'number' ? body.formFillDurationMs : undefined,
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        headers: req.headers,
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Registration failed.' });
    }
  });

  // One-click Explore Demo: provisions isolated temporary Business Owner + Store Staff sandbox accounts
  app.post('/api/auth/explore-demo', async (req, res) => {
    if (!enforceRateLimit(demoSandboxLimiter, `demo:${getClientIp(req)}`, res)) return;
    try {
      const result = await accountAuthService.provisionExploreDemoAccounts({
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        headers: req.headers,
      });
      clearWorkerAutoLoginCookie(req, res);
      res.status(201).json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 500).json({
        error: err.message || 'Unable to provision Explore Demo workspace.',
      });
    }
  });

  // Email & Password Login (Sets HttpOnly bound-worker auto-login cookie AFTER authenticated first sign-in)
  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    const emailKey = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 120) : '';
    if (!enforceRateLimit(loginLimiter, `login:${getClientIp(req)}:${emailKey}`, res)) return;
    try {
      const result = await accountAuthService.loginWithPassword(
        typeof email === 'string' ? email : '',
        typeof password === 'string' ? password : '',
        {
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
          headers: req.headers,
        }
      );
      if (result.autoLoginCookieValue) {
        setWorkerAutoLoginCookie(req, res, result.autoLoginCookieValue);
      } else {
        clearWorkerAutoLoginCookie(req, res);
      }
      res.json({ account: result.account, token: result.token });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 401).json({ error: err.message || 'Login failed.' });
    }
  });

  // Auto-login resume for bound workers (ONLY works after an authenticated first sign-in & active Owner bind)
  app.post('/api/auth/resume-bound-worker', async (req, res) => {
    if (req.headers['x-requested-with'] !== 'TSNChatbot-App') {
      res.status(403).json({ error: 'Missing required application header.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieVal = cookies[WORKER_AUTOLOGIN_COOKIE];
    if (!cookieVal) {
      res.status(204).end();
      return;
    }
    const resumed = await accountAuthService.resumeBoundWorkerFromCookie(cookieVal, {
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
      headers: req.headers,
    });
    if (!resumed) {
      clearWorkerAutoLoginCookie(req, res);
      res.status(204).end();
      return;
    }
    res.json(resumed);
  });

  app.post('/api/auth/logout', (req, res) => {
    clearWorkerAutoLoginCookie(req, res);
    res.json({ loggedOut: true });
  });

  // Firebase Auth Google Sign-In Session Verification (cryptographically verified via Firebase Identity Toolkit)
  app.post('/api/auth/firebase-session', async (req, res) => {
    if (!enforceRateLimit(firebaseSessionLimiter, `fb:${getClientIp(req)}`, res)) return;
    try {
      const { idToken, userRootFolderIds } = req.body as {
        idToken?: string;
        userRootFolderIds?: Record<string, string>;
      };
      const result = await accountAuthService.verifyFirebaseSession({
        idToken: typeof idToken === 'string' ? idToken : '',
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds,
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        headers: req.headers,
      });
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 401).json({
        error: err.message || 'Google authentication verification failed.',
      });
    }
  });

  // Current Authenticated Profile
  app.get('/api/auth/me', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    res.json({ account: auth.account });
  });

  // Self-service Account Settings: update display name, mobile number, email/contactEmail, note
  app.patch('/api/auth/me', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const {
        displayName,
        email,
        contactEmail,
        whatsapp,
        businessNote,
        currentPasswordForEmailChange,
        userRootFolderIds,
      } = req.body as {
        displayName?: string;
        email?: string;
        contactEmail?: string;
        whatsapp?: string;
        businessNote?: string;
        currentPasswordForEmailChange?: string;
        userRootFolderIds?: Record<string, string>;
      };

      const result = await accountAuthService.updateSelfProfile(
        auth.account.uid,
        {
          displayName: typeof displayName === 'string' ? displayName : '',
          email: typeof email === 'string' ? email : undefined,
          contactEmail: typeof contactEmail === 'string' ? contactEmail : undefined,
          whatsapp: typeof whatsapp === 'string' ? whatsapp : undefined,
          businessNote: typeof businessNote === 'string' ? businessNote : undefined,
          currentPasswordForEmailChange:
            typeof currentPasswordForEmailChange === 'string'
              ? currentPasswordForEmailChange
              : undefined,
        },
        {
          oauthAccessToken: extractOptionalDriveToken(req),
          userRootFolderIds,
        }
      );
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Failed to update profile.' });
    }
  });

  // Self-service Password Change (for both Store Users and Owner/Admin)
  app.post('/api/auth/change-password', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(passwordChangeLimiter, `pwd:${auth.account.uid}`, res)) return;
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
        confirmPassword?: string;
      };
      const result = await accountAuthService.changeSelfPassword(auth.account.uid, {
        currentPassword: typeof currentPassword === 'string' ? currentPassword : '',
        newPassword: typeof newPassword === 'string' ? newPassword : '',
        confirmPassword: typeof confirmPassword === 'string' ? confirmPassword : '',
      });
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({
        error: err.message || 'Failed to change password.',
      });
    }
  });

  // Owner-only: Configure optional backup password for reynaldijulian05@gmail.com
  app.post('/api/auth/owner-password', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { password } = req.body as { password?: string };
      await accountAuthService.setOwnerBackupPassword(
        auth.account.email,
        typeof password === 'string' ? password : ''
      );
      res.json({ updated: true });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Failed to update password.' });
    }
  });

  // Scoped Accounts Listing: Platform Owner sees all; Business Owners see self + workers bound to THEIR stores
  app.get('/api/accounts', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === 'worker') {
      res.status(403).json({ error: 'Only Business Owners or Platform Owner can view managed team accounts.' });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const accounts = await accountAuthService.listAccountsForActor(auth.account, allStores);
    res.json({ accounts });
  });

  // Owner-only: Update user status, assigned stores, category, or contact notes
  app.patch('/api/accounts/:uid', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const {
        status,
        assignedStoreIds,
        accountCategory,
        displayName,
        whatsapp,
        businessNote,
        userRootFolderIds,
      } = req.body as {
        status?: AccountStatus;
        assignedStoreIds?: string[];
        accountCategory?: AccountCategory;
        displayName?: string;
        whatsapp?: string;
        businessNote?: string;
        userRootFolderIds?: Record<string, string>;
      };
      const result = await accountAuthService.updateAccountByOwner(
        req.params.uid,
        { status, assignedStoreIds, accountCategory, displayName, whatsapp, businessNote },
        {
          oauthAccessToken: extractOptionalDriveToken(req),
          userRootFolderIds,
        }
      );
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Failed to update account.' });
    }
  });

  // Owner-only: Archive / Sync a user account snapshot to Google Drive Accounts/ folder
  app.post('/api/accounts/:uid/sync-drive', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { userRootFolderIds } = (req.body ?? {}) as {
        userRootFolderIds?: Record<string, string>;
      };
      const result = await accountAuthService.syncAccountToDrive(req.params.uid, {
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds,
      });
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 500).json({ error: err.message || 'Drive account sync failed.' });
    }
  });

  // Owner-only: Remove a non-owner account
  app.delete('/api/accounts/:uid', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      await accountAuthService.deleteAccountByOwner(req.params.uid);
      res.json({ deleted: true, uid: req.params.uid });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Failed to delete account.' });
    }
  });

  // Scoped Stores Endpoint: returns ONLY custom + seed stores authorized for the authenticated user
  app.get('/api/stores', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const allStores = await multiTenantSecurityService.listMergedStores();
    const allowedIds = new Set(getAccessibleStoreIds(auth.account, allStores));
    res.json({ stores: allStores.filter((s) => allowedIds.has(s.id)) });
  });

  // Certified Merchant Payment QR Credentials (Strictly Business Owner of store or Platform Owner)
  app.post('/api/stores/:storeId/merchant-certification', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: 'Invalid store ID.' });
      return;
    }
    try {
      const body = (req.body ?? {}) as {
        mode?: MerchantCertificationMode;
        acquirerName?: string;
        merchantName?: string;
        merchantCity?: string;
        nmid?: string;
        bcaCorporateId?: string;
        virtualAccountNumber?: string;
        settlementAccountLast4?: string;
        settlementHolderName?: string;
        nibOrNpwp?: string;
        uploadedQrImageDataUrl?: string;
        customBrandLogoDataUrl?: string;
        emvcoStaticPayload?: string;
        counterLabel?: string;
      };
      const certification = await multiTenantSecurityService.saveMerchantCertificationForStore({
        storeId: req.params.storeId,
        actor: auth.account,
        certification: {
          mode: body.mode ?? 'qris_emvco_payload',
          acquirerName: typeof body.acquirerName === 'string' ? body.acquirerName.trim() : '',
          merchantName: typeof body.merchantName === 'string' ? body.merchantName.trim() : '',
          merchantCity: typeof body.merchantCity === 'string' ? body.merchantCity.trim() : '',
          nmid: typeof body.nmid === 'string' ? body.nmid.trim() : undefined,
          bcaCorporateId:
            typeof body.bcaCorporateId === 'string' ? body.bcaCorporateId.trim() : undefined,
          virtualAccountNumber:
            typeof body.virtualAccountNumber === 'string'
              ? body.virtualAccountNumber.replace(/\s+/g, '')
              : undefined,
          settlementAccountLast4:
            typeof body.settlementAccountLast4 === 'string'
              ? body.settlementAccountLast4.trim()
              : '',
          settlementHolderName:
            typeof body.settlementHolderName === 'string'
              ? body.settlementHolderName.trim()
              : '',
          nibOrNpwp: typeof body.nibOrNpwp === 'string' ? body.nibOrNpwp.trim() : undefined,
          uploadedQrImageDataUrl:
            typeof body.uploadedQrImageDataUrl === 'string'
              ? body.uploadedQrImageDataUrl.trim()
              : undefined,
          customBrandLogoDataUrl:
            typeof body.customBrandLogoDataUrl === 'string'
              ? body.customBrandLogoDataUrl.trim()
              : undefined,
          emvcoStaticPayload:
            typeof body.emvcoStaticPayload === 'string' ? body.emvcoStaticPayload.trim() : undefined,
          counterLabel:
            typeof body.counterLabel === 'string' ? body.counterLabel.trim() : undefined,
        },
      });
      await multiTenantSecurityService.appendActivityLog({
        category: 'qr_merchant_certified',
        actor: auth.account.email,
        storeId: req.params.storeId,
        title: 'Merchant Payment Method & QR Certified',
        detail: `Certified ${certification.acquirerName} (${certification.mode}) for ${req.params.storeId} settling to ${certification.settlementHolderName} (**${certification.settlementAccountLast4}).`,
        ipAddress: getClientIp(req),
      });
      res.json({ certification });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Certification update failed.' });
    }
  });

  // 5-Minute Email + Mobile Phone OTP Request (CAPTCHA verified + telemetry recorded)
  app.post('/api/verification/send-codes', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(registerLimiter, `otp:${auth.account.uid}`, res)) return;
    try {
      const body = (req.body ?? {}) as {
        email?: string;
        phone?: string;
        captchaToken?: string;
        captchaAnswer?: string;
        honeypot?: string;
        formFillDurationMs?: number;
      };
      const result = await multiTenantSecurityService.issueDualVerificationCodes({
        actor: auth.account,
        email: typeof body.email === 'string' ? body.email : auth.account.email,
        phone: typeof body.phone === 'string' ? body.phone : auth.account.whatsapp ?? '',
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        captchaToken: typeof body.captchaToken === 'string' ? body.captchaToken : undefined,
        captchaAnswer: typeof body.captchaAnswer === 'string' ? body.captchaAnswer : undefined,
        honeypotValue: typeof body.honeypot === 'string' ? body.honeypot : '',
        formFillDurationMs:
          typeof body.formFillDurationMs === 'number' ? body.formFillDurationMs : undefined,
      });
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Failed to send verification codes.' });
    }
  });

  // Store Creation Requests & Platform Owner Mail URL Approval
  app.get('/api/store-requests', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const requests = await multiTenantSecurityService.listStoreRequestsForActor(auth.account);
    res.json({ requests });
  });

  app.post('/api/store-requests', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `sreq:${auth.account.uid}`, res)) return;
    try {
      const body = (req.body ?? {}) as {
        proposedStoreName?: string;
        businessType?: string;
        businessDescription?: string;
        hasPhysicalStore?: boolean;
        storeLocation?: string;
        onlineStoreUrl?: string;
        businessRegistrationId?: string;
        requiresShipping?: boolean;
        email?: string;
        phone?: string;
        emailCode?: string;
        phoneCode?: string;
        captchaToken?: string;
        captchaAnswer?: string;
        honeypot?: string;
        formFillDurationMs?: number;
      };
      const result = await multiTenantSecurityService.submitStoreCreationRequest({
        actor: auth.account,
        originBaseUrl: buildRequestOriginBaseUrl(req),
        proposedStoreName: typeof body.proposedStoreName === 'string' ? body.proposedStoreName : '',
        businessType: typeof body.businessType === 'string' ? body.businessType : '',
        businessDescription:
          typeof body.businessDescription === 'string' ? body.businessDescription : '',
        hasPhysicalStore: Boolean(body.hasPhysicalStore),
        storeLocation: typeof body.storeLocation === 'string' ? body.storeLocation : undefined,
        onlineStoreUrl: typeof body.onlineStoreUrl === 'string' ? body.onlineStoreUrl : undefined,
        businessRegistrationId:
          typeof body.businessRegistrationId === 'string' ? body.businessRegistrationId : undefined,
        requiresShipping: Boolean(body.requiresShipping),
        email: typeof body.email === 'string' ? body.email : auth.account.email,
        phone: typeof body.phone === 'string' ? body.phone : auth.account.whatsapp ?? '',
        emailCode: typeof body.emailCode === 'string' ? body.emailCode : '',
        phoneCode: typeof body.phoneCode === 'string' ? body.phoneCode : '',
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        captchaToken: typeof body.captchaToken === 'string' ? body.captchaToken : undefined,
        captchaAnswer: typeof body.captchaAnswer === 'string' ? body.captchaAnswer : undefined,
        honeypotValue: typeof body.honeypot === 'string' ? body.honeypot : '',
        formFillDurationMs:
          typeof body.formFillDurationMs === 'number' ? body.formFillDurationMs : undefined,
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Store creation request failed.' });
    }
  });

  // Owner Mail URL Verification Endpoint (validates single-use cryptographic approvalToken)
  app.get('/api/store-requests/verify-link', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const action = req.query.action === 'reject' ? 'reject' : 'approve';
    if (!token || token.length < 16) {
      res.status(400).send('Invalid verification link token.');
      return;
    }
    try {
      const result = await multiTenantSecurityService.decideStoreRequest({
        approvalToken: token,
        decision: action,
        reviewerEmail: 'reynaldijulian05@gmail.com',
        reviewNote: 'Verified via Owner Mail Verification URL',
      });
      if (result.provisionedStore) {
        await accountAuthService.appendOwnedStoreToAccount(
          result.request.requesterUid,
          result.provisionedStore.id
        );
      }
      const safeStoreName = result.request.proposedStoreName.replace(/[<>&"']/g, '');
      const safeStoreId = (result.provisionedStore?.id ?? result.request.provisionedStoreId ?? 'pending').replace(/[<>&"']/g, '');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html><html><head><title>TSNChatbot Owner Verification</title></head><body style="font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;padding:40px;"><div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;"><h1 style="font-size:18px;margin:0 0 8px;">Store Request ${action === 'approve' ? 'Approved' : 'Rejected'}</h1><p style="font-size:14px;color:#475569;line-height:1.5;"><strong>${safeStoreName}</strong> (${safeStoreId}) was ${result.request.status.replace(/_/g, ' ')} via Owner Mail URL verification.</p><a href="/" style="display:inline-block;margin-top:16px;padding:10px 16px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Return to TSNChatbot</a></div></body></html>`);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 404).send('Store creation verification link not found or expired.');
    }
  });

  app.post('/api/store-requests/:requestId/decision', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { decision, reviewNote } = (req.body ?? {}) as {
        decision?: 'approve' | 'reject';
        reviewNote?: string;
      };
      const result = await multiTenantSecurityService.decideStoreRequest({
        requestId: req.params.requestId,
        decision: decision === 'reject' ? 'reject' : 'approve',
        reviewerEmail: auth.account.email,
        reviewNote,
      });
      if (result.provisionedStore) {
        await accountAuthService.appendOwnedStoreToAccount(
          result.request.requesterUid,
          result.provisionedStore.id
        );
      }
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Unable to process decision.' });
    }
  });

  // Security & Anti-Bot / AI / IP Submission Telemetry (Platform Owner sees all; Business Owners scoped)
  app.get('/api/security/telemetry', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === 'worker') {
      res.status(403).json({ error: 'Workers cannot inspect platform security telemetry.' });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const telemetry = await multiTenantSecurityService.listTelemetryForActor(auth.account, allStores);
    res.json({ telemetry });
  });

  // Scoped Persisted System Activity Log (Includes Geo-IP + Device Fingerprints + Suspicious Login Flags)
  app.get('/api/security/activity-logs', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === 'worker') {
      res.status(403).json({ error: 'Workers cannot inspect Main Station security activity logs.' });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const logs = await multiTenantSecurityService.listActivityLogsForActor(auth.account, allStores);
    res.json({ logs });
  });

  // Per-Store Worker Binding Management (Strict 3-worker cap + auto-login toggle)
  app.get('/api/workers/bindings', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    const category = resolveAccountCategory(auth.account);
    if (category === 'worker') {
      res.status(403).json({ error: 'Only Business Owners or Platform Owner can view store worker bindings.' });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const bindings = await multiTenantSecurityService.listWorkerBindingsForActor(auth.account, allStores);
    res.json({ bindings });
  });

  app.post('/api/stores/:storeId/workers/bind', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: 'Invalid store ID.' });
      return;
    }
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: 'Store not found.' });
        return;
      }

      const { workerEmail, jobRole, autoLoginEnabled, captchaToken, captchaAnswer } = (req.body ??
        {}) as {
        workerEmail?: string;
        jobRole?: string;
        autoLoginEnabled?: boolean;
        captchaToken?: string;
        captchaAnswer?: string;
      };
      if (!multiTenantSecurityService.verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
        res.status(403).json({
          error:
            'Visual image CAPTCHA verification failed. Solve the security image before issuing a worker binding code.',
        });
        return;
      }
      const binding = await multiTenantSecurityService.createWorkerBindingSlot({
        actor: auth.account,
        store: targetStore,
        workerEmail: typeof workerEmail === 'string' ? workerEmail : '',
        jobRole: typeof jobRole === 'string' ? jobRole : 'Store Staff',
        autoLoginEnabled: autoLoginEnabled !== false,
      });

      let updatedWorkerAccount: UserAccountProfile | null = null;
      if (binding.workerEmail !== '*') {
        updatedWorkerAccount = await accountAuthService.grantStoreToExistingWorker({
          store: targetStore,
          workerEmail: binding.workerEmail,
          jobRole: binding.jobRole,
          autoLoginEnabled: binding.autoLoginEnabled,
        });
        if (updatedWorkerAccount) {
          await multiTenantSecurityService.markExistingWorkerActiveBinding({
            store: targetStore,
            workerUid: updatedWorkerAccount.uid,
            workerEmail: updatedWorkerAccount.email,
            workerDisplayName: updatedWorkerAccount.displayName,
            jobRole: binding.jobRole,
            autoLoginEnabled: binding.autoLoginEnabled,
          });
        }
      }

      const latestBindings = await multiTenantSecurityService.listBindingsForStore(targetStore.id);
      const saved =
        latestBindings.find((b) => b.id === binding.id || b.workerEmail === binding.workerEmail) ??
        binding;

      res.status(201).json({ binding: saved, workerAccount: updatedWorkerAccount });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Unable to bind worker slot.' });
    }
  });

  app.patch('/api/stores/:storeId/workers/:bindingId', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: 'Store not found.' });
        return;
      }
      const { autoLoginEnabled, jobRole } = (req.body ?? {}) as {
        autoLoginEnabled?: boolean;
        jobRole?: string;
      };
      const updated = await multiTenantSecurityService.updateWorkerBinding({
        actor: auth.account,
        store: targetStore,
        bindingId: req.params.bindingId,
        autoLoginEnabled,
        jobRole,
      });
      res.json({ binding: updated });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Unable to update worker binding.' });
    }
  });

  app.delete('/api/stores/:storeId/workers/:bindingId', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === req.params.storeId);
      if (!targetStore) {
        res.status(404).json({ error: 'Store not found.' });
        return;
      }
      const revoked = await multiTenantSecurityService.revokeWorkerBinding({
        actor: auth.account,
        store: targetStore,
        bindingId: req.params.bindingId,
      });
      await accountAuthService.removeStoreFromAccountBindings(
        targetStore.id,
        revoked.workerUid,
        revoked.workerEmail
      );
      res.json({ revoked });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Unable to revoke worker binding.' });
    }
  });

  // Google Drive Service Account & Vault status (Owner-only)
  app.get('/api/drive/status', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    res.json({
      ...googleDriveService.getStatus(),
      tokenVault: getTokenVaultHealth(),
    });
  });

  // Owner-only helper: returns the server's configured master GOOGLE_DRIVE_APP_STORAGE_ID for the authenticated Owner
  app.get('/api/drive/owner-master-id', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    res.json({
      appStorageFolderId: googleDriveService.getOwnerMasterAppStorageId(),
    });
  });

  // Create/verify TSNChatbot root folders AND per-bot + Accounts subfolders inside Google Drive (Owner-only)
  app.post('/api/drive/bootstrap-folders', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const token = extractOptionalDriveToken(req) ?? '';
      const { storeIds, userRootFolderIds, includeAccountsSubfolders } = (req.body ?? {}) as {
        storeIds?: unknown;
        userRootFolderIds?: Record<string, string>;
        includeAccountsSubfolders?: boolean;
      };

      const cleanStoreIds = Array.isArray(storeIds)
        ? storeIds.filter((id): id is string => isValidStoreId(id)).slice(0, 50)
        : ['bot1', 'bot2', 'bot3'];

      const masterAppStorageId = (userRootFolderIds?.AppStorage ?? '').trim();
      if (token && masterAppStorageId) {
        const arranged = await googleDriveService.verifyAndArrangeFromAppStorage({
          appStorageFolderId: masterAppStorageId,
          storeIds: cleanStoreIds,
          includeAccountsSubfolders:
            typeof includeAccountsSubfolders === 'boolean' ? includeAccountsSubfolders : true,
          oauthAccessToken: token,
        });
        res.json({ folders: arranged.folders, hierarchy: arranged.hierarchy, arranged });
        return;
      }

      if (token) {
        const hierarchy = await googleDriveService.bootstrapFullDriveHierarchy(token, {
          storeIds: cleanStoreIds,
          existingRootFolderIds: userRootFolderIds,
          includeAccountsSubfolders:
            typeof includeAccountsSubfolders === 'boolean' ? includeAccountsSubfolders : true,
        });
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }

      // Headless 24/7 Service Account fallback if configured server-side
      const status = googleDriveService.getStatus();
      if (status.serviceAccountConnected) {
        const hierarchy = await googleDriveService.bootstrapServiceAccountHierarchy(cleanStoreIds);
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }

      res.status(401).json({
        error: 'Sign in with Google to automatically create folders and subfolders in your Drive.',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to initialize Drive folders.';
      res.status(500).json({ error: message });
    }
  });

  // Provision subfolders for all stores or a newly added store bot inside existing/new Drive roots (Owner-only)
  app.post('/api/drive/provision-subfolders', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const token = extractOptionalDriveToken(req) ?? '';
      const { storeIds, userRootFolderIds, includeAccountsSubfolders } = (req.body ?? {}) as {
        storeIds?: unknown;
        userRootFolderIds?: Record<string, string>;
        includeAccountsSubfolders?: boolean;
      };

      const cleanStoreIds = Array.isArray(storeIds)
        ? storeIds.filter((id): id is string => isValidStoreId(id)).slice(0, 50)
        : [];

      if (cleanStoreIds.length === 0 && includeAccountsSubfolders === false) {
        res.status(400).json({ error: 'Provide at least one valid storeId to provision subfolders for.' });
        return;
      }

      const masterAppStorageId = (userRootFolderIds?.AppStorage ?? '').trim();
      if (token && masterAppStorageId) {
        const arranged = await googleDriveService.verifyAndArrangeFromAppStorage({
          appStorageFolderId: masterAppStorageId,
          storeIds: cleanStoreIds,
          includeAccountsSubfolders:
            typeof includeAccountsSubfolders === 'boolean' ? includeAccountsSubfolders : true,
          oauthAccessToken: token,
        });
        res.json({ folders: arranged.folders, hierarchy: arranged.hierarchy, arranged });
        return;
      }

      if (token) {
        const hierarchy = await googleDriveService.bootstrapFullDriveHierarchy(token, {
          storeIds: cleanStoreIds,
          existingRootFolderIds: userRootFolderIds,
          includeAccountsSubfolders:
            typeof includeAccountsSubfolders === 'boolean' ? includeAccountsSubfolders : true,
        });
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }

      const status = googleDriveService.getStatus();
      if (status.serviceAccountConnected) {
        const hierarchy = await googleDriveService.bootstrapServiceAccountHierarchy(cleanStoreIds);
        res.json({ folders: hierarchy.roots, hierarchy });
        return;
      }

      res.status(401).json({
        error: 'Sign in with Google to automatically create subfolders in your Google Drive.',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to provision Google Drive subfolders.';
      res.status(500).json({ error: message });
    }
  });

  // Verify master App Storage Folder ID against Google Drive & auto-arrange subfolders inside it (Owner-only)
  app.post('/api/drive/verify-and-arrange', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);
      const { appStorageFolderId, storeIds, includeAccountsSubfolders } = (req.body ?? {}) as {
        appStorageFolderId?: string;
        storeIds?: unknown;
        includeAccountsSubfolders?: boolean;
      };

      const cleanStoreIds = Array.isArray(storeIds)
        ? storeIds.filter((id): id is string => isValidStoreId(id)).slice(0, 50)
        : ['bot1', 'bot2', 'bot3'];

      const result = await googleDriveService.verifyAndArrangeFromAppStorage({
        appStorageFolderId,
        storeIds: cleanStoreIds,
        includeAccountsSubfolders:
          typeof includeAccountsSubfolders === 'boolean' ? includeAccountsSubfolders : true,
        oauthAccessToken,
      });

      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to verify and arrange folders inside App Storage.';
      res.status(400).json({ error: message });
    }
  });

  // Relocate an existing Google Drive folder inside a target parent folder (Owner-only, requires explicit UI confirmation)
  app.post('/api/drive/move-folder', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `drive-move:${auth.account.uid}`, res)) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);
      const { sourceFolderId, destinationParentId, newFolderName } = (req.body ?? {}) as {
        sourceFolderId?: string;
        destinationParentId?: string;
        newFolderName?: string;
      };

      const result = await googleDriveService.moveFolderIntoParent({
        sourceFolderId: typeof sourceFolderId === 'string' ? sourceFolderId : '',
        destinationParentId: typeof destinationParentId === 'string' ? destinationParentId : '',
        newFolderName: typeof newFolderName === 'string' ? newFolderName : undefined,
        oauthAccessToken,
      });

      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to move Google Drive folder.';
      res.status(400).json({ error: message });
    }
  });

  // Save chat transcript, order detail, system log, or backup to per-bot Drive folder (Authenticated + RBAC enforced)
  app.post('/api/drive/sync', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `drive-sync:${auth.account.uid}`, res)) return;
    try {
      const oauthAccessToken = extractOptionalDriveToken(req);

      const body = req.body as
        | DriveArchiveFile
        | { record?: DriveArchiveFile; userRootFolderIds?: Record<string, string> };

      const record = 'record' in body && body.record ? body.record : (body as DriveArchiveFile);
      const userRootFolderIds =
        'userRootFolderIds' in body ? body.userRootFolderIds : undefined;

      if (!record || !record.fileName || !record.storeId || !record.rootCategory) {
        res.status(400).json({ error: 'Invalid archive record payload.' });
        return;
      }

      const accessCheck = canAccountSyncDriveRecord({
        role: auth.account.role,
        status: auth.account.status,
        assignedStoreIds: auth.account.assignedStoreIds,
        rootCategory: record.rootCategory,
        storeId: record.storeId,
      });
      if (!accessCheck.allowed) {
        res.status(403).json({ error: accessCheck.reason || 'Access denied for this Drive folder.' });
        return;
      }

      const result = await googleDriveService.saveArchiveRecord(record, {
        oauthAccessToken: auth.account.role === 'owner' ? oauthAccessToken : undefined,
        userRootFolderIds: auth.account.role === 'owner' ? userRootFolderIds : undefined,
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to archive record.';
      res.status(500).json({ error: message });
    }
  });

  // Delete a synced Google Drive file after explicit Owner confirmation (Owner-only)
  app.delete('/api/drive/files/:fileId', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      if (!isValidDriveItemId(req.params.fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID.' });
        return;
      }
      const token = extractOptionalDriveToken(req) ?? '';
      if (!token) {
        res.status(401).json({ error: 'Sign in with Google to delete files from Google Drive.' });
        return;
      }
      await googleDriveService.deleteDriveFileWithOAuth(token, req.params.fileId);
      res.json({ deleted: true, fileId: req.params.fileId });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to delete file from Google Drive.';
      res.status(500).json({ error: message });
    }
  });

  // Server-side encrypted Discord bot token storage (Business Owner of store OR Platform Owner; never returns plaintext token)
  app.post('/api/bots/:storeId/token', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const { storeId } = req.params;
      if (!isValidStoreId(storeId)) {
        res.status(400).json({ error: 'Invalid store identifier.' });
        return;
      }
      const allStores = await multiTenantSecurityService.listMergedStores();
      const targetStore = allStores.find((s) => s.id === storeId);
      if (!targetStore || !canBindWorkersForStore(auth.account, targetStore)) {
        res.status(403).json({ error: 'Only the Business Owner of this store or Platform Owner can configure its bot token.' });
        return;
      }
      const { token } = req.body as { token?: string };
      if (!token || typeof token !== 'string') {
        res.status(400).json({ error: 'Bot token is required.' });
        return;
      }
      const saved = encryptAndStoreBotToken(storeId, token);
      res.json({
        storeId,
        tokenConfigured: true,
        fingerprint: saved.fingerprint,
        updatedAt: saved.updatedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to store bot token.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/bots/:storeId/token', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: 'Invalid store identifier.' });
      return;
    }
    const allStores = await multiTenantSecurityService.listMergedStores();
    const targetStore = allStores.find((s) => s.id === req.params.storeId);
    if (!targetStore || !canBindWorkersForStore(auth.account, targetStore)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json(getTokenVaultStatus(req.params.storeId));
  });

  // Real-time Discord API v10 connectivity ping for each managed bot (Business Owner / Platform Owner)
  app.post('/api/bots/ping', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (resolveAccountCategory(auth.account) === 'worker') {
      res.status(403).json({ error: 'Workers cannot ping gateway vaults.' });
      return;
    }
    if (!enforceRateLimit(apiActionLimiter, `ping:${auth.account.uid}`, res)) return;
    try {
      const { bots } = req.body as {
        bots?: Array<{
          storeId?: unknown;
          storeName?: unknown;
          botHandle?: unknown;
          status?: unknown;
          tokenConfigured?: unknown;
          uptimePct?: unknown;
        }>;
      };

      if (!Array.isArray(bots) || bots.length === 0) {
        res.status(400).json({ error: 'Provide at least one store bot to ping.' });
        return;
      }

      const allowedStatuses = new Set<BotHealthStatus>([
        'online',
        'degraded',
        'maintenance',
        'offline',
      ]);

      const sanitizedBots = bots.slice(0, 50).map((item, idx) => {
        const rawStatus = typeof item.status === 'string' ? item.status : 'online';
        const status: BotHealthStatus = allowedStatuses.has(rawStatus as BotHealthStatus)
          ? (rawStatus as BotHealthStatus)
          : 'online';

        return {
          storeId:
            typeof item.storeId === 'string' && isValidStoreId(item.storeId)
              ? item.storeId.trim()
              : `bot${idx + 1}`,
          storeName:
            typeof item.storeName === 'string' && item.storeName.trim()
              ? item.storeName.trim().slice(0, 120)
              : `Store ${idx + 1}`,
          botHandle:
            typeof item.botHandle === 'string' && item.botHandle.trim()
              ? item.botHandle.trim().slice(0, 120)
              : 'DiscordBot',
          status,
          tokenConfigured: Boolean(item.tokenConfigured),
          uptimePct:
            typeof item.uptimePct === 'number' && Number.isFinite(item.uptimePct)
              ? Math.min(100, Math.max(0, item.uptimePct))
              : 100,
        };
      });

      const results = await Promise.all(
        sanitizedBots.map((bot) => pingBotAgainstDiscordApi(bot))
      );

      res.json({
        checkedAt: new Date().toISOString(),
        serverUptimeSeconds: Math.floor(process.uptime()),
        results,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Discord API connectivity check failed.';
      res.status(500).json({ error: message });
    }
  });

  // Real-time Discord Activity Sync (connection status, message count, server presence for all active bots)
  app.post('/api/bots/activity-sync', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (resolveAccountCategory(auth.account) === 'worker') {
      res.status(403).json({ error: 'Workers cannot access fleet Discord Activity Sync.' });
      return;
    }
    if (!enforceRateLimit(apiActionLimiter, `activity-sync:${auth.account.uid}`, res)) return;

    try {
      const { activityHints } = req.body as {
        activityHints?: Array<{
          storeId?: unknown;
          activeChatsToday?: unknown;
          archivedChatCount?: unknown;
          deliveredWebhookCount?: unknown;
        }>;
      };

      const hintsMap = new Map<
        string,
        { activeChatsToday: number; archivedChatCount: number; deliveredWebhookCount: number }
      >();
      if (Array.isArray(activityHints)) {
        for (const item of activityHints.slice(0, 60)) {
          if (item && typeof item.storeId === 'string' && isValidStoreId(item.storeId)) {
            const toCount = (v: unknown) =>
              typeof v === 'number' && Number.isFinite(v) && v >= 0
                ? Math.min(1_000_000, Math.floor(v))
                : 0;
            hintsMap.set(item.storeId.trim(), {
              activeChatsToday: toCount(item.activeChatsToday),
              archivedChatCount: toCount(item.archivedChatCount),
              deliveredWebhookCount: toCount(item.deliveredWebhookCount),
            });
          }
        }
      }

      const allStores = await multiTenantSecurityService.listMergedStores();
      const allowedIds = new Set(getAccessibleStoreIds(auth.account, allStores));
      const activeStores = allStores.filter(
        (store) => allowedIds.has(store.id) && store.status === 'online'
      );

      const bots = await Promise.all(
        activeStores.map((store) => {
          const hint = hintsMap.get(store.id);
          return syncBotActivityFromDiscordApi({
            storeId: store.id,
            storeName: store.storeName,
            botHandle: store.discordConfig.botHandle,
            applicationId: store.discordConfig.applicationId,
            status: store.status,
            tokenConfigured: store.discordConfig.tokenConfigured,
            activeChatsToday: hint?.activeChatsToday ?? store.stats.activeChatsToday ?? 0,
            archivedChatCount: hint?.archivedChatCount ?? 0,
            deliveredWebhookCount: hint?.deliveredWebhookCount ?? 0,
          });
        })
      );

      const summary = summarizeDiscordActivitySync(bots);
      const discordGatewayReachable =
        bots.length === 0 ? true : bots.some((bot) => bot.discordApiReachable);

      res.json({
        syncedAt: new Date().toISOString(),
        discordGatewayReachable,
        ...summary,
        bots,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Discord activity sync failed.';
      res.status(500).json({ error: message });
    }
  });

  // Real-time expedition tracking lookup (Authenticated active users only)
  app.get('/api/tracking/:courier/:awb', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    try {
      const result = lookupExpeditionTracking(req.params.courier, req.params.awb);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tracking lookup failed.';
      res.status(400).json({ error: message });
    }
  });

  // Server-side Discord Webhook notification dispatcher (Authenticated active users + strict host/path validation)
  app.post('/api/webhooks/discord/dispatch', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `webhook:${auth.account.uid}`, res)) return;
    const startedAt = Date.now();
    try {
      const { webhookUrl, payload, storeId } = req.body as {
        webhookUrl?: string;
        payload?: Record<string, unknown>;
        storeId?: string;
      };

      if (typeof webhookUrl !== 'string') {
        res.status(400).json({ ok: false, error: 'Discord webhookUrl is required.' });
        return;
      }

      const validation = validateDiscordWebhookUrl(webhookUrl);
      if (!validation.valid) {
        res.status(400).json({ ok: false, error: validation.error });
        return;
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        res.status(400).json({ ok: false, error: 'Valid Discord JSON payload is required.' });
        return;
      }

      // Reconstruct sanitized payload fields only (prevent forwarding arbitrary large bodies)
      const sanitizedPayload = {
        username:
          typeof payload.username === 'string'
            ? payload.username.slice(0, 80)
            : 'TSNChatbot Dispatch',
        content:
          typeof payload.content === 'string' ? payload.content.slice(0, 1500) : undefined,
        embeds: Array.isArray(payload.embeds) ? payload.embeds.slice(0, 4) : [],
      };

      const outboundHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'TSNChatbot-WebhookDispatcher/1.0',
        Accept: 'application/json',
      };

      const upstream = await fetch(validation.normalizedUrl, {
        method: 'POST',
        headers: outboundHeaders,
        body: JSON.stringify(sanitizedPayload),
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });

      const latencyMs = Math.max(1, Date.now() - startedAt);

      // Collect safe response headers (excluding cookies/auth) for Webhook Debugger
      const responseHeaders: Record<string, string> = {};
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === 'set-cookie' || lower === 'cookie' || lower === 'authorization') {
          return;
        }
        responseHeaders[key] = value.slice(0, 300);
      });

      const rawText = (await upstream.text().catch(() => '')).slice(0, 4000);
      let responseBody: unknown;
      if (!rawText) {
        responseBody =
          upstream.status === 204
            ? { status: 204, message: '204 No Content (Discord accepted webhook payload)' }
            : { status: upstream.status, message: 'Empty response body' };
      } else {
        try {
          responseBody = JSON.parse(rawText);
        } catch {
          responseBody = { rawText };
        }
      }

      if (upstream.status >= 200 && upstream.status < 300) {
        if (typeof storeId === 'string' && isValidStoreId(storeId)) {
          recordDiscordMessageActivity(storeId, 1);
        }
        res.json({
          ok: true,
          httpStatus: upstream.status,
          latencyMs,
          targetUrlMasked: validation.maskedUrl,
          requestHeaders: outboundHeaders,
          responseHeaders,
          responseBody,
        });
        return;
      }

      let errorMsg = `Discord webhook rejected payload (HTTP ${upstream.status}).`;
      if (
        responseBody &&
        typeof responseBody === 'object' &&
        'message' in responseBody &&
        typeof (responseBody as { message?: unknown }).message === 'string'
      ) {
        const msg = (responseBody as { message: string }).message.trim();
        if (msg) {
          errorMsg = `Discord HTTP ${upstream.status}: ${msg.slice(0, 180)}`;
        }
      }

      res.status(502).json({
        ok: false,
        httpStatus: upstream.status,
        latencyMs,
        targetUrlMasked: validation.maskedUrl,
        requestHeaders: outboundHeaders,
        responseHeaders,
        responseBody,
        error: errorMsg,
      });
    } catch (error) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const message =
        error instanceof Error ? error.message : 'Discord webhook dispatch timed out.';
      res.status(502).json({
        ok: false,
        httpStatus: 0,
        latencyMs,
        requestHeaders: {
          'Content-Type': 'application/json',
          'User-Agent': 'TSNChatbot-WebhookDispatcher/1.0',
        },
        responseHeaders: {},
        responseBody: { error: message },
        error: message,
      });
    }
  });

  // Automated Low-Stock Email Digest Status & Delivery History (Owner / Admin Only)
  app.get('/api/notifications/low-stock-digest', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const status = await getLowStockDigestStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: 'Unable to load low-stock email digest history.' });
    }
  });

  // Dispatch Automated or Manual Low-Stock Email Digest (Owner / Admin Only)
  app.post('/api/notifications/low-stock-digest', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const body = req.body as {
        recipientEmail?: string;
        items?: unknown;
        triggerSource?: 'auto_stock_drop' | 'manual_owner';
        storeFilterId?: string;
        includeOutOfStockOnly?: boolean;
      };
      const result = await dispatchLowStockDigestEmail({
        recipientEmail: typeof body.recipientEmail === 'string' ? body.recipientEmail : '',
        items: body.items,
        triggerSource: body.triggerSource,
        storeFilterId: body.storeFilterId,
        includeOutOfStockOnly: body.includeOutOfStockOnly,
      });
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({
        error: err.message || 'Unable to dispatch low-stock email digest.',
      });
    }
  });

  // Automated Daily Google Drive Backup Scheduler Status & Manual Trigger (Owner / Admin Only)
  app.get('/api/backups/daily-status', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const status = await dailyBackupScheduler.getStatusSnapshot({
        hasUserOAuthToken: Boolean(extractOptionalDriveToken(req)),
      });
      res.json(status);
    } catch {
      res.status(500).json({ error: 'Unable to load daily backup scheduler status.' });
    }
  });

  app.patch('/api/backups/schedule', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { enabled, scheduleHourUtc, scheduleMinuteUtc } = (req.body ?? {}) as {
        enabled?: boolean;
        scheduleHourUtc?: number;
        scheduleMinuteUtc?: number;
      };
      const status = await dailyBackupScheduler.updateSchedule(
        { enabled, scheduleHourUtc, scheduleMinuteUtc },
        { hasUserOAuthToken: Boolean(extractOptionalDriveToken(req)) }
      );
      res.json(status);
    } catch {
      res.status(400).json({ error: 'Unable to update daily backup schedule.' });
    }
  });

  app.post('/api/backups/run-now', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `backup:${auth.account.uid}`, res)) return;
    try {
      const body = (req.body ?? {}) as {
        userRootFolderIds?: Record<string, string>;
        stores?: StoreBot[];
        orders?: OrderRecord[];
        archiveFiles?: DriveArchiveFile[];
      };

      const result = await dailyBackupScheduler.runBackupNow({
        triggerSource: 'manual_owner',
        oauthAccessToken: extractOptionalDriveToken(req),
        userRootFolderIds: body.userRootFolderIds,
        storesSnapshot: Array.isArray(body.stores) ? body.stores : undefined,
        ordersSnapshot: Array.isArray(body.orders) ? body.orders : undefined,
        archiveFilesSnapshot: Array.isArray(body.archiveFiles) ? body.archiveFiles : undefined,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Automated daily backup execution failed.';
      res.status(500).json({ error: message });
    }
  });

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Start automated daily Google Drive backup task (/Backups/<botId>/)
  dailyBackupScheduler.start();

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TSNChatbot server running on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown for 24/7 process managers (Docker, PM2, systemd, Cloud Run)
  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; closing TSNChatbot HTTP server gracefully...`);
    dailyBackupScheduler.stop();
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
