import type {
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockDigestItemSummary,
  LowStockDigestTriggerSource,
} from '../types';

export interface LowStockDigestStatusPayload {
  providerMode: LowStockDigestDeliveryMode;
  providerLabel: string;
  fromEmail: string;
  logs: LowStockDigestDeliveryLog[];
}

export async function fetchLowStockDigestStatus(
  sessionToken: string
): Promise<LowStockDigestStatusPayload> {
  const res = await fetch('/api/notifications/low-stock-digest', {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as Partial<LowStockDigestStatusPayload> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to fetch low-stock email digest status.');
  }
  return {
    providerMode: data.providerMode ?? 'sandbox_outbox',
    providerLabel: data.providerLabel ?? 'Local Digest Outbox',
    fromEmail: data.fromEmail ?? 'TSNChatbot Alerts <alerts@resend.dev>',
    logs: Array.isArray(data.logs) ? data.logs : [],
  };
}

export async function sendLowStockDigestEmailApi(params: {
  sessionToken: string;
  recipientEmail: string;
  items: LowStockDigestItemSummary[];
  triggerSource: LowStockDigestTriggerSource;
  storeFilterId: string;
  includeOutOfStockOnly: boolean;
}): Promise<{
  log: LowStockDigestDeliveryLog;
  providerMode: LowStockDigestDeliveryMode;
}> {
  const res = await fetch('/api/notifications/low-stock-digest', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.sessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      recipientEmail: params.recipientEmail,
      items: params.items,
      triggerSource: params.triggerSource,
      storeFilterId: params.storeFilterId,
      includeOutOfStockOnly: params.includeOutOfStockOnly,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    log?: LowStockDigestDeliveryLog;
    providerMode?: LowStockDigestDeliveryMode;
    error?: string;
  };

  if (!res.ok || !data.log) {
    throw new Error(data.error || 'Failed to send low-stock email digest.');
  }

  return {
    log: data.log,
    providerMode: data.providerMode ?? data.log.deliveryMode,
  };
}
