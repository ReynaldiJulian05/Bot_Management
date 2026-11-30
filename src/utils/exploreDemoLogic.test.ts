import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_STORE_ID_PREFIX,
  buildDemoSandboxStoreTemplate,
  isDemoAccountExpired,
  isDemoAccountRecord,
  isDemoStoreExpired,
  isDemoStoreRecord,
} from './exploreDemoLogic';

test('buildDemoSandboxStoreTemplate creates an isolated online store with low-stock coverage', () => {
  const expiresAt = '2026-12-01T12:00:00.000Z';
  const store = buildDemoSandboxStoreTemplate({
    storeId: `${DEMO_STORE_ID_PREFIX}a1b2c3`,
    ownerUid: 'demo-biz-a1b2c3',
    ownerEmail: `demo.owner.a1b2c3@${DEMO_EMAIL_DOMAIN}`,
    ownerName: 'Demo Business Owner',
    applicationId: '1298450192837465901',
    publicKey: 'abcd1234',
    botPin: '4821',
    expiresAtIso: expiresAt,
  });

  assert.equal(store.id, 'demo-a1b2c3');
  assert.equal(store.status, 'online');
  assert.equal(store.isDemoStore, true);
  assert.equal(store.demoExpiresAt, expiresAt);
  assert.equal(store.categories.length, 2);
  const allItems = store.categories.flatMap((c) => c.items);
  assert.ok(allItems.length >= 4);
  assert.ok(allItems.some((item) => item.stock < (store.lowStockThreshold ?? 5)));
  assert.equal(store.discordConfig.botHandle, 'DemoStoreBot#4821');
});

test('demo expiry helpers identify expired and active demo accounts and stores', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const future = '2026-12-01T13:30:00.000Z';
  const past = '2026-12-01T11:59:00.000Z';

  assert.equal(
    isDemoAccountRecord({
      uid: 'demo-biz-1234',
      email: 'demo.owner.1234@demo.tsnchatbot.local',
      isDemoAccount: true,
    }),
    true
  );
  assert.equal(
    isDemoAccountRecord({
      uid: 'owner-reynaldi',
      email: 'reynaldijulian05@gmail.com',
      isDemoAccount: false,
    }),
    false
  );

  assert.equal(
    isDemoAccountExpired(
      {
        uid: 'demo-biz-1234',
        email: 'demo.owner.1234@demo.tsnchatbot.local',
        isDemoAccount: true,
        demoExpiresAt: future,
      },
      now
    ),
    false
  );
  assert.equal(
    isDemoAccountExpired(
      {
        uid: 'demo-wrk-1234',
        email: 'demo.staff.1234@demo.tsnchatbot.local',
        isDemoAccount: true,
        demoExpiresAt: past,
      },
      now
    ),
    true
  );

  assert.equal(
    isDemoStoreRecord({ id: 'demo-9988', isDemoStore: true }),
    true
  );
  assert.equal(
    isDemoStoreExpired(
      { id: 'demo-9988', isDemoStore: true, demoExpiresAt: past },
      now
    ),
    true
  );
  assert.equal(
    isDemoStoreExpired(
      { id: 'bot1', isDemoStore: false, demoExpiresAt: past },
      now
    ),
    false
  );
});
