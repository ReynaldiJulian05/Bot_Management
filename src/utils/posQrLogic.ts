import type {
  MerchantCertificationMode,
  MerchantPaymentCertification,
  PaymentMethodConfig,
  ProductItem,
  StoreBot,
} from '../types';
import {
  buildWhatsAppUrl,
  formatIDR,
  sanitizeSafeExternalUrl,
} from './posLogic';

export type PosQrMode = 'quick_pay' | 'product_link';
export type ProductLinkDestination = 'whatsapp_order' | 'marketplace' | 'custom_url';
export type QuickPayFormat = 'certified_merchant_qr' | 'whatsapp_pay_link';

export type QrImageSourceType =
  | 'uploaded_merchant_image'
  | 'generated_emvco_qris'
  | 'generated_bca_va'
  | 'generated_product_link';

export interface GeneratedQrDescriptor {
  ok: true;
  mode: PosQrMode;
  qrSource: QrImageSourceType;
  title: string;
  subtitle: string;
  priceLabel: string;
  payload: string;
  caption: string;
  downloadBaseName: string;
  certificationBadge?: string;
  uploadedQrImageDataUrl?: string;
  customBrandLogoDataUrl?: string;
}

export interface QrDescriptorError {
  ok: false;
  error: string;
}

export type QrDescriptorResult = GeneratedQrDescriptor | QrDescriptorError;

export function flattenStoreProducts(
  store: StoreBot
): Array<{ categoryName: string; item: ProductItem }> {
  return store.categories.flatMap((cat) =>
    cat.items.map((item) => ({ categoryName: cat.name, item }))
  );
}

export function buildQrDownloadFilename(
  storeId: string,
  mode: PosQrMode,
  label: string,
  variant: 'qr' | 'card'
): string {
  const safeStore = storeId.replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 16) || 'store';
  const safeLabel = label
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  const modeSlug = mode === 'quick_pay' ? 'QuickPay' : 'ProductLink';
  const variantSlug = variant === 'card' ? 'Card' : 'QR';
  return `TSN_${safeStore}_${modeSlug}_${safeLabel || 'Item'}_${variantSlug}.png`;
}

/**
 * Computes EMVCo Merchant-Presented Mode (QRIS BI/ASPI standard) Tag 63 checksum:
 * CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF, uppercase 4-hex).
 */
export function computeEmvCoCrc16(payloadWithTag63Header: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadWithTag63Header.length; i += 1) {
    crc ^= (payloadWithTag63Header.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface EmvCoTlvEntry {
  tag: string;
  value: string;
}

export function parseEmvCoTlvEntries(rawPayload: string): EmvCoTlvEntry[] | null {
  const clean = rawPayload.trim();
  if (clean.length < 16) return null;
  const entries: EmvCoTlvEntry[] = [];
  let cursor = 0;

  while (cursor < clean.length) {
    if (cursor + 4 > clean.length) return null;
    const tag = clean.slice(cursor, cursor + 2);
    const lenStr = clean.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      return null;
    }
    const len = Number(lenStr);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > clean.length) return null;
    const value = clean.slice(valueStart, valueEnd);
    entries.push({ tag, value });
    cursor = valueEnd;
  }

  return entries;
}

function serializeEmvCoTlvEntries(entries: EmvCoTlvEntry[]): string {
  return entries
    .map(({ tag, value }) => `${tag}${String(value.length).padStart(2, '0')}${value}`)
    .join('');
}

export interface EmvCoValidationResult {
  valid: boolean;
  error?: string;
  merchantName?: string;
  merchantCity?: string;
  nmid?: string;
}

/**
 * Validates an official Bank Indonesia ASPI QRIS EMVCo Merchant-Presented Mode string:
 * - Tag 00 = '01' (Payload Format Indicator)
 * - Tag 26..51 present (Merchant Account Information)
 * - Tag 53 = '360' (IDR currency)
 * - Tag 58 = 'ID' (Country code Indonesia)
 * - Tag 59 (Merchant Name) & Tag 60 (Merchant City)
 * - Tag 63 exact CRC-16/CCITT-FALSE checksum match
 */
