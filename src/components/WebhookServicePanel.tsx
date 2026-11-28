import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Code2,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DiscordWebhookEndpoint,
  StoreBot,
  SystemActivityLogEntry,
  WebhookDeliveryMode,
  WebhookEventLogEntry,
  WebhookEventType,
} from '../types';
import {
  filterWebhookLogsByStore,
  SUBSCRIBABLE_WEBHOOK_EVENTS,
  validateDiscordWebhookUrl,
  WEBHOOK_EVENT_META,
} from '../utils/webhookLogic';
import { SystemActivityLogPanel } from './SystemActivityLogPanel';
import { WebhookDebuggerPanel } from './WebhookDebuggerPanel';

interface WebhookServicePanelProps {
  stores: StoreBot[];
  webhooks: DiscordWebhookEndpoint[];
  webhookLogs: WebhookEventLogEntry[];
  systemActivityLogs: SystemActivityLogEntry[];
  onAddWebhook: (endpoint: DiscordWebhookEndpoint) => void;
  onToggleWebhook: (webhookId: string) => void;
  onDeleteWebhook: (webhookId: string) => void;
  onTestWebhook: (webhook: DiscordWebhookEndpoint) => Promise<void>;
  onRetriggerWebhookLog: (entry: WebhookEventLogEntry) => Promise<WebhookEventLogEntry>;
}

