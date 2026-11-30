import { DEFAULT_PAYMENT_CATALOG } from './posLogic';
import type {
  ExploreDemoCredentials,
  StoreBot,
  UserAccountProfile,
} from '../types';

export const DEMO_SANDBOX_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const DEMO_STORE_ID_PREFIX = 'demo-';
export const DEMO_EMAIL_DOMAIN = 'demo.tsnchatbot.local';

export function isDemoStoreRecord(
  store: Pick<StoreBot, 'id' | 'isDemoStore'>
): boolean {
  return Boolean(store.isDemoStore || store.id.startsWith(DEMO_STORE_ID_PREFIX));
}

export function isDemoAccountRecord(
  account: Pick<UserAccountProfile, 'uid' | 'email' | 'isDemoAccount'>
): boolean {
  return Boolean(
    account.isDemoAccount ||
      account.uid.startsWith('demo-biz-') ||
      account.uid.startsWith('demo-wrk-') ||
      account.email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`)
  );
}

export function isDemoTimestampExpired(
  expiresAtIso?: string,
  nowMs: number = Date.now()
): boolean {
  if (!expiresAtIso || typeof expiresAtIso !== 'string') return false;
  const parsed = Date.parse(expiresAtIso);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}

export function isDemoAccountExpired(
  account: Pick<UserAccountProfile, 'uid' | 'email' | 'isDemoAccount' | 'demoExpiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (!isDemoAccountRecord(account)) return false;
  return isDemoTimestampExpired(account.demoExpiresAt, nowMs);
}

export function isDemoStoreExpired(
  store: Pick<StoreBot, 'id' | 'isDemoStore' | 'demoExpiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (!isDemoStoreRecord(store)) return false;
  return isDemoTimestampExpired(store.demoExpiresAt, nowMs);
}

/**
 * Builds an isolated, self-contained demo StoreBot populated with sample catalog items,
 * delivery zones, payment channels, and low-stock item alerts so new visitors can inspect
 * every dashboard surface immediately without real store provisioning or NIB verification.
 */
export function buildDemoSandboxStoreTemplate(params: {
  storeId: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  applicationId: string;
  publicKey: string;
  botPin: string;
  expiresAtIso: string;
}): StoreBot {
  const cleanStoreId = params.storeId.trim();

  return {
    id: cleanStoreId,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    maxWorkers: 3,
    storeName: 'Nusantara Gadget Studio (Demo)',
    businessType: 'Smartphones & Accessories (Demo Sandbox)',
    ownerName: params.ownerName,
    status: 'online',
    operatingHours: '09:00 - 21:00 WIB (Mon-Sun)',
    greetingMessage:
      'Welcome to Nusantara Gadget Studio (Demo)! Ask about catalog items, stock availability, or place a sample order.',
    storeLocationEnabled: true,
    storeLocation: 'Ruko Mangga Dua Mall Lt. 2, Jakarta Pusat (Demo Address)',
    originDistrictId: 'dki-jakarta-pusat',
    requiresShipping: true,
    lowStockThreshold: 5,
    isDemoStore: true,
    demoExpiresAt: params.expiresAtIso,
    deliveryZones: [
      {
        id: `zone-${cleanStoreId}-jkt`,
        label: 'Jabodetabek Same-Day Courier',
        distanceRange: '0 - 30 km',
        fee: 25000,
        estimatedEta: '3 - 6 hours',
      },
      {
        id: `zone-${cleanStoreId}-reg`,
        label: 'National Regular (JNE / J&T / SiCepat)',
        distanceRange: 'Domestic Indonesia',
        fee: 22000,
        estimatedEta: '1 - 3 business days',
      },
    ],
    categories: [
      {
        id: `cat-${cleanStoreId}-phones`,
        name: 'Smartphones',
        items: [
          {
            id: `prod-${cleanStoreId}-a56`,
            name: 'Galaxy A56 5G 128GB (Demo)',
            price: 5999000,
            description: '120Hz AMOLED display, 5000mAh battery, official demo catalog item.',
            imageUrl: '/src/assets/images/product_galaxy_a56_1795789155222.jpg',
            stock: 18,
          },
          {
            id: `prod-${cleanStoreId}-s25`,
            name: 'Flagship Pro 512GB (Demo)',
            price: 16499000,
            description: 'Flagship titanium smartphone with telephoto optics and fast charging.',
            imageUrl: '',
            stock: 3, // Deliberately below threshold (5) so Low-Stock Alerts light up immediately
          },
        ],
      },
      {
        id: `cat-${cleanStoreId}-acc`,
        name: 'Chargers & Audio',
        items: [
          {
            id: `prod-${cleanStoreId}-45w`,
            name: '45W PD Super Fast Charger (Demo)',
            price: 449000,
            description: 'Dual USB-C GaN travel adapter with braided cable.',
            imageUrl: '',
            stock: 14,
          },
          {
            id: `prod-${cleanStoreId}-buds`,
            name: 'Studio ANC Wireless Earbuds (Demo)',
            price: 1299000,
            description: 'Active noise cancellation with 32h charging case.',
            imageUrl: '',
            stock: 4,
          },
        ],
      },
    ],
    paymentMethods: DEFAULT_PAYMENT_CATALOG.map((item, idx) => ({
      ...item,
      enabled: item.id === 'qris' || item.id === 'bca' || item.id === 'dana',
      order: idx,
    })),
    channels: [
      {
        id: `ch-${cleanStoreId}-wa`,
        name: 'WhatsApp Official (Demo)',
        type: 'whatsapp',
        value: '6281200001234',
        logoBadge: 'WA',
        accentHex: '#16A34A',
      },
      {
        id: `ch-${cleanStoreId}-ig`,
        name: 'Instagram Shop (Demo)',
        type: 'instagram',
        value: 'https://instagram.com/tsnchatbot.demo',
        logoBadge: 'IG',
        accentHex: '#E11D48',
      },
    ],
    supportContactLabel: 'WhatsApp Demo Support Desk',
    supportContactUrl: 'https://wa.me/6281200001234',
    discordConfig: {
      applicationId: params.applicationId,
      publicKey: params.publicKey,
      oauthClientId: params.applicationId,
      botHandle: `DemoStoreBot#${params.botPin}`,
      tokenConfigured: false,
      tokenFingerprint: 'Demo Sandbox',
      intents: {
        messageContent: true,
        guildMembers: false,
        guildPresences: false,
      },
      installType: 'guild',
      selectedScopes: ['bot', 'applications.commands'],
      selectedPermissions: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS'],
    },
    stats: {
      activeChatsToday: 18,
      ordersThisMonth: 42,
      monthlyRevenueBase: 64500000,
      avgResponseMs: 245,
      uptimePct: 99.8,
    },
  };
}

export function resolveDemoCredentialForRole(
  demo: ExploreDemoCredentials,
  role: 'business_owner' | 'worker'
) {
  return role === 'business_owner' ? demo.businessOwner : demo.storeStaff;
}
