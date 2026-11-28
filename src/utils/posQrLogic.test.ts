import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_STORES } from '../data/seedStores';
import {
  buildProductLinkQrPayload,
  buildQrDownloadFilename,
  buildQuickPayQrPayload,
  flattenStoreProducts,
} from './posQrLogic';

test('buildQuickPayQrPayload generates valid POS quick-pay and WhatsApp payment confirmation payloads', () => {
  const store = INITIAL_STORES[0];
  const qris = store.paymentMethods.find((m) => m.enabled)!;
  const product = flattenStoreProducts(store)[0].item;

  const posQr = buildQuickPayQrPayload({
    store,
    paymentMethod: qris,
    amountIDR: product.price,
    referenceCode: 'INV-2026-01',
    linkedProduct: product,
    format: 'pos_payload',
  });

  assert.equal(posQr.ok, true);
  if (posQr.ok) {
    assert.ok(posQr.payload.startsWith('TSNPAY://checkout?'));
    assert.ok(posQr.payload.includes(`amount=${product.price}`));
    assert.ok(posQr.payload.includes('ref=INV-2026-01'));
    assert.ok(posQr.title.includes(product.name));
  }

  const waQr = buildQuickPayQrPayload({
    store,
    paymentMethod: qris,
    amountIDR: 250000,
    referenceCode: 'POS-99',
    format: 'whatsapp_pay_link',
  });
  assert.equal(waQr.ok, true);
  if (waQr.ok) {
    assert.ok(waQr.payload.startsWith('https://wa.me/'));
    assert.ok(waQr.payload.includes('POS-99'));
  }

  const invalidAmount = buildQuickPayQrPayload({
    store,
    paymentMethod: qris,
    amountIDR: 0,
  });
  assert.equal(invalidAmount.ok, false);
});

test('buildProductLinkQrPayload builds WhatsApp, Marketplace, and validated Custom HTTPS QR links while blocking unsafe URLs', () => {
  const store = INITIAL_STORES[0];
  const product = flattenStoreProducts(store)[0].item;

  const waLink = buildProductLinkQrPayload({
    store,
    product,
    destination: 'whatsapp_order',
  });
  assert.equal(waLink.ok, true);
  if (waLink.ok) {
    assert.ok(waLink.payload.startsWith('https://wa.me/'));
    assert.ok(decodeURIComponent(waLink.payload).includes(product.name));
  }

  const mktLink = buildProductLinkQrPayload({
    store,
    product,
    destination: 'marketplace',
  });
  assert.equal(mktLink.ok, true);
  if (mktLink.ok) {
    assert.ok(mktLink.payload.startsWith('https://'));
    assert.ok(mktLink.payload.includes(`store=${store.id}`));
  }

  const customValid = buildProductLinkQrPayload({
    store,
    product,
    destination: 'custom_url',
    customUrl: 'https://shop.nusantara.id/galaxy-a56',
  });
  assert.equal(customValid.ok, true);
  if (customValid.ok) {
    assert.equal(customValid.payload, 'https://shop.nusantara.id/galaxy-a56');
  }

  const customUnsafe = buildProductLinkQrPayload({
    store,
    product,
    destination: 'custom_url',
    customUrl: 'javascript:alert(1)',
  });
  assert.equal(customUnsafe.ok, false);
});

test('buildQrDownloadFilename returns clean sanitized PNG filenames', () => {
  const qrName = buildQrDownloadFilename('bot1', 'quick_pay', 'QRIS Instant / BCA', 'qr');
  assert.equal(qrName, 'TSN_bot1_QuickPay_QRIS_Instant_BCA_QR.png');

  const cardName = buildQrDownloadFilename('bot2', 'product_link', 'Samsung Galaxy A56 5G', 'card');
  assert.equal(cardName, 'TSN_bot2_ProductLink_Samsung_Galaxy_A56_5G_Card.png');
});
