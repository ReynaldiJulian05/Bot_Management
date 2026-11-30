import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleCertifiedEmvCoQris } from './posQrLogic';
import {
  evaluatePaymentMethodChecklist,
  validateQrImageFileConstraints,
} from './paymentChecklistLogic';

test('evaluatePaymentMethodChecklist verifies KlikBCA Bisnis VA rules and blocks sample 0000/1234 last4', () => {
  const failed = evaluatePaymentMethodChecklist(
    {
      mode: 'bca_klikbca_va',
      acquirerName: 'Bank Central Asia (KlikBCA Bisnis)',
      merchantName: 'TEST MERCHANT',
      merchantCity: 'Jakarta',
      bcaCorporateId: 'KLIK1234',
      virtualAccountNumber: '1234', // too short
      settlementAccountLast4: '0000', // blocked placeholder
      settlementHolderName: 'PT Test',
    },
    {
      officialPortalMatched: true,
      noPlaceholderData: true,
      settlementReconciled: true,
    }
  );
  assert.equal(failed.allAutoPassed, false);
  assert.equal(failed.readyToCertify, false);

  const passed = evaluatePaymentMethodChecklist(
    {
      mode: 'bca_klikbca_va',
      acquirerName: 'Bank Central Asia (KlikBCA Bisnis)',
      merchantName: 'Nusantara Android Center',
      merchantCity: 'Jakarta Pusat',
      bcaCorporateId: 'NSANTARA01',
      virtualAccountNumber: '39010812345678',
      settlementAccountLast4: '4821',
      settlementHolderName: 'PT Nusantara Selular',
    },
    {
      officialPortalMatched: true,
      noPlaceholderData: true,
      settlementReconciled: false,
    }
  );
  assert.equal(passed.allAutoPassed, true);
  assert.equal(passed.allManualChecked, false);
  assert.equal(passed.readyToCertify, false);

  const ready = evaluatePaymentMethodChecklist(
    {
      mode: 'bca_klikbca_va',
      acquirerName: 'Bank Central Asia (KlikBCA Bisnis)',
      merchantName: 'Nusantara Android Center',
      merchantCity: 'Jakarta Pusat',
      bcaCorporateId: 'NSANTARA01',
      virtualAccountNumber: '39010812345678',
      settlementAccountLast4: '4821',
      settlementHolderName: 'PT Nusantara Selular',
    },
    {
      officialPortalMatched: true,
      noPlaceholderData: true,
      settlementReconciled: true,
    }
  );
  assert.equal(ready.readyToCertify, true);
  assert.equal(ready.autoPassedCount, 4);
  assert.equal(ready.manualCheckedCount, 3);
});

test('evaluatePaymentMethodChecklist verifies EMVCo CRC-16 QRIS payload and image file constraints', () => {
  const sampleQris = createSampleCertifiedEmvCoQris({
    nmid: 'ID1020030040056',
    merchantName: 'KOPI NUSANTARA',
    merchantCity: 'BANDUNG',
  });

  const evalQris = evaluatePaymentMethodChecklist(
    {
      mode: 'qris_emvco_payload',
      acquirerName: 'Merchant BCA QRIS',
      merchantName: 'KOPI NUSANTARA',
      merchantCity: 'BANDUNG',
      nmid: 'ID1020030040056',
      emvcoStaticPayload: sampleQris,
      settlementAccountLast4: '9120',
      settlementHolderName: 'Andi Wijaya',
    },
    {
      officialPortalMatched: true,
      noPlaceholderData: true,
      settlementReconciled: true,
    }
  );
  assert.equal(evalQris.allAutoPassed, true);
  assert.equal(evalQris.readyToCertify, true);

  assert.equal(
    validateQrImageFileConstraints({ type: 'image/png', size: 12000, name: 'qris.png' }).valid,
    true
  );
  assert.equal(
    validateQrImageFileConstraints({ type: 'application/pdf', size: 12000, name: 'doc.pdf' }).valid,
    false
  );
});
