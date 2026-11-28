import { useMemo, useState, type FormEvent } from 'react';
import {
  CloudUpload,
  FolderSync,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import type {
  AccountStatus,
  StoreBot,
  UserAccountProfile,
} from '../types';
import {
  OWNER_ADMIN_EMAIL,
  isOwnerEmail,
  summarizeAccounts,
} from '../utils/rbacLogic';

interface AccountManagementViewProps {
  currentAccount: UserAccountProfile;
  accounts: UserAccountProfile[];
  stores: StoreBot[];
  isLoading: boolean;
  driveConnected: boolean;
  onRefreshAccounts: () => Promise<void>;
  onUpdateAccount: (
    uid: string,
    patch: { status?: AccountStatus; assignedStoreIds?: string[] }
  ) => Promise<void>;
  onSyncAccountToDrive: (uid: string) => Promise<void>;
  onDeleteAccount: (uid: string) => Promise<void>;
  onSetOwnerBackupPassword: (newPassword: string) => Promise<void>;
  onOpenDriveAccounts: () => void;
}

export function AccountManagementView({
  accounts,
  stores,
  isLoading,
  driveConnected,
  onRefreshAccounts,
  onUpdateAccount,
  onSyncAccountToDrive,
  onDeleteAccount,
  onSetOwnerBackupPassword,
  onOpenDriveAccounts,
}: AccountManagementViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [editingStoresUid, setEditingStoresUid] = useState<string | null>(null);
  const [draftStoreIds, setDraftStoreIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Optional Owner backup password setup for headless/non-Google login
  const [ownerPassword, setOwnerPassword] = useState('');
  const [savingOwnerPwd, setSavingOwnerPwd] = useState(false);

  const metrics = useMemo(() => summarizeAccounts(accounts), [accounts]);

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
          ? `Suspended ${acc.email}. They can no longer access store POS tools.`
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
            Account Management &amp; Role Access
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            Owner/Admin privileges are permanently locked to{' '}
            <span className="font-mono text-slate-900">{OWNER_ADMIN_EMAIL}</span>. All public registrations receive{' '}
            <strong className="text-slate-800">Store User</strong> access (stock, items, social channels, simulator &amp; tracking) and sync sanitized profiles to <span className="font-mono">Accounts/</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenDriveAccounts}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
            View Drive Accounts/
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void onRefreshAccounts()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Accounts
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Total Registered Accounts</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.totalAccounts}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {metrics.ownerCount} Owner · {metrics.totalAccounts - metrics.ownerCount}{' '}
            {metrics.totalAccounts - metrics.ownerCount === 1 ? 'Store User' : 'Store Users'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Active Store Users</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-700 tabular-nums">
            {metrics.activeUsersCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            POS, stock &amp; social links only
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Suspended Accounts</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700 tabular-nums">
            {metrics.suspendedUsersCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Blocked from login &amp; store edits
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Drive Accounts/ Folder</p>
          <p className="mt-1 text-2xl font-semibold text-indigo-700 tabular-nums">
            {metrics.syncedToDriveCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {driveConnected ? 'Live Google Drive sync active' : 'Local Accounts/ mirror ready'}
          </p>
        </div>
      </div>

      {feedback && (
        <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5">
          {errorMsg}
        </div>
      )}

      {/* Registered Accounts Directory */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            Registered Accounts ({filteredAccounts.length})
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
                placeholder="Search name, email, note..."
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
                <th className="py-3 px-4">Account</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Store Scope</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Drive Accounts/</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredAccounts.map((acc) => {
                const isOwner = isOwnerEmail(acc.email);
                const isBusy = busyUid === acc.uid;
                const isEditingStores = editingStoresUid === acc.uid;

                return (
                  <tr key={acc.uid} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-900">{acc.displayName}</p>
                      <p className="font-mono text-[11px] text-slate-600 mt-0.5 break-all">
                        {acc.email}
                      </p>
                      {(acc.whatsapp || acc.businessNote) && (
                        <p className="text-[11px] text-slate-500 mt-1">
                          {[acc.businessNote, acc.whatsapp].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {isOwner ? (
                        <div className="inline-flex items-center gap-1.5 text-indigo-700 font-semibold">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Owner / Admin</span>
                        </div>
                      ) : (
                        <span className="text-slate-700 font-medium">Store User</span>
                      )}
                      <p className="text-[11px] text-slate-400 mt-0.5 capitalize">
                        {acc.authProvider === 'google' ? 'Google Auth' : 'Email / Password'}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 min-w-[210px]">
                      {isOwner ? (
                        <span className="font-mono text-slate-700">Full Access (All Modules)</span>
                      ) : isEditingStores ? (
                        <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draftStoreIds.includes('*')}
                              onChange={() => toggleDraftStore('*')}
                            />
                            All Stores (POS &amp; Stock)
                          </label>
                          <div className="space-y-1 pl-1">
                            {stores.map((store) => (
                              <label
                                key={store.id}
                                className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={
                                    draftStoreIds.includes('*') || draftStoreIds.includes(store.id)
                                  }
                                  disabled={draftStoreIds.includes('*')}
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
                            {acc.assignedStoreIds.includes('*')
                              ? 'All Stores (POS/Stock/Social)'
                              : acc.assignedStoreIds.length > 0
                                ? acc.assignedStoreIds.join(', ')
                                : 'No stores assigned'}
                          </p>
                          <button
                            type="button"
                            onClick={() => startStoreEditor(acc)}
                            className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            Edit store access
                          </button>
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
                      <p className="font-mono text-[10px] text-slate-400 mt-0.5 truncate max-w-[160px]">
                        Accounts/{isOwner ? 'owner' : 'users'}/
                      </p>
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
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

                        {!isOwner && (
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

      {/* Owner Backup Password Settings */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Optional Owner Backup Password (24/7 Server Login)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                Google Sign-In as <span className="font-mono">{OWNER_ADMIN_EMAIL}</span> is always your primary Owner login. Setting a backup password here (or via <span className="font-mono">OWNER_ADMIN_PASSWORD</span> in <span className="font-mono">.env</span>) also lets you log in with email &amp; password on devices without Google popups.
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
    </div>
  );
}
