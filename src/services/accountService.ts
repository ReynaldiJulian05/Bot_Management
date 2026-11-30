import type {
  AccountCategory,
  AccountStatus,
  BusinessIdVerificationResult,
  BusinessPresenceMode,
  DriveArchiveFile,
  ExploreDemoCredentials,
  FormSubmissionSecurityTelemetry,
  MerchantCertificationMode,
  MerchantPaymentCertification,
  SecurityChallengePrompt,
  StarterOccupationType,
  StoreBot,
  StoreCreationRequest,
  SystemActivityLogEntry,
  UserAccountProfile,
  WorkerBindingRecord,
} from '../types';
import {
  buildDeviceContextHeaders,
  collectClientDeviceContext,
} from '../utils/activitySecurityLogic';
import type { UserDriveFolderIds } from '../components/DriveCloudView';

export interface AuthSessionResponse {
  account: UserAccountProfile;
  token: string;
  driveArchive?: DriveArchiveFile;
  telemetry?: FormSubmissionSecurityTelemetry;
}

export interface ExploreDemoSessionResponse {
  account: UserAccountProfile;
  token: string;
  demoCredentials: ExploreDemoCredentials;
}

export async function provisionExploreDemoApi(): Promise<ExploreDemoSessionResponse> {
  const res = await fetch('/api/auth/explore-demo', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildDeviceContextHeaders(collectClientDeviceContext()),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Unable to provision Explore Demo workspace.');
  }
  return data as ExploreDemoSessionResponse;
}

export async function fetchSecurityChallenge(
  variant: 'math' | 'code' = 'math'
): Promise<SecurityChallengePrompt> {
  const res = await fetch(`/api/security/challenge?variant=${encodeURIComponent(variant)}`);
  const data = await res.json();
  if (!res.ok || !data.challenge) {
    throw new Error(data.error || 'Unable to load human security check.');
  }
  return data.challenge as SecurityChallengePrompt;
}

export async function verifyBusinessRegistrationId(params: {
  businessRegistrationId: string;
  businessName?: string;
  businessType?: string;
}): Promise<BusinessIdVerificationResult> {
  const res = await fetch('/api/security/verify-business-id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok || !data.verification) {
    throw new Error(data.error || 'Unable to verify Business Registration ID right now.');
  }
  return data.verification as BusinessIdVerificationResult;
}

export async function registerPublicAccount(payload: {
  accountCategory: 'business_owner' | 'worker';
  email: string;
  displayName: string;
  password: string;
  whatsapp: string;
  dateOfBirth: string;
  nationality: string;
  businessNote?: string;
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
  targetStoreId?: string;
  boundInviteCode?: string;
  jobRole?: string;
  employerOwnerName?: string;
  captchaToken: string;
  captchaAnswer: string;
  secondCaptchaToken: string;
  secondCaptchaAnswer: string;
  honeypot?: string;
  formFillDurationMs?: number;
}): Promise<AuthSessionResponse> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildDeviceContextHeaders(collectClientDeviceContext()),
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Account registration failed.');
  }
  return data as AuthSessionResponse;
}

export async function loginWithEmailPassword(
  email: string,
  password: string
): Promise<AuthSessionResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildDeviceContextHeaders(collectClientDeviceContext()),
    },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Sign in failed.');
  }
  return data as AuthSessionResponse;
}

export async function resumeBoundWorkerSession(): Promise<AuthSessionResponse | null> {
  const res = await fetch('/api/auth/resume-bound-worker', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'TSNChatbot-App',
      ...buildDeviceContextHeaders(collectClientDeviceContext()),
    },
    credentials: 'include',
  });
  if (res.status === 204 || !res.ok) return null;
  const data = await res.json();
  return data as AuthSessionResponse;
}

export async function logoutServerSession(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
}

