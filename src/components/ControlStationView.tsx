import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FolderSync,
  MessageSquare,
  Plus,
  Search,
  Settings2,
  Store,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BotHealthStatus,
  DailyBackupRunRecord,
  DiscordWebhookEndpoint,
  DriveArchiveFile,
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockEmailDigestConfig,
  OrderRecord,
  StoreBot,
  SystemActivityLogEntry,
  WebhookEventLogEntry,
} from '../types';
import { DEFAULT_PAYMENT_CATALOG } from '../data/seedStores';
import { aggregateCustomerCrmProfiles } from '../utils/customerCrmLogic';
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  evaluateFleetLowStockAlerts,
} from '../utils/lowStockLogic';
import { flattenStoreProducts, formatIDR, getActivePaymentMethods } from '../utils/posLogic';
import {
  areAllStoresSelected,
  toggleStoreSelection,
} from '../utils/stationDashboardLogic';
import { CustomerCrmModule } from './CustomerCrmModule';
import { DailyBackupStatusWidget } from './DailyBackupStatusWidget';
import type { UserDriveFolderIds } from './DriveCloudView';
import { GeminiUsageCounterWidget } from './GeminiUsageCounterWidget';
import { GlobalDashboardWidget } from './GlobalDashboardWidget';
import { LowStockEmailDigestPanel } from './LowStockEmailDigestPanel';
import { ServiceStatusWidget } from './ServiceStatusWidget';
import { StationGlobalSearchBar } from './StationGlobalSearchBar';
import { WebhookServicePanel } from './WebhookServicePanel';

interface ControlStationViewProps {
  stores: StoreBot[];
  orders: OrderRecord[];
  archiveFiles: DriveArchiveFile[];
  webhooks: DiscordWebhookEndpoint[];
  webhookLogs: WebhookEventLogEntry[];
  systemActivityLogs: SystemActivityLogEntry[];
  lowStockEmailConfig: LowStockEmailDigestConfig;
  digestProviderMode: LowStockDigestDeliveryMode;
  digestProviderLabel: string;
  digestLogs: LowStockDigestDeliveryLog[];
  isSendingDigest: boolean;
  sessionToken: string | null;
  driveAccessToken: string | null;
  userFolderIds: UserDriveFolderIds;
  onSelectStore: (storeId: string) => void;
  onNavigate: (
    tab: 'station' | 'analytics' | 'pos' | 'simulator' | 'tracking' | 'drive' | 'architecture',
    storeId?: string
  ) => void;
  onOpenOrderTracking: (order: OrderRecord) => void;
  onAddStore: (newStore: StoreBot) => void;
  onUpdateStoreStatus: (storeId: string, status: BotHealthStatus) => void;
  onBulkUpdateStoreStatus: (storeIds: string[], status: BotHealthStatus) => void;
  onAddWebhook: (endpoint: DiscordWebhookEndpoint) => void;
  onToggleWebhook: (webhookId: string) => void;
  onDeleteWebhook: (webhookId: string) => void;
  onTestWebhook: (webhook: DiscordWebhookEndpoint) => Promise<void>;
  onRetriggerWebhookLog: (entry: WebhookEventLogEntry) => Promise<WebhookEventLogEntry>;
  onUpdateLowStockEmailConfig: (next: LowStockEmailDigestConfig) => void;
  onSendManualLowStockDigest: () => Promise<void>;
  onBackupArchivesCreated: (
    archives: DriveArchiveFile[],
    run: DailyBackupRunRecord
  ) => void;
}

const STATUS_META: Record<
  BotHealthStatus,
  { label: string; textClass: string; Icon: typeof CheckCircle2 }
> = {
  online: { label: 'Operational', textClass: 'text-emerald-700', Icon: CheckCircle2 },
  degraded: { label: 'Needs Token / Attention', textClass: 'text-amber-700', Icon: AlertTriangle },
  maintenance: { label: 'Maintenance', textClass: 'text-slate-600', Icon: Wrench },
  offline: { label: 'Offline', textClass: 'text-rose-700', Icon: AlertTriangle },
};

