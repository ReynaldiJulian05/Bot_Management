import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscordEmbedPayload,
  buildWebhookDebuggerBundle,
  filterWebhookLogsByStore,
  maskDiscordWebhookUrl,
  matchWebhooksForEvent,
  sanitizeHeadersForDebugger,
  validateDiscordWebhookUrl,
} from './webhookLogic';
import type { DiscordWebhookEndpoint, WebhookEventLogEntry } from '../types';

test('validateDiscordWebhookUrl accepts official HTTPS Discord webhooks and blocks unsafe/SSRF URLs', () => {
  const valid = validateDiscordWebhookUrl(
    'https://discord.com/api/webhooks/1298450192837465101/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
  );
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.webhookId, '1298450192837465101');
    assert.ok(valid.maskedUrl.includes('••••6789'));
    assert.equal(valid.maskedUrl.includes('AbCdEfGh'), false);
  }

  // Block SSRF targets, non-HTTPS, custom ports, and malformed paths
  assert.equal(validateDiscordWebhookUrl('http://127.0.0.1:3000/api/webhooks/123/abc').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://evil.example.com/api/webhooks/1298450192837465101/AbCdEfGhIjKlMnOpQrStUvWxYz').valid, false);
  assert.equal(validateDiscordWebhookUrl('http://discord.com/api/webhooks/1298450192837465101/AbCdEfGhIjKlMnOpQrStUvWxYz').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://discord.com:8443/api/webhooks/1298450192837465101/AbCdEfGhIjKlMnOpQrStUvWxYz').valid, false);
  assert.equal(validateDiscordWebhookUrl('https://discord.com/api/webhooks/not-a-snowflake/short').valid, false);
});

test('maskDiscordWebhookUrl hides secret token while preserving identifiable tail', () => {
  const masked = maskDiscordWebhookUrl(
    'https://discord.com/api/webhooks/1298450192837465101/secretTokenValue1234567890k8Qp'
  );
  assert.equal(masked, 'https://discord.com/api/webhooks/1298...5101/••••k8Qp');
});

test('buildDiscordEmbedPayload formats authentic Discord rich embed with tenant fields', () => {
  const payload = buildDiscordEmbedPayload({
    storeId: 'bot1',
    storeName: 'Nusantara Android Center',
    eventType: 'low_stock',
    summary: 'Samsung Galaxy S25 Ultra 256GB dropped to 8 units (threshold 10).',
    details: { Product: 'Samsung Galaxy S25 Ultra 256GB', Stock: 8 },
    timestampIso: '2026-11-27T22:00:00Z',
  });

  assert.equal(payload.username, 'TSNChatbot Dispatch');
  assert.equal(payload.embeds.length, 1);
  assert.ok(payload.embeds[0].title.includes('[BOT1] Low-Stock Alert'));
  assert.equal(payload.embeds[0].fields.length, 4);
  assert.equal(payload.embeds[0].timestamp, '2026-11-27T22:00:00Z');
});

