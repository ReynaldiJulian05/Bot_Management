import type { PaymentMethodConfig, ProductItem, StoreBot } from '../types';
import {
  buildWhatsAppUrl,
  formatIDR,
  sanitizeSafeExternalUrl,
} from './posLogic';

export type PosQrMode = 'quick_pay' | 'product_link';
export type ProductLinkDestination = 'whatsapp_order' | 'marketplace' | 'custom_url';
export type QuickPayFormat = 'pos_payload' | 'whatsapp_pay_link';

export interface GeneratedQrDescriptor {
  ok: true;
  mode: PosQrMode;
  title: string;
  subtitle: string;
  priceLabel: string;
  payload: string;
  caption: string;
  downloadBaseName: string;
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
 * Builds a validated Quick-Pay QR code payload for POS counter checkout or WhatsApp payment confirmation.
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
      error: 'Enable at least one payment method in Payment Methods before generating a Quick-Pay QR.',
    };
  }

  const cleanRef = (params.referenceCode ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9\-_/. ]+/g, '')
    .slice(0, 36);
  const cleanNote = (params.customerNote ?? '').trim().slice(0, 100);
  const effectiveRef = cleanRef || `QP-${params.store.id.toUpperCase()}-${amount}`;
  const priceLabel = formatIDR(amount);
  const format: QuickPayFormat = params.format ?? 'pos_payload';

  const whatsappChannel = params.store.channels.find((c) => c.type === 'whatsapp');

  let payload: string;
  let caption: string;

  if (format === 'whatsapp_pay_link' && whatsappChannel) {
    const waText = [
      `Halo ${params.store.storeName}, saya ingin bayar Quick-Pay:`,
      params.linkedProduct ? `Produk: ${params.linkedProduct.name}` : '',
      `Metode: ${method.label} (${method.accountHint})`,
      `Total: ${priceLabel}`,
      `Ref: ${effectiveRef}`,
      cleanNote ? `Catatan: ${cleanNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const baseWa = buildWhatsAppUrl(whatsappChannel.value);
    payload = `${baseWa}?text=${encodeURIComponent(waText)}`;
    caption = `Scan to open WhatsApp Quick-Pay confirmation (${method.label})`;
  } else {
    // Structured universal POS Quick-Pay payload (clear, machine-parseable, high scan reliability)
    const parts = [
      'TSNPAY://checkout',
      `store=${encodeURIComponent(params.store.id)}`,
      `merchant=${encodeURIComponent(params.store.storeName)}`,
      `method=${encodeURIComponent(method.label)}`,
      `account=${encodeURIComponent(method.accountHint)}`,
      `amount=${amount}`,
      'currency=IDR',
      `ref=${encodeURIComponent(effectiveRef)}`,
    ];
    if (params.linkedProduct) {
      parts.push(`product=${encodeURIComponent(params.linkedProduct.name)}`);
    }
    if (cleanNote) {
      parts.push(`note=${encodeURIComponent(cleanNote)}`);
    }
    payload = `${parts[0]}?${parts.slice(1).join('&')}`;
    caption = `Scan to pay via ${method.label} · ${method.accountHint}`;
  }

  return {
    ok: true,
    mode: 'quick_pay',
    title: params.linkedProduct
      ? `Quick-Pay · ${params.linkedProduct.name}`
      : `Quick-Pay · ${method.label}`,
    subtitle: `${method.label} (${method.accountHint}) · Ref ${effectiveRef}`,
    priceLabel,
    payload,
    caption,
    downloadBaseName: params.linkedProduct?.name || method.label,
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
      title: productName,
      subtitle: `${params.store.storeName} · Direct Product Link`,
      priceLabel,
      payload: safeUrl,
      caption: 'Scan to open official product page',
      downloadBaseName: productName,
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
      title: productName,
      subtitle: `${chosen.name} · ${params.store.storeName}`,
      priceLabel,
      payload,
      caption: `Scan to view product on ${chosen.name}`,
      downloadBaseName: `${productName}_${chosen.logoBadge}`,
    };
  }

  // Default: WhatsApp instant product order link
  const waChannel = params.store.channels.find((c) => c.type === 'whatsapp');
  const waText = `Halo ${params.store.storeName}, saya ingin pesan ${productName} (${priceLabel}). Apakah stok masih tersedia?`;
  if (waChannel) {
    const baseWa = buildWhatsAppUrl(waChannel.value);
    return {
      ok: true,
      mode: 'product_link',
      title: productName,
      subtitle: `${params.store.storeName} · WhatsApp Instant Order`,
      priceLabel,
      payload: `${baseWa}?text=${encodeURIComponent(waText)}`,
      caption: 'Scan to chat & order directly on WhatsApp',
      downloadBaseName: productName,
    };
  }

  // Fallback if store has no WhatsApp channel: use first valid web channel
  const fallbackWeb = params.store.channels
    .map((c) => ({ channel: c, url: sanitizeSafeExternalUrl(c.value) }))
    .find((entry) => entry.url);
  if (fallbackWeb?.url) {
    return {
      ok: true,
      mode: 'product_link',
      title: productName,
      subtitle: `${params.store.storeName} · ${fallbackWeb.channel.name}`,
      priceLabel,
      payload: fallbackWeb.url,
      caption: `Scan to open ${fallbackWeb.channel.name}`,
      downloadBaseName: productName,
    };
  }

  return {
    ok: false,
    error: 'Add a WhatsApp number or Marketplace URL in Channels, or switch to Custom HTTPS URL.',
  };
}
