import type {
  LowStockDigestItemSummary,
  LowStockDigestTriggerSource,
  StoreBot,
} from '../types';
import {
  evaluateStoreLowStockAlerts,
  type LowStockAlert,
} from './lowStockLogic';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateDigestRecipientEmail(email: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized: '', error: 'Recipient email address is required.' };
  }
  if (normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Enter a valid business owner email address (e.g. owner@example.com).',
    };
  }
  return { valid: true, normalized };
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeLowStockAlertSignature(alerts: LowStockDigestItemSummary[]): string {
  return [...alerts]
    .map((a) => `${a.storeId}:${a.productId}:${a.currentStock}:${a.threshold}`)
    .sort()
    .join('|');
}

/**
 * Compares a store before and after a stock mutation (POS save or order deduction)
 * and returns items that newly fell below threshold or dropped further while already low.
 */
export function detectNewlyTriggeredLowStockAlerts(
  previousStore: StoreBot | undefined,
  nextStore: StoreBot
): LowStockAlert[] {
  const nextAlerts = evaluateStoreLowStockAlerts(nextStore);
  if (!previousStore) return nextAlerts;

  const prevAlertsByProduct = new Map(
    evaluateStoreLowStockAlerts(previousStore).map((a) => [a.productId, a])
  );

  return nextAlerts.filter((nextAlert) => {
    const prev = prevAlertsByProduct.get(nextAlert.productId);
    if (!prev) return true; // Newly crossed below threshold
    return nextAlert.currentStock < prev.currentStock; // Dropped further while already low
  });
}

export interface BuiltLowStockDigestEmail {
  recipientEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  alertCount: number;
  outOfStockCount: number;
  criticalCount: number;
  affectedStores: string[];
  items: LowStockDigestItemSummary[];
  alertSignature: string;
}

const SEVERITY_LABEL: Record<LowStockDigestItemSummary['severity'], string> = {
  out_of_stock: 'OUT OF STOCK',
  critical: 'CRITICAL LOW',
  low: 'LOW STOCK',
};

const SEVERITY_RANK: Record<LowStockDigestItemSummary['severity'], number> = {
  out_of_stock: 0,
  critical: 1,
  low: 2,
};

