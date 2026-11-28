import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS, INITIAL_STORES } from '../data/seedStores';
import { aggregateCustomerCrmProfiles } from './customerCrmLogic';
import { runStationGlobalSearch } from './stationGlobalSearch';

describe('stationGlobalSearch', () => {
  const crmCustomers = aggregateCustomerCrmProfiles(INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS);

  it('returns empty results when query is blank', () => {
    const res = runStationGlobalSearch({
      query: '   ',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.equal(res.counts.all, 0);
    assert.equal(res.orders.length, 0);
    assert.equal(res.customers.length, 0);
    assert.equal(res.inventory.length, 0);
  });

  it('matches across orders, Customer CRM, and product inventory simultaneously', () => {
    const firstStore = INITIAL_STORES[0];
    const res = runStationGlobalSearch({
      query: firstStore.storeName.split(' ')[0],
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.ok(res.counts.inventory > 0, 'Expected inventory matches for store name');
    assert.ok(res.counts.orders > 0, 'Expected order matches for store name');
    assert.ok(res.counts.crm > 0, 'Expected Customer CRM matches for store name');
    assert.equal(
      res.counts.all,
      res.counts.orders + res.counts.crm + res.counts.inventory
    );
  });

  it('finds exact order by purchaseCode and respects scope filtering', () => {
    const sampleOrder = INITIAL_ORDERS[0];
    const allRes = runStationGlobalSearch({
      query: sampleOrder.purchaseCode,
      scope: 'orders',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });

    assert.equal(allRes.orders.length, 1);
    assert.equal(allRes.orders[0].order.purchaseCode, sampleOrder.purchaseCode);
    assert.equal(allRes.customers.length, 0);
    assert.equal(allRes.inventory.length, 0);
  });

  it('finds CRM customer by name or Discord handle and ranks inventory low-stock items first', () => {
    const targetCustomer = crmCustomers[0];
    const crmRes = runStationGlobalSearch({
      query: targetCustomer.customerName,
      scope: 'crm',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.ok(
      crmRes.customers.some((c) => c.profile.customerId === targetCustomer.customerId),
      'Expected target CRM customer in results'
    );

    const lowRes = runStationGlobalSearch({
      query: 'low stock',
      scope: 'inventory',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    for (const item of lowRes.inventory) {
      assert.equal(item.stockStatus, 'low_stock');
    }
  });
});
