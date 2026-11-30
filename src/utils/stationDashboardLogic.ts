import type {
  BotHealthStatus,
  DriveArchiveFile,
  OrderRecord,
  StoreBot,
  SystemActivityCategory,
  SystemActivityFilterGroup,
  SystemActivityLogEntry,
} from '../types';
import { buildOrderGrowthSeries, type OrderGrowthPoint } from './analyticsLogic';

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
  store_request_submitted: {
    label: 'Store Requested',
    group: 'stores',
    textClass: 'text-amber-700',
  },
  store_request_approved: {
    label: 'Request Approved',
    group: 'stores',
    textClass: 'text-emerald-700',
  },
  store_request_rejected: {
    label: 'Request Rejected',
    group: 'stores',
    textClass: 'text-rose-700',
  },
  pos_updated: {
    label: 'POS Updated',
    group: 'stores',
    textClass: 'text-slate-700',
  },
  qr_merchant_certified: {
    label: 'QR Certified',
    group: 'stores',
    textClass: 'text-emerald-700',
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
  worker_bound: {
    label: 'Worker Bound',
    group: 'status',
    textClass: 'text-emerald-700',
  },
  worker_revoked: {
    label: 'Worker Revoked',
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
  login_succeeded: {
    label: 'Sign-In Verified',
    group: 'security',
    textClass: 'text-emerald-700',
  },
  login_suspicious: {
    label: 'Suspicious Sign-In',
    group: 'security',
    textClass: 'text-amber-700',
  },
  login_blocked: {
    label: 'Login Blocked',
    group: 'security',
    textClass: 'text-rose-700',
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
  ipAddress?: string;
  geoLocation?: SystemActivityLogEntry['geoLocation'];
  deviceFingerprint?: SystemActivityLogEntry['deviceFingerprint'];
  suspiciousLogin?: boolean;
  riskScore?: number;
  riskReasons?: string[];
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
    ipAddress: params.ipAddress,
    geoLocation: params.geoLocation,
    deviceFingerprint: params.deviceFingerprint,
    suspiciousLogin: params.suspiciousLogin,
    riskScore: params.riskScore,
    riskReasons: params.riskReasons,
  };
}

export type SystemActivityDropdownFilter =
  | 'all'
  | 'security'
  | 'webhook'
  | 'store_update'
  | 'status'
  | SystemActivityCategory;

export const SYSTEM_ACTIVITY_DROPDOWN_OPTIONS: ReadonlyArray<{
  value: SystemActivityDropdownFilter;
  label: string;
}> = [
  { value: 'all', label: 'All Activity Categories' },
  { value: 'security', label: 'Security & Logins (security)' },
  { value: 'webhook', label: 'Webhooks & Replay (webhook)' },
  { value: 'store_update', label: 'Store & POS Updates (store_update)' },
  { value: 'status', label: 'Bot & Team Status (status)' },
  { value: 'pos_updated', label: 'POS Catalog & Fee Updates' },
  { value: 'qr_merchant_certified', label: 'QR Merchant Certifications' },
  { value: 'store_created', label: 'Store Provisioned' },
  { value: 'store_request_submitted', label: 'Store Requests Submitted' },
  { value: 'bot_status_changed', label: 'Bot Health Transitions' },
  { value: 'login_suspicious', label: 'Suspicious Sign-Ins' },
  { value: 'login_blocked', label: 'Blocked Logins & Registrations' },
  { value: 'worker_bound', label: 'Worker Store Bindings' },
];

export function filterActivityLogs(
  logs: SystemActivityLogEntry[],
  options: {
    group: SystemActivityFilterGroup;
    storeId: string;
    searchQuery?: string;
    suspiciousOnly?: boolean;
    categoryFilter?: SystemActivityDropdownFilter;
  }
): SystemActivityLogEntry[] {
  const normalizedQuery = (options.searchQuery ?? '').trim().toLowerCase();

  return logs.filter((entry) => {
    if (options.storeId !== 'all' && entry.storeId !== options.storeId) {
      return false;
    }

    if (options.group !== 'all') {
      const entryGroup = ACTIVITY_CATEGORY_META[entry.category]?.group;
      if (entryGroup !== options.group) return false;
    }

    if (options.categoryFilter && options.categoryFilter !== 'all') {
      if (options.categoryFilter === 'security') {
        if (ACTIVITY_CATEGORY_META[entry.category]?.group !== 'security') return false;
      } else if (options.categoryFilter === 'webhook') {
        if (ACTIVITY_CATEGORY_META[entry.category]?.group !== 'webhooks') return false;
      } else if (options.categoryFilter === 'store_update') {
        const isStoreUpdate =
          ACTIVITY_CATEGORY_META[entry.category]?.group === 'stores';
        if (!isStoreUpdate) return false;
      } else if (options.categoryFilter === 'status') {
        if (ACTIVITY_CATEGORY_META[entry.category]?.group !== 'status') return false;
      } else if (entry.category !== options.categoryFilter) {
        return false;
      }
    }

    if (options.suspiciousOnly) {
      const isFlagged =
        Boolean(entry.suspiciousLogin) ||
        entry.category === 'login_suspicious' ||
        entry.category === 'login_blocked' ||
        (entry.riskScore ?? 0) >= 35;
      if (!isFlagged) return false;
    }

    if (normalizedQuery) {
      const haystack = [
        entry.title,
        entry.detail,
        entry.storeName ?? '',
        entry.storeId ?? '',
        entry.actor,
        entry.ipAddress ?? '',
        entry.geoLocation?.displayLabel ?? '',
        entry.geoLocation?.country ?? '',
        entry.deviceFingerprint?.fingerprintId ?? '',
        entry.deviceFingerprint?.browser ?? '',
        entry.deviceFingerprint?.os ?? '',
        (entry.riskReasons ?? []).join(' '),
      ]
        .join(' ')
        .toLowerCase();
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

const FORMULA_INJECTION_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a value according to RFC 4180 and neutralizes spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or CR) for safe security/compliance CSV exports.
 */
export function sanitizeCsvCell(value: string | number | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  const safe = FORMULA_INJECTION_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export const SYSTEM_ACTIVITY_CSV_HEADERS = [
  'Log ID',
  'Timestamp (UTC)',
  'Category',
  'Category Label',
  'Category Group',
  'Actor',
  'Store ID',
  'Store Name',
  'Title',
  'Detail',
  'IP Address',
  'Geo Location',
  'IP Trust Level',
  'Device Fingerprint',
  'Browser / OS',
  'Suspicious Flag',
  'Risk Reasons',
] as const;

/**
 * Serializes System Activity Log entries into a compliance-ready UTF-8 CSV document.
 */
export function buildSystemActivityLogCsv(logs: SystemActivityLogEntry[]): string {
  const headerLine = SYSTEM_ACTIVITY_CSV_HEADERS.map((h) => sanitizeCsvCell(h)).join(',');
  const rows = logs.map((entry) => {
    const meta = ACTIVITY_CATEGORY_META[entry.category];
    const browserOs = entry.deviceFingerprint
      ? `${entry.deviceFingerprint.browser} / ${entry.deviceFingerprint.os}`
      : '';
    const suspiciousFlag = entry.suspiciousLogin
      ? `Suspicious (Risk ${entry.riskScore ?? 0}/100)`
      : entry.ipAddress
        ? `Normal (Risk ${entry.riskScore ?? 0}/100)`
        : '';
    const cells = [
      entry.id,
      entry.timestamp,
      entry.category,
      meta?.label ?? entry.category,
      meta?.group ?? 'general',
      entry.actor,
      entry.storeId ?? 'global',
      entry.storeName ?? 'All Stores',
      entry.title,
      entry.detail,
      entry.ipAddress ?? '',
      entry.geoLocation?.displayLabel ?? '',
      entry.geoLocation?.trustLevel ?? '',
      entry.deviceFingerprint?.fingerprintId ?? '',
      browserOs,
      suspiciousFlag,
      (entry.riskReasons ?? []).join('; '),
    ];
    return cells.map((cell) => sanitizeCsvCell(cell)).join(',');
  });
  return [headerLine, ...rows].join('\r\n');
}

/**
 * Generates a deterministic, filesystem-safe CSV filename for System Activity Log exports.
 */
export function buildSystemActivityCsvFilename(options: {
  storeId: string;
  group: SystemActivityFilterGroup;
  categoryFilter?: string;
  dateIso?: string;
}): string {
  const dateStamp = (options.dateIso ?? new Date().toISOString()).slice(0, 10);
  const storeSlug =
    options.storeId && options.storeId !== 'all'
      ? options.storeId.toLowerCase().replace(/[^a-z0-9_-]/g, '')
      : 'all-stores';
  const rawCategory =
    options.categoryFilter && options.categoryFilter !== 'all'
      ? options.categoryFilter
      : options.group;
  const groupSlug =
    rawCategory && rawCategory !== 'all'
      ? rawCategory.toLowerCase().replace(/[^a-z0-9_-]/g, '')
      : 'all-events';
  return `tsnchatbot-system-activity-${storeSlug}-${groupSlug}-${dateStamp}.csv`;
}

export type StoreStatusFilterOption = 'all' | BotHealthStatus;

export type StoreSortOption = 'recent_activity' | 'name_asc' | 'name_desc';

export interface StoreStatusCounts {
  all: number;
  online: number;
  offline: number;
  maintenance: number;
  degraded: number;
}

export function countStoresByStatus(stores: StoreBot[]): StoreStatusCounts {
  const counts: StoreStatusCounts = {
    all: stores.length,
    online: 0,
    offline: 0,
    maintenance: 0,
    degraded: 0,
  };
  for (const store of stores) {
    if (store.status === 'online') counts.online += 1;
    else if (store.status === 'offline') counts.offline += 1;
    else if (store.status === 'maintenance') counts.maintenance += 1;
    else if (store.status === 'degraded') counts.degraded += 1;
  }
  return counts;
}

export function computeStoreLastActivityMap(
  stores: StoreBot[],
  orders: OrderRecord[],
  archiveFiles: DriveArchiveFile[],
  systemActivityLogs: SystemActivityLogEntry[]
): Record<string, string | null> {
  const latestMs = new Map<string, { ms: number; iso: string }>();

  const recordCandidate = (storeId: string | undefined, timestampIso: string | undefined) => {
    if (!storeId || !timestampIso) return;
    const ms = Date.parse(timestampIso);
    if (!Number.isFinite(ms)) return;
    const current = latestMs.get(storeId);
    if (!current || ms > current.ms) {
      latestMs.set(storeId, { ms, iso: timestampIso });
    }
  };

  for (const ord of orders) recordCandidate(ord.storeId, ord.createdAt);
  for (const file of archiveFiles) recordCandidate(file.storeId, file.createdAt);
  for (const log of systemActivityLogs) recordCandidate(log.storeId, log.timestamp);

  const result: Record<string, string | null> = {};
  for (const store of stores) {
    result[store.id] = latestMs.get(store.id)?.iso ?? null;
  }
  return result;
}

export function filterAndSortStores(params: {
  stores: StoreBot[];
  searchQuery: string;
  statusFilter: StoreStatusFilterOption;
  sortBy: StoreSortOption;
  lastActivityByStoreId?: Record<string, string | null>;
}): StoreBot[] {
  const normalizedQuery = params.searchQuery.trim().toLowerCase();

  const filtered = params.stores.filter((store) => {
    const matchesSearch =
      !normalizedQuery ||
      store.storeName.toLowerCase().includes(normalizedQuery) ||
      store.id.toLowerCase().includes(normalizedQuery);

    const matchesStatus =
      params.statusFilter === 'all' ? true : store.status === params.statusFilter;

    return matchesSearch && matchesStatus;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (params.sortBy === 'name_asc') {
      return a.storeName.localeCompare(b.storeName, undefined, { sensitivity: 'base' });
    }
    if (params.sortBy === 'name_desc') {
      return b.storeName.localeCompare(a.storeName, undefined, { sensitivity: 'base' });
    }
    // 'recent_activity': newest activity timestamp first; fallback alphabetically
    const aIso = params.lastActivityByStoreId?.[a.id] ?? null;
    const bIso = params.lastActivityByStoreId?.[b.id] ?? null;
    const aMs = aIso ? Date.parse(aIso) : -1;
    const bMs = bIso ? Date.parse(bIso) : -1;
    const safeAMs = Number.isFinite(aMs) ? aMs : -1;
    const safeBMs = Number.isFinite(bMs) ? bMs : -1;
    if (safeBMs !== safeAMs) {
      return safeBMs - safeAMs;
    }
    return a.storeName.localeCompare(b.storeName, undefined, { sensitivity: 'base' });
  });

  return sorted;
}

export interface StoreSevenDayVolumeSummary {
  points: OrderGrowthPoint[];
  totalOrders7d: number;
  latestOrders: number;
  deltaPct: number;
  trend: 'up' | 'down' | 'flat';
}

export function buildStoreSevenDayOrderVolume(
  store: StoreBot,
  orders: OrderRecord[],
  referenceDate?: Date
): StoreSevenDayVolumeSummary {
  const points = buildOrderGrowthSeries([store], orders, store.id, 7, referenceDate);
  const totalOrders7d = points.reduce((sum, pt) => sum + pt.orders, 0);
  const latestOrders = points[points.length - 1]?.orders ?? 0;

  const firstHalfAvg =
    points.slice(0, 3).reduce((sum, pt) => sum + pt.orders, 0) /
    Math.max(1, points.slice(0, 3).length);
  const secondHalfAvg =
    points.slice(4).reduce((sum, pt) => sum + pt.orders, 0) /
    Math.max(1, points.slice(4).length);

  const deltaPct =
    firstHalfAvg > 0
      ? Math.round(((secondHalfAvg - firstHalfAvg) / firstHalfAvg) * 100)
      : secondHalfAvg > 0
        ? 100
        : 0;

  const trend: StoreSevenDayVolumeSummary['trend'] =
    deltaPct > 2 ? 'up' : deltaPct < -2 ? 'down' : 'flat';

  return {
    points,
    totalOrders7d,
    latestOrders,
    deltaPct,
    trend,
  };
}