export async function exchangeFirebaseIdToken(params: {
  idToken: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<AuthSessionResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...buildDeviceContextHeaders(collectClientDeviceContext()),
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch('/api/auth/firebase-session', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      idToken: params.idToken,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to verify Google Sign-In session.');
  }
  return data as AuthSessionResponse;
}

export async function fetchAuthorizedStores(sessionToken: string): Promise<StoreBot[]> {
  const res = await fetch('/api/stores', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load stores.');
  }
  return (data.stores ?? []) as StoreBot[];
}

export async function saveMerchantPaymentCertificationApi(params: {
  sessionToken: string;
  storeId: string;
  certification: {
    mode: MerchantCertificationMode;
    acquirerName: string;
    merchantName: string;
    merchantCity: string;
    nmid?: string;
    bcaCorporateId?: string;
    virtualAccountNumber?: string;
    settlementAccountLast4: string;
    settlementHolderName: string;
    nibOrNpwp?: string;
    uploadedQrImageDataUrl?: string;
    customBrandLogoDataUrl?: string;
    emvcoStaticPayload?: string;
    counterLabel?: string;
  };
}): Promise<MerchantPaymentCertification> {
  const res = await fetch(
    `/api/stores/${encodeURIComponent(params.storeId)}/merchant-certification`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params.certification),
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to save merchant payment certification.');
  }
  return data.certification as MerchantPaymentCertification;
}

