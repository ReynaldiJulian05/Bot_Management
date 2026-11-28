import { BarChart3, CheckCircle2, AlertTriangle, Wrench } from 'lucide-react';
import type { BotHealthStatus, DriveArchiveFile, OrderRecord, StoreBot } from '../types';
import { computeGlobalFleetMetrics } from '../utils/stationDashboardLogic';
import { formatIDR } from '../utils/posLogic';

interface GlobalDashboardWidgetProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  onOpenAnalytics: (storeId?: string) => void;
}

const COMPACT_STATUS_META: Record<
  BotHealthStatus,
  { label: string; textClass: string; Icon: typeof CheckCircle2 }
> = {
  online: { label: 'Active', textClass: 'text-emerald-700', Icon: CheckCircle2 },
  degraded: { label: 'Attention', textClass: 'text-amber-700', Icon: AlertTriangle },
  maintenance: { label: 'Maintenance', textClass: 'text-slate-600', Icon: Wrench },
  offline: { label: 'Offline', textClass: 'text-rose-700', Icon: AlertTriangle },
};

export function GlobalDashboardWidget({
  stores,
  orders,
  archiveFiles,
  onOpenAnalytics,
}: GlobalDashboardWidgetProps) {
  const metrics = computeGlobalFleetMetrics(stores, orders);

  return (
    <section
      aria-label="Global Dashboard"
      data-testid="station-global-dashboard"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Global Dashboard</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Aggregated across {metrics.totalStores} managed Discord store{' '}
            {metrics.totalStores === 1 ? 'bot' : 'bots'} · {archiveFiles.length} Drive archive
            records synced
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenAnalytics()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
        >
          <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
          Open Store Analytics
        </button>
      </div>

      {/* Primary 3-Column Fleet Aggregate KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-slate-200 border-b border-slate-200">
        <div className="p-5 sm:p-6 bg-white" data-testid="kpi-active-stores">
          <p className="text-xs font-medium text-slate-500">Total Active Stores</p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-semibold text-slate-900 font-mono tabular-nums">
              {metrics.activeStores}
            </span>
            <span className="text-sm font-mono tabular-nums text-slate-400">
              / {metrics.totalStores} bots
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {metrics.activeStores} operational · {metrics.attentionStores} need attention ·{' '}
            {metrics.activeChatsToday} chats today
          </p>
        </div>

        <div className="p-5 sm:p-6 bg-white" data-testid="kpi-monthly-orders">
          <p className="text-xs font-medium text-slate-500">Total Monthly Orders</p>
          <p className="mt-2 text-2xl sm:text-3xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.totalMonthlyOrders.toLocaleString('en-US')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            Across all {metrics.totalStores} managed bots · {metrics.recordedOrdersCount} verified
            checkout records
          </p>
        </div>

        <div className="p-5 sm:p-6 bg-white" data-testid="kpi-cumulative-revenue">
          <p className="text-xs font-medium text-slate-500">Cumulative Store Revenue</p>
          <p className="mt-2 text-xl sm:text-2xl xl:text-3xl font-semibold text-slate-900 font-mono tabular-nums whitespace-nowrap">
            {formatIDR(metrics.cumulativeRevenue)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {metrics.activeStores > 0
              ? `Avg ${formatIDR(metrics.avgRevenuePerActiveStore)} / active store`
              : 'No active stores online'}
          </p>
        </div>
      </div>

      {/* Per-Store Fleet Contribution Strip */}
      <div className="px-6 py-3.5 bg-white">
        <div className="flex items-center justify-between text-xs text-slate-500 mb-2.5">
          <span className="font-semibold text-slate-700">Managed Store Breakdown</span>
          <span>Click any store to inspect detailed analytics</span>
        </div>

        <div className="divide-y divide-slate-100">
          {metrics.storeBreakdown.map((item) => {
            const statusInfo = COMPACT_STATUS_META[item.status];
            const StatusIcon = statusInfo.Icon;

            return (
              <div
                key={item.storeId}
                className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4"
              >
                <div className="flex items-center gap-2.5 min-w-0 sm:w-5/12">
                  <span className="font-mono text-xs font-semibold text-slate-500 shrink-0">
                    {item.storeId}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenAnalytics(item.storeId)}
                    className="text-xs sm:text-sm font-medium text-slate-900 hover:text-indigo-600 truncate text-left cursor-pointer transition-colors"
                  >
                    {item.storeName}
                  </button>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${statusInfo.textClass}`}
                  >
                    <StatusIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {statusInfo.label}
                  </span>
                </div>

                <div className="flex items-center gap-4 sm:gap-6 sm:flex-1 sm:justify-end">
                  <div className="hidden md:flex items-center gap-2 w-32 shrink-0">
                    <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 rounded-full"
                        style={{ width: `${Math.min(100, Math.max(2, item.revenueSharePct))}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 w-10 text-right">
                      {item.revenueSharePct.toFixed(1)}%
                    </span>
                  </div>

                  <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap w-24 text-right">
                    {item.monthlyOrders.toLocaleString('en-US')} orders
                  </span>

                  <span className="text-xs sm:text-sm font-semibold font-mono tabular-nums text-slate-900 whitespace-nowrap w-32 text-right">
                    {formatIDR(item.cumulativeRevenue)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
