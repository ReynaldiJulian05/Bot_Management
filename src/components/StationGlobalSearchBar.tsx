import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Calendar,
  Package,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type {
  CustomerCrmProfile,
  OrderRecord,
  StoreBot,
  SystemActivityCategory,
  SystemActivityLogEntry,
} from '../types';
import { SENTIMENT_BAND_META } from '../utils/customerCrmLogic';
import { formatIDR } from '../utils/posLogic';
import { ACTIVITY_CATEGORY_META } from '../utils/stationDashboardLogic';
import {
  runStationGlobalSearch,
  type StationGlobalSearchScope,
} from '../utils/stationGlobalSearch';

interface StationGlobalSearchBarProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  crmCustomers: CustomerCrmProfile[];
  systemActivityLogs: SystemActivityLogEntry[];
  onOpenStorePos: (storeId: string) => void;
  onOpenOrderTracking: (order: OrderRecord) => void;
  onFocusCustomerCrm: (customerId: string) => void;
  onFocusSystemActivity?: () => void;
}

const SCOPE_OPTIONS: { id: StationGlobalSearchScope; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'orders', label: 'Orders' },
  { id: 'crm', label: 'Customer CRM' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'activity', label: 'Activity Log' },
];

const ACTIVITY_TYPE_OPTIONS: Array<{ value: SystemActivityCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All Activity Types' },
  ...(Object.entries(ACTIVITY_CATEGORY_META) as Array<
    [SystemActivityCategory, { label: string }]
  >).map(([value, meta]) => ({
    value,
    label: meta.label,
  })),
];

