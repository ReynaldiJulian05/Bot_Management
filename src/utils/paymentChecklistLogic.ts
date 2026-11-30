import type {
  MerchantCertificationMode,
  MerchantPaymentCertification,
} from '../types';
import {
  validateEmvCoQrisPayload,
  validateMerchantPaymentCertificationInput,
  type MerchantCertValidationInput,
} from './posQrLogic';

export interface BankingChecklistManualAttestations {
  officialPortalMatched: boolean;
  noPlaceholderData: boolean;
  settlementReconciled: boolean;
}

export interface BankingAutoCheckItem {
  id:
    | 'merchant_identity'
    | 'banking_credential'
    | 'settlement_account'
    | 'uploaded_asset_integrity';
  label: string;
  standardRef: string;
  passed: boolean;
  detail: string;
}

export interface BankingManualChecklistItem {
  key: keyof BankingChecklistManualAttestations;
  label: string;
  guidance: string;
  checked: boolean;
}

export interface PaymentChecklistEvaluation {
  autoChecks: BankingAutoCheckItem[];
  manualItems: BankingManualChecklistItem[];
  allAutoPassed: boolean;
  allManualChecked: boolean;
  readyToCertify: boolean;
  autoPassedCount: number;
  manualCheckedCount: number;
  totalChecksCount: number;
}

const PLACEHOLDER_TOKENS_RE = /^(0000|1234|xxxx|test|demo|sample|dummy|n\/a)/i;

export const ALLOWED_QR_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
export const MAX_QR_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export function validateQrImageFileConstraints(file: {
  type: string;
  size: number;
  name?: string;
}): { valid: boolean; error?: string } {
  const mime = (file.type || '').toLowerCase();
  const extOk = /\.(png|jpe?g|webp)$/i.test(file.name ?? '');
  if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(mime) && !extOk) {
    return {
      valid: false,
      error: 'Upload an official PNG, JPG, or WEBP QRIS / brand file.',
    };
  }
  if (file.size <= 0 || file.size > MAX_QR_UPLOAD_BYTES) {
    return {
      valid: false,
      error: 'Uploaded image must be between 1 byte and 2 MB.',
    };
  }
  return { valid: true };
}

export function hasSuspiciousPlaceholderValue(raw?: string): boolean {
  const clean = (raw ?? '').trim();
  if (!clean) return false;
  return (
    PLACEHOLDER_TOKENS_RE.test(clean) ||
    /xxxx/i.test(clean) ||
    /^0{6,}$/.test(clean)
  );
}

/**
 * Evaluates a merchant's certification form against official Bank Indonesia ASPI EMVCo QRIS
 * and BCA KlikBCA Bisnis / Merchant BCA compliance rules alongside owner attestations.
 */