export function ControlStationView({
  stores,
  orders,
  archiveFiles,
  webhooks,
  webhookLogs,
  systemActivityLogs,
  lowStockEmailConfig,
  digestProviderMode,
  digestProviderLabel,
  digestLogs,
  isSendingDigest,
  sessionToken,
  driveAccessToken,
  userFolderIds,
  onSelectStore,
  onNavigate,
  onOpenOrderTracking,
  onAddStore,
  onUpdateStoreStatus,
  onBulkUpdateStoreStatus,
  onAddWebhook,
  onToggleWebhook,
  onDeleteWebhook,
  onTestWebhook,
  onRetriggerWebhookLog,
  onUpdateLowStockEmailConfig,
  onSendManualLowStockDigest,
  onBackupArchivesCreated,
}: ControlStationViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'attention'>('all');
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  const [bulkStatusChoice, setBulkStatusChoice] = useState<BotHealthStatus>('maintenance');
  const [bulkFeedback, setBulkFeedback] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [focusedCrmCustomerId, setFocusedCrmCustomerId] = useState<string | null>(null);

  const crmCustomers = useMemo(
    () => aggregateCustomerCrmProfiles(archiveFiles, orders),
    [archiveFiles, orders]
  );

  const handleFocusCustomerCrm = (customerId: string) => {
    setFocusedCrmCustomerId(customerId);
    window.requestAnimationFrame(() => {
      document
        .getElementById('station-customer-crm-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  // New store form state
  const [newStoreName, setNewStoreName] = useState('');
  const [newBusinessType, setNewBusinessType] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newHours, setNewHours] = useState('Monday through Friday, 9:00 AM to 5:00 PM WIB');
  const [newRequiresShipping, setNewRequiresShipping] = useState(true);
  const [newWhatsApp, setNewWhatsApp] = useState('');
  const [formError, setFormError] = useState('');

  const filteredStores = stores.filter((store) => {
    const matchesSearch =
      store.storeName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      store.businessType.toLowerCase().includes(searchQuery.toLowerCase()) ||
      store.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      store.ownerName.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'online'
          ? store.status === 'online'
          : store.status !== 'online';

    return matchesSearch && matchesStatus;
  });

  const onlineCount = stores.filter((s) => s.status === 'online').length;
  const attentionCount = stores.filter((s) => s.status !== 'online').length;
  const fleetLowStockAlerts = evaluateFleetLowStockAlerts(stores);

  const visibleStoreIds = filteredStores.map((s) => s.id);
  const activeSelectedIds = selectedStoreIds.filter((id) =>
    stores.some((s) => s.id === id)
  );
  const allVisibleSelected = areAllStoresSelected(activeSelectedIds, visibleStoreIds);

  const handleToggleAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleStoreIds);
      setSelectedStoreIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedStoreIds((prev) => Array.from(new Set([...prev, ...visibleStoreIds])));
    }
  };

  const handleExecuteBulkStatus = (targetStatus: BotHealthStatus) => {
    const targetIds = activeSelectedIds.length > 0 ? activeSelectedIds : stores.map((s) => s.id);
    const affectedCount = stores.filter(
      (s) => targetIds.includes(s.id) && s.status !== targetStatus
    ).length;

    onBulkUpdateStoreStatus(targetIds, targetStatus);

    const statusLabel = STATUS_META[targetStatus].label;
    if (affectedCount === 0) {
      setBulkFeedback(
        `All ${targetIds.length} targeted store ${targetIds.length === 1 ? 'bot is' : 'bots are'} already set to ${statusLabel}.`
      );
    } else {
      setBulkFeedback(
        `Updated ${affectedCount} store ${affectedCount === 1 ? 'bot' : 'bots'} to ${statusLabel}.`
      );
    }
  };

  const handleCreateStore = (e: FormEvent) => {
    e.preventDefault();
    if (!newStoreName.trim() || !newBusinessType.trim() || !newOwnerName.trim()) {
      setFormError('Store name, business category, and owner name are required.');
      return;
    }

    const nextNum = stores.length + 1;
    const botId = `bot${nextNum}`;
    const cleanPhone = newWhatsApp.replace(/[^0-9]/g, '') || '6281200000000';

    const created: StoreBot = {
      id: botId,
      storeName: newStoreName.trim(),
      businessType: newBusinessType.trim(),
      ownerName: newOwnerName.trim(),
      status: 'online',
      operatingHours: newHours.trim() || 'Monday through Friday, 9:00 AM to 5:00 PM',
      greetingMessage: `Hello, welcome to ${newStoreName.trim()}! Did you need anything?`,
      storeLocationEnabled: newRequiresShipping,
      storeLocation: newRequiresShipping ? 'Main Store Counter' : '',
      requiresShipping: newRequiresShipping,
      lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
      deliveryZones: newRequiresShipping
        ? [
            {
              id: `zone-${botId}-1`,
              label: 'Local Courier',
              distanceRange: '0 – 10 km',
              fee: 15000,
              estimatedEta: 'Same day',
            },
          ]
        : [],
      categories: [
        {
          id: `cat-${botId}-1`,
          name: 'Featured Products',
          items: [
            {
              id: `prod-${botId}-1`,
              name: `${newStoreName.trim()} Starter Item`,
              price: 100000,
              description: 'Edit this starter product inside Store POS Manager.',
              imageUrl: newRequiresShipping
                ? '/src/assets/images/product_galaxy_a56_1795789155222.jpg'
                : '/src/assets/images/product_pln_token_1795789156631.jpg',
              stock: 20,
              isDigitalOnly: !newRequiresShipping,
            },
          ],
        },
      ],
      paymentMethods: DEFAULT_PAYMENT_CATALOG.map((item, idx) => ({
        ...item,
        enabled: ['qris', 'bca', 'dana'].includes(item.id),
        order: idx,
      })),
      channels: [
        {
          id: `ch-wa-${botId}`,
          name: 'WhatsApp Official CS',
          type: 'whatsapp',
          value: cleanPhone,
          logoBadge: 'WA',
          accentHex: '#16A34A',
        },
      ],
      supportContactLabel: `WhatsApp Admin ${newStoreName.trim()}`,
      supportContactUrl: `https://wa.me/${cleanPhone}`,
      discordConfig: {
        applicationId: `1298450192837465${String(nextNum).padStart(3, '0')}`,
        publicKey: '',
        oauthClientId: `1298450192837465${String(nextNum).padStart(3, '0')}`,
        botHandle: `${newStoreName.replace(/\s+/g, '')}Bot#000${nextNum}`,
        tokenConfigured: false,
        tokenFingerprint: 'Not set',
        intents: {
          messageContent: true,
          guildMembers: false,
          guildPresences: false,
        },
        installType: 'guild',
        selectedScopes: ['bot', 'applications.commands'],
        selectedPermissions: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS', 'ATTACH_FILES'],
      },
      stats: {
        activeChatsToday: 0,
        ordersThisMonth: 0,
        monthlyRevenueBase: 0,
        avgResponseMs: 280,
        uptimePct: 100,
      },
    };

    onAddStore(created);
    setNewStoreName('');
    setNewBusinessType('');
    setNewOwnerName('');
    setNewWhatsApp('');
    setFormError('');
    setShowCreateModal(false);
  };

  return (
    <div className="space-y-8">
      {/* Main Station Header + Global Cross-Entity Search Bar */}
      <header data-testid="station-header" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              Vendor Main Station
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Monitor every client Discord bot deployed under TSNChatbot, verify token health, and jump straight into each store&apos;s POS catalog or live chatbot testbench.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Register Store Bot
          </button>
        </div>

        <StationGlobalSearchBar
          stores={stores}
          orders={orders}
          crmCustomers={crmCustomers}
          onOpenStorePos={(storeId) => {
            onSelectStore(storeId);
            onNavigate('pos', storeId);
          }}
          onOpenOrderTracking={onOpenOrderTracking}
          onFocusCustomerCrm={handleFocusCustomerCrm}
        />
      </header>

      {/* Global Dashboard Widget — Aggregates active stores, monthly orders, and cumulative revenue */}
      <GlobalDashboardWidget
        stores={stores}
        orders={orders}
        archiveFiles={archiveFiles}
        onOpenAnalytics={(storeId) => onNavigate('analytics', storeId)}
      />

      {/* Real-Time Discord API Service Status & Uptime Monitor */}
      <ServiceStatusWidget
        stores={stores}
        sessionToken={sessionToken}
        onOpenBotSetup={(storeId) => {
          onSelectStore(storeId);
          onNavigate('architecture', storeId);
        }}
      />

      {/* Real-Time Gemini AI API Request & Daily Token Usage Counter */}
      <GeminiUsageCounterWidget
        stores={stores}
        sessionToken={sessionToken}
        onOpenStoreSimulator={(storeId) => {
          onSelectStore(storeId);
          onNavigate('simulator', storeId);
        }}
      />

      {/* Automated Daily Google Drive Backup Status Indicator & Control */}
      <DailyBackupStatusWidget
        stores={stores}
        orders={orders}
        archiveFiles={archiveFiles}
        sessionToken={sessionToken}
        driveAccessToken={driveAccessToken}
        userFolderIds={userFolderIds}
        onBackupArchivesCreated={onBackupArchivesCreated}
        onOpenDriveCloud={() => onNavigate('drive')}
      />

      {/* Fleet Low-Stock Inventory Alerts */}
      <section
        aria-label="Low-stock inventory alerts"
        data-testid="station-low-stock-alerts"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                fleetLowStockAlerts.length > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
              aria-hidden="true"
            />
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Low-Stock Inventory Alerts
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            {fleetLowStockAlerts.length === 0
              ? 'All stores healthy'
              : `${fleetLowStockAlerts.length} ${
                  fleetLowStockAlerts.length === 1 ? 'item' : 'items'
                } below POS threshold`}
          </span>
        </div>

        {fleetLowStockAlerts.length === 0 ? (
          <div className="px-6 py-4 text-xs text-slate-600 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>
              All product quantities across registered store bots meet or exceed their configured POS thresholds.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {fleetLowStockAlerts.map((alert) => {
              const severityLabel =
                alert.severity === 'out_of_stock'
                  ? 'Out of Stock'
                  : alert.severity === 'critical'
                    ? 'Critical Low'
                    : 'Low Stock';
              const severityColor =
                alert.severity === 'out_of_stock'
                  ? 'text-rose-700'
                  : alert.severity === 'critical'
                    ? 'text-rose-700'
                    : 'text-amber-700';

              return (
                <div
                  key={alert.id}
                  className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm">
                      <span className="font-mono text-xs font-semibold text-slate-600">
                        {alert.storeId}
                      </span>
                      <span className="font-semibold text-slate-900 truncate">
                        {alert.productName}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className={`text-xs font-semibold ${severityColor}`}>
                        {severityLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {alert.storeName} · {alert.categoryName} ·{' '}
                      <span className="font-mono tabular-nums text-slate-700">
                        {alert.currentStock} in stock (threshold {alert.threshold})
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStore(alert.storeId);
                      onNavigate('pos', alert.storeId);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                  >
                    <Store className="w-3.5 h-3.5" aria-hidden="true" />
                    Restock in POS
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Automated Low-Stock Email Notification Digest System */}
      <LowStockEmailDigestPanel
        stores={stores}
        alerts={fleetLowStockAlerts}
        config={lowStockEmailConfig}
        providerMode={digestProviderMode}
        providerLabel={digestProviderLabel}
        digestLogs={digestLogs}
        isSending={isSendingDigest}
        onUpdateConfig={onUpdateLowStockEmailConfig}
        onSendManualDigest={onSendManualLowStockDigest}
      />

      {/* Toolbar: Search + Segmented Status Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search store name, bot ID, or owner..."
            aria-label="Search store bots"
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
          />
        </div>

        <div
          role="group"
          aria-label="Filter bots by operational status"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start"
        >
          {(
            [
              { key: 'all', label: `All (${stores.length})` },
              { key: 'online', label: `Operational (${onlineCount})` },
              { key: 'attention', label: `Needs Attention (${attentionCount})` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setStatusFilter(item.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === item.key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Tenant Store Bot Fleet Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Deployed Client Store Bots
          </h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {filteredStores.length} of {stores.length} tenants
          </span>
        </div>

        {/* Bulk Fleet Status Operations Bar */}
        <div
          data-testid="station-bulk-status-bar"
          className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Bulk Status Control:</span>
            <span className="font-mono tabular-nums">
              {activeSelectedIds.length > 0
                ? `${activeSelectedIds.length} of ${stores.length} stores selected`
                : `All ${stores.length} stores targeted`}
            </span>
            {activeSelectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedStoreIds([])}
                className="text-indigo-600 hover:text-indigo-700 font-medium underline cursor-pointer"
              >
                Clear selection
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExecuteBulkStatus('maintenance')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              Maintenance Mode ({activeSelectedIds.length > 0 ? activeSelectedIds.length : 'All'})
            </button>
            <button
              type="button"
              onClick={() => handleExecuteBulkStatus('online')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Set Operational ({activeSelectedIds.length > 0 ? activeSelectedIds.length : 'All'})
            </button>

            <div className="flex items-center gap-1.5 pl-1 lg:border-l lg:border-slate-200 lg:pl-2.5">
              <label htmlFor="bulk-status-select" className="sr-only">
                Choose bulk store status
              </label>
              <select
                id="bulk-status-select"
                value={bulkStatusChoice}
                onChange={(e) => setBulkStatusChoice(e.target.value as BotHealthStatus)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-500"
              >
                <option value="online">Operational</option>
                <option value="maintenance">Maintenance</option>
                <option value="degraded">Needs Attention</option>
                <option value="offline">Offline</option>
              </select>
              <button
                type="button"
                onClick={() => handleExecuteBulkStatus(bulkStatusChoice)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Apply Status
              </button>
            </div>
          </div>
        </div>

        {bulkFeedback && (
          <div
            role="status"
            className="px-6 py-2.5 bg-indigo-50/70 border-b border-indigo-200 flex items-center justify-between gap-3 text-xs font-medium text-indigo-800"
          >
            <span>{bulkFeedback}</span>
            <button
              type="button"
              onClick={() => setBulkFeedback('')}
              className="text-indigo-700 hover:text-indigo-900 underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {filteredStores.length === 0 ? (
          <div className="p-10 text-center">
            <Bot className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">No store bots match your filter</p>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing your search query or register a new client store bot.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 pl-6 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={handleToggleAllVisible}
                      aria-label="Select all visible stores"
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-4">Store &amp; Bot Tenant</th>
                  <th className="py-3 px-4">Health Status</th>
                  <th className="py-3 px-4">Catalog &amp; Fulfillment</th>
                  <th className="py-3 px-4">Payments &amp; Drive</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredStores.map((store) => {
                  const statusInfo = STATUS_META[store.status];
                  const StatusIcon = statusInfo.Icon;
                  const productsCount = flattenStoreProducts(store).length;
                  const activePayments = getActivePaymentMethods(store.paymentMethods);
                  const isSelected = activeSelectedIds.includes(store.id);

                  return (
                    <tr
                      key={store.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-indigo-50/40' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-4 pl-6 pr-2 align-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() =>
                            setSelectedStoreIds((prev) => toggleStoreSelection(prev, store.id))
                          }
                          aria-label={`Select ${store.storeName}`}
                          className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-4 px-4 align-top">
                        <div className="flex items-start gap-3">
                          <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 font-mono text-xs font-semibold shrink-0">
                            {store.id}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              {store.storeName}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {store.businessType} · Owner: {store.ownerName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono mt-0.5">
                              {store.discordConfig.botHandle} · Token:{' '}
                              {store.discordConfig.tokenConfigured
                                ? store.discordConfig.tokenFingerprint
                                : 'Missing'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-4 align-top">
                        <div className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusInfo.textClass}`}>
                          <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{statusInfo.label}</span>
                        </div>
                        <div className="mt-2">
                          <label className="sr-only" htmlFor={`status-${store.id}`}>
                            Change status for {store.storeName}
                          </label>
                          <select
                            id={`status-${store.id}`}
                            value={store.status}
                            onChange={(e) =>
                              onUpdateStoreStatus(store.id, e.target.value as BotHealthStatus)
                            }
                            className="text-xs bg-white border border-slate-200 rounded-md px-2 py-1 text-slate-700 focus:outline-none focus:border-indigo-500"
                          >
                            <option value="online">Operational</option>
                            <option value="degraded">Needs Attention</option>
                            <option value="maintenance">Maintenance</option>
                            <option value="offline">Offline</option>
                          </select>
                        </div>
                      </td>

                      <td className="py-4 px-4 align-top">
                        <p className="text-xs font-medium text-slate-800 font-mono tabular-nums">
                          {productsCount} products · {store.categories.length} categories
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          {store.requiresShipping
                            ? `Physical shipping (${store.deliveryZones.length} distance zones)`
                            : 'Digital / Instant (No shipping fee)'}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 truncate max-w-[220px]">
                          {store.operatingHours}
                        </p>
                      </td>

                      <td className="py-4 px-4 align-top">
                        <p className="text-xs font-medium text-slate-800">
                          {activePayments.map((p) => p.label.split(' ')[0]).join(' / ') || 'None'}
                        </p>
                        <p className="text-xs text-slate-500 font-mono mt-1">
                          UserData/{store.id}/ · Logs/{store.id}/
                        </p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                          Uptime {store.stats.uptimePct}% · {store.stats.avgResponseMs}ms
                        </p>
                      </td>

                      <td className="py-4 px-5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('pos', store.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Store className="w-3.5 h-3.5" aria-hidden="true" />
                            POS
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('simulator', store.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            Test Bot
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectStore(store.id);
                              onNavigate('architecture', store.id);
                            }}
                            aria-label={`Discord settings for ${store.storeName}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Setup
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Cross-Store Drive Sync & Orders Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Store Orders</h2>
            <button
              type="button"
              onClick={() => onNavigate('tracking')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Track Shipments
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {orders.slice(0, 4).map((ord) => (
              <div
                key={`${ord.orderId}-${ord.purchaseCode}`}
                className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {ord.storeName} · {ord.customerName}
                  </p>
                  <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                    {ord.orderId} · {ord.purchaseCode}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-slate-900 font-mono tabular-nums">
                    {formatIDR(ord.total)}
                  </p>
                  <p className="text-xs text-slate-500">{ord.paymentMethodLabel.split(' ')[0]}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Latest Drive Archive Writes</h2>
            <button
              type="button"
              onClick={() => onNavigate('drive')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" aria-hidden="true" />
              Open Cloud Ledger
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {archiveFiles.slice(0, 4).map((file) => (
              <div key={file.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-xs font-mono text-slate-800 break-all">{file.fileName}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {file.folderPath} · Intent: {file.intentTag} · Code: {file.recordId.slice(-3)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Customer CRM Aggregated from Google Drive Log Archives */}
      <CustomerCrmModule
        stores={stores}
        orders={orders}
        archiveFiles={archiveFiles}
        focusedCustomerId={focusedCrmCustomerId}
        onOpenDriveLogs={() => onNavigate('drive')}
      />

      {/* Discord Webhook External Notification Service & System Activity Log */}
      <WebhookServicePanel
        stores={stores}
        webhooks={webhooks}
        webhookLogs={webhookLogs}
        systemActivityLogs={systemActivityLogs}
        onAddWebhook={onAddWebhook}
        onToggleWebhook={onToggleWebhook}
        onDeleteWebhook={onDeleteWebhook}
        onTestWebhook={onTestWebhook}
        onRetriggerWebhookLog={onRetriggerWebhookLog}
      />

      {/* Register New Store Bot Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-bot-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="create-bot-title" className="text-lg font-semibold text-slate-900">
                Register New Client Store Bot
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Close registration dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateStore} className="p-6 space-y-4">
              {formError && (
                <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}
              <div>
                <label htmlFor="new-store-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Store Name
                </label>
                <input
                  id="new-store-name"
                  type="text"
                  required
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  placeholder="e.g., Kopi Nusantara Roasters"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="new-business-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Business Category
                  </label>
                  <input
                    id="new-business-type"
                    type="text"
                    required
                    value={newBusinessType}
                    onChange={(e) => setNewBusinessType(e.target.value)}
                    placeholder="e.g., Coffee Retail / Digital Top-up"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="new-owner-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Business Owner Name
                  </label>
                  <input
                    id="new-owner-name"
                    type="text"
                    required
                    value={newOwnerName}
                    onChange={(e) => setNewOwnerName(e.target.value)}
                    placeholder="e.g., Andi Saputra"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="new-hours" className="block text-xs font-medium text-slate-700 mb-1">
                    Operating Hours
                  </label>
                  <input
                    id="new-hours"
                    type="text"
                    value={newHours}
                    onChange={(e) => setNewHours(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="new-whatsapp" className="block text-xs font-medium text-slate-700 mb-1">
                    WhatsApp Admin Number
                  </label>
                  <input
                    id="new-whatsapp"
                    type="text"
                    value={newWhatsApp}
                    onChange={(e) => setNewWhatsApp(e.target.value)}
                    placeholder="6281234567890"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRequiresShipping}
                  onChange={(e) => setNewRequiresShipping(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-700">
                  <strong>Physical delivery required</strong> — uncheck for digital items, PLN tokens, or game boosting accounts so shipping address &amp; delivery fees stay hidden.
                </span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                >
                  Create Store Tenant
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
