import type {
  BotHealthStatus,
  OrderRecord,
  StoreBot,
  SystemActivityCategory,
  SystemActivityFilterGroup,
  SystemActivityLogEntry,
} from '../types';

export interface StoreFleetContribution {
  storeId: string;
  storeName: string;
  status: BotHealthStatus;
  monthlyOrders: number;
  liveOrdersCount: number;
  cumulativeRevenue: number;
  revenueSharePct: number;
}

export interface GlobalFleetMetrics {
  totalStores: number;
  activeStores: number;
  attentionStores: number;
  activeChatsToday: number;
  totalMonthlyOrders: number;
  recordedOrdersCount: number;
  cumulativeRevenue: number;
  avgRevenuePerActiveStore: number;
  storeBreakdown: StoreFleetContribution[];
}

export const ACTIVITY_CATEGORY_META: Record<
  SystemActivityCategory,
  { label: string; group: Exclude<SystemActivityFilterGroup, 'all'>; textClass: string }
> = {
  store_created: {
    label: 'Store Provisioned',
    group: 'stores',
    textClass: 'text-indigo-700',
  },
  pos_updated: {
    label: 'POS Updated',
    group: 'stores',
    textClass: 'text-slate-700',
  },
  bot_status_changed: {
    label: 'Status Change',
    group: 'status',
    textClass: 'text-amber-700',
  },
  webhook_registered: {
    label: 'Webhook Added',
    group: 'webhooks',
    textClass: 'text-emerald-700',
  },
  webhook_toggled: {
    label: 'Webhook State',
    group: 'webhooks',
    textClass: 'text-slate-700',
  },
  webhook_deleted: {
    label: 'Webhook Removed',
    group: 'webhooks',
    textClass: 'text-rose-700',
  },
  webhook_tested: {
    label: 'Webhook Test',
    group: 'webhooks',
    textClass: 'text-indigo-700',
  },
  webhook_retriggered: {
    label: 'Webhook Replay',
    group: 'webhooks',
    textClass: 'text-amber-700',
  },
  account_registered: {
    label: 'Account Registered',
    group: 'status',
    textClass: 'text-emerald-700',
  },
  account_updated: {
    label: 'Account Updated',
    group: 'status',
    textClass: 'text-indigo-700',
  },
  account_deleted: {
    label: 'Account Removed',
    group: 'status',
    textClass: 'text-rose-700',
  },
  low_stock_email_sent: {
    label: 'Low-Stock Digest',
    group: 'stores',
    textClass: 'text-amber-700',
  },
  daily_backup_completed: {
    label: 'Daily Backup',
    group: 'status',
    textClass: 'text-emerald-700',
  },
};

/**
 * Aggregates fleet-wide KPIs across all managed Discord store bots:
 * - Total Active Stores (status === 'online') vs total managed bots
 * - Total Monthly Orders across all store bots
 * - Cumulative Store Revenue (each store's month-to-date revenue base + non-error live orders)
 */
