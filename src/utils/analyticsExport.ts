import type { DriveArchiveFile, OrderRecord, StoreBot } from '../types';
import type {
  ActivityHourBucket,
  AnalyticsSummary,
  OrderGrowthPoint,
  QueryCategoryMetric,
} from './analyticsLogic';
import { formatIDR } from './posLogic';

export interface MonthlyStoreOrderSummary {
  storeId: string;
  storeName: string;
  botStatus: StoreBot['status'];
  monthlyOrders: number;
  recordedOrdersCount: number;
  fulfilledOrdersCount: number;
  monthlyRevenueIDR: number;
  avgOrderValueIDR: number;
  fulfillmentRatePct: number;
}

export interface TopSellingProductMetric {
  rank: number;
  productId: string;
  productName: string;
  storeId: string;
  storeName: string;
  categoryName: string;
  unitPrice: number;
  unitsSold: number;
  revenueIDR: number;
  revenueSharePct: number;
  currentStock: number;
}

export interface PdfReportSectionOptions {
  includeMonthlySummary: boolean;
  includeTopProducts: boolean;
  includeInteractionLogs: boolean;
  reportMonthLabel?: string;
}

export interface AnalyticsReportPayload {
  scopeId: string;
  scopeLabel: string;
  reportMonthLabel: string;
  rangeDays: 7 | 14;
  generatedAtIso: string;
  summary: AnalyticsSummary;
  monthlySummaries: MonthlyStoreOrderSummary[];
  topSellingProducts: TopSellingProductMetric[];
  growthSeries: OrderGrowthPoint[];
  activityHours: ActivityHourBucket[];
  queryCategories: QueryCategoryMetric[];
  scopedOrders: OrderRecord[];
  scopedInteractions: DriveArchiveFile[];
}

function csvCell(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map(csvCell).join(',');
}

