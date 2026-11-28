import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FolderSync,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  ShoppingBag,
  Users,
} from 'lucide-react';
import type {
  CustomerSentimentBand,
  DriveArchiveFile,
  OrderRecord,
  StoreBot,
} from '../types';
import {
  aggregateCustomerCrmProfiles,
  filterCustomerCrmProfiles,
  SENTIMENT_BAND_META,
  summarizeCustomerCrm,
} from '../utils/customerCrmLogic';
import { formatIDR } from '../utils/posLogic';

interface CustomerCrmModuleProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  focusedCustomerId?: string | null;
  onOpenDriveLogs: () => void;
}

const SENTIMENT_FILTERS: { id: 'all' | CustomerSentimentBand; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'positive', label: 'Positive' },
  { id: 'neutral', label: 'Neutral' },
  { id: 'attention', label: 'Needs Attention' },
];

export function CustomerCrmModule({
  stores,
  orders,
  archiveFiles,
  focusedCustomerId,
  onOpenDriveLogs,
}: CustomerCrmModuleProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | CustomerSentimentBand>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [copiedCustomerId, setCopiedCustomerId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusedCustomerId) return;
    setSearchQuery('');
    setStoreFilter('all');
    setSentimentFilter('all');
    setSelectedCustomerId(focusedCustomerId);
  }, [focusedCustomerId]);

  const allProfiles = useMemo(
    () => aggregateCustomerCrmProfiles(archiveFiles, orders),
    [archiveFiles, orders]
  );

  const summary = useMemo(() => summarizeCustomerCrm(allProfiles), [allProfiles]);

  const filteredProfiles = useMemo(
    () =>
      filterCustomerCrmProfiles(allProfiles, {
        searchQuery,
        storeId: storeFilter,
        sentimentBand: sentimentFilter,
      }),
    [allProfiles, searchQuery, storeFilter, sentimentFilter]
  );

  const activeCustomer = useMemo(() => {
    if (filteredProfiles.length === 0) return null;
    if (selectedCustomerId) {
      const found = filteredProfiles.find((c) => c.customerId === selectedCustomerId);
      if (found) return found;
    }
    return filteredProfiles[0];
  }, [filteredProfiles, selectedCustomerId]);

  const handleCopyContact = async () => {
    if (!activeCustomer) return;
    const lines = [
      `Customer: ${activeCustomer.customerName} (${activeCustomer.customerId})`,
      `Discord: ${activeCustomer.discordHandle}`,
      activeCustomer.whatsapp ? `WhatsApp: ${activeCustomer.whatsapp}` : null,
      activeCustomer.email ? `Email: ${activeCustomer.email}` : null,
      activeCustomer.shippingAddress ? `Address: ${activeCustomer.shippingAddress}` : null,
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
    } catch {
      // Clipboard API may be restricted in headless contexts; still provide visual feedback
    }
    setCopiedCustomerId(activeCustomer.customerId);
    window.setTimeout(() => {
      setCopiedCustomerId((prev) => (prev === activeCustomer.customerId ? null : prev));
    }, 1800);
  };

  return (
    <section
      id="station-customer-crm-section"
      aria-label="Customer CRM from Google Drive archives"
      data-testid="station-customer-crm"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-24"
    >
      {/* Header Bar */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            Customer CRM
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Unique customer contact records, deduplicated purchase history, and interaction sentiment aggregated from Google Drive log archives ({archiveFiles.length} archived records).
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenDriveLogs}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start lg:self-center cursor-pointer"
        >
          <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
          Open Drive Archives
        </button>
      </div>

      {/* 4-Column CRM KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white">
        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Unique Customers</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.uniqueCustomers}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary.repeatCustomers} multi-touch profiles
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Avg Interaction Sentiment</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.avgSentimentScore}
            <span className="text-sm font-normal text-slate-400"> / 100</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Scored across Drive chats &amp; orders
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Archived Purchases</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.totalArchivedPurchases}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            {formatIDR(summary.cumulativeCustomerSpendIDR)} total
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Needs Attention</p>
          <p
            className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
              summary.attentionCustomersCount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {summary.attentionCustomersCount}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {summary.attentionCustomersCount > 0
              ? 'Payment disputes or complaints'
              : 'No escalated disputes'}
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer, Discord handle, WhatsApp..."
              aria-label="Search CRM customers"
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="crm-store-filter" className="text-xs font-medium text-slate-600">
              Store:
            </label>
            <select
              id="crm-store-filter"
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            >
              <option value="all">All Stores ({stores.length})</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} · {s.storeName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          role="group"
          aria-label="Filter CRM customers by sentiment"
          className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded-lg self-start lg:self-auto"
        >
          {SENTIMENT_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSentimentFilter(f.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sentimentFilter === f.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Master-Detail Split Grid */}
      {filteredProfiles.length === 0 ? (
        <div className="p-10 text-center">
          <Users className="w-8 h-8 text-slate-300 mx-auto mb-2.5" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-900">
            No customer profiles match your filter
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Clear your search query or select All Stores to inspect every archived customer record.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
          {/* Left: Unique Customer Directory Table */}
          <div className="xl:col-span-7 overflow-x-auto max-h-[560px] overflow-y-auto">
            <table className="w-full text-left border-collapse table-fixed">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 sticky top-0 z-10">
                  <th className="py-2.5 pl-5 pr-2 w-[38%]">Customer &amp; Contact</th>
                  <th className="py-2.5 px-2 w-[21%]">Store Bot</th>
                  <th className="py-2.5 px-2 w-[21%] text-right">Purchases</th>
                  <th className="py-2.5 pl-2 pr-5 w-[20%] text-right">Sentiment</th>
                </tr>
              </thead>
              <tbody
                data-testid="crm-customer-list"
                className="divide-y divide-slate-200 text-xs"
              >
                {filteredProfiles.map((customer) => {
                  const isSelected = activeCustomer?.customerId === customer.customerId;
                  const meta = SENTIMENT_BAND_META[customer.sentimentBand];
                  return (
                    <tr
                      key={customer.customerId}
                      className={`transition-colors ${
                        isSelected ? 'bg-indigo-50/60' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3 pl-5 pr-2 align-top">
                        <button
                          type="button"
                          onClick={() => setSelectedCustomerId(customer.customerId)}
                          aria-pressed={isSelected}
                          className="w-full text-left group cursor-pointer focus:outline-none focus-visible:underline"
                        >
                          <p className="text-sm font-semibold text-slate-900 group-hover:text-indigo-700 truncate">
                            {customer.customerName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                            {customer.customerId} · {customer.discordHandle}
                          </p>
                          {customer.whatsapp && (
                            <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                              {customer.whatsapp}
                            </p>
                          )}
                        </button>
                      </td>

                      <td className="py-3 px-2 align-top">
                        <p className="font-mono text-slate-700 truncate">
                          {customer.storesVisited.map((s) => s.storeId).join(', ')}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {customer.storesVisited.map((s) => s.storeName).join(', ')}
                        </p>
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono tabular-nums">
                        <p className="font-semibold text-slate-900 truncate">
                          {customer.totalSpentIDR > 0
                            ? formatIDR(customer.totalSpentIDR)
                            : 'No orders'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {customer.totalOrders}{' '}
                          {customer.totalOrders === 1 ? 'order' : 'orders'} ·{' '}
                          {customer.interactionCount}{' '}
                          {customer.interactionCount === 1 ? 'log' : 'logs'}
                        </p>
                      </td>

                      <td className="py-3 pl-2 pr-5 align-top text-right">
                        <p className={`font-semibold font-mono tabular-nums ${meta.textClass}`}>
                          {customer.sentimentScore}/100
                        </p>
                        <p className={`text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
                          {meta.label}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Right: Customer Profile Detail Inspector */}
          {activeCustomer && (
            <div
              data-testid="crm-customer-detail"
              className="xl:col-span-5 p-6 space-y-5 bg-slate-50/40"
            >
              {/* Profile Header + Copy Contact */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 truncate">
                    {activeCustomer.customerName}
                  </h3>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {activeCustomer.customerId} · {activeCustomer.discordHandle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyContact()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedCustomerId === activeCustomer.customerId ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Contact
                    </>
                  )}
                </button>
              </div>

              {/* Contact Details Block */}
              <div className="space-y-2 pt-3 border-t border-slate-200 text-xs">
                <p className="font-semibold text-slate-800">Contact Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
                  <div className="flex items-center gap-2 min-w-0">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="truncate font-mono">
                      {activeCustomer.whatsapp ?? 'Not recorded in Drive'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {activeCustomer.email ?? 'Not recorded in Drive'}
                    </span>
                  </div>
                </div>
                {activeCustomer.shippingAddress && (
                  <div className="flex items-start gap-2 text-slate-600">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{activeCustomer.shippingAddress}</span>
                  </div>
                )}
              </div>

              {/* Sentiment Score Breakdown */}
              <div className="space-y-2 pt-3 border-t border-slate-200 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Interaction Sentiment</span>
                  <span
                    className={`font-semibold font-mono tabular-nums ${
                      SENTIMENT_BAND_META[activeCustomer.sentimentBand].textClass
                    }`}
                  >
                    {activeCustomer.sentimentScore} / 100 ·{' '}
                    {SENTIMENT_BAND_META[activeCustomer.sentimentBand].label}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      SENTIMENT_BAND_META[activeCustomer.sentimentBand].barClass
                    }`}
                    style={{ width: `${activeCustomer.sentimentScore}%` }}
                  />
                </div>
                <p className="text-slate-500">{activeCustomer.sentimentReason}</p>
              </div>

              {/* Purchase History */}
              <div className="space-y-2 pt-3 border-t border-slate-200 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <ShoppingBag className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    Purchase History
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {activeCustomer.purchases.length}{' '}
                    {activeCustomer.purchases.length === 1 ? 'order' : 'orders'}
                  </span>
                </div>

                {activeCustomer.purchases.length === 0 ? (
                  <p className="text-slate-500">
                    No completed purchases recorded yet — inquiry lead only.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg">
                    {activeCustomer.purchases.map((purchase) => (
                      <div key={purchase.id} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 truncate">
                            {purchase.itemsSummary}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                            {formatIDR(purchase.totalIDR)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {purchase.purchaseCode ?? purchase.orderId} · {purchase.storeId} ·{' '}
                          {purchase.paymentMethod}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Google Drive Log Archive Timeline */}
              <div className="space-y-2 pt-3 border-t border-slate-200 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    Google Drive Log Archives
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {activeCustomer.interactions.length}{' '}
                    {activeCustomer.interactions.length === 1 ? 'file' : 'files'}
                  </span>
                </div>

                <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg max-h-[210px] overflow-y-auto">
                  {activeCustomer.interactions.map((interaction) => {
                    const iMeta = SENTIMENT_BAND_META[interaction.sentimentBand];
                    return (
                      <div key={interaction.archiveId} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-800">
                            {interaction.intentTag} · {interaction.folderPath}
                          </span>
                          <span className={`font-mono tabular-nums font-semibold ${iMeta.textClass}`}>
                            {interaction.sentimentScore}/100
                          </span>
                        </div>
                        <p className="text-slate-600 leading-relaxed">{interaction.snippet}</p>
                        <p className="text-[11px] font-mono text-slate-400 truncate">
                          {interaction.fileName}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
