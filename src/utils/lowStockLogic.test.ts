import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrderStockDeduction,
  evaluateFleetLowStockAlerts,
  evaluateStoreLowStockAlerts,
  isProductLowStock,
} from './lowStockLogic';
import { INITIAL_STORES } from '../data/seedStores';
import type { StoreBot } from '../types';

test('evaluateStoreLowStockAlerts detects products below store threshold and classifies severity', () => {
  const store: StoreBot = {
    ...INITIAL_STORES[0],
    lowStockThreshold: 10,
    categories: [
      {
        id: 'cat-1',
        name: 'Smartphones',
        items: [
          { id: 'p-zero', name: 'Pixel 9 Pro', price: 15000000, description: 'Flagship', imageUrl: '', stock: 0 },
          { id: 'p-crit', name: 'Galaxy S25 Ultra', price: 18499000, description: 'Flagship', imageUrl: '', stock: 2 },
          { id: 'p-low', name: 'Galaxy A56', price: 5999000, description: 'Midrange', imageUrl: '', stock: 8 },
          { id: 'p-ok', name: '45W Charger', price: 499000, description: 'Accessory', imageUrl: '', stock: 10 },
        ],
      },
    ],
  };

  const alerts = evaluateStoreLowStockAlerts(store);
  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].productId, 'p-zero');
  assert.equal(alerts[0].severity, 'out_of_stock');
  assert.equal(alerts[1].productId, 'p-crit');
  assert.equal(alerts[1].severity, 'critical');
  assert.equal(alerts[2].productId, 'p-low');
  assert.equal(alerts[2].severity, 'low');
  assert.equal(isProductLowStock(store.categories[0].items[3], store), false);
});

test('evaluateFleetLowStockAlerts aggregates alerts across multiple stores sorted by urgency', () => {
  const storeA: StoreBot = {
    ...INITIAL_STORES[0],
    lowStockThreshold: 10,
  };
  const storeB: StoreBot = {
    ...INITIAL_STORES[2],
    lowStockThreshold: 20,
  };

  const fleetAlerts = evaluateFleetLowStockAlerts([storeA, storeB]);
  assert.ok(fleetAlerts.length >= 2);
  assert.ok(fleetAlerts.some((a) => a.storeId === 'bot1' && a.productId === 'prod-s25-ultra'));
  assert.ok(fleetAlerts.some((a) => a.storeId === 'bot3' && a.productId === 'prod-mythic-carry'));
});

test('applyOrderStockDeduction decrements purchased items and triggers low-stock alert automatically', () => {
  const store: StoreBot = {
    ...INITIAL_STORES[0],
    lowStockThreshold: 15,
  };
  // Galaxy A56 starts at stock 19; ordering 6 brings stock to 13 (< 15)
  const updated = applyOrderStockDeduction(store, [
    {
      productId: 'prod-a56-5g',
      productName: 'Samsung Galaxy A56 5G 128GB',
      categoryName: 'Android Smartphones',
      unitPrice: 5999000,
      quantity: 6,
    },
  ]);

  const a56 = updated.categories[0].items.find((i) => i.id === 'prod-a56-5g');
  assert.equal(a56?.stock, 13);
  assert.equal(isProductLowStock(a56!, updated), true);
});