export function validateEmvCoQrisPayload(rawPayload: string): EmvCoValidationResult {
  const trimmed = rawPayload.trim();
  const entries = parseEmvCoTlvEntries(trimmed);
  if (!entries) {
    return {
      valid: false,
      error: 'Invalid EMVCo MPM QRIS TLV structure. Paste the exact string from QRMS / BCA Merchant.',
    };
  }

  const byTag = new Map<string, string>(entries.map((e) => [e.tag, e.value]));
  if (byTag.get('00') !== '01') {
    return { valid: false, error: 'EMVCo Tag 00 must be "01".' };
  }
  const hasMerchantAccount = entries.some((e) => {
    const num = Number(e.tag);
    return num >= 26 && num <= 51 && e.value.length >= 6;
  });
  if (!hasMerchantAccount) {
    return {
      valid: false,
      error: 'EMVCo QRIS missing acquirer Merchant Account Information (Tag 26–51).',
    };
  }
  if (byTag.get('53') !== '360') {
    return { valid: false, error: 'QRIS Currency Code (Tag 53) must be "360" (IDR).' };
  }
  if (byTag.get('58') !== 'ID') {
    return { valid: false, error: 'QRIS Country Code (Tag 58) must be "ID".' };
  }
  if (!byTag.get('59')) {
    return { valid: false, error: 'QRIS Merchant Name (Tag 59) is required.' };
  }
  if (!byTag.get('60')) {
    return { valid: false, error: 'QRIS Merchant City (Tag 60) is required.' };
  }

  const crcEntry = entries[entries.length - 1];
  if (!crcEntry || crcEntry.tag !== '63' || !/^[0-9A-F]{4}$/i.test(crcEntry.value)) {
    return { valid: false, error: 'QRIS payload must end with Tag 63 4-character hex CRC.' };
  }

  const bodyWithoutCrcVal = trimmed.slice(0, trimmed.length - 4);
  const expectedCrc = computeEmvCoCrc16(bodyWithoutCrcVal);
  if (crcEntry.value.toUpperCase() !== expectedCrc) {
    return {
      valid: false,
      error: `QRIS Tag 63 CRC-16 mismatch (expected ${expectedCrc}, got ${crcEntry.value.toUpperCase()}).`,
    };
  }

  return {
    valid: true,
    merchantName: byTag.get('59'),
    merchantCity: byTag.get('60'),
    nmid: byTag.get('51')?.slice(0, 36),
  };
}

/**
 * Helper to construct a certified static EMVCo MPM QRIS string from merchant metadata
 * or update an existing verified static QRIS payload to a Dynamic Transaction QRIS (Tag 01='12', Tag 54=amount).
 */
export function buildEmvCoQrisPayloadFromStatic(params: {
  staticOrBasePayload: string;
  amountIDR?: number;
  referenceCode?: string;
}): string {
  const entries = parseEmvCoTlvEntries(params.staticOrBasePayload.trim());
  if (!entries) {
    throw new Error('Cannot parse certified EMVCo static QRIS payload.');
  }

  const filtered = entries.filter((e) => e.tag !== '63' && e.tag !== '54' && e.tag !== '01');
  const nextEntries: EmvCoTlvEntry[] = [];

  for (const entry of filtered) {
    nextEntries.push(entry);
    if (entry.tag === '00') {
      nextEntries.push({
        tag: '01',
        value: params.amountIDR && params.amountIDR > 0 ? '12' : '11',
      });
    }
    if (entry.tag === '53' && params.amountIDR && params.amountIDR > 0) {
      nextEntries.push({ tag: '54', value: String(Math.round(params.amountIDR)) });
    }
  }

  if (params.referenceCode && params.referenceCode.trim()) {
    const cleanRef = params.referenceCode.trim().replace(/[^a-zA-Z0-9\-_.]/g, '').slice(0, 25);
    if (cleanRef) {
      const refSubTag = `05${String(cleanRef.length).padStart(2, '0')}${cleanRef}`;
      const existing62Index = nextEntries.findIndex((e) => e.tag === '62');
      if (existing62Index >= 0) {
        nextEntries[existing62Index] = { tag: '62', value: refSubTag };
      } else {
        nextEntries.push({ tag: '62', value: refSubTag });
      }
    }
  }

  const unsigned = `${serializeEmvCoTlvEntries(nextEntries)}6304`;
  const crc = computeEmvCoCrc16(unsigned);
  return `${unsigned}${crc}`;
}

