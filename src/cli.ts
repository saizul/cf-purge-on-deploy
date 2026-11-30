import { appendFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { CloudflareClient, type FetchLike } from './cloudflare.js';
import { loadConfig, checkBaseUrl, type PurgeConfig, type UnmatchedPolicy } from './config.js';
import { CloudflareApiError, ConfigError, GitError, PurgeError } from './errors.js';
import { getChangedFiles, type ExecFn } from './git.js';
import { readFileList } from './input.js';
import { isPlan, type CloudflarePlan } from './limits.js';
import { createPlan, type PurgePlan } from './planner.js';
import { expandPreset } from './presets.js';
import { redact } from './redact.js';
import { describeRequest, executePlan, type ExecuteResult } from './run.js';
import { VERSION } from './version.js';

export interface CliDeps {
  env: Record<string, string | undefined>;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  stdin: AsyncIterable<unknown>;
  fetch?: FetchLike;
  exec?: ExecFn;
  sleep?: (ms: number) => Promise<void>;
  appendFile?: (path: string, data: string) => Promise<void>;
}

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export const HELP = `cf-purge-on-deploy ${VERSION}
Purge only what a deploy changed from the Cloudflare cache.

Usage:
  cf-purge-on-deploy [options] [changed-file ...]

Where the changed files come from (combine as needed):
  --base <ref>              Diff <ref>..<head> with git (e.g. \${{ github.event.before }})
  --head <ref>              Head ref for the diff (default: HEAD)
  --files-from <path|->     Read a newline-separated file list ("-" reads stdin)
  [changed-file ...]        Paths given as arguments

Mapping:
  -c, --config <path>       Config file (default: cf-purge.config.json or .cf-purge.json)
  --base-url <url>          Site origin for {baseUrl}, overrides the config
  --dir <path>              No config: treat changed files under <path> as a static site
                            (e.g. --dir public --base-url https://example.com)
  --unmatched <policy>      ignore | purge-everything | error (default from config, else ignore)

Purge:
  -y, --yes                 Actually purge. Without it the run is a dry run.
  --dry-run                 Force a dry run even if --yes is given
  --zone-id <id>            Zone ID (default: CF_ZONE_ID)
  --plan <plan>             free | pro | business | enterprise (sets URLs per request)
  --threshold <n|off>       Purge everything above <n> URLs (default 500)
  --purge-everything        Purge the whole zone
  --url <url>               Also purge this URL (repeatable)
  --tag <tag>               Also purge this cache-tag (repeatable)
  --host <host>             Also purge this hostname (repeatable)
  --prefix <prefix>         Also purge this prefix, e.g. example.com/blog (repeatable)
  --max-retries <n>         Retries for 429/5xx/network errors (default 5)

Output:
  --json                    Print the plan and result as JSON
  --github-output           Append mode/urls/requests to $GITHUB_OUTPUT
  -v, --verbose             Show every changed file and the rule that matched
  -q, --quiet               Only print errors
  -h, --help                Show this help
  -V, --version             Show the version

Environment:
  CF_API_TOKEN              API token with Zone > Cache Purge (required with --yes)
  CF_ZONE_ID                Zone ID (required with --yes unless --zone-id is given)
  CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID are accepted as fallbacks.

Exit codes: 0 success, 1 purge or git failure, 2 invalid usage or config.
`;

const OPTIONS = {
  config: { type: 'string', short: 'c' },
  base: { type: 'string' },
  head: { type: 'string' },
  'files-from': { type: 'string' },
  'base-url': { type: 'string' },
  dir: { type: 'string' },
  unmatched: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  'dry-run': { type: 'boolean' },
  'zone-id': { type: 'string' },
  plan: { type: 'string' },
  threshold: { type: 'string' },
  'purge-everything': { type: 'boolean' },
  url: { type: 'string', multiple: true },
  tag: { type: 'string', multiple: true },
  host: { type: 'string', multiple: true },
  prefix: { type: 'string', multiple: true },
  'max-retries': { type: 'string' },
  json: { type: 'boolean' },
  'github-output': { type: 'boolean' },
  verbose: { type: 'boolean', short: 'v' },
  quiet: { type: 'boolean', short: 'q' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'V' },
  'api-token': { type: 'string' },
} as const;

export interface ParsedArgs {
  values: {
    config?: string;
    base?: string;
    head?: string;
    filesFrom?: string;
    baseUrl?: string;
    dir?: string;
    unmatched?: UnmatchedPolicy;
    yes: boolean;
    dryRun: boolean;
    zoneId?: string;
    plan?: CloudflarePlan;
    threshold?: number | false;
    purgeEverything: boolean;
    urls: string[];
    tags: string[];
    hosts: string[];
    prefixes: string[];
    maxRetries?: number;
    json: boolean;
    githubOutput: boolean;
    verbose: boolean;
    quiet: boolean;
    help: boolean;
    version: boolean;
  };
  files: string[];
}

function parseInteger(value: string, flag: string, min: number): number {
  if (!/^\d+$/.test(value) || Number(value) < min) throw new ConfigError(`${flag} must be an integer >= ${min}, got "${value}"`);
  return Number(value);
}

/** Parses command-line arguments. Throws ConfigError on invalid usage. */
export function parseCliArgs(argv: string[]): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    throw new ConfigError(`${(err as Error).message}. Run with --help for usage.`);
  }
  const v = parsed.values;
  if (v['api-token'] !== undefined) {
    throw new ConfigError('Do not pass the API token on the command line (it ends up in shell history and process lists). Set CF_API_TOKEN instead.');
  }
  if (v.plan !== undefined && !isPlan(v.plan)) throw new ConfigError(`--plan must be one of free, pro, business, enterprise`);
  if (v.unmatched !== undefined && !['ignore', 'purge-everything', 'error'].includes(v.unmatched)) {
    throw new ConfigError('--unmatched must be ignore, purge-everything or error');
  }
  let threshold: number | false | undefined;
  if (v.threshold !== undefined) threshold = v.threshold === 'off' ? false : parseInteger(v.threshold, '--threshold', 1);
  if (v['base-url'] !== undefined) checkBaseUrl(v['base-url'], '--base-url');
  if (v.head !== undefined && v.base === undefined) throw new ConfigError('--head needs --base');
  const values: ParsedArgs['values'] = {
    yes: v.yes ?? false,
    dryRun: v['dry-run'] ?? false,
    purgeEverything: v['purge-everything'] ?? false,
    urls: v.url ?? [],
    tags: v.tag ?? [],
    hosts: v.host ?? [],
    prefixes: v.prefix ?? [],
    json: v.json ?? false,
    githubOutput: v['github-output'] ?? false,
    verbose: v.verbose ?? false,
    quiet: v.quiet ?? false,
    help: v.help ?? false,
    version: v.version ?? false,
  };
  if (v.config !== undefined) values.config = v.config;
  if (v.base !== undefined) values.base = v.base;
  if (v.head !== undefined) values.head = v.head;
  if (v['files-from'] !== undefined) values.filesFrom = v['files-from'];
  if (v['base-url'] !== undefined) values.baseUrl = v['base-url'];
  if (v.dir !== undefined) values.dir = v.dir;
  if (v.unmatched !== undefined) values.unmatched = v.unmatched as UnmatchedPolicy;
  if (v['zone-id'] !== undefined) values.zoneId = v['zone-id'];
  if (v.plan !== undefined) values.plan = v.plan as CloudflarePlan;
  if (threshold !== undefined) values.threshold = threshold;
  if (v['max-retries'] !== undefined) values.maxRetries = parseInteger(v['max-retries'], '--max-retries', 0);
  return { values, files: parsed.positionals };
}

