import test from 'node:test';
import assert from 'node:assert/strict';
import type { BotPingResult } from '../types';
import {
  classifyBotPingOutcome,
  formatUptimeDuration,
  summarizeServiceStatus,
} from './serviceStatusLogic';

test('classifyBotPingOutcome handles live authenticated, gateway reachable, invalid token, paused, and unreachable states', () => {
  const authOk = classifyBotPingOutcome({
    hasVaultToken: true,
    storeStatus: 'online',
    tokenConfiguredFlag: true,
    httpStatus: 200,
    verifiedBotTag: 'NusantaraAndroidBot#4012',
  });
  assert.equal(authOk.connectivity, 'authenticated');
  assert.equal(authOk.discordApiReachable, true);

  const invalidToken = classifyBotPingOutcome({
    hasVaultToken: true,
    storeStatus: 'online',
    tokenConfiguredFlag: true,
    httpStatus: 401,
  });
  assert.equal(invalidToken.connectivity, 'token_invalid');
  assert.equal(invalidToken.discordApiReachable, true);

  const gatewayOk = classifyBotPingOutcome({
    hasVaultToken: false,
    storeStatus: 'online',
    tokenConfiguredFlag: true,
    httpStatus: 200,
    gatewayUrl: 'wss://gateway.discord.gg',
  });
  assert.equal(gatewayOk.connectivity, 'gateway_reachable');
  assert.equal(gatewayOk.discordApiReachable, true);

  const missingToken = classifyBotPingOutcome({
    hasVaultToken: false,
    storeStatus: 'degraded',
    tokenConfiguredFlag: false,
    httpStatus: 200,
  });
  assert.equal(missingToken.connectivity, 'token_missing');

  const pausedMaint = classifyBotPingOutcome({
    hasVaultToken: false,
    storeStatus: 'maintenance',
    tokenConfiguredFlag: true,
    httpStatus: 200,
  });
  assert.equal(pausedMaint.connectivity, 'paused');

  const netErr = classifyBotPingOutcome({
    hasVaultToken: false,
    storeStatus: 'online',
    tokenConfiguredFlag: true,
    httpStatus: 0,
    networkError: 'Request timed out',
  });
  assert.equal(netErr.connectivity, 'unreachable');
  assert.equal(netErr.discordApiReachable, false);
});

test('summarizeServiceStatus aggregates latency, uptime, and overall fleet state accurately', () => {
  const sample: BotPingResult[] = [
    {
      storeId: 'bot1',
      storeName: 'Nusantara Android Center',
      botHandle: 'NusantaraAndroidBot#4012',
      connectivity: 'authenticated',
      discordApiReachable: true,
      httpStatus: 200,
      latencyMs: 120,
      uptimePct: 99.94,
      checkedAt: '2026-11-27T12:00:00Z',
      message: 'OK',
    },
    {
      storeId: 'bot2',
      storeName: 'Kilat Pulsa & PPOB',
      botHandle: 'KilatPulsaBot#7721',
      connectivity: 'gateway_reachable',
      discordApiReachable: true,
      httpStatus: 200,
      latencyMs: 180,
      uptimePct: 99.98,
      checkedAt: '2026-11-27T12:00:00Z',
      message: 'OK',
    },
    {
      storeId: 'bot3',
      storeName: 'Apex Rank Boost Studio',
      botHandle: 'ApexBoostDesk#9910',
      connectivity: 'token_missing',
      discordApiReachable: true,
      httpStatus: 200,
      latencyMs: 150,
      uptimePct: 97.4,
      checkedAt: '2026-11-27T12:00:00Z',
      message: 'Token missing',
    },
  ];

  const summary = summarizeServiceStatus(sample);
  assert.equal(summary.totalBots, 3);
  assert.equal(summary.reachableCount, 3);
  assert.equal(summary.authenticatedCount, 1);
  assert.equal(summary.attentionCount, 1);
  assert.equal(summary.unreachableCount, 0);
  assert.equal(summary.avgLatencyMs, 150);
  assert.equal(summary.overallState, 'partial');
});

test('formatUptimeDuration formats seconds, minutes, hours, and days cleanly', () => {
  assert.equal(formatUptimeDuration(42), '42s');
  assert.equal(formatUptimeDuration(125), '2m 05s');
  assert.equal(formatUptimeDuration(3720), '1h 02m');
  assert.equal(formatUptimeDuration(93600), '1d 02h');
});
