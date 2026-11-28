import type { CustomerCrmProfile, OrderRecord, StoreBot } from '../types';
import { DEFAULT_LOW_STOCK_THRESHOLD } from './lowStockLogic';
import { flattenStoreProducts } from './posLogic';

export type StationGlobalSearchScope = 'all' | 'orders' | 'crm' | 'inventory';

export interface StationSearchOrderMatch {
  order: OrderRecord;
  itemsSummary: string;
  matchedFields: string[];
}

export interface StationSearchCustomerMatch {
  profile: CustomerCrmProfile;
  matchedFields: string[];
}

export interface StationSearchInventoryMatch {
  storeId: string;
  storeName: string;
  categoryName: string;
  productId: string;
  productName: string;
  description: string;
  price: number;
  stock: number;
  lowStockThreshold: number;
  stockStatus: 'out_of_stock' | 'low_stock' | 'healthy';
  matchedFields: string[];
}

export interface StationGlobalSearchResult {
  query: string;
  normalizedQuery: string;
  scope: StationGlobalSearchScope;
  orders: StationSearchOrderMatch[];
  customers: StationSearchCustomerMatch[];
  inventory: StationSearchInventoryMatch[];
  counts: {
    all: number;
    orders: number;
    crm: number;
    inventory: number;
  };
}

function includesNormalized(value: string | undefined | null, query: string): boolean {
  if (!value) return false;
  return value.toLowerCase().includes(query);
}

/**
 * Filters across all store orders, aggregated Customer CRM entries, and product inventory items
 * across every managed store bot in the Main Station.
 */
