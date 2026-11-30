import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FormSubmissionSecurityTelemetry,
  MerchantPaymentCertification,
  SecurityChallengePrompt,
  StoreBot,
  StoreCreationRequest,
  SystemActivityCategory,
  SystemActivityLogEntry,
  UserAccountProfile,
  WorkerBindingRecord,
} from '../src/types';
import { DEFAULT_PAYMENT_CATALOG } from '../src/utils/posLogic';
import {
  MAX_STORES_PER_BUSINESS_OWNER,
  MAX_WORKERS_PER_STORE,
  VERIFICATION_CODE_TTL_MS,
  canBindWorkersForStore,
  isOwnerEmail,
  normalizeEmail,
  resolveAccountCategory,
} from '../src/utils/rbacLogic';
import { evaluateSubmissionTelemetry } from '../src/utils/securityTelemetryLogic';
import { validateMerchantPaymentCertificationInput } from '../src/utils/posQrLogic';
import {
  generateCaptchaCode,
  renderObfuscatedCaptchaSvg,
} from '../src/utils/visualCaptchaSvg';
import {
  DEMO_STORE_ID_PREFIX,
  buildDemoSandboxStoreTemplate,
  isDemoStoreExpired,
} from '../src/utils/exploreDemoLogic';

const SECURITY_DIR = path.resolve(process.cwd(), 'data', 'security');
const WORKER_BINDINGS_FILE = path.resolve(SECURITY_DIR, 'worker-bindings.json');
const STORE_REQUESTS_FILE = path.resolve(SECURITY_DIR, 'store-requests.json');
const TELEMETRY_FILE = path.resolve(SECURITY_DIR, 'submission-telemetry.json');
const ACTIVITY_LOGS_FILE = path.resolve(SECURITY_DIR, 'activity-logs.json');
const CUSTOM_STORES_FILE = path.resolve(SECURITY_DIR, 'custom-stores.json');
const MERCHANT_CERTS_FILE = path.resolve(SECURITY_DIR, 'merchant-certs.json');
const VERIFICATION_OTPS_FILE = path.resolve(SECURITY_DIR, 'verification-otps.json');

const EPHEMERAL_SECURITY_SECRET = crypto.randomBytes(32).toString('hex');

function getSecuritySecret(): string {
  const envSecret = (process.env.AUTH_SESSION_SECRET ?? '').trim();
  return envSecret.length >= 16 ? envSecret : EPHEMERAL_SECURITY_SECRET;
}

function assertConfinedSecurityPath(filePath: string): void {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(SECURITY_DIR + path.sep)) {
    throw new Error('Blocked security state path outside confined directory.');
  }
}