async function resolveConfig(args: ParsedArgs, cwd: string): Promise<PurgeConfig | undefined> {
  const { values } = args;
  const loaded = values.dir === undefined || values.config !== undefined ? await loadConfig(values.config, cwd) : undefined;
  let config = loaded;
  if (values.dir !== undefined) {
    const presetRules = expandPreset({ type: 'static', dir: values.dir });
    config = { ...(config ?? {}), rules: [...(config?.rules ?? []), ...presetRules] };
  }
  if (config && values.baseUrl) config = { ...config, baseUrl: values.baseUrl };
  return config;
}

function list(items: string[], verbose: boolean, limit = 50): string {
  const shown = verbose ? items : items.slice(0, limit);
  let out = shown.map((i) => `    ${i}\n`).join('');
  if (shown.length < items.length) out += `    ... and ${items.length - shown.length} more (use --verbose to list all)\n`;
  return out;
}

export function formatPlan(plan: PurgePlan, options: { dryRun: boolean; verbose: boolean; zoneId?: string }): string {
  const matched = plan.files.filter((f) => f.status === 'matched').length;
  const ignored = plan.files.filter((f) => f.status === 'ignored').length;
  const unmatched = plan.files.filter((f) => f.status === 'unmatched').length;
  let out = `cf-purge-on-deploy ${VERSION}${options.dryRun ? ' (dry run)' : ''}\n`;
  if (options.zoneId) out += `Zone: ${options.zoneId}\n`;
  out += `Changed files: ${plan.files.length} (${matched} mapped, ${ignored} ignored, ${unmatched} unmatched)\n`;
  if (options.verbose) {
    for (const f of plan.files) {
      out += `  ${f.status.padEnd(9)} ${f.file}${f.rules.length > 0 ? `  [${f.rules.join(', ')}]` : ''}\n`;
    }
  }
  for (const w of plan.warnings) out += `Warning: ${w}\n`;
  if (plan.mode === 'nothing') {
    out += 'Plan: nothing to purge.\n';
    return out;
  }
  if (plan.mode === 'everything') {
    out += 'Plan: purge everything in the zone\n';
    for (const r of plan.reasons) out += `  because ${r}\n`;
    return out;
  }
  out += `Plan: selective purge in ${plan.requests.length} request(s) (plan "${plan.plan}", up to ${plan.filesPerRequest} URLs per request)\n`;
  if (plan.urls.length > 0) out += `  URLs (${plan.urls.length}):\n${list(plan.urls, options.verbose)}`;
  if (plan.prefixes.length > 0) out += `  Prefixes (${plan.prefixes.length}):\n${list(plan.prefixes, options.verbose)}`;
  if (plan.tags.length > 0) out += `  Tags (${plan.tags.length}):\n${list(plan.tags, options.verbose)}`;
  if (plan.hosts.length > 0) out += `  Hosts (${plan.hosts.length}):\n${list(plan.hosts, options.verbose)}`;
  return out;
}