export function WebhookServicePanel({
  stores,
  webhooks,
  webhookLogs,
  systemActivityLogs,
  onAddWebhook,
  onToggleWebhook,
  onDeleteWebhook,
  onTestWebhook,
  onRetriggerWebhookLog,
}: WebhookServicePanelProps) {
  const [selectedStoreFilter, setSelectedStoreFilter] = useState<string>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'failed'>('all');
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);
  const [debuggedLogId, setDebuggedLogId] = useState<string | null>(null);
  const [retriggeringLogId, setRetriggeringLogId] = useState<string | null>(null);
  const [serviceFeedback, setServiceFeedback] = useState('');

  // Registration modal form state
  const [formStoreId, setFormStoreId] = useState<string>(stores[0]?.id ?? 'bot1');
  const [formLabel, setFormLabel] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formMode, setFormMode] = useState<WebhookDeliveryMode>('live');
  const [formEvents, setFormEvents] = useState<WebhookEventType[]>([
    'new_order',
    'low_stock',
  ]);
  const [formError, setFormError] = useState('');

  const filteredWebhooks = useMemo(
    () =>
      selectedStoreFilter === 'all'
        ? webhooks
        : webhooks.filter((w) => w.storeId === selectedStoreFilter),
    [webhooks, selectedStoreFilter]
  );

  const storeFilteredLogs = useMemo(
    () => filterWebhookLogsByStore(webhookLogs, selectedStoreFilter),
    [webhookLogs, selectedStoreFilter]
  );

  const filteredLogs = useMemo(
    () =>
      logStatusFilter === 'failed'
        ? storeFilteredLogs.filter((l) => l.status === 'failed')
        : storeFilteredLogs,
    [storeFilteredLogs, logStatusFilter]
  );

  const deliveredCount = storeFilteredLogs.filter((l) => l.status === 'delivered').length;
  const failedCount = storeFilteredLogs.filter((l) => l.status === 'failed').length;

  const activeDebuggedEntry = useMemo(
    () => (debuggedLogId ? webhookLogs.find((l) => l.id === debuggedLogId) ?? null : null),
    [webhookLogs, debuggedLogId]
  );

  const toggleEventSubscription = (eventKey: WebhookEventType) => {
    setFormEvents((prev) =>
      prev.includes(eventKey)
        ? prev.filter((e) => e !== eventKey)
        : [...prev, eventKey]
    );
  };

  const handleOpenRegister = () => {
    setFormStoreId(
      selectedStoreFilter !== 'all' ? selectedStoreFilter : stores[0]?.id ?? 'bot1'
    );
    setFormLabel('');
    setFormUrl('');
    setFormMode('live');
    setFormEvents(['new_order', 'low_stock']);
    setFormError('');
    setShowRegisterModal(true);
  };

  const handleRegisterSubmit = (e: FormEvent) => {
    e.preventDefault();
    const targetStore = stores.find((s) => s.id === formStoreId);
    if (!targetStore) {
      setFormError('Select a valid store tenant.');
      return;
    }
    if (!formLabel.trim()) {
      setFormError('Enter a channel or destination label (e.g., #orders-feed).');
      return;
    }
    const urlCheck = validateDiscordWebhookUrl(formUrl);
    if (!urlCheck.valid) {
      setFormError(urlCheck.error);
      return;
    }
    if (formEvents.length === 0) {
      setFormError('Subscribe to at least one notification event.');
      return;
    }

    const newEndpoint: DiscordWebhookEndpoint = {
      id: `wh-${Date.now()}`,
      storeId: targetStore.id,
      storeName: targetStore.storeName,
      label: formLabel.trim(),
      webhookUrl: urlCheck.normalizedUrl,
      maskedUrl: urlCheck.maskedUrl,
      events: formEvents,
      enabled: true,
      deliveryMode: formMode,
      createdAt: new Date().toISOString(),
    };

    onAddWebhook(newEndpoint);
    setShowRegisterModal(false);
    setServiceFeedback(
      `Registered Discord webhook "${newEndpoint.label}" for ${targetStore.storeName}.`
    );
  };

  const handleRunTest = async (hook: DiscordWebhookEndpoint) => {
    setTestingWebhookId(hook.id);
    setServiceFeedback('');
    try {
      await onTestWebhook(hook);
      setServiceFeedback(`Triggered test ping to "${hook.label}" (${hook.storeName}).`);
    } finally {
      setTestingWebhookId(null);
    }
  };

  const handleRetriggerLog = async (entry: WebhookEventLogEntry) => {
    setRetriggeringLogId(entry.id);
    setServiceFeedback('');
    try {
      const replayed = await onRetriggerWebhookLog(entry);
      setDebuggedLogId(replayed.id);
      if (logStatusFilter === 'failed' && replayed.status === 'delivered') {
        setLogStatusFilter('all');
      }
      setServiceFeedback(
        replayed.status === 'delivered'
          ? `Re-triggered ${WEBHOOK_EVENT_META[entry.eventType].label} for ${entry.storeName} — HTTP ${replayed.httpStatus} Delivered (${replayed.latencyMs}ms).`
          : `Re-trigger attempt for ${entry.webhookLabel} returned HTTP ${replayed.httpStatus || 'Error'} — inspect raw response in Webhook Debugger below.`
      );
    } finally {
      setRetriggeringLogId(null);
    }
  };

  const handleFillSandboxDemo = () => {
    const storeIdx = Math.max(
      1,
      stores.findIndex((s) => s.id === formStoreId) + 1
    );
    setFormUrl(
      `https://discord.com/api/webhooks/129845019283746590${storeIdx}/TsnDemoWebhookToken_${storeIdx}9a8b7c6d5e4f3g2h1`
    );
    setFormMode('sandbox');
    setFormError('');
  };

  return (
    <section
      aria-label="Discord webhook notification service"
      data-testid="station-webhook-service"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Webhook className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            Discord Webhook Notification Service
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Register per-store Discord Webhooks for external order, low-stock, and bot-status alerts, and audit every dispatched payload below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <label htmlFor="webhook-store-filter" className="text-xs font-medium text-slate-600">
              Store Filter:
            </label>
            <select
              id="webhook-store-filter"
              value={selectedStoreFilter}
              onChange={(e) => setSelectedStoreFilter(e.target.value)}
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

          <button
            type="button"
            onClick={handleOpenRegister}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Register Webhook
          </button>
        </div>
      </div>

      {serviceFeedback && (
        <div
          role="status"
          className="px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-3 text-xs font-medium text-emerald-800"
        >
          <span>{serviceFeedback}</span>
          <button
            type="button"
            onClick={() => setServiceFeedback('')}
            className="text-emerald-700 hover:text-emerald-900 underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Top Band: Registered Custom Discord Webhooks */}
      <div className="border-b border-slate-200">
        <div className="px-6 py-3 border-b border-slate-200 flex items-center justify-between text-xs bg-white">
          <span className="font-semibold text-slate-800">Registered Endpoints</span>
          <span className="font-mono tabular-nums text-slate-500">
            {filteredWebhooks.length}{' '}
            {filteredWebhooks.length === 1 ? 'webhook' : 'webhooks'}
          </span>
        </div>

        {filteredWebhooks.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">
              No Discord webhooks configured for this store
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Click Register Webhook to route real-time store events to an external Discord channel.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 bg-white">
            {filteredWebhooks.map((hook, idx) => {
              const isTesting = testingWebhookId === hook.id;
              return (
                <div
                  key={hook.id}
                  data-testid={`webhook-endpoint-${hook.id}`}
                  className={`px-6 py-4 space-y-2.5 border-b border-slate-200 ${
                    idx % 2 === 0 ? 'lg:border-r' : ''
                  } ${hook.enabled ? 'bg-white' : 'bg-slate-50 opacity-80'}`}
                >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-xs font-semibold text-slate-600">
                            {hook.storeId}
                          </span>
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {hook.label}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              hook.enabled ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {hook.enabled ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {hook.storeName} ·{' '}
                          {hook.deliveryMode === 'live'
                            ? 'Live Discord HTTP'
                            : 'Simulated Sandbox'}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 mt-1 truncate">
                          {hook.maskedUrl}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={() => void handleRunTest(hook)}
                          aria-label={`Send test ping to ${hook.label}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          {isTesting ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Send className="w-3 h-3" aria-hidden="true" />
                          )}
                          Send Test
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleWebhook(hook.id)}
                          aria-label={
                            hook.enabled
                              ? `Pause webhook ${hook.label}`
                              : `Enable webhook ${hook.label}`
                          }
                          className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                        >
                          {hook.enabled ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteWebhook(hook.id)}
                          aria-label={`Delete webhook ${hook.label}`}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-md hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span className="text-slate-500">Subscribed:</span>
                      <span>
                        {hook.events
                          .map((ev) => WEBHOOK_EVENT_META[ev].label)
                          .join(' · ')}
                      </span>
                    </div>
                  </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Split: Triggered Webhook Event Log (Left) alongside System Activity Log (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
        {/* Left: Visual Log of Triggered Webhook Events per Store + Debugger Actions */}
        <div className="xl:col-span-6 flex flex-col">
          <div className="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-800">
                Triggered Event Log
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-mono tabular-nums text-emerald-700">
                {deliveredCount} delivered
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span
                className={`font-mono tabular-nums ${
                  failedCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'
                }`}
              >
                {failedCount} failed
              </span>
            </div>

            <div
              role="group"
              aria-label="Filter webhook logs by delivery outcome"
              className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
            >
              <button
                type="button"
                onClick={() => setLogStatusFilter('all')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  logStatusFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({storeFilteredLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setLogStatusFilter('failed')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  logStatusFilter === 'failed'
                    ? 'bg-white text-rose-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Failed ({failedCount})
              </button>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-slate-900">
                No webhook deliveries recorded for this filter
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Click Send Test on any endpoint or switch to All logs to inspect recent payloads.
              </p>
            </div>
          ) : (
            <div
              data-testid="webhook-event-log-list"
              className="divide-y divide-slate-200 max-h-[420px] overflow-y-auto"
            >
              {filteredLogs.map((entry) => {
                const isDebugging = debuggedLogId === entry.id;
                const isRetriggering = retriggeringLogId === entry.id;
                const eventLabel = WEBHOOK_EVENT_META[entry.eventType].label;
                return (
                  <div
                    key={entry.id}
                    className={`px-6 py-3.5 space-y-2 transition-colors ${
                      isDebugging
                        ? 'bg-indigo-50/60'
                        : entry.status === 'failed'
                          ? 'bg-rose-50/35'
                          : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              entry.status === 'delivered'
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {entry.status === 'delivered' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            )}
                            {entry.httpStatus > 0 ? `HTTP ${entry.httpStatus}` : 'Error'}{' '}
                            {entry.status === 'delivered' ? 'Delivered' : 'Failed'}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-semibold text-slate-900">{eventLabel}</span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-mono text-slate-600">
                            {entry.storeId} ({entry.webhookLabel})
                          </span>
                          {entry.attemptNumber && entry.attemptNumber > 1 && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-mono text-indigo-700">
                                Attempt #{entry.attemptNumber}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                          {entry.summary}
                        </p>
                        {entry.errorDetail && (
                          <p className="text-xs text-rose-700 font-mono mt-1">
                            {entry.errorDetail}
                          </p>
                        )}
                      </div>

                      <div className="text-right shrink-0 space-y-1.5">
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {entry.triggeredAt.slice(11, 19)} UTC · {entry.latencyMs}ms
                        </p>
                        <div className="flex items-center justify-end gap-1.5">
                          {entry.status === 'failed' && (
                            <button
                              type="button"
                              disabled={isRetriggering}
                              onClick={() => void handleRetriggerLog(entry)}
                              aria-label={`Re-trigger failed ${eventLabel} event for ${entry.storeName}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              {isRetriggering ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              )}
                              Re-trigger
                            </button>
                          )}
                          <button
                            type="button"
                            aria-expanded={isDebugging}
                            onClick={() =>
                              setDebuggedLogId(isDebugging ? null : entry.id)
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                              isDebugging
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'text-indigo-700 bg-white hover:bg-indigo-50 border-slate-200'
                            }`}
                          >
                            <Code2 className="w-3 h-3" aria-hidden="true" />
                            {isDebugging ? 'Close Debug' : 'Debug JSON'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Administrative System Activity Log */}
        <div className="xl:col-span-6 flex flex-col">
          <SystemActivityLogPanel
            logs={systemActivityLogs}
            selectedStoreFilter={selectedStoreFilter}
          />
        </div>
      </div>

      {/* Inline Full-Width Webhook Debugger (Raw Request/Response Headers & Body + Manual Replay) */}
      {activeDebuggedEntry && (
        <WebhookDebuggerPanel
          entry={activeDebuggedEntry}
          isRetriggering={retriggeringLogId === activeDebuggedEntry.id}
          onRetrigger={handleRetriggerLog}
          onClose={() => setDebuggedLogId(null)}
        />
      )}

      {/* Register Discord Webhook Modal */}
      {showRegisterModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="register-webhook-title"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="register-webhook-title" className="text-base font-semibold text-slate-900">
                Register Custom Discord Webhook
              </h3>
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                aria-label="Close webhook registration dialog"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRegisterSubmit} className="p-6 space-y-4">
              {formError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="wh-store-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Store Tenant
                  </label>
                  <select
                    id="wh-store-select"
                    value={formStoreId}
                    onChange={(e) => setFormStoreId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id} — {s.storeName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="wh-label-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Channel / Endpoint Label
                  </label>
                  <input
                    id="wh-label-input"
                    type="text"
                    required
                    value={formLabel}
                    onChange={(e) => setFormLabel(e.target.value)}
                    placeholder="e.g., #ops-alerts"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="wh-url-input"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Discord Webhook URL (HTTPS)
                  </label>
                  <button
                    type="button"
                    onClick={handleFillSandboxDemo}
                    className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700 underline cursor-pointer"
                  >
                    Use Sandbox Demo URL
                  </button>
                </div>
                <input
                  id="wh-url-input"
                  type="url"
                  required
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/1298450192837465101/..."
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Restricted strictly to official <span className="font-mono">discord.com/api/webhooks/...</span> URLs; secret tokens are masked in the UI.
                </p>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Delivery Mode
                </span>
                <div
                  role="group"
                  aria-label="Webhook delivery mode"
                  className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
                >
                  <button
                    type="button"
                    onClick={() => setFormMode('live')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      formMode === 'live'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Live Discord HTTP
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormMode('sandbox')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      formMode === 'sandbox'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Simulated Sandbox
                  </button>
                </div>
              </div>

              <fieldset>
                <legend className="text-xs font-medium text-slate-700 mb-2">
                  Subscribed Trigger Events
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {SUBSCRIBABLE_WEBHOOK_EVENTS.map((evKey) => {
                    const meta = WEBHOOK_EVENT_META[evKey];
                    const checked = formEvents.includes(evKey);
                    return (
                      <label
                        key={evKey}
                        className="flex items-start gap-2.5 p-2.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEventSubscription(evKey)}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900">{meta.label}</p>
                          <p className="text-[11px] text-slate-500 leading-snug">
                            {meta.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                >
                  Save Webhook Endpoint
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
