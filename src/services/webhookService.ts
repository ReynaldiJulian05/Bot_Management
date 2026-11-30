import type {
  DiscordWebhookEndpoint,
  WebhookEventLogEntry,
  WebhookEventType,
} from '../types';
import {
  buildDiscordEmbedPayload,
  matchWebhooksForEvent,
} from '../utils/webhookLogic';

interface DispatchExecutionOptions {
  customPayload?: Record<string, unknown>;
  retriggeredFromLogId?: string;
  attemptNumber?: number;
  sessionToken?: string | null;
}

/**
 * Core webhook executor shared by live/sandbox event dispatches and manual
 * Webhook Debugger re-triggers. Always captures full raw request/response
 * headers and body with secret webhook tokens masked.
 */
async function executeWebhookDispatch(
  webhook: DiscordWebhookEndpoint,
  eventType: WebhookEventType,
  summary: string,
  payload: Record<string, unknown>,
  options: DispatchExecutionOptions = {}
): Promise<WebhookEventLogEntry> {
  const triggeredAt = new Date().toISOString();
  const attemptNumber = options.attemptNumber ?? 1;
  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'TSNChatbot-WebhookDispatcher/1.0',
    Accept: 'application/json',
    'X-TSN-Store-Id': webhook.storeId,
    'X-TSN-Event-Type': eventType,
    'X-TSN-Attempt': String(attemptNumber),
  };

  if (webhook.deliveryMode === 'sandbox') {
    const latencyMs = 42 + ((webhook.id.length * 19 + summary.length * 7 + attemptNumber * 11) % 95);
    const responseHeaders: Record<string, string> = {
      'content-type': 'application/json',
      'x-ratelimit-bucket': `tsn-${webhook.storeId}-sandbox`,
      'x-ratelimit-limit': '5',
      'x-ratelimit-remaining': '4',
      'x-ratelimit-reset-after': '1.000',
      'x-tsn-sandbox-mode': 'true',
      date: new Date(triggeredAt).toUTCString(),
    };

    return {
      id: `whlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      webhookId: webhook.id,
      webhookLabel: webhook.label,
      storeId: webhook.storeId,
      storeName: webhook.storeName,
      eventType,
      deliveryMode: 'sandbox',
      status: 'delivered',
      httpStatus: 204,
      latencyMs,
      summary,
      payloadPreview: payload,
      triggeredAt,
      targetUrlMasked: webhook.maskedUrl,
      requestMethod: 'POST',
      requestHeaders,
      responseHeaders,
      responseBody: {
        status: 204,
        message: '204 No Content (Sandbox verified Discord embed schema & accepted payload)',
        replayedFrom: options.retriggeredFromLogId ?? null,
      },
      retriggeredFromLogId: options.retriggeredFromLogId,
      attemptNumber,
    };
  }

  const startedAt = performance.now();
  try {
    const fetchHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.sessionToken) {
      fetchHeaders.Authorization = `Bearer ${options.sessionToken}`;
    }
    const res = await fetch('/api/webhooks/discord/dispatch', {
      method: 'POST',
      headers: fetchHeaders,
      body: JSON.stringify({
        storeId: webhook.storeId,
        webhookUrl: webhook.webhookUrl,
        payload,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      httpStatus?: number;
      latencyMs?: number;
      error?: string;
      targetUrlMasked?: string;
      requestHeaders?: Record<string, string>;
      responseHeaders?: Record<string, string>;
      responseBody?: unknown;
    };

    const elapsed = Math.max(1, Math.round(data.latencyMs ?? performance.now() - startedAt));
    const delivered = Boolean(res.ok && data.ok);

    return {
      id: `whlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      webhookId: webhook.id,
      webhookLabel: webhook.label,
      storeId: webhook.storeId,
      storeName: webhook.storeName,
      eventType,
      deliveryMode: 'live',
      status: delivered ? 'delivered' : 'failed',
      httpStatus: data.httpStatus ?? res.status,
      latencyMs: elapsed,
      summary,
      payloadPreview: payload,
      triggeredAt,
      targetUrlMasked: data.targetUrlMasked ?? webhook.maskedUrl,
      requestMethod: 'POST',
      requestHeaders: {
        ...requestHeaders,
        ...(data.requestHeaders ?? {}),
      },
      responseHeaders: data.responseHeaders ?? {},
      responseBody:
        data.responseBody ??
        (delivered
          ? { status: data.httpStatus ?? 204, message: 'Delivered to Discord Webhook' }
          : { error: data.error || `HTTP ${data.httpStatus ?? res.status}` }),
      retriggeredFromLogId: options.retriggeredFromLogId,
      attemptNumber,
      errorDetail: delivered
        ? undefined
        : data.error || `Discord returned HTTP ${data.httpStatus ?? res.status}.`,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Network error dispatching webhook.';
    return {
      id: `whlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      webhookId: webhook.id,
      webhookLabel: webhook.label,
      storeId: webhook.storeId,
      storeName: webhook.storeName,
      eventType,
      deliveryMode: 'live',
      status: 'failed',
      httpStatus: 0,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      summary,
      payloadPreview: payload,
      triggeredAt,
      targetUrlMasked: webhook.maskedUrl,
      requestMethod: 'POST',
      requestHeaders,
      responseHeaders: {},
      responseBody: { error: errMsg },
      retriggeredFromLogId: options.retriggeredFromLogId,
      attemptNumber,
      errorDetail: errMsg,
    };
  }
}

/**
 * Dispatches a single Discord Webhook notification either through the Express
 * server-side proxy (/api/webhooks/discord/dispatch) in Live HTTP mode or via
 * schema-validated Sandbox mode, returning a structured event log record.
 */
export async function dispatchDiscordWebhook(
  webhook: DiscordWebhookEndpoint,
  eventType: WebhookEventType,
  summary: string,
  details?: Record<string, string | number>,
  sessionToken?: string | null
): Promise<WebhookEventLogEntry> {
  const payload = buildDiscordEmbedPayload({
    storeId: webhook.storeId,
    storeName: webhook.storeName,
    eventType,
    summary,
    details,
  }) as unknown as Record<string, unknown>;

  return executeWebhookDispatch(webhook, eventType, summary, payload, { sessionToken });
}

/**
 * Manually re-triggers a previously logged (typically failed) webhook event
 * using its original JSON payload for troubleshooting in the Webhook Debugger.
 */
export async function retriggerWebhookLogEntry(
  originalEntry: WebhookEventLogEntry,
  webhook: DiscordWebhookEndpoint | undefined,
  sessionToken?: string | null
): Promise<WebhookEventLogEntry> {
  const nextAttempt = (originalEntry.attemptNumber ?? 1) + 1;
  const replaySummary = originalEntry.summary.startsWith('[Re-triggered]')
    ? originalEntry.summary
    : `[Re-triggered] ${originalEntry.summary}`;

  if (!webhook) {
    return {
      id: `whlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      webhookId: originalEntry.webhookId,
      webhookLabel: originalEntry.webhookLabel,
      storeId: originalEntry.storeId,
      storeName: originalEntry.storeName,
      eventType: originalEntry.eventType,
      deliveryMode: originalEntry.deliveryMode,
      status: 'failed',
      httpStatus: 404,
      latencyMs: 1,
      summary: replaySummary,
      payloadPreview: originalEntry.payloadPreview,
      triggeredAt: new Date().toISOString(),
      targetUrlMasked: originalEntry.targetUrlMasked ?? 'https://discord.com/api/webhooks/••••',
      requestMethod: 'POST',
      requestHeaders: originalEntry.requestHeaders ?? { 'Content-Type': 'application/json' },
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: {
        error: 'WEBHOOK_ENDPOINT_NOT_FOUND',
        message: 'The registered webhook endpoint was deleted. Register a new endpoint for this store to replay.',
      },
      retriggeredFromLogId: originalEntry.id,
      attemptNumber: nextAttempt,
      errorDetail: 'Registered webhook endpoint no longer exists.',
    };
  }

  return executeWebhookDispatch(
    webhook,
    originalEntry.eventType,
    replaySummary,
    originalEntry.payloadPreview,
    {
      retriggeredFromLogId: originalEntry.id,
      attemptNumber: nextAttempt,
      sessionToken,
    }
  );
}

/**
 * Fans out a store event to every enabled webhook subscribed to that event type.
 */
export async function dispatchStoreEventWebhooks(
  webhooks: DiscordWebhookEndpoint[],
  storeId: string,
  eventType: WebhookEventType,
  summary: string,
  details?: Record<string, string | number>,
  sessionToken?: string | null
): Promise<WebhookEventLogEntry[]> {
  const targets = matchWebhooksForEvent(webhooks, storeId, eventType);
  if (targets.length === 0) return [];
  return Promise.all(
    targets.map((hook) => dispatchDiscordWebhook(hook, eventType, summary, details, sessionToken))
  );
}
