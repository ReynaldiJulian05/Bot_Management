import type {
  CustomerCrmProfile,
  CustomerCrmSummary,
  CustomerInteractionRecord,
  CustomerIntentTag,
  CustomerPurchaseRecord,
  CustomerSentimentBand,
  DriveArchiveFile,
  OrderRecord,
} from '../types';

export const SENTIMENT_BAND_META: Record<
  CustomerSentimentBand,
  { label: string; textClass: string; barClass: string }
> = {
  positive: {
    label: 'Positive',
    textClass: 'text-emerald-700',
    barClass: 'bg-emerald-600',
  },
  neutral: {
    label: 'Neutral',
    textClass: 'text-slate-700',
    barClass: 'bg-slate-500',
  },
  attention: {
    label: 'Needs Attention',
    textClass: 'text-rose-700',
    barClass: 'bg-rose-600',
  },
};

const INTENT_BASE_SENTIMENT: Record<CustomerIntentTag, number> = {
  'order-detail': 88,
  'product-inquiry': 74,
  question: 66,
  tracking: 64,
  complaint: 28,
  'payment-dispute': 22,
  'account-profile': 70,
};

const POSITIVE_KEYWORDS = [
  'thank',
  'thanks',
  'great',
  'fast',
  'awesome',
  'confirmed',
  'paid',
  'delivered',
  'instant',
  'helpful',
  'mantap',
  'terima kasih',
];

const NEGATIVE_KEYWORDS = [
  'error',
  'failed',
  'dispute',
  'refund',
  'broken',
  'missing',
  'delay',
  'delayed',
  'wrong',
  'problem',
  'complain',
  'already paid',
  'not received',
  'escalated',
];

interface ExtractedContact {
  discordHandle?: string;
  whatsapp?: string;
  email?: string;
  shippingAddress?: string;
}

function asCleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractTextFromArchivePayload(file: DriveArchiveFile): string {
  const payload = file.payload ?? {};
  const parts: string[] = [];

  if (Array.isArray(payload.transcript)) {
    for (const entry of payload.transcript) {
      if (entry && typeof entry === 'object') {
        const text = asCleanString((entry as { text?: unknown }).text);
        if (text) parts.push(text);
      }
    }
  }

  for (const key of ['note', 'message', 'summary', 'item', 'event', 'paymentMethod']) {
    const val = asCleanString(payload[key]);
    if (val) parts.push(val);
  }

  return parts.join(' ').trim();
}

function buildSnippetFromArchive(file: DriveArchiveFile): string {
  const payload = file.payload ?? {};
  if (Array.isArray(payload.transcript) && payload.transcript.length > 0) {
    const firstUser = payload.transcript.find(
      (m) => m && typeof m === 'object' && (m as { role?: unknown }).role === 'user'
    ) as { text?: unknown } | undefined;
    const firstText = asCleanString(firstUser?.text);
    if (firstText) return firstText.slice(0, 140);
  }

  const note = asCleanString(payload.note) ?? asCleanString(payload.message);
  if (note) return note.slice(0, 140);

  const item = asCleanString(payload.item);
  const purchaseCode = asCleanString(payload.purchaseCode);
  if (purchaseCode && item) return `Order ${purchaseCode} — ${item}`;
  if (purchaseCode) return `Completed order ${purchaseCode}`;

  return `Archived ${file.intentTag} (${file.recordType})`;
}

function extractContactFromPayload(payload: Record<string, unknown>): ExtractedContact {
  const contactObj =
    payload.contact && typeof payload.contact === 'object' && !Array.isArray(payload.contact)
      ? (payload.contact as Record<string, unknown>)
      : {};

  return {
    discordHandle:
      asCleanString(contactObj.discordHandle) ?? asCleanString(payload.discordHandle),
    whatsapp:
      asCleanString(contactObj.whatsapp) ??
      asCleanString(contactObj.phone) ??
      asCleanString(payload.whatsapp),
    email: asCleanString(contactObj.email) ?? asCleanString(payload.email),
    shippingAddress:
      asCleanString(contactObj.shippingAddress) ?? asCleanString(payload.shippingAddress),
  };
}

