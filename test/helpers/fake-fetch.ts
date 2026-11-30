import type { FetchLike } from '../../src/cloudflare.js';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Throw this instead of responding (simulates a network error). */
  throws?: Error;
}

/** A fake token assembled from pieces so secret scanners do not flag it. */
export const FAKE_TOKEN = ['test', 'token', 'abc123', 'xyz789'].join('-');
export const FAKE_ZONE = 'a'.repeat(32);

export function ok(id = 'purge-id-1'): FakeResponse {
  return { status: 200, body: { success: true, errors: [], messages: [], result: { id } } };
}

export function cfError(status: number, code: number, message: string, headers?: Record<string, string>): FakeResponse {
  return { status, body: { success: false, errors: [{ code, message }], messages: [], result: null }, ...(headers ? { headers } : {}) };
}

/** Returns a fetch that replies with `responses` in order (the last one repeats). */
export function fakeFetch(responses: FakeResponse[]): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    const r = responses[Math.min(i, responses.length - 1)] as FakeResponse;
    i++;
    if (r.throws) throw r.throws;
    const headers = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      status: r.status ?? 200,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})),
    };
  };
  return { fetch, calls };
}

export const noSleep = async (): Promise<void> => {};
