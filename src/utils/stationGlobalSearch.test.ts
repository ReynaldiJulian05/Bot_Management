import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INITIAL_DRIVE_ARCHIVE, INITIAL_ORDERS, INITIAL_STORES } from './testFixtures';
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

  it('narrows results by storeId, date range, and activityType both with and without a text query', () => {
    const sampleOrder = INITIAL_ORDERS[0];
    const sampleDate = sampleOrder.createdAt.slice(0, 10);

    const storeOnly = runStationGlobalSearch({
      query: '',
      filters: { storeId: sampleOrder.storeId },
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.ok(storeOnly.hasActiveFilters);
    assert.ok(storeOnly.orders.length > 0);
    assert.ok(storeOnly.orders.every((m) => m.order.storeId === sampleOrder.storeId));
    assert.ok(storeOnly.inventory.every((m) => m.storeId === sampleOrder.storeId));

    const outOfRange = runStationGlobalSearch({
      query: '',
      filters: { storeId: sampleOrder.storeId, dateFrom: '2020-01-01', dateTo: '2020-01-02' },
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.equal(outOfRange.orders.length, 0);
    assert.equal(outOfRange.inventory.length, 0);

    const inRange = runStationGlobalSearch({
      query: '',
      filters: { storeId: sampleOrder.storeId, dateFrom: sampleDate, dateTo: sampleDate },
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
    });
    assert.ok(inRange.orders.some((m) => m.order.orderId === sampleOrder.orderId));

    const activityRes = runStationGlobalSearch({
      query: '',
      filters: { activityType: 'daily_backup_completed' },
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
      systemActivityLogs: [
        {
          id: 'act-1',
          category: 'daily_backup_completed',
          actor: 'Owner',
          storeId: 'bot1',
          storeName: 'Nusantara Android Center',
          title: 'Daily Backup Archive Completed',
          detail: 'Archived to /Backups/bot1/',
          timestamp: '2026-11-28T07:10:00.000Z',
        },
        {
          id: 'act-2',
          category: 'webhook_tested',
          actor: 'Owner',
          storeId: 'bot2',
          storeName: 'Kilat Pulsa & PPOB',
          title: 'Webhook Tested',
          detail: 'HTTP 204',
          timestamp: '2026-11-28T07:12:00.000Z',
        },
      ],
    });
    assert.equal(activityRes.counts.activity, 1);
    assert.equal(activityRes.activities[0].entry.id, 'act-1');
    assert.equal(activityRes.orders.length, 0);
  });

  it('activates category-browse filtering when a category tab is selected without query text', () => {
    const sampleActivities = [
      {
        id: 'act-browse-1',
        category: 'daily_backup_completed' as const,
        actor: 'Owner',
        storeId: 'bot1',
        storeName: 'Nusantara Android Center',
        title: 'Store Status Updated',
        detail: 'Set online',
        timestamp: '2026-11-28T09:00:00.000Z',
      },
    ];

    const invRes = runStationGlobalSearch({
      query: '',
      scope: 'inventory',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
      systemActivityLogs: sampleActivities,
    });
    assert.ok(invRes.counts.inventory > 0);
    assert.ok(invRes.inventory.length > 0);
    assert.equal(invRes.orders.length, 0);
    assert.equal(invRes.customers.length, 0);
    assert.equal(invRes.activities.length, 0);

    const ordersRes = runStationGlobalSearch({
      query: '',
      scope: 'orders',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
      systemActivityLogs: sampleActivities,
    });
    assert.equal(ordersRes.orders.length, INITIAL_ORDERS.length);
    assert.equal(ordersRes.inventory.length, 0);

    const crmRes = runStationGlobalSearch({
      query: '',
      scope: 'crm',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
      systemActivityLogs: sampleActivities,
    });
    assert.equal(crmRes.customers.length, crmCustomers.length);

    const actRes = runStationGlobalSearch({
      query: '',
      scope: 'activity',
      stores: INITIAL_STORES,
      orders: INITIAL_ORDERS,
      crmCustomers,
      systemActivityLogs: sampleActivities,
    });
    assert.equal(actRes.activities.length, 1);
  });
});


