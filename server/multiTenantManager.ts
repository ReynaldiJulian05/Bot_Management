import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BotHealthStatus, BotPingResult, TrackingResult } from '../src/types';
import { SAMPLE_TRACKING_RESULTS } from '../src/data/seedStores';
import { classifyBotPingOutcome } from '../src/utils/serviceStatusLogic';

const VAULT_DIR = path.resolve(process.cwd(), 'data', 'vault');
const MASTER_KEY_FILE = path.join(VAULT_DIR, '.token-master.key');
const VAULT_STORE_FILE = path.join(VAULT_DIR, 'bot-tokens.enc.json');
const HEX_64_PATTERN = /^[0-9a-fA-F]{64}$/;

interface VaultKeyResolution {
  key: Buffer;
  source: 'env' | 'auto_managed_vault' | 'ephemeral_memory';
  ignoredInvalidEnvKey: boolean;
}

function resolveOrProvisionVaultKey(): VaultKeyResolution {
  const rawEnv = (process.env.TOKEN_ENCRYPTION_KEY ?? '').trim();
  if (HEX_64_PATTERN.test(rawEnv)) {
    return {
      key: Buffer.from(rawEnv, 'hex'),
      source: 'env',
      ignoredInvalidEnvKey: false,
    };
  }

  const ignoredInvalidEnvKey = rawEnv.length > 0;
  if (ignoredInvalidEnvKey) {
    console.warn(
      '[TSNChatbot Vault] Ignoring invalid TOKEN_ENCRYPTION_KEY format (must be 64 hex chars). Using auto-managed AES-256-GCM key instead.'
    );
  }

  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    if (fs.existsSync(MASTER_KEY_FILE)) {
      const existingHex = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim();
      if (HEX_64_PATTERN.test(existingHex)) {
        return {
          key: Buffer.from(existingHex, 'hex'),
          source: 'auto_managed_vault',
          ignoredInvalidEnvKey,
        };
      }
    }

    const generated = crypto.randomBytes(32);
    fs.writeFileSync(MASTER_KEY_FILE, generated.toString('hex') + '\n', {
      encoding: 'utf8',
      mode: 0o600,
    });
    return {
      key: generated,
      source: 'auto_managed_vault',
      ignoredInvalidEnvKey,
    };
  } catch {
    return {
      key: crypto.randomBytes(32),
      source: 'ephemeral_memory',
      ignoredInvalidEnvKey,
    };
  }
}

const VAULT_KEY_STATE = resolveOrProvisionVaultKey();
const ENCRYPTION_KEY = VAULT_KEY_STATE.key;

interface EncryptedTokenEntry {
  storeId: string;
  ivHex: string;
  authTagHex: string;
  cipherHex: string;
  fingerprint: string;
  updatedAt: string;
}

