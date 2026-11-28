import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  Award,
  Calendar,
  Clock,
  Download,
  FileText,
  FolderSync,
  MessageSquareText,
  TrendingUp,
} from 'lucide-react';
import type { DriveArchiveFile, OrderRecord, StoreBot } from '../types';
import {
  buildAnalyticsReportPayload,
  computeMonthlyOrderSummaries,
  computeTopSellingProducts,
  extractInteractionSummaryText,
  getDefaultReportMonthLabel,
} from '../utils/analyticsExport';
import {
  buildOrderGrowthSeries,
  buildPeakActivityHours,
  computeAnalyticsSummary,
  extractCustomerQueryCategories,
} from '../utils/analyticsLogic';
import {
  downloadAnalyticsCsvReport,
  downloadAnalyticsPdfReport,
} from '../utils/pdfReportBuilder';
import { formatIDR } from '../utils/posLogic';

interface StoreAnalyticsViewProps {
  stores: StoreBot[];
  activeStoreId: string;
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  onSelectStore: (storeId: string) => void;
  onOpenDriveLogs: () => void;
}

export function StoreAnalyticsView({
  stores,
  activeStoreId,
  orders,
  archiveFiles,
  onSelectStore,
  onOpenDriveLogs,
}: StoreAnalyticsViewProps) {
  const [scopeStoreId, setScopeStoreId] = useState<string>(activeStoreId);
  const [rangeDays, setRangeDays] = useState<7 | 14>(7);
  const [growthMetric, setGrowthMetric] = useState<'orders' | 'revenueIDR'>('orders');
  const [exportFeedback, setExportFeedback] = useState<string>('');
  const [reportMonthLabel, setReportMonthLabel] = useState<string>(() =>
    getDefaultReportMonthLabel()
  );
  const [includeMonthlySummary, setIncludeMonthlySummary] = useState(true);
  const [includeTopProducts, setIncludeTopProducts] = useState(true);
  const [includeInteractionLogs, setIncludeInteractionLogs] = useState(true);
  const prevActiveStoreRef = useRef(activeStoreId);

  const reportMonthOptions = useMemo(() => {
    const now = new Date();
    const opts: string[] = [];
    for (let offset = 0; offset < 4; offset += 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
      opts.push(getDefaultReportMonthLabel(d));
    }
    return opts;
  }, []);

  useEffect(() => {
    if (prevActiveStoreRef.current !== activeStoreId) {
      prevActiveStoreRef.current = activeStoreId;
      setScopeStoreId((prev) => (prev === 'all' ? 'all' : activeStoreId));
    }
  }, [activeStoreId]);

  const effectiveScopeId =
    scopeStoreId === 'all' || stores.some((s) => s.id === scopeStoreId)
      ? scopeStoreId
      : activeStoreId;

  const selectedStoreObj = stores.find((s) => s.id === effectiveScopeId);

  const growthSeries = useMemo(
    () => buildOrderGrowthSeries(stores, orders, effectiveScopeId, rangeDays),
    [stores, orders, effectiveScopeId, rangeDays]
  );

  const activityHours = useMemo(
    () => buildPeakActivityHours(stores, archiveFiles, orders, effectiveScopeId),
    [stores, archiveFiles, orders, effectiveScopeId]
  );

  const queryCategories = useMemo(
    () => extractCustomerQueryCategories(archiveFiles, effectiveScopeId),
    [archiveFiles, effectiveScopeId]
  );

  const scopedInteractions = useMemo(() => {
    const nonAccount = archiveFiles.filter((f) => f.rootCategory !== 'Accounts');
    return effectiveScopeId === 'all'
      ? nonAccount
      : nonAccount.filter((f) => f.storeId === effectiveScopeId);
  }, [archiveFiles, effectiveScopeId]);

  const scopedLogCount = scopedInteractions.length;

  const monthlySummaries = useMemo(
    () => computeMonthlyOrderSummaries(stores, orders, effectiveScopeId),
    [stores, orders, effectiveScopeId]
  );

  const topSellingProducts = useMemo(
    () => computeTopSellingProducts(stores, orders, effectiveScopeId, 8),
    [stores, orders, effectiveScopeId]
  );

  const summary = useMemo(
    () =>
      computeAnalyticsSummary(
        growthSeries,
        activityHours,
        queryCategories,
        scopedLogCount
      ),
    [growthSeries, activityHours, queryCategories, scopedLogCount]
  );

  const handleExportReport = (format: 'csv' | 'pdf') => {
    const payload = buildAnalyticsReportPayload({
      stores,
      scopeId: effectiveScopeId,
      rangeDays,
      summary,
      growthSeries,
      activityHours,
      queryCategories,
      orders,
      archiveFiles,
      reportMonthLabel,
    });
    const filename =
      format === 'csv'
        ? downloadAnalyticsCsvReport(payload)
        : downloadAnalyticsPdfReport(payload, {
            includeMonthlySummary,
            includeTopProducts,
            includeInteractionLogs,
            reportMonthLabel,
          });
    setExportFeedback(
      `Downloaded ${format.toUpperCase()} report (${reportMonthLabel}): ${filename} · ${payload.monthlySummaries.length} store summaries · ${payload.topSellingProducts.length} top products · ${payload.scopedInteractions.length} interaction logs.`
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Store / Timeframe Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Store Performance &amp; Log Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Track daily order growth, hourly Discord demand windows, and customer query categories extracted directly from archived store logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <label htmlFor="analytics-store-select" className="text-xs font-medium text-slate-600">
              Scope:
            </label>
            <select
              id="analytics-store-select"
              value={effectiveScopeId}
              onChange={(e) => {
                const next = e.target.value;
                setScopeStoreId(next);
                if (next !== 'all') {
                  onSelectStore(next);
                }
              }}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            >
              <option value="all">All Registered Stores ({stores.length})</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — {s.storeName}
                </option>
              ))}
            </select>
          </div>

          <div
            role="group"
            aria-label="Analytics date range"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
          >
            {([7, 14] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  rangeDays === days
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {days} Days
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Export analytics report"
            className="inline-flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => handleExportReport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportReport('pdf')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              Download PDF Report
            </button>
          </div>
        </div>
      </div>

      {exportFeedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5"
        >
          <span className="font-mono break-all">{exportFeedback}</span>
          <button
            type="button"
            onClick={() => setExportFeedback('')}
            className="text-emerald-700 hover:text-emerald-900 underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4-Column KPI Summary Strip */}
      <section
        aria-label="Store analytics summary metrics"
        className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="p-4 sm:p-5 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Orders ({rangeDays}d Period)
          </p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.totalOrders}
          </p>
          <p
            className={`mt-1 text-xs font-medium tabular-nums inline-flex items-center gap-1 ${
              summary.orderGrowthPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {summary.orderGrowthPct >= 0 ? '+' : ''}
              {summary.orderGrowthPct}% vs earlier half
            </span>
          </p>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <p className="text-xs font-medium text-slate-500">
            Estimated GMV ({rangeDays}d)
          </p>
          <p className="mt-2 text-base sm:text-xl font-semibold text-slate-900 font-mono tabular-nums whitespace-nowrap">
            {formatIDR(summary.totalRevenueIDR)}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {selectedStoreObj ? selectedStoreObj.storeName : 'Combined fleet stores'}
          </p>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <p className="text-xs font-medium text-slate-500">Peak Activity Window</p>
          <p className="mt-2 text-base sm:text-xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.peakHourWindow}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.peakHourEvents} chats &amp; orders in peak block
          </p>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <p className="text-xs font-medium text-slate-500">Top Customer Query</p>
          <p className="mt-2 text-base sm:text-xl font-semibold text-slate-900 truncate">
            {summary.topQueryLabel}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {summary.topQuerySharePct}% share · {summary.analyzedLogCount} logs parsed
          </p>
        </div>
      </section>

      {/* CHART 1: Full-Width Store Order Growth AreaChart */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Store Order Growth — {selectedStoreObj ? selectedStoreObj.storeName : 'All Stores'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Daily checkout trajectory combining historical store baselines with live orders placed in Discord Simulator.
            </p>
          </div>

          <div
            role="group"
            aria-label="Order growth chart metric"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start"
          >
            <button
              type="button"
              onClick={() => setGrowthMetric('orders')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                growthMetric === 'orders'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Order Volume
            </button>
            <button
              type="button"
              onClick={() => setGrowthMetric('revenueIDR')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                growthMetric === 'revenueIDR'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Revenue (IDR)
            </button>
          </div>
        </div>

        <div className="w-full h-[300px]" data-testid="chart-order-growth">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart
              data={growthSeries}
              margin={{ top: 10, right: 16, left: 4, bottom: 0 }}
            >
              <defs>
                <linearGradient id="tsnOrderGrowthFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="dateLabel"
                tick={{ fontSize: 12, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 12, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                width={growthMetric === 'revenueIDR' ? 88 : 42}
                tickFormatter={(value: number) =>
                  growthMetric === 'revenueIDR'
                    ? value >= 1_000_000
                      ? `Rp ${(value / 1_000_000).toFixed(1)}M`
                      : `Rp ${(value / 1_000).toFixed(0)}k`
                    : String(value)
                }
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#E2E8F0',
                  borderRadius: '8px',
                  fontSize: '12px',
                  boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                }}
                formatter={(value) => {
                  const num = Number(value ?? 0);
                  return growthMetric === 'revenueIDR'
                    ? [formatIDR(num), 'Daily Revenue']
                    : [`${num} orders`, 'Daily Orders'];
                }}
              />
              <Area
                type="monotone"
                dataKey={growthMetric}
                stroke="#4F46E5"
                strokeWidth={2.25}
                fillOpacity={1}
                fill="url(#tsnOrderGrowthFill)"
                isAnimationActive={false}
                activeDot={{ r: 5, fill: '#4F46E5', stroke: '#FFFFFF', strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* BOTTOM 2-COLUMN SPLIT: Peak Activity Hours + Customer Query Categories */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* CHART 2: Peak Activity Hours Stacked BarChart */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                Peak Activity Hours (WIB)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Hourly Discord customer chats and completed orders grouped in 2-hour windows.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600 inline-block" aria-hidden="true" />
                Chats
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-teal-600 inline-block" aria-hidden="true" />
                Orders
              </span>
            </div>
          </div>

          <div className="w-full h-[290px] flex-1" data-testid="chart-peak-hours">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={activityHours}
                margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="hourLabel"
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Bar
                  dataKey="chats"
                  name="Customer Chats"
                  stackId="activity"
                  fill="#4F46E5"
                  isAnimationActive={false}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="orders"
                  name="Completed Orders"
                  stackId="activity"
                  fill="#0D9488"
                  isAnimationActive={false}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* CHART 3: Common Customer Query Categories Extracted from Log Data */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <MessageSquareText className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                Customer Query Categories
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Extracted live from archived <span className="font-mono">101 / 102 / 103</span> store logs.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenDriveLogs}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
              View Logs
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>

          {queryCategories.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
              <p className="text-sm font-medium text-slate-800">No logs recorded for this store yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Send a message in Discord Bot Simulator to populate query analytics.
              </p>
            </div>
          ) : (
            <>
              <div className="w-full h-[200px]" data-testid="chart-query-categories">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart
                    data={queryCategories}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      domain={[0, 'dataMax']}
                      tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={150}
                      interval={0}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                      }}
                      formatter={(value) => [`${Number(value ?? 0)} logs`, 'Extracted Records']}
                    />
                    <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false}>
                      {queryCategories.map((entry) => (
                        <Cell key={entry.category} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Clean Tabular Breakdown List */}
              <div className="mt-4 pt-3 border-t border-slate-200 divide-y divide-slate-100 text-xs">
                {queryCategories.map((cat) => (
                  <div key={cat.category} className="py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: cat.color }}
                        aria-hidden="true"
                      />
                      <span className="font-medium text-slate-800 truncate">{cat.label}</span>
                      <span className="font-mono text-[11px] text-slate-400 truncate hidden sm:inline">
                        ({cat.category})
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                      <span className="text-slate-900 font-semibold">{cat.count}</span>
                      <span className="text-slate-500 w-9 text-right">{cat.sharePct}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      {/* MONTHLY BUSINESS PDF REPORT BUILDER: Monthly Order Summaries, Top-Selling Products & Customer Interaction Logs */}
      <section
        aria-labelledby="monthly-pdf-report-heading"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2
              id="monthly-pdf-report-heading"
              className="text-base font-semibold text-slate-900 flex items-center gap-2"
            >
              <FileText className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
              Monthly Business PDF Report Builder
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize and download an executive PDF report containing monthly order summaries, top-selling products, and archived customer interaction logs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <label
                htmlFor="pdf-report-month-select"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                Month:
              </label>
              <select
                id="pdf-report-month-select"
                value={reportMonthLabel}
                onChange={(e) => setReportMonthLabel(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {reportMonthOptions.map((month) => (
                  <option key={month} value={month}>
                    {month}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={!includeMonthlySummary && !includeTopProducts && !includeInteractionLogs}
              onClick={() => handleExportReport('pdf')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Generate &amp; Download PDF
            </button>
          </div>
        </div>

        {/* Report Section Inclusion Toggles */}
        <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
          <span className="font-medium text-slate-500">Include in PDF:</span>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeMonthlySummary}
              onChange={(e) => setIncludeMonthlySummary(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Monthly Order Summaries ({monthlySummaries.length})</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTopProducts}
              onChange={(e) => setIncludeTopProducts(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Top-Selling Products ({topSellingProducts.length})</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeInteractionLogs}
              onChange={(e) => setIncludeInteractionLogs(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Customer Interaction Logs ({scopedInteractions.length})</span>
          </label>
        </div>

        {/* Live Preview Grid: Monthly Order Summaries + Top-Selling Products */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Monthly Order Summaries Table */}
          <div className="xl:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Monthly Order Summaries ({reportMonthLabel})
              </h3>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {monthlySummaries.reduce((s, r) => s + r.monthlyOrders, 0)} orders
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3 font-medium">Store</th>
                    <th className="py-2.5 px-3 font-medium text-right">Orders</th>
                    <th className="py-2.5 px-3 font-medium text-right">Est. Revenue</th>
                    <th className="py-2.5 px-3 font-medium text-right">Fulfilled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {monthlySummaries.map((row) => (
                    <tr key={row.storeId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-slate-900 truncate max-w-[140px]">
                          {row.storeName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {row.storeId} · AOV {formatIDR(row.avgOrderValueIDR)}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {row.monthlyOrders}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-800 tabular-nums whitespace-nowrap">
                        {formatIDR(row.monthlyRevenueIDR)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                        {row.fulfillmentRatePct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Top-Selling Products Leaderboard */}
          <div className="xl:col-span-7 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                Top-Selling Products
              </h3>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                Ranked by Gross Revenue (IDR)
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 px-3 font-medium w-8">#</th>
                    <th className="py-2.5 px-3 font-medium">Product</th>
                    <th className="py-2.5 px-3 font-medium text-right">Units</th>
                    <th className="py-2.5 px-3 font-medium text-right">Revenue</th>
                    <th className="py-2.5 px-3 font-medium text-right">Share</th>
                    <th className="py-2.5 px-3 font-medium text-right">Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {topSellingProducts.slice(0, 6).map((prod) => (
                    <tr key={`${prod.storeId}-${prod.productId}`} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-500 tabular-nums">
                        {prod.rank}
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-slate-900 truncate max-w-[200px]">
                          {prod.productName}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[200px]">
                          {prod.storeName} · {prod.categoryName}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {prod.unitsSold}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {formatIDR(prod.revenueIDR)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-indigo-700 tabular-nums">
                        {prod.revenueSharePct}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600 tabular-nums">
                        {prod.currentStock}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Customer Interaction Logs Excerpt Included in PDF */}
        <div className="pt-4 border-t border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Customer Interaction Logs Included in Report
            </h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              Showing latest {Math.min(4, scopedInteractions.length)} of {scopedInteractions.length} logs
            </span>
          </div>
          {scopedInteractions.length === 0 ? (
            <p className="text-xs text-slate-500">
              No archived customer interaction logs in this scope yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {scopedInteractions.slice(0, 4).map((log) => (
                <div
                  key={log.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">
                      {log.customerName}{' '}
                      <span className="font-normal text-slate-500">
                        · {log.storeName} · {log.intentTag}
                      </span>
                    </p>
                    <p className="text-slate-600 truncate mt-0.5">
                      {extractInteractionSummaryText(log)}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                    {log.createdAt.slice(0, 16).replace('T', ' ')} UTC
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