export function getDefaultReportMonthLabel(referenceDate: Date = new Date()): string {
  return referenceDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildReportFileSlug(scopeId: string, scopeLabel: string, ext: 'csv' | 'pdf'): string {
  const safeScope = (scopeId === 'all' ? 'AllStores' : scopeLabel)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `TSNChatbot_Report_${safeScope || 'Store'}_${dateStamp}.${ext}`;
}

export function filterOrdersForScope(
  orders: OrderRecord[],
  scopeId: string
): OrderRecord[] {
  return scopeId === 'all' ? orders : orders.filter((o) => o.storeId === scopeId);
}

export function filterInteractionsForScope(
  archiveFiles: DriveArchiveFile[],
  scopeId: string
): DriveArchiveFile[] {
  const nonAccountLogs = archiveFiles.filter((f) => f.rootCategory !== 'Accounts');
  return scopeId === 'all'
    ? nonAccountLogs
    : nonAccountLogs.filter((f) => f.storeId === scopeId);
}

/**
 * Extracts a concise, human-readable summary string from an archived customer interaction log
 * for PDF and UI rendering.
 */
export function extractInteractionSummaryText(log: DriveArchiveFile): string {
  const payload = log.payload ?? {};
  const candidates = [
    payload.customerMessage,
    payload.message,
    payload.summary,
    payload.botReply,
    payload.purchaseCode ? `Order ${String(payload.purchaseCode)} (${String(payload.status ?? 'recorded')})` : '',
    payload.issueDescription,
  ];
  for (const item of candidates) {
    if (typeof item === 'string' && item.trim().length > 0) {
      return item.trim().replace(/\s+/g, ' ').slice(0, 140);
    }
  }
  return `${log.intentTag.replace(/_/g, ' ')} archived in ${log.folderPath}`;
}

/**
 * Computes monthly order summaries per store (and scoped view) combining store monthly baselines
 * with recorded orders, revenue estimates, average order value, and fulfillment rate.
 */
export function computeMonthlyOrderSummaries(
  stores: StoreBot[],
  orders: OrderRecord[],
  scopeId: string
): MonthlyStoreOrderSummary[] {
  const scopedStores =
    scopeId === 'all' ? stores : stores.filter((s) => s.id === scopeId);

  return scopedStores.map((store) => {
    const storeOrders = orders.filter((o) => o.storeId === store.id);
    const validOrders = storeOrders.filter((o) => o.status !== 'error');
    const fulfilledOrders = validOrders.filter((o) => o.status === 'paid');

    const catalogPrices = store.categories.flatMap((c) => c.items.map((i) => i.price));
    const avgCatalogPrice =
      catalogPrices.length > 0
        ? Math.round(catalogPrices.reduce((s, p) => s + p, 0) / catalogPrices.length)
        : 250_000;

    const recordedRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
    const recordedAvgOrder =
      validOrders.length > 0 ? Math.round(recordedRevenue / validOrders.length) : avgCatalogPrice;

    const monthlyOrders = Math.max(store.stats.ordersThisMonth, validOrders.length);
    const baselineOrdersCount = Math.max(0, monthlyOrders - validOrders.length);
    const monthlyRevenueIDR =
      recordedRevenue + baselineOrdersCount * Math.round(recordedAvgOrder * 0.88);
    const avgOrderValueIDR =
      monthlyOrders > 0 ? Math.round(monthlyRevenueIDR / monthlyOrders) : 0;

    const fulfillmentRatePct =
      validOrders.length > 0
        ? Math.round((fulfilledOrders.length / validOrders.length) * 100)
        : store.status === 'online'
          ? 96
          : 88;

    return {
      storeId: store.id,
      storeName: store.storeName,
      botStatus: store.status,
      monthlyOrders,
      recordedOrdersCount: validOrders.length,
      fulfilledOrdersCount: fulfilledOrders.length,
      monthlyRevenueIDR,
      avgOrderValueIDR,
      fulfillmentRatePct,
    };
  });
}

/**
 * Ranks top-selling products across the scoped store(s) by combining live recorded order line items
 * with deterministic monthly catalog demand weighting from each store's monthly order volume.
 */
export function computeTopSellingProducts(
  stores: StoreBot[],
  orders: OrderRecord[],
  scopeId: string,
  limit: number = 10
): TopSellingProductMetric[] {
  const scopedStores =
    scopeId === 'all' ? stores : stores.filter((s) => s.id === scopeId);
  const scopedOrders = filterOrdersForScope(orders, scopeId).filter(
    (o) => o.status !== 'error'
  );

  // Track exact units & revenue from recorded orders
  const recordedMap = new Map<
    string,
    { units: number; revenue: number; name: string; unitPrice: number; storeId: string; storeName: string }
  >();
  for (const ord of scopedOrders) {
    for (const item of ord.items) {
      const key = `${ord.storeId}::${item.productId}`;
      const lineRevenue = item.unitPrice * item.quantity;
      const existing = recordedMap.get(key);
      if (existing) {
        existing.units += item.quantity;
        existing.revenue += lineRevenue;
      } else {
        recordedMap.set(key, {
          units: item.quantity,
          revenue: lineRevenue,
          name: item.productName,
          unitPrice: item.unitPrice,
          storeId: ord.storeId,
          storeName: ord.storeName,
        });
      }
    }
  }

  const rows: Omit<TopSellingProductMetric, 'rank' | 'revenueSharePct'>[] = [];
  const seenKeys = new Set<string>();

  for (const store of scopedStores) {
    const allStoreItems = store.categories.flatMap((cat) =>
      cat.items.map((item) => ({ item, categoryName: cat.name }))
    );
    const totalCatalogCount = Math.max(1, allStoreItems.length);
    const baselinePool = Math.max(0, store.stats.ordersThisMonth - scopedOrders.filter((o) => o.storeId === store.id).length);

    allStoreItems.forEach(({ item, categoryName }, idx) => {
      const key = `${store.id}::${item.id}`;
      seenKeys.add(key);
      const recorded = recordedMap.get(key);

      // Deterministic monthly weight favouring earlier flagship SKUs + lower remaining stock velocity
      const weightNumerator = totalCatalogCount - idx + (item.stock <= 8 ? 2 : 0);
      const weightDenom = (totalCatalogCount * (totalCatalogCount + 1)) / 2 + totalCatalogCount;
      const estimatedBaselineUnits =
        baselinePool > 0
          ? Math.max(1, Math.round((baselinePool * weightNumerator) / weightDenom))
          : 0;

      const unitsSold = (recorded?.units ?? 0) + estimatedBaselineUnits;
      const revenueIDR =
        (recorded?.revenue ?? 0) + estimatedBaselineUnits * item.price;

      if (unitsSold > 0) {
        rows.push({
          productId: item.id,
          productName: item.name,
          storeId: store.id,
          storeName: store.storeName,
          categoryName,
          unitPrice: item.price,
          unitsSold,
          revenueIDR,
          currentStock: item.stock,
        });
      }
    });
  }

  // Include any ordered items that may have been removed from catalog later
  for (const [key, rec] of recordedMap.entries()) {
    if (!seenKeys.has(key)) {
      rows.push({
        productId: key.split('::')[1] ?? key,
        productName: rec.name,
        storeId: rec.storeId,
        storeName: rec.storeName,
        categoryName: 'Archived SKU',
        unitPrice: rec.unitPrice,
        unitsSold: rec.units,
        revenueIDR: rec.revenue,
        currentStock: 0,
      });
    }
  }

  rows.sort((a, b) => b.revenueIDR - a.revenueIDR || b.unitsSold - a.unitsSold);

  const totalRevenue = rows.reduce((sum, r) => sum + r.revenueIDR, 0);

  return rows.slice(0, limit).map((row, index) => ({
    ...row,
    rank: index + 1,
    revenueSharePct:
      totalRevenue > 0 ? Math.round((row.revenueIDR / totalRevenue) * 100) : 0,
  }));
}

export function buildAnalyticsReportPayload(params: {
  stores: StoreBot[];
  scopeId: string;
  rangeDays: 7 | 14;
  summary: AnalyticsSummary;
  growthSeries: OrderGrowthPoint[];
  activityHours: ActivityHourBucket[];
  queryCategories: QueryCategoryMetric[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  reportMonthLabel?: string;
  generatedAtIso?: string;
}): AnalyticsReportPayload {
  const selectedStore = params.stores.find((s) => s.id === params.scopeId);
  const scopeLabel = selectedStore
    ? `${selectedStore.storeName} (${selectedStore.id})`
    : `All Registered Stores (${params.stores.length})`;
  const generatedAtIso = params.generatedAtIso ?? new Date().toISOString();
  const reportMonthLabel =
    params.reportMonthLabel ??
    getDefaultReportMonthLabel(new Date(generatedAtIso));

  return {
    scopeId: params.scopeId,
    scopeLabel,
    reportMonthLabel,
    rangeDays: params.rangeDays,
    generatedAtIso,
    summary: params.summary,
    monthlySummaries: computeMonthlyOrderSummaries(
      params.stores,
      params.orders,
      params.scopeId
    ),
    topSellingProducts: computeTopSellingProducts(
      params.stores,
      params.orders,
      params.scopeId,
      10
    ),
    growthSeries: params.growthSeries,
    activityHours: params.activityHours,
    queryCategories: params.queryCategories,
    scopedOrders: filterOrdersForScope(params.orders, params.scopeId),
    scopedInteractions: filterInteractionsForScope(params.archiveFiles, params.scopeId),
  };
}

/**
 * Generates a structured multi-section CSV report covering Monthly Order Summaries,
 * Top-Selling Products, Daily Order Growth, Peak Activity Hours (WIB), Customer Query Categories,
 * Order Records, and Customer Interaction Logs.
 */
export function buildAnalyticsCsvReport(report: AnalyticsReportPayload): string {
  const lines: string[] = [];

  lines.push(csvRow(['TSNChatbot Store Analytics & Customer Interaction Report']));
  lines.push(csvRow(['Scope', report.scopeLabel]));
  lines.push(csvRow(['Reporting Month', report.reportMonthLabel]));
  lines.push(csvRow(['Timeframe', `Last ${report.rangeDays} Days`]));
  lines.push(csvRow(['Generated At (UTC)', report.generatedAtIso]));
  lines.push('');

  // Section 1: KPI Summary
  lines.push(csvRow(['SECTION 1: EXECUTIVE SUMMARY']));
  lines.push(csvRow(['Metric', 'Value']));
  lines.push(csvRow([`Total Orders (${report.rangeDays}d)`, report.summary.totalOrders]));
  lines.push(csvRow(['Order Growth vs Earlier Half (%)', `${report.summary.orderGrowthPct}%`]));
  lines.push(csvRow([`Estimated GMV (${report.rangeDays}d IDR)`, report.summary.totalRevenueIDR]));
  lines.push(csvRow(['Estimated GMV Formatted', formatIDR(report.summary.totalRevenueIDR)]));
  lines.push(csvRow(['Peak Activity Window (WIB)', report.summary.peakHourWindow]));
  lines.push(csvRow(['Peak Block Events', report.summary.peakHourEvents]));
  lines.push(csvRow(['Top Customer Query Category', report.summary.topQueryLabel]));
  lines.push(csvRow(['Analyzed Interaction Logs', report.summary.analyzedLogCount]));
  lines.push('');

  // Monthly Order Summaries
  lines.push(csvRow(['SECTION 1B: MONTHLY ORDER SUMMARIES BY STORE']));
  lines.push(
    csvRow([
      'Store ID',
      'Store Name',
      'Monthly Orders',
      'Recorded Orders',
      'Est. Monthly Revenue (IDR)',
      'Avg Order Value (IDR)',
      'Fulfillment Rate (%)',
      'Bot Status',
    ])
  );
  for (const ms of report.monthlySummaries) {
    lines.push(
      csvRow([
        ms.storeId,
        ms.storeName,
        ms.monthlyOrders,
        ms.recordedOrdersCount,
        ms.monthlyRevenueIDR,
        ms.avgOrderValueIDR,
        `${ms.fulfillmentRatePct}%`,
        ms.botStatus,
      ])
    );
  }
  lines.push('');

  // Top-Selling Products
  lines.push(csvRow(['SECTION 1C: TOP-SELLING PRODUCTS']));
  lines.push(
    csvRow([
      'Rank',
      'Product Name',
      'Store',
      'Category',
      'Units Sold',
      'Unit Price (IDR)',
      'Gross Revenue (IDR)',
      'Revenue Share (%)',
      'Current Stock',
    ])
  );
  for (const prod of report.topSellingProducts) {
    lines.push(
      csvRow([
        prod.rank,
        prod.productName,
        prod.storeName,
        prod.categoryName,
        prod.unitsSold,
        prod.unitPrice,
        prod.revenueIDR,
        `${prod.revenueSharePct}%`,
        prod.currentStock,
      ])
    );
  }
  lines.push('');

  // Section 2: Daily Order Growth
  lines.push(csvRow(['SECTION 2: DAILY ORDER GROWTH']));
  lines.push(csvRow(['Date', 'Day Label', 'Orders', 'Revenue (IDR)']));
  for (const pt of report.growthSeries) {
    lines.push(csvRow([pt.dateKey, pt.dateLabel, pt.orders, pt.revenueIDR]));
  }
  lines.push('');

  // Section 3: Peak Activity Hours
  lines.push(csvRow(['SECTION 3: PEAK ACTIVITY HOURS (WIB)']));
  lines.push(csvRow(['2-Hour Window (WIB)', 'Customer Chats', 'Completed Orders', 'Total Activity']));
  for (const hr of report.activityHours) {
    lines.push(csvRow([hr.hourLabel, hr.chats, hr.orders, hr.totalActivity]));
  }
  lines.push('');

  // Section 4: Customer Query Categories
  lines.push(csvRow(['SECTION 4: COMMON CUSTOMER QUERY CATEGORIES']));
  lines.push(csvRow(['Category Label', 'Intent Tag', 'Log Count', 'Share (%)']));
  for (const cat of report.queryCategories) {
    lines.push(csvRow([cat.label, cat.category, cat.count, `${cat.sharePct}%`]));
  }
  lines.push('');

  // Section 5: Recorded Orders
  lines.push(csvRow(['SECTION 5: STORE ORDER RECORDS']));
  lines.push(
    csvRow([
      'Order ID',
      'Purchase Code',
      'Store',
      'Customer',
      'Items',
      'Payment Method',
      'Total (IDR)',
      'Status',
      'Created At',
    ])
  );
  for (const ord of report.scopedOrders) {
    const itemsSummary = ord.items
      .map((i) => `${i.productName} x${i.quantity}`)
      .join('; ');
    lines.push(
      csvRow([
        ord.orderId,
        ord.purchaseCode,
        ord.storeName,
        `${ord.customerName} (${ord.customerId})`,
        itemsSummary,
        ord.paymentMethodLabel,
        ord.total,
        ord.status,
        ord.createdAt,
      ])
    );
  }
  lines.push('');

  // Section 6: Customer Interaction Logs
  lines.push(csvRow(['SECTION 6: CUSTOMER INTERACTION & DRIVE ARCHIVE LOGS']));
  lines.push(
    csvRow([
      'Record ID',
      'Store',
      'Customer',
      'Intent Category',
      'Interaction Summary',
      'Record Type',
      'Folder Path',
      'Archive File Name',
      'Created At',
    ])
  );
  for (const log of report.scopedInteractions) {
    lines.push(
      csvRow([
        log.recordId,
        log.storeName,
        `${log.customerName} (${log.customerId})`,
        log.intentTag,
        extractInteractionSummaryText(log),
        log.recordType,
        log.folderPath,
        log.fileName,
        log.createdAt,
      ])
    );
  }

  return lines.join('\n');
}