async function readJsonArray<T>(filePath: string): Promise<T[]> {
  assertConfinedSecurityPath(filePath);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

async function writeJsonArray<T>(filePath: string, data: T[]): Promise<void> {
  assertConfinedSecurityPath(filePath);
  await fs.mkdir(SECURITY_DIR, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function readJsonMap<T>(filePath: string): Promise<Record<string, T>> {
  assertConfinedSecurityPath(filePath);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, T>)
      : {};
  } catch {
    return {};
  }
}

async function writeJsonMap<T>(filePath: string, data: Record<string, T>): Promise<void> {
  assertConfinedSecurityPath(filePath);
  await fs.mkdir(SECURITY_DIR, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

interface StoredVerificationOtp {
  id: string;
  uid: string;
  email: string;
  phone: string;
  emailCode: string;
  phoneCode: string;
  issuedAt: string;
  expiresAtMs: number;
  consumed: boolean;
}

class MultiTenantSecurityService {
  private signPayload(payload: object): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', getSecuritySecret())
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  private verifySignedPayload<T>(token: string): T | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expected = crypto
      .createHmac('sha256', getSecuritySecret())
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  public issueCaptchaChallenge(variant: 'math' | 'code' = 'math'): SecurityChallengePrompt {
    const issuedAtMs = Date.now();
    const expiresAtMs = issuedAtMs + VERIFICATION_CODE_TTL_MS;
    const challengeId = `chg-${crypto.randomBytes(5).toString('hex')}`;
    const seedHex = crypto.randomBytes(12).toString('hex');

    if (variant === 'code') {
      const code = generateCaptchaCode(6, crypto.randomBytes(12).toString('hex'));
      const rendered = renderObfuscatedCaptchaSvg(code, seedHex);
      const challengeToken = this.signPayload({
        challengeId,
        variant: 'code',
        expected: code,
        exp: expiresAtMs,
      });

      return {
        challengeId,
        question: 'Enter the 6-character security code shown in the image',
        hint: 'Read the distorted anti-bot image and type all 6 characters (case-insensitive).',
        imageDataUrl: rendered.dataUrl,
        challengeType: 'code_image',
        issuedAt: new Date(issuedAtMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        challengeToken,
      };
    }

    const useSubtraction = crypto.randomInt(0, 2) === 1;
    let a = crypto.randomInt(3, 19);
    let b = crypto.randomInt(2, 14);
    if (useSubtraction && b >= a) {
      const tmp = a;
      a = b + crypto.randomInt(2, 9);
      b = tmp;
    }
    const answerNum = useSubtraction ? a - b : a + b;
    const expression = `${a}${useSubtraction ? '-' : '+'}${b}=?`;
    const rendered = renderObfuscatedCaptchaSvg(expression, seedHex);
    const challengeToken = this.signPayload({
      challengeId,
      variant: 'math',
      expected: String(answerNum),
      exp: expiresAtMs,
    });

    return {
      challengeId,
      question: 'Solve the math expression shown in the security image',
      hint: 'Read the distorted anti-bot image and enter the numeric result.',
      imageDataUrl: rendered.dataUrl,
      challengeType: 'math_image',
      issuedAt: new Date(issuedAtMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      challengeToken,
    };
  }

  private verifyCaptchaChallengeDetailed(
    challengeToken?: string,
    answer?: string
  ): { valid: boolean; challengeId?: string; variant?: 'math' | 'code' } {
    if (!challengeToken || typeof answer !== 'string') return { valid: false };
    const parsed = this.verifySignedPayload<{
      challengeId: string;
      variant?: 'math' | 'code';
      expected: string | number;
      exp: number;
    }>(challengeToken);
    if (!parsed || Date.now() > parsed.exp) return { valid: false };

    const variant: 'math' | 'code' = parsed.variant === 'code' ? 'code' : 'math';
    const trimmed = answer.trim();
    if (!trimmed) return { valid: false };

    if (variant === 'code') {
      const normalizedInput = trimmed.replace(/\s+/g, '').toUpperCase();
      const expectedStr = String(parsed.expected).trim().toUpperCase();
      const aBuf = Buffer.from(normalizedInput, 'utf8');
      const bBuf = Buffer.from(expectedStr, 'utf8');
      if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
        return { valid: false };
      }
      return { valid: true, challengeId: parsed.challengeId, variant };
    }

    const numeric = Number(trimmed);
    const expectedNum = Number(parsed.expected);
    if (!Number.isFinite(numeric) || !Number.isFinite(expectedNum) || numeric !== expectedNum) {
      return { valid: false };
    }
    return { valid: true, challengeId: parsed.challengeId, variant };
  }

  public verifyCaptchaChallenge(challengeToken?: string, answer?: string): boolean {
    return this.verifyCaptchaChallengeDetailed(challengeToken, answer).valid;
  }

  public verifyDoubleCaptchaChallenges(
    firstToken?: string,
    firstAnswer?: string,
    secondToken?: string,
    secondAnswer?: string
  ): boolean {
    const first = this.verifyCaptchaChallengeDetailed(firstToken, firstAnswer);
    const second = this.verifyCaptchaChallengeDetailed(secondToken, secondAnswer);
    if (!first.valid || !second.valid) return false;
    if (!first.challengeId || !second.challengeId) return false;
    return first.challengeId !== second.challengeId;
  }

  public async recordSubmissionTelemetry(params: {
    formType: FormSubmissionSecurityTelemetry['formType'];
    actorEmail?: string;
    actorDisplayName?: string;
    targetStoreId?: string;
    ownerUidScope?: string;
    ipAddress?: string;
    userAgent?: string;
    captchaToken?: string;
    captchaAnswer?: string;
    secondCaptchaToken?: string;
    secondCaptchaAnswer?: string;
    requireSecondCaptcha?: boolean;
    honeypotValue?: string;
    formFillDurationMs?: number;
  }): Promise<FormSubmissionSecurityTelemetry> {
    const captchaPassed = params.requireSecondCaptcha
      ? this.verifyDoubleCaptchaChallenges(
          params.captchaToken,
          params.captchaAnswer,
          params.secondCaptchaToken,
          params.secondCaptchaAnswer
        )
      : this.verifyCaptchaChallenge(params.captchaToken, params.captchaAnswer);
    const telemetry = evaluateSubmissionTelemetry({
      id: `tel-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      formType: params.formType,
      actorEmail: params.actorEmail,
      actorDisplayName: params.actorDisplayName,
      targetStoreId: params.targetStoreId,
      ownerUidScope: params.ownerUidScope,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaPassed,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs,
    });

    const existing = await readJsonArray<FormSubmissionSecurityTelemetry>(TELEMETRY_FILE);
    existing.unshift(telemetry);
    await writeJsonArray(TELEMETRY_FILE, existing.slice(0, 500));
    return telemetry;
  }

  public async listTelemetryForActor(
    actor: UserAccountProfile,
    allStores: StoreBot[]
  ): Promise<FormSubmissionSecurityTelemetry[]> {
    const records = await readJsonArray<FormSubmissionSecurityTelemetry>(TELEMETRY_FILE);
    if (actor.role === 'owner' || isOwnerEmail(actor.email)) {
      return records;
    }
    if (resolveAccountCategory(actor) !== 'business_owner') {
      return [];
    }
    const ownedIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return records.filter(
      (r) =>
        r.ownerUidScope === actor.uid ||
        (r.targetStoreId && ownedIds.has(r.targetStoreId)) ||
        (r.actorEmail && normalizeEmail(r.actorEmail) === normalizeEmail(actor.email))
    );
  }

  public async appendActivityLog(params: {
    category: SystemActivityCategory;
    actor: string;
    storeId?: string;
    storeName?: string;
    title: string;
    detail: string;
    ipAddress?: string;
    geoLocation?: SystemActivityLogEntry['geoLocation'];
    deviceFingerprint?: SystemActivityLogEntry['deviceFingerprint'];
    suspiciousLogin?: boolean;
    riskScore?: number;
    riskReasons?: string[];
  }): Promise<SystemActivityLogEntry> {
    const entry: SystemActivityLogEntry = {
      id: `act-srv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      category: params.category,
      actor: (params.actor || 'System').trim().slice(0, 160),
      storeId: params.storeId,
      storeName: params.storeName,
      title: params.title.trim().slice(0, 140),
      detail: params.detail.trim().slice(0, 500),
      timestamp: new Date().toISOString(),
      ipAddress: params.ipAddress,
      geoLocation: params.geoLocation,
      deviceFingerprint: params.deviceFingerprint,
      suspiciousLogin: params.suspiciousLogin,
      riskScore: params.riskScore,
      riskReasons: params.riskReasons,
    };
    const existing = await readJsonArray<SystemActivityLogEntry>(ACTIVITY_LOGS_FILE);
    existing.unshift(entry);
    await writeJsonArray(ACTIVITY_LOGS_FILE, existing.slice(0, 300));
    return entry;
  }

  public async listActivityLogsForActor(
    actor: UserAccountProfile,
    allStores: StoreBot[]
  ): Promise<SystemActivityLogEntry[]> {
    const entries = await readJsonArray<SystemActivityLogEntry>(ACTIVITY_LOGS_FILE);
    if (actor.role === 'owner' || isOwnerEmail(actor.email)) {
      return entries;
    }
    if (resolveAccountCategory(actor) !== 'business_owner') {
      return [];
    }

    const ownedIds = new Set(
      allStores
        .filter((s) => s.ownerUid === actor.uid || actor.assignedStoreIds.includes(s.id))
        .map((s) => s.id)
    );
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const workerEmails = new Set(
      bindings
        .filter((b) => b.ownerUid === actor.uid || ownedIds.has(b.storeId))
        .map((b) => normalizeEmail(b.workerEmail))
        .filter((email) => email && email !== '*')
    );
    const actorEmailLower = normalizeEmail(actor.email);

    return entries.filter((entry) => {
      if (entry.storeId && ownedIds.has(entry.storeId)) return true;
      const entryActor = normalizeEmail(entry.actor ?? '');
      if (entryActor === actorEmailLower) return true;
      if (workerEmails.has(entryActor)) return true;
      return false;
    });
  }

  public async issueDualVerificationCodes(params: {
    actor: UserAccountProfile;
    email: string;
    phone: string;
    ipAddress?: string;
    userAgent?: string;
    captchaToken?: string;
    captchaAnswer?: string;
    honeypotValue?: string;
    formFillDurationMs?: number;
  }): Promise<{
    otpId: string;
    expiresAt: string;
    ttlSeconds: number;
    emailTarget: string;
    phoneTarget: string;
    deliveryMode: 'live_resend' | 'sandbox_outbox';
    sandboxPreview?: { emailCode: string; phoneCode: string };
    telemetry: FormSubmissionSecurityTelemetry;
  }> {
    const cleanEmail = normalizeEmail(params.email || params.actor.email || '');
    const cleanPhone = (params.phone || params.actor.whatsapp || '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      const err = new Error('A valid email address is required on the account to verify store creation.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    if (!/^\+?[0-9\-\s()]{8,20}$/.test(cleanPhone)) {
      const err = new Error('A valid mobile phone / WhatsApp number is required on the account before requesting verification codes.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    const telemetry = await this.recordSubmissionTelemetry({
      formType: 'verification_code_request',
      actorEmail: cleanEmail,
      actorDisplayName: params.actor.displayName,
      ownerUidScope: params.actor.uid,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaToken: params.captchaToken,
      captchaAnswer: params.captchaAnswer,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs,
    });

    if (telemetry.blocked || !telemetry.captchaPassed) {
      const err = new Error(
        'Human CAPTCHA verification failed or automated/bot behavior was detected.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const emailCode = String(crypto.randomInt(100000, 999999));
    const phoneCode = String(crypto.randomInt(100000, 999999));
    const nowMs = Date.now();
    const expiresAtMs = nowMs + VERIFICATION_CODE_TTL_MS;
    const otpId = `otp-${crypto.randomBytes(6).toString('hex')}`;

    const existing = await readJsonArray<StoredVerificationOtp>(VERIFICATION_OTPS_FILE);
    const filtered = existing.filter((item) => item.expiresAtMs > nowMs && item.uid !== params.actor.uid);
    filtered.push({
      id: otpId,
      uid: params.actor.uid,
      email: cleanEmail,
      phone: cleanPhone,
      emailCode,
      phoneCode,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAtMs,
      consumed: false,
    });
    await writeJsonArray(VERIFICATION_OTPS_FILE, filtered);

    let deliveryMode: 'live_resend' | 'sandbox_outbox' = 'sandbox_outbox';
    const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();
    const fromEmail = (
      process.env.NOTIFICATION_FROM_EMAIL ??
      process.env.RESEND_FROM_EMAIL ??
      'TSNChatbot Alerts <onboarding@resend.dev>'
    ).trim();

    if (resendApiKey) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [cleanEmail],
            subject: 'TSNChatbot 5-Minute Store Creation Verification Code',
            text: `Your TSNChatbot Business Owner verification code is ${emailCode}. This code expires in 5 minutes.`,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          deliveryMode = 'live_resend';
        }
      } catch {
        // Keep sandbox delivery fallback if Resend fails
      }
    }

    return {
      otpId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      ttlSeconds: 300,
      emailTarget: cleanEmail,
      phoneTarget: cleanPhone,
      deliveryMode,
      sandboxPreview:
        deliveryMode === 'sandbox_outbox' ? { emailCode, phoneCode } : undefined,
      telemetry,
    };
  }

  public async consumeDualVerificationCodes(params: {
    uid: string;
    email: string;
    phone: string;
    emailCode: string;
    phoneCode: string;
  }): Promise<boolean> {
    const otps = await readJsonArray<StoredVerificationOtp>(VERIFICATION_OTPS_FILE);
    const nowMs = Date.now();
    const cleanEmail = normalizeEmail(params.email);
    const match = otps.find(
      (item) =>
        item.uid === params.uid &&
        !item.consumed &&
        item.expiresAtMs >= nowMs &&
        normalizeEmail(item.email) === cleanEmail &&
        item.emailCode === params.emailCode.trim() &&
        item.phoneCode === params.phoneCode.trim()
    );

    if (!match) return false;
    match.consumed = true;
    await writeJsonArray(VERIFICATION_OTPS_FILE, otps);
    return true;
  }

  public async listMergedStores(): Promise<StoreBot[]> {
    const customStores = await readJsonArray<StoreBot>(CUSTOM_STORES_FILE);
    const nowMs = Date.now();
    const activeCustomStores = customStores.filter((store) => !isDemoStoreExpired(store, nowMs));
    if (activeCustomStores.length !== customStores.length) {
      await writeJsonArray(CUSTOM_STORES_FILE, activeCustomStores);
    }
    const certMap = await readJsonMap<MerchantPaymentCertification>(MERCHANT_CERTS_FILE);
    const combined = [...activeCustomStores];
    return combined.map((store) => ({
      ...store,
      merchantPaymentCertification: certMap[store.id] ?? store.merchantPaymentCertification,
    }));
  }

  public async provisionDemoStoreAndStaffBinding(params: {
    storeSuffix: string;
    ownerUid: string;
    ownerEmail: string;
    ownerDisplayName: string;
    staffUid: string;
    staffEmail: string;
    staffDisplayName: string;
    staffJobRole: string;
    nowIso: string;
    expiresAtIso: string;
  }): Promise<{ store: StoreBot; binding: WorkerBindingRecord }> {
    const nowMs = Date.now();
    const customStores = await readJsonArray<StoreBot>(CUSTOM_STORES_FILE);
    const activeCustomStores = customStores.filter((s) => !isDemoStoreExpired(s, nowMs));
    const activeDemoIds = new Set(
      activeCustomStores.filter((s) => s.id.startsWith(DEMO_STORE_ID_PREFIX)).map((s) => s.id)
    );

    const storeId = `${DEMO_STORE_ID_PREFIX}${params.storeSuffix}`;
    const applicationId = `129845019283${crypto.randomInt(1000000, 9999999)}`;
    const publicKey = crypto.randomBytes(32).toString('hex');
    const botPin = String(crypto.randomInt(1000, 9999));

    const demoStore = buildDemoSandboxStoreTemplate({
      storeId,
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail,
      ownerName: params.ownerDisplayName,
      applicationId,
      publicKey,
      botPin,
      expiresAtIso: params.expiresAtIso,
    });

    activeCustomStores.push(demoStore);
    await writeJsonArray(CUSTOM_STORES_FILE, activeCustomStores);

    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const prunedBindings = bindings.filter(
      (b) => !b.storeId.startsWith(DEMO_STORE_ID_PREFIX) || activeDemoIds.has(b.storeId)
    );
    const binding: WorkerBindingRecord = {
      id: `bind-demo-${params.storeSuffix}`,
      storeId: demoStore.id,
      storeName: demoStore.storeName,
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail,
      inviteCode: `TSN-DEMO-${params.storeSuffix.toUpperCase()}`,
      workerUid: params.staffUid,
      workerEmail: params.staffEmail,
      workerDisplayName: params.staffDisplayName,
      jobRole: params.staffJobRole,
      status: 'active',
      autoLoginEnabled: false,
      firstSignInCompleted: true,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
      boundAt: params.nowIso,
    };

    prunedBindings.unshift(binding);
    await writeJsonArray(WORKER_BINDINGS_FILE, prunedBindings);

    return { store: demoStore, binding };
  }

  public async saveMerchantCertificationForStore(params: {
    storeId: string;
    actor: UserAccountProfile;
    certification: Omit<MerchantPaymentCertification, 'certifiedByUid' | 'certifiedByName' | 'certifiedAt'>;
  }): Promise<MerchantPaymentCertification> {
    const stores = await this.listMergedStores();
    const target = stores.find((s) => s.id === params.storeId);
    if (!target) {
      const err = new Error('Store bot not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    if (!canBindWorkersForStore(params.actor, target)) {
      const err = new Error(
        'Only the Store Business Owner or Platform Owner can certify merchant payment QR credentials.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const validation = validateMerchantPaymentCertificationInput(params.certification);
    if (!validation.valid) {
      const err = new Error(validation.error || 'Invalid merchant certification input.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    const saved: MerchantPaymentCertification = {
      ...params.certification,
      certifiedByUid: params.actor.uid,
      certifiedByName: params.actor.displayName,
      certifiedAt: new Date().toISOString(),
    };

    const certMap = await readJsonMap<MerchantPaymentCertification>(MERCHANT_CERTS_FILE);
    certMap[target.id] = saved;
    await writeJsonMap(MERCHANT_CERTS_FILE, certMap);
    return saved;
  }

  public async submitStoreCreationRequest(params: {
    actor: UserAccountProfile;
    originBaseUrl: string;
    proposedStoreName: string;
    businessType: string;
    businessDescription: string;
    hasPhysicalStore: boolean;
    storeLocation?: string;
    onlineStoreUrl?: string;
    businessRegistrationId?: string;
    requiresShipping: boolean;
    email: string;
    phone: string;
    emailCode: string;
    phoneCode: string;
    ipAddress?: string;
    userAgent?: string;
    captchaToken?: string;
    captchaAnswer?: string;
    honeypotValue?: string;
    formFillDurationMs?: number;
  }): Promise<{ request: StoreCreationRequest; telemetry: FormSubmissionSecurityTelemetry }> {
    const category = resolveAccountCategory(params.actor);
    if (category === 'worker') {
      const err = new Error(
        'Worker accounts cannot create new store bots. Only Business Owners or the Platform Owner may request a new store.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const telemetry = await this.recordSubmissionTelemetry({
      formType: 'store_creation_request',
      actorEmail: params.email || params.actor.email,
      actorDisplayName: params.actor.displayName,
      ownerUidScope: params.actor.uid,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      captchaToken: params.captchaToken,
      captchaAnswer: params.captchaAnswer,
      honeypotValue: params.honeypotValue,
      formFillDurationMs: params.formFillDurationMs,
    });

    if (telemetry.blocked || !telemetry.captchaPassed) {
      const err = new Error(
        'Store creation blocked: Human CAPTCHA verification failed or automated activity was detected.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const codeValid = await this.consumeDualVerificationCodes({
      uid: params.actor.uid,
      email: params.email,
      phone: params.phone,
      emailCode: params.emailCode,
      phoneCode: params.phoneCode,
    });
    if (!codeValid) {
      const err = new Error(
        'Email or Mobile Phone 5-minute verification code is invalid or expired. Request fresh codes first.'
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const allStores = await this.listMergedStores();
    const existingRequests = await readJsonArray<StoreCreationRequest>(STORE_REQUESTS_FILE);
    const ownedCount = allStores.filter((s) => s.ownerUid === params.actor.uid).length;
    const pendingCount = existingRequests.filter(
      (r) => r.requesterUid === params.actor.uid && r.status === 'pending_owner_approval'
    ).length;

    if (ownedCount + pendingCount >= MAX_STORES_PER_BUSINESS_OWNER && category !== 'platform_owner') {
      const err = new Error(
        `Store creation limit reached (${MAX_STORES_PER_BUSINESS_OWNER} bots max per Business Owner).`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const storeName = params.proposedStoreName.trim().slice(0, 100);
    const businessType = params.businessType.trim().slice(0, 80);
    const businessDescription = params.businessDescription.trim().slice(0, 400);
    if (storeName.length < 3 || businessType.length < 3 || businessDescription.length < 10) {
      const err = new Error(
        'Provide a valid store name, business category, and business description.'
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const nowIso = new Date().toISOString();
    const requestId = `req-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const approvalToken = crypto.randomBytes(24).toString('hex');
    const cleanOrigin = params.originBaseUrl.replace(/\/+$/, '');
    const approvalUrl = `${cleanOrigin}/api/store-requests/verify-link?token=${encodeURIComponent(
      approvalToken
    )}&action=approve`;

    const requestRecord: StoreCreationRequest = {
      id: requestId,
      requesterUid: params.actor.uid,
      requesterEmail: normalizeEmail(params.email),
      requesterPhone: params.phone.trim(),
      requesterName: params.actor.displayName,
      proposedStoreName: storeName,
      businessType,
      businessDescription,
      hasPhysicalStore: params.hasPhysicalStore,
      storeLocation: params.hasPhysicalStore ? (params.storeLocation ?? '').trim().slice(0, 200) : undefined,
      onlineStoreUrl: !params.hasPhysicalStore ? (params.onlineStoreUrl ?? '').trim().slice(0, 200) : undefined,
      businessRegistrationId: (params.businessRegistrationId ?? '').trim().slice(0, 80) || undefined,
      requiresShipping: Boolean(params.requiresShipping),
      emailVerifiedAt: nowIso,
      phoneVerifiedAt: nowIso,
      captchaPassed: true,
      approvalToken,
      approvalUrl,
      status: 'pending_owner_approval',
      createdAt: nowIso,
      securityTelemetryId: telemetry.id,
      securityClassification: telemetry.classification,
      securityIpAddress: telemetry.ipAddress,
      securityRiskScore: telemetry.riskScore,
    };

    existingRequests.unshift(requestRecord);
    await writeJsonArray(STORE_REQUESTS_FILE, existingRequests);

    // Optional live email to Platform Owner if RESEND_API_KEY configured
    const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();
    const fromEmail = (
      process.env.NOTIFICATION_FROM_EMAIL ??
      process.env.RESEND_FROM_EMAIL ??
      'TSNChatbot Alerts <onboarding@resend.dev>'
    ).trim();
    if (resendApiKey) {
      void fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: ['reynaldijulian05@gmail.com'],
          subject: `[Approval Needed] New Store Bot Request: ${storeName}`,
          text: `Business Owner ${params.actor.displayName} (${params.email}) requested a new store bot "${storeName}".\nVerify & Approve via URL: ${approvalUrl}`,
        }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
    }

    return { request: requestRecord, telemetry };
  }

  public async listStoreRequestsForActor(
    actor: UserAccountProfile
  ): Promise<StoreCreationRequest[]> {
    const all = await readJsonArray<StoreCreationRequest>(STORE_REQUESTS_FILE);
    if (actor.role === 'owner' || isOwnerEmail(actor.email)) {
      return all;
    }
    if (resolveAccountCategory(actor) === 'business_owner') {
      // Business Owners see their own requests, but redact raw owner approvalToken
      return all
        .filter((r) => r.requesterUid === actor.uid)
        .map((r) => ({ ...r, approvalToken: '', approvalUrl: '' }));
    }
    return [];
  }

  public async decideStoreRequest(params: {
    requestId?: string;
    approvalToken?: string;
    decision: 'approve' | 'reject';
    reviewerEmail: string;
    reviewNote?: string;
  }): Promise<{ request: StoreCreationRequest; provisionedStore?: StoreBot }> {
    const requests = await readJsonArray<StoreCreationRequest>(STORE_REQUESTS_FILE);
    const target = params.approvalToken
      ? requests.find((r) => r.approvalToken === params.approvalToken)
      : requests.find((r) => r.id === params.requestId);

    if (!target) {
      const err = new Error('Store creation verification request not found or invalid token.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 404;
      throw err;
    }

    if (target.status !== 'pending_owner_approval') {
      return { request: target };
    }

    const nowIso = new Date().toISOString();
    target.reviewedByEmail = params.reviewerEmail;
    target.reviewedAt = nowIso;
    target.reviewNote = (params.reviewNote ?? '').trim().slice(0, 200) || undefined;

    if (params.decision === 'reject') {
      target.status = 'rejected';
      await writeJsonArray(STORE_REQUESTS_FILE, requests);
      return { request: target };
    }

    const existingStores = await this.listMergedStores();
    const numericIds = existingStores
      .map((s) => Number(s.id.replace(/^bot/i, '')))
      .filter((n) => Number.isFinite(n));
    const nextNum = (numericIds.length > 0 ? Math.max(...numericIds) : 6) + 1;
    const storeId = `bot${nextNum}`;

    const cleanSlug =
      target.proposedStoreName
        .replace(/[^a-zA-Z0-9]+/g, '')
        .slice(0, 22) || `Store${nextNum}`;

    const newStore: StoreBot = {
      id: storeId,
      ownerUid: target.requesterUid,
      ownerEmail: target.requesterEmail,
      maxWorkers: MAX_WORKERS_PER_STORE,
      storeName: target.proposedStoreName,
      businessType: target.businessType,
      ownerName: target.requesterName,
      status: 'online',
      operatingHours: 'Monday through Saturday, 9:00 AM to 6:00 PM WIB',
      greetingMessage: `Hello, welcome to ${target.proposedStoreName}! Ask about our catalog, hours, or type a product number to order.`,
      storeLocationEnabled: target.hasPhysicalStore,
      storeLocation: target.storeLocation ?? '',
      requiresShipping: target.requiresShipping,
      lowStockThreshold: 10,
      deliveryZones: target.requiresShipping
        ? [
            {
              id: `zone-std-${storeId}`,
              label: 'Standard National Courier (JNE / J&T / SiCepat)',
              distanceRange: 'City & Intercity',
              fee: 20000,
              estimatedEta: '1–3 business days',
            },
          ]
        : [],
      categories: [
        {
          id: `cat-${storeId}-1`,
          name: 'Featured Catalog',
          items: [
            {
              id: `prod-${storeId}-1`,
              name: `${target.proposedStoreName} Starter Item`,
              price: 150000,
              description: target.businessDescription,
              imageUrl: '/src/assets/images/product_galaxy_a56_1795789155222.jpg',
              stock: 20,
              isDigitalOnly: !target.requiresShipping,
            },
          ],
        },
      ],
      paymentMethods: DEFAULT_PAYMENT_CATALOG.map((item, idx) => ({
        ...item,
        enabled: item.id === 'qris' || item.id === 'bca',
        order: idx,
      })),
      channels: [
        {
          id: `ch-wa-${storeId}`,
          name: `WhatsApp ${target.proposedStoreName}`,
          type: 'whatsapp',
          value: target.requesterPhone.replace(/[^0-9]/g, ''),
          logoBadge: 'WA',
          accentHex: '#16A34A',
        },
      ],
      supportContactLabel: `WhatsApp ${target.requesterName}`,
      supportContactUrl: `https://wa.me/${target.requesterPhone.replace(/[^0-9]/g, '')}`,
      discordConfig: {
        applicationId: `1298450192837465${String(nextNum).padStart(3, '0')}`,
        publicKey: crypto.randomBytes(32).toString('hex'),
        oauthClientId: `1298450192837465${String(nextNum).padStart(3, '0')}`,
        botHandle: `${cleanSlug}Bot#${crypto.randomInt(1000, 9999)}`,
        tokenConfigured: false,
        tokenFingerprint: 'Not set',
        intents: { messageContent: true, guildMembers: false, guildPresences: false },
        installType: 'guild',
        selectedScopes: ['bot', 'applications.commands'],
        selectedPermissions: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS'],
      },
      stats: {
        activeChatsToday: 0,
        ordersThisMonth: 0,
        monthlyRevenueBase: 0,
        avgResponseMs: 280,
        uptimePct: 100,
      },
    };

    const customStores = await readJsonArray<StoreBot>(CUSTOM_STORES_FILE);
    customStores.push(newStore);
    await writeJsonArray(CUSTOM_STORES_FILE, customStores);

    target.status = 'approved';
    target.provisionedStoreId = storeId;
    await writeJsonArray(STORE_REQUESTS_FILE, requests);

    return { request: target, provisionedStore: newStore };
  }

  public async listWorkerBindingsForActor(
    actor: UserAccountProfile,
    allStores: StoreBot[]
  ): Promise<WorkerBindingRecord[]> {
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    if (actor.role === 'owner' || isOwnerEmail(actor.email)) {
      return bindings;
    }
    if (resolveAccountCategory(actor) !== 'business_owner') {
      return [];
    }
    const ownedStoreIds = new Set(
      allStores.filter((s) => s.ownerUid === actor.uid).map((s) => s.id)
    );
    return bindings.filter(
      (b) => b.ownerUid === actor.uid || ownedStoreIds.has(b.storeId)
    );
  }

  public async listBindingsForStore(storeId: string): Promise<WorkerBindingRecord[]> {
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    return bindings.filter((b) => b.storeId === storeId && b.status !== 'revoked');
  }

  public async createWorkerBindingSlot(params: {
    actor: UserAccountProfile;
    store: StoreBot;
    workerEmail: string;
    jobRole: string;
    autoLoginEnabled: boolean;
  }): Promise<WorkerBindingRecord> {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error(
        'Only the Store Business Owner or Platform Owner can bind workers for this store.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const cleanEmail = params.workerEmail.trim() === '*'
      ? '*'
      : normalizeEmail(params.workerEmail);
    if (cleanEmail !== '*' && !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(cleanEmail)) {
      const err = new Error('Enter a valid worker email address (or * for open invite slot).') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }

    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const activeSlotsForStore = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== 'revoked'
    );

    if (activeSlotsForStore.length >= MAX_WORKERS_PER_STORE) {
      const err = new Error(
        `Worker cap reached: ${params.store.storeName} (${params.store.id}) can only bind up to ${MAX_WORKERS_PER_STORE} worker accounts.`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    if (
      cleanEmail !== '*' &&
      activeSlotsForStore.some((b) => b.workerEmail === cleanEmail)
    ) {
      const err = new Error(
        'This worker email already has an active or pending binding on this store.'
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    const nowIso = new Date().toISOString();
    const inviteCode = `TSN-${params.store.id.toUpperCase()}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const record: WorkerBindingRecord = {
      id: `bind-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      storeId: params.store.id,
      storeName: params.store.storeName,
      ownerUid: params.store.ownerUid,
      ownerEmail: params.store.ownerEmail ?? params.actor.email,
      inviteCode,
      workerEmail: cleanEmail,
      jobRole: (params.jobRole || 'Store Staff').trim().slice(0, 80),
      status: 'pending_registration',
      autoLoginEnabled: Boolean(params.autoLoginEnabled),
      firstSignInCompleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    bindings.unshift(record);
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return record;
  }

  public async consumeBindingOnWorkerRegistration(params: {
    store: StoreBot;
    inviteCode: string;
    workerEmail: string;
    workerUid: string;
    workerDisplayName: string;
    jobRole: string;
  }): Promise<WorkerBindingRecord> {
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const activeSlotsForStore = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== 'revoked'
    );

    const normalizedCode = params.inviteCode.trim().toUpperCase();
    const normalizedEmail = normalizeEmail(params.workerEmail);

    const matched = activeSlotsForStore.find(
      (b) =>
        b.inviteCode.toUpperCase() === normalizedCode &&
        b.status === 'pending_registration' &&
        (b.workerEmail === '*' || normalizeEmail(b.workerEmail) === normalizedEmail)
    );

    if (!matched) {
      const err = new Error(
        `Invalid or already-claimed Special Worker Binding Code for ${params.store.storeName} (${params.store.id}). Ask your Business Owner to bind your email slot first.`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const nowIso = new Date().toISOString();
    matched.workerUid = params.workerUid;
    matched.workerEmail = normalizedEmail;
    matched.workerDisplayName = params.workerDisplayName;
    matched.jobRole = params.jobRole;
    matched.status = 'active';
    matched.firstSignInCompleted = true;
    matched.boundAt = nowIso;
    matched.updatedAt = nowIso;

    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return matched;
  }

  public async markExistingWorkerActiveBinding(params: {
    store: StoreBot;
    workerUid: string;
    workerEmail: string;
    workerDisplayName: string;
    jobRole?: string;
    autoLoginEnabled?: boolean;
  }): Promise<WorkerBindingRecord> {
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const activeSlots = bindings.filter(
      (b) => b.storeId === params.store.id && b.status !== 'revoked'
    );
    const cleanEmail = normalizeEmail(params.workerEmail);

    let existing = activeSlots.find(
      (b) => b.workerUid === params.workerUid || normalizeEmail(b.workerEmail) === cleanEmail
    );

    if (existing) {
      existing.workerUid = params.workerUid;
      existing.workerEmail = cleanEmail;
      existing.workerDisplayName = params.workerDisplayName;
      existing.status = 'active';
      existing.firstSignInCompleted = true;
      if (typeof params.autoLoginEnabled === 'boolean') {
        existing.autoLoginEnabled = params.autoLoginEnabled;
      }
      existing.updatedAt = new Date().toISOString();
      await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
      return existing;
    }

    if (activeSlots.length >= MAX_WORKERS_PER_STORE) {
      const err = new Error(
        `Store ${params.store.id} already reached the ${MAX_WORKERS_PER_STORE}-worker binding limit.`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    const nowIso = new Date().toISOString();
    existing = {
      id: `bind-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      storeId: params.store.id,
      storeName: params.store.storeName,
      ownerUid: params.store.ownerUid,
      ownerEmail: params.store.ownerEmail ?? '',
      inviteCode: `TSN-${params.store.id.toUpperCase()}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`,
      workerUid: params.workerUid,
      workerEmail: cleanEmail,
      workerDisplayName: params.workerDisplayName,
      jobRole: params.jobRole || 'Store Staff',
      status: 'active',
      autoLoginEnabled: params.autoLoginEnabled ?? true,
      firstSignInCompleted: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      boundAt: nowIso,
    };

    bindings.unshift(existing);
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return existing;
  }

  public async updateWorkerBinding(params: {
    actor: UserAccountProfile;
    store: StoreBot;
    bindingId: string;
    autoLoginEnabled?: boolean;
    jobRole?: string;
  }): Promise<WorkerBindingRecord> {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error('Unauthorized to update worker bindings for this store.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }

    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const target = bindings.find(
      (b) => b.id === params.bindingId && b.storeId === params.store.id && b.status !== 'revoked'
    );
    if (!target) {
      const err = new Error('Worker binding slot not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    if (typeof params.autoLoginEnabled === 'boolean') {
      target.autoLoginEnabled = params.autoLoginEnabled;
    }
    if (typeof params.jobRole === 'string' && params.jobRole.trim().length >= 2) {
      target.jobRole = params.jobRole.trim().slice(0, 80);
    }
    target.updatedAt = new Date().toISOString();
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return target;
  }

  public async revokeWorkerBinding(params: {
    actor: UserAccountProfile;
    store: StoreBot;
    bindingId: string;
  }): Promise<WorkerBindingRecord> {
    if (!canBindWorkersForStore(params.actor, params.store)) {
      const err = new Error('Unauthorized to revoke worker bindings for this store.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }

    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const target = bindings.find(
      (b) => b.id === params.bindingId && b.storeId === params.store.id && b.status !== 'revoked'
    );
    if (!target) {
      const err = new Error('Worker binding slot not found.') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    target.status = 'revoked';
    target.autoLoginEnabled = false;
    target.updatedAt = new Date().toISOString();
    await writeJsonArray(WORKER_BINDINGS_FILE, bindings);
    return target;
  }

  public async findAutoLoginBindingForWorker(
    workerUid: string,
    storeId: string
  ): Promise<WorkerBindingRecord | null> {
    const bindings = await readJsonArray<WorkerBindingRecord>(WORKER_BINDINGS_FILE);
    const match = bindings.find(
      (b) =>
        b.workerUid === workerUid &&
        b.storeId === storeId &&
        b.status === 'active' &&
        b.autoLoginEnabled &&
        b.firstSignInCompleted
    );
    if (!match) return null;

    // Ensure slot count still respects the 3-worker store limit
    const activeForStore = bindings
      .filter((b) => b.storeId === storeId && b.status !== 'revoked')
      .slice(0, MAX_WORKERS_PER_STORE);
    return activeForStore.some((b) => b.id === match.id) ? match : null;
  }

  public signWorkerAutoLoginCookie(params: {
    workerUid: string;
    storeId: string;
    bindingId: string;
  }): string {
    return this.signPayload({
      workerUid: params.workerUid,
      storeId: params.storeId,
      bindingId: params.bindingId,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
  }

  public verifyWorkerAutoLoginCookie(cookieVal?: string): {
    workerUid: string;
    storeId: string;
    bindingId: string;
  } | null {
    if (!cookieVal) return null;
    const parsed = this.verifySignedPayload<{
      workerUid: string;
      storeId: string;
      bindingId: string;
      exp: number;
    }>(cookieVal);
    if (!parsed || Date.now() > parsed.exp) return null;
    return {
      workerUid: parsed.workerUid,
      storeId: parsed.storeId,
      bindingId: parsed.bindingId,
    };
  }
}

export const multiTenantSecurityService = new MultiTenantSecurityService();
