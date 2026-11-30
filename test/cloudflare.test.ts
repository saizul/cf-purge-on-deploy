import { describe, expect, it, vi } from 'vitest';
import { backoffDelay, CloudflareClient, parseRetryAfter } from '../src/cloudflare.js';
import { CloudflareApiError, ConfigError } from '../src/errors.js';
import { cfError, FAKE_TOKEN, FAKE_ZONE, fakeFetch, noSleep, ok } from './helpers/fake-fetch.js';

function client(responses: Parameters<typeof fakeFetch>[0], extra: Partial<ConstructorParameters<typeof CloudflareClient>[0]> = {}) {
  const f = fakeFetch(responses);
  const sleep = vi.fn((_ms: number) => noSleep());
  const c = new CloudflareClient({ apiToken: FAKE_TOKEN, zoneId: FAKE_ZONE, fetch: f.fetch, sleep, random: () => 0.5, ...extra });
  return { c, calls: f.calls, sleep };
}

describe('CloudflareClient', () => {
  it('POSTs to /zones/{zone_id}/purge_cache with a bearer token and JSON body', async () => {
    const { c, calls } = client([ok('abc')]);
    const result = await c.purge({ files: ['https://example.com/a.css'] });
    expect(result).toEqual({ id: 'abc', attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://api.cloudflare.com/client/v4/zones/${FAKE_ZONE}/purge_cache`);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(calls[0]?.headers['Content-Type']).toBe('application/json');
    expect(calls[0]?.body).toEqual({ files: ['https://example.com/a.css'] });
  });

  it('sends purge_everything on its own', async () => {
    const { c, calls } = client([ok()]);
    await c.purge({ purge_everything: true });
    expect(calls[0]?.body).toEqual({ purge_everything: true });
  });

  it('honours a custom API base', async () => {
    const { c, calls } = client([ok()], { apiBase: 'http://127.0.0.1:9999/client/v4/' });
    await c.purge({ tags: ['a'] });
    expect(calls[0]?.url).toBe(`http://127.0.0.1:9999/client/v4/zones/${FAKE_ZONE}/purge_cache`);
  });

  it('retries 429 using Retry-After', async () => {
    const { c, calls, sleep } = client([cfError(429, 1134, 'rate limited', { 'Retry-After': '7' }), ok()]);
    const r = await c.purge({ hosts: ['example.com'] });
    expect(r.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it('retries 5xx with exponential backoff', async () => {
    const onRetry = vi.fn();
    const { c, sleep } = client([{ status: 502, body: 'bad gateway' }, { status: 503, body: {} }, ok()], { minDelayMs: 100, onRetry });
    await c.purge({ files: ['https://example.com/'] });
    expect(sleep.mock.calls.map((x) => x[0])).toEqual([75, 150]);
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry.mock.calls[0]?.[0].reason).toMatch(/HTTP 502 \(response was not JSON\)/);
  });

  it('retries a rate-limit error code even with a non-429 status', async () => {
    const { c, calls } = client([cfError(400, 1134, 'Rate limit reached'), ok()]);
    await c.purge({ prefixes: ['example.com/a'] });
    expect(calls).toHaveLength(2);
  });

  it('retries network errors and timeouts', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const { c, calls } = client([{ throws: new Error('ECONNRESET') }, { throws: abort }, ok()]);
    await expect(c.purge({ tags: ['a'] })).resolves.toMatchObject({ attempts: 3 });
    expect(calls).toHaveLength(3);
  });

  it('gives up after maxRetries', async () => {
    const { c, calls } = client([{ status: 500, body: {} }], { maxRetries: 2 });
    const err = await c.purge({ tags: ['a'] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareApiError);
    expect((err as CloudflareApiError).attempts).toBe(3);
    expect((err as CloudflareApiError).status).toBe(500);
    expect(calls).toHaveLength(3);
  });

  it('does not retry 4xx errors and adds a hint for auth failures', async () => {
    const { c, calls } = client([cfError(403, 10000, 'Authentication error')]);
    const err = (await c.purge({ tags: ['a'] }).catch((e: unknown) => e)) as CloudflareApiError;
    expect(calls).toHaveLength(1);
    expect(err.message).toMatch(/Cache Purge permission/);
    expect(err.errors).toEqual([{ code: 10000, message: 'Authentication error' }]);
  });

  it('explains error 1092 (purge_everything combined with other fields)', async () => {
    const { c } = client([cfError(400, 1092, 'Invalid request')]);
    await expect(c.purge({ purge_everything: true })).rejects.toThrow(/must be the only field/);
  });

  it('treats a 200 with success: false as an error', async () => {
    const { c } = client([{ status: 200, body: { success: false, errors: [{ code: 1, message: 'nope' }] } }]);
    await expect(c.purge({ tags: ['a'] })).rejects.toThrow(/1: nope/);
  });

  it('never leaks the token in error messages', async () => {
    const { c } = client([cfError(400, 9999, `bad token ${FAKE_TOKEN}`)]);
    const err = (await c.purge({ tags: ['a'] }).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(FAKE_TOKEN);
    expect(err.message).toContain('[REDACTED]');
    expect(JSON.stringify(c)).not.toContain(FAKE_TOKEN);
  });

  it('requires a token and a valid zone id', () => {
    expect(() => new CloudflareClient({ apiToken: '', zoneId: FAKE_ZONE })).toThrow(ConfigError);
    expect(() => new CloudflareClient({ apiToken: FAKE_TOKEN, zoneId: 'not/valid' })).toThrow(/zone ID/);
    expect(() => new CloudflareClient({ apiToken: FAKE_TOKEN, zoneId: 'b'.repeat(33) })).toThrow(/zone ID/);
  });
});

describe('retry helpers', () => {
  it('parses Retry-After seconds and dates', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('1.2')).toBe(1200);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });

  it('computes capped exponential backoff with jitter', () => {
    expect(backoffDelay(1, 1000, 60_000, () => 0)).toBe(500);
    expect(backoffDelay(1, 1000, 60_000, () => 0.9)).toBe(950);
    expect(backoffDelay(3, 1000, 60_000, () => 1)).toBe(4000);
    expect(backoffDelay(20, 1000, 60_000, () => 1)).toBe(60_000);
  });
});
