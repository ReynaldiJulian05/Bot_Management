import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_STORES } from './testFixtures';
import { flattenStoreProducts, parseChatProductSelection } from './posLogic';
import { buildDeterministicStoreReply } from './storeBotReplyLogic';

test('buildDeterministicStoreReply handles numbered item cart additions accurately', () => {
  const store = INITIAL_STORES[0];
  const numbered = flattenStoreProducts(store);
  const parsed = parseChatProductSelection('buy 1 and 2', numbered);

  const reply = buildDeterministicStoreReply({
    store,
    message: 'buy 1 and 2',
    parsedProducts: parsed,
  });

  assert.match(reply, /Added 2 items to your live checkout cart/i);
  assert.ok(reply.includes(numbered[0].name));
  assert.ok(reply.includes(numbered[1].name));
});

test('buildDeterministicStoreReply answers hours, catalog, payments, shipping, and tracking deterministically', () => {
  const physicalStore = INITIAL_STORES[0];
  const digitalStore = INITIAL_STORES[1];

  const hoursReply = buildDeterministicStoreReply({
    store: physicalStore,
    message: 'What are your operating hours?',
  });
  assert.ok(hoursReply.includes(physicalStore.operatingHours));

  const catalogReply = buildDeterministicStoreReply({
    store: physicalStore,
    message: 'What products do you sell?',
  });
  assert.match(catalogReply, /#1\./);

  const paymentReply = buildDeterministicStoreReply({
    store: physicalStore,
    message: 'What payment methods do you accept?',
  });
  assert.match(paymentReply, /QRIS|BCA|DANA/i);

  const physicalTrack = buildDeterministicStoreReply({
    store: physicalStore,
    message: 'How do I track my JNE package?',
  });
  assert.match(physicalTrack, /Expedition Tracker/i);

  const digitalShip = buildDeterministicStoreReply({
    store: digitalStore,
    message: 'How much is shipping?',
  });
  assert.match(digitalShip, /no shipping address or delivery fee/i);
});

test('buildDeterministicStoreReply provides transaction error recovery guidance', () => {
  const store = INITIAL_STORES[0];
  const reply = buildDeterministicStoreReply({
    store,
    message: 'My payment failed after I already paid',
  });
  assert.match(reply, /Refresh Transaction/i);
  assert.match(reply, /Internet Transaction Journal/i);
});
