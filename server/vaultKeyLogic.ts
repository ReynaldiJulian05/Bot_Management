import crypto from 'node:crypto';

const HEX_64_PATTERN = /^[0-9a-fA-F]{64}$/;
export const MIN_ENV_VAULT_SECRET_LENGTH = 32;

export interface ParsedEnvVaultKey {
  key: Buffer;
  mode: 'hex64' | 'derived_sha256';
}

/**
 * Parses TOKEN_ENCRYPTION_KEY from process.env into a 32-byte AES-256-GCM key.
 * - 64 hex chars: decoded directly into 32 raw bytes (backward compatible).
 * - 32+ arbitrary chars (e.g. Render.com auto-generated 32-char secrets):
 *   deterministically derived into 32 bytes via SHA-256.
 * - Blank or shorter than 32 chars: rejected (returns null).
 */
export function parseEnvTokenVaultKey(rawEnv: string | undefined): ParsedEnvVaultKey | null {
  const trimmed = (rawEnv ?? '').trim();
  if (!trimmed) return null;

  if (HEX_64_PATTERN.test(trimmed)) {
    return {
      key: Buffer.from(trimmed, 'hex'),
      mode: 'hex64',
    };
  }

  if (trimmed.length >= MIN_ENV_VAULT_SECRET_LENGTH) {
    return {
      key: crypto.createHash('sha256').update(trimmed, 'utf8').digest(),
      mode: 'derived_sha256',
    };
  }

  return null;
}
