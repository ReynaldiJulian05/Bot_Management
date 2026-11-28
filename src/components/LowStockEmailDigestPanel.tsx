import { useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Eye,
  Mail,
  Send,
  X,
} from 'lucide-react';
import type {
  LowStockDigestCadence,
  LowStockDigestDeliveryLog,
  LowStockDigestDeliveryMode,
  LowStockEmailDigestConfig,
  StoreBot,
} from '../types';
import type { LowStockAlert } from '../utils/lowStockLogic';
import {
  buildLowStockDigestEmailContent,
  validateDigestRecipientEmail,
} from '../utils/lowStockEmailDigest';

interface LowStockEmailDigestPanelProps {
  stores: StoreBot[];
  alerts: LowStockAlert[];
  config: LowStockEmailDigestConfig;
  providerMode: LowStockDigestDeliveryMode;
  providerLabel: string;
  digestLogs: LowStockDigestDeliveryLog[];
  isSending: boolean;
  onUpdateConfig: (next: LowStockEmailDigestConfig) => void;
  onSendManualDigest: () => Promise<void>;
}

const CADENCE_LABELS: Record<LowStockDigestCadence, string> = {
  immediate: 'Immediate on threshold drop',
  hourly: 'Hourly batched digest',
  daily: 'Daily 08:00 WIB summary',
};

