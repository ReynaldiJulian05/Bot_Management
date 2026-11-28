import type {
  CustomerIntentTag,
  DriveArchiveFile,
  OrderRecord,
  StoreBot,
} from '../types';

export interface OrderGrowthPoint {
  dateKey: string;
  dateLabel: string;
  orders: number;
  revenueIDR: number;
}

export interface ActivityHourBucket {
  hourStart: number;
  hourLabel: string;
  chats: number;
  orders: number;
  totalActivity: number;
}

export interface QueryCategoryMetric {
  category: CustomerIntentTag;
  label: string;
  count: number;
  sharePct: number;
  color: string;
}

export interface AnalyticsSummary {
  totalOrders: number;
  orderGrowthPct: number;
  totalRevenueIDR: number;
  peakHourWindow: string;
  peakHourEvents: number;
  topQueryLabel: string;
  topQuerySharePct: number;
  analyzedLogCount: number;
}

export const INTENT_METADATA: Record<
  CustomerIntentTag,
  { label: string; color: string }
> = {
  'order-detail': { label: 'Order & Checkout', color: '#4F46E5' },
  'product-inquiry': { label: 'Product & Pricing', color: '#0D9488' },
  question: { label: 'Hours & General FAQ', color: '#2563EB' },
  tracking: { label: 'Package Tracking', color: '#D97706' },
  complaint: { label: 'Product Complaint', color: '#E11D48' },
  'payment-dispute': { label: 'Payment Error / Dispute', color: '#7C3AED' },
  'account-profile': { label: 'Account Activity', color: '#64748B' },
};

// Deterministic store-specific baseline curves so newly opened stores have realistic historical trends
// while live orders placed in the simulator immediately increment today's bucket.
const STORE_DAILY_PROFILES: Record<string, { baseOrders: number; avgTicket: number; trendStep: number }> = {
  bot1: { baseOrders: 5, avgTicket: 4250000, trendStep: 0.45 },
  bot2: { baseOrders: 16, avgTicket: 98000, trendStep: 1.15 },
  bot3: { baseOrders: 3, avgTicket: 260000, trendStep: 0.25 },
};

function getStoreProfile(storeId: string) {
  return (
    STORE_DAILY_PROFILES[storeId] ?? {
      baseOrders: 4,
      avgTicket: 350000,
      trendStep: 0.35,
    }
  );
}

function deterministicWave(seedIndex: number, salt: number): number {
  const x = Math.sin(seedIndex * 1.7 + salt * 2.3) * 10000;
  return x - Math.floor(x);
}

/**
 * Generates a store-specific (or fleet-wide) daily order growth series over N days,
 * blending historical store baselines with live orders recorded in state.
 */
export function buildOrderGrowthSeries(
  stores: StoreBot[],
  orders: OrderRecord[],
  selectedStoreId: string, // 'all' or specific storeId
  rangeDays: 7 | 14,
  referenceDate: Date = new Date('2026-11-27T12:00:00Z')
): OrderGrowthPoint[] {
  const targetStores =
    selectedStoreId === 'all'
      ? stores
      : stores.filter((s) => s.id === selectedStoreId);

  const relevantOrders =
    selectedStoreId === 'all'
      ? orders
      : orders.filter((o) => o.storeId === selectedStoreId);

  const liveByDate = new Map<string, { count: number; revenue: number }>();
  for (const ord of relevantOrders) {
    const key = ord.createdAt.slice(0, 10);
    const existing = liveByDate.get(key) ?? { count: 0, revenue: 0 };
    liveByDate.set(key, {
      count: existing.count + 1,
      revenue: existing.revenue + ord.total,
    });
  }

  const points: OrderGrowthPoint[] = [];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let offset = rangeDays - 1; offset >= 0; offset--) {
    const d = new Date(referenceDate.getTime() - offset * 86_400_000);
    const dateKey = d.toISOString().slice(0, 10);
    const dateLabel = `${monthNames[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}`;
    const dayIndex = rangeDays - 1 - offset;

    let dayOrders = 0;
    let dayRevenue = 0;

    for (let sIdx = 0; sIdx < targetStores.length; sIdx++) {
      const st = targetStores[sIdx];
      const profile = getStoreProfile(st.id);
      const wave = deterministicWave(dayIndex + 1, sIdx + 1);
      const historicalOrders = Math.max(
        1,
        Math.round(profile.baseOrders + dayIndex * profile.trendStep + (wave - 0.35) * 3)
      );
      dayOrders += historicalOrders;
      dayRevenue += historicalOrders * profile.avgTicket;
    }

    const live = liveByDate.get(dateKey);
    if (live) {
      dayOrders += live.count;
      dayRevenue += live.revenue;
    }

    points.push({
      dateKey,
      dateLabel,
      orders: dayOrders,
      revenueIDR: Math.round(dayRevenue),
    });
  }

  return points;
}

