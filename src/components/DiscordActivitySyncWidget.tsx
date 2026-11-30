import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Radio,
  RefreshCw,
  Server,
  Settings2,
  XCircle,
} from 'lucide-react';
import type {
  BotConnectivityState,
  DiscordActivitySyncBotEntry,
  DiscordActivitySyncSnapshot,
  DriveArchiveFile,
  StoreBot,
  WebhookEventLogEntry,
} from '../types';
import {
  PRESENCE_STATUS_META,
  collectActiveBotWorkspaceActivity,
} from '../utils/discordActivitySyncLogic';
import { CONNECTIVITY_META } from '../utils/serviceStatusLogic';

interface DiscordActivitySyncWidgetProps {
  stores: StoreBot[];
  archiveFiles: DriveArchiveFile[];
  webhookLogs: WebhookEventLogEntry[];
  sessionToken: string | null;
  onOpenBotSetup: (storeId: string) => void;
  onOpenSimulator: (storeId: string) => void;
}

function getConnectionIcon(state: BotConnectivityState) {
  switch (state) {
    case 'authenticated':
    case 'gateway_reachable':
      return CheckCircle2;
    case 'token_missing':
    case 'paused':
      return AlertTriangle;
    case 'token_invalid':
    case 'unreachable':
      return XCircle;
  }
}

