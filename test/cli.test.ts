import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, main, parseCliArgs, type CliDeps } from '../src/cli.js';
import type { ExecFn } from '../src/git.js';
import { VERSION } from '../src/version.js';
import { cfError, FAKE_TOKEN, FAKE_ZONE, fakeFetch, noSleep, ok, type FakeResponse } from './helpers/fake-fetch.js';

function project(config?: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'cfp-cli-'));
  if (config !== undefined) writeFileSync(join(dir, 'cf-purge.config.json'), JSON.stringify(config));
  return dir;
}

const staticConfig = { baseUrl: 'https://example.com', presets: [{ type: 'static', dir: 'public' }] };

async function run(argv: string[], opts: { cwd?: string; env?: Record<string, string>; responses?: FakeResponse[]; stdin?: string; exec?: ExecFn } = {}) {
  let stdout = '';
  let stderr = '';
  const f = fakeFetch(opts.responses ?? [ok()]);
  const appended: Array<[string, string]> = [];
  const deps: CliDeps = {
    env: opts.env ?? {},
    cwd: opts.cwd ?? project(staticConfig),
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    stdin: Readable.from(opts.stdin ? [opts.stdin] : []),
    fetch: f.fetch,
    sleep: noSleep,
    appendFile: async (p, d) => {
      appended.push([p, d]);
    },
    ...(opts.exec ? { exec: opts.exec } : {}),
  };
  const code = await main(argv, deps);
  return { code, stdout, stderr, calls: f.calls, appended };
}

const creds = { CF_API_TOKEN: FAKE_TOKEN, CF_ZONE_ID: FAKE_ZONE };

