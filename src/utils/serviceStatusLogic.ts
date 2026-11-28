import type { BotConnectivityState, BotHealthStatus, BotPingResult } from '../types';

export const CONNECTIVITY_META: Record<
  BotConnectivityState,
  { label: string; textClass: string }
> = {
  authenticated: {
    label: 'Discord Authenticated',
    textClass: 'text-emerald-700',
  },
  gateway_reachable: {
    label: 'Discord API Reachable',
    textClass: 'text-emerald-700',
  },
  paused: {
    label: 'Paused / Maintenance',
    textClass: 'text-slate-600',
  },
  token_missing: {
    label: 'Awaiting Bot Token',
    textClass: 'text-amber-700',
  },
  token_invalid: {
    label: 'Invalid Token (401)',
    textClass: 'text-rose-700',
  },
  unreachable: {
    label: 'Discord Unreachable',
    textClass: 'text-rose-700',
  },
};

export interface ServiceStatusSummary {
  totalBots: number;
  reachableCount: number;
  authenticatedCount: number;
  attentionCount: number;
  unreachableCount: number;
  avgLatencyMs: number;
  avgUptimePct: number;
  overallState: 'operational' | 'partial' | 'degraded';
}

export function classifyBotPingOutcome(params: {
  hasVaultToken: boolean;
  storeStatus: BotHealthStatus;
  tokenConfiguredFlag: boolean;
  httpStatus: number;
  gatewayUrl?: string;
  verifiedBotTag?: string;
  networkError?: string;
}): {
  connectivity: BotConnectivityState;
  discordApiReachable: boolean;
  message: string;
} {
  if (params.networkError || params.httpStatus === 0) {
    return {
      connectivity: 'unreachable',
      discordApiReachable: false,
      message: params.networkError || 'Unable to reach Discord API v10 within timeout.',
    };
  }

  // Authenticated ping via /api/v10/users/@me
  if (params.hasVaultToken) {
    if (params.httpStatus === 200) {
      if (params.storeStatus === 'maintenance' || params.storeStatus === 'offline') {
        return {
          connectivity: 'paused',
          discordApiReachable: true,
          message: `Token verified (${params.verifiedBotTag ?? 'Discord Bot'}), but tenant is set to ${params.storeStatus}.`,
        };
      }
      return {
        connectivity: 'authenticated',
        discordApiReachable: true,
        message: `Live token authenticated via Discord API v10 as ${params.verifiedBotTag ?? 'Discord Bot'}.`,
      };
    }

    if (params.httpStatus === 401) {
      return {
        connectivity: 'token_invalid',
        discordApiReachable: true,
        message:
          'Discord API v10 rejected the saved bot token (HTTP 401). Rotate token in Discord Setup.',
      };
    }

    return {
      connectivity: 'unreachable',
      discordApiReachable: false,
      message: `Discord API returned HTTP ${params.httpStatus} during bot verification.`,
    };
  }

  // Public gateway probe via /api/v10/gateway (when no live token has been saved in server vault yet)
  if (params.httpStatus >= 200 && params.httpStatus < 300) {
    const gw = params.gatewayUrl || 'wss://gateway.discord.gg';
    if (params.storeStatus === 'maintenance' || params.storeStatus === 'offline') {
      return {
        connectivity: 'paused',
        discordApiReachable: true,
        message: `Discord Gateway (${gw}) reachable · Tenant currently in ${params.storeStatus}.`,
      };
    }
    if (!params.tokenConfiguredFlag || params.storeStatus === 'degraded') {
      return {
        connectivity: 'token_missing',
        discordApiReachable: true,
        message: `Discord Gateway (${gw}) reachable · Save bot token in Discord Setup to authenticate.`,
      };
    }
    return {
      connectivity: 'gateway_reachable',
      discordApiReachable: true,
      message: `Discord Gateway (${gw}) reachable · Save live token in Discord Setup for @me auth.`,
    };
  }

  return {
    connectivity: 'unreachable',
    discordApiReachable: false,
    message: `Discord Gateway returned HTTP ${params.httpStatus}.`,
  };
}

export function summarizeServiceStatus(results: BotPingResult[]): ServiceStatusSummary {
  const totalBots = results.length;
  if (totalBots === 0) {
    return {
      totalBots: 0,
      reachableCount: 0,
      authenticatedCount: 0,
      attentionCount: 0,
      unreachableCount: 0,
      avgLatencyMs: 0,
      avgUptimePct: 0,
      overallState: 'operational',
    };
  }

  let reachableCount = 0;
  let authenticatedCount = 0;
  let attentionCount = 0;
  let unreachableCount = 0;
  let latencySum = 0;
  let latencySamples = 0;
  let uptimeSum = 0;

  for (const r of results) {
    uptimeSum += r.uptimePct;
    if (r.discordApiReachable) reachableCount += 1;
    if (r.connectivity === 'authenticated') authenticatedCount += 1;
    if (
      r.connectivity === 'token_missing' ||
      r.connectivity === 'token_invalid' ||
      r.connectivity === 'paused'
    ) {
      attentionCount += 1;
    }
    if (r.connectivity === 'unreachable') unreachableCount += 1;
    if (r.latencyMs > 0) {
      latencySum += r.latencyMs;
      latencySamples += 1;
    }
  }

  const avgLatencyMs = latencySamples > 0 ? Math.round(latencySum / latencySamples) : 0;
  const avgUptimePct = Math.round((uptimeSum / totalBots) * 100) / 100;

  const overallState: ServiceStatusSummary['overallState'] =
    unreachableCount > 0
      ? 'degraded'
      : attentionCount > 0
        ? 'partial'
        : 'operational';

  return {
    totalBots,
    reachableCount,
    authenticatedCount,
    attentionCount,
    unreachableCount,
    avgLatencyMs,
    avgUptimePct,
    overallState,
  };
}

export function formatUptimeDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (days > 0) {
    return `${days}d ${String(hours).padStart(2, '0')}h`;
  }
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${seconds}s`;
}