export function DiscordActivitySyncWidget({
  stores,
  archiveFiles,
  webhookLogs,
  sessionToken,
  onOpenBotSetup,
  onOpenSimulator,
}: DiscordActivitySyncWidgetProps) {
  const [snapshot, setSnapshot] = useState<DiscordActivitySyncSnapshot | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [syncError, setSyncError] = useState('');

  const activeStores = useMemo(
    () => stores.filter((store) => store.status === 'online'),
    [stores]
  );

  const activityHints = useMemo(
    () =>
      collectActiveBotWorkspaceActivity({
        stores,
        archiveFiles,
        webhookLogs,
      }),
    [stores, archiveFiles, webhookLogs]
  );

  const activityHintsRef = useRef(activityHints);
  activityHintsRef.current = activityHints;

  const syncSignature = useMemo(
    () =>
      activityHints
        .map(
          (h) =>
            `${h.storeId}:${h.activeChatsToday}:${h.archivedChatCount}:${h.deliveredWebhookCount}`
        )
        .join('|'),
    [activityHints]
  );

  const runActivitySync = useCallback(async () => {
    if (!sessionToken) return;
    setIsSyncing(true);
    setSyncError('');
    try {
      const response = await fetch('/api/bots/activity-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          activityHints: activityHintsRef.current,
        }),
      });

      const data = (await response.json()) as Partial<DiscordActivitySyncSnapshot> & {
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.bots)) {
        throw new Error(
          data.error || `Discord activity sync failed (HTTP ${response.status}).`
        );
      }

      setSnapshot({
        syncedAt: data.syncedAt ?? new Date().toISOString(),
        discordGatewayReachable: Boolean(data.discordGatewayReachable),
        totalActiveBots: data.totalActiveBots ?? data.bots.length,
        connectedBots: data.connectedBots ?? 0,
        totalGuildsConnected: data.totalGuildsConnected ?? 0,
        totalServerPresenceOnline: data.totalServerPresenceOnline ?? 0,
        totalServerMembers: data.totalServerMembers ?? 0,
        totalMessagesCount: data.totalMessagesCount ?? 0,
        bots: data.bots,
      });
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Unable to sync Discord bot activity.'
      );
    } finally {
      setIsSyncing(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void runActivitySync();
  }, [syncSignature, runActivitySync]);

  useEffect(() => {
    if (!autoSync || !sessionToken) return;
    const intervalId = window.setInterval(() => {
      void runActivitySync();
    }, 15000);
    return () => window.clearInterval(intervalId);
  }, [autoSync, sessionToken, runActivitySync]);

  const syncedBots: DiscordActivitySyncBotEntry[] = snapshot?.bots ?? [];
  const totalActiveBots = snapshot?.totalActiveBots ?? activeStores.length;
  const connectedBots = snapshot?.connectedBots ?? 0;
  const totalGuildsConnected = snapshot?.totalGuildsConnected ?? 0;
  const totalServerPresenceOnline = snapshot?.totalServerPresenceOnline ?? 0;
  const totalServerMembers = snapshot?.totalServerMembers ?? 0;
  const totalMessagesCount = snapshot?.totalMessagesCount ?? 0;

  return (
    <section
      aria-label="Discord Activity Sync"
      data-testid="station-discord-activity-sync"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Radio className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <span>Discord Activity Sync</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Real-time Discord API v10 connection status, message counts, and server presence across{' '}
            {activeStores.length} active {activeStores.length === 1 ? 'bot' : 'bots'}
            {snapshot?.syncedAt ? ` · Last synced ${snapshot.syncedAt.slice(11, 19)} UTC` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span>Live sync (15s)</span>
          </label>

          <button
            type="button"
            disabled={isSyncing}
            data-testid="discord-activity-sync-btn"
            onClick={() => void runActivitySync()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isSyncing ? 'Syncing...' : 'Sync Activity'}</span>
          </button>
        </div>
      </div>

      {/* 4-Column Fleet Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border-b border-slate-200">
        <div className="px-6 py-3.5 bg-white" data-testid="discord-sync-kpi-connections">
          <p className="text-xs text-slate-500">Active Bots Connected</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {snapshot ? `${connectedBots} / ${totalActiveBots} synced` : '—'}
          </p>
        </div>

        <div className="px-6 py-3.5 bg-white" data-testid="discord-sync-kpi-presence">
          <p className="text-xs text-slate-500">Server Presence</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {snapshot
              ? `${totalServerPresenceOnline.toLocaleString('en-US')} online`
              : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
            {snapshot
              ? `${totalGuildsConnected} servers · ${totalServerMembers.toLocaleString('en-US')} members`
              : 'Awaiting sync'}
          </p>
        </div>

        <div className="px-6 py-3.5 bg-white" data-testid="discord-sync-kpi-messages">
          <p className="text-xs text-slate-500">Synced Message Count</p>
          <p className="mt-1 text-base font-semibold text-slate-900 font-mono tabular-nums">
            {snapshot ? totalMessagesCount.toLocaleString('en-US') : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Discord channels + tracked store chats
          </p>
        </div>

        <div className="px-6 py-3.5 bg-white" data-testid="discord-sync-kpi-gateway">
          <p className="text-xs text-slate-500">Discord API Gateway</p>
          <p
            className={`mt-1 text-base font-semibold font-mono tabular-nums ${
              !snapshot
                ? 'text-slate-900'
                : snapshot.discordGatewayReachable
                  ? 'text-emerald-700'
                  : 'text-rose-700'
            }`}
          >
            {!snapshot
              ? 'Checking...'
              : snapshot.discordGatewayReachable
                ? 'Connected'
                : 'Unreachable'}
          </p>
        </div>
      </div>

      {syncError && (
        <div
          role="alert"
          className="px-6 py-3 bg-rose-50 border-b border-rose-200 text-xs font-medium text-rose-700"
        >
          {syncError}
        </div>
      )}

      {/* Active Bots Table / Empty / Loading States */}
      {activeStores.length === 0 ? (
        <div
          data-testid="discord-activity-empty"
          className="px-6 py-6 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>
            No active store bots are currently set to Operational. Set a store bot to Operational in the fleet table below to sync live Discord connection status, message counts, and server presence.
          </span>
        </div>
      ) : !snapshot && isSyncing ? (
        <div className="px-6 py-6 flex items-center gap-2.5 text-xs text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" aria-hidden="true" />
          <span>Syncing live Discord API activity for {activeStores.length} active bots...</span>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-2.5 pl-6 pr-3 whitespace-nowrap">Active Bot</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Connection Status</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Server Presence</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Message Count</th>
                <th className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {activeStores.map((store) => {
                const entry = syncedBots.find((b) => b.storeId === store.id);
                const connMeta = entry ? CONNECTIVITY_META[entry.connectionStatus] : null;
                const ConnIcon = entry ? getConnectionIcon(entry.connectionStatus) : Radio;
                const presenceMeta = entry ? PRESENCE_STATUS_META[entry.presenceStatus] : null;
                const needsToken =
                  entry?.connectionStatus === 'token_missing' ||
                  entry?.connectionStatus === 'token_invalid';

                return (
                  <tr
                    key={store.id}
                    data-testid={`discord-activity-row-${store.id}`}
                    className="hover:bg-slate-50/70 transition-colors align-top"
                  >
                    {/* Bot Identity */}
                    <td className="py-3.5 pl-6 pr-3 max-w-[240px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-slate-500 shrink-0">
                          {store.id}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenBotSetup(store.id)}
                          className="font-semibold text-slate-900 hover:text-indigo-600 truncate text-left cursor-pointer transition-colors"
                        >
                          {store.storeName}
                        </button>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                        {entry?.verifiedBotTag || store.discordConfig.botHandle}
                        {entry?.gatewayUrl ? ` · ${entry.gatewayUrl.replace('wss://', '')}` : ''}
                      </p>
                    </td>

                    {/* Real-Time Connection Status */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      {connMeta ? (
                        <div className={`inline-flex items-center gap-1.5 font-semibold ${connMeta.textClass}`}>
                          <ConnIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{connMeta.label}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Pending sync</span>
                      )}
                      <p className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500">
                        {entry
                          ? entry.httpStatus > 0
                            ? `HTTP ${entry.httpStatus} · ${entry.latencyMs}ms`
                            : `Offline · ${entry.latencyMs}ms`
                          : '—'}
                      </p>
                    </td>

                    {/* Server Presence */}
                    <td className="py-3.5 px-3 max-w-[270px]">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span
                          className={`font-semibold ${
                            presenceMeta ? presenceMeta.textClass : 'text-slate-600'
                          }`}
                        >
                          {presenceMeta ? presenceMeta.label : 'Checking'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {entry
                            ? entry.hasLiveBotToken
                              ? `${entry.guildCount} ${
                                  entry.guildCount === 1 ? 'server' : 'servers'
                                } · ${entry.onlinePresenceCount.toLocaleString('en-US')}/${entry.totalMembersCount.toLocaleString('en-US')} online`
                              : 'Bot token required'
                            : '—'}
                        </span>
                      </div>
                      {entry && entry.guilds.length > 0 ? (
                        <p className="mt-0.5 text-[11px] text-slate-500 truncate max-w-[260px]">
                          {entry.guilds
                            .map(
                              (g) =>
                                `${g.guildName} (${g.onlinePresenceCount} online)`
                            )
                            .join(' · ')}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[11px] text-slate-500 truncate max-w-[260px]">
                          {entry?.note ?? 'Syncing Discord server presence...'}
                        </p>
                      )}
                    </td>

                    {/* Message Count */}
                    <td className="py-3.5 px-3 text-right whitespace-nowrap">
                      <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                        {entry ? entry.totalMessageCount.toLocaleString('en-US') : '—'}
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500">
                        {entry
                          ? entry.liveDiscordMessageCount > 0
                            ? `${entry.liveDiscordMessageCount} live · ${entry.workspaceMessageCount} chats`
                            : `${entry.workspaceMessageCount} tracked chats`
                          : '—'}
                      </p>
                    </td>

                    {/* Row Actions */}
                    <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {needsToken && (
                          <button
                            type="button"
                            onClick={() => onOpenBotSetup(store.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Set Token</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenSimulator(store.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Simulator</span>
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
  );
}
