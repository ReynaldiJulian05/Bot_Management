import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePasswordChangeInput,
  validateProfileSettingsInput,
} from './accountSettingsLogic';
import { OWNER_ADMIN_EMAIL } from './rbacLogic';

test('validateProfileSettingsInput allows Store User to update displayName, mobile number, and login email with current password', () => {
  const res = validateProfileSettingsInput(
    {
      displayName: 'Siti Rahma',
      email: 'siti.new@toko.id',
      whatsapp: '+62 812-9988-7766',
      contactEmail: 'siti.alerts@toko.id',
      businessNote: 'Lead Stock Admin',
      currentPasswordForEmailChange: 'StoreUser2026!',
    },
    {
      email: 'siti.old@toko.id',
      role: 'user',
      authProvider: 'password',
      hasPassword: true,
    }
  );
  assert.equal(res.valid, true);
  assert.equal(res.emailChanged, true);
  assert.equal(res.nextEmail, 'siti.new@toko.id');
  assert.equal(res.whatsapp, '+62 812-9988-7766');
  assert.equal(res.contactEmail, 'siti.alerts@toko.id');
});

test('validateProfileSettingsInput blocks Store User from changing email to reserved Owner email', () => {
  const res = validateProfileSettingsInput(
    {
      displayName: 'Mallory',
      email: OWNER_ADMIN_EMAIL,
      currentPasswordForEmailChange: 'SomePass123!',
    },
    {
      email: 'mallory@store.id',
      role: 'user',
      authProvider: 'password',
      hasPassword: true,
    }
  );
  assert.equal(res.valid, false);
  assert.match(res.error ?? '', /reserved exclusively/i);
});

test('validateProfileSettingsInput locks Owner primary login email while allowing Owner mobile number and secondary contact email', () => {
  const blockedPrimary = validateProfileSettingsInput(
    {
      displayName: 'Reynaldi Julian',
      email: 'other@gmail.com',
    },
    {
      email: OWNER_ADMIN_EMAIL,
      role: 'owner',
      authProvider: 'google',
      hasPassword: false,
    }
  );
  assert.equal(blockedPrimary.valid, false);

  const allowedContact = validateProfileSettingsInput(
    {
      displayName: 'Reynaldi Julian',
      email: OWNER_ADMIN_EMAIL,
      whatsapp: '+62 811-2233-4455',
      contactEmail: 'ops@tsnchatbot.id',
      businessNote: 'Main Owner',
    },
    {
      email: OWNER_ADMIN_EMAIL,
      role: 'owner',
      authProvider: 'google',
      hasPassword: false,
    }
  );
  assert.equal(allowedContact.valid, true);
  assert.equal(allowedContact.emailChanged, false);
  assert.equal(allowedContact.whatsapp, '+62 811-2233-4455');
  assert.equal(allowedContact.contactEmail, 'ops@tsnchatbot.id');
});

test('validatePasswordChangeInput enforces current password, length, confirmation, and non-reuse', () => {
  const missingCurrent = validatePasswordChangeInput(
    { currentPassword: '', newPassword: 'NewPassword2026!', confirmPassword: 'NewPassword2026!' },
    { isOwner: false, hasExistingPassword: true }
  );
  assert.equal(missingCurrent.valid, false);

  const mismatch = validatePasswordChangeInput(
    { currentPassword: 'OldPassword1!', newPassword: 'NewPassword2026!', confirmPassword: 'Different2026!' },
    { isOwner: false, hasExistingPassword: true }
  );
  assert.equal(mismatch.valid, false);

  const ownerTooShort = validatePasswordChangeInput(
    { currentPassword: '', newPassword: 'short888', confirmPassword: 'short888' },
    { isOwner: true, hasExistingPassword: false }
  );
  assert.equal(ownerTooShort.valid, false);

  const validFirstOwner = validatePasswordChangeInput(
    { currentPassword: '', newPassword: 'OwnerSecure2026!', confirmPassword: 'OwnerSecure2026!' },
    { isOwner: true, hasExistingPassword: false }
  );
  assert.equal(validFirstOwner.valid, true);
});
