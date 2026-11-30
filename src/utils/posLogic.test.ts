import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscordInviteUrl,
  calculateDiscordPermissionBitfield,
  calculateOrderTotals,
  flattenStoreProducts,
  parseChatProductSelection,
  reorderPaymentMethod,
  sanitizeSafeExternalUrl,
} from './posLogic';
import type { PaymentMethodConfig, StoreBot } from '../types';

const sampleStore: StoreBot = {
  id: 'bot1',
  ownerUid: 'owner-biz-1',
  storeName: 'Nusantara Android',
  businessType: 'Android Seller',
  ownerName: 'Raka',
  status: 'online',
  operatingHours: 'Mon-Fri 09:00-17:00',
  greetingMessage: 'Hello!',
  storeLocationEnabled: true,
  storeLocation: 'Jakarta',
  requiresShipping: true,
  deliveryZones: [
    { id: 'z1', label: 'Local Courier', distanceRange: '0-5 km', fee: 12000, estimatedEta: '2h' },
    { id: 'z2', label: 'City Express', distanceRange: '5-15 km', fee: 25000, estimatedEta: 'Same day' },
  ],
  categories: [
    {
      id: 'c1',
      name: 'Smartphones',
      items: [
        { id: 'p1', name: 'Galaxy S25', price: 15000000, description: 'Flagship', imageUrl: '', stock: 5 },
        { id: 'p2', name: 'Galaxy A56', price: 5500000, description: 'Midrange', imageUrl: '', stock: 10 },
      ],
    },
  ],
  paymentMethods: [
    { id: 'qris', label: 'QRIS', providerType: 'qris', accountHint: 'QRIS', subtitle: 'Instant', enabled: true, order: 0 },
    { id: 'bca', label: 'BCA', providerType: 'bank', accountHint: 'VA', subtitle: 'Bank', enabled: true, order: 1 },
    { id: 'dana', label: 'DANA', providerType: 'ewallet', accountHint: 'Wallet', subtitle: 'App', enabled: true, order: 2 },
  ],
  channels: [],
  supportContactLabel: 'WhatsApp Admin',
  supportContactUrl: 'https://wa.me/628123456789',
  discordConfig: {
    applicationId: '123456789012345678',
    publicKey: 'abcd',
    oauthClientId: '123456789012345678',
    botHandle: 'NusantaraBot#1001',
    tokenConfigured: true,
    tokenFingerprint: 'MTI3...9xA',
    intents: { messageContent: true, guildMembers: true, guildPresences: false },
    installType: 'guild',
    selectedScopes: ['bot', 'applications.commands'],
    selectedPermissions: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS'],
  },
  stats: { activeChatsToday: 10, ordersThisMonth: 40, avgResponseMs: 320, uptimePct: 99.9 },
};

test('parseChatProductSelection parses numbered commands like "buy 1 and 2" and "1, 2"', () => {
  const flat = flattenStoreProducts(sampleStore);
  const pickedA = parseChatProductSelection('buy 1 and 2', flat);
  assert.deepEqual(
    pickedA.map((p) => p.id),
    ['p1', 'p2']
  );

  const pickedB = parseChatProductSelection('2', flat);
  assert.deepEqual(
    pickedB.map((p) => p.id),
    ['p2']
  );

  const ignored = parseChatProductSelection('What are your operating hours?', flat);
  assert.equal(ignored.length, 0);
});

test('reorderPaymentMethod swaps Play Store payment priorities cleanly', () => {
  const methods: PaymentMethodConfig[] = sampleStore.paymentMethods;
  const movedUp = reorderPaymentMethod(methods, 'dana', 'up');
  assert.deepEqual(
    movedUp.map((m) => m.id),
    ['qris', 'dana', 'bca']
  );
  assert.deepEqual(
    movedUp.map((m) => m.order),
    [0, 1, 2]
  );
});

test('calculateOrderTotals applies zone delivery fee for physical stores and omits fee for digital stores', () => {
  const physicalTotals = calculateOrderTotals(
    [{ productId: 'p1', productName: 'Galaxy S25', categoryName: 'Smartphones', unitPrice: 15000000, quantity: 1 }],
    sampleStore,
    'z2'
  );
  assert.equal(physicalTotals.requiresShipping, true);
  assert.equal(physicalTotals.deliveryFee, 25000);
  assert.equal(physicalTotals.total, 15025000);

  const digitalStore: StoreBot = { ...sampleStore, requiresShipping: false };
  const digitalTotals = calculateOrderTotals(
    [{ productId: 'p1', productName: 'Token PLN', categoryName: 'Tokens', unitPrice: 100000, quantity: 1 }],
    digitalStore,
    'z2'
  );
  assert.equal(digitalTotals.requiresShipping, false);
  assert.equal(digitalTotals.deliveryFee, 0);
  assert.equal(digitalTotals.total, 100000);
});

test('Discord permission bitfield and invite URL generator compute exact permissions and reject unsafe URLs', () => {
  // VIEW_CHANNEL (1024) + SEND_MESSAGES (2048) + EMBED_LINKS (16384) = 19456
  assert.equal(
    calculateDiscordPermissionBitfield(['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS']),
    '19456'
  );
  const url = buildDiscordInviteUrl(
    '123456789012345678',
    ['bot', 'applications.commands'],
    ['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS']
  );
  assert.ok(url.includes('client_id=123456789012345678'));
  assert.ok(url.includes('permissions=19456'));
  assert.equal(sanitizeSafeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeExternalUrl('https://tokopedia.com/nusantara'), 'https://tokopedia.com/nusantara');
});
