import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectActiveBotWorkspaceActivity,
  computeWorkspaceMessageCount,
  resolveDiscordPresenceStatus,
  summarizeDiscordActivitySync,
} from './discordActivitySyncLogic';
import { INITIAL_STORES } from './testFixtures';
import type { DiscordActivitySyncBotEntry, DriveArchiveFile, WebhookEventLogEntry } from '../types';

test('resolveDiscordPresenceStatus maps connectivity and store state accurately', () => {
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'authenticated', storeStatus: 'online' }),
    'online'
  );
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'gateway_reachable', storeStatus: 'online' }),
    'online'
  );
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'token_missing', storeStatus: 'online' }),
    'idle'
  );
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'token_invalid', storeStatus: 'online' }),
    'offline'
  );
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'unreachable', storeStatus: 'online' }),
    'offline'
  );
  assert.equal(
    resolveDiscordPresenceStatus({ connectionStatus: 'authenticated', storeStatus: 'maintenance' }),
    'idle'
  );
});

test('collectActiveBotWorkspaceActivity filters strictly to online active bots and counts chats/webhooks', () => {
  const firstStoreId = INITIAL_STORES[0].id;
  const archives: DriveArchiveFile[] = [
    {
      id: 'a1',
      fileName: '20261129_cust1_103.json',
      rootCategory: 'Logs',
      folderPath: `Logs/${firstStoreId}/`,
      storeId: firstStoreId,
      storeName: 'Store 1',
      customerId: 'cust1',
      customerName: 'Cust 1',
      intentTag: 'product-inquiry',
      recordType: 'chat',
      recordId: '103',
      createdAt: new Date().toISOString(),
      syncStatus: 'saved_local_mirror',
      payload: {},
    },
    {
      id: 'a2',
      fileName: '20261129_cust1_101.json',
      rootCategory: 'UserData',
      folderPath: `UserData/${firstStoreId}/`,
      storeId: firstStoreId,
      storeName: 'Store 1',
      customerId: 'cust1',
      customerName: 'Cust 1',
      intentTag: 'order-detail',
      recordType: 'order',
      recordId: '101',
      createdAt: new Date().toISOString(),
      syncStatus: 'saved_local_mirror',
      payload: {},
    },
  ];

  const webhookLogs: WebhookEventLogEntry[] = [
    {
      id: 'w1',
      webhookId: 'wh1',
      webhookLabel: 'Orders',
      storeId: firstStoreId,
      storeName: 'Store 1',
      eventType: 'new_order',
      deliveryMode: 'sandbox',
      status: 'delivered',
      httpStatus: 204,
      latencyMs: 50,
      summary: 'Sent',
      payloadPreview: {},
      triggeredAt: new Date().toISOString(),
    },
    {
      id: 'w2',
      webhookId: 'wh1',
      webhookLabel: 'Orders',
      storeId: firstStoreId,
      storeName: 'Store 1',
      eventType: 'new_order',
      deliveryMode: 'sandbox',
      status: 'failed',
      httpStatus: 500,
      latencyMs: 90,
      summary: 'Failed',
      payloadPreview: {},
      triggeredAt: new Date().toISOString(),
    },
  ];

  const stores = INITIAL_STORES.map((s, idx) => ({
    ...s,
    status: idx === 0 ? ('online' as const) : ('offline' as const),
  }));

  const collected = collectActiveBotWorkspaceActivity({
    stores,
    archiveFiles: archives,
    webhookLogs,
  });

  assert.equal(collected.length, 1);
  assert.equal(collected[0].storeId, stores[0].id);
  assert.equal(collected[0].archivedChatCount, 1);
  assert.equal(collected[0].deliveredWebhookCount, 1);
  assert.equal(
    computeWorkspaceMessageCount({
      activeChatsToday: collected[0].activeChatsToday,
      archivedChatCount: collected[0].archivedChatCount,
      deliveredWebhookCount: collected[0].deliveredWebhookCount,
      serverTrackedMessages: 3,
    }),
    stores[0].stats.activeChatsToday + 1 + 1 + 3
  );
});

test('summarizeDiscordActivitySync aggregates connected bots, guilds, presence, and messages', () => {
  const entries: DiscordActivitySyncBotEntry[] = [
    {
      storeId: 'bot1',
      storeName: 'Store One',
      botHandle: 'StoreOne#1111',
      applicationId: '123',
      connectionStatus: 'authenticated',
      presenceStatus: 'online',
      discordApiReachable: true,
      hasLiveBotToken: true,
      httpStatus: 200,
      latencyMs: 92,
      guildCount: 2,
      totalMembersCount: 450,
      onlinePresenceCount: 68,
      guilds: [],
      liveDiscordMessageCount: 24,
      workspaceMessageCount: 18,
      totalMessageCount: 42,
      messageSource: 'hybrid',
      syncedAt: new Date().toISOString(),
      note: 'Connected',
    },
    {
      storeId: 'bot2',
      storeName: 'Store Two',
      botHandle: 'StoreTwo#2222',
      applicationId: '456',
      connectionStatus: 'token_invalid',
      presenceStatus: 'offline',
      discordApiReachable: true,
      hasLiveBotToken: true,
      httpStatus: 401,
      latencyMs: 65,
      guildCount: 0,
      totalMembersCount: 0,
      onlinePresenceCount: 0,
      guilds: [],
      liveDiscordMessageCount: 0,
      workspaceMessageCount: 9,
      totalMessageCount: 9,
      messageSource: 'workspace_telemetry',
      syncedAt: new Date().toISOString(),
      note: 'Invalid token',
    },
  ];

  const summary = summarizeDiscordActivitySync(entries);
  assert.equal(summary.totalActiveBots, 2);
  assert.equal(summary.connectedBots, 1);
  assert.equal(summary.totalGuildsConnected, 2);
  assert.equal(summary.totalServerPresenceOnline, 68);
  assert.equal(summary.totalServerMembers, 450);
  assert.equal(summary.totalMessagesCount, 51);
});
