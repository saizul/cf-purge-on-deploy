import { ConfigError } from './errors.js';
import { MAX_PREFIX_SEPARATORS, MAX_TAG_LENGTH } from './limits.js';
import { encodeUrlPath } from './template.js';

/**
 * Validates and normalizes a URL for a single-file purge: absolute http(s),
 * UTF-8 percent-encoded path, lowercase host, no wildcards.
 */
export function normalizeUrl(input: string): string {
  const value = input.trim();
  if (!/^https?:\/\//i.test(value)) {
    throw new ConfigError(`URL must be absolute and start with http:// or https://: ${value}`);
  }
  if (value.includes('*')) {
    throw new ConfigError(`Wildcards are not supported when purging by URL: ${value}. Use a prefix, host or tag instead.`);
  }
  let url: URL;
  try {
    url = new URL(encodeUrlPath(value));
  } catch {
    throw new ConfigError(`Invalid URL: ${value}`);
  }
  url.hash = '';
  return url.href;
}

/** Validates a hostname. Accepts a full URL and keeps only its hostname. */
export function normalizeHost(input: string): string {
  let value = input.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      throw new ConfigError(`Invalid host: ${input}`);
    }
  }
  value = value.toLowerCase().replace(/\.$/, '');
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(value)) {
    throw new ConfigError(`Invalid host "${input}". Use a bare hostname such as www.example.com`);
  }
  return value;
}

/**
 * Validates a prefix: hostname plus optional path, no scheme, query string or
 * fragment, at most 31 path separators. A leading scheme is removed.
 */
export function normalizePrefix(input: string): string {
  let value = input.trim().replace(/^https?:\/\//i, '');
  if (/[?#]/.test(value)) {
    throw new ConfigError(`Prefix "${input}" must not contain a query string or fragment`);
  }
  if (value.includes('*')) {
    throw new ConfigError(`Prefix "${input}" must not contain wildcards; a prefix already matches everything below it`);
  }
  const slash = value.indexOf('/');
  const host = slash === -1 ? value : value.slice(0, slash);
  const path = slash === -1 ? '' : value.slice(slash);
  const normalizedHost = normalizeHost(host);
  value = normalizedHost + encodeUrlPath(`https://${normalizedHost}${path}`).slice(`https://${normalizedHost}`.length);
  const separators = (value.match(/\//g) ?? []).length;
  if (separators > MAX_PREFIX_SEPARATORS) {
    throw new ConfigError(`Prefix "${input}" has ${separators} path separators; Cloudflare allows at most ${MAX_PREFIX_SEPARATORS}`);
  }
  return value;
}

/** Validates a cache-tag: printable ASCII, no spaces, 1 to 1024 characters. */
export function normalizeTag(input: string): string {
  const value = input.trim();
  if (value.length === 0) throw new ConfigError('Cache tag must not be empty');
  if (value.length > MAX_TAG_LENGTH) {
    throw new ConfigError(`Cache tag is ${value.length} characters; Cloudflare allows at most ${MAX_TAG_LENGTH} in a purge call`);
  }
  if (!/^[\x21-\x7e]+$/.test(value)) {
    throw new ConfigError(`Cache tag "${value}" must use printable ASCII characters without spaces`);
  }
  if (value.includes(',')) throw new ConfigError(`Cache tag "${value}" must not contain commas`);
  return value;
}

/** De-duplicates while keeping first-seen order. `key` decides equality. */
export function unique(values: Iterable<string>, key: (v: string) => string = (v) => v): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const k = key(v);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}
