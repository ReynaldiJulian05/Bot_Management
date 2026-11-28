import type {
  DiscordWebhookEndpoint,
  WebhookEventLogEntry,
  WebhookEventType,
} from '../types';

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordWebhookPayload {
  username: string;
  content?: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: DiscordEmbedField[];
    footer: { text: string };
    timestamp: string;
  }>;
}

export const WEBHOOK_EVENT_META: Record<
  WebhookEventType,
  { label: string; description: string; embedColor: number }
> = {
  new_order: {
    label: 'New Order',
    description: 'Fires when a customer completes checkout via the store bot.',
    embedColor: 0x4f46e5,
  },
  low_stock: {
    label: 'Low-Stock Alert',
    description: 'Fires when product stock falls below the store POS threshold.',
    embedColor: 0xd97706,
  },
  bot_status: {
    label: 'Bot Status Change',
    description: 'Fires when a store bot transitions operational status in Main Station.',
    embedColor: 0x0d9488,
  },
  payment_dispute: {
    label: 'Payment Dispute',
    description: 'Fires when a customer submits an error report or transaction journal.',
    embedColor: 0xe11d48,
  },
  test_ping: {
    label: 'Test Ping',
    description: 'Manual connectivity check sent from the Main Station webhook console.',
    embedColor: 0x334155,
  },
};

export const SUBSCRIBABLE_WEBHOOK_EVENTS: WebhookEventType[] = [
  'new_order',
  'low_stock',
  'bot_status',
  'payment_dispute',
];

const ALLOWED_DISCORD_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

// Discord snowflake (17-22 digits) + alphanumeric/dash/underscore token (20-128 chars)
const DISCORD_WEBHOOK_PATH_REGEX =
  /^\/api(?:\/v\d{1,2})?\/webhooks\/(\d{17,22})\/([A-Za-z0-9_-]{20,128})$/;

/**
 * Strictly validates that a user-provided webhook URL points exclusively to an
 * official HTTPS Discord Webhook endpoint (blocks SSRF, non-HTTPS, custom ports,
 * embedded credentials, and non-Discord hosts).
 */
export function validateDiscordWebhookUrl(
  rawUrl: string
):
  | { valid: true; normalizedUrl: string; maskedUrl: string; webhookId: string }
  | { valid: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Discord Webhook URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'Enter a valid HTTPS URL (e.g., https://discord.com/api/webhooks/123456789012345678/...).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'Only HTTPS Discord webhook URLs are permitted.',
    };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return {
      valid: false,
      error: 'Webhook URLs cannot include custom ports or embedded credentials.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_DISCORD_HOSTS.has(host)) {
    return {
      valid: false,
      error: 'Webhook host must be an official Discord endpoint (discord.com or discordapp.com).',
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const match = DISCORD_WEBHOOK_PATH_REGEX.exec(cleanPath);
  if (!match) {
    return {
      valid: false,
      error:
        'URL path must match https://discord.com/api/webhooks/<webhook_id>/<webhook_token>.',
    };
  }

  const [, webhookId, token] = match;
  const normalizedUrl = `https://${host}/api/webhooks/${webhookId}/${token}`;
  const maskedUrl = maskDiscordWebhookUrl(normalizedUrl);

  return { valid: true, normalizedUrl, maskedUrl, webhookId };
}

/**
 * Masks the secret token portion of a Discord Webhook URL for safe UI display and logging.
 */
export function maskDiscordWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const match = DISCORD_WEBHOOK_PATH_REGEX.exec(parsed.pathname.replace(/\/+$/, ''));
    if (!match) return 'https://discord.com/api/webhooks/••••';
    const [, webhookId, token] = match;
    const shortId =
      webhookId.length > 8
        ? `${webhookId.slice(0, 4)}...${webhookId.slice(-4)}`
        : webhookId;
    const tail = token.slice(-4);
    return `https://${parsed.hostname}/api/webhooks/${shortId}/••••${tail}`;
  } catch {
    return 'https://discord.com/api/webhooks/••••';
  }
}

export function buildDiscordEmbedPayload(params: {
  storeId: string;
  storeName: string;
  eventType: WebhookEventType;
  summary: string;
  details?: Record<string, string | number>;
  timestampIso?: string;
}): DiscordWebhookPayload {
  const meta = WEBHOOK_EVENT_META[params.eventType];
  const timestamp = params.timestampIso ?? new Date().toISOString();

  const fields: DiscordEmbedField[] = [
    { name: 'Store Tenant', value: `${params.storeName} (${params.storeId})`, inline: true },
    { name: 'Event Type', value: meta.label, inline: true },
  ];

  if (params.details) {
    for (const [key, val] of Object.entries(params.details)) {
      fields.push({
        name: key.slice(0, 80),
        value: String(val).slice(0, 240),
        inline: true,
      });
    }
  }

  return {
    username: 'TSNChatbot Dispatch',
    embeds: [
      {
        title: `[${params.storeId.toUpperCase()}] ${meta.label} — ${params.storeName}`,
        description: params.summary.slice(0, 1000),
        color: meta.embedColor,
        fields: fields.slice(0, 8),
        footer: { text: 'TSNChatbot Multi-Tenant Notification Service' },
        timestamp,
      },
    ],
  };
}

