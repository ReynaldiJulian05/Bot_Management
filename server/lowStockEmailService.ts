import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockDigestItemSummary,
  LowStockDigestTriggerSource,
} from '../src/types';
import {
  buildLowStockDigestEmailContent,
  validateDigestRecipientEmail,
} from '../src/utils/lowStockEmailDigest';

const NOTIFICATIONS_DIR = path.resolve(process.cwd(), 'data', 'notifications');
const DIGEST_LOG_FILE = path.join(NOTIFICATIONS_DIR, 'low-stock-digests.json');
const MAX_STORED_LOGS = 50;

interface LowStockDigestStatusResponse {
  providerMode: LowStockDigestDeliveryMode;
  providerLabel: string;
  fromEmail: string;
  logs: LowStockDigestDeliveryLog[];
}

function getProviderMeta(): {
  providerMode: LowStockDigestDeliveryMode;
  providerLabel: string;
  fromEmail: string;
  apiKey: string;
} {
  const apiKey = (process.env.RESEND_API_KEY ?? '').trim();
  const fromEmail =
    (process.env.NOTIFICATION_FROM_EMAIL ?? '').trim() ||
    'TSNChatbot Alerts <alerts@resend.dev>';

  if (apiKey) {
    return {
      providerMode: 'live_resend',
      providerLabel: 'Resend Transactional Email API',
      fromEmail,
      apiKey,
    };
  }

  return {
    providerMode: 'sandbox_outbox',
    providerLabel: 'Local Digest Outbox (Add RESEND_API_KEY for live email)',
    fromEmail,
    apiKey: '',
  };
}

async function readStoredDigestLogs(): Promise<LowStockDigestDeliveryLog[]> {
  try {
    const raw = await fs.readFile(DIGEST_LOG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LowStockDigestDeliveryLog[]) : [];
  } catch {
    return [];
  }
}

async function writeStoredDigestLogs(logs: LowStockDigestDeliveryLog[]): Promise<void> {
  await fs.mkdir(NOTIFICATIONS_DIR, { recursive: true });
  await fs.writeFile(
    DIGEST_LOG_FILE,
    JSON.stringify(logs.slice(0, MAX_STORED_LOGS), null, 2),
    'utf8'
  );
}

function sanitizeIncomingItems(rawItems: unknown): LowStockDigestItemSummary[] {
  if (!Array.isArray(rawItems)) return [];
  const cleaned: LowStockDigestItemSummary[] = [];

  for (const entry of rawItems.slice(0, 100)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const storeId = typeof obj.storeId === 'string' ? obj.storeId.trim().slice(0, 64) : '';
    const storeName = typeof obj.storeName === 'string' ? obj.storeName.trim().slice(0, 120) : '';
    const categoryName =
      typeof obj.categoryName === 'string' ? obj.categoryName.trim().slice(0, 120) : 'Catalog';
    const productId = typeof obj.productId === 'string' ? obj.productId.trim().slice(0, 80) : '';
    const productName =
      typeof obj.productName === 'string' ? obj.productName.trim().slice(0, 160) : '';
    const currentStock =
      typeof obj.currentStock === 'number' && Number.isFinite(obj.currentStock)
        ? Math.max(0, Math.floor(obj.currentStock))
        : 0;
    const threshold =
      typeof obj.threshold === 'number' && Number.isFinite(obj.threshold)
        ? Math.max(1, Math.floor(obj.threshold))
        : 5;

    if (!storeId || !productName) continue;

    const severity: LowStockDigestItemSummary['severity'] =
      currentStock <= 0
        ? 'out_of_stock'
        : currentStock <= Math.max(1, Math.floor(threshold / 2))
          ? 'critical'
          : 'low';

    cleaned.push({
      storeId,
      storeName: storeName || storeId,
      categoryName,
      productId: productId || productName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      productName,
      currentStock,
      threshold,
      severity,
    });
  }

  return cleaned;
}

export async function getLowStockDigestStatus(): Promise<LowStockDigestStatusResponse> {
  const provider = getProviderMeta();
  const logs = await readStoredDigestLogs();
  return {
    providerMode: provider.providerMode,
    providerLabel: provider.providerLabel,
    fromEmail: provider.fromEmail,
    logs,
  };
}

export async function dispatchLowStockDigestEmail(input: {
  recipientEmail: string;
  items: unknown;
  triggerSource?: LowStockDigestTriggerSource;
  storeFilterId?: string;
  includeOutOfStockOnly?: boolean;
}): Promise<{
  log: LowStockDigestDeliveryLog;
  providerMode: LowStockDigestDeliveryMode;
}> {
  const emailCheck = validateDigestRecipientEmail(input.recipientEmail);
  if (!emailCheck.valid) {
    const err = new Error(emailCheck.error || 'Invalid recipient email address.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const sanitizedItems = sanitizeIncomingItems(input.items);
  if (sanitizedItems.length === 0) {
    const err = new Error(
      'No low-stock items to include in the digest. All monitored inventory items are currently healthy.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const triggerSource: LowStockDigestTriggerSource =
    input.triggerSource === 'auto_stock_drop' ? 'auto_stock_drop' : 'manual_owner';

  const nowIso = new Date().toISOString();
  const digest = buildLowStockDigestEmailContent({
    recipientEmail: emailCheck.normalized,
    alerts: sanitizedItems,
    storeFilterId: typeof input.storeFilterId === 'string' ? input.storeFilterId : 'all',
    includeOutOfStockOnly: Boolean(input.includeOutOfStockOnly),
    triggerSource,
    generatedAtIso: nowIso,
  });

  if (digest.alertCount === 0) {
    const err = new Error(
      'No low-stock items match your active store or severity digest filter.'
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const provider = getProviderMeta();
  const logId = `dig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  let status: 'sent' | 'failed' = 'sent';
  let providerMessageId: string | undefined;
  let errorDetail: string | undefined;

  if (provider.providerMode === 'live_resend') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const upstream = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: provider.fromEmail,
          to: [digest.recipientEmail],
          subject: digest.subject,
          html: digest.htmlBody,
          text: digest.textBody,
        }),
        signal: controller.signal,
      });

      const body = (await upstream.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };

      if (upstream.ok) {
        providerMessageId = typeof body.id === 'string' ? body.id : undefined;
      } else {
        status = 'failed';
        errorDetail =
          typeof body.message === 'string' && body.message.trim()
            ? `Email provider HTTP ${upstream.status}: ${body.message.slice(0, 180)}`
            : `Email provider returned HTTP ${upstream.status}.`;
      }
    } catch (error) {
      status = 'failed';
      errorDetail =
        error instanceof Error ? error.message : 'Outbound email request timed out.';
    } finally {
      clearTimeout(timeout);
    }
  } else {
    providerMessageId = `outbox_${logId}`;
  }

  const logEntry: LowStockDigestDeliveryLog = {
    id: logId,
    sentAt: nowIso,
    recipientEmail: digest.recipientEmail,
    subject: digest.subject,
    triggerSource,
    deliveryMode: provider.providerMode,
    status,
    alertCount: digest.alertCount,
    outOfStockCount: digest.outOfStockCount,
    criticalCount: digest.criticalCount,
    affectedStores: digest.affectedStores,
    items: digest.items,
    textPreview: digest.textBody,
    providerMessageId,
    errorDetail,
  };

  const existing = await readStoredDigestLogs();
  await writeStoredDigestLogs([logEntry, ...existing]);

  return {
    log: logEntry,
    providerMode: provider.providerMode,
  };
}
