import type {
  BotConnectivityState,
  BotHealthStatus,
  DiscordActivitySyncBotEntry,
  DiscordPresenceStatus,
  DriveArchiveFile,
  StoreBot,
  WebhookEventLogEntry,
} from '../types';

export interface DiscordActivitySummary {
  totalActiveBots: number;
  connectedBots: number;
  totalGuildsConnected: number;
  totalServerPresenceOnline: number;
  totalServerMembers: number;
  totalMessagesCount: number;
}

export const PRESENCE_STATUS_META: Record<
  DiscordPresenceStatus,
  { label: string; textClass: string }
> = {
  online: { label: 'Online', textClass: 'text-emerald-700' },
  idle: { label: 'Idle / Token Needed', textClass: 'text-amber-700' },
  dnd: { label: 'Busy', textClass: 'text-rose-700' },
  offline: { label: 'Offline', textClass: 'text-rose-700' },
};

/**
 * Resolves Discord presence status from live connectivity, tenant health status,
 * and guild/gateway reachability.
 */
export function resolveDiscordPresenceStatus(params: {
  connectionStatus: BotConnectivityState;
  storeStatus: BotHealthStatus;
}): DiscordPresenceStatus {
  if (params.storeStatus !== 'online') {
    return params.storeStatus === 'maintenance' ? 'idle' : 'offline';
  }
  switch (params.connectionStatus) {
    case 'authenticated':
    case 'gateway_reachable':
      return 'online';
    case 'token_missing':
    case 'paused':
      return 'idle';
    case 'token_invalid':
    case 'unreachable':
      return 'offline';
  }
}

/**
 * Aggregates tracked message activity for a single active store bot from
 * daily active chats, archived chat logs, delivered Discord webhooks, and server dispatches.
 */
export function computeWorkspaceMessageCount(params: {
  activeChatsToday: number;
  archivedChatCount: number;
  deliveredWebhookCount: number;
  serverTrackedMessages?: number;
}): number {
  const chats = Math.max(0, Math.floor(params.activeChatsToday || 0));
  const archived = Math.max(0, Math.floor(params.archivedChatCount || 0));
  const webhooks = Math.max(0, Math.floor(params.deliveredWebhookCount || 0));
  const tracked = Math.max(0, Math.floor(params.serverTrackedMessages || 0));
  return chats + archived + webhooks + tracked;
}

/**
 * Computes per-store workspace activity counts from client archives and webhook logs
 * to send alongside the /api/bots/activity-sync request.
 */
export function collectActiveBotWorkspaceActivity(params: {
  stores: StoreBot[];
  archiveFiles: DriveArchiveFile[];
  webhookLogs: WebhookEventLogEntry[];
}): Array<{
  storeId: string;
  activeChatsToday: number;
  archivedChatCount: number;
  deliveredWebhookCount: number;
}> {
  const chatCountByStore = new Map<string, number>();
  for (const file of params.archiveFiles) {
    if (file.recordType === 'chat' && file.storeId) {
      chatCountByStore.set(file.storeId, (chatCountByStore.get(file.storeId) ?? 0) + 1);
    }
  }

  const webhookCountByStore = new Map<string, number>();
  for (const log of params.webhookLogs) {
    if (log.status === 'delivered' && log.storeId) {
      webhookCountByStore.set(log.storeId, (webhookCountByStore.get(log.storeId) ?? 0) + 1);
    }
  }

  return params.stores
    .filter((store) => store.status === 'online')
    .map((store) => ({
      storeId: store.id,
      activeChatsToday: Math.max(0, Math.floor(store.stats.activeChatsToday || 0)),
      archivedChatCount: chatCountByStore.get(store.id) ?? 0,
      deliveredWebhookCount: webhookCountByStore.get(store.id) ?? 0,
    }));
}

/**
 * Summarizes fleet-wide Discord connection, server presence, and message counts
 * across all active bots.
 */
export function summarizeDiscordActivitySync(
  entries: DiscordActivitySyncBotEntry[]
): DiscordActivitySummary {
  let connectedBots = 0;
  let totalGuildsConnected = 0;
  let totalServerPresenceOnline = 0;
  let totalServerMembers = 0;
  let totalMessagesCount = 0;

  for (const entry of entries) {
    if (entry.discordApiReachable && entry.connectionStatus !== 'token_invalid') {
      connectedBots += 1;
    }
    totalGuildsConnected += Math.max(0, entry.guildCount);
    totalServerPresenceOnline += Math.max(0, entry.onlinePresenceCount);
    totalServerMembers += Math.max(0, entry.totalMembersCount);
    totalMessagesCount += Math.max(0, entry.totalMessageCount);
  }

  return {
    totalActiveBots: entries.length,
    connectedBots,
    totalGuildsConnected,
    totalServerPresenceOnline,
    totalServerMembers,
    totalMessagesCount,
  };
}