export function classifySentimentBand(score: number): CustomerSentimentBand {
  if (score >= 70) return 'positive';
  if (score >= 45) return 'neutral';
  return 'attention';
}

/**
 * Scores a single Google Drive archive interaction on a 0–100 sentiment scale
 * using its classified customer intent and transcript/event text signals.
 */
export function scoreArchiveInteractionSentiment(file: DriveArchiveFile): {
  score: number;
  band: CustomerSentimentBand;
} {
  let score = INTENT_BASE_SENTIMENT[file.intentTag] ?? 65;
  const textLower = extractTextFromArchivePayload(file).toLowerCase();

  let posHits = 0;
  for (const kw of POSITIVE_KEYWORDS) {
    if (textLower.includes(kw)) posHits += 1;
  }

  let negHits = 0;
  for (const kw of NEGATIVE_KEYWORDS) {
    if (textLower.includes(kw)) negHits += 1;
  }

  score += Math.min(12, posHits * 4);
  score -= Math.min(24, negHits * 8);

  const clamped = Math.max(5, Math.min(99, Math.round(score)));
  return {
    score: clamped,
    band: classifySentimentBand(clamped),
  };
}

function buildFallbackDiscordHandle(customerName: string, customerId: string): string {
  const slug = customerName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 18);
  const suffix = customerId.replace(/[^0-9]/g, '').slice(-4) || '0000';
  return `@${slug || 'customer'}#${suffix}`;
}

function summarizeSentimentReason(
  interactions: CustomerInteractionRecord[],
  purchases: CustomerPurchaseRecord[]
): string {
  const disputes = interactions.filter(
    (i) => i.intentTag === 'payment-dispute' || i.intentTag === 'complaint'
  ).length;
  if (disputes > 0) {
    return `${disputes} escalated ${disputes === 1 ? 'dispute/complaint' : 'disputes/complaints'} logged in Drive archives`;
  }
  if (purchases.length > 0) {
    return `${purchases.length} completed ${purchases.length === 1 ? 'order' : 'orders'} and ${interactions.length} archived ${interactions.length === 1 ? 'interaction' : 'interactions'}`;
  }
  const inquiries = interactions.filter((i) => i.intentTag === 'product-inquiry').length;
  if (inquiries > 0) {
    return `Active product interest (${inquiries} product ${inquiries === 1 ? 'inquiry' : 'inquiries'})`;
  }
  return `${interactions.length} general support ${interactions.length === 1 ? 'interaction' : 'interactions'} archived`;
}

/**
 * Aggregates unique customer contact details, deduplicated purchase history,
 * and interaction sentiment scores across Google Drive log archives and orders.
 * Excludes internal SYSTEM watchdog records.
 */
