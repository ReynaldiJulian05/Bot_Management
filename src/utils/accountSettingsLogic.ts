import type { UserAccountProfile } from '../types';
import { isOwnerEmail, normalizeEmail } from './rbacLogic';

const EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const PHONE_PATTERN = /^[+\d][\d\s\-()]{5,34}$/;

export interface ProfileSettingsInput {
  displayName: string;
  email?: string;
  contactEmail?: string;
  whatsapp?: string;
  businessNote?: string;
  currentPasswordForEmailChange?: string;
}

export interface ValidatedProfileSettings {
  valid: boolean;
  error?: string;
  displayName?: string;
  nextEmail?: string;
  emailChanged?: boolean;
  contactEmail?: string;
  whatsapp?: string;
  businessNote?: string;
}

/**
 * Validates self-service profile updates for both Owner/Admin and Store Users.
 * Enforces strict sole-owner email invariants:
 * - Standard users can never change their email to reynaldijulian05@gmail.com.
 * - Owner primary login email remains locked to reynaldijulian05@gmail.com (secondary contactEmail is editable).
 */
export function validateProfileSettingsInput(
  input: ProfileSettingsInput,
  currentAccount: Pick<UserAccountProfile, 'email' | 'role' | 'authProvider' | 'hasPassword'>
): ValidatedProfileSettings {
  const displayName = (input.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 100) {
    return { valid: false, error: 'Display name must be between 2 and 100 characters.' };
  }

  const rawWhatsapp = (input.whatsapp ?? '').trim();
  if (rawWhatsapp && !PHONE_PATTERN.test(rawWhatsapp)) {
    return {
      valid: false,
      error: 'Enter a valid mobile / WhatsApp number (e.g., +62 812-3456-7890).',
    };
  }
  const whatsapp = rawWhatsapp.slice(0, 40) || undefined;

  const rawContactEmail = (input.contactEmail ?? '').trim();
  let contactEmail: string | undefined;
  if (rawContactEmail) {
    const normalizedContact = normalizeEmail(rawContactEmail);
    if (!EMAIL_PATTERN.test(normalizedContact) || normalizedContact.length > 160) {
      return { valid: false, error: 'Contact email address format is invalid.' };
    }
    contactEmail = normalizedContact;
  }

  const businessNote = (input.businessNote ?? '').trim().slice(0, 200) || undefined;

  // Handle primary login email changes
  const currentNormalizedEmail = normalizeEmail(currentAccount.email);
  const requestedEmail =
    typeof input.email === 'string' && input.email.trim().length > 0
      ? normalizeEmail(input.email)
      : currentNormalizedEmail;

  const emailChanged = requestedEmail !== currentNormalizedEmail;

  if (emailChanged) {
    if (!EMAIL_PATTERN.test(requestedEmail) || requestedEmail.length > 160) {
      return { valid: false, error: 'Please enter a valid email address.' };
    }
    if (currentAccount.role === 'owner' || isOwnerEmail(currentNormalizedEmail)) {
      return {
        valid: false,
        error:
          'Primary Owner/Admin login email is permanently locked to reynaldijulian05@gmail.com. Use Notification / Contact Email instead.',
      };
    }
    if (isOwnerEmail(requestedEmail)) {
      return {
        valid: false,
        error: 'reynaldijulian05@gmail.com is reserved exclusively for the Owner/Admin account.',
      };
    }
    if (currentAccount.authProvider === 'google') {
      return {
        valid: false,
        error:
          'Google Sign-In accounts use their Google email for login. You can update your Notification / Contact Email instead.',
      };
    }
    if (currentAccount.hasPassword && !(input.currentPasswordForEmailChange ?? '').length) {
      return {
        valid: false,
        error: 'Enter your current password to confirm changing your login email address.',
      };
    }
  }

  return {
    valid: true,
    displayName,
    nextEmail: requestedEmail,
    emailChanged,
    contactEmail,
    whatsapp,
    businessNote,
  };
}

export interface PasswordChangeInput {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ValidatedPasswordChange {
  valid: boolean;
  error?: string;
}

export function validatePasswordChangeInput(
  input: PasswordChangeInput,
  options: { isOwner: boolean; hasExistingPassword: boolean }
): ValidatedPasswordChange {
  const minLength = options.isOwner ? 10 : 8;
  const currentPassword = input.currentPassword ?? '';
  const newPassword = input.newPassword ?? '';
  const confirmPassword = input.confirmPassword ?? '';

  if (options.hasExistingPassword && currentPassword.length === 0) {
    return { valid: false, error: 'Current password is required to set a new password.' };
  }
  if (newPassword.length < minLength || newPassword.length > 128) {
    return {
      valid: false,
      error: `New password must be at least ${minLength} characters long.`,
    };
  }
  if (newPassword !== confirmPassword) {
    return { valid: false, error: 'New password and confirmation do not match.' };
  }
  if (options.hasExistingPassword && currentPassword === newPassword) {
    return {
      valid: false,
      error: 'New password must be different from your current password.',
    };
  }
  return { valid: true };
}
