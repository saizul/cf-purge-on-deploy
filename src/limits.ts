/**
 * Cloudflare purge limits, from
 * https://developers.cloudflare.com/cache/how-to/purge-cache/#availability-and-limits
 * (checked 2026-11-30). Limits are per request; rate limits are per account.
 */

export type CloudflarePlan = 'free' | 'pro' | 'business' | 'enterprise';

export const PLANS: readonly CloudflarePlan[] = ['free', 'pro', 'business', 'enterprise'];

export interface PlanLimits {
  /** Maximum URLs in one `files` purge request. */
  filesPerRequest: number;
  /** Maximum tags, hosts or prefixes in one request. */
  itemsPerRequest: number;
  /** Rate limit for tag, host, prefix and purge-everything requests, as documented. */
  bulkRateLimit: string;
  /** Rate limit for single-file purges, as documented. */
  urlRateLimit: string;
}

export const PLAN_LIMITS: Record<CloudflarePlan, PlanLimits> = {
  free: { filesPerRequest: 100, itemsPerRequest: 100, bulkRateLimit: '5 requests/minute, bucket 25', urlRateLimit: '800 URLs/second' },
  pro: { filesPerRequest: 100, itemsPerRequest: 100, bulkRateLimit: '5 requests/second, bucket 25', urlRateLimit: '1500 URLs/second' },
  business: { filesPerRequest: 100, itemsPerRequest: 100, bulkRateLimit: '10 requests/second, bucket 50', urlRateLimit: '1500 URLs/second' },
  enterprise: { filesPerRequest: 500, itemsPerRequest: 100, bulkRateLimit: '50 requests/second, bucket 500', urlRateLimit: '3000 URLs/second' },
};

/** A cache-tag in a purge API call can be at most this many characters. */
export const MAX_TAG_LENGTH = 1024;

/** A prefix may contain at most this many `/` path separators. */
export const MAX_PREFIX_SEPARATORS = 31;

/** Default number of URLs above which the tool purges everything instead. */
export const DEFAULT_PURGE_EVERYTHING_THRESHOLD = 500;

export function isPlan(value: string): value is CloudflarePlan {
  return (PLANS as readonly string[]).includes(value);
}
