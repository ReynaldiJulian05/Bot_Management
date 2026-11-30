import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  Building2,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  FolderSync,
  KeyRound,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AccountStatus,
  FormSubmissionSecurityTelemetry,
  SecurityChallengePrompt,
  StoreBot,
  StoreCreationRequest,
  UserAccountProfile,
  WorkerBindingRecord,
} from '../types';
import {
  bindWorkerToStoreApi,
  decideStoreCreationRequestApi,
  fetchSecurityChallenge,
  revokeWorkerBindingApi,
  updateWorkerBindingApi,
} from '../services/accountService';
import {
  MAX_WORKERS_PER_STORE,
  OWNER_ADMIN_EMAIL,
  isOwnerEmail,
  resolveAccountCategory,
  summarizeAccounts,
} from '../utils/rbacLogic';
import { VisualCaptchaChallenge } from './VisualCaptchaChallenge';

interface AccountManagementViewProps {
  currentAccount: UserAccountProfile;
  sessionToken: string | null;
  accounts: UserAccountProfile[];
  stores: StoreBot[];
  workerBindings: WorkerBindingRecord[];
  storeRequests: StoreCreationRequest[];
  securityTelemetry: FormSubmissionSecurityTelemetry[];
  isLoading: boolean;
  driveConnected: boolean;
  onRefreshAccounts: () => Promise<void>;
  onRefreshMultiTenantState: () => Promise<void>;
  onStoreProvisioned: (store: StoreBot) => void;
  onUpdateAccount: (
    uid: string,
    patch: { status?: AccountStatus; assignedStoreIds?: string[] }
  ) => Promise<void>;
  onSyncAccountToDrive: (uid: string) => Promise<void>;
  onDeleteAccount: (uid: string) => Promise<void>;
  onSetOwnerBackupPassword: (newPassword: string) => Promise<void>;
  onOpenDriveAccounts: () => void;
}

const CLASSIFICATION_STYLES: Record<
  FormSubmissionSecurityTelemetry['classification'],
  { label: string; badgeClass: string }