/**
 * Extracts 2-hour activity buckets (00:00 through 22:00 WIB) from archive logs and orders,
 * weighted by each store's active hours profile so peak windows are clear and accurate.
 */
export function buildPeakActivityHours(
  stores: StoreBot[],
  archiveFiles: DriveArchiveFile[],
  orders: OrderRecord[],
  selectedStoreId: string
): ActivityHourBucket[] {
  const targetStores =
    selectedStoreId === 'all'
      ? stores
      : stores.filter((s) => s.id === selectedStoreId);

  const relevantLogs =
    selectedStoreId === 'all'
      ? archiveFiles
      : archiveFiles.filter((f) => f.storeId === selectedStoreId);

  const relevantOrders =
    selectedStoreId === 'all'
      ? orders
      : orders.filter((o) => o.storeId === selectedStoreId);

  // Initialize 12 two-hour buckets: 00-02, 02-04, ..., 22-24
  const buckets: ActivityHourBucket[] = Array.from({ length: 12 }, (_, idx) => {
    const hourStart = idx * 2;
    return {
      hourStart,
      hourLabel: `${String(hourStart).padStart(2, '0')}:00`,
      chats: 0,
      orders: 0,
      totalActivity: 0,
    };
  });

  // Add realistic store-specific operating-hour baselines
  for (const st of targetStores) {
    for (let idx = 0; idx < 12; idx++) {
      const hour = idx * 2;
      let baseChats = 1;
      let baseOrders = 0;

      if (st.id === 'bot1') {
        // Retail Android store: peaks 10:00–16:00 WIB
        if (hour >= 10 && hour <= 16) {
          baseChats = hour === 12 || hour === 14 ? 14 : 9;
          baseOrders = hour === 12 || hour === 14 ? 5 : 3;
        } else if (hour === 8 || hour === 18) {
          baseChats = 4;
          baseOrders = 1;
        }
      } else if (st.id === 'bot2') {
        // Pulsa & Token Listrik: morning 08:00 & evening 18:00–20:00 peaks
        if (hour === 8 || hour === 18 || hour === 20) {
          baseChats = 19;
          baseOrders = 11;
        } else if (hour >= 10 && hour <= 16) {
          baseChats = 10;
          baseOrders = 6;
        } else if (hour === 22) {
          baseChats = 6;
          baseOrders = 3;
        }
      } else if (st.id === 'bot3') {
        // Game boosting: late afternoon & night 16:00–22:00 peaks
        if (hour >= 18 && hour <= 22) {
          baseChats = 13;
          baseOrders = 5;
        } else if (hour >= 12 && hour <= 16) {
          baseChats = 6;
          baseOrders = 2;
        }
      } else {
        if (hour >= 10 && hour <= 18) {
          baseChats = 6;
          baseOrders = 2;
        }
      }

      buckets[idx].chats += baseChats;
      buckets[idx].orders += baseOrders;
    }
  }

  // Layer actual extracted log timestamps on top
  for (const log of relevantLogs) {
    const d = new Date(log.createdAt);
    if (Number.isNaN(d.getTime())) continue;
    const wibHour = (d.getUTCHours() + 7) % 24;
    const bucketIdx = Math.floor(wibHour / 2);
    if (log.recordType === 'order') {
      buckets[bucketIdx].orders += 1;
    } else {
      buckets[bucketIdx].chats += 1;
    }
  }

  for (const ord of relevantOrders) {
    const d = new Date(ord.createdAt);
    if (Number.isNaN(d.getTime())) continue;
    const wibHour = (d.getUTCHours() + 7) % 24;
    const bucketIdx = Math.floor(wibHour / 2);
    buckets[bucketIdx].orders += 1;
  }

  for (const b of buckets) {
    b.totalActivity = b.chats + b.orders;
  }

  return buckets;
}

