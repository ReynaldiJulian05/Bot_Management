import { useMemo } from 'react';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { OrderRecord, StoreBot } from '../types';
import { buildStoreSevenDayOrderVolume } from '../utils/stationDashboardLogic';

interface StoreOrderMiniChartProps {
  store: StoreBot;
  orders: OrderRecord[];
  onOpenAnalytics: (storeId: string) => void;
}

export function StoreOrderMiniChart({
  store,
  orders,
  onOpenAnalytics,
}: StoreOrderMiniChartProps) {
  const summary = useMemo(
    () => buildStoreSevenDayOrderVolume(store, orders),
    [store, orders]
  );

  const maxVal = Math.max(1, ...summary.points.map((pt) => pt.orders));

  const trendColor =
    summary.trend === 'up'
      ? 'text-emerald-700'
      : summary.trend === 'down'
        ? 'text-rose-700'
        : 'text-slate-600';

  const TrendIcon =
    summary.trend === 'up'
      ? TrendingUp
      : summary.trend === 'down'
        ? TrendingDown
        : Minus;

  const deltaLabel =
    summary.deltaPct > 0
      ? `+${summary.deltaPct}%`
      : summary.deltaPct < 0
        ? `${summary.deltaPct}%`
        : '0%';

  return (
    <button
      type="button"
      onClick={() => onOpenAnalytics(store.id)}
      data-testid={`store-mini-chart-${store.id}`}
      title={`7-day order volume for ${store.storeName}: ${summary.totalOrders7d} orders (${deltaLabel}). Click to open analytics.`}
      aria-label={`7-day order volume chart for ${store.storeName}: ${summary.totalOrders7d} orders, trend ${deltaLabel}. Open Store Analytics.`}
      className="group text-left rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-indigo-50/50 hover:border-indigo-200 px-2.5 py-2 transition-colors cursor-pointer block w-[152px]"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[11px] font-semibold font-mono tabular-nums text-slate-800">
          {summary.totalOrders7d} orders
        </span>
        <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold font-mono tabular-nums ${trendColor}`}>
          <TrendIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
          {deltaLabel}
        </span>
      </div>

      <svg
        viewBox="0 0 112 30"
        className="w-full h-7 overflow-visible"
        role="img"
        aria-hidden="true"
      >
        {summary.points.map((pt, idx) => {
          const barWidth = 10;
          const gap = 6;
          const x = idx * (barWidth + gap);
          const barHeight = Math.max(4, Math.round((pt.orders / maxVal) * 26));
          const y = 28 - barHeight;
          const isLatest = idx === summary.points.length - 1;

          return (
            <g key={pt.dateKey}>
              <title>{`${pt.dateLabel}: ${pt.orders} orders`}</title>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={2.5}
                fill={
                  isLatest
                    ? '#4F46E5'
                    : summary.trend === 'down'
                      ? '#CBD5E1'
                      : '#A5B4FC'
                }
                className="transition-opacity group-hover:opacity-90"
              />
            </g>
          );
        })}
      </svg>

      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mt-1">
        <span>{summary.points[0]?.dateLabel ?? '7d'}</span>
        <span>Today</span>
      </div>
    </button>
  );
}