export function aggregateCustomerCrmProfiles(
  archiveFiles: DriveArchiveFile[],
  orders: OrderRecord[]
): CustomerCrmProfile[] {
  const map = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      discordHandle?: string;
      whatsapp?: string;
      email?: string;
      shippingAddress?: string;
      storesMap: Map<string, string>;
      purchasesByKey: Map<string, CustomerPurchaseRecord>;
      interactions: CustomerInteractionRecord[];
      lastInteractionAt: string;
    }
  >();

  const ensureCustomer = (customerId: string, customerName: string, createdAt: string) => {
    const cleanId = customerId.trim();
    let entry = map.get(cleanId);
    if (!entry) {
      entry = {
        customerId: cleanId,
        customerName: customerName.trim() || cleanId,
        storesMap: new Map(),
        purchasesByKey: new Map(),
        interactions: [],
        lastInteractionAt: createdAt,
      };
      map.set(cleanId, entry);
    } else if (createdAt > entry.lastInteractionAt) {
      entry.lastInteractionAt = createdAt;
    }
    return entry;
  };

  // 1. Ingest Orders first (richest line-item & shipping details)
  for (const ord of orders) {
    if (!ord.customerId || ord.customerId.toUpperCase() === 'SYSTEM') continue;
    const customer = ensureCustomer(ord.customerId, ord.customerName, ord.createdAt);
    customer.storesMap.set(ord.storeId, ord.storeName);
    if (ord.shippingAddress && !customer.shippingAddress) {
      customer.shippingAddress = ord.shippingAddress;
    }

    const itemsSummary =
      ord.items.map((item) => `${item.quantity}x ${item.productName}`).join(', ') ||
      'Store order';

    const dedupeKey = ord.purchaseCode || ord.orderId;
    customer.purchasesByKey.set(dedupeKey, {
      id: `ord-${ord.orderId}-${ord.purchaseCode}`,
      orderId: ord.orderId,
      purchaseCode: ord.purchaseCode,
      storeId: ord.storeId,
      storeName: ord.storeName,
      totalIDR: ord.total,
      paymentMethod: ord.paymentMethodLabel,
      status: ord.status,
      itemsSummary,
      createdAt: ord.createdAt,
      source: 'order_ledger',
      driveFileName: ord.driveFileName,
    });
  }

  // 2. Ingest Google Drive log archives (contact extraction, interactions, sentiment, archive-only orders)
  for (const file of archiveFiles) {
    if (
      !file.customerId ||
      file.customerId.toUpperCase() === 'SYSTEM' ||
      file.rootCategory === 'Accounts' ||
      file.recordType === 'account'
    ) {
      continue;
    }
    const customer = ensureCustomer(file.customerId, file.customerName, file.createdAt);
    customer.storesMap.set(file.storeId, file.storeName);

    const extracted = extractContactFromPayload(file.payload ?? {});
    if (extracted.discordHandle && !customer.discordHandle) {
      customer.discordHandle = extracted.discordHandle;
    }
    if (extracted.whatsapp && !customer.whatsapp) {
      customer.whatsapp = extracted.whatsapp;
    }
    if (extracted.email && !customer.email) {
      customer.email = extracted.email;
    }
    if (extracted.shippingAddress && !customer.shippingAddress) {
      customer.shippingAddress = extracted.shippingAddress;
    }

    const scored = scoreArchiveInteractionSentiment(file);
    customer.interactions.push({
      archiveId: file.id,
      fileName: file.fileName,
      folderPath: file.folderPath,
      storeId: file.storeId,
      storeName: file.storeName,
      intentTag: file.intentTag,
      recordType: file.recordType,
      createdAt: file.createdAt,
      snippet: buildSnippetFromArchive(file),
      sentimentScore: scored.score,
      sentimentBand: scored.band,
    });

    // Capture archived purchase records not already in the live order ledger
    if (file.recordType === 'order' || file.intentTag === 'order-detail') {
      const payload = file.payload ?? {};
      const purchaseCode = asCleanString(payload.purchaseCode);
      const dedupeKey = purchaseCode || file.recordId;
      if (!customer.purchasesByKey.has(dedupeKey)) {
        const totalNum =
          typeof payload.totalIDR === 'number' && Number.isFinite(payload.totalIDR)
            ? payload.totalIDR
            : typeof payload.total === 'number' && Number.isFinite(payload.total)
              ? payload.total
              : 0;
        const itemLabel =
          asCleanString(payload.item) ??
          (payload.digitalDelivery ? 'Digital Store Package' : 'Archived Store Order');
        customer.purchasesByKey.set(dedupeKey, {
          id: `arc-ord-${file.id}`,
          orderId: file.recordId,
          purchaseCode,
          storeId: file.storeId,
          storeName: file.storeName,
          totalIDR: totalNum,
          paymentMethod: asCleanString(payload.paymentMethod) ?? 'Recorded in Drive',
          status: 'paid',
          itemsSummary: itemLabel,
          createdAt: file.createdAt,
          source: 'drive_archive',
          driveFileName: file.fileName,
        });
      }
    }
  }

  // 3. Finalize profiles sorted by highest spend then most recent interaction
  const profiles: CustomerCrmProfile[] = [];
  for (const entry of map.values()) {
    const interactions = [...entry.interactions].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    const purchases = Array.from(entry.purchasesByKey.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );

    const avgInteractionScore =
      interactions.length > 0
        ? Math.round(
            interactions.reduce((acc, i) => acc + i.sentimentScore, 0) /
              interactions.length
          )
        : 75;

    // Slight positive boost for customers with confirmed paid purchases and no disputes
    const hasDispute = interactions.some(
      (i) => i.intentTag === 'payment-dispute' || i.intentTag === 'complaint'
    );
    const adjustedScore =
      !hasDispute && purchases.length > 0
        ? Math.min(98, avgInteractionScore + 4)
        : avgInteractionScore;

    const totalSpentIDR = purchases.reduce((sum, p) => sum + p.totalIDR, 0);

    profiles.push({
      customerId: entry.customerId,
      customerName: entry.customerName,
      discordHandle:
        entry.discordHandle ??
        buildFallbackDiscordHandle(entry.customerName, entry.customerId),
      whatsapp: entry.whatsapp,
      email: entry.email,
      shippingAddress: entry.shippingAddress,
      storesVisited: Array.from(entry.storesMap.entries()).map(([storeId, storeName]) => ({
        storeId,
        storeName,
      })),
      totalOrders: purchases.length,
      totalSpentIDR,
      interactionCount: interactions.length,
      sentimentScore: adjustedScore,
      sentimentBand: classifySentimentBand(adjustedScore),
      sentimentReason: summarizeSentimentReason(interactions, purchases),
      lastInteractionAt: entry.lastInteractionAt,
      purchases,
      interactions,
    });
  }

  return profiles.sort((a, b) => {
    if (b.totalSpentIDR !== a.totalSpentIDR) return b.totalSpentIDR - a.totalSpentIDR;
    return b.lastInteractionAt.localeCompare(a.lastInteractionAt);
  });
}