export function computeGlobalFleetMetrics(
  stores: StoreBot[],
  orders: OrderRecord[]
): GlobalFleetMetrics {
  const validOrders = orders.filter((ord) => ord.status !== 'error');

  const ordersByStore = new Map<string, { count: number; total: number }>();
  for (const ord of validOrders) {
    const existing = ordersByStore.get(ord.storeId) ?? { count: 0, total: 0 };
    existing.count += 1;
    existing.total += ord.total;
    ordersByStore.set(ord.storeId, existing);
  }

  let activeStores = 0;
  let activeChatsToday = 0;
  let totalMonthlyOrders = 0;
  let cumulativeRevenue = 0;

  const rawBreakdown = stores.map((store) => {
    if (store.status === 'online') activeStores += 1;
    activeChatsToday += store.stats.activeChatsToday;
    totalMonthlyOrders += store.stats.ordersThisMonth;

    const liveStoreOrders = ordersByStore.get(store.id) ?? { count: 0, total: 0 };
    const storeRevenue = Math.max(0, store.stats.monthlyRevenueBase ?? 0) + liveStoreOrders.total;
    cumulativeRevenue += storeRevenue;

    return {
      storeId: store.id,
      storeName: store.storeName,
      status: store.status,
      monthlyOrders: store.stats.ordersThisMonth,
      liveOrdersCount: liveStoreOrders.count,
      cumulativeRevenue: storeRevenue,
    };
  });

  const storeBreakdown: StoreFleetContribution[] = rawBreakdown
    .map((item) => ({
      ...item,
      revenueSharePct:
        cumulativeRevenue > 0
          ? Math.round((item.cumulativeRevenue / cumulativeRevenue) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.cumulativeRevenue - a.cumulativeRevenue);

  const totalStores = stores.length;
  const attentionStores = totalStores - activeStores;
  const avgRevenuePerActiveStore =
    activeStores > 0 ? Math.round(cumulativeRevenue / activeStores) : 0;

  return {
    totalStores,
    activeStores,
    attentionStores,
    activeChatsToday,
    totalMonthlyOrders,
    recordedOrdersCount: validOrders.length,
    cumulativeRevenue,
    avgRevenuePerActiveStore,
    storeBreakdown,
  };
}

export function createActivityLogEntry(params: {
  category: SystemActivityCategory;
  title: string;
  detail: string;
  actor?: string;
  storeId?: string;
  storeName?: string;
  timestampIso?: string;
}): SystemActivityLogEntry {
  const timestamp = params.timestampIso ?? new Date().toISOString();
  return {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    category: params.category,
    actor: params.actor?.trim() || 'Vendor Admin',
    storeId: params.storeId,
    storeName: params.storeName,
    title: params.title.trim(),
    detail: params.detail.trim(),
    timestamp,
  };
}

export function filterActivityLogs(
  logs: SystemActivityLogEntry[],
  options: {
    group: SystemActivityFilterGroup;
    storeId: string;
    searchQuery?: string;
  }
): SystemActivityLogEntry[] {
  const normalizedQuery = (options.searchQuery ?? '').trim().toLowerCase();

  return logs.filter((entry) => {
    if (options.storeId !== 'all' && entry.storeId !== options.storeId) {
      return false;
    }

    if (options.group !== 'all') {
      const entryGroup = ACTIVITY_CATEGORY_META[entry.category].group;
      if (entryGroup !== options.group) return false;
    }

    if (normalizedQuery) {
      const haystack = `${entry.title} ${entry.detail} ${entry.storeName ?? ''} ${entry.storeId ?? ''} ${entry.actor}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) return false;
    }

    return true;
  });
}

export interface BulkStatusChangeResult {
  updatedStores: StoreBot[];
  changedStores: Array<{ store: StoreBot; previousStatus: BotHealthStatus }>;
}

/**
 * Applies a target BotHealthStatus across a list of store IDs (or all stores when targetIds is empty)
 * and returns both the updated store array and only the stores whose status actually transitioned.
 */
export function applyBulkStoreStatusUpdate(
  stores: StoreBot[],
  targetIds: string[],
  newStatus: BotHealthStatus
): BulkStatusChangeResult {
  const targetSet =
    targetIds.length > 0 ? new Set(targetIds) : new Set(stores.map((s) => s.id));

  const changedStores: Array<{ store: StoreBot; previousStatus: BotHealthStatus }> = [];

  const updatedStores = stores.map((store) => {
    if (!targetSet.has(store.id) || store.status === newStatus) {
      return store;
    }
    const updated: StoreBot = { ...store, status: newStatus };
    changedStores.push({ store: updated, previousStatus: store.status });
    return updated;
  });

  return { updatedStores, changedStores };
}

export function toggleStoreSelection(selectedIds: string[], storeId: string): string[] {
  return selectedIds.includes(storeId)
    ? selectedIds.filter((id) => id !== storeId)
    : [...selectedIds, storeId];
}

export function areAllStoresSelected(
  selectedIds: string[],
  visibleStoreIds: string[]
): boolean {
  if (visibleStoreIds.length === 0) return false;
  const selectedSet = new Set(selectedIds);
  return visibleStoreIds.every((id) => selectedSet.has(id));
}

