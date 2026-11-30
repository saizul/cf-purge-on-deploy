import { describe, expect, it } from 'vitest';
import { buildRequests, chunk, createPlan } from '../src/planner.js';
import { ConfigError } from '../src/errors.js';
import type { PurgeConfig } from '../src/config.js';

const staticCfg: PurgeConfig = { baseUrl: 'https://example.com', presets: [{ type: 'static', dir: 'public' }] };
const files = (n: number): string[] => Array.from({ length: n }, (_, i) => `public/p${i}.css`);

describe('chunk', () => {
  it('splits into batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
  it('rejects invalid sizes', () => {
    expect(() => chunk([1], 0)).toThrow(RangeError);
  });
});

describe('buildRequests', () => {
  it('sends one purge type per request, batched', () => {
    const reqs = buildRequests({ urls: ['u1', 'u2', 'u3'], tags: ['t'], hosts: ['h'], prefixes: ['p'] }, 2, 100);
    expect(reqs).toEqual([{ files: ['u1', 'u2'] }, { files: ['u3'] }, { prefixes: ['p'] }, { tags: ['t'] }, { hosts: ['h'] }]);
  });
});

describe('createPlan', () => {
  it('returns nothing when no files map', () => {
    const plan = createPlan(['src/app.ts'], staticCfg);
    expect(plan.mode).toBe('nothing');
    expect(plan.requests).toEqual([]);
    expect(plan.warnings[0]).toMatch(/matched no rule/);
  });

  it('batches URLs at 100 per request on the free plan', () => {
    const plan = createPlan(files(250), staticCfg);
    expect(plan.mode).toBe('selective');
    expect(plan.requests.map((r) => ('files' in r ? r.files.length : 0))).toEqual([100, 100, 50]);
  });

  it('uses 500 URLs per request on enterprise', () => {
    const plan = createPlan(files(450), staticCfg, { plan: 'enterprise' });
    expect(plan.requests).toHaveLength(1);
    expect(plan.filesPerRequest).toBe(500);
  });

  it('falls back to purge everything above the threshold', () => {
    const plan = createPlan(files(501), staticCfg);
    expect(plan.mode).toBe('everything');
    expect(plan.requests).toEqual([{ purge_everything: true }]);
    expect(plan.reasons[0]).toMatch(/501 URLs is above the threshold of 500/);
  });

  it('respects a configured or overridden threshold, and false disables it', () => {
    expect(createPlan(files(3), { ...staticCfg, purgeEverythingThreshold: 2 }).mode).toBe('everything');
    expect(createPlan(files(3), { ...staticCfg, purgeEverythingThreshold: 2 }, { purgeEverythingThreshold: 10 }).mode).toBe('selective');
    expect(createPlan(files(600), staticCfg, { purgeEverythingThreshold: false }).mode).toBe('selective');
  });

  it('purges everything when a purgeEverything rule matches', () => {
    const cfg: PurgeConfig = { ...staticCfg, rules: [{ match: 'templates/**', purgeEverything: true }] };
    const plan = createPlan(['templates/base.njk', 'public/a.css'], cfg);
    expect(plan.mode).toBe('everything');
    expect(plan.reasons[0]).toMatch(/templates\/base\.njk/);
  });

  it('applies the unmatched policy', () => {
    expect(() => createPlan(['src/a.ts'], { ...staticCfg, unmatched: 'error' })).toThrow(ConfigError);
    expect(createPlan(['src/a.ts'], staticCfg, { unmatched: 'purge-everything' }).mode).toBe('everything');
  });

  it('adds "always" items only when something mapped', () => {
    const cfg: PurgeConfig = { ...staticCfg, always: { urls: ['https://example.com/sitemap.xml'], tags: ['home'] } };
    expect(createPlan(['public/a.css'], cfg).urls).toContain('https://example.com/sitemap.xml');
    expect(createPlan(['public/a.css'], cfg).tags).toEqual(['home']);
    expect(createPlan(['src/a.ts'], cfg).mode).toBe('nothing');
  });

  it('includes extra items and de-duplicates them', () => {
    const plan = createPlan(['public/a.css'], staticCfg, {
      extra: { urls: ['https://EXAMPLE.com/a.css'], tags: ['Blog', 'blog'], hosts: ['Example.com'], prefixes: ['https://example.com/blog'] },
    });
    expect(plan.urls).toEqual(['https://example.com/a.css']);
    expect(plan.tags).toEqual(['Blog']);
    expect(plan.hosts).toEqual(['example.com']);
    expect(plan.prefixes).toEqual(['example.com/blog']);
    expect(plan.requests).toHaveLength(4);
  });

  it('works with only extras and an empty config', () => {
    const plan = createPlan([], { rules: [] }, { extra: { tags: ['x'] } });
    expect(plan.requests).toEqual([{ tags: ['x'] }]);
  });

  it('honours --purge-everything', () => {
    const plan = createPlan([], { rules: [] }, { purgeEverything: true });
    expect(plan.requests).toEqual([{ purge_everything: true }]);
  });

  it('rejects invalid generated items', () => {
    const cfg: PurgeConfig = { rules: [{ match: '**', urls: '/relative/{path}' }] };
    expect(() => createPlan(['a.css'], cfg)).toThrow(/absolute/);
  });
});
