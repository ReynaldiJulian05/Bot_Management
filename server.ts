import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import {
  analyzeMediaWithNeon,
  runHighThinkingAdvisor,
  runStoreChat,
} from './server/geminiService';
import { googleDriveService } from './server/googleDriveService';
import {
  encryptAndStoreBotToken,
  getTokenVaultHealth,
  getTokenVaultStatus,
  lookupExpeditionTracking,
  pingBotAgainstDiscordApi,
} from './server/multiTenantManager';
import {
  accountAuthService,
  verifySessionToken,
} from './server/accountAuthService';
import {
  dispatchLowStockDigestEmail,
  getLowStockDigestStatus,
} from './server/lowStockEmailService';
import { geminiUsageTracker } from './server/geminiUsageTracker';
import { dailyBackupScheduler } from './server/dailyBackupScheduler';
import type {
  AccountStatus,
  BotHealthStatus,
  DriveArchiveFile,
  GeminiModelChoice,
  OrderRecord,
  StoreBot,
  UserAccountProfile,
} from './src/types';
import { isOwnerEmail } from './src/utils/rbacLogic';
import {
  SlidingWindowRateLimiter,
  canAccountSyncDriveRecord,
  isValidDriveItemId,
  isValidStoreId,
} from './src/utils/rateLimitLogic';
import { validateDiscordWebhookUrl } from './src/utils/webhookLogic';