export function matchWebhooksForEvent(
  webhooks: DiscordWebhookEndpoint[],
  storeId: string,
  eventType: WebhookEventType
): DiscordWebhookEndpoint[] {
  return webhooks.filter(
    (hook) =>
      hook.enabled &&
      hook.storeId === storeId &&
      (eventType === 'test_ping' || hook.events.includes(eventType))
  );
}

export function filterWebhookLogsByStore(
  logs: WebhookEventLogEntry[],
  storeId: string
): WebhookEventLogEntry[] {
  if (storeId === 'all') return logs;
  return logs.filter((entry) => entry.storeId === storeId);
}

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
]);

/**
 * Strips sensitive authentication/cookie headers before surfacing raw HTTP
 * request/response headers inside the Webhook Debugger UI.
 */
export function sanitizeHeadersForDebugger(
  rawHeaders: Record<string, string> | undefined | null
): Record<string, string> {
  if (!rawHeaders || typeof rawHeaders !== 'object') return {};
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    const normalizedKey = key.trim();
    if (!normalizedKey) continue;
    if (SENSITIVE_HEADER_KEYS.has(normalizedKey.toLowerCase())) {
      cleaned[normalizedKey] = '[REDACTED]';
      continue;
    }
    cleaned[normalizedKey] = String(value).slice(0, 300);
  }
  return cleaned;
}

/**
 * Produces a complete, structured raw JSON inspection object containing request
 * headers/body and response headers/body for a webhook log entry.
 */
export function buildWebhookDebuggerBundle(entry: WebhookEventLogEntry): {
  request: {
    method: string;
    targetUrl: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  };
  response: {
    httpStatus: number;
    status: 'delivered' | 'failed';
    latencyMs: number;
    headers: Record<string, string>;
    body: unknown;
    errorDetail?: string;
  };
  meta: {
    logId: string;
    webhookId: string;
    storeId: string;
    eventType: WebhookEventType;
    deliveryMode: string;
    triggeredAt: string;
    attemptNumber: number;
    retriggeredFromLogId?: string;
  };
} {
  const defaultRequestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'TSNChatbot-WebhookDispatcher/1.0',
    'X-TSN-Store-Id': entry.storeId,
    'X-TSN-Event-Type': entry.eventType,
    'X-TSN-Delivery-Mode': entry.deliveryMode,
  };

  const defaultResponseHeaders: Record<string, string> =
    entry.status === 'delivered'
      ? {
          'content-type': 'application/json',
          'x-ratelimit-remaining': '4',
          'x-ratelimit-reset-after': '1.000',
        }
      : {
          'content-type': 'application/json',
          'retry-after': '2',
        };

  return {
    request: {
      method: entry.requestMethod ?? 'POST',
      targetUrl: entry.targetUrlMasked ?? 'https://discord.com/api/webhooks/••••',
      headers: sanitizeHeadersForDebugger(entry.requestHeaders ?? defaultRequestHeaders),
      body: entry.payloadPreview ?? {},
    },
    response: {
      httpStatus: entry.httpStatus,
      status: entry.status,
      latencyMs: entry.latencyMs,
      headers: sanitizeHeadersForDebugger(entry.responseHeaders ?? defaultResponseHeaders),
      body:
        entry.responseBody !== undefined
          ? entry.responseBody
          : entry.status === 'delivered'
            ? { message: '204 No Content (Discord Webhook accepted payload)' }
            : { message: entry.errorDetail ?? 'Webhook delivery failed' },
      ...(entry.errorDetail ? { errorDetail: entry.errorDetail } : {}),
    },
    meta: {
      logId: entry.id,
      webhookId: entry.webhookId,
      storeId: entry.storeId,
      eventType: entry.eventType,
      deliveryMode: entry.deliveryMode,
      triggeredAt: entry.triggeredAt,
      attemptNumber: entry.attemptNumber ?? 1,
      ...(entry.retriggeredFromLogId
        ? { retriggeredFromLogId: entry.retriggeredFromLogId }
        : {}),
    },
  };
}

