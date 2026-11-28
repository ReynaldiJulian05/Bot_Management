import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INITIAL_STORES } from '../data/seedStores';
import { evaluateFleetLowStockAlerts } from './lowStockLogic';
import {
  buildLowStockDigestEmailContent,
  detectNewlyTriggeredLowStockAlerts,
  escapeHtml,
  validateDigestRecipientEmail,
} from './lowStockEmailDigest';

describe('lowStockEmailDigest', () => {
  it('validates recipient email addresses strictly', () => {
    assert.equal(validateDigestRecipientEmail('reynaldijulian05@gmail.com').valid, true);
    assert.equal(validateDigestRecipientEmail('  OWNER@Store.ID ').normalized, 'owner@store.id');
    assert.equal(validateDigestRecipientEmail('').valid, false);
    assert.equal(validateDigestRecipientEmail('not-an-email').valid, false);
  });

  it('escapes HTML entities to prevent XSS/HTML injection in outbound email templates', () => {
    const escaped = escapeHtml('<script>alert("xss")</script> & \'test\'');
    assert.equal(
      escaped,
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
    );
  });

  it('builds a sorted digest with accurate counts, store filter, and escaped HTML', () => {
    const rawAlerts = evaluateFleetLowStockAlerts(INITIAL_STORES);
    const maliciousAlert = {
      storeId: 'STR-XSS',
      storeName: 'Evil <img src=x onerror=alert(1)> Store',
      categoryName: 'Test',
      productId: 'p-xss',
      productName: '<b>Widget</b>',
      currentStock: 0,
      threshold: 5,
      severity: 'out_of_stock' as const,
    };

    const digest = buildLowStockDigestEmailContent({
      recipientEmail: 'reynaldijulian05@gmail.com',
      alerts: [...rawAlerts, maliciousAlert],
      triggerSource: 'auto_stock_drop',
      generatedAtIso: '2026-11-28T04:30:00.000Z',
    });

    assert.equal(digest.items[0].productId, 'p-xss', 'Out-of-stock item should sort first');
    assert.ok(digest.outOfStockCount >= 1);
    assert.ok(digest.subject.includes('Out of Stock'));
    assert.ok(!digest.htmlBody.includes('<img src=x'), 'Raw HTML must be escaped');
    assert.ok(digest.htmlBody.includes('&lt;b&gt;Widget&lt;/b&gt;'));
  });

  it('detects newly triggered low-stock alerts when a product drops below threshold', () => {
    const baseStore = structuredClone(INITIAL_STORES[0]);
    const targetProduct = baseStore.categories[0].items[0];
    baseStore.lowStockThreshold = 5;
    targetProduct.stock = 8;

    const mutatedStore = structuredClone(baseStore);
    mutatedStore.categories[0].items[0].stock = 3;

    const triggered = detectNewlyTriggeredLowStockAlerts(baseStore, mutatedStore);
    assert.ok(
      triggered.some((a) => a.productId === targetProduct.id && a.currentStock === 3),
      'Should detect item that dropped from 8 to 3 below threshold 5'
    );

    // Re-saving without further drop should not re-trigger the same alert
    const secondCheck = detectNewlyTriggeredLowStockAlerts(mutatedStore, mutatedStore);
    assert.equal(secondCheck.length, 0);
  });
});