> = {
  human_verified: {
    label: 'Human Verified',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  suspicious_timing: {
    label: 'Rapid Timing',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  unverified_ip: {
    label: 'Unverified IP',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  scripted_bot: {
    label: 'Scripted Bot',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  automated_ai_ua: {
    label: 'Automated AI / Agent',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

export function AccountManagementView({
  currentAccount,
  sessionToken,
  accounts,
  stores,
  workerBindings,
  storeRequests,
  securityTelemetry,
  isLoading,
  driveConnected,
  onRefreshAccounts,
  onRefreshMultiTenantState,
  onStoreProvisioned,
  onUpdateAccount,
  onSyncAccountToDrive,
  onDeleteAccount,
  onSetOwnerBackupPassword,
  onOpenDriveAccounts,
}: AccountManagementViewProps) {
  const isPlatformOwner = isOwnerEmail(currentAccount.email);
  const accountCategory = resolveAccountCategory(currentAccount);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [editingStoresUid, setEditingStoresUid] = useState<string | null>(null);
  const [draftStoreIds, setDraftStoreIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Worker binding manager state
  const [selectedBindStoreId, setSelectedBindStoreId] = useState<string>(stores[0]?.id ?? '');
  const [workerEmailInput, setWorkerEmailInput] = useState('');
  const [workerJobRoleInput, setWorkerJobRoleInput] = useState('POS & Dispatch Staff');
  const [workerAutoLoginInput, setWorkerAutoLoginInput] = useState(true);
  const [bindingBusy, setBindingBusy] = useState(false);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [bindChallenge, setBindChallenge] = useState<SecurityChallengePrompt | null>(null);
  const [bindCaptchaAnswer, setBindCaptchaAnswer] = useState('');
  const [bindCaptchaLoading, setBindCaptchaLoading] = useState(false);

  const loadBindChallenge = useCallback(async () => {
    setBindCaptchaLoading(true);
    try {
      const next = await fetchSecurityChallenge('math');
      setBindChallenge(next);
      setBindCaptchaAnswer('');
    } catch {
      setBindChallenge(null);
    } finally {
      setBindCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (stores.length > 0) {
      void loadBindChallenge();
    }
  }, [stores.length, loadBindChallenge]);

  // Store request approval state
  const [decidingRequestId, setDecidingRequestId] = useState<string | null>(null);

  // Optional Owner backup password setup
  const [ownerPassword, setOwnerPassword] = useState('');
  const [savingOwnerPwd, setSavingOwnerPwd] = useState(false);

  const metrics = useMemo(() => summarizeAccounts(accounts), [accounts]);

  const effectiveBindStoreId = stores.some((s) => s.id === selectedBindStoreId)
    ? selectedBindStoreId
    : stores[0]?.id ?? '';

  const storeBindings = useMemo(
    () =>
      workerBindings.filter(
        (b) => b.storeId === effectiveBindStoreId && b.status !== 'revoked'
      ),
    [workerBindings, effectiveBindStoreId]
  );

  const slotsUsed = storeBindings.length;
  const slotsRemaining = Math.max(0, MAX_WORKERS_PER_STORE - slotsUsed);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (statusFilter !== 'all' && acc.status !== statusFilter) return false;
      if (!q) return true;
      return (
        acc.displayName.toLowerCase().includes(q) ||
        acc.email.toLowerCase().includes(q) ||
        (acc.whatsapp ?? '').toLowerCase().includes(q) ||
        (acc.businessNote ?? '').toLowerCase().includes(q)
      );
    });
  }, [accounts, searchQuery, statusFilter]);

  const flaggedTelemetryCount = useMemo(
    () =>
      securityTelemetry.filter((t) => t.classification !== 'human_verified' || t.riskScore >= 40)
        .length,
    [securityTelemetry]
  );

  const handleBindWorkerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !effectiveBindStoreId) return;
    if (!bindChallenge?.challengeToken) {
      setErrorMsg('Anti-bot security image did not load. Click New Image to retry.');
      return;
    }
    if (!bindCaptchaAnswer.trim()) {
      setErrorMsg('Solve the visual anti-bot image check before generating a worker binding code.');
      return;
    }
    setBindingBusy(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const result = await bindWorkerToStoreApi({
        sessionToken,
        storeId: effectiveBindStoreId,
        workerEmail: workerEmailInput.trim() || '*',
        jobRole: workerJobRoleInput.trim() || 'Store Staff',
        autoLoginEnabled: workerAutoLoginInput,
        captchaToken: bindChallenge.challengeToken,
        captchaAnswer: bindCaptchaAnswer.trim(),
      });
      setWorkerEmailInput('');
      setFeedback(
        `Issued Special Worker Binding Code ${result.binding.inviteCode} for ${effectiveBindStoreId} (${slotsUsed + 1}/${MAX_WORKERS_PER_STORE} slots used).`
      );
      await onRefreshMultiTenantState();
      await onRefreshAccounts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to bind worker slot.');
    } finally {
      setBindingBusy(false);
      void loadBindChallenge();
    }
  };

  const handleToggleBindingAutoLogin = async (binding: WorkerBindingRecord) => {
    if (!sessionToken) return;
    setBusyUid(binding.id);
    setFeedback('');
    setErrorMsg('');
    try {
      const updated = await updateWorkerBindingApi({
        sessionToken,
        storeId: binding.storeId,
        bindingId: binding.id,
        autoLoginEnabled: !binding.autoLoginEnabled,
      });
      setFeedback(
        `${updated.autoLoginEnabled ? 'Enabled' : 'Disabled'} auto-login after first sign-in for ${updated.workerEmail} (${updated.storeId}).`
      );
      await onRefreshMultiTenantState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update binding auto-login.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRevokeBinding = async (binding: WorkerBindingRecord) => {
    if (!sessionToken) return;
    setBusyUid(binding.id);
    setFeedback('');
    setErrorMsg('');
    try {
      await revokeWorkerBindingApi({
        sessionToken,
        storeId: binding.storeId,
        bindingId: binding.id,
      });
      setFeedback(`Revoked worker binding ${binding.inviteCode} from ${binding.storeId}.`);
      await onRefreshMultiTenantState();
      await onRefreshAccounts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to revoke worker binding.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleCopyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeId(id);
      setTimeout(() => setCopiedCodeId(null), 1800);
    } catch {
      setCopiedCodeId(null);
    }
  };

  const handleStoreRequestDecision = async (
    requestId: string,
    decision: 'approve' | 'reject'
  ) => {
    if (!sessionToken) return;
    setDecidingRequestId(requestId);
    setFeedback('');
    setErrorMsg('');
    try {
      const result = await decideStoreCreationRequestApi({
        sessionToken,
        requestId,
        decision,
      });
      if (result.provisionedStore) {
        onStoreProvisioned(result.provisionedStore);
      }
      setFeedback(
        decision === 'approve'
          ? `Approved request and provisioned ${result.provisionedStore?.id ?? 'new store bot'} for ${result.request.requesterEmail}.`
          : `Rejected store creation request from ${result.request.requesterEmail}.`
      );
      await onRefreshMultiTenantState();
      await onRefreshAccounts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process store decision.');
    } finally {
      setDecidingRequestId(null);
    }
  };

  const startStoreEditor = (acc: UserAccountProfile) => {
    setEditingStoresUid(acc.uid);
    setDraftStoreIds([...acc.assignedStoreIds]);
    setFeedback('');
    setErrorMsg('');
  };

  const toggleDraftStore = (storeId: string) => {
    if (storeId === '*') {
      setDraftStoreIds((prev) => (prev.includes('*') ? [] : ['*']));
      return;
    }
    setDraftStoreIds((prev) => {
      const withoutWildcard = prev.filter((id) => id !== '*');
      return withoutWildcard.includes(storeId)
        ? withoutWildcard.filter((id) => id !== storeId)
        : [...withoutWildcard, storeId];
    });
  };

  const handleSaveStores = async (uid: string) => {
    setBusyUid(uid);
    setFeedback('');
    setErrorMsg('');
    try {
      await onUpdateAccount(uid, { assignedStoreIds: draftStoreIds });
      setEditingStoresUid(null);
      setFeedback('Updated assigned store permissions and archived profile to Accounts/.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update store assignments.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleToggleStatus = async (acc: UserAccountProfile) => {
    const nextStatus: AccountStatus = acc.status === 'active' ? 'suspended' : 'active';
    setBusyUid(acc.uid);
    setFeedback('');
    setErrorMsg('');
    try {
      await onUpdateAccount(acc.uid, { status: nextStatus });
      setFeedback(
        nextStatus === 'suspended'
          ? `Suspended ${acc.email}.`
          : `Reactivated ${acc.email}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update account status.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleSyncDrive = async (acc: UserAccountProfile) => {
    setBusyUid(acc.uid);
    setFeedback('');
    setErrorMsg('');
    try {
      await onSyncAccountToDrive(acc.uid);
      setFeedback(
        driveConnected
          ? `Uploaded sanitized account profile for ${acc.email} to Google Drive Accounts/.`
          : `Saved sanitized account profile for ${acc.email} to local Accounts/ mirror.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Drive account sync failed.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleDelete = async (acc: UserAccountProfile) => {
    setBusyUid(acc.uid);
    setFeedback('');
    setErrorMsg('');
    try {
      await onDeleteAccount(acc.uid);
      setFeedback(`Removed account ${acc.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove account.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveOwnerPassword = async (e: FormEvent) => {
    e.preventDefault();
    setSavingOwnerPwd(true);
    setFeedback('');
    setErrorMsg('');
    try {
      await onSetOwnerBackupPassword(ownerPassword);
      setOwnerPassword('');
      setFeedback(
        `Saved backup password for ${OWNER_ADMIN_EMAIL}. You can now sign in with Google OR email & password.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save owner backup password.');
    } finally {
      setSavingOwnerPwd(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            {isPlatformOwner
              ? 'Platform Accounts, Worker Binding & Security Audit'
              : 'Team & Worker Store Binding'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            {isPlatformOwner ? (
              <>
                Platform Governance locked to{' '}
                <span className="font-mono text-slate-900">{OWNER_ADMIN_EMAIL}</span>. Approve new Business Owner bots, inspect anti-bot/AI telemetry, and manage store isolation.
              </>
            ) : (
              'Bind up to 3 Worker accounts per owned store using Special Binding Codes, enable post-sign-in auto-login, and track your store creation requests.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isPlatformOwner && (
            <button
              type="button"
              onClick={onOpenDriveAccounts}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
              View Drive Accounts/
            </button>
          )}
          <button
            type="button"
            disabled={isLoading}
            onClick={() => {
              void onRefreshAccounts();
              void onRefreshMultiTenantState();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh State
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Visible Accounts</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.totalAccounts}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {accountCategory === 'platform_owner'
              ? 'Cross-tenant governance view'
              : `Scoped to ${stores.length} owned store(s)`}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Focused Store Worker Cap</p>
          <p className="mt-1 text-2xl font-semibold text-indigo-700 tabular-nums">
            {slotsUsed} / {MAX_WORKERS_PER_STORE}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {effectiveBindStoreId
              ? `${slotsRemaining} binding slot(s) remaining`
              : 'No store available yet'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Store Creation Requests</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700 tabular-nums">
            {storeRequests.filter((r) => r.status === 'pending_owner_approval').length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Awaiting Owner Mail URL approval
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Anti-Bot / Risk Telemetry</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {flaggedTelemetryCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Flagged out of {securityTelemetry.length} form events
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5"
        >
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5"
        >
          {errorMsg}
        </div>
      )}

      {/* PER-STORE 3-WORKER BINDING & AUTO-LOGIN MANAGER */}
      <section
        data-testid="worker-binding-manager"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Store Worker Binding Slots (Max {MAX_WORKERS_PER_STORE} Workers / Store)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Generate a Special Worker Binding Code for your staff. Bound workers are limited to Store POS, Simulator, and Tracking, and auto-login after completing their first sign-in.
            </p>
          </div>

          {stores.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="bind-store-select" className="text-xs font-medium text-slate-600">
                Store:
              </label>
              <select
                id="bind-store-select"
                value={effectiveBindStoreId}
                onChange={(e) => setSelectedBindStoreId(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.storeName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {stores.length === 0 ? (
          <p className="text-xs text-slate-500">
            You do not own or have access to any stores yet. Request a new Store Bot inside Main Station first.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Issue Code Form */}
            <form
              onSubmit={handleBindWorkerSubmit}
              className="lg:col-span-5 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-900">
                  Issue New Worker Binding Code
                </p>
                <span
                  data-testid="worker-slot-counter"
                  className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${
                    slotsRemaining === 0
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                  }`}
                >
                  {slotsUsed} / {MAX_WORKERS_PER_STORE} bound
                </span>
              </div>

              <div>
                <label
                  htmlFor="bind-worker-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Worker Email (or leave blank for any staff email)
                </label>
                <input
                  id="bind-worker-email"
                  type="text"
                  value={workerEmailInput}
                  onChange={(e) => setWorkerEmailInput(e.target.value)}
                  placeholder="staff@yourstore.id or *"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="bind-worker-role"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Job Role Label
                </label>
                <input
                  id="bind-worker-role"
                  type="text"
                  required
                  value={workerJobRoleInput}
                  onChange={(e) => setWorkerJobRoleInput(e.target.value)}
                  placeholder="e.g., POS Cashier & Stock Staff"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={workerAutoLoginInput}
                  onChange={(e) => setWorkerAutoLoginInput(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-[11px] text-slate-700 leading-relaxed">
                  <strong>Auto-Login After First Sign-In</strong> — remembers bound worker securely via HttpOnly cookie once they complete initial sign-in.
                </span>
              </label>

              <VisualCaptchaChallenge
                compact
                label="Anti-Bot Image Check *"
                challenge={bindChallenge}
                answer={bindCaptchaAnswer}
                onAnswerChange={setBindCaptchaAnswer}
                onRefresh={() => void loadBindChallenge()}
                loading={bindCaptchaLoading}
                inputId="bind-worker-captcha-answer"
                inputTestId="bind-worker-captcha-input"
                imageTestId="bind-worker-captcha-image"
                containerTestId="bind-worker-captcha-prompt"
                inputMode="numeric"
                placeholder="Enter numeric result"
                refreshLabel="New Image"
              />

              <button
                type="submit"
                disabled={bindingBusy || slotsRemaining === 0}
                data-testid="issue-worker-binding-btn"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 rounded-lg cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                {slotsRemaining === 0
                  ? `3 / 3 Store Slots Full`
                  : bindingBusy
                    ? 'Issuing Binding Code...'
                    : 'Generate Binding Code'}
              </button>
            </form>

            {/* Bound Slots Table */}
            <div className="lg:col-span-7 space-y-2.5">
              {storeBindings.length === 0 ? (
                <div className="p-6 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                  No workers bound to <span className="font-mono">{effectiveBindStoreId}</span> yet. Up to 3 workers can be bound.
                </div>
              ) : (
                storeBindings.map((binding) => (
                  <div
                    key={binding.id}
                    className="p-4 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {binding.workerDisplayName || binding.workerEmail}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            binding.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {binding.status === 'active' ? 'Bound Active' : 'Pending Registration'}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-600">
                        Code: <strong className="text-indigo-700">{binding.inviteCode}</strong> · Email:{' '}
                        {binding.workerEmail} · Role: {binding.jobRole}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        First sign-in:{' '}
                        <strong>
                          {binding.firstSignInCompleted ? 'Completed' : 'Awaiting first sign-in'}
                        </strong>{' '}
                        · Auto-login:{' '}
                        <strong>{binding.autoLoginEnabled ? 'Enabled' : 'Disabled'}</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(binding.id, binding.inviteCode)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                      >
                        {copiedCodeId === binding.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            Copy Code
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={busyUid === binding.id}
                        onClick={() => void handleToggleBindingAutoLogin(binding)}
                        className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md border cursor-pointer disabled:opacity-50 ${
                          binding.autoLoginEnabled
                            ? 'text-indigo-700 bg-indigo-50 border-indigo-200 hover:bg-indigo-100'
                            : 'text-slate-600 bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {binding.autoLoginEnabled ? 'Auto-Login: ON' : 'Auto-Login: OFF'}
                      </button>

                      <button
                        type="button"
                        disabled={busyUid === binding.id}
                        onClick={() => void handleRevokeBinding(binding)}
                        aria-label={`Revoke binding ${binding.inviteCode}`}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* STORE CREATION REQUESTS & OWNER MAIL URL VERIFICATION */}
      <section
        data-testid="store-creation-requests-panel"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            Store Creation Requests &amp; Mail URL Verification ({storeRequests.length})
          </h2>
          <span className="text-xs text-slate-500">
            Requires 5-min Dual OTP + CAPTCHA + Platform Owner Approval
          </span>
        </div>

        {storeRequests.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">
            No store creation requests recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {storeRequests.map((req) => {
              const cls = CLASSIFICATION_STYLES[req.securityClassification];
              const isPending = req.status === 'pending_owner_approval';
              return (
                <div
                  key={req.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {req.proposedStoreName}
                      </span>
                      <span className="text-xs font-mono text-slate-500">
                        ({req.businessType})
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          req.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : req.status === 'rejected'
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {req.status === 'approved'
                          ? `Approved (${req.provisionedStoreId ?? 'Provisioned'})`
                          : req.status === 'rejected'
                            ? 'Rejected'
                            : 'Pending Owner Approval'}
                      </span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${cls.badgeClass}`}>
                        {cls.label} · Risk {req.securityRiskScore}/100
                      </span>
                    </div>

                    <p className="text-xs text-slate-600">
                      Requester: <strong>{req.requesterName}</strong> ({req.requesterEmail} ·{' '}
                      {req.requesterPhone}) · IP:{' '}
                      <span className="font-mono">{req.securityIpAddress}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {req.hasPhysicalStore
                        ? `Physical Location: ${req.storeLocation}`
                        : `Online Store: ${req.onlineStoreUrl} · Reg ID: ${req.businessRegistrationId}`}{' '}
                      · 5-min Dual OTP &amp; CAPTCHA Verified
                    </p>

                    {isPlatformOwner && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <a
                          href={req.approvalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-indigo-600 hover:text-indigo-800 underline break-all"
                        >
                          <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          Owner Mail Verification URL
                        </a>
                      </div>
                    )}
                  </div>

                  {isPlatformOwner && isPending && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={decidingRequestId === req.id}
                        onClick={() => void handleStoreRequestDecision(req.id, 'approve')}
                        data-testid={`approve-store-request-${req.id}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Approve &amp; Provision
                      </button>
                      <button
                        type="button"
                        disabled={decidingRequestId === req.id}
                        onClick={() => void handleStoreRequestDecision(req.id, 'reject')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECURITY TELEMETRY & ANTI-BOT / AI / IP INSPECTOR */}
      <section
        data-testid="security-telemetry-panel"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            Form Submission Anti-Bot, AI Agent &amp; IP Audit Log ({securityTelemetry.length})
          </h2>
          <span className="text-xs text-slate-500">
            Detects scripted clients, automated AI UAs, honeypots &amp; unverified IPs
          </span>
        </div>

        {securityTelemetry.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">
            No registration or bot creation security telemetry recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 px-4">Timestamp / Event</th>
                  <th className="py-2.5 px-4">Actor Email</th>
                  <th className="py-2.5 px-4">IP &amp; Verification</th>
                  <th className="py-2.5 px-4">Classification &amp; Score</th>
                  <th className="py-2.5 px-4">Checks &amp; User-Agent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {securityTelemetry.slice(0, 20).map((entry) => {
                  const cls = CLASSIFICATION_STYLES[entry.classification];
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-semibold text-slate-900">{entry.formType}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {new Date(entry.submittedAt).toLocaleString()}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-800">
                        {entry.actorEmail}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-mono text-[11px] text-slate-900">{entry.ipAddress}</p>
                        <p className="text-[10px] text-slate-500">{entry.ipVerificationStatus}</p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${cls.badgeClass}`}
                        >
                          {entry.classification === 'scripted_bot' ||
                          entry.classification === 'automated_ai_ua' ? (
                            <Bot className="w-3 h-3" aria-hidden="true" />
                          ) : entry.classification === 'human_verified' ? (
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                          )}
                          {cls.label} · {entry.riskScore}/100
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <p className="text-[11px] text-slate-700">
                          CAPTCHA: {entry.captchaPassed ? 'Pass' : 'Fail'} · Honeypot:{' '}
                          {entry.honeypotTriggered ? 'TRIPPED' : 'Clean'}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate mt-0.5" title={entry.userAgent}>
                          {entry.userAgent}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* REGISTERED ACCOUNTS DIRECTORY */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            {isPlatformOwner
              ? `All Registered Accounts (${filteredAccounts.length})`
              : `Scoped Store Team Accounts (${filteredAccounts.length})`}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, role..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-indigo-500 w-56"
              />
            </div>

            <select
              aria-label="Filter accounts by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | AccountStatus)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="suspended">Suspended Only</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-3 px-4">Account &amp; KYC</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Isolated Store Scope</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Accounts/ Sync</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredAccounts.map((acc) => {
                const accIsOwner = isOwnerEmail(acc.email);
                const cat = resolveAccountCategory(acc);
                const isBusy = busyUid === acc.uid;
                const isEditingStores = editingStoresUid === acc.uid;

                return (
                  <tr key={acc.uid} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-900">{acc.displayName}</p>
                      <p className="font-mono text-[11px] text-slate-600 mt-0.5 break-all">
                        {acc.email}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {[
                          acc.whatsapp,
                          acc.nationality,
                          acc.jobRole || acc.businessType,
                          acc.businessPresenceMode === 'freelance_student'
                            ? `Starter (${acc.starterOccupation ?? 'freelance'})`
                            : acc.businessPresenceMode === 'physical_and_digital'
                              ? 'Physical + Digital'
                              : acc.businessPresenceMode === 'online_digital'
                                ? 'Digital-Only'
                                : acc.businessPresenceMode === 'physical'
                                  ? 'Physical Storefront'
                                  : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {acc.businessPresenceMode === 'freelance_student' &&
                        (acc.starterProductCategory ||
                          acc.expectedBusinessModel ||
                          acc.primarySalesChannel) && (
                          <p className="text-[11px] text-indigo-700 mt-0.5 max-w-xs truncate">
                            {[
                              acc.starterProductCategory,
                              acc.expectedBusinessModel,
                              acc.primarySalesChannel,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      {acc.businessRegistrationId && (
                        <p className="text-[11px] font-mono text-slate-600 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>ID: {acc.businessRegistrationId}</span>
                          {acc.businessIdVerification && (
                            <span
                              className={`font-sans text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                acc.businessIdVerification.status === 'verified_official_source'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : acc.businessIdVerification.status === 'invalid_format'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {acc.businessIdVerification.status === 'verified_official_source'
                                ? 'Gov Source Verified'
                                : acc.businessIdVerification.status === 'invalid_format'
                                  ? 'Invalid Format'
                                  : 'Format Valid · Gov Check'}
                            </span>
                          )}
                        </p>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {cat === 'platform_owner' ? (
                        <div className="inline-flex items-center gap-1.5 text-indigo-700 font-semibold">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Platform Owner</span>
                        </div>
                      ) : cat === 'business_owner' ? (
                        <span className="text-indigo-700 font-semibold">Business Owner</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Bound Worker</span>
                      )}
                      <p className="text-[11px] text-slate-400 mt-0.5 capitalize">
                        {acc.authProvider === 'google' ? 'Google Auth' : 'Email / Password'}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 min-w-[200px]">
                      {accIsOwner ? (
                        <span className="font-mono text-slate-700">Platform Governance</span>
                      ) : isPlatformOwner && isEditingStores ? (
                        <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                          <div className="space-y-1 pl-1">
                            {stores.map((store) => (
                              <label
                                key={store.id}
                                className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={draftStoreIds.includes(store.id)}
                                  onChange={() => toggleDraftStore(store.id)}
                                />
                                <span className="font-mono">{store.id}</span>
                                <span className="truncate">{store.storeName}</span>
                              </label>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveStores(acc.uid)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStoresUid(null)}
                              className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <p className="font-mono text-[11px] text-slate-700">
                            {acc.assignedStoreIds.length > 0
                              ? acc.assignedStoreIds.join(', ')
                              : '0 stores assigned'}
                          </p>
                          {isPlatformOwner && (
                            <button
                              type="button"
                              onClick={() => startStoreEditor(acc)}
                              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 cursor-pointer"
                            >
                              Edit store access
                            </button>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          acc.status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {acc.status === 'active' ? 'Active' : 'Suspended'}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <p
                        className={`font-mono text-[11px] ${
                          acc.driveSyncStatus === 'synced_drive'
                            ? 'text-emerald-700 font-semibold'
                            : 'text-slate-500'
                        }`}
                      >
                        {acc.driveSyncStatus === 'synced_drive' ? 'In Google Drive' : 'Local Mirror'}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      {isPlatformOwner && (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSyncDrive(acc)}
                            title="Sync sanitized account profile to Google Drive Accounts/"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md cursor-pointer disabled:opacity-50"
                          >
                            <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                            Sync
                          </button>

                          {!accIsOwner && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(acc)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md cursor-pointer disabled:opacity-50 ${
                                  acc.status === 'active'
                                    ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                                    : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                                }`}
                              >
                                {acc.status === 'active' ? (
                                  <>
                                    <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                                    Suspend
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                    Activate
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(acc)}
                                aria-label={`Delete account ${acc.email}`}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-md cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filteredAccounts.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    No accounts match your current search or status filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Platform Owner Backup Password Settings */}
      {isPlatformOwner && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Optional Platform Owner Backup Password (24/7 Server Login)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                  Google Sign-In as <span className="font-mono">{OWNER_ADMIN_EMAIL}</span> is always your primary Platform Owner login. Setting a backup password here lets you log in on devices without Google popups.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSaveOwnerPassword}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0"
            >
              <input
                type="password"
                required
                minLength={10}
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                placeholder="New owner password (10+ chars)"
                aria-label="New owner backup password"
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-indigo-500 w-60"
              />
              <button
                type="submit"
                disabled={savingOwnerPwd}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                {savingOwnerPwd ? 'Saving...' : 'Save Password'}
              </button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
