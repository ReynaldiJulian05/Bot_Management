import type {
  CustomerCrmProfile,
  OrderRecord,
  StoreBot,
  SystemActivityCategory,
  SystemActivityLogEntry,
} from '../types';
import { DEFAULT_LOW_STOCK_THRESHOLD } from './lowStockLogic';
import { flattenStoreProducts } from './posLogic';
import { ACTIVITY_CATEGORY_META } from './stationDashboardLogic';

export type StationGlobalSearchScope = 'all' | 'orders' | 'crm' | 'inventory' | 'activity';

export interface StationGlobalSearchFilters {
  storeId?: string;
  dateFrom?: string; // YYYY-MM-DD (inclusive UTC)
  dateTo?: string; // YYYY-MM-DD (inclusive UTC)
  activityType?: SystemActivityCategory | 'all';
}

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

export interface StationSearchActivityMatch {
  entry: SystemActivityLogEntry;
  categoryLabel: string;
  matchedFields: string[];
}

export interface StationGlobalSearchResult {
  query: string;
  normalizedQuery: string;
  scope: StationGlobalSearchScope;
  hasActiveFilters: boolean;
  activeFilterCount: number;
  orders: StationSearchOrderMatch[];
  customers: StationSearchCustomerMatch[];
  inventory: StationSearchInventoryMatch[];
  activities: StationSearchActivityMatch[];
  counts: {
    all: number;
    orders: number;
    crm: number;
    inventory: number;
    activity: number;
  };
}

function includesNormalized(value: string | undefined | null, query: string): boolean {
  if (!value) return false;
  return value.toLowerCase().includes(query);
}