export function createSampleCertifiedEmvCoQris(params: {
  nmid: string;
  merchantName: string;
  merchantCity: string;
  acquirerDomain?: string;
}): string {
  const domain = params.acquirerDomain ?? 'ID.CO.BCA.WWW';
  const cleanNmid = params.nmid.trim().toUpperCase();
  const tag26Val =
    `00${String(domain.length).padStart(2, '0')}${domain}` +
    `01${String(18).padStart(2, '0')}936000140000881234` +
    `02${String(cleanNmid.length).padStart(2, '0')}${cleanNmid}` +
    `0303UMI`;

  const entries: EmvCoTlvEntry[] = [
    { tag: '00', value: '01' },
    { tag: '01', value: '11' },
    { tag: '26', value: tag26Val },
    { tag: '52', value: '5732' },
    { tag: '53', value: '360' },
    { tag: '58', value: 'ID' },
    { tag: '59', value: params.merchantName.trim().toUpperCase().slice(0, 25) },
    { tag: '60', value: params.merchantCity.trim().toUpperCase().slice(0, 15) },
    { tag: '61', value: '10730' },
  ];

  const unsigned = `${serializeEmvCoTlvEntries(entries)}6304`;
  return `${unsigned}${computeEmvCoCrc16(unsigned)}`;
}

export interface MerchantCertValidationInput {
  mode: MerchantCertificationMode;
  acquirerName: string;
  merchantName: string;
  merchantCity: string;
  nmid?: string;
  bcaCorporateId?: string;
  virtualAccountNumber?: string;
  settlementAccountLast4: string;
  settlementHolderName: string;
  nibOrNpwp?: string;
  uploadedQrImageDataUrl?: string;
  customBrandLogoDataUrl?: string;
  emvcoStaticPayload?: string;
  counterLabel?: string;
}

export function validateMerchantPaymentCertificationInput(
  input: MerchantCertValidationInput
): { valid: boolean; error?: string } {
  if (!input.acquirerName.trim() || !input.merchantName.trim() || !input.merchantCity.trim()) {
    return {
      valid: false,
      error: 'Acquirer / Bank name, Registered Merchant Name, and Merchant City are required.',
    };
  }
  if (!/^\d{4}$/.test(input.settlementAccountLast4.trim())) {
    return {
      valid: false,
      error: 'Provide the last 4 digits of the verified business settlement bank account.',
    };
  }
  if (input.settlementHolderName.trim().length < 3) {
    return {
      valid: false,
      error: 'Settlement account holder name is required for merchant verification.',
    };
  }

  if (input.customBrandLogoDataUrl) {
    if (!/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(input.customBrandLogoDataUrl)) {
      return { valid: false, error: 'Custom brand logo must be a PNG, JPG, or WEBP image.' };
    }
  }

  if (input.mode === 'qris_uploaded_image') {
    const img = (input.uploadedQrImageDataUrl ?? '').trim();
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(img)) {
      return {
        valid: false,
        error: 'Upload your official QRIS image (PNG/JPG/WEBP from Merchant BCA / ASPI acquirer).',
      };
    }
    const nmid = (input.nmid ?? '').trim();
    if (nmid.length < 6) {
      return {
        valid: false,
        error: 'Enter your official QRIS NMID / Acquirer Merchant ID (e.g., ID1020030040056).',
      };
    }
    return { valid: true };
  }

  if (input.mode === 'qris_emvco_payload') {
    const raw = (input.emvcoStaticPayload ?? '').trim();
    const emvCheck = validateEmvCoQrisPayload(raw);
    if (!emvCheck.valid) {
      return { valid: false, error: emvCheck.error };
    }
    return { valid: true };
  }

  // bca_klikbca_va
  const corpId = (input.bcaCorporateId ?? '').trim();
  const vaNum = (input.virtualAccountNumber ?? '').replace(/\s+/g, '');
  if (corpId.length < 4 || corpId.length > 32) {
    return {
      valid: false,
      error: 'Enter your certified KlikBCA Bisnis Corporate ID / BCA Company Code.',
    };
  }
  if (!/^\d{8,20}$/.test(vaNum)) {
    return {
      valid: false,
      error:
        'Virtual Account number must be 8–20 numeric digits from your BCA / KlikBCA Bisnis agreement (placeholders like XXXX are blocked).',
    };
  }
  return { valid: true };
}