export function runStationGlobalSearch(params: {
  query: string;
  scope?: StationGlobalSearchScope;
  stores: StoreBot[];
  orders: OrderRecord[];
  crmCustomers: CustomerCrmProfile[];
  maxPerCategory?: number;
}): StationGlobalSearchResult {
  const scope: StationGlobalSearchScope = params.scope ?? 'all';
  const normalizedQuery = params.query.trim().toLowerCase();
  const limit = params.maxPerCategory ?? 20;

  if (!normalizedQuery) {
    return {
      query: params.query,
      normalizedQuery: '',
      scope,
      orders: [],
      customers: [],
      inventory: [],
      counts: { all: 0, orders: 0, crm: 0, inventory: 0 },
    };
  }

  // 1. Search Store Orders
  const matchedOrders: StationSearchOrderMatch[] = [];
  for (const order of params.orders) {
    const itemsSummary =
      order.items.map((item) => `${item.quantity}x ${item.productName}`).join(', ') ||
      'Store order';
    const matchedFields: string[] = [];

    if (includesNormalized(order.orderId, normalizedQuery)) matchedFields.push('Order ID');
    if (includesNormalized(order.purchaseCode, normalizedQuery)) matchedFields.push('Purchase Code');
    if (includesNormalized(order.customerName, normalizedQuery)) matchedFields.push('Customer');
    if (includesNormalized(order.customerId, normalizedQuery)) matchedFields.push('Customer ID');
    if (includesNormalized(order.storeName, normalizedQuery) || includesNormalized(order.storeId, normalizedQuery)) {
      matchedFields.push('Store');
    }
    if (includesNormalized(order.paymentMethodLabel, normalizedQuery)) matchedFields.push('Payment');
    if (includesNormalized(order.status, normalizedQuery)) matchedFields.push('Status');
    if (includesNormalized(order.waybillNumber, normalizedQuery) || includesNormalized(order.courierCode, normalizedQuery)) {
      matchedFields.push('Shipment');
    }
    if (
      order.items.some(
        (item) =>
          includesNormalized(item.productName, normalizedQuery) ||
          includesNormalized(item.productId, normalizedQuery)
      )
    ) {
      matchedFields.push('Item');
    }

    if (matchedFields.length > 0) {
      matchedOrders.push({ order, itemsSummary, matchedFields });
    }
  }
  matchedOrders.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt));

  // 2. Search Customer CRM Entries
  const matchedCustomers: StationSearchCustomerMatch[] = [];
  for (const profile of params.crmCustomers) {
    const matchedFields: string[] = [];

    if (includesNormalized(profile.customerName, normalizedQuery)) matchedFields.push('Name');
    if (includesNormalized(profile.customerId, normalizedQuery)) matchedFields.push('Customer ID');
    if (includesNormalized(profile.discordHandle, normalizedQuery)) matchedFields.push('Discord');
    if (includesNormalized(profile.email, normalizedQuery)) matchedFields.push('Email');
    if (includesNormalized(profile.whatsapp, normalizedQuery)) matchedFields.push('WhatsApp');
    if (includesNormalized(profile.shippingAddress, normalizedQuery)) matchedFields.push('Address');
    if (includesNormalized(profile.sentimentBand, normalizedQuery)) matchedFields.push('Sentiment');
    if (
      profile.storesVisited.some(
        (s) =>
          includesNormalized(s.storeName, normalizedQuery) ||
          includesNormalized(s.storeId, normalizedQuery)
      )
    ) {
      matchedFields.push('Store');
    }
    if (
      profile.purchases.some(
        (p) =>
          includesNormalized(p.itemsSummary, normalizedQuery) ||
          includesNormalized(p.purchaseCode, normalizedQuery) ||
          includesNormalized(p.orderId, normalizedQuery)
      )
    ) {
      matchedFields.push('Purchase History');
    }

    if (matchedFields.length > 0) {
      matchedCustomers.push({ profile, matchedFields });
    }
  }
  matchedCustomers.sort((a, b) => b.profile.totalSpentIDR - a.profile.totalSpentIDR);

  // 3. Search Product Inventory Across All Stores
  const matchedInventory: StationSearchInventoryMatch[] = [];
  for (const store of params.stores) {
    const threshold = Math.max(
      1,
      Math.floor(store.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD)
    );
    const products = flattenStoreProducts(store);

    for (const product of products) {
      const stockStatus: StationSearchInventoryMatch['stockStatus'] =
        product.stock <= 0
          ? 'out_of_stock'
          : product.stock < threshold
            ? 'low_stock'
            : 'healthy';

      const matchedFields: string[] = [];
      if (includesNormalized(product.name, normalizedQuery)) matchedFields.push('Product');
      if (includesNormalized(product.id, normalizedQuery)) matchedFields.push('SKU / ID');
      if (includesNormalized(product.description, normalizedQuery)) matchedFields.push('Description');
      if (includesNormalized(product.categoryName, normalizedQuery)) matchedFields.push('Category');
      if (includesNormalized(store.storeName, normalizedQuery) || includesNormalized(store.id, normalizedQuery)) {
        matchedFields.push('Store');
      }
      if (
        (normalizedQuery === 'low stock' || normalizedQuery === 'low') &&
        stockStatus === 'low_stock'
      ) {
        matchedFields.push('Stock Level');
      }
      if (
        (normalizedQuery === 'out of stock' || normalizedQuery === 'empty') &&
        stockStatus === 'out_of_stock'
      ) {
        matchedFields.push('Stock Level');
      }

      if (matchedFields.length > 0) {
        matchedInventory.push({
          storeId: store.id,
          storeName: store.storeName,
          categoryName: product.categoryName,
          productId: product.id,
          productName: product.name,
          description: product.description,
          price: product.price,
          stock: product.stock,
          lowStockThreshold: threshold,
          stockStatus,
          matchedFields,
        });
      }
    }
  }
  // Prioritize out-of-stock & low-stock items first, then product name
  const statusRank: Record<StationSearchInventoryMatch['stockStatus'], number> = {
    out_of_stock: 0,
    low_stock: 1,
    healthy: 2,
  };
  matchedInventory.sort((a, b) => {
    const rankDiff = statusRank[a.stockStatus] - statusRank[b.stockStatus];
    if (rankDiff !== 0) return rankDiff;
    return a.productName.localeCompare(b.productName);
  });

  const counts = {
    orders: matchedOrders.length,
    crm: matchedCustomers.length,
    inventory: matchedInventory.length,
    all: matchedOrders.length + matchedCustomers.length + matchedInventory.length,
  };

  return {
    query: params.query,
    normalizedQuery,
    scope,
    orders: scope === 'all' || scope === 'orders' ? matchedOrders.slice(0, limit) : [],
    customers: scope === 'all' || scope === 'crm' ? matchedCustomers.slice(0, limit) : [],
    inventory: scope === 'all' || scope === 'inventory' ? matchedInventory.slice(0, limit) : [],
    counts,
  };
}