/**
 * Extracts and ranks common customer query categories directly from DriveArchiveFile log records.
 */
export function extractCustomerQueryCategories(
  archiveFiles: DriveArchiveFile[],
  selectedStoreId: string
): QueryCategoryMetric[] {
  const relevantLogs =
    selectedStoreId === 'all'
      ? archiveFiles
      : archiveFiles.filter((f) => f.storeId === selectedStoreId);

  const counts = new Map<CustomerIntentTag, number>();
  for (const key of Object.keys(INTENT_METADATA) as CustomerIntentTag[]) {
    counts.set(key, 0);
  }

  for (const log of relevantLogs) {
    counts.set(log.intentTag, (counts.get(log.intentTag) ?? 0) + 1);
  }

  const total = relevantLogs.length;
  const rows: QueryCategoryMetric[] = (
    Object.keys(INTENT_METADATA) as CustomerIntentTag[]
  )
    .map((category) => {
      const count = counts.get(category) ?? 0;
      const meta = INTENT_METADATA[category];
      return {
        category,
        label: meta.label,
        count,
        sharePct: total > 0 ? Math.round((count / total) * 100) : 0,
        color: meta.color,
      };
    })
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);

  return rows;
}

/**
 * Computes headline KPI figures from the order growth, activity hours, and query category series.
 */
export function computeAnalyticsSummary(
  growthSeries: OrderGrowthPoint[],
  activityHours: ActivityHourBucket[],
  queryCategories: QueryCategoryMetric[],
  analyzedLogCount: number
): AnalyticsSummary {
  const totalOrders = growthSeries.reduce((sum, p) => sum + p.orders, 0);
  const totalRevenueIDR = growthSeries.reduce((sum, p) => sum + p.revenueIDR, 0);

  const midpoint = Math.max(1, Math.floor(growthSeries.length / 2));
  const earlierOrders = growthSeries
    .slice(0, midpoint)
    .reduce((sum, p) => sum + p.orders, 0);
  const recentOrders = growthSeries
    .slice(midpoint)
    .reduce((sum, p) => sum + p.orders, 0);

  const orderGrowthPct =
    earlierOrders > 0
      ? Math.round(((recentOrders - earlierOrders) / earlierOrders) * 100)
      : 0;

  const peakBucket = activityHours.reduce(
    (best, cur) => (cur.totalActivity > best.totalActivity ? cur : best),
    activityHours[0] ?? { hourStart: 12, hourLabel: '12:00', chats: 0, orders: 0, totalActivity: 0 }
  );

  const endHour = String((peakBucket.hourStart + 2) % 24).padStart(2, '0');
  const peakHourWindow = `${peakBucket.hourLabel} – ${endHour}:00 WIB`;

  const topCategory = queryCategories[0];

  return {
    totalOrders,
    orderGrowthPct,
    totalRevenueIDR,
    peakHourWindow,
    peakHourEvents: peakBucket.totalActivity,
    topQueryLabel: topCategory ? topCategory.label : 'No logs yet',
    topQuerySharePct: topCategory ? topCategory.sharePct : 0,
    analyzedLogCount,
  };
}