export function filterCustomerCrmProfiles(
  profiles: CustomerCrmProfile[],
  options: {
    searchQuery: string;
    storeId: string;
    sentimentBand: 'all' | CustomerSentimentBand;
  }
): CustomerCrmProfile[] {
  const q = options.searchQuery.trim().toLowerCase();
  return profiles.filter((profile) => {
    if (
      options.storeId !== 'all' &&
      !profile.storesVisited.some((s) => s.storeId === options.storeId)
    ) {
      return false;
    }

    if (
      options.sentimentBand !== 'all' &&
      profile.sentimentBand !== options.sentimentBand
    ) {
      return false;
    }

    if (!q) return true;
    return (
      profile.customerName.toLowerCase().includes(q) ||
      profile.customerId.toLowerCase().includes(q) ||
      profile.discordHandle.toLowerCase().includes(q) ||
      (profile.whatsapp?.toLowerCase().includes(q) ?? false) ||
      (profile.email?.toLowerCase().includes(q) ?? false) ||
      profile.storesVisited.some(
        (s) =>
          s.storeName.toLowerCase().includes(q) || s.storeId.toLowerCase().includes(q)
      )
    );
  });
}

export function summarizeCustomerCrm(profiles: CustomerCrmProfile[]): CustomerCrmSummary {
  const uniqueCustomers = profiles.length;
  const repeatCustomers = profiles.filter(
    (p) => p.totalOrders >= 2 || p.interactionCount >= 2
  ).length;
  const totalArchivedPurchases = profiles.reduce((acc, p) => acc + p.totalOrders, 0);
  const cumulativeCustomerSpendIDR = profiles.reduce((acc, p) => acc + p.totalSpentIDR, 0);
  const avgSentimentScore =
    uniqueCustomers > 0
      ? Math.round(
          profiles.reduce((acc, p) => acc + p.sentimentScore, 0) / uniqueCustomers
        )
      : 0;
  const attentionCustomersCount = profiles.filter(
    (p) => p.sentimentBand === 'attention'
  ).length;

  return {
    uniqueCustomers,
    repeatCustomers,
    totalArchivedPurchases,
    cumulativeCustomerSpendIDR,
    avgSentimentScore,
    attentionCustomersCount,
  };
}