export async function requestDualVerificationCodesApi(params: {
  sessionToken: string;
  email: string;
  phone: string;
  captchaToken: string;
  captchaAnswer: string;
  honeypot?: string;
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
  const res = await fetch('/api/verification/send-codes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      phone: params.phone,
      captchaToken: params.captchaToken,
      captchaAnswer: params.captchaAnswer,
      honeypot: params.honeypot ?? '',
      formFillDurationMs: params.formFillDurationMs,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to send 5-minute verification codes.');
  }
  return data;
}

export async function fetchStoreCreationRequestsApi(
  sessionToken: string
): Promise<StoreCreationRequest[]> {
  const res = await fetch('/api/store-requests', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load store creation requests.');
  }
  return (data.requests ?? []) as StoreCreationRequest[];
}

export async function submitStoreCreationRequestApi(params: {
  sessionToken: string;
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
  captchaToken: string;
  captchaAnswer: string;
  honeypot?: string;
  formFillDurationMs?: number;
}): Promise<{ request: StoreCreationRequest; telemetry: FormSubmissionSecurityTelemetry }> {
  const { sessionToken, ...body } = params;
  const res = await fetch('/api/store-requests', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Store creation request failed.');
  }
  return data as { request: StoreCreationRequest; telemetry: FormSubmissionSecurityTelemetry };
}

export async function decideStoreCreationRequestApi(params: {
  sessionToken: string;
  requestId: string;
  decision: 'approve' | 'reject';
  reviewNote?: string;
}): Promise<{ request: StoreCreationRequest; provisionedStore?: StoreBot }> {
  const res = await fetch(
    `/api/store-requests/${encodeURIComponent(params.requestId)}/decision`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        decision: params.decision,
        reviewNote: params.reviewNote,
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to decide store creation request.');
  }
  return data as { request: StoreCreationRequest; provisionedStore?: StoreBot };
}

export async function fetchSecurityTelemetryApi(
  sessionToken: string
): Promise<FormSubmissionSecurityTelemetry[]> {
  const res = await fetch('/api/security/telemetry', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load form security telemetry.');
  }
  return (data.telemetry ?? []) as FormSubmissionSecurityTelemetry[];
}

export async function fetchSecurityActivityLogsApi(
  sessionToken: string
): Promise<SystemActivityLogEntry[]> {
  const res = await fetch('/api/security/activity-logs', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load security activity logs.');
  }
  return (data.logs ?? []) as SystemActivityLogEntry[];
}

export async function fetchWorkerBindingsApi(
  sessionToken: string
): Promise<WorkerBindingRecord[]> {
  const res = await fetch('/api/workers/bindings', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load worker bindings.');
  }
  return (data.bindings ?? []) as WorkerBindingRecord[];
}

export async function bindWorkerToStoreApi(params: {
  sessionToken: string;
  storeId: string;
  workerEmail: string;
  jobRole: string;
  autoLoginEnabled: boolean;
  captchaToken: string;
  captchaAnswer: string;
}): Promise<{ binding: WorkerBindingRecord; workerAccount: UserAccountProfile | null }> {
  const res = await fetch(
    `/api/stores/${encodeURIComponent(params.storeId)}/workers/bind`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        workerEmail: params.workerEmail,
        jobRole: params.jobRole,
        autoLoginEnabled: params.autoLoginEnabled,
        captchaToken: params.captchaToken,
        captchaAnswer: params.captchaAnswer,
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to bind worker account.');
  }
  return data as { binding: WorkerBindingRecord; workerAccount: UserAccountProfile | null };
}

export async function updateWorkerBindingApi(params: {
  sessionToken: string;
  storeId: string;
  bindingId: string;
  autoLoginEnabled?: boolean;
  jobRole?: string;
}): Promise<WorkerBindingRecord> {
  const res = await fetch(
    `/api/stores/${encodeURIComponent(params.storeId)}/workers/${encodeURIComponent(
      params.bindingId
    )}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${params.sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        autoLoginEnabled: params.autoLoginEnabled,
        jobRole: params.jobRole,
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update worker binding.');
  }
  return data.binding as WorkerBindingRecord;
}

export async function revokeWorkerBindingApi(params: {
  sessionToken: string;
  storeId: string;
  bindingId: string;
}): Promise<void> {
  const res = await fetch(
    `/api/stores/${encodeURIComponent(params.storeId)}/workers/${encodeURIComponent(
      params.bindingId
    )}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${params.sessionToken}` },
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to revoke worker binding.');
  }
}

export async function fetchAllAccountsAsOwner(
  sessionToken: string
): Promise<UserAccountProfile[]> {
  const res = await fetch('/api/accounts', {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load accounts.');
  }
  return (data.accounts ?? []) as UserAccountProfile[];
}

export async function updateAccountAsOwner(params: {
  sessionToken: string;
  uid: string;
  patch: {
    status?: AccountStatus;
    assignedStoreIds?: string[];
    accountCategory?: AccountCategory;
    displayName?: string;
    whatsapp?: string;
    businessNote?: string;
  };
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch(`/api/accounts/${encodeURIComponent(params.uid)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      ...params.patch,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update account.');
  }
  return data as { account: UserAccountProfile; driveArchive: DriveArchiveFile };
}

export async function syncAccountToDriveAsOwner(params: {
  sessionToken: string;
  uid: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<{ account: UserAccountProfile; driveArchive: DriveArchiveFile }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch(`/api/accounts/${encodeURIComponent(params.uid)}/sync-drive`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ userRootFolderIds: params.userRootFolderIds }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to sync account to Google Drive Accounts folder.');
  }
  return data as { account: UserAccountProfile; driveArchive: DriveArchiveFile };
}

export async function deleteAccountAsOwner(
  sessionToken: string,
  uid: string
): Promise<void> {
  const res = await fetch(`/api/accounts/${encodeURIComponent(uid)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to delete account.');
  }
}

export async function setOwnerBackupPasswordApi(
  sessionToken: string,
  password: string
): Promise<void> {
  const res = await fetch('/api/auth/owner-password', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to set Owner backup password.');
  }
}

export async function updateSelfProfileApi(params: {
  sessionToken: string;
  displayName: string;
  email?: string;
  contactEmail?: string;
  whatsapp?: string;
  businessNote?: string;
  currentPasswordForEmailChange?: string;
  driveAccessToken?: string | null;
  userRootFolderIds?: Partial<UserDriveFolderIds>;
}): Promise<AuthSessionResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.sessionToken}`,
    'Content-Type': 'application/json',
  };
  if (params.driveAccessToken) {
    headers['X-Drive-Access-Token'] = params.driveAccessToken;
  }

  const res = await fetch('/api/auth/me', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      displayName: params.displayName,
      email: params.email,
      contactEmail: params.contactEmail,
      whatsapp: params.whatsapp,
      businessNote: params.businessNote,
      currentPasswordForEmailChange: params.currentPasswordForEmailChange,
      userRootFolderIds: params.userRootFolderIds,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update account profile.');
  }
  return data as AuthSessionResponse;
}

export async function changeSelfPasswordApi(params: {
  sessionToken: string;
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ account: UserAccountProfile }> {
  const res = await fetch('/api/auth/change-password', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      currentPassword: params.currentPassword ?? '',
      newPassword: params.newPassword,
      confirmPassword: params.confirmPassword,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update password.');
  }
  return data as { account: UserAccountProfile };
}