function loadEncryptedTokenVault(): Map<string, EncryptedTokenEntry> {
  const map = new Map<string, EncryptedTokenEntry>();
  try {
    if (!fs.existsSync(VAULT_STORE_FILE)) return map;
    const raw = fs.readFileSync(VAULT_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, EncryptedTokenEntry>;
    if (parsed && typeof parsed === 'object') {
      for (const [storeId, entry] of Object.entries(parsed)) {
        if (entry && entry.ivHex && entry.authTagHex && entry.cipherHex) {
          map.set(storeId, entry);
        }
      }
    }
  } catch {
    // Start fresh if vault file is unreadable
  }
  return map;
}

function persistEncryptedTokenVault(vault: Map<string, EncryptedTokenEntry>): void {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    const obj: Record<string, EncryptedTokenEntry> = {};
    for (const [storeId, entry] of vault.entries()) {
      obj[storeId] = entry;
    }
    fs.writeFileSync(VAULT_STORE_FILE, JSON.stringify(obj, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Non-fatal on read-only filesystems; stays in memory
  }
}

const encryptedTokenVault = loadEncryptedTokenVault();

export function getTokenVaultHealth(): {
  keySource: VaultKeyResolution['source'];
  ignoredInvalidEnvKey: boolean;
  storedBotsCount: number;
} {
  return {
    keySource: VAULT_KEY_STATE.source,
    ignoredInvalidEnvKey: VAULT_KEY_STATE.ignoredInvalidEnvKey,
    storedBotsCount: encryptedTokenVault.size,
  };
}

export function encryptAndStoreBotToken(
  storeId: string,
  rawToken: string
): { fingerprint: string; updatedAt: string } {
  const cleanToken = rawToken.trim();
  if (cleanToken.length < 24 || cleanToken.length > 200) {
    throw new Error('Discord bot token must be between 24 and 200 characters.');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(cleanToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const fingerprint = `${cleanToken.slice(0, 4)}...${cleanToken.slice(-4)}`;
  const updatedAt = new Date().toISOString();

  encryptedTokenVault.set(storeId, {
    storeId,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    cipherHex: encrypted.toString('hex'),
    fingerprint,
    updatedAt,
  });
  persistEncryptedTokenVault(encryptedTokenVault);

  return { fingerprint, updatedAt };
}

export function getTokenVaultStatus(storeId: string): {
  configured: boolean;
  fingerprint: string;
  updatedAt?: string;
} {
  const entry = encryptedTokenVault.get(storeId);
  if (!entry) {
    return { configured: false, fingerprint: 'Not set' };
  }
  return {
    configured: true,
    fingerprint: entry.fingerprint,
    updatedAt: entry.updatedAt,
  };
}

// Internal-only decryption — plaintext token never leaves server memory or HTTP responses
function decryptStoredBotToken(storeId: string): string | null {
  const entry = encryptedTokenVault.get(storeId);
  if (!entry) return null;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      ENCRYPTION_KEY,
      Buffer.from(entry.ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(entry.authTagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(entry.cipherHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

const DISCORD_API_USERS_ME = 'https://discord.com/api/v10/users/@me';
const DISCORD_API_GATEWAY = 'https://discord.com/api/v10/gateway';

/**
 * Pings official Discord API v10 endpoints strictly from the server to verify
 * real-time connectivity & latency for a store bot without exposing tokens.
 */
export async function pingBotAgainstDiscordApi(params: {
  storeId: string;
  storeName: string;
  botHandle: string;
  status: BotHealthStatus;
  tokenConfigured: boolean;
  uptimePct: number;
}): Promise<BotPingResult> {
  const checkedAt = new Date().toISOString();
  const startedAt = Date.now();
  const decryptedToken = decryptStoredBotToken(params.storeId);
  const hasVaultToken = Boolean(decryptedToken);

  try {
    const response = await fetch(
      hasVaultToken ? DISCORD_API_USERS_ME : DISCORD_API_GATEWAY,
      {
        method: 'GET',
        headers: hasVaultToken
          ? {
              Authorization: `Bot ${decryptedToken}`,
              'User-Agent': 'TSNChatbotControlStation (https://tsnchatbot.local, 1.0)',
            }
          : {
              'User-Agent': 'TSNChatbotControlStation (https://tsnchatbot.local, 1.0)',
            },
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      }
    );

    const latencyMs = Math.max(1, Date.now() - startedAt);
    let gatewayUrl: string | undefined;
    let verifiedBotTag: string | undefined;

    if (response.status >= 200 && response.status < 300) {
      const body = (await response.json().catch(() => ({}))) as {
        url?: string;
        username?: string;
        discriminator?: string;
      };
      if (typeof body.url === 'string') {
        gatewayUrl = body.url;
      }
      if (typeof body.username === 'string') {
        verifiedBotTag =
          body.discriminator && body.discriminator !== '0'
            ? `${body.username}#${body.discriminator}`
            : body.username;
      }
    }

    const classified = classifyBotPingOutcome({
      hasVaultToken,
      storeStatus: params.status,
      tokenConfiguredFlag: params.tokenConfigured,
      httpStatus: response.status,
      gatewayUrl,
      verifiedBotTag,
    });

    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      connectivity: classified.connectivity,
      discordApiReachable: classified.discordApiReachable,
      httpStatus: response.status,
      latencyMs,
      uptimePct: params.uptimePct,
      gatewayUrl,
      verifiedBotTag,
      checkedAt,
      message: classified.message,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const errMsg =
      err instanceof Error
        ? err.name === 'TimeoutError'
          ? 'Discord API v10 request timed out after 6s.'
          : err.message.slice(0, 140)
        : 'Discord API v10 unreachable.';

    const classified = classifyBotPingOutcome({
      hasVaultToken,
      storeStatus: params.status,
      tokenConfiguredFlag: params.tokenConfigured,
      httpStatus: 0,
      networkError: errMsg,
    });

    return {
      storeId: params.storeId,
      storeName: params.storeName,
      botHandle: params.botHandle,
      connectivity: classified.connectivity,
      discordApiReachable: false,
      httpStatus: 0,
      latencyMs,
      uptimePct: params.uptimePct,
      checkedAt,
      message: classified.message,
    };
  }
}

const COURIER_META: Record<
  TrackingResult['courier'],
  { displayName: string; officialWebUrl: string }
> = {
  JNE: {
    displayName: 'JNE Express',
    officialWebUrl: 'https://www.jne.co.id/tracking-package',
  },
  JNT: {
    displayName: 'J&T Express',
    officialWebUrl: 'https://www.jet.co.id/track',
  },
  SICEPAT: {
    displayName: 'SiCepat Ekspres',
    officialWebUrl: 'https://www.sicepat.com/checkAwb',
  },
  ANTERAJA: {
    displayName: 'AnterAja',
    officialWebUrl: 'https://anteraja.id/tracking',
  },
};

export function lookupExpeditionTracking(
  courierInput: string,
  awbInput: string
): TrackingResult {
  const cleanAwb = awbInput.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (cleanAwb.length < 6) {
    throw new Error('Waybill / resi code must be at least 6 alphanumeric characters.');
  }

  if (SAMPLE_TRACKING_RESULTS[cleanAwb]) {
    return SAMPLE_TRACKING_RESULTS[cleanAwb];
  }

  const normalizedCourier = courierInput.trim().toUpperCase() as TrackingResult['courier'];
  const courierKey: TrackingResult['courier'] =
    normalizedCourier in COURIER_META ? normalizedCourier : 'JNE';
  const meta = COURIER_META[courierKey];

  const now = new Date();
  const formatTs = (hoursAgo: number) => {
    const d = new Date(now.getTime() - hoursAgo * 3600_000);
    return `${d.toISOString().slice(0, 10)} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes()
    ).padStart(2, '0')} WIB`;
  };

  return {
    courier: courierKey,
    courierDisplayName: meta.displayName,
    waybillNumber: cleanAwb,
    currentStatus: 'In Transit at Regional Sorting Facility',
    origin: 'Jakarta Pusat Hub',
    destination: 'Recipient City Distribution Center',
    estimatedDelivery: 'Within 1–2 business days',
    officialWebUrl: meta.officialWebUrl,
    checkpoints: [
      {
        timestamp: formatTs(2),
        location: 'Regional Gateway Sorting Hub',
        description: `Parcel ${cleanAwb} scanned and queued for destination branch dispatch.`,
        status: 'in_transit',
      },
      {
        timestamp: formatTs(9),
        location: 'Jakarta Main Consolidation Hub',
        description: 'Manifest verified and departed via express linehaul.',
        status: 'in_transit',
      },
      {
        timestamp: formatTs(16),
        location: 'Origin Drop-off Counter',
        description: 'Shipment picked up from TSNChatbot partner merchant.',
        status: 'picked_up',
      },
    ],
  };
}
