import type { CloudflareClient } from './cloudflare.js';
import { CloudflareApiError } from './errors.js';
import type { PurgePlan, PurgeRequestBody } from './planner.js';

export interface RequestOutcome {
  request: PurgeRequestBody;
  id: string | undefined;
  attempts: number;
}

export interface ExecuteResult {
  dryRun: boolean;
  completed: RequestOutcome[];
}

/** A request failed part-way through; `completed` lists the requests that already succeeded. */
export class PartialPurgeError extends CloudflareApiError {
  readonly completed: RequestOutcome[];
  readonly failedIndex: number;

  constructor(cause: CloudflareApiError, completed: RequestOutcome[], failedIndex: number, total: number) {
    super(`Request ${failedIndex + 1} of ${total} failed (${completed.length} succeeded before it): ${cause.message}`, {
      ...(cause.status === undefined ? {} : { status: cause.status }),
      errors: cause.errors,
      attempts: cause.attempts,
    });
    this.completed = completed;
    this.failedIndex = failedIndex;
  }
}

/** Describes a request body in a few words, e.g. `files: 100 URLs`. */
export function describeRequest(request: PurgeRequestBody): string {
  if ('purge_everything' in request) return 'purge everything';
  if ('files' in request) return `files: ${request.files.length} URL(s)`;
  if ('tags' in request) return `tags: ${request.tags.length}`;
  if ('hosts' in request) return `hosts: ${request.hosts.length}`;
  return `prefixes: ${request.prefixes.length}`;
}

/**
 * Sends the plan's requests one at a time. With `dryRun` (the default) nothing
 * is sent and `client` may be undefined.
 */
export async function executePlan(
  plan: PurgePlan,
  client: Pick<CloudflareClient, 'purge'> | undefined,
  options: { dryRun?: boolean; onRequest?: (index: number, total: number, request: PurgeRequestBody) => void } = {},
): Promise<ExecuteResult> {
  const dryRun = options.dryRun ?? true;
  if (dryRun || plan.requests.length === 0) return { dryRun, completed: [] };
  if (!client) throw new Error('executePlan needs a client when dryRun is false');
  const completed: RequestOutcome[] = [];
  for (const [index, request] of plan.requests.entries()) {
    options.onRequest?.(index, plan.requests.length, request);
    try {
      const result = await client.purge(request);
      completed.push({ request, id: result.id, attempts: result.attempts });
    } catch (err) {
      if (err instanceof CloudflareApiError && plan.requests.length > 1) {
        throw new PartialPurgeError(err, completed, index, plan.requests.length);
      }
      throw err;
    }
  }
  return { dryRun, completed };
}