export function LowStockEmailDigestPanel({
  stores,
  alerts,
  config,
  providerMode,
  providerLabel,
  digestLogs,
  isSending,
  onUpdateConfig,
  onSendManualDigest,
}: LowStockEmailDigestPanelProps) {
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [selectedLogPreview, setSelectedLogPreview] = useState<LowStockDigestDeliveryLog | null>(
    null
  );
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const emailValidation = validateDigestRecipientEmail(config.recipientEmail);

  const digestPreview = useMemo(
    () =>
      buildLowStockDigestEmailContent({
        recipientEmail: emailValidation.normalized || config.recipientEmail || 'owner@example.com',
        alerts,
        storeFilterId: config.storeFilterId,
        includeOutOfStockOnly: config.includeOutOfStockOnly,
        triggerSource: 'manual_owner',
      }),
    [
      alerts,
      config.includeOutOfStockOnly,
      config.recipientEmail,
      config.storeFilterId,
      emailValidation.normalized,
    ]
  );

  const handleSendClick = async () => {
    setStatusMessage(null);
    if (!emailValidation.valid) {
      setStatusMessage({
        kind: 'error',
        text: emailValidation.error || 'Enter a valid business owner email address.',
      });
      return;
    }
    if (digestPreview.alertCount === 0) {
      setStatusMessage({
        kind: 'error',
        text: 'No low-stock items match your current filter. All monitored products are above threshold.',
      });
      return;
    }
    try {
      await onSendManualDigest();
      setStatusMessage({
        kind: 'success',
        text:
          providerMode === 'live_resend'
            ? `Low-stock email digest sent to ${emailValidation.normalized} (${digestPreview.alertCount} ${digestPreview.alertCount === 1 ? 'item' : 'items'}).`
            : `Low-stock digest recorded in Local Outbox for ${emailValidation.normalized} (${digestPreview.alertCount} ${digestPreview.alertCount === 1 ? 'item' : 'items'}).`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to send low-stock email digest.',
      });
    }
  };

  return (
    <section
      aria-label="Automated low-stock email digest notifications"
      data-testid="station-low-stock-email-digest"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2">
            <Mail className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            Automated Low-Stock Email Digest
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatically notifies business owners by email whenever store inventory falls below POS thresholds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            data-testid="low-stock-digest-preview-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Preview Digest
          </button>
          <button
            type="button"
            disabled={isSending || digestPreview.alertCount === 0}
            onClick={() => void handleSendClick()}
            data-testid="low-stock-digest-send-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            {isSending ? 'Sending Digest...' : `Send Digest Now (${digestPreview.alertCount})`}
          </button>
        </div>
      </div>

      {/* Configuration Form Grid */}
      <div className="p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Recipient Email */}
          <div className="lg:col-span-2 space-y-1.5">
            <label
              htmlFor="digest-recipient-email"
              className="block text-xs font-medium text-slate-700"
            >
              Business Owner Recipient Email
            </label>
            <input
              id="digest-recipient-email"
              type="email"
              value={config.recipientEmail}
              onChange={(e) => {
                setStatusMessage(null);
                onUpdateConfig({ ...config, recipientEmail: e.target.value });
              }}
              placeholder="owner@business.com"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
            {!emailValidation.valid && config.recipientEmail.trim().length > 0 && (
              <p className="text-[11px] text-rose-600">{emailValidation.error}</p>
            )}
          </div>

          {/* Cadence */}
          <div className="space-y-1.5">
            <label htmlFor="digest-cadence-select" className="block text-xs font-medium text-slate-700">
              Dispatch Schedule
            </label>
            <select
              id="digest-cadence-select"
              value={config.cadence}
              onChange={(e) =>
                onUpdateConfig({
                  ...config,
                  cadence: e.target.value as LowStockDigestCadence,
                })
              }
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            >
              {(Object.keys(CADENCE_LABELS) as LowStockDigestCadence[]).map((key) => (
                <option key={key} value={key}>
                  {CADENCE_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          {/* Store Scope */}
          <div className="space-y-1.5">
            <label htmlFor="digest-store-scope" className="block text-xs font-medium text-slate-700">
              Monitored Store Scope
            </label>
            <select
              id="digest-store-scope"
              value={config.storeFilterId}
              onChange={(e) =>
                onUpdateConfig({ ...config, storeFilterId: e.target.value })
              }
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            >
              <option value="all">All Store Bots ({stores.length})</option>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.id} · {store.storeName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Automation Toggles & Delivery Channel Note */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoSendEnabled}
                onChange={(e) =>
                  onUpdateConfig({ ...config, autoSendEnabled: e.target.checked })
                }
                data-testid="low-stock-digest-auto-toggle"
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <BellRing className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
              <span>Auto-send email digest when items drop below threshold</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeOutOfStockOnly}
                onChange={(e) =>
                  onUpdateConfig({ ...config, includeOutOfStockOnly: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Out-of-stock items only</span>
            </label>
          </div>

          <p className="text-[11px] font-mono text-slate-500">
            Channel: {providerLabel}
          </p>
        </div>

        {statusMessage && (
          <div
            role="status"
            data-testid="low-stock-digest-status-banner"
            className={`px-4 py-2.5 rounded-lg text-xs font-medium border flex items-center gap-2 ${
              statusMessage.kind === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {statusMessage.kind === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Recent Email Digest Delivery History */}
        <div className="pt-3 border-t border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Digest Delivery History
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {digestLogs.length} {digestLogs.length === 1 ? 'digest' : 'digests'} logged
            </span>
          </div>

          {digestLogs.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              No email digests dispatched yet. Click &ldquo;Send Digest Now&rdquo; or enable auto-send to automatically email owners on low-stock drops.
            </p>
          ) : (
            <div
              data-testid="low-stock-digest-history"
              className="border border-slate-200 rounded-lg divide-y divide-slate-200"
            >
              {digestLogs.slice(0, 5).map((entry) => (
                <div
                  key={entry.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className={`font-semibold ${
                          entry.status === 'sent' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {entry.status === 'sent' ? 'Dispatched' : 'Failed'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-medium text-slate-900 truncate">
                        {entry.recipientEmail}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {entry.alertCount} {entry.alertCount === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {entry.triggerSource === 'auto_stock_drop'
                        ? 'Auto Stock Drop'
                        : 'Manual Digest'}{' '}
                      ·{' '}
                      {entry.deliveryMode === 'live_resend' ? 'Live Email (Resend)' : 'Local Outbox'}{' '}
                      · {new Date(entry.sentAt).toLocaleString()}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedLogPreview(entry)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Inspect
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Structured Digest Preview Modal (Safe Native JSX — Zero Raw HTML Injection) */}
      {(showPreviewModal || selectedLogPreview) && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="digest-preview-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3
                  id="digest-preview-modal-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  {selectedLogPreview
                    ? 'Dispatched Low-Stock Digest Record'
                    : 'Live Low-Stock Email Digest Preview'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  To:{' '}
                  <span className="font-mono text-slate-700">
                    {selectedLogPreview?.recipientEmail ?? digestPreview.recipientEmail}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPreviewModal(false);
                  setSelectedLogPreview(null);
                }}
                aria-label="Close digest preview"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1 text-xs">
                <p>
                  <span className="font-semibold text-slate-700">Subject:</span>{' '}
                  <span className="text-slate-900">
                    {selectedLogPreview?.subject ?? digestPreview.subject}
                  </span>
                </p>
                <p className="text-slate-500">
                  Stores affected:{' '}
                  {(selectedLogPreview?.affectedStores ?? digestPreview.affectedStores).join(
                    ', '
                  ) || 'None'}
                </p>
              </div>

              {(selectedLogPreview?.items ?? digestPreview.items).length === 0 ? (
                <p className="text-xs text-slate-600 py-3">
                  All monitored store items are currently above their POS low-stock thresholds.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3.5 font-semibold">Product &amp; Store</th>
                        <th className="py-2.5 px-3.5 font-semibold">Severity</th>
                        <th className="py-2.5 px-3.5 font-semibold text-right">Stock / Min</th>
                        <th className="py-2.5 px-3.5 font-semibold text-right">Restock Needed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {(selectedLogPreview?.items ?? digestPreview.items).map((item) => {
                        const deficit = Math.max(0, item.threshold - item.currentStock);
                        return (
                          <tr key={`${item.storeId}-${item.productId}`}>
                            <td className="py-2.5 px-3.5">
                              <p className="font-semibold text-slate-900">{item.productName}</p>
                              <p className="text-[11px] text-slate-500">
                                {item.storeId} · {item.storeName} · {item.categoryName}
                              </p>
                            </td>
                            <td
                              className={`py-2.5 px-3.5 font-semibold ${
                                item.severity === 'out_of_stock' || item.severity === 'critical'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {item.severity === 'out_of_stock'
                                ? 'Out of Stock'
                                : item.severity === 'critical'
                                  ? 'Critical Low'
                                  : 'Low Stock'}
                            </td>
                            <td className="py-2.5 px-3.5 font-mono tabular-nums text-right text-slate-800">
                              {item.currentStock} / {item.threshold}
                            </td>
                            <td className="py-2.5 px-3.5 font-mono tabular-nums text-right font-semibold text-indigo-700">
                              +{deficit}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Plain-Text Email Copy
                </p>
                <pre className="p-3.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {selectedLogPreview?.textPreview ?? digestPreview.textBody}
                </pre>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPreviewModal(false);
                  setSelectedLogPreview(null);
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
              >
                Close
              </button>
              {!selectedLogPreview && (
                <button
                  type="button"
                  disabled={isSending || digestPreview.alertCount === 0}
                  onClick={() => {
                    setShowPreviewModal(false);
                    void handleSendClick();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  Send This Digest Now
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
