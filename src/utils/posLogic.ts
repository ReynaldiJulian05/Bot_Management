import type {
  OrderLineItem,
  OrderRecord,
  PaymentMethodConfig,
  ProductItem,
  StoreBot,
} from '../types';

export interface NumberedProduct extends ProductItem {
  indexNumber: number;
  categoryName: string;
}

export function formatIDR(amount: number): string {
  const rounded = Math.max(0, Math.round(amount));
  return `Rp ${rounded.toLocaleString('id-ID')}`;
}

export function flattenStoreProducts(store: StoreBot): NumberedProduct[] {
  const result: NumberedProduct[] = [];
  let idx = 1;
  for (const cat of store.categories) {
    for (const item of cat.items) {
      result.push({
        ...item,
        indexNumber: idx++,
        categoryName: cat.name,
      });
    }
  }
  return result;
}

/**
 * Parses customer chat input such as "1", "1, 2", "buy 1 and 2", "pilih 2 & 3", "#1 #2"
 * into matching products from the store's numbered catalog.
 */
export function parseChatProductSelection(
  input: string,
  numberedProducts: NumberedProduct[]
): NumberedProduct[] {
  const trimmed = input.trim();
  if (!trimmed || numberedProducts.length === 0) return [];

  // Only trigger numeric parsing when user explicitly sends numbers or buying phrasing
  const isPureNumericList = /^[\s,#&]+|\d+(?:\s*(?:,|&|\band\b|\bdan\b|\+|\s)\s*#?\d+)*$/i.test(
    trimmed
  );
  const hasBuyCommand =
    /(buy|beli|order|pesan|select|pilih|add|tambah|product|produk|item|nomor|no\.?)/i.test(
      trimmed
    );

  if (!isPureNumericList && !hasBuyCommand) {
    return [];
  }

  const matches = trimmed.match(/\b\d+\b/g);
  if (!matches) return [];

  const seen = new Set<number>();
  const picked: NumberedProduct[] = [];
  for (const rawNum of matches) {
    const num = Number.parseInt(rawNum, 10);
    if (!Number.isFinite(num) || seen.has(num)) continue;
    const found = numberedProducts.find((p) => p.indexNumber === num);
    if (found) {
      seen.add(num);
      picked.push(found);
    }
  }
  return picked;
}

export function getSortedPaymentMethods(
  methods: PaymentMethodConfig[]
): PaymentMethodConfig[] {
  return [...methods].sort((a, b) => a.order - b.order);
}

export function getActivePaymentMethods(
  methods: PaymentMethodConfig[]
): PaymentMethodConfig[] {
  return getSortedPaymentMethods(methods).filter((m) => m.enabled);
}

export function reorderPaymentMethod(
  methods: PaymentMethodConfig[],
  methodId: string,
  direction: 'up' | 'down'
): PaymentMethodConfig[] {
  const sorted = getSortedPaymentMethods(methods);
  const idx = sorted.findIndex((m) => m.id === methodId);
  if (idx === -1) return sorted;

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= sorted.length) return sorted;

  const swapped = [...sorted];
  const temp = swapped[idx];
  swapped[idx] = swapped[targetIdx];
  swapped[targetIdx] = temp;

  return swapped.map((item, i) => ({ ...item, order: i }));
}

export function calculateOrderTotals(
  items: OrderLineItem[],
  store: StoreBot,
  selectedZoneId?: string,
  ongkirOverride?: { fee: number; label: string } | null
): {
  subtotal: number;
  deliveryFee: number;
  total: number;
  requiresShipping: boolean;
  selectedZoneLabel: string;
} {
  const subtotal = items.reduce(
    (sum, item) => sum + Math.max(0, item.unitPrice) * Math.max(1, item.quantity),
    0
  );

  const flat = flattenStoreProducts(store);
  const allItemsDigital =
    items.length > 0 &&
    items.every((line) => flat.find((p) => p.id === line.productId)?.isDigitalOnly);

  const requiresShipping = Boolean(store.requiresShipping) && !allItemsDigital;
  if (!requiresShipping) {
    return {
      subtotal,
      deliveryFee: 0,
      total: subtotal,
      requiresShipping: false,
      selectedZoneLabel: 'Digital / No Shipping Required',
    };
  }

  if (ongkirOverride) {
    const deliveryFee = Math.max(0, Math.round(ongkirOverride.fee));
    return {
      subtotal,
      deliveryFee,
      total: subtotal + deliveryFee,
      requiresShipping: true,
      selectedZoneLabel: ongkirOverride.label,
    };
  }

  const zone =
    store.deliveryZones.find((z) => z.id === selectedZoneId) ??
    store.deliveryZones[0];
  const deliveryFee = zone ? Math.max(0, zone.fee) : 0;

  return {
    subtotal,
    deliveryFee,
    total: subtotal + deliveryFee,
    requiresShipping: true,
    selectedZoneLabel: zone ? `${zone.label} (${zone.distanceRange})` : 'Standard',
  };
}

export const DISCORD_PERMISSION_FLAGS: Record<
  string,
  { label: string; bit: bigint; description: string }