export function buildLowStockDigestEmailContent(params: {
  recipientEmail: string;
  alerts: LowStockDigestItemSummary[];
  storeFilterId?: string;
  includeOutOfStockOnly?: boolean;
  triggerSource: LowStockDigestTriggerSource;
  generatedAtIso?: string;
}): BuiltLowStockDigestEmail {
  const generatedAtIso = params.generatedAtIso ?? new Date().toISOString();
  const storeFilterId = params.storeFilterId ?? 'all';

  const filtered = params.alerts
    .filter((item) => {
      if (storeFilterId !== 'all' && item.storeId !== storeFilterId) return false;
      if (params.includeOutOfStockOnly && item.severity !== 'out_of_stock') return false;
      return true;
    })
    .sort((a, b) => {
      const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (rankDiff !== 0) return rankDiff;
      if (a.currentStock !== b.currentStock) return a.currentStock - b.currentStock;
      return a.productName.localeCompare(b.productName);
    });

  const outOfStockCount = filtered.filter((i) => i.severity === 'out_of_stock').length;
  const criticalCount = filtered.filter((i) => i.severity === 'critical').length;
  const affectedStores = Array.from(new Set(filtered.map((i) => `${i.storeId} (${i.storeName})`)));
  const triggerLabel =
    params.triggerSource === 'auto_stock_drop'
      ? 'Automated Threshold Trigger'
      : 'Manual Executive Digest';

  const subjectSuffix =
    outOfStockCount > 0
      ? ` (${outOfStockCount} Out of Stock)`
      : criticalCount > 0
        ? ` (${criticalCount} Critical)`
        : '';

  const subject =
    filtered.length === 0
      ? '[TSNChatbot] Inventory Digest — All Monitored Products Healthy'
      : `[TSNChatbot] Low-Stock Alert Digest — ${filtered.length} ${
          filtered.length === 1 ? 'item' : 'items'
        } below threshold${subjectSuffix}`;

  const dateStr = generatedAtIso.replace('T', ' ').slice(0, 19) + ' UTC';

  const textLines: string[] = [
    'TSNChatbot Main Station — Low-Stock Inventory Digest',
    `Generated: ${dateStr}`,
    `Trigger: ${triggerLabel}`,
    `Recipient: ${params.recipientEmail}`,
    `Monitored Alerts: ${filtered.length} (${outOfStockCount} out of stock, ${criticalCount} critical)`,
    '',
  ];

  if (filtered.length === 0) {
    textLines.push('All monitored store inventory quantities currently meet or exceed their POS thresholds.');
  } else {
    textLines.push('Items Requiring Restock:');
    for (const item of filtered) {
      const deficit = Math.max(0, item.threshold - item.currentStock);
      textLines.push(
        `- [${SEVERITY_LABEL[item.severity]}] ${item.storeId} · ${item.storeName} | ${item.productName} (${item.categoryName}) — ${item.currentStock} in stock (threshold ${item.threshold}, restock at least +${deficit})`
      );
    }
  }

  textLines.push('', 'Open TSNChatbot Main Station -> Store POS & Catalog to restock inventory.');
  const textBody = textLines.join('\n');

  const rowsHtml = filtered
    .map((item) => {
      const deficit = Math.max(0, item.threshold - item.currentStock);
      const badgeColor =
        item.severity === 'out_of_stock' || item.severity === 'critical' ? '#be123c' : '#b45309';
      return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">
            <strong>${escapeHtml(item.productName)}</strong><br/>
            <span style="font-size:12px;color:#64748b;">${escapeHtml(item.storeId)} · ${escapeHtml(item.storeName)} · ${escapeHtml(item.categoryName)}</span>
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:${badgeColor};">
            ${escapeHtml(SEVERITY_LABEL[item.severity])}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:13px;text-align:right;color:#0f172a;">
            ${item.currentStock} / ${item.threshold}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:13px;text-align:right;color:#4f46e5;">
            +${deficit}
          </td>
        </tr>`;
    })
    .join('');

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;background:#f8fafc;">
        <div style="font-size:12px;font-weight:600;color:#4f46e5;text-transform:uppercase;letter-spacing:0.04em;">TSNChatbot Main Station</div>
        <h1 style="margin:6px 0 4px;font-size:20px;color:#0f172a;">Low-Stock Inventory Digest</h1>
        <p style="margin:0;font-size:13px;color:#475569;">${escapeHtml(triggerLabel)} · ${escapeHtml(dateStr)}</p>
      </div>
      <div style="padding:20px 24px;">
        <p style="margin:0 0 16px;font-size:14px;color:#334155;">
          ${
            filtered.length === 0
              ? 'All monitored inventory items currently meet or exceed their configured POS thresholds.'
              : `<strong>${filtered.length}</strong> inventory ${
                  filtered.length === 1 ? 'item has' : 'items have'
                } fallen below configured POS thresholds across <strong>${affectedStores.length}</strong> ${
                  affectedStores.length === 1 ? 'store' : 'stores'
                }.`
          }
        </p>
        ${
          filtered.length > 0
            ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="padding:10px 12px;text-align:left;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Product &amp; Store</th>
              <th style="padding:10px 12px;text-align:left;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Status</th>
              <th style="padding:10px 12px;text-align:right;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Stock / Min</th>
              <th style="padding:10px 12px;text-align:right;font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Needed</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>`
            : ''
        }
      </div>
      <div style="padding:14px 24px;border-top:1px solid #e2e8f0;background:#f8fafc;font-size:12px;color:#64748b;">
        Sent to ${escapeHtml(params.recipientEmail)} by TSNChatbot Automated Inventory Watchdog.
      </div>
    </div>
  </body>
</html>`;

  return {
    recipientEmail: params.recipientEmail,
    subject,
    textBody,
    htmlBody,
    alertCount: filtered.length,
    outOfStockCount,
    criticalCount,
    affectedStores,
    items: filtered,
    alertSignature: computeLowStockAlertSignature(filtered),
  };
}
