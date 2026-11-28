import type { OrderLineItem, ProductItem, StoreBot } from '../types';

export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

export type StockAlertSeverity = 'out_of_stock' | 'critical' | 'low';

export interface LowStockAlert {
  id: string;
  storeId: string;
  storeName: string;
  categoryId: string;
  categoryName: string;
  productId: string;
  productName: string;
  currentStock: number;
  threshold: number;
  deficit: number;
  severity: StockAlertSeverity;
}

export function getStoreLowStockThreshold(store: StoreBot): number {
  if (
    typeof store.lowStockThreshold === 'number' &&
    Number.isFinite(store.lowStockThreshold) &&
    store.lowStockThreshold >= 0
  ) {
    return Math.floor(store.lowStockThreshold);
  }
  return DEFAULT_LOW_STOCK_THRESHOLD;
}

export function getEffectiveProductThreshold(
  item: ProductItem,
  store: StoreBot
): number {
  if (
    typeof item.lowStockThreshold === 'number' &&
    Number.isFinite(item.lowStockThreshold) &&
    item.lowStockThreshold >= 0
  ) {
    return Math.floor(item.lowStockThreshold);
  }
  return getStoreLowStockThreshold(store);
}

export function isProductLowStock(item: ProductItem, store: StoreBot): boolean {
  const threshold = getEffectiveProductThreshold(item, store);
  if (threshold <= 0) return false;
  return item.stock < threshold;
}

function classifySeverity(stock: number, threshold: number): StockAlertSeverity {
  if (stock <= 0) return 'out_of_stock';
  if (stock <= Math.max(2, Math.floor(threshold * 0.3))) return 'critical';
  return 'low';
}

/**
 * Evaluates all products for a single store and returns active low-stock alerts
 * sorted by severity (out_of_stock -> critical -> low) and lowest remaining stock.
 */
export function evaluateStoreLowStockAlerts(store: StoreBot): LowStockAlert[] {
  const alerts: LowStockAlert[] = [];

  for (const cat of store.categories) {
    for (const item of cat.items) {
      const threshold = getEffectiveProductThreshold(item, store);
      if (threshold > 0 && item.stock < threshold) {
        alerts.push({
          id: `${store.id}::${cat.id}::${item.id}`,
          storeId: store.id,
          storeName: store.storeName,
          categoryId: cat.id,
          categoryName: cat.name,
          productId: item.id,
          productName: item.name,
          currentStock: item.stock,
          threshold,
          deficit: Math.max(1, threshold - item.stock),
          severity: classifySeverity(item.stock, threshold),
        });
      }
    }
  }

  return alerts.sort((a, b) => {
    if (a.currentStock !== b.currentStock) return a.currentStock - b.currentStock;
    return b.deficit - a.deficit;
  });
}

/**
 * Evaluates low-stock alerts across the entire multi-tenant store fleet
 * for display on the Main Station dashboard.
 */
export function evaluateFleetLowStockAlerts(stores: StoreBot[]): LowStockAlert[] {
  const all = stores.flatMap((store) => evaluateStoreLowStockAlerts(store));
  const severityRank: Record<StockAlertSeverity, number> = {
    out_of_stock: 0,
    critical: 1,
    low: 2,
  };

  return all.sort((a, b) => {
    if (severityRank[a.severity] !== severityRank[b.severity]) {
      return severityRank[a.severity] - severityRank[b.severity];
    }
    if (a.currentStock !== b.currentStock) return a.currentStock - b.currentStock;
    return a.storeName.localeCompare(b.storeName);
  });
}

/**
 * Applies stock deductions to a store when a live checkout order is completed,
 * clamping stock cleanly at 0 so low-stock alerts trigger automatically.
 */
export function applyOrderStockDeduction(
  store: StoreBot,
  orderItems: OrderLineItem[]
): StoreBot {
  if (orderItems.length === 0) return store;

  const qtyByProduct = new Map<string, number>();
  for (const line of orderItems) {
    qtyByProduct.set(
      line.productId,
      (qtyByProduct.get(line.productId) ?? 0) + Math.max(1, line.quantity)
    );
  }

  return {
    ...store,
    categories: store.categories.map((cat) => ({
      ...cat,
      items: cat.items.map((item) => {
        const deducted = qtyByProduct.get(item.id);
        if (!deducted) return item;
        return {
          ...item,
          stock: Math.max(0, item.stock - deducted),
        };
      }),
    })),
  };
}