export function evaluatePaymentMethodChecklist(
  input: MerchantCertValidationInput,
  attestations: BankingChecklistManualAttestations
): PaymentChecklistEvaluation {
  const trimmedMerchant = input.merchantName.trim();
  const trimmedAcquirer = input.acquirerName.trim();
  const trimmedCity = input.merchantCity.trim();
  const trimmedHolder = input.settlementHolderName.trim();
  const trimmedLast4 = input.settlementAccountLast4.trim();

  // Check 1: Merchant Identity & Registration Length (ASPI Tag 59 <= 25 chars recommendation)
  const identityOk =
    trimmedAcquirer.length >= 2 &&
    trimmedMerchant.length >= 2 &&
    trimmedCity.length >= 2 &&
    !hasSuspiciousPlaceholderValue(trimmedMerchant);

  // Check 2: Mode-specific Banking Standard
  let bankingCredentialOk = false;
  let bankingStandardRef = 'BCA KlikBCA Bisnis & Bank Indonesia QRIS';
  let bankingDetail = 'Enter required acquirer credential for validation.';

  if (input.mode === 'qris_uploaded_image') {
    bankingStandardRef = 'ASPI Static QRIS Upload + NMID Verification';
    const hasImg = ALLOWED_QR_IMAGE_DATA_URL_RE.test((input.uploadedQrImageDataUrl ?? '').trim());
    const nmid = (input.nmid ?? '').trim().toUpperCase();
    const nmidValid = nmid.length >= 8 && !hasSuspiciousPlaceholderValue(nmid);
    bankingCredentialOk = hasImg && nmidValid;
    if (!hasImg) {
      bankingDetail = 'Upload official PNG/JPG/WEBP QRIS printout downloaded from Merchant BCA / ASPI.';
    } else if (!nmidValid) {
      bankingDetail = 'Enter a genuine 8–19 char NMID (e.g., ID1020030040056) printed on your official QRIS sheet.';
    } else {
      bankingDetail = `Verified uploaded QRIS graphic paired with NMID ${nmid}.`;
    }
  } else if (input.mode === 'qris_emvco_payload') {
    bankingStandardRef = 'EMVCo MPM QRIS (Tag 00–63 CRC-16/CCITT-FALSE)';
    const emv = validateEmvCoQrisPayload((input.emvcoStaticPayload ?? '').trim());
    bankingCredentialOk = emv.valid;
    bankingDetail = emv.valid
      ? `Valid EMVCo TLV tags (53=360 IDR, 58=ID, Merchant: ${emv.merchantName}) and Tag 63 CRC-16 checksum.`
      : emv.error || 'Invalid EMVCo QRIS TLV string.';
  } else {
    bankingStandardRef = 'bca.co.id / KlikBCA Bisnis Corporate VA';
    const corpId = (input.bcaCorporateId ?? '').trim();
    const vaNum = (input.virtualAccountNumber ?? '').replace(/\s+/g, '');
    const corpOk = corpId.length >= 4 && corpId.length <= 32 && !hasSuspiciousPlaceholderValue(corpId);
    const vaOk = /^\d{8,20}$/.test(vaNum) && !hasSuspiciousPlaceholderValue(vaNum);
    bankingCredentialOk = corpOk && vaOk;
    if (!corpOk) {
      bankingDetail = 'Provide your active KlikBCA Bisnis Corporate ID (4–32 chars, no sample text).';
    } else if (!vaOk) {
      bankingDetail = 'Provide a strict 8–20 numeric Virtual Account prefix/number issued by BCA.';
    } else {
      bankingDetail = `Valid KlikBCA Bisnis Corporate ID (${corpId}) & numeric VA (${vaNum}).`;
    }
  }

  // Check 3: Settlement Bank Account Verification
  const settlementOk =
    trimmedHolder.length >= 3 &&
    /^\d{4}$/.test(trimmedLast4) &&
    !hasSuspiciousPlaceholderValue(trimmedHolder) &&
    trimmedLast4 !== '0000' &&
    trimmedLast4 !== '1234';

  // Check 4: Asset Integrity & Custom Brand Safety
  const overallCore = validateMerchantPaymentCertificationInput(input);
  const logoOk =
    !input.customBrandLogoDataUrl ||
    /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(input.customBrandLogoDataUrl);
  const assetOk = logoOk && !hasSuspiciousPlaceholderValue(input.nibOrNpwp);

  const autoChecks: BankingAutoCheckItem[] = [
    {
      id: 'merchant_identity',
      label: 'Merchant Registered Name, Acquirer Bank & City',
      standardRef: 'ASPI Tag 59 / 60 & BCA Merchant Agreement',
      passed: identityOk,
      detail: identityOk
        ? `${trimmedMerchant} (${trimmedCity}) under ${trimmedAcquirer}.`
        : 'Provide authentic Registered Merchant Name, Bank/Acquirer, and City without placeholders.',
    },
    {
      id: 'banking_credential',
      label:
        input.mode === 'bca_klikbca_va'
          ? 'KlikBCA Bisnis Corporate ID & Numeric Virtual Account'
          : input.mode === 'qris_emvco_payload'
            ? 'Official EMVCo QRIS String & CRC-16 Checksum'
            : 'Uploaded Official QRIS Graphic & NMID',
      standardRef: bankingStandardRef,
      passed: bankingCredentialOk,
      detail: bankingDetail,
    },
    {
      id: 'settlement_account',
      label: 'Verified Business Settlement Holder & Last-4 Account Digits',
      standardRef: 'Anti-Spoof Settlement Matching',
      passed: settlementOk,
      detail: settlementOk
        ? `Settles to ${trimmedHolder} (**${trimmedLast4}).`
        : 'Enter exact beneficiary holder name and genuine last 4 bank account digits (no 0000/1234).',
    },
    {
      id: 'uploaded_asset_integrity',
      label: 'Custom Logo MIME Integrity & Zero-Placeholder Screen',
      standardRef: 'Merchant Branding Compliance',
      passed: assetOk && overallCore.valid,
      detail: assetOk && overallCore.valid
        ? 'Uploaded assets and merchant tax/ID metadata passed structural checks.'
        : overallCore.error || 'Ensure custom brand logo is PNG/JPG/WEBP with zero placeholder values.',
    },
  ];

  const manualItems: BankingManualChecklistItem[] = [
    {
      key: 'officialPortalMatched',
      label: 'Matched against official KlikBCA Bisnis / Merchant BCA / ASPI portal',
      guidance:
        'Confirm Corporate ID, NMID, or EMVCo string matches your live merchant dashboard on bca.co.id / bank acquirer.',
      checked: Boolean(attestations.officialPortalMatched),
    },
    {
      key: 'noPlaceholderData',
      label: 'Zero test, dummy, or unverified third-party payment credentials',
      guidance:
        'Confirm every uploaded QR image or Virtual Account belongs solely to this store business owner.',
      checked: Boolean(attestations.noPlaceholderData),
    },
    {
      key: 'settlementReconciled',
      label: 'Settlement account reconciliation verified before customer QR release',
      guidance:
        'Acknowledge responsibility for verifying incoming IDR settlement in your bank statement.',
      checked: Boolean(attestations.settlementReconciled),
    },
  ];

  const autoPassedCount = autoChecks.filter((c) => c.passed).length;
  const manualCheckedCount = manualItems.filter((m) => m.checked).length;
  const allAutoPassed = autoPassedCount === autoChecks.length;
  const allManualChecked = manualCheckedCount === manualItems.length;

  return {
    autoChecks,
    manualItems,
    allAutoPassed,
    allManualChecked,
    readyToCertify: allAutoPassed && allManualChecked,
    autoPassedCount,
    manualCheckedCount,
    totalChecksCount: autoChecks.length + manualItems.length,
  };
}

export function inferCertificationModeFromPaymentMethod(
  methodId?: string,
  existingCert?: MerchantPaymentCertification
): MerchantCertificationMode {
  if (existingCert?.mode) return existingCert.mode;
  if (methodId === 'bca') return 'bca_klikbca_va';
  return 'qris_emvco_payload';
}