export function isStoreMerchantCertified(store: StoreBot): boolean {
  const cert = store.merchantPaymentCertification;
  if (!cert) return false;
  return validateMerchantPaymentCertificationInput(cert).valid;
}

/**
 * Builds a validated Quick-Pay QR code payload ONLY if the Business Owner has supplied
 * certified merchant payment credentials (uploaded official QRIS image, verified EMVCo QRIS,
 * or verified KlikBCA Bisnis Corporate ID + numeric VA).
 */
export function buildQuickPayQrPayload(params: {
  store: StoreBot;
  paymentMethod?: PaymentMethodConfig;
  amountIDR: number;
  referenceCode?: string;
  customerNote?: string;
  linkedProduct?: ProductItem | null;
  format?: QuickPayFormat;
}): QrDescriptorResult {
  const cert: MerchantPaymentCertification | undefined = params.store.merchantPaymentCertification;
  if (!cert || !validateMerchantPaymentCertificationInput(cert).valid) {
    return {
      ok: false,
      error:
        'Payment QR Blocked: This store does not have certified Business Owner merchant payment details (official QRIS upload, verified EMVCo NMID/TLV payload, or KlikBCA Bisnis VA). Only the Business Owner can certify merchant credentials.',
    };
  }

  const amount = Math.round(Number(params.amountIDR));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Enter a valid positive IDR payment amount.' };
  }
  if (amount > 1_000_000_000) {
    return { ok: false, error: 'Payment amount exceeds maximum single QR transaction limit.' };
  }

  const method =
    params.paymentMethod ??
    params.store.paymentMethods.find((m) => m.enabled) ??
    params.store.paymentMethods[0];
  if (!method) {
    return {
      ok: false,
      error: 'Enable at least one payment method before generating a Quick-Pay QR.',
    };
  }

  const cleanRef = (params.referenceCode ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9\-_/. ]+/g, '')
    .slice(0, 36);
  const cleanNote = (params.customerNote ?? '').trim().slice(0, 100);
  const effectiveRef = cleanRef || `QP-${params.store.id.toUpperCase()}-${amount}`;
  const priceLabel = formatIDR(amount);
  const format: QuickPayFormat = params.format ?? 'certified_merchant_qr';

  const whatsappChannel = params.store.channels.find((c) => c.type === 'whatsapp');

  if (format === 'whatsapp_pay_link' && whatsappChannel) {
    const certIdTag = cert.nmid
      ? `NMID ${cert.nmid}`
      : `KlikBCA ${cert.bcaCorporateId ?? ''} VA ${cert.virtualAccountNumber ?? ''}`;
    const waText = [
      `Halo ${cert.merchantName}, saya konfirmasi pembayaran terverifikasi:`,
      params.linkedProduct ? `Produk: ${params.linkedProduct.name}` : '',
      `Merchant: ${cert.acquirerName} (${certIdTag})`,
      `Total: ${priceLabel}`,
      `Ref: ${effectiveRef}`,
      cleanNote ? `Catatan: ${cleanNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const baseWa = buildWhatsAppUrl(whatsappChannel.value);
    return {
      ok: true,
      mode: 'quick_pay',
      qrSource: 'generated_product_link',
      title: params.linkedProduct
        ? `Quick-Pay · ${params.linkedProduct.name}`
        : `Quick-Pay · ${cert.merchantName}`,
      subtitle: `${cert.acquirerName} · ${certIdTag} · Ref ${effectiveRef}`,
      priceLabel,
      payload: `${baseWa}?text=${encodeURIComponent(waText)}`,
      caption: `Scan to confirm payment with ${cert.settlementHolderName} (**${cert.settlementAccountLast4})`,
      downloadBaseName: params.linkedProduct?.name || cert.merchantName,
      certificationBadge: `Verified ${cert.acquirerName}`,
      customBrandLogoDataUrl: cert.customBrandLogoDataUrl,
    };
  }

  if (cert.mode === 'qris_uploaded_image') {
    const referenceSummary = `QRIS-CERTIFIED|ACQUIRER=${cert.acquirerName}|NMID=${cert.nmid ?? ''}|MERCHANT=${cert.merchantName}|CITY=${cert.merchantCity}|AMT=${amount}|REF=${effectiveRef}`;
    return {
      ok: true,
      mode: 'quick_pay',
      qrSource: 'uploaded_merchant_image',
      title: params.linkedProduct
        ? `${cert.merchantName} · ${params.linkedProduct.name}`
        : `${cert.merchantName} · Official QRIS`,
      subtitle: `NMID ${cert.nmid ?? 'Verified'} · ${cert.acquirerName} (**${cert.settlementAccountLast4})`,
      priceLabel,
      payload: referenceSummary,
      caption: `Owner-uploaded static QRIS (${cert.counterLabel || 'Counter'}) · Show ${priceLabel} transfer receipt`,
      downloadBaseName: params.linkedProduct?.name || `QRIS_${cert.merchantName}`,
      certificationBadge: `Official Uploaded QRIS · ${cert.acquirerName}`,
      uploadedQrImageDataUrl: cert.uploadedQrImageDataUrl,
      customBrandLogoDataUrl: cert.customBrandLogoDataUrl,
    };
  }

  if (cert.mode === 'qris_emvco_payload' && cert.emvcoStaticPayload) {
    const dynamicEmvco = buildEmvCoQrisPayloadFromStatic({
      staticOrBasePayload: cert.emvcoStaticPayload,
      amountIDR: amount,
      referenceCode: effectiveRef,
    });
    return {
      ok: true,
      mode: 'quick_pay',
      qrSource: 'generated_emvco_qris',
      title: params.linkedProduct
        ? `QRIS Dynamic · ${params.linkedProduct.name}`
        : `QRIS Dynamic · ${cert.merchantName}`,
      subtitle: `EMVCo MPM (${cert.acquirerName}) · NMID ${cert.nmid ?? 'Verified'} · Ref ${effectiveRef}`,
      priceLabel,
      payload: dynamicEmvco,
      caption: `Bank Indonesia ASPI Dynamic QRIS · Settles to ${cert.settlementHolderName} (**${cert.settlementAccountLast4})`,
      downloadBaseName: params.linkedProduct?.name || `QRIS_${cert.merchantName}`,
      certificationBadge: `EMVCo QRIS CRC-16 Verified · ${cert.acquirerName}`,
      customBrandLogoDataUrl: cert.customBrandLogoDataUrl,
    };
  }

  // Certified KlikBCA Bisnis / BCA Virtual Account settlement instruction
  const vaPayload = [
    'KLIKBCA-VA://settle',
    `corp=${encodeURIComponent(cert.bcaCorporateId ?? '')}`,
    `va=${encodeURIComponent(cert.virtualAccountNumber ?? '')}`,
    `merchant=${encodeURIComponent(cert.merchantName)}`,
    `holder=${encodeURIComponent(cert.settlementHolderName)}`,
    `amount=${amount}`,
    'currency=IDR',
    `ref=${encodeURIComponent(effectiveRef)}`,
  ].join('&').replace('&', '?');

  return {
    ok: true,
    mode: 'quick_pay',
    qrSource: 'generated_bca_va',
    title: params.linkedProduct
      ? `BCA VA · ${params.linkedProduct.name}`
      : `KlikBCA VA · ${cert.merchantName}`,
    subtitle: `Corp ${cert.bcaCorporateId} · VA ${cert.virtualAccountNumber} · **${cert.settlementAccountLast4}`,
    priceLabel,
    payload: vaPayload,
    caption: `Certified KlikBCA Bisnis / m-BCA Virtual Account · Settlement: ${cert.settlementHolderName}`,
    downloadBaseName: params.linkedProduct?.name || `BCA_VA_${cert.merchantName}`,
    certificationBadge: `KlikBCA Bisnis Certified · Corp ${cert.bcaCorporateId}`,
    customBrandLogoDataUrl: cert.customBrandLogoDataUrl,
  };
}

/**
 * Builds a validated Product-Link QR code payload pointing to WhatsApp instant order,
 * an official store marketplace channel, or a custom validated HTTPS product URL.
 */
export function buildProductLinkQrPayload(params: {
  store: StoreBot;
  product?: ProductItem | null;
  destination: ProductLinkDestination;
  customUrl?: string;
  selectedChannelId?: string;
}): QrDescriptorResult {
  const product = params.product ?? flattenStoreProducts(params.store)[0]?.item;
  if (!product && params.destination !== 'custom_url') {
    return {
      ok: false,
      error: 'Select a product from the catalog to generate a Product-Link QR code.',
    };
  }

  const productName = product?.name ?? params.store.storeName;
  const priceLabel = product ? formatIDR(product.price) : 'Store Catalog';
  const brandLogo = params.store.merchantPaymentCertification?.customBrandLogoDataUrl;

  if (params.destination === 'custom_url') {
    const safeUrl = sanitizeSafeExternalUrl(params.customUrl ?? '');
    if (!safeUrl) {
      return {
        ok: false,
        error: 'Enter a valid HTTPS or HTTP product link (e.g., https://store.id/products/item-1).',
      };
    }
    return {
      ok: true,
      mode: 'product_link',
      qrSource: 'generated_product_link',
      title: productName,
      subtitle: `${params.store.storeName} · Direct Product Link`,
      priceLabel,
      payload: safeUrl,
      caption: 'Scan to open official product page',
      downloadBaseName: productName,
      customBrandLogoDataUrl: brandLogo,
    };
  }

  if (params.destination === 'marketplace') {
    const webChannels = params.store.channels.filter((c) => c.type !== 'whatsapp');
    const chosen =
      webChannels.find((c) => c.id === params.selectedChannelId) ?? webChannels[0];
    if (!chosen) {
      return {
        ok: false,
        error:
          'No marketplace or website channel configured for this store. Add one in WhatsApp & Marketplaces or use Custom HTTPS URL.',
      };
    }
    const safeBase = sanitizeSafeExternalUrl(chosen.value);
    if (!safeBase) {
      return {
        ok: false,
        error: `Channel "${chosen.name}" does not have a valid HTTPS URL.`,
      };
    }
    const productSlug = productName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const separator = safeBase.includes('?') ? '&' : '?';
    const payload = `${safeBase}${separator}item=${encodeURIComponent(productSlug)}&store=${encodeURIComponent(params.store.id)}`;

    return {
      ok: true,
      mode: 'product_link',
      qrSource: 'generated_product_link',
      title: productName,
      subtitle: `${chosen.name} · ${params.store.storeName}`,
      priceLabel,
      payload,
      caption: `Scan to view product on ${chosen.name}`,
      downloadBaseName: `${productName}_${chosen.logoBadge}`,
      customBrandLogoDataUrl: brandLogo,
    };
  }

  const waChannel = params.store.channels.find((c) => c.type === 'whatsapp');
  const waText = `Halo ${params.store.storeName}, saya ingin pesan ${productName} (${priceLabel}). Apakah stok masih tersedia?`;
  if (waChannel) {
    const baseWa = buildWhatsAppUrl(waChannel.value);
    return {
      ok: true,
      mode: 'product_link',
      qrSource: 'generated_product_link',
      title: productName,
      subtitle: `${params.store.storeName} · WhatsApp Instant Order`,
      priceLabel,
      payload: `${baseWa}?text=${encodeURIComponent(waText)}`,
      caption: 'Scan to chat & order directly on WhatsApp',
      downloadBaseName: productName,
      customBrandLogoDataUrl: brandLogo,
    };
  }

  const fallbackWeb = params.store.channels
    .map((c) => ({ channel: c, url: sanitizeSafeExternalUrl(c.value) }))
    .find((entry) => entry.url);
  if (fallbackWeb?.url) {
    return {
      ok: true,
      mode: 'product_link',
      qrSource: 'generated_product_link',
      title: productName,
      subtitle: `${params.store.storeName} · ${fallbackWeb.channel.name}`,
      priceLabel,
      payload: fallbackWeb.url,
      caption: `Scan to open ${fallbackWeb.channel.name}`,
      downloadBaseName: productName,
      customBrandLogoDataUrl: brandLogo,
    };
  }

  return {
    ok: false,
    error: 'Add a WhatsApp number or Marketplace URL in Channels, or switch to Custom HTTPS URL.',
  };
}