function toJson(plan: PurgePlan, result: ExecuteResult | undefined, dryRun: boolean): string {
  return JSON.stringify(
    {
      version: VERSION,
      dryRun,
      mode: plan.mode,
      reasons: plan.reasons,
      warnings: plan.warnings,
      plan: plan.plan,
      urls: plan.urls,
      tags: plan.tags,
      hosts: plan.hosts,
      prefixes: plan.prefixes,
      requests: plan.requests,
      files: plan.files.map((f) => ({ file: f.file, status: f.status, rules: f.rules })),
      results: result?.completed.map((c) => ({ id: c.id, attempts: c.attempts, request: describeRequest(c.request) })) ?? [],
    },
    null,
    2,
  ) + '\n';
}

/** Runs the CLI. Returns the process exit code. */
export async function main(argv: string[], deps: CliDeps): Promise<number> {
  const token = deps.env.CF_API_TOKEN || deps.env.CLOUDFLARE_API_TOKEN;
  const safe = (text: string): string => redact(text, [token]);
  const out = (text: string): void => deps.stdout(safe(text));
  const err = (text: string): void => deps.stderr(safe(text));
  let args: ParsedArgs | undefined;
  try {
    args = parseCliArgs(argv);
    const { values } = args;
    if (values.help) {
      out(HELP);
      return EXIT_OK;
    }
    if (values.version) {
      out(`${VERSION}\n`);
      return EXIT_OK;
    }
    const dryRun = values.dryRun || !values.yes;
    const changed: string[] = [...args.files];
    if (values.filesFrom !== undefined) changed.push(...(await readFileList(values.filesFrom, deps.stdin)));
    if (values.base !== undefined) {
      changed.push(...(await getChangedFiles({ base: values.base, ...(values.head ? { head: values.head } : {}), cwd: deps.cwd, ...(deps.exec ? { exec: deps.exec } : {}) })));
    }
    const hasExtras = values.purgeEverything || values.urls.length + values.tags.length + values.hosts.length + values.prefixes.length > 0;
    const usedSource = values.base !== undefined || values.filesFrom !== undefined || args.files.length > 0;
    if (!usedSource && !hasExtras) {
      throw new ConfigError('Nothing to do: pass --base <ref>, --files-from <path|->, file paths, or --url/--tag/--host/--prefix/--purge-everything. Run with --help for usage.');
    }
    let config = await resolveConfig(args, deps.cwd);
    if (!config) {
      if (changed.length > 0) {
        throw new ConfigError('No config file found (cf-purge.config.json or .cf-purge.json). Create one, pass --config, or use --dir <build-dir> --base-url <url>.');
      }
      config = { rules: [] };
    }
    const plan = createPlan(changed, config, {
      ...(values.plan ? { plan: values.plan } : {}),
      ...(values.threshold !== undefined ? { purgeEverythingThreshold: values.threshold } : {}),
      ...(values.unmatched ? { unmatched: values.unmatched } : {}),
      purgeEverything: values.purgeEverything,
      extra: { urls: values.urls, tags: values.tags, hosts: values.hosts, prefixes: values.prefixes },
    });

    const zoneId = values.zoneId || deps.env.CF_ZONE_ID || deps.env.CLOUDFLARE_ZONE_ID;
    let client: CloudflareClient | undefined;
    if (!dryRun && plan.requests.length > 0) {
      if (!token) throw new ConfigError('CF_API_TOKEN is not set. Create an API token with the Zone > Cache Purge permission and export it as CF_API_TOKEN.');
      if (!zoneId) throw new ConfigError('CF_ZONE_ID is not set. Export it or pass --zone-id.');
      client = new CloudflareClient({
        apiToken: token,
        zoneId,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        ...(deps.sleep ? { sleep: deps.sleep } : {}),
        ...(values.maxRetries !== undefined ? { maxRetries: values.maxRetries } : {}),
        onRetry: ({ attempt, delayMs, reason }) => {
          if (!values.quiet && !values.json) err(`Retry ${attempt} in ${Math.round(delayMs / 100) / 10}s: ${reason}\n`);
        },
      });
    }

    if (!values.quiet && !values.json) out(formatPlan(plan, { dryRun, verbose: values.verbose, ...(zoneId ? { zoneId } : {}) }));

    const result = await executePlan(plan, client, {
      dryRun,
      onRequest: (i, total, request) => {
        if (!values.quiet && !values.json) out(`Request ${i + 1}/${total}: ${describeRequest(request)}\n`);
      },
    });

    if (values.json) out(toJson(plan, result, dryRun));
    else if (!values.quiet) {
      if (plan.mode !== 'nothing' && dryRun) out(`Dry run: nothing was purged. Re-run with --yes to purge.\n`);
      else if (plan.mode !== 'nothing') out(`Done: ${result.completed.length} request(s) accepted by Cloudflare.\n`);
    }
    if (plan.mode === 'everything' && !dryRun && !values.quiet && !values.json) {
      out('Note: purge everything clears the whole zone, so the next visitors hit your origin.\n');
    }

    if (values.githubOutput && deps.env.GITHUB_OUTPUT) {
      const write = deps.appendFile ?? ((p: string, d: string) => appendFile(p, d, 'utf8'));
      await write(deps.env.GITHUB_OUTPUT, `mode=${plan.mode}\nurls=${plan.urls.length}\nrequests=${plan.requests.length}\ndry-run=${dryRun}\n`);
    }
    return EXIT_OK;
  } catch (e) {
    if (e instanceof ConfigError) {
      err(`Error: ${e.message}\n`);
      return EXIT_USAGE;
    }
    if (e instanceof CloudflareApiError || e instanceof GitError || e instanceof PurgeError) {
      err(`Error: ${e.message}\n`);
      return EXIT_FAILURE;
    }
    err(`Unexpected error: ${e instanceof Error ? e.message : String(e)}\n`);
    return EXIT_FAILURE;
  }
}