describe('cli', () => {
  it('prints help and version', async () => {
    expect((await run(['--help'])).stdout).toMatch(/Usage:/);
    const v = await run(['-V']);
    expect(v.code).toBe(EXIT_OK);
    expect(v.stdout.trim()).toBe(VERSION);
  });

  it('is a dry run by default and needs no credentials', async () => {
    const r = await run(['public/index.html', 'public/css/a.css']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.calls).toHaveLength(0);
    expect(r.stdout).toMatch(/\(dry run\)/);
    expect(r.stdout).toContain('https://example.com/');
    expect(r.stdout).toContain('https://example.com/css/a.css');
    expect(r.stdout).toMatch(/Re-run with --yes/);
  });

  it('purges with --yes', async () => {
    const r = await run(['--yes', 'public/a.css'], { env: creds });
    expect(r.code).toBe(EXIT_OK);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]?.body).toEqual({ files: ['https://example.com/a.css'] });
    expect(r.stdout).toMatch(/1 request\(s\) accepted/);
  });

  it('--dry-run wins over --yes', async () => {
    const r = await run(['--yes', '--dry-run', 'public/a.css'], { env: creds });
    expect(r.calls).toHaveLength(0);
  });

  it('requires credentials only for real purges', async () => {
    const r = await run(['--yes', 'public/a.css']);
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.stderr).toMatch(/CF_API_TOKEN is not set/);
    const z = await run(['--yes', 'public/a.css'], { env: { CF_API_TOKEN: FAKE_TOKEN } });
    expect(z.stderr).toMatch(/CF_ZONE_ID is not set/);
  });

  it('accepts CLOUDFLARE_* fallbacks and --zone-id', async () => {
    const r = await run(['-y', '--zone-id', 'b'.repeat(32), 'public/a.css'], { env: { CLOUDFLARE_API_TOKEN: FAKE_TOKEN } });
    expect(r.code).toBe(EXIT_OK);
    expect(r.calls[0]?.url).toContain(`/zones/${'b'.repeat(32)}/purge_cache`);
  });

  it('refuses a token on the command line', async () => {
    const r = await run(['--api-token', 'x', 'public/a.css']);
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.stderr).toMatch(/Set CF_API_TOKEN instead/);
  });

  it('never prints the token, even when Cloudflare echoes it', async () => {
    const r = await run(['-y', 'public/a.css'], { env: creds, responses: [cfError(400, 9999, `token ${FAKE_TOKEN} invalid`)] });
    expect(r.code).toBe(EXIT_FAILURE);
    expect(r.stdout + r.stderr).not.toContain(FAKE_TOKEN);
  });

  it('reads the changed files from git', async () => {
    const exec: ExecFn = async (_f, args) => ({ stdout: args[0] === 'diff' ? 'public/a.css\0src/x.ts\0' : 'sha' });
    const r = await run(['--base', 'abc', '--json'], { exec });
    const json = JSON.parse(r.stdout);
    expect(json.urls).toEqual(['https://example.com/a.css']);
    expect(json.dryRun).toBe(true);
    expect(json.files).toHaveLength(2);
  });

  it('reports git errors with exit code 1', async () => {
    const r = await run(['--base', '0'.repeat(40)]);
    expect(r.code).toBe(EXIT_FAILURE);
    expect(r.stderr).toMatch(/all-zero SHA/);
  });

  it('reads a file list from stdin', async () => {
    const r = await run(['--files-from', '-', '--json'], { stdin: 'public/a.css\npublic/b.css\n' });
    expect(JSON.parse(r.stdout).urls).toHaveLength(2);
  });

  it('supports --dir and --base-url without a config file', async () => {
    const r = await run(['--dir', 'out', '--base-url', 'https://site.test', '--json', 'out/blog/index.html'], { cwd: project() });
    expect(JSON.parse(r.stdout).urls).toEqual(['https://site.test/blog/index.html', 'https://site.test/blog/']);
  });

  it('errors when files are given but there is no config', async () => {
    const r = await run(['a.css'], { cwd: project() });
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.stderr).toMatch(/No config file found/);
  });

  it('errors when there is nothing to do', async () => {
    const r = await run([]);
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.stderr).toMatch(/Nothing to do/);
  });

  it('purges extras without a config', async () => {
    const r = await run(['-y', '--tag', 'blog', '--host', 'cdn.example.com', '--prefix', 'example.com/docs'], { env: creds, cwd: project() });
    expect(r.code).toBe(EXIT_OK);
    expect(r.calls.map((c) => c.body)).toEqual([{ prefixes: ['example.com/docs'] }, { tags: ['blog'] }, { hosts: ['cdn.example.com'] }]);
  });

  it('falls back to purge everything above --threshold', async () => {
    const r = await run(['-y', '--threshold', '1', 'public/a.css', 'public/b.css'], { env: creds });
    expect(r.calls.map((c) => c.body)).toEqual([{ purge_everything: true }]);
    expect(r.stdout).toMatch(/above the threshold of 1/);
  });

  it('validates flags', async () => {
    expect((await run(['--plan', 'gold', 'x'])).stderr).toMatch(/--plan must be one of/);
    expect((await run(['--threshold', '-1', 'x'])).code).toBe(EXIT_USAGE);
    expect((await run(['--bogus'])).stderr).toMatch(/--help/);
    expect((await run(['--head', 'x'])).stderr).toMatch(/--head needs --base/);
    expect((await run(['--base-url', 'nope', 'x'])).stderr).toMatch(/absolute http/);
  });

  it('retries and logs retries on stderr', async () => {
    const r = await run(['-y', 'public/a.css'], { env: creds, responses: [{ status: 503, body: {} }, ok()] });
    expect(r.code).toBe(EXIT_OK);
    expect(r.calls).toHaveLength(2);
    expect(r.stderr).toMatch(/Retry 1 in/);
  });

  it('writes GitHub outputs', async () => {
    const r = await run(['--github-output', 'public/a.css'], { env: { GITHUB_OUTPUT: '/tmp/gh-out' } });
    expect(r.appended).toEqual([['/tmp/gh-out', 'mode=selective\nurls=1\nrequests=1\ndry-run=true\n']]);
  });

  it('lists per-file matches with --verbose and stays silent with --quiet', async () => {
    expect((await run(['-v', 'public/a.css', 'src/x.ts'])).stdout).toMatch(/unmatched\s+src\/x\.ts/);
    expect((await run(['-q', 'public/a.css'])).stdout).toBe('');
  });

  it('parseCliArgs collects repeatable flags', () => {
    const p = parseCliArgs(['--url', 'https://a.test/1', '--url', 'https://a.test/2', '--threshold', 'off', 'f1']);
    expect(p.values.urls).toEqual(['https://a.test/1', 'https://a.test/2']);
    expect(p.values.threshold).toBe(false);
    expect(p.files).toEqual(['f1']);
  });
});
