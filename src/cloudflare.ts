import { CloudflareApiError, ConfigError, type CloudflareErrorDetail } from './errors.js';
import type { PurgeRequestBody } from './planner.js';
import { redact } from './redact.js';
import { VERSION } from './version.js';

/** Base URL of the Cloudflare v4 API. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/** Error code Cloudflare documents for "rate limit reached" on purge requests. */
export const RATE_LIMIT_ERROR_CODE = 1134;

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface CloudflareClientOptions {
  /** API token with the Zone > Cache Purge permission. */
  apiToken: string;
  /** Zone ID (32 hex characters, shown on the zone overview page). */
  zoneId: string;
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Defaults to https://api.cloudflare.com/client/v4. */
  apiBase?: string;
  /** Retries after the first attempt for 429, 5xx and network errors. Default 5. */
  maxRetries?: number;
  /** First backoff delay. Doubles each retry, with jitter. Default 1000 ms. */
  minDelayMs?: number;
  /** Upper bound for one backoff delay (also caps Retry-After). Default 60000 ms. */
  maxDelayMs?: number;
  /** Per-attempt timeout. Default 30000 ms. */
  timeoutMs?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected for tests; returns a number in [0, 1). */
  random?: () => number;
  /** Called before each retry. */
  onRetry?: (info: { attempt: number; delayMs: number; reason: string }) => void;
}

export interface PurgeResult {
  /** The id Cloudflare returns in `result.id`. */
  id: string | undefined;
  attempts: number;
}

interface CloudflareEnvelope {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: { id?: string } | null;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Parses a Retry-After header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.ceil(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return undefined;
}

/** Computes an exponential backoff delay with full jitter between 50% and 100%. */
export function backoffDelay(attempt: number, minDelayMs: number, maxDelayMs: number, random: () => number): number {
  const exp = Math.min(maxDelayMs, minDelayMs * 2 ** (attempt - 1));
  return Math.round(exp / 2 + (exp / 2) * random());
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** Minimal client for the Cloudflare purge_cache endpoint. */
export class CloudflareClient {
  readonly zoneId: string;
  readonly #token: string;
  readonly #fetch: FetchLike;
  readonly #apiBase: string;
  readonly #maxRetries: number;
  readonly #minDelayMs: number;
  readonly #maxDelayMs: number;
  readonly #timeoutMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;
  readonly #onRetry: CloudflareClientOptions['onRetry'];

  constructor(options: CloudflareClientOptions) {
    if (!options.apiToken || !options.apiToken.trim()) {
      throw new ConfigError('A Cloudflare API token is required. Set CF_API_TOKEN to a token with the Zone > Cache Purge permission.');
    }
    if (!options.zoneId || !/^[A-Za-z0-9]{1,32}$/.test(options.zoneId.trim())) {
      throw new ConfigError('A valid Cloudflare zone ID is required. Set CF_ZONE_ID (32 characters, found on the zone overview page).');
    }
    const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!fetchImpl) throw new ConfigError('No fetch implementation available. Use Node.js 20 or newer.');
    this.zoneId = options.zoneId.trim();
    this.#token = options.apiToken.trim();
    this.#fetch = fetchImpl;
    this.#apiBase = (options.apiBase ?? CLOUDFLARE_API_BASE).replace(/\/+$/, '');
    this.#maxRetries = options.maxRetries ?? 5;
    this.#minDelayMs = options.minDelayMs ?? 1000;
    this.#maxDelayMs = options.maxDelayMs ?? 60_000;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;
    this.#onRetry = options.onRetry;
  }

  /** Never reveal the token when the client is logged or inspected. */
  toJSON(): Record<string, string> {
    return { zoneId: this.zoneId, apiToken: '[REDACTED]' };
  }

  get endpoint(): string {
    return `${this.#apiBase}/zones/${encodeURIComponent(this.zoneId)}/purge_cache`;
  }

  #clean(text: string): string {
    return redact(text, [this.#token]);
  }

  /** Sends one purge request, retrying 429, 5xx and network errors with backoff. */
  async purge(body: PurgeRequestBody): Promise<PurgeResult> {
    const payload = JSON.stringify(body);
    let attempt = 0;
    for (;;) {
      attempt++;
      let status: number | undefined;
      let retryAfterMs: number | undefined;
      let reason: string;
      let errors: CloudflareErrorDetail[] = [];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
      try {
        const response = await this.#fetch(this.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.#token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': `cf-purge-on-deploy/${VERSION}`,
          },
          body: payload,
          signal: controller.signal,
        });
        status = response.status;
        const text = await response.text();
        let envelope: CloudflareEnvelope | undefined;
        try {
          envelope = text ? (JSON.parse(text) as CloudflareEnvelope) : undefined;
        } catch {
          envelope = undefined;
        }
        errors = (envelope?.errors ?? []).map((e) => ({ code: Number(e.code ?? 0), message: this.#clean(String(e.message ?? '')) }));
        if (status >= 200 && status < 300 && envelope?.success === true) {
          return { id: envelope.result?.id ?? undefined, attempts: attempt };
        }
        const rateLimited = status === 429 || errors.some((e) => e.code === RATE_LIMIT_ERROR_CODE);
        const summary = errors.length > 0 ? errors.map((e) => `${e.code}: ${e.message}`).join('; ') : envelope ? 'success was false' : 'response was not JSON';
        reason = `HTTP ${status} (${summary})`;
        if (!(isRetryableStatus(status) || rateLimited)) {
          throw new CloudflareApiError(`Cloudflare rejected the purge request: ${reason}${hint(status, errors)}`, { status, errors, attempts: attempt });
        }
        retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
      } catch (err) {
        if (err instanceof CloudflareApiError) throw err;
        const message = err instanceof Error ? (err.name === 'AbortError' ? `timed out after ${this.#timeoutMs} ms` : err.message) : String(err);
        reason = `network error: ${this.#clean(message)}`;
      } finally {
        clearTimeout(timer);
      }
      if (attempt > this.#maxRetries) {
        throw new CloudflareApiError(`Purge request failed after ${attempt} attempt(s): ${reason}`, { ...(status === undefined ? {} : { status }), errors, attempts: attempt });
      }
      const backoff = backoffDelay(attempt, this.#minDelayMs, this.#maxDelayMs, this.#random);
      const delayMs = Math.min(this.#maxDelayMs, Math.max(backoff, retryAfterMs ?? 0));
      this.#onRetry?.({ attempt, delayMs, reason });
      await this.#sleep(delayMs);
    }
  }
}

function hint(status: number, errors: CloudflareErrorDetail[]): string {
  if (status === 401 || status === 403 || errors.some((e) => e.code === 10000)) {
    return '. Check that CF_API_TOKEN is valid and has the Zone > Cache Purge permission for this zone.';
  }
  if (errors.some((e) => e.code === 1092)) return '. purge_everything must be the only field in a request.';
  if (status === 404 || errors.some((e) => e.code === 7003)) return '. Check CF_ZONE_ID.';
  return '';
}