export function StationGlobalSearchBar({
  stores,
  orders,
  crmCustomers,
  systemActivityLogs,
  onOpenStorePos,
  onOpenOrderTracking,
  onFocusCustomerCrm,
  onFocusSystemActivity,
}: StationGlobalSearchBarProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<StationGlobalSearchScope>('all');
  const [showFilters, setShowFilters] = useState(false);

  const [storeIdFilter, setStoreIdFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [activityTypeFilter, setActivityTypeFilter] = useState<SystemActivityCategory | 'all'>('all');

  const results = useMemo(
    () =>
      runStationGlobalSearch({
        query,
        scope,
        filters: {
          storeId: storeIdFilter,
          dateFrom,
          dateTo,
          activityType: activityTypeFilter,
        },
        stores,
        orders,
        crmCustomers,
        systemActivityLogs,
        maxPerCategory: 6,
      }),
    [
      query,
      scope,
      storeIdFilter,
      dateFrom,
      dateTo,
      activityTypeFilter,
      stores,
      orders,
      crmCustomers,
      systemActivityLogs,
    ]
  );

  const showResults =
    results.normalizedQuery.length > 0 ||
    results.hasActiveFilters ||
    scope !== 'all';

  const hasDisplayedResults =
    results.orders.length > 0 ||
    results.customers.length > 0 ||
    results.inventory.length > 0 ||
    results.activities.length > 0;

  const activeScopeLabel =
    SCOPE_OPTIONS.find((opt) => opt.id === scope)?.label ?? 'All';

  const handleResetFilters = () => {
    setStoreIdFilter('all');
    setDateFrom('');
    setDateTo('');
    setActivityTypeFilter('all');
  };

  const handleClearAll = () => {
    setQuery('');
    setScope('all');
    handleResetFilters();
  };

  return (
    <div
      data-testid="station-global-search"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Search Input & Scope Controls */}
      <div className="p-3.5 sm:px-5 sm:py-3.5 flex flex-col xl:flex-row xl:items-center gap-3">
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
            placeholder="Global search: orders, CRM customers, inventory, or system activity logs..."
            aria-label="Global search across orders, Customer CRM, inventory, and system activity"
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

        <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto xl:shrink-0">
          <button
            type="button"
            aria-expanded={showFilters}
            data-testid="global-search-filters-toggle"
            onClick={() => setShowFilters((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showFilters || results.activeFilterCount > 0
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Filters</span>
            {results.activeFilterCount > 0 && (
              <span className="font-mono tabular-nums font-semibold">
                ({results.activeFilterCount})
              </span>
            )}
          </button>

          <div
            role="tablist"
            aria-label="Global search category filter"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg w-full sm:w-auto"
          >
            {SCOPE_OPTIONS.map((opt) => {
              const count =
                opt.id === 'all'
                  ? results.counts.all
                  : opt.id === 'orders'
                    ? results.counts.orders
                    : opt.id === 'crm'
                      ? results.counts.crm
                      : opt.id === 'inventory'
                        ? results.counts.inventory
                        : results.counts.activity;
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
                  {showResults && (
                    <span className="ml-1.5 font-mono tabular-nums text-[11px] text-slate-500">
                      ({count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Expandable Advanced Filters Bar: Store ID, Date Range, Activity Type */}
      {showFilters && (
        <div
          data-testid="global-search-advanced-filters"
          className="px-3.5 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end"
        >
          <div className="lg:col-span-3">
            <label
              htmlFor="global-filter-store"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Store ID
            </label>
            <select
              id="global-filter-store"
              value={storeIdFilter}
              onChange={(e) => setStoreIdFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            >
              <option value="all">All Stores ({stores.length})</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — {s.storeName}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="global-filter-date-from"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Date From (UTC)
            </label>
            <div className="relative">
              <Calendar
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="global-filter-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full pl-8 pr-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="global-filter-date-to"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Date To (UTC)
            </label>
            <div className="relative">
              <Calendar
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="global-filter-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full pl-8 pr-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="global-filter-activity-type"
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Activity Type
            </label>
            <select
              id="global-filter-activity-type"
              value={activityTypeFilter}
              onChange={(e) => {
                const nextVal = e.target.value as SystemActivityCategory | 'all';
                setActivityTypeFilter(nextVal);
                if (nextVal !== 'all' && scope !== 'all' && scope !== 'activity') {
                  setScope('activity');
                }
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            >
              {ACTIVITY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2 flex justify-start lg:justify-end">
            <button
              type="button"
              disabled={results.activeFilterCount === 0}
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset Filters
            </button>
          </div>
        </div>
      )}

      {/* Live Multi-Domain Filtered Results */}
      {showResults && (
        <div
          data-testid="station-global-search-results"
          className="border-t border-slate-200 bg-slate-50/60"
        >
          {scope !== 'all' && (
            <div className="px-4 sm:px-5 py-2 border-b border-slate-200 bg-white flex items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                Filtered by category:{' '}
                <span className="font-semibold text-slate-900">{activeScopeLabel}</span>
              </p>
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Clear Filter
              </button>
            </div>
          )}
          {!hasDisplayedResults ? (
            <div className="px-5 py-6 text-center space-y-2" data-testid="global-search-empty-state">
              <p className="text-sm font-medium text-slate-900">
                {scope !== 'all' && results.counts.all > 0
                  ? `No ${activeScopeLabel} records match the current filter`
                  : 'No matching records found for the current search & filters'}
              </p>
              <p className="text-xs text-slate-500">
                {scope !== 'all' && results.counts.all > 0
                  ? 'Try another category tab above or reset the active filter.'
                  : 'Adjust Store ID, Date Range, Activity Type, or search text (order code, customer name, SKU, or "low stock").'}
              </p>
              {(results.hasActiveFilters || results.normalizedQuery || scope !== 'all') && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md cursor-pointer"
                >
                  Clear Search &amp; Filters
                </button>
              )}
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
                            <span className="text-xs text-slate-600">
                              {order.storeId} ({order.storeName})
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {itemsSummary} · {order.paymentMethodLabel} · {order.createdAt.slice(0, 10)} ·{' '}
                            {matchedFields.join(', ')}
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
                              {profile.email || profile.whatsapp || profile.customerId} ·{' '}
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

              {/* System Activity Log Group */}
              {results.activities.length > 0 && (
                <div className="p-4 sm:px-5 space-y-2.5" data-testid="global-search-activity-group">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                      System Activity Log ({results.counts.activity})
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      Showing {results.activities.length} of {results.counts.activity}
                    </span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {results.activities.map(({ entry, categoryLabel }) => (
                      <div
                        key={entry.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                            <span className="text-xs font-semibold text-indigo-700">
                              {categoryLabel}
                            </span>
                            <span className="font-semibold text-slate-900 truncate">
                              {entry.title}
                            </span>
                            {entry.storeId && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="font-mono text-xs text-slate-500">
                                  {entry.storeId}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {[
                              entry.detail,
                              entry.actor,
                              entry.geoLocation?.displayLabel ?? '',
                              entry.deviceFingerprint?.fingerprintId ?? '',
                              `${entry.timestamp.slice(0, 19).replace('T', ' ')} UTC`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                        {onFocusSystemActivity && (
                          <button
                            type="button"
                            onClick={onFocusSystemActivity}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                          >
                            View Activity Log
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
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
