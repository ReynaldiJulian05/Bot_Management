import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderSync,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Store,
  User as UserIcon,
} from 'lucide-react';
import type { StoreBot, UserAccountProfile } from '../types';
import {
  validatePasswordChangeInput,
  validateProfileSettingsInput,
} from '../utils/accountSettingsLogic';
import {
  normalizeEmail,
  resolveAccountCategory,
} from '../utils/rbacLogic';

interface AccountSettingsViewProps {
  currentAccount: UserAccountProfile;
  stores: StoreBot[];
  driveConnected: boolean;
  onUpdateProfile: (input: {
    displayName: string;
    email?: string;
    contactEmail?: string;
    whatsapp?: string;
    businessNote?: string;
    currentPasswordForEmailChange?: string;
  }) => Promise<void>;
  onChangePassword: (input: {
    currentPassword?: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<void>;
  onOpenDriveAccounts?: () => void;
}

export function AccountSettingsView({
  currentAccount,
  stores,
  driveConnected,
  onUpdateProfile,
  onChangePassword,
  onOpenDriveAccounts,
}: AccountSettingsViewProps) {
  const isOwner = currentAccount.role === 'owner';
  const accountCategory = resolveAccountCategory(currentAccount);
  const categoryLabel =
    accountCategory === 'platform_owner'
      ? 'Platform Owner (Full Governance)'
      : accountCategory === 'business_owner'
        ? 'Business Owner (Isolated Fleet)'
        : 'Bound Worker (POS, Simulator & Tracking)';
  const canEditLoginEmail =
    !isOwner && currentAccount.authProvider === 'password';
  const hasExistingPassword = Boolean(currentAccount.hasPassword);
  const minPasswordLen = isOwner ? 10 : 8;

  // Profile form state
  const [displayName, setDisplayName] = useState(currentAccount.displayName);
  const [whatsapp, setWhatsapp] = useState(currentAccount.whatsapp ?? '');
  const [email, setEmail] = useState(currentAccount.email);
  const [contactEmail, setContactEmail] = useState(
    currentAccount.contactEmail ?? ''
  );
  const [businessNote, setBusinessNote] = useState(
    currentAccount.businessNote ?? ''
  );
  const [currentPasswordForEmail, setCurrentPasswordForEmail] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  // Re-sync local form fields whenever currentAccount updates from backend
  useEffect(() => {
    setDisplayName(currentAccount.displayName);
    setWhatsapp(currentAccount.whatsapp ?? '');
    setEmail(currentAccount.email);
    setContactEmail(currentAccount.contactEmail ?? '');
    setBusinessNote(currentAccount.businessNote ?? '');
  }, [
    currentAccount.uid,
    currentAccount.displayName,
    currentAccount.whatsapp,
    currentAccount.email,
    currentAccount.contactEmail,
    currentAccount.businessNote,
  ]);

  const isEmailModified =
    canEditLoginEmail &&
    normalizeEmail(email) !== normalizeEmail(currentAccount.email);

  const assignedStoreNames = currentAccount.assignedStoreIds.includes('*')
    ? ['All Store Bots (Full Access)']
    : currentAccount.assignedStoreIds.map((id) => {
        const match = stores.find((s) => s.id === id);
        return match ? `${match.id} · ${match.storeName}` : id;
      });

  const handleProfileSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');

    const validation = validateProfileSettingsInput(
      {
        displayName,
        email: canEditLoginEmail ? email : currentAccount.email,
        contactEmail,
        whatsapp,
        businessNote,
        currentPasswordForEmailChange: currentPasswordForEmail,
      },
      currentAccount
    );

    if (!validation.valid) {
      setProfileError(validation.error || 'Please review your profile fields.');
      return;
    }

    setIsSavingProfile(true);
    try {
      await onUpdateProfile({
        displayName: validation.displayName!,
        email: canEditLoginEmail ? validation.nextEmail : undefined,
        contactEmail: validation.contactEmail ?? '',
        whatsapp: validation.whatsapp ?? '',
        businessNote: validation.businessNote ?? '',
        currentPasswordForEmailChange: isEmailModified
          ? currentPasswordForEmail
          : undefined,
      });
      setCurrentPasswordForEmail('');
      setProfileSuccess(
        validation.emailChanged
          ? `Profile and login email updated to ${validation.nextEmail}. Your session and Accounts/ archive are now synced.`
          : 'Profile details saved and synced to the Accounts/ archive.'
      );
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to save profile changes.'
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    const validation = validatePasswordChangeInput(
      {
        currentPassword,
        newPassword,
        confirmPassword,
      },
      {
        isOwner,
        hasExistingPassword,
      }
    );

    if (!validation.valid) {
      setPasswordError(validation.error || 'Please check your password fields.');
      return;
    }

    setIsSavingPassword(true);
    try {
      await onChangePassword({
        currentPassword: hasExistingPassword ? currentPassword : '',
        newPassword,
        confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess(
        hasExistingPassword
          ? 'Your password has been updated. Use your new password next time you sign in.'
          : 'Backup password configured. You can now sign in with email & password as well as Google.'
      );
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : 'Unable to update password.'
      );
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Account Settings
          </h1>
          <p className="text-sm text-slate-600">
            Update your personal contact details, mobile / WhatsApp number, email address, and sign-in password.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          {categoryLabel} · UID {currentAccount.uid}
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Profile, Mobile Number & Email Address */}
        <section
          aria-labelledby="profile-settings-heading"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="space-y-1">
              <h2
                id="profile-settings-heading"
                className="text-base font-semibold text-slate-900 flex items-center gap-2"
              >
                <UserIcon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                Profile, Mobile Number & Email Address
              </h2>
              <p className="text-xs text-slate-500">
                Changes sync immediately to your active session, Firestore profile, and sanitized{' '}
                <span className="font-mono text-slate-700">
                  Accounts/{isOwner ? 'owner' : 'users'}/
                </span>{' '}
                record.
              </p>
            </div>
          </div>

          <form onSubmit={handleProfileSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Full Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="settings-display-name"
                  className="block text-xs font-medium text-slate-700"
                >
                  Full Name
                </label>
                <input
                  id="settings-display-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Siti Rahma"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Mobile / WhatsApp Number */}
              <div className="space-y-1.5">
                <label
                  htmlFor="settings-whatsapp"
                  className="block text-xs font-medium text-slate-700"
                >
                  Mobile / WhatsApp Number
                </label>
                <div className="relative">
                  <Phone
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="settings-whatsapp"
                    type="tel"
                    maxLength={40}
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="+62 812-3456-7890"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            </div>

            {/* Primary Login Email */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="settings-login-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Primary Login Email
                </label>
                {!canEditLoginEmail && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Lock className="w-3 h-3" aria-hidden="true" />
                    {isOwner ? 'Locked to Sole Owner Identity' : 'Managed by Google Sign-In'}
                  </span>
                )}
              </div>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="settings-login-email"
                  type="email"
                  required
                  readOnly={!canEditLoginEmail}
                  aria-readonly={!canEditLoginEmail}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@store.id"
                  className={`w-full pl-9 pr-3 py-2 text-sm font-mono border rounded-lg focus:outline-none ${
                    canEditLoginEmail
                      ? 'bg-white border-slate-200 text-slate-900 focus:border-indigo-500'
                      : 'bg-slate-50 border-slate-200 text-slate-600 cursor-not-allowed'
                  }`}
                />
              </div>
              {!canEditLoginEmail ? (
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {isOwner
                    ? 'Primary Owner/Admin login email stays permanently locked to reynaldijulian05@gmail.com to protect administrative access. You can set a separate Notification / Contact Email below.'
                    : 'Your login email is verified by Google Sign-In. You can add a separate Notification / Contact Email below.'}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Changing your login email updates the address you use to sign in and requires your current password.
                </p>
              )}
            </div>

            {/* Password Confirmation Reveal when Changing Login Email */}
            {isEmailModified && hasExistingPassword && (
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <label
                  htmlFor="settings-email-confirm-password"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Confirm Current Password to Change Login Email
                </label>
                <input
                  id="settings-email-confirm-password"
                  type="password"
                  required
                  value={currentPasswordForEmail}
                  onChange={(e) => setCurrentPasswordForEmail(e.target.value)}
                  placeholder="Enter your current password"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>
            )}

            {/* Notification / Secondary Contact Email */}
            <div className="space-y-1.5">
              <label
                htmlFor="settings-contact-email"
                className="block text-xs font-medium text-slate-700"
              >
                Notification / Contact Email{' '}
                <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="settings-contact-email"
                  type="email"
                  maxLength={160}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="alerts@yourstore.id"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Alternate email for order alerts, vendor invoices, or contact records.
              </p>
            </div>

            {/* Store Role / Bio Note */}
            <div className="space-y-1.5">
              <label
                htmlFor="settings-business-note"
                className="block text-xs font-medium text-slate-700"
              >
                Store Role / Bio Note{' '}
                <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <textarea
                id="settings-business-note"
                rows={3}
                maxLength={200}
                value={businessNote}
                onChange={(e) => setBusinessNote(e.target.value)}
                placeholder="e.g. Shift manager for Bot 1 inventory & Instagram orders"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>

            {profileError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
              >
                {profileError}
              </div>
            )}

            {profileSuccess && (
              <div
                role="status"
                className="px-3.5 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{profileSuccess}</span>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {isSavingProfile ? 'Saving Profile...' : 'Save Profile Changes'}
              </button>
            </div>
          </form>
        </section>

        {/* Right Column: Password & Security + Account Summary */}
        <div className="lg:col-span-5 space-y-6">
          {/* Password Card */}
          <section
            aria-labelledby="password-settings-heading"
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="space-y-1 pb-4 border-b border-slate-100">
              <h2
                id="password-settings-heading"
                className="text-base font-semibold text-slate-900 flex items-center gap-2"
              >
                <KeyRound className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                {hasExistingPassword ? 'Change Password' : 'Set Backup Password'}
              </h2>
              <p className="text-xs text-slate-500">
                {hasExistingPassword
                  ? `Passwords are hashed with per-account scrypt salts and never written to Google Drive. Minimum ${minPasswordLen} characters.`
                  : `Add a backup password (minimum ${minPasswordLen} characters) so you can also sign in with email & password when Google Sign-In is unavailable.`}
              </p>
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {hasExistingPassword && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="settings-current-password"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      id="settings-current-password"
                      type={showCurrentPassword ? 'text' : 'password'}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full pl-3 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword((v) => !v)}
                      aria-label={
                        showCurrentPassword
                          ? 'Hide current password'
                          : 'Show current password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showCurrentPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="settings-new-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="settings-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={minPasswordLen}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={`At least ${minPasswordLen} characters`}
                    className="w-full pl-3 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={
                      showNewPassword ? 'Hide new password' : 'Show new password'
                    }
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="settings-confirm-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Confirm New Password
                </label>
                <input
                  id="settings-confirm-password"
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={minPasswordLen}
                  maxLength={128}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {passwordError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {passwordError}
                </div>
              )}

              {passwordSuccess && (
                <div
                  role="status"
                  className="px-3.5 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{passwordSuccess}</span>
                </div>
              )}

              <div className="pt-1 flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingPassword}
                  className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {isSavingPassword
                    ? 'Updating Password...'
                    : hasExistingPassword
                      ? 'Update Password'
                      : 'Set Backup Password'}
                </button>
              </div>
            </form>
          </section>

          {/* Account Summary Card */}
          <section
            aria-labelledby="account-summary-heading"
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2
              id="account-summary-heading"
              className="text-sm font-semibold text-slate-900 flex items-center gap-2 pb-3 border-b border-slate-100"
            >
              {isOwner ? (
                <ShieldCheck className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              ) : (
                <Store className="w-4 h-4 text-emerald-600" aria-hidden="true" />
              )}
              Account & Access Summary
            </h2>

            <dl className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Account Role</dt>
                <dd className="font-semibold text-slate-900">
                  {categoryLabel}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Sign-In Method</dt>
                <dd className="font-medium text-slate-800">
                  {currentAccount.authProvider === 'google'
                    ? hasExistingPassword
                      ? 'Google + Backup Password'
                      : 'Google Sign-In'
                    : 'Email & Password'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Account Status</dt>
                <dd className="font-semibold text-emerald-700 capitalize">
                  {currentAccount.status}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Accounts/ Drive Archive</dt>
                <dd className="font-mono text-slate-700">
                  {currentAccount.driveSyncStatus === 'synced_drive'
                    ? 'Synced to Google Drive'
                    : 'Local Mirror (Accounts/)'}
                </dd>
              </div>
              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <dt className="text-slate-500">Assigned Store Bots</dt>
                <dd className="space-y-1">
                  {assignedStoreNames.length > 0 ? (
                    assignedStoreNames.map((label) => (
                      <div
                        key={label}
                        className="text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200/80 rounded-md px-2.5 py-1.5"
                      >
                        {label}
                      </div>
                    ))
                  ) : (
                    <span className="text-slate-500">No stores assigned</span>
                  )}
                </dd>
              </div>
            </dl>

            {isOwner && onOpenDriveAccounts && (
              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onOpenDriveAccounts}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                >
                  <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
                  {driveConnected
                    ? 'View Accounts/ Folder in Google Drive Cloud'
                    : 'Configure Google Drive Accounts/ Sync'}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
