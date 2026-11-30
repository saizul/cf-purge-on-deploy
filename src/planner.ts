import type { PurgeConfig } from './config.js';
import { ConfigError } from './errors.js';
import { DEFAULT_PURGE_EVERYTHING_THRESHOLD, PLAN_LIMITS, type CloudflarePlan } from './limits.js';
import { mapFiles, type FileMapping } from './mapper.js';
import { normalizeHost, normalizePrefix, normalizeTag, normalizeUrl, unique } from './normalize.js';

/** One request body for `POST /zones/{zone_id}/purge_cache`. Each request carries one purge type. */
export type PurgeRequestBody =
  | { files: string[] }
  | { tags: string[] }
  | { hosts: string[] }
  | { prefixes: string[] }
  | { purge_everything: true };

export interface PlanOptions {
  /** Overrides `config.plan`. */
  plan?: CloudflarePlan;
  /** Overrides `config.purgeEverythingThreshold`. */
  purgeEverythingThreshold?: number | false;
  /** Force purge everything. */
  purgeEverything?: boolean;
  /** Extra items to purge regardless of the changed files. */
  extra?: { urls?: string[]; tags?: string[]; hosts?: string[]; prefixes?: string[] };
  /** Overrides `config.unmatched`. */
  unmatched?: PurgeConfig['unmatched'];
}

export interface PurgePlan {
  mode: 'nothing' | 'selective' | 'everything';
  /** Why the plan purges everything (empty unless mode is `everything`). */
  reasons: string[];
  files: FileMapping[];
  urls: string[];
  tags: string[];
  hosts: string[];
  prefixes: string[];
  requests: PurgeRequestBody[];
  plan: CloudflarePlan;
  filesPerRequest: number;
  warnings: string[];
}

/** Splits a list into chunks of at most `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('chunk size must be a positive integer');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Builds the request bodies for a selective purge. */
export function buildRequests(
  items: { urls: string[]; tags: string[]; hosts: string[]; prefixes: string[] },
  filesPerRequest: number,
  itemsPerRequest: number,
): PurgeRequestBody[] {
  return [
    ...chunk(items.urls, filesPerRequest).map((files) => ({ files })),
    ...chunk(items.prefixes, itemsPerRequest).map((prefixes) => ({ prefixes })),
    ...chunk(items.tags, itemsPerRequest).map((tags) => ({ tags })),
    ...chunk(items.hosts, itemsPerRequest).map((hosts) => ({ hosts })),
  ];
}

/**
 * Maps changed files to a purge plan: which URLs, tags, hosts and prefixes to
 * purge, how they are batched, and whether to fall back to purge everything.
 */
export function createPlan(changedFiles: readonly string[], config: PurgeConfig, options: PlanOptions = {}): PurgePlan {
  const plan = options.plan ?? config.plan ?? 'free';
  const limits = PLAN_LIMITS[plan];
  const threshold = options.purgeEverythingThreshold !== undefined
    ? options.purgeEverythingThreshold
    : (config.purgeEverythingThreshold ?? DEFAULT_PURGE_EVERYTHING_THRESHOLD);
  const unmatchedPolicy = options.unmatched ?? config.unmatched ?? 'ignore';

  const files = mapFiles(changedFiles, config);
  const warnings: string[] = [];
  const reasons: string[] = [];

  const unmatched = files.filter((f) => f.status === 'unmatched').map((f) => f.file);
  if (unmatched.length > 0) {
    if (unmatchedPolicy === 'error') {
      throw new ConfigError(`${unmatched.length} changed file(s) matched no rule: ${unmatched.slice(0, 5).join(', ')}${unmatched.length > 5 ? ', ...' : ''}`);
    }
    if (unmatchedPolicy === 'purge-everything') {
      reasons.push(`${unmatched.length} changed file(s) matched no rule and "unmatched" is "purge-everything"`);
    } else {
      warnings.push(`${unmatched.length} changed file(s) matched no rule and were skipped`);
    }
  }

  const triggered = files.filter((f) => f.purgeEverything).map((f) => f.file);
  if (triggered.length > 0) {
    reasons.push(`a purgeEverything rule matched ${triggered.slice(0, 3).join(', ')}${triggered.length > 3 ? ` and ${triggered.length - 3} more` : ''}`);
  }
  if (options.purgeEverything) reasons.push('--purge-everything was given');

  const mapped = files.filter((f) => f.status === 'matched');
  const always = mapped.length > 0 ? config.always ?? {} : {};
  const extra = options.extra ?? {};

  const urls = unique([...mapped.flatMap((f) => f.urls), ...(always.urls ?? []), ...(extra.urls ?? [])].map(normalizeUrl));
  const tags = unique([...mapped.flatMap((f) => f.tags), ...(always.tags ?? []), ...(extra.tags ?? [])].map(normalizeTag), (t) => t.toLowerCase());
  const hosts = unique([...mapped.flatMap((f) => f.hosts), ...(always.hosts ?? []), ...(extra.hosts ?? [])].map(normalizeHost));
  const prefixes = unique([...mapped.flatMap((f) => f.prefixes), ...(always.prefixes ?? []), ...(extra.prefixes ?? [])].map(normalizePrefix));

  if (threshold !== false && urls.length > threshold) {
    reasons.push(`${urls.length} URLs is above the threshold of ${threshold}`);
  }

  const base = { files, urls, tags, hosts, prefixes, plan, filesPerRequest: limits.filesPerRequest, warnings };
  if (reasons.length > 0) {
    return { ...base, mode: 'everything', reasons, requests: [{ purge_everything: true }] };
  }
  const requests = buildRequests({ urls, tags, hosts, prefixes }, limits.filesPerRequest, limits.itemsPerRequest);
  return { ...base, mode: requests.length > 0 ? 'selective' : 'nothing', reasons, requests };
}
