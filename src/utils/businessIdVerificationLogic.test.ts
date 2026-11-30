import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isOfficialGovernmentHost,
  parseAndValidateBusinessRegistrationId,
} from './businessIdVerificationLogic.ts';

test('parseAndValidateBusinessRegistrationId accepts valid 13-digit OSS NIB, SIUP, 15/16-digit NPWP, and AHU formats', () => {
  const nibPrefixed = parseAndValidateBusinessRegistrationId('NIB-9120301849102');
  assert.equal(nibPrefixed.valid, true);
  assert.equal(nibPrefixed.documentType, 'NIB');
  assert.equal(nibPrefixed.normalizedId, 'NIB-9120301849102');

  const nibBare = parseAndValidateBusinessRegistrationId('0220102345678');
  assert.equal(nibBare.valid, true);
  assert.equal(nibBare.documentType, 'NIB');
  assert.equal(nibBare.digitsOnly, '0220102345678');

  const siup = parseAndValidateBusinessRegistrationId('503/0123/SIUP-K/2025');
  assert.equal(siup.valid, true);
  assert.equal(siup.documentType, 'SIUP');

  const siupShort = parseAndValidateBusinessRegistrationId('SIUP-503/2026-BDG');
  assert.equal(siupShort.valid, true);
  assert.equal(siupShort.documentType, 'SIUP');

  const npwp15 = parseAndValidateBusinessRegistrationId('01.234.567.8-901.000');
  assert.equal(npwp15.valid, true);
  assert.equal(npwp15.documentType, 'NPWP');

  const npwp16 = parseAndValidateBusinessRegistrationId('NPWP-3171041205920001');
  assert.equal(npwp16.valid, true);
  assert.equal(npwp16.documentType, 'NPWP');

  const ahu = parseAndValidateBusinessRegistrationId('AHU-0048291.AH.01.01.TAHUN 2024');
  assert.equal(ahu.valid, true);
  assert.equal(ahu.documentType, 'AHU');
});

test('parseAndValidateBusinessRegistrationId rejects fake placeholders, wrong NIB lengths, and garbage strings', () => {
  assert.equal(parseAndValidateBusinessRegistrationId('1234567890123').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('0000000000000').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('NIB-1111111111111').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('NIB-91203').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('TEST-12345').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('abcde').valid, false);
  assert.equal(parseAndValidateBusinessRegistrationId('').valid, false);
});

test('isOfficialGovernmentHost strictly allows HTTPS .go.id government domains only', () => {
  assert.equal(isOfficialGovernmentHost('https://oss.go.id/'), true);
  assert.equal(isOfficialGovernmentHost('https://ahu.go.id/pencarian/profil-pt'), true);
  assert.equal(isOfficialGovernmentHost('https://pse.komdigi.go.id/'), true);
  assert.equal(isOfficialGovernmentHost('https://www.insw.go.id/'), true);
  assert.equal(isOfficialGovernmentHost('http://oss.go.id/'), false);
  assert.equal(isOfficialGovernmentHost('https://oss.go.id.evil.com/'), false);
  assert.equal(isOfficialGovernmentHost('https://example.com/oss.go.id'), false);
  assert.equal(isOfficialGovernmentHost('javascript:alert(1)'), false);
});