const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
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

  // Public User Registration (strictly assigns 'user' role; blocks reserved Owner email)
  app.post('/api/auth/register', async (req, res) => {
    if (!enforceRateLimit(registerLimiter, `reg:${getClientIp(req)}`, res)) return;
    try {
      const { email, displayName, password, whatsapp, businessNote } = req.body as {
        email?: string;
        displayName?: string;
        password?: string;
        whatsapp?: string;
        businessNote?: string;
      };
      const result = await accountAuthService.registerPublicUser({
        email: typeof email === 'string' ? email : '',
        displayName: typeof displayName === 'string' ? displayName : '',
        password: typeof password === 'string' ? password : '',
        whatsapp: typeof whatsapp === 'string' ? whatsapp : undefined,
        businessNote: typeof businessNote === 'string' ? businessNote : undefined,
      });
      res.status(201).json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 400).json({ error: err.message || 'Registration failed.' });
    }
  });

  // Email & Password Login (Standard Users + Owner if OWNER_ADMIN_PASSWORD or backup password is configured)
  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
    const emailKey = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 120) : '';
    if (!enforceRateLimit(loginLimiter, `login:${getClientIp(req)}:${emailKey}`, res)) return;
    try {
      const result = await accountAuthService.loginWithPassword(
        typeof email === 'string' ? email : '',
        typeof password === 'string' ? password : ''
      );
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode ?? 401).json({ error: err.message || 'Login failed.' });
    }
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

  // Owner-only: List all registered accounts
  app.get('/api/accounts', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    const accounts = await accountAuthService.listAllAccounts();
    res.json({ accounts });
  });

  // Owner-only: Update user status, assigned stores, or contact notes
  app.patch('/api/accounts/:uid', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { status, assignedStoreIds, displayName, whatsapp, businessNote, userRootFolderIds } =
        req.body as {
          status?: AccountStatus;
          assignedStoreIds?: string[];
          displayName?: string;
          whatsapp?: string;
          businessNote?: string;
          userRootFolderIds?: Record<string, string>;
        };
      const result = await accountAuthService.updateAccountByOwner(
        req.params.uid,
        { status, assignedStoreIds, displayName, whatsapp, businessNote },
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

  // Multi-turn Gemini store chatbot (Authenticated active users only)
  app.post('/api/chat', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `chat:${auth.account.uid}`, res)) return;
    try {
      const { store, history, message, model, enableHighThinking } = req.body as {
        store?: StoreBot;
        history?: { role: 'user' | 'assistant'; content: string }[];
        message?: string;
        model?: GeminiModelChoice;
        enableHighThinking?: boolean;
      };

      if (!store || typeof store.storeName !== 'string') {
        res.status(400).json({ error: 'Valid store configuration is required.' });
        return;
      }
      if (
        auth.account.role !== 'owner' &&
        typeof store.id === 'string' &&
        !auth.account.assignedStoreIds.includes('*') &&
        !auth.account.assignedStoreIds.includes(store.id)
      ) {
        res.status(403).json({ error: 'You do not have access to simulate this store.' });
        return;
      }
      if (!message || typeof message !== 'string' || message.trim().length === 0) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }

      const result = await runStoreChat({
        store,
        history: Array.isArray(history) ? history : [],
        message: message.trim().slice(0, 4000),
        model: model ?? 'gemini-4-hydrogen',
        enableHighThinking: Boolean(enableHighThinking),
      });

      const trackedStoreId =
        typeof store.id === 'string' && isValidStoreId(store.id) ? store.id : 'fleet';
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName: store.storeName.slice(0, 120),
        model: result.modelUsed,
        endpoint: 'chat',
        usage: result.usage,
      });

      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gemini chat request failed.';
      res.status(500).json({ error: message });
    }
  });

  // Multimodal image & video analysis powered by gemini-4-neon (Authenticated active users only)
  app.post('/api/analyze-media', async (req, res) => {
    const auth = await requireActiveSession(req, res);
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `media:${auth.account.uid}`, res)) return;
    try {
      const { base64Data, mimeType, prompt, storeId, storeName, mediaKind } = req.body as {
        base64Data?: string;
        mimeType?: string;
        prompt?: string;
        storeId?: string;
        storeName?: string;
        mediaKind?: 'image' | 'video';
      };

      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Base64 media payload is required.' });
        return;
      }
      const normalizedMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
      if (!ALLOWED_MEDIA_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: 'Only JPEG, PNG, WebP, GIF, MP4, WebM, and QuickTime media types are supported.',
        });
        return;
      }

      const safeStoreName =
        typeof storeName === 'string' && storeName.trim()
          ? storeName.trim().slice(0, 120)
          : 'TSNChatbot Store';

      const result = await analyzeMediaWithNeon({
        base64Data,
        mimeType: normalizedMime,
        prompt: typeof prompt === 'string' ? prompt.slice(0, 1500) : '',
        storeName: safeStoreName,
        mediaKind: mediaKind === 'video' || normalizedMime.startsWith('video/') ? 'video' : 'image',
      });

      const trackedStoreId =
        typeof storeId === 'string' && isValidStoreId(storeId) ? storeId : 'fleet';
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName: safeStoreName,
        model: result.modelUsed,
        endpoint: 'media',
        usage: result.usage,
      });

      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gemini 4 Neon media analysis failed.';
      res.status(500).json({ error: message });
    }
  });

  // High-thinking architectural & operational diagnostics powered by gemini-4-carbon (Owner-only)
  app.post('/api/advisor', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!enforceRateLimit(apiActionLimiter, `advisor:${auth.account.uid}`, res)) return;
    try {
      const { question, storeSummary, storeId, storeName } = req.body as {
        question?: string;
        storeSummary?: string;
        storeId?: string;
        storeName?: string;
      };

      if (!question || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Question is required for the architecture advisor.' });
        return;
      }

      const result = await runHighThinkingAdvisor({
        question: question.trim().slice(0, 3000),
        storeSummary: typeof storeSummary === 'string' ? storeSummary.slice(0, 4000) : '',
      });

      const trackedStoreId =
        typeof storeId === 'string' && isValidStoreId(storeId) ? storeId : 'bot1';
      void geminiUsageTracker.recordUsage({
        storeId: trackedStoreId,
        storeName:
          typeof storeName === 'string' && storeName.trim()
            ? storeName.trim().slice(0, 120)
            : 'Fleet Architecture Advisor',
        model: result.modelUsed,
        endpoint: 'advisor',
        usage: result.usage,
      });

      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gemini 4 Carbon advisor request failed.';
      res.status(500).json({ error: message });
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

  // Server-side encrypted Discord bot token storage (Owner-only; never returns plaintext token)
  app.post('/api/bots/:storeId/token', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { storeId } = req.params;
      if (!isValidStoreId(storeId)) {
        res.status(400).json({ error: 'Invalid store identifier.' });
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
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    if (!isValidStoreId(req.params.storeId)) {
      res.status(400).json({ error: 'Invalid store identifier.' });
      return;
    }
    res.json(getTokenVaultStatus(req.params.storeId));
  });

  // Real-time Discord API v10 connectivity ping for each managed bot (Owner-only)
  app.post('/api/bots/ping', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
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
      const { webhookUrl, payload } = req.body as {
        webhookUrl?: string;
        payload?: Record<string, unknown>;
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

  // Real-Time Gemini AI API Request & Daily Token Usage Telemetry (Owner / Admin Only)
  app.get('/api/telemetry/gemini-usage', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const snapshot = await geminiUsageTracker.getSnapshot();
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: 'Unable to load Gemini AI usage telemetry.' });
    }
  });

  app.patch('/api/telemetry/gemini-usage/quotas', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const { dailyTokenLimitPerStore, dailyRequestLimitPerStore, warningThresholdPct } =
        (req.body ?? {}) as {
          dailyTokenLimitPerStore?: number;
          dailyRequestLimitPerStore?: number;
          warningThresholdPct?: number;
        };
      const snapshot = await geminiUsageTracker.updateQuotaConfig({
        dailyTokenLimitPerStore,
        dailyRequestLimitPerStore,
        warningThresholdPct,
      });
      res.json(snapshot);
    } catch {
      res.status(400).json({ error: 'Unable to update Gemini usage quotas.' });
    }
  });

  app.post('/api/telemetry/gemini-usage/reset', async (req, res) => {
    const auth = await requireActiveSession(req, res, { ownerOnly: true });
    if (!auth) return;
    try {
      const snapshot = await geminiUsageTracker.resetDailyCounters();
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: 'Unable to reset daily Gemini usage counters.' });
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
