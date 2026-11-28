import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Package,
  Search,
  ShoppingBag,
  Store,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type { CustomerCrmProfile, OrderRecord, StoreBot } from '../types';
import { SENTIMENT_BAND_META } from '../utils/customerCrmLogic';
import { formatIDR } from '../utils/posLogic';
import {
  runStationGlobalSearch,
  type StationGlobalSearchScope,
} from '../utils/stationGlobalSearch';

interface StationGlobalSearchBarProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  crmCustomers: CustomerCrmProfile[];
  onOpenStorePos: (storeId: string) => void;
  onOpenOrderTracking: (order: OrderRecord) => void;
  onFocusCustomerCrm: (customerId: string) => void;
}

const SCOPE_OPTIONS: { id: StationGlobalSearchScope; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'orders', label: 'Orders' },
  { id: 'crm', label: 'Customer CRM' },
  { id: 'inventory', label: 'Inventory' },
];

export function StationGlobalSearchBar({
  stores,
  orders,
  crmCustomers,
  onOpenStorePos,
  onOpenOrderTracking,
  onFocusCustomerCrm,
}: StationGlobalSearchBarProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<StationGlobalSearchScope>('all');

  const results = useMemo(
    () =>
      runStationGlobalSearch({
        query,
        scope,
        stores,
        orders,
        crmCustomers,
        maxPerCategory: 6,
      }),
    [query, scope, stores, orders, crmCustomers]
  );

  const hasQuery = results.normalizedQuery.length > 0;

  return (
    <div
      data-testid="station-global-search"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Search Input & Scope Controls */}
      <div className="p-3.5 sm:px-5 sm:py-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder="Global search: filter store orders, Customer CRM profiles, or product inventory..."
            aria-label="Global search across orders, Customer CRM, and product inventory"
            data-testid="station-global-search-input"
            className="w-full pl-10 pr-10 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear global search"
              className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Global search category filter"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start lg:self-auto shrink-0 overflow-x-auto max-w-full"
        >
          {SCOPE_OPTIONS.map((opt) => {
            const count =
              opt.id === 'all'
                ? results.counts.all
                : opt.id === 'orders'
                  ? results.counts.orders
                  : opt.id === 'crm'
                    ? results.counts.crm
                    : results.counts.inventory;
            const active = scope === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`global-search-tab-${opt.id}`}
                onClick={() => setScope(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
                {hasQuery && (
                  <span className="ml-1.5 font-mono tabular-nums text-[11px] text-slate-500">
                    ({count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Multi-Domain Filtered Results */}
      {hasQuery && (
        <div
          data-testid="station-global-search-results"
          className="border-t border-slate-200 bg-slate-50/60"
        >
          {results.counts.all === 0 ? (
            <div className="px-5 py-6 text-center space-y-1">
              <p className="text-sm font-medium text-slate-900">
                No matching orders, CRM customers, or inventory items for &ldquo;{results.query.trim()}&rdquo;
              </p>
              <p className="text-xs text-slate-500">
                Try searching an order code (e.g. ORD-), customer name, store ID, SKU, or &ldquo;low stock&rdquo;.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {/* Orders Group */}
              {results.orders.length > 0 && (
                <div className="p-4 sm:px-5 space-y-2.5" data-testid="global-search-orders-group">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <ShoppingBag className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                      Store Orders ({results.counts.orders})
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      Showing {results.orders.length} of {results.counts.orders}
                    </span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {results.orders.map(({ order, itemsSummary, matchedFields }) => (
                      <div
                        key={`${order.orderId}-${order.purchaseCode}`}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                            <span className="font-mono text-xs font-semibold text-indigo-700">
                              {order.purchaseCode}
                            </span>
                            <span className="font-semibold text-slate-900 truncate">
                              {order.customerName}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-xs text-slate-600">{order.storeName}</span>
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {itemsSummary} · {order.paymentMethodLabel} · Matched: {matchedFields.join(', ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 self-start sm:self-center">
                          <div className="text-right">
                            <p className="text-xs font-semibold font-mono tabular-nums text-slate-900">
                              {formatIDR(order.total)}
                            </p>
                            <p className="text-[11px] text-slate-500 capitalize">
                              {order.status.replace('_', ' ')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenOrderTracking(order)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                            Track
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Customer CRM Group */}
              {results.customers.length > 0 && (
                <div className="p-4 sm:px-5 space-y-2.5" data-testid="global-search-crm-group">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                      Customer CRM Entries ({results.counts.crm})
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      Showing {results.customers.length} of {results.counts.crm}
                    </span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {results.customers.map(({ profile, matchedFields }) => {
                      const sentimentMeta = SENTIMENT_BAND_META[profile.sentimentBand];
                      return (
                        <div
                          key={profile.customerId}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                              <span className="font-semibold text-slate-900">
                                {profile.customerName}
                              </span>
                              <span className="font-mono text-xs text-slate-500">
                                {profile.discordHandle}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className={`text-xs font-semibold ${sentimentMeta.textClass}`}>
                                Sentiment {profile.sentimentScore}/100
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {profile.totalOrders} {profile.totalOrders === 1 ? 'order' : 'orders'} ·{' '}
                              {formatIDR(profile.totalSpentIDR)} spent ·{' '}
                              {profile.email || profile.whatsapp || profile.customerId} · Matched:{' '}
                              {matchedFields.join(', ')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onFocusCustomerCrm(profile.customerId);
                              setQuery('');
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                          >
                            View in CRM
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Product Inventory Group */}
              {results.inventory.length > 0 && (
                <div className="p-4 sm:px-5 space-y-2.5" data-testid="global-search-inventory-group">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                      Product Inventory ({results.counts.inventory})
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      Showing {results.inventory.length} of {results.counts.inventory}
                    </span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {results.inventory.map((item) => {
                      const stockColor =
                        item.stockStatus === 'out_of_stock'
                          ? 'text-rose-700'
                          : item.stockStatus === 'low_stock'
                            ? 'text-amber-700'
                            : 'text-emerald-700';
                      const stockLabel =
                        item.stockStatus === 'out_of_stock'
                          ? 'Out of Stock'
                          : item.stockStatus === 'low_stock'
                            ? `Low (${item.stock}/${item.lowStockThreshold})`
                            : `${item.stock} in stock`;

                      return (
                        <div
                          key={`${item.storeId}-${item.productId}`}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                              <span className="font-mono text-xs font-semibold text-slate-500">
                                {item.storeId}
                              </span>
                              <span className="font-semibold text-slate-900 truncate">
                                {item.productName}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className={`text-xs font-semibold font-mono tabular-nums ${stockColor}`}>
                                {stockLabel}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {item.storeName} · {item.categoryName} · {formatIDR(item.price)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenStorePos(item.storeId)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                          >
                            <Store className="w-3.5 h-3.5" aria-hidden="true" />
                            Manage in POS
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
