import { describe, expect, it, vi } from 'vitest';
import { describeRequest, executePlan, PartialPurgeError } from '../src/run.js';
import { createPlan } from '../src/planner.js';
import { CloudflareApiError } from '../src/errors.js';

const plan = createPlan(
  Array.from({ length: 150 }, (_, i) => `p${i}.css`),
  { baseUrl: 'https://example.com', rules: [{ match: '**' }] },
);

describe('executePlan', () => {
  it('sends nothing in dry-run mode (the default)', async () => {
    const purge = vi.fn();
    await expect(executePlan(plan, { purge })).resolves.toEqual({ dryRun: true, completed: [] });
    expect(purge).not.toHaveBeenCalled();
  });

  it('sends each request in order', async () => {
    const purge = vi.fn(async () => ({ id: 'x', attempts: 1 }));
    const onRequest = vi.fn();
    const result = await executePlan(plan, { purge }, { dryRun: false, onRequest });
    expect(purge).toHaveBeenCalledTimes(2);
    expect(result.completed).toHaveLength(2);
    expect(onRequest).toHaveBeenNthCalledWith(2, 1, 2, plan.requests[1]);
  });

  it('reports partial failures with the completed requests', async () => {
    const purge = vi.fn()
      .mockResolvedValueOnce({ id: 'first', attempts: 1 })
      .mockRejectedValueOnce(new CloudflareApiError('boom', { status: 500, attempts: 6 }));
    const err = (await executePlan(plan, { purge }, { dryRun: false }).catch((e: unknown) => e)) as PartialPurgeError;
    expect(err).toBeInstanceOf(PartialPurgeError);
    expect(err.failedIndex).toBe(1);
    expect(err.completed.map((c) => c.id)).toEqual(['first']);
    expect(err.message).toMatch(/Request 2 of 2 failed \(1 succeeded before it\)/);
  });

  it('requires a client for real runs', async () => {
    await expect(executePlan(plan, undefined, { dryRun: false })).rejects.toThrow(/needs a client/);
  });

  it('describes requests', () => {
    expect(describeRequest({ files: ['a', 'b'] })).toBe('files: 2 URL(s)');
    expect(describeRequest({ purge_everything: true })).toBe('purge everything');
    expect(describeRequest({ tags: ['a'] })).toBe('tags: 1');
    expect(describeRequest({ hosts: ['a'] })).toBe('hosts: 1');
    expect(describeRequest({ prefixes: ['a'] })).toBe('prefixes: 1');
  });
});