test('matchWebhooksForEvent and filterWebhookLogsByStore isolate routing per store and enabled state', () => {
  const hooks: DiscordWebhookEndpoint[] = [
    {
      id: 'wh-1',
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      label: '#orders-bot1',
      webhookUrl: 'https://discord.com/api/webhooks/1298450192837465101/AbCdEfGhIjKlMnOpQrStUvWxYz',
      maskedUrl: 'https://discord.com/api/webhooks/1298...5101/••••WxYz',
      events: ['new_order', 'low_stock'],
      enabled: true,
      deliveryMode: 'sandbox',
      createdAt: '2026-11-27T08:00:00Z',
    },
    {
      id: 'wh-2',
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      label: '#paused-alerts',
      webhookUrl: 'https://discord.com/api/webhooks/1298450192837465102/AbCdEfGhIjKlMnOpQrStUvWxYz',
      maskedUrl: 'https://discord.com/api/webhooks/1298...5102/••••WxYz',
      events: ['low_stock'],
      enabled: false,
      deliveryMode: 'sandbox',
      createdAt: '2026-11-27T08:00:00Z',
    },
    {
      id: 'wh-3',
      storeId: 'bot2',
      storeName: 'Kilat Pulsa & PPOB',
      label: '#orders-bot2',
      webhookUrl: 'https://discord.com/api/webhooks/1298450192837465202/AbCdEfGhIjKlMnOpQrStUvWxYz',
      maskedUrl: 'https://discord.com/api/webhooks/1298...5202/••••WxYz',
      events: ['new_order'],
      enabled: true,
      deliveryMode: 'sandbox',
      createdAt: '2026-11-27T08:00:00Z',
    },
  ];

  const matched = matchWebhooksForEvent(hooks, 'bot1', 'low_stock');
  assert.deepEqual(
    matched.map((h) => h.id),
    ['wh-1']
  );

  const logs: WebhookEventLogEntry[] = [
    {
      id: 'log-1',
      webhookId: 'wh-1',
      webhookLabel: '#orders-bot1',
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      eventType: 'new_order',
      deliveryMode: 'sandbox',
      status: 'delivered',
      httpStatus: 204,
      latencyMs: 118,
      summary: 'Order completed',
      payloadPreview: {},
      triggeredAt: '2026-11-27T09:14:00Z',
    },
    {
      id: 'log-2',
      webhookId: 'wh-3',
      webhookLabel: '#orders-bot2',
      storeId: 'bot2',
      storeName: 'Kilat Pulsa & PPOB',
      eventType: 'new_order',
      deliveryMode: 'sandbox',
      status: 'delivered',
      httpStatus: 204,
      latencyMs: 95,
      summary: 'PLN token order',
      payloadPreview: {},
      triggeredAt: '2026-11-27T10:02:00Z',
    },
  ];

  assert.equal(filterWebhookLogsByStore(logs, 'all').length, 2);
  assert.equal(filterWebhookLogsByStore(logs, 'bot2').length, 1);
  assert.equal(filterWebhookLogsByStore(logs, 'bot2')[0].id, 'log-2');
});

test('sanitizeHeadersForDebugger redacts sensitive auth/cookie headers and preserves troubleshooting headers', () => {
  const sanitized = sanitizeHeadersForDebugger({
    'Content-Type': 'application/json',
    Authorization: 'Bot super-secret-token',
    'Set-Cookie': 'session=abc',
    'x-ratelimit-remaining': '0',
    'retry-after': '1.45',
  });

  assert.equal(sanitized['Content-Type'], 'application/json');
  assert.equal(sanitized['Authorization'], '[REDACTED]');
  assert.equal(sanitized['Set-Cookie'], '[REDACTED]');
  assert.equal(sanitized['x-ratelimit-remaining'], '0');
  assert.equal(sanitized['retry-after'], '1.45');
});

test('buildWebhookDebuggerBundle formats full raw request and response headers and body', () => {
  const bundle = buildWebhookDebuggerBundle({
    id: 'whlog-fail-1',
    webhookId: 'wh-1',
    webhookLabel: '#alerts',
    storeId: 'bot1',
    storeName: 'Nusantara Android Center',
    eventType: 'payment_dispute',
    deliveryMode: 'live',
    status: 'failed',
    httpStatus: 429,
    latencyMs: 142,
    summary: 'Dispute escalation rate limited',
    payloadPreview: { username: 'TSNChatbot Dispatch', embeds: [] },
    triggeredAt: '2026-11-27T08:15:02Z',
    errorDetail: 'You are being rate limited.',
    targetUrlMasked: 'https://discord.com/api/webhooks/1298...5101/••••k8Qp',
    requestHeaders: { 'Content-Type': 'application/json', Authorization: 'secret' },
    responseHeaders: { 'retry-after': '1.85', 'content-type': 'application/json' },
    responseBody: { message: 'You are being rate limited.', retry_after: 1.85, global: false },
    attemptNumber: 1,
  });

  assert.equal(bundle.request.method, 'POST');
  assert.equal(bundle.request.headers['Authorization'], '[REDACTED]');
  assert.equal(bundle.response.httpStatus, 429);
  assert.equal(bundle.response.headers['retry-after'], '1.85');
  assert.deepEqual(bundle.response.body, {
    message: 'You are being rate limited.',
    retry_after: 1.85,
    global: false,
  });
  assert.equal(bundle.meta.attemptNumber, 1);
});

