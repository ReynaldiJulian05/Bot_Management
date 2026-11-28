import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type {
  GeminiDailyUsageSnapshot,
  GeminiQuotaHealthStatus,
  StoreBot,
} from '../types';
import {
  fetchGeminiUsageSnapshot,
  resetGeminiUsageCountersApi,
  updateGeminiUsageQuotas,
} from '../services/stationTelemetryService';
import {
  DEFAULT_GEMINI_QUOTA_CONFIG,
  createEmptyUsageSnapshot,
  formatCompactTokenCount,
  summarizeFleetGeminiUsage,
} from '../utils/geminiUsageLogic';

interface GeminiUsageCounterWidgetProps {
  stores: StoreBot[];
  sessionToken: string | null;
  onOpenStoreSimulator: (storeId: string) => void;
}

const QUOTA_STATUS_META: Record<
  GeminiQuotaHealthStatus,
  { label: string; textClass: string; barClass: string; Icon: typeof CheckCircle2 }
> = {
  healthy: {
    label: 'Within Quota',
    textClass: 'text-emerald-700',
    barClass: 'bg-emerald-600',
    Icon: CheckCircle2,
  },
  warning: {
    label: 'Near Quota',
    textClass: 'text-amber-700',
    barClass: 'bg-amber-500',
    Icon: AlertTriangle,
  },
  exceeded: {
    label: 'Quota Exceeded',
    textClass: 'text-rose-700',
    barClass: 'bg-rose-600',
    Icon: XCircle,
  },
};