function normalizeDateBound(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

export function isIsoWithinDateRange(
  isoTimestamp: string | undefined | null,
  dateFrom: string,
  dateTo: string
): boolean {
  if (!dateFrom && !dateTo) return true;
  if (!isoTimestamp || isoTimestamp.length < 10) return false;

  const isoDate = isoTimestamp.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;

  const start = dateFrom && dateTo && dateFrom > dateTo ? dateTo : dateFrom;
  const end = dateFrom && dateTo && dateFrom > dateTo ? dateFrom : dateTo;

  if (start && isoDate < start) return false;
  if (end && isoDate > end) return false;
  return true;
}

export function countActiveGlobalFilters(filters?: StationGlobalSearchFilters): number {
  if (!filters) return 0;
  let count = 0;
  if (filters.storeId && filters.storeId !== 'all') count += 1;
  if (normalizeDateBound(filters.dateFrom) || normalizeDateBound(filters.dateTo)) count += 1;
  if (filters.activityType && filters.activityType !== 'all') count += 1;
  return count;
}

/**
 * Filters across store orders, aggregated Customer CRM entries, product inventory items,
 * and System Activity Logs across every managed store bot in the Main Station, with
 * optional narrowing by Store ID, Date Range, and Activity Type.
 */
export function runStationGlobalSearch(params: {
  query: string;
  scope?: StationGlobalSearchScope;
  filters?: StationGlobalSearchFilters;
  stores: StoreBot[];
  orders: OrderRecord[];
  crmCustomers: CustomerCrmProfile[];
  systemActivityLogs?: SystemActivityLogEntry[];
  maxPerCategory?: number;
}): StationGlobalSearchResult {
  const scope: StationGlobalSearchScope = params.scope ?? 'all';
  const normalizedQuery = params.query.trim().toLowerCase();
  const limit = params.maxPerCategory ?? 20;

  const storeFilter =
    params.filters?.storeId && params.filters.storeId !== 'all'
      ? params.filters.storeId
      : '';
  const dateFrom = normalizeDateBound(params.filters?.dateFrom);
  const dateTo = normalizeDateBound(params.filters?.dateTo);
  const hasDateFilter = Boolean(dateFrom || dateTo);
  const activityTypeFilter =
    params.filters?.activityType && params.filters.activityType !== 'all'
      ? params.filters.activityType
      : '';

  const activeFilterCount = countActiveGlobalFilters(params.filters);
  const hasActiveFilters = activeFilterCount > 0;

  if (!normalizedQuery && !hasActiveFilters && scope === 'all') {
    return {
      query: params.query,
      normalizedQuery: '',
      scope,
      hasActiveFilters: false,
      activeFilterCount: 0,
      orders: [],
      customers: [],
      inventory: [],
      activities: [],
      counts: { all: 0, orders: 0, crm: 0, inventory: 0, activity: 0 },
    };
  }

  const filterBadgeFields = (): string[] => {
    const labels: string[] = [];
    if (storeFilter) labels.push(`Store: ${storeFilter}`);
    if (hasDateFilter) {
      labels.push(
        dateFrom && dateTo
          ? `Dates: ${dateFrom} to ${dateTo}`
          : dateFrom
            ? `From ${dateFrom}`
            : `Until ${dateTo}`
      );
    }
    if (activityTypeFilter) {
      labels.push(
        `Activity: ${ACTIVITY_CATEGORY_META[activityTypeFilter]?.label ?? activityTypeFilter}`
      );
    }
    return labels;
  };

  const fallbackMatchBadges = (): string[] => {
    const labels = filterBadgeFields();
    return labels.length > 0 ? labels : ['Category Filter'];
  };

  // 1. Search Store Orders (omitted when narrowing strictly by Activity Type)
  const matchedOrders: StationSearchOrderMatch[] = [];
  if (!activityTypeFilter) {
    for (const order of params.orders) {
      if (storeFilter && order.storeId !== storeFilter) continue;
      if (hasDateFilter && !isIsoWithinDateRange(order.createdAt, dateFrom, dateTo)) continue;

      const itemsSummary =
        order.items.map((item) => `${item.quantity}x ${item.productName}`).join(', ') ||
        'Store order';
      const matchedFields: string[] = [];

      if (normalizedQuery) {
        if (includesNormalized(order.orderId, normalizedQuery)) matchedFields.push('Order ID');
        if (includesNormalized(order.purchaseCode, normalizedQuery)) matchedFields.push('Purchase Code');
        if (includesNormalized(order.customerName, normalizedQuery)) matchedFields.push('Customer');
        if (includesNormalized(order.customerId, normalizedQuery)) matchedFields.push('Customer ID');
        if (
          includesNormalized(order.storeName, normalizedQuery) ||
          includesNormalized(order.storeId, normalizedQuery)
        ) {
          matchedFields.push('Store');
        }
        if (includesNormalized(order.paymentMethodLabel, normalizedQuery)) matchedFields.push('Payment');
        if (includesNormalized(order.status, normalizedQuery)) matchedFields.push('Status');
        if (
          includesNormalized(order.waybillNumber, normalizedQuery) ||
          includesNormalized(order.courierCode, normalizedQuery)
        ) {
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
      } else {
        matchedFields.push(...fallbackMatchBadges());
      }

      if (matchedFields.length > 0) {
        matchedOrders.push({ order, itemsSummary, matchedFields });
      }
    }
    matchedOrders.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt));
  }

  // 2. Search Customer CRM Entries (omitted when narrowing strictly by Activity Type)
  const matchedCustomers: StationSearchCustomerMatch[] = [];
  if (!activityTypeFilter) {
    for (const profile of params.crmCustomers) {
      if (
        storeFilter &&
        !profile.storesVisited.some((s) => s.storeId === storeFilter)
      ) {
        continue;
      }
      if (hasDateFilter) {
        const lastMatch = isIsoWithinDateRange(profile.lastInteractionAt, dateFrom, dateTo);
        const purchaseMatch = profile.purchases.some((p) =>
          isIsoWithinDateRange(p.createdAt, dateFrom, dateTo)
        );
        if (!lastMatch && !purchaseMatch) continue;
      }

      const matchedFields: string[] = [];

      if (normalizedQuery) {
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
      } else {
        matchedFields.push(...fallbackMatchBadges());
      }

      if (matchedFields.length > 0) {
        matchedCustomers.push({ profile, matchedFields });
      }
    }
    matchedCustomers.sort((a, b) => b.profile.totalSpentIDR - a.profile.totalSpentIDR);
  }

  // 3. Search Product Inventory Across All Stores (omitted when Date Range or Activity Type is active)
  const matchedInventory: StationSearchInventoryMatch[] = [];
  if (!activityTypeFilter && !hasDateFilter) {
    for (const store of params.stores) {
      if (storeFilter && store.id !== storeFilter) continue;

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
        if (normalizedQuery) {
          if (includesNormalized(product.name, normalizedQuery)) matchedFields.push('Product');
          if (includesNormalized(product.id, normalizedQuery)) matchedFields.push('SKU / ID');
          if (includesNormalized(product.description, normalizedQuery)) matchedFields.push('Description');
          if (includesNormalized(product.categoryName, normalizedQuery)) matchedFields.push('Category');
          if (
            includesNormalized(store.storeName, normalizedQuery) ||
            includesNormalized(store.id, normalizedQuery)
          ) {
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
        } else {
          matchedFields.push(...fallbackMatchBadges());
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
  }

  // 4. Search System Activity Logs
  const matchedActivities: StationSearchActivityMatch[] = [];
  for (const entry of params.systemActivityLogs ?? []) {
    if (storeFilter && entry.storeId !== storeFilter) continue;
    if (hasDateFilter && !isIsoWithinDateRange(entry.timestamp, dateFrom, dateTo)) continue;
    if (activityTypeFilter && entry.category !== activityTypeFilter) continue;

    const categoryMeta = ACTIVITY_CATEGORY_META[entry.category];
    const categoryLabel = categoryMeta?.label ?? entry.category;
    const matchedFields: string[] = [];

    if (normalizedQuery) {
      if (includesNormalized(entry.title, normalizedQuery)) matchedFields.push('Title');
      if (includesNormalized(entry.detail, normalizedQuery)) matchedFields.push('Detail');
      if (
        includesNormalized(categoryLabel, normalizedQuery) ||
        includesNormalized(entry.category, normalizedQuery)
      ) {
        matchedFields.push('Activity Type');
      }
      if (includesNormalized(entry.actor, normalizedQuery)) matchedFields.push('Actor');
      if (includesNormalized(entry.ipAddress, normalizedQuery)) matchedFields.push('IP Address');
      if (
        includesNormalized(entry.geoLocation?.displayLabel, normalizedQuery) ||
        includesNormalized(entry.geoLocation?.country, normalizedQuery)
      ) {
        matchedFields.push('Geo Location');
      }
      if (
        includesNormalized(entry.deviceFingerprint?.fingerprintId, normalizedQuery) ||
        includesNormalized(entry.deviceFingerprint?.browser, normalizedQuery) ||
        includesNormalized(entry.deviceFingerprint?.os, normalizedQuery)
      ) {
        matchedFields.push('Device Fingerprint');
      }
      if ((entry.riskReasons ?? []).some((r) => includesNormalized(r, normalizedQuery))) {
        matchedFields.push('Security Signal');
      }
      if (
        includesNormalized(entry.storeName, normalizedQuery) ||
        includesNormalized(entry.storeId, normalizedQuery)
      ) {
        matchedFields.push('Store');
      }
    } else {
      matchedFields.push(...fallbackMatchBadges());
    }

    if (matchedFields.length > 0) {
      matchedActivities.push({ entry, categoryLabel, matchedFields });
    }
  }
  matchedActivities.sort((a, b) => b.entry.timestamp.localeCompare(a.entry.timestamp));

  const counts = {
    orders: matchedOrders.length,
    crm: matchedCustomers.length,
    inventory: matchedInventory.length,
    activity: matchedActivities.length,
    all:
      matchedOrders.length +
      matchedCustomers.length +
      matchedInventory.length +
      matchedActivities.length,
  };

  return {
    query: params.query,
    normalizedQuery,
    scope,
    hasActiveFilters,
    activeFilterCount,
    orders: scope === 'all' || scope === 'orders' ? matchedOrders.slice(0, limit) : [],
    customers: scope === 'all' || scope === 'crm' ? matchedCustomers.slice(0, limit) : [],
    inventory: scope === 'all' || scope === 'inventory' ? matchedInventory.slice(0, limit) : [],
    activities: scope === 'all' || scope === 'activity' ? matchedActivities.slice(0, limit) : [],
    counts,
  };
}
