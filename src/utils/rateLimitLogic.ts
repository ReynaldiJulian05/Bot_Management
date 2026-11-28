export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface SlidingWindowLimiterOptions {
  maxRequests: number;
  windowMs: number;
  maxTrackedKeys?: number;
}

/**
 * Pure, deterministic sliding-window rate limiter suitable for protecting
 * authentication, AI, and webhook endpoints against brute-force and abuse.
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxTrackedKeys: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: SlidingWindowLimiterOptions) {
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests));
    this.windowMs = Math.max(1000, Math.floor(options.windowMs));
    this.maxTrackedKeys = Math.max(100, Math.floor(options.maxTrackedKeys ?? 5000));
  }

  public check(key: string, nowMs: number = Date.now()): RateLimitDecision {
    const cleanKey = key.trim().toLowerCase() || 'anonymous';
    const cutoff = nowMs - this.windowMs;

    const existing = this.buckets.get(cleanKey) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(cleanKey, active);
      const oldestActive = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldestActive + this.windowMs - nowMs);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(nowMs);
    this.buckets.set(cleanKey, active);

    // Evict stale entries if memory map grows past cap
    if (this.buckets.size > this.maxTrackedKeys) {
      for (const [k, timestamps] of this.buckets.entries()) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.buckets.delete(k);
        } else {
          this.buckets.set(k, fresh);
        }
        if (this.buckets.size <= this.maxTrackedKeys) break;
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0,
    };
  }

  public reset(key?: string): void {
    if (typeof key === 'string') {
      this.buckets.delete(key.trim().toLowerCase());
    } else {
      this.buckets.clear();
    }
  }
}

const VALID_STORE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;
const VALID_DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,120}$/;

export function isValidStoreId(raw: unknown): raw is string {
  return typeof raw === 'string' && VALID_STORE_ID_PATTERN.test(raw.trim());
}

export function isValidDriveItemId(raw: unknown): raw is string {
  return typeof raw === 'string' && VALID_DRIVE_ID_PATTERN.test(raw.trim());
}

/**
 * Sanitizes an archive filename so path traversal (`..`, slashes, leading dots,
 * control chars) is strictly impossible and enforces a bounded `.json` filename.
 */
export function sanitizeArchiveFileName(raw: string): string {
  const base = raw
    .replace(/[\\/]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 140);

  if (!base || base === '.json') {
    return `archive_${Date.now()}.json`;
  }
  return base.toLowerCase().endsWith('.json') ? base : `${base}.json`;
}

/**
 * Checks whether an authenticated account may archive a record into the given
 * Drive category and storeId. Owners have full access; Store Users may only
 * write `Logs` and `UserData` records for stores assigned to them.
 */
export function canAccountSyncDriveRecord(params: {
  role: 'owner' | 'user';
  status: 'active' | 'suspended';
  assignedStoreIds: string[];
  rootCategory: string;
  storeId: string;
}): { allowed: boolean; reason?: string } {
  if (params.status !== 'active') {
    return { allowed: false, reason: 'Account is suspended.' };
  }
  if (params.role === 'owner') {
    return { allowed: true };
  }

  const allowedUserCategories = new Set(['Logs', 'UserData']);
  if (!allowedUserCategories.has(params.rootCategory)) {
    return {
      allowed: false,
      reason: 'Only the Owner/Admin can write to Accounts, Backups, or AppStorage folders.',
    };
  }

  if (!isValidStoreId(params.storeId)) {
    return { allowed: false, reason: 'Invalid store identifier.' };
  }

  const canAccessStore =
    params.assignedStoreIds.includes('*') || params.assignedStoreIds.includes(params.storeId);
  if (!canAccessStore) {
    return {
      allowed: false,
      reason: 'You do not have permission to archive records for this store.',
    };
  }

  return { allowed: true };
}