function formatTimeShort(iso?: string): string {
  if (!iso) return 'No calls yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function GeminiUsageCounterWidget({
  stores,
  sessionToken,
  onOpenStoreSimulator,
}: GeminiUsageCounterWidgetProps) {
  const [snapshot, setSnapshot] = useState<GeminiDailyUsageSnapshot>(() =>
    createEmptyUsageSnapshot()
  );
  const [isLoading, setIsLoading] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState('');

  // Inline quota editor
  const [showQuotaEditor, setShowQuotaEditor] = useState(false);
  const [tokenLimitInput, setTokenLimitInput] = useState(
    String(DEFAULT_GEMINI_QUOTA_CONFIG.dailyTokenLimitPerStore)
  );
  const [requestLimitInput, setRequestLimitInput] = useState(
    String(DEFAULT_GEMINI_QUOTA_CONFIG.dailyRequestLimitPerStore)
  );
  const [warnPctInput, setWarnPctInput] = useState(
    String(DEFAULT_GEMINI_QUOTA_CONFIG.warningThresholdPct)
  );
  const [isSavingQuota, setIsSavingQuota] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (!sessionToken) return;
      if (!silent) setIsLoading(true);
      setErrorMsg('');
      try {
        const next = await fetchGeminiUsageSnapshot(sessionToken);
        setSnapshot(next);
        setTokenLimitInput(String(next.quotaConfig.dailyTokenLimitPerStore));
        setRequestLimitInput(String(next.quotaConfig.dailyRequestLimitPerStore));
        setWarnPctInput(String(next.quotaConfig.warningThresholdPct));
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to fetch Gemini AI usage metrics.'
        );
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [sessionToken]
  );

  useEffect(() => {
    void loadSnapshot(false);
  }, [loadSnapshot]);

  // Real-time 10-second live polling while enabled
  useEffect(() => {
    if (!autoPoll || !sessionToken) return;
    const id = window.setInterval(() => {
      void loadSnapshot(true);
    }, 10_000);
    return () => window.clearInterval(id);
  }, [autoPoll, sessionToken, loadSnapshot]);

  const summary = useMemo(
    () => summarizeFleetGeminiUsage(stores, snapshot),
    [stores, snapshot]
  );

  const handleSaveQuotas = async (e: FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    setIsSavingQuota(true);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const updated = await updateGeminiUsageQuotas(sessionToken, {
        dailyTokenLimitPerStore: Number(tokenLimitInput),
        dailyRequestLimitPerStore: Number(requestLimitInput),
        warningThresholdPct: Number(warnPctInput),
      });
      setSnapshot(updated);
      setShowQuotaEditor(false);
      setFeedbackMsg(
        `Saved daily quota limits: ${formatCompactTokenCount(
          updated.quotaConfig.dailyTokenLimitPerStore
        )} tokens and ${updated.quotaConfig.dailyRequestLimitPerStore.toLocaleString()} requests per bot store.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save quota configuration.'
      );
    } finally {
      setIsSavingQuota(false);
    }
  };

  const handleResetDailyCounters = async () => {
    if (!sessionToken) return;
    setIsResetting(true);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const resetSnap = await resetGeminiUsageCountersApi(sessionToken);
      setSnapshot(resetSnap);
      setFeedbackMsg(`Cleared daily Gemini AI counters for ${resetSnap.dateKey} (UTC).`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to reset daily usage counters.'
      );
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <section
      aria-label="Real-time Gemini AI API request and daily token usage"
      data-testid="station-gemini-usage"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-slate-50/70">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Real-Time Gemini AI API Usage &amp; Quota Monitor
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums truncate">
            UTC {summary.dateKey} · Cap{' '}
            {formatCompactTokenCount(snapshot.quotaConfig.dailyTokenLimitPerStore)} tokens /{' '}
            {snapshot.quotaConfig.dailyRequestLimitPerStore.toLocaleString()} reqs · Synced{' '}
            {formatTimeShort(snapshot.updatedAt)}
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none pr-1 whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={(e) => setAutoPoll(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Live 10s sync</span>
          </label>

          <button
            type="button"
            onClick={() => setShowQuotaEditor((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            {showQuotaEditor ? 'Close Quotas' : 'Quota Limits'}
          </button>

          <button
            type="button"
            disabled={isResetting}
            onClick={() => void handleResetDailyCounters()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset Day
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={() => void loadSnapshot(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Refresh
          </button>
        </div>
      </div>

      {/* Inline Quota Editor */}
      {showQuotaEditor && (
        <form
          onSubmit={handleSaveQuotas}
          data-testid="gemini-quota-editor-form"
          className="px-6 py-4 border-b border-slate-200 bg-slate-50/50 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div>
            <label
              htmlFor="gemini-daily-token-limit"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Daily Token Limit / Store
            </label>
            <input
              id="gemini-daily-token-limit"
              type="number"
              min={10000}
              max={50000000}
              step={10000}
              value={tokenLimitInput}
              onChange={(e) => setTokenLimitInput(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="gemini-daily-request-limit"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Daily Request Limit / Store
            </label>
            <input
              id="gemini-daily-request-limit"
              type="number"
              min={10}
              max={100000}
              step={10}
              value={requestLimitInput}
              onChange={(e) => setRequestLimitInput(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="gemini-warning-threshold"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Warning Threshold (%)
            </label>
            <input
              id="gemini-warning-threshold"
              type="number"
              min={50}
              max={95}
              step={5}
              value={warnPctInput}
              onChange={(e) => setWarnPctInput(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isSavingQuota}
              className="w-full sm:w-auto px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
            >
              {isSavingQuota ? 'Saving...' : 'Save Quotas'}
            </button>
          </div>
        </form>
      )}

      {/* Feedback / Error Strip */}
      {errorMsg && (
        <div
          role="alert"
          className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-xs font-medium text-rose-700"
        >
          {errorMsg}
        </div>
      )}
      {feedbackMsg && (
        <div
          role="status"
          className="px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2 text-xs font-medium text-emerald-800"
        >
          <span>{feedbackMsg}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg('')}
            className="text-emerald-700 hover:text-emerald-900 underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Fleet Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200 border-b border-slate-200">
        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Fleet Requests Today</p>
          <p
            data-testid="gemini-fleet-requests-total"
            className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums"
          >
            {summary.totalRequestsToday.toLocaleString('en-US')}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            Across {summary.rows.length} store bots
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Daily Token Consumption</p>
          <p
            data-testid="gemini-fleet-tokens-total"
            className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums"
          >
            {formatCompactTokenCount(summary.totalTokensToday)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            In {formatCompactTokenCount(summary.totalPromptTokensToday)} · Out{' '}
            {formatCompactTokenCount(summary.totalOutputTokensToday)}
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Fleet Quota Utilization</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary.fleetTokenUtilizationPct.toFixed(1)}%
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary.exceededStoresCount > 0
              ? `${summary.exceededStoresCount} store over cap`
              : summary.warningStoresCount > 0
                ? `${summary.warningStoresCount} store near cap`
                : 'All stores within cap'}
          </p>
        </div>

        <div className="px-6 py-4">
          <p className="text-xs font-medium text-slate-500">Highest Usage Bot</p>
          <p className="mt-1 text-base font-semibold text-slate-900 truncate">
            {summary.peakStore ? summary.peakStore.storeName : 'No usage today'}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {summary.peakStore
              ? `${summary.peakStore.storeId} · ${formatCompactTokenCount(
                  summary.peakStore.totalTokens
                )} tokens`
              : 'Waiting for first Gemini call'}
          </p>
        </div>
      </div>

      {/* Per-Bot-Store Breakdown Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
              <th className="py-3 px-6">Bot Store</th>
              <th className="py-3 px-4 text-right">Requests Today</th>
              <th className="py-3 px-4 text-right">Daily Tokens (In / Out)</th>
              <th className="py-3 px-4">Daily Quota Usage</th>
              <th className="py-3 px-4">Primary Model &amp; Last Call</th>
              <th className="py-3 px-6 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm">
            {summary.rows.map((row) => {
              const statusMeta = QUOTA_STATUS_META[row.quotaStatus];
              const StatusIcon = statusMeta.Icon;
              const barWidth = Math.min(100, Math.max(0, row.peakUtilizationPct));

              return (
                <tr
                  key={row.storeId}
                  data-testid={`gemini-usage-row-${row.storeId}`}
                  className="hover:bg-slate-50/80 transition-colors"
                >
                  <td className="py-3.5 px-6 align-middle">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-semibold text-slate-600 shrink-0">
                        {row.storeId}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{row.storeName}</p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          Chat {row.byEndpoint.chat} · Media {row.byEndpoint.media}
                          {row.byEndpoint.advisor > 0
                            ? ` · Advisor ${row.byEndpoint.advisor}`
                            : ''}
                        </p>
                      </div>
                    </div>
                  </td>

                  <td className="py-3.5 px-4 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                    <p className="text-sm font-semibold text-slate-900">
                      {row.requestCount.toLocaleString('en-US')}
                    </p>
                    <p className="text-xs text-slate-500">
                      / {snapshot.quotaConfig.dailyRequestLimitPerStore.toLocaleString('en-US')}
                    </p>
                  </td>

                  <td className="py-3.5 px-4 align-middle text-right font-mono tabular-nums whitespace-nowrap">
                    <p className="text-sm font-semibold text-slate-900">
                      {row.totalTokens.toLocaleString('en-US')}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatCompactTokenCount(row.promptTokens)} in ·{' '}
                      {formatCompactTokenCount(row.outputTokens)} out
                    </p>
                  </td>

                  <td className="py-3.5 px-4 align-middle min-w-[180px]">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1">
                      <span className="text-slate-700 font-medium">
                        {row.tokenQuotaPct.toFixed(1)}% tokens
                      </span>
                      <span className="text-slate-500">
                        {row.requestQuotaPct.toFixed(0)}% reqs
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${statusMeta.barClass}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </td>

                  <td className="py-3.5 px-4 align-middle">
                    <p className="text-xs font-mono text-slate-800">{row.topModel}</p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                      {formatTimeShort(row.lastRequestAt)}
                    </p>
                  </td>

                  <td className="py-3.5 px-6 align-middle text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-3">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${statusMeta.textClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {statusMeta.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenStoreSimulator(row.storeId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <MessageSquare className="w-3 h-3" aria-hidden="true" />
                        Test
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
