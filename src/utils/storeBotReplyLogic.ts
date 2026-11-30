import type { StoreBot } from '../types';
import {
  flattenStoreProducts,
  formatIDR,
  getActivePaymentMethods,
  type NumberedProduct,
} from './posLogic';

export interface DeterministicBotReplyParams {
  store: StoreBot;
  message: string;
  parsedProducts?: NumberedProduct[];
}

/**
 * Generates an instant, catalog-accurate store bot reply using purely deterministic
 * store rules (no external AI API keys or billing required).
 */
export function buildDeterministicStoreReply(params: DeterministicBotReplyParams): string {
  const { store, message } = params;
  const lower = message.trim().toLowerCase();
  const catalog = flattenStoreProducts(store);
  const parsedProducts = params.parsedProducts ?? [];

  if (parsedProducts.length > 0) {
    const lines = parsedProducts.map(
      (p) => `- #${p.indexNumber} ${p.name} — ${formatIDR(p.price)} (Stock: ${p.stock})`
    );
    const subtotal = parsedProducts.reduce((sum, p) => sum + p.price, 0);
    const shippingNote = store.requiresShipping
      ? 'Select your delivery zone and payment method in the checkout panel on the right to complete your order.'
      : 'Digital fulfillment is instant with Rp0 delivery fee — pick your payment method on the right to complete checkout.';

    return [
      `Added ${parsedProducts.length} ${parsedProducts.length === 1 ? 'item' : 'items'} to your live checkout cart:`,
      ...lines,
      `Estimated item subtotal: ${formatIDR(subtotal)}. ${shippingNote}`,
    ].join('\n');
  }

  if (
    /\b(error|failed|gagal|dispute|sudah bayar|already paid|refund|stuck|timeout|komplain)\b/.test(
      lower
    )
  ) {
    return [
      `If your transaction encountered an error, please click "Refresh Transaction" first to re-check payment settlement.`,
      `If you have already paid, click "Report Paid Issue to Admin" so your Purchased Code and Internet Transaction Journal are forwarded directly to ${store.supportContactLabel}.`,
    ].join(' ');
  }

  if (
    /\b(track|tracking|paket|package|resi|awb|jne|j&t|jnt|sicepat|anteraja|expedition|kurir)\b/.test(
      lower
    )
  ) {
    if (!store.requiresShipping) {
      return `${store.storeName} delivers digital items/services instantly inside Discord — no physical shipping or courier tracking number is required.`;
    }
    return `For physical orders from ${store.storeName}, you can check real-time JNE, J&T, SiCepat, or AnterAja package location directly inside the Expedition Tracker tab without downloading any extra app. Just share or click your waybill (AWB) from your order receipt.`;
  }

  if (/\b(hour|hours|open|close|buka|tutup|jam|schedule|jadwal)\b/.test(lower)) {
    const loc =
      store.requiresShipping && store.storeLocationEnabled && store.storeLocation
        ? ` Store location: ${store.storeLocation}.`
        : '';
    return `${store.storeName} operating hours: ${store.operatingHours}.${loc}`;
  }

  if (/\b(pay|payment|bayar|qris|bca|mandiri|dana|ovo|gopay|transfer|metode)\b/.test(lower)) {
    const activePayments = getActivePaymentMethods(store.paymentMethods);
    if (activePayments.length === 0) {
      return `Payment methods for ${store.storeName} are currently being updated by the store admin.`;
    }
    const list = activePayments.map((m, i) => `${i + 1}. ${m.label} (${m.accountHint})`);
    return [
      `Accepted payment methods at ${store.storeName} (in priority order):`,
      ...list,
    ].join('\n');
  }

  if (/\b(ship|shipping|delivery|ongkir|tarif|berat|volum|kirim|alamat|address|zone|jarak)\b/.test(lower)) {
    if (!store.requiresShipping) {
      return `${store.storeName} is configured for instant digital fulfillment — no shipping address or delivery fee is required.`;
    }
    const zones = store.deliveryZones.map(
      (z) => `- ${z.label} (${z.distanceRange}): ${formatIDR(z.fee)}, ETA ${z.estimatedEta}`
    );
    return [
      `Delivery options for ${store.storeName}:`,
      ...(zones.length > 0 ? zones : ['- Standard courier rates calculated at checkout']),
      `You can also switch to Live Cek Ongkir in checkout (or Expedition Tracker → Cek Ongkir) to compare JNE, J&T, SiCepat, AnterAja, Lion Parcel, ID Express & Ninja Xpress by origin/destination kecamatan, actual weight, and volumetric dimensions (P × L × T / 6000).`,
    ].join('\n');
  }

  if (
    /\b(whatsapp|wa|tokopedia|shopee|instagram|ig|contact|admin|cs|channel|marketplace|link)\b/.test(
      lower
    )
  ) {
    if (store.channels.length === 0) {
      return `You can reach ${store.supportContactLabel} for direct store support.`;
    }
    const channels = store.channels.map((c) => `- ${c.name}: ${c.value}`);
    return [`Official channels for ${store.storeName}:`, ...channels].join('\n');
  }

  if (
    /\b(product|products|catalog|menu|sell|jual|harga|price|stock|stok|beli|buy|order|list|item)\b/.test(
      lower
    )
  ) {
    if (catalog.length === 0) {
      return `${store.storeName} does not have products listed yet. Add items in Store POS & Catalog.`;
    }
    const lines = catalog.map(
      (p) => `#${p.indexNumber}. ${p.name} — ${formatIDR(p.price)} (Stock: ${p.stock})`
    );
    return [
      `${store.storeName} Catalog (tap any card above or type item numbers like "1" or "1 and 2" to add to cart):`,
      ...lines,
    ].join('\n');
  }

  return [
    `Welcome to ${store.storeName}! I can help you browse products, check operating hours, review payment methods, or track shipments.`,
    `Type an item number (e.g., "1" or "buy 1 and 2"), ask "What products do you sell?", or ask about hours, payment, or delivery.`,
  ].join(' ');
}
