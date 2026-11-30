import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Settings2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { BotConnectivityState, BotPingResult, StoreBot } from '../types';
import {
  CONNECTIVITY_META,
  formatUptimeDuration,
  summarizeServiceStatus,
} from '../utils/serviceStatusLogic';

interface ServiceStatusWidgetProps {
  stores: StoreBot[];
  sessionToken: string | null;
  onOpenBotSetup: (storeId: string) => void;
}

function getConnectivityIcon(state: BotConnectivityState) {
  switch (state) {
    case 'authenticated':
    case 'gateway_reachable':
      return CheckCircle2;
    case 'paused':
      return Wrench;
    case 'token_missing':
      return AlertTriangle;
    case 'token_invalid':
    case 'unreachable':
      return XCircle;
  }
}

export function ServiceStatusWidget({
  stores,
  sessionToken,
  onOpenBotSetup,
}: ServiceStatusWidgetProps) {
  const [results, setResults] = useState<BotPingResult[]>([]);
  const [serverUptimeSeconds, setServerUptimeSeconds] = useState<number>(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<string>('');
  const [isPingingAll, setIsPingingAll] = useState(false);
  const [pingingStoreId, setPingingStoreId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [pingError, setPingError] = useState('');

  const storesRef = useRef(stores);
  storesRef.current = stores;

  const storeSignature = useMemo(
    () =>
      stores
        .map(
          (s) =>
            `${s.id}:${s.status}:${s.discordConfig.tokenConfigured}:${s.discordConfig.botHandle}`
        )
        .join('|'),
    [stores]
  );

  const runPing = useCallback(async (targetStores: StoreBot[], singleStoreId?: string) => {
    if (targetStores.length === 0 || !sessionToken) return;

    if (singleStoreId) {
      setPingingStoreId(singleStoreId);
    } else {
      setIsPingingAll(true);
    }
    setPingError('');

    try {
      const response = await fetch('/api/bots/ping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          bots: targetStores.map((s) => ({
            storeId: s.id,
            storeName: s.storeName,
            botHandle: s.discordConfig.botHandle,
            status: s.status,
            tokenConfigured: s.discordConfig.tokenConfigured,
            uptimePct: s.stats.uptimePct,
          })),
        }),
      });

      const data = (await response.json()) as {
        checkedAt?: string;
        serverUptimeSeconds?: number;
        results?: BotPingResult[];
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.results)) {
        throw new Error(data.error || `Discord status probe failed (HTTP ${response.status}).`);
      }

      if (typeof data.serverUptimeSeconds === 'number') {
        setServerUptimeSeconds(data.serverUptimeSeconds);
      }
      if (data.checkedAt) {
        setLastCheckedAt(data.checkedAt);
      }

      if (singleStoreId) {
        const updatedSingle = data.results[0];
        if (updatedSingle) {
          setResults((prev) => {
            const exists = prev.some((r) => r.storeId === singleStoreId);
            return exists
              ? prev.map((r) => (r.storeId === singleStoreId ? updatedSingle : r))
              : [...prev, updatedSingle];
          });
        }
      } else {
        setResults(data.results);
      }
    } catch (err) {
      setPingError(
        err instanceof Error ? err.message : 'Unable to complete Discord API connectivity check.'
      );
    } finally {
      setIsPingingAll(false);
      setPingingStoreId(null);
    }
  }, [sessionToken]);

  // Automatically verify live Discord API connectivity on mount and when store statuses change
  useEffect(() => {
    void runPing(storesRef.current);
  }, [storeSignature, runPing]);

  // Optional 30-second live polling timer
  useEffect(() => {
    if (!autoRefresh) return;
    const intervalId = window.setInterval(() => {
      void runPing(storesRef.current);
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [autoRefresh, runPing]);

  // Triggered when user invokes "Check Bot Health" from Main Station Quick Actions
  useEffect(() => {
    const handleRefreshEvent = () => {
      void runPing(storesRef.current);
    };
    window.addEventListener('tsn:refresh-bot-health', handleRefreshEvent);
    return () => window.removeEventListener('tsn:refresh-bot-health', handleRefreshEvent);
  }, [runPing]);

  const summary = useMemo(() => summarizeServiceStatus(results), [results]);

  return (
    <section
      aria-label="Service Status"
      data-testid="station-service-status"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            Service Status
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Live Discord API v10 connectivity probe per store bot · Host server uptime{' '}
            <span className="font-mono text-slate-700">
              {formatUptimeDuration(serverUptimeSeconds)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span>Auto-ping (30s)</span>
          </label>

          <button
            type="button"
            disabled={isPingingAll}
            onClick={() => void runPing(stores)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {isPingingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Ping All Bots
          </button>
        </div>
      </div>

      {/* Live Aggregate Telemetry Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border-b border-slate-200">
        <div className="px-6 py-3.5 bg-white">
          <p className="text-xs text-slate-500">Discord API Reachable</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {results.length > 0 ? `${summary.reachableCount} / ${summary.totalBots} bots` : '—'}
          </p>
        </div>
        <div className="px-6 py-3.5 bg-white">
          <p className="text-xs text-slate-500">Avg Discord API Latency</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {summary.avgLatencyMs > 0 ? `${summary.avgLatencyMs} ms` : '—'}
          </p>
        </div>
        <div className="px-6 py-3.5 bg-white">
          <p className="text-xs text-slate-500">Fleet Average Uptime</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {results.length > 0 ? `${summary.avgUptimePct.toFixed(2)}%` : '—'}
          </p>
        </div>
        <div className="px-6 py-3.5 bg-white">
          <p className="text-xs text-slate-500">Last Verified</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {stores.length === 0
              ? 'No bots yet'
              : lastCheckedAt
                ? `${lastCheckedAt.slice(11, 19)} UTC`
                : 'Checking...'}
          </p>
        </div>
      </div>

      {pingError && (
        <div
          role="alert"
          className="px-6 py-3 bg-rose-50 border-b border-rose-200 text-xs font-medium text-rose-700"
        >
          {pingError}
        </div>
      )}

      {/* Per-Bot Live Connectivity List */}
      {stores.length === 0 ? (
        <div className="px-6 py-5 text-xs text-slate-500">
          No active store bots in this workspace yet. Ping probes run automatically once a store bot is approved.
        </div>
      ) : results.length === 0 && isPingingAll ? (
        <div className="px-6 py-6 flex items-center gap-2.5 text-xs text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" aria-hidden="true" />
          <span>Pinging Discord API v10 for {stores.length} store bots...</span>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {stores.map((store) => {
            const ping = results.find((r) => r.storeId === store.id);
            const isRowPinging = isPingingAll || pingingStoreId === store.id;
            const meta = ping ? CONNECTIVITY_META[ping.connectivity] : null;
            const StatusIcon = ping ? getConnectivityIcon(ping.connectivity) : Activity;
            const needsTokenAction =
              ping?.connectivity === 'token_missing' || ping?.connectivity === 'token_invalid';

            return (
              <div
                key={store.id}
                data-testid={`service-status-row-${store.id}`}
                className="px-6 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:text-sm">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      {store.id}
                    </span>
                    <span className="font-semibold text-slate-900 truncate">
                      {store.storeName}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="font-mono text-xs text-slate-500 truncate">
                      {store.discordConfig.botHandle}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    {meta ? (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap ${meta.textClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {meta.label}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Pending probe</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {ping?.message ?? 'Click Ping to verify live Discord API v10 connectivity.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 sm:gap-4 shrink-0">
                  <div className="text-left lg:text-right font-mono tabular-nums text-xs">
                    <p className="text-slate-800 font-medium">
                      {ping
                        ? ping.httpStatus > 0
                          ? `HTTP ${ping.httpStatus} · ${ping.latencyMs}ms`
                          : `Offline · ${ping.latencyMs}ms`
                        : '—'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {store.stats.uptimePct.toFixed(2)}% uptime
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {needsTokenAction && (
                      <button
                        type="button"
                        onClick={() => onOpenBotSetup(store.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Set Token
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isRowPinging}
                      onClick={() => void runPing([store], store.id)}
                      aria-label={`Ping Discord API for ${store.storeName}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {isRowPinging ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Ping
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
