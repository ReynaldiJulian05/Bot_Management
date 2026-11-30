import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_STORES } from './testFixtures';
import type { StoreBot } from '../types';
import {
  buildEmvCoQrisPayloadFromStatic,
  buildProductLinkQrPayload,
  buildQrDownloadFilename,
  buildQuickPayQrPayload,
  computeEmvCoCrc16,
  createSampleCertifiedEmvCoQris,
  flattenStoreProducts,
  validateEmvCoQrisPayload,
  validateMerchantPaymentCertificationInput,
} from './posQrLogic';

test('buildQuickPayQrPayload strictly blocks uncertified stores without Business Owner merchant certification', () => {
  const uncertifiedStore: StoreBot = {
    ...INITIAL_STORES[0],
    merchantPaymentCertification: undefined,
  };
  const blocked = buildQuickPayQrPayload({
    store: uncertifiedStore,
    amountIDR: 150000,
    referenceCode: 'INV-BLOCK-1',
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.match(blocked.error, /certified Business Owner merchant payment details/i);
  }
});

test('EMVCo MPM QRIS builder & CRC-16 validator create authentic BI/ASPI QRIS payloads', () => {
  const staticPayload = createSampleCertifiedEmvCoQris({
    nmid: 'ID1020030040056',
    merchantName: 'Nusantara Android Center',
    merchantCity: 'Jakarta Pusat',
  });
  const validStatic = validateEmvCoQrisPayload(staticPayload);
  assert.equal(validStatic.valid, true);
  assert.equal(validStatic.merchantName, 'NUSANTARA ANDROID CENTER');

  const dynamicPayload = buildEmvCoQrisPayloadFromStatic({
    staticOrBasePayload: staticPayload,
    amountIDR: 250000,
    referenceCode: 'INV-8812',
  });
  const validDynamic = validateEmvCoQrisPayload(dynamicPayload);
  assert.equal(validDynamic.valid, true);
  assert.ok(dynamicPayload.includes('010212')); // Dynamic initiation mode
  assert.ok(dynamicPayload.includes('5406250000')); // Exact Tag 54 IDR amount

  // Tamper one character -> CRC-16 check must fail
  const tampered = `${dynamicPayload.slice(0, -1)}${dynamicPayload.endsWith('0') ? '1' : '0'}`;
  assert.equal(validateEmvCoQrisPayload(tampered).valid, false);
  assert.equal(computeEmvCoCrc16('123456789'), '29B1');
});

test('buildQuickPayQrPayload succeeds for certified EMVCo QRIS, uploaded QRIS image, and KlikBCA Bisnis VA', () => {
  const certifiedEmvcoStore = INITIAL_STORES[0]; // bot1 certified with EMVCo QRIS
  const product = flattenStoreProducts(certifiedEmvcoStore)[0].item;
  const qrisMethod = certifiedEmvcoStore.paymentMethods.find((m) => m.enabled)!;

  const emvResult = buildQuickPayQrPayload({
    store: certifiedEmvcoStore,
    paymentMethod: qrisMethod,
    amountIDR: product.price,
    referenceCode: 'INV-2026-01',
    linkedProduct: product,
  });
  assert.equal(emvResult.ok, true);
  if (emvResult.ok) {
    assert.equal(emvResult.qrSource, 'generated_emvco_qris');
    assert.equal(validateEmvCoQrisPayload(emvResult.payload).valid, true);
  }

  // Uploaded official QRIS PNG image mode
  const uploadStore: StoreBot = {
    ...certifiedEmvcoStore,
    merchantPaymentCertification: {
      mode: 'qris_uploaded_image',
      acquirerName: 'Merchant BCA',
      merchantName: 'Nusantara Android Center',
      merchantCity: 'Jakarta Pusat',
      nmid: 'ID1020030040056',
      settlementAccountLast4: '8820',
      settlementHolderName: 'PT Nusantara Android Jaya',
      uploadedQrImageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      certifiedByUid: 'owner-biz-1',
      certifiedByName: 'Raka Pratama',
      certifiedAt: '2026-11-28T00:00:00Z',
    },
  };
  const uploadResult = buildQuickPayQrPayload({
    store: uploadStore,
    paymentMethod: qrisMethod,
    amountIDR: 120000,
    referenceCode: 'INV-UP-1',
  });
  assert.equal(uploadResult.ok, true);
  if (uploadResult.ok) {
    assert.equal(uploadResult.qrSource, 'uploaded_merchant_image');
    assert.ok(uploadResult.uploadedQrImageDataUrl?.startsWith('data:image/png;base64,'));
  }

  // KlikBCA VA validation rejects placeholders
  const fakeVaCheck = validateMerchantPaymentCertificationInput({
    mode: 'bca_klikbca_va',
    acquirerName: 'Bank Central Asia (KlikBCA Bisnis)',
    merchantName: 'Kilat Pulsa',
    merchantCity: 'Jakarta',
    bcaCorporateId: 'KILATBIZ',
    virtualAccountNumber: '39018820XXXX',
    settlementAccountLast4: '4410',
    settlementHolderName: 'Dewi Kartika',
  });
  assert.equal(fakeVaCheck.valid, false);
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
});
