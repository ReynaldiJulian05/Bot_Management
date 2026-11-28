import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Loader2,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import type { WebhookEventLogEntry } from '../types';
import {
  buildWebhookDebuggerBundle,
  WEBHOOK_EVENT_META,
} from '../utils/webhookLogic';

interface WebhookDebuggerPanelProps {
  entry: WebhookEventLogEntry;
  isRetriggering: boolean;
  onRetrigger: (entry: WebhookEventLogEntry) => Promise<void>;
  onClose: () => void;
}

type DebuggerTab =
  | 'all_raw'
  | 'request_headers'
  | 'request_body'
  | 'response_headers'
  | 'response_body';

const DEBUGGER_TABS: { id: DebuggerTab; label: string }[] = [
  { id: 'all_raw', label: 'Full Raw JSON' },
  { id: 'request_headers', label: 'Request Headers' },
  { id: 'request_body', label: 'Request Body' },
  { id: 'response_headers', label: 'Response Headers' },
  { id: 'response_body', label: 'Response Body' },
];

export function WebhookDebuggerPanel({
  entry,
  isRetriggering,
  onRetrigger,
  onClose,
}: WebhookDebuggerPanelProps) {
  const [activeTab, setActiveTab] = useState<DebuggerTab>('all_raw');
  const [copied, setCopied] = useState(false);

  const bundle = useMemo(() => buildWebhookDebuggerBundle(entry), [entry]);

  const displayedJson = useMemo(() => {
    switch (activeTab) {
      case 'request_headers':
        return JSON.stringify(bundle.request.headers, null, 2);
      case 'request_body':
        return JSON.stringify(bundle.request.body, null, 2);
      case 'response_headers':
        return JSON.stringify(bundle.response.headers, null, 2);
      case 'response_body':
        return JSON.stringify(bundle.response.body, null, 2);
      case 'all_raw':
      default:
        return JSON.stringify(bundle, null, 2);
    }
  }, [activeTab, bundle]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(displayedJson);
    } catch {
      // Clipboard API may be unavailable in restricted frames
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const eventLabel = WEBHOOK_EVENT_META[entry.eventType].label;

  return (
    <div
      data-testid="webhook-debugger-panel"
      aria-label="Webhook HTTP Debugger"
      className="border-t border-slate-200 bg-slate-900 text-slate-100"
    >
      {/* Debugger Top Bar */}
      <div className="px-6 py-3.5 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <Code2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
              Webhook Debugger
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span
              className={`inline-flex items-center gap-1 font-semibold font-mono ${
                entry.status === 'delivered' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {entry.status === 'delivered' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              {entry.httpStatus > 0 ? `HTTP ${entry.httpStatus}` : 'Network Error'}{' '}
              {entry.status === 'delivered' ? 'Delivered' : 'Failed'}
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="text-slate-300 font-medium">
              {eventLabel} ({entry.storeId})
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              Attempt #{bundle.meta.attemptNumber} · {entry.latencyMs}ms
            </span>
          </div>

          <p className="text-[11px] font-mono text-slate-400 truncate">
            {bundle.request.method} {bundle.request.targetUrl}
            {bundle.meta.retriggeredFromLogId
              ? ` · Re-triggered from ${bundle.meta.retriggeredFromLogId}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isRetriggering}
            onClick={() => void onRetrigger(entry)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              entry.status === 'failed'
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white'
            }`}
          >
            {isRetriggering ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {entry.status === 'failed' ? 'Re-trigger Failed Event' : 'Replay Event'}
          </button>

          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copy JSON
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Webhook Debugger"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Segmented Raw Inspector Tabs */}
      <div className="px-6 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/60">
        <div
          role="tablist"
          aria-label="Webhook raw JSON payload sections"
          className="inline-flex flex-wrap items-center gap-1"
        >
          {DEBUGGER_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-slate-800 text-white border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] font-mono text-slate-500">
          Log ID: {entry.id} · Secrets Masked
        </span>
      </div>

      {/* Full Raw JSON Viewer */}
      <div className="p-5">
        <pre
          data-testid="webhook-debugger-json"
          className="p-4 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 overflow-x-auto max-h-[340px] overflow-y-auto leading-relaxed"
        >
          {displayedJson}
        </pre>
      </div>
    </div>
  );
}