> = {
  VIEW_CHANNEL: {
    label: 'View Channels',
    bit: 1n << 10n,
    description: 'Read store channels and customer support tickets',
  },
  SEND_MESSAGES: {
    label: 'Send Messages',
    bit: 1n << 11n,
    description: 'Reply to customer inquiries and post order receipts',
  },
  EMBED_LINKS: {
    label: 'Embed Links',
    bit: 1n << 14n,
    description: 'Render rich product cards, images, and tracking embeds',
  },
  ATTACH_FILES: {
    label: 'Attach Files',
    bit: 1n << 15n,
    description: 'Send invoice receipts and QRIS payment images',
  },
  READ_MESSAGE_HISTORY: {
    label: 'Read Message History',
    bit: 1n << 16n,
    description: 'Keep multi-turn context across ongoing conversations',
  },
  ADD_REACTIONS: {
    label: 'Add Reactions',
    bit: 1n << 6n,
    description: 'Confirm quick item taps and ticket acknowledgements',
  },
  SEND_MESSAGES_IN_THREADS: {
    label: 'Send Messages in Threads',
    bit: 1n << 38n,
    description: 'Handle private per-customer checkout threads cleanly',
  },
  CREATE_PRIVATE_THREADS: {
    label: 'Create Private Threads',
    bit: 1n << 36n,
    description: 'Open isolated checkout rooms for sensitive payment proofs',
  },
};

export function calculateDiscordPermissionBitfield(selectedKeys: string[]): string {
  let mask = 0n;
  for (const key of selectedKeys) {
    const flag = DISCORD_PERMISSION_FLAGS[key];
    if (flag) {
      mask |= flag.bit;
    }
  }
  return mask.toString();
}

export function buildDiscordInviteUrl(
  clientId: string,
  scopes: string[],
  selectedPermissionKeys: string[]
): string {
  const cleanId = clientId.replace(/[^0-9]/g, '') || '1298450192837465001';
  const safeScopes = scopes.length > 0 ? scopes : ['bot', 'applications.commands'];
  const permissions = calculateDiscordPermissionBitfield(selectedPermissionKeys);
  const scopeParam = encodeURIComponent(safeScopes.join(' '));
  return `https://discord.com/oauth2/authorize?client_id=${cleanId}&permissions=${permissions}&integration_type=0&scope=${scopeParam}`;
}

export function sanitizeSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function buildWhatsAppUrl(phoneOrUrl: string, prefillMessage?: string): string {
  const safeDirect = sanitizeSafeExternalUrl(phoneOrUrl);
  if (safeDirect && safeDirect.includes('wa.me')) {
    const sep = safeDirect.includes('?') ? '&' : '?';
    return prefillMessage
      ? `${safeDirect}${sep}text=${encodeURIComponent(prefillMessage)}`
      : safeDirect;
  }
  const digits = phoneOrUrl.replace(/[^0-9]/g, '');
  const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits || '6281234567890';
  return prefillMessage
    ? `https://wa.me/${normalized}?text=${encodeURIComponent(prefillMessage)}`
    : `https://wa.me/${normalized}`;
}

export function buildTransactionJournalReport(
  order: OrderRecord,
  store: StoreBot
): {
  summaryText: string;
  redirectUrl: string;
} {
  const itemLines = order.items
    .map((item) => `- ${item.productName} x${item.quantity} (${formatIDR(item.unitPrice)})`)
    .join('\n');

  const summaryText = [
    `[TSNChatbot Payment Dispute Report]`,
    `Store: ${store.storeName} (${store.id})`,
    `Order ID: ${order.orderId}`,
    `Purchased Code: ${order.purchaseCode}`,
    `Internet Transaction Journal: ${order.transactionJournalId}`,
    `Customer: ${order.customerName} (${order.customerId})`,
    `Payment Method: ${order.paymentMethodLabel}`,
    `Total Paid: ${formatIDR(order.total)}`,
    `Items:\n${itemLines}`,
    `Status: Payment submitted by customer, requesting manual admin verification.`,
  ].join('\n');

  const whatsappChannel = store.channels.find((c) => c.type === 'whatsapp');
  const redirectUrl = whatsappChannel
    ? buildWhatsAppUrl(whatsappChannel.value, summaryText)
    : sanitizeSafeExternalUrl(store.supportContactUrl) ??
      buildWhatsAppUrl('6281234567890', summaryText);

  return { summaryText, redirectUrl };
}

export const DEFAULT_PAYMENT_CATALOG: PaymentMethodConfig[] = [
  {
    id: 'qris',
    label: 'QRIS (All Banks & E-Wallets)',
    providerType: 'qris',
    accountHint: 'NMID Verified · Instant Confirmation',
    subtitle: 'Scan with GoPay, OVO, DANA, ShopeePay, BCA, Mandiri, BRI',
    enabled: true,
    order: 0,
  },
  {
    id: 'bca',
    label: 'BCA Virtual Account (KlikBCA Bisnis)',
    providerType: 'bank',
    accountHint: 'Auto-Generated Per Order',
    subtitle: 'Instant automated VA settlement',
    enabled: true,
    order: 1,
  },
  {
    id: 'mandiri',
    label: 'Bank Mandiri Virtual Account',
    providerType: 'bank',
    accountHint: 'Livin’ by Mandiri Compatible',
    subtitle: 'Bank transfer with automatic reconciliation',
    enabled: false,
    order: 2,
  },
  {
    id: 'gopay',
    label: 'GoPay Instant Checkout',
    providerType: 'ewallet',
    accountHint: 'Direct Mobile Deep-Link',
    subtitle: 'One-tap approval via Gojek app',
    enabled: false,
    order: 3,
  },
  {
    id: 'dana',
    label: 'DANA Digital Wallet',
    providerType: 'ewallet',
    accountHint: 'Direct E-Wallet Binding',
    subtitle: 'Zero admin fee instant wallet payment',
    enabled: true,
    order: 4,
  },
];

