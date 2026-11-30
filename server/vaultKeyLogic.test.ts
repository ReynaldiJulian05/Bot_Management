import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnvTokenVaultKey } from './vaultKeyLogic';

test('parseEnvTokenVaultKey decodes 64-char hex keys directly into 32 bytes', () => {
  const hex64 = 'a1'.repeat(32);
  const parsed = parseEnvTokenVaultKey(hex64);
  assert.ok(parsed);
  assert.equal(parsed.mode, 'hex64');
  assert.equal(parsed.key.length, 32);
  assert.equal(parsed.key.toString('hex'), hex64);
});

test('parseEnvTokenVaultKey derives a stable 32-byte AES key from 32-char Render-style secrets', () => {
  const secret32 = '0123456789abcdef0123456789abcdef';
  const first = parseEnvTokenVaultKey(secret32);
  const second = parseEnvTokenVaultKey(`  ${secret32}  `);

  assert.ok(first);
  assert.ok(second);
  assert.equal(first.mode, 'derived_sha256');
  assert.equal(first.key.length, 32);
  assert.deepEqual(first.key, second.key);
});

test('parseEnvTokenVaultKey rejects empty or short secrets under 32 characters', () => {
  assert.equal(parseEnvTokenVaultKey(undefined), null);
  assert.equal(parseEnvTokenVaultKey(''), null);
  assert.equal(parseEnvTokenVaultKey('   '), null);
  assert.equal(parseEnvTokenVaultKey('short-secret-12345'), null);
});
