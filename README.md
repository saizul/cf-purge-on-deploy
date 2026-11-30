# cf-purge-on-deploy

Purge only what your deploy changed from the Cloudflare cache, instead of the whole zone.

[![CI](https://github.com/saizul/cf-purge-on-deploy/actions/workflows/ci.yml/badge.svg)](https://github.com/saizul/cf-purge-on-deploy/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/saizul/cf-purge-on-deploy?sort=semver)](https://github.com/saizul/cf-purge-on-deploy/releases)
[![License: MIT](https://img.shields.io/github/license/saizul/cf-purge-on-deploy)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/saizul/cf-purge-on-deploy?style=social)](https://github.com/saizul/cf-purge-on-deploy/stargazers)
![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![dependencies](https://img.shields.io/badge/runtime%20dependencies-0-blue)

Most deploy pipelines end with "purge everything". That works, but every visitor after the deploy hits your origin
until the cache fills again, and on a busy WordPress or static site that is a real load spike. `cf-purge-on-deploy`
reads the files a deploy changed (from `git diff`, a file list, or stdin), maps them to public URLs with a few path
rules, and calls the Cloudflare `purge_cache` API for those URLs only. It batches the requests to your plan's limits,
retries rate limits and server errors, and runs as a dry run until you pass `--yes`.

```text
$ npx cf-purge-on-deploy --base HEAD~1
cf-purge-on-deploy 0.1.0 (dry run)
Changed files: 6 (5 mapped, 1 ignored, 0 unmatched)
Plan: selective purge in 2 request(s) (plan "free", up to 100 URLs per request)
  URLs (9):
    https://example.com/blog/index.html
    https://example.com/blog/
    https://example.com/my%20file.css
    https://example.com/wp-content/themes/acme/css/x.css
    ...
  Prefixes (1):
    example.com/wp-content/themes/acme/css/x.css
Dry run: nothing was purged. Re-run with --yes to purge.
```

## Contents

- [Features](#features)
- [Install](#install)
- [Quick start](#quick-start)
- [GitHub Action](#github-action)
- [Configuration](#configuration)
- [CLI reference](#cli-reference)
- [Library API](#library-api)
- [Cloudflare limits this tool follows](#cloudflare-limits-this-tool-follows)
- [Security](#security)
- [Examples](#examples)
- [Verification status](#verification-status)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Changed files from anywhere.** `git diff --name-only --no-renames <base> <head>` (renames purge both the old
  and the new URL, deletions are included), a file list, stdin (pipe `rsync --out-format='%n'` into it), or plain
  arguments.
- **Path-to-URL rules.** Globs (`**`, `*`, `?`, `[abc]`, `{a,b}`), `stripPrefix`, and URL templates with
  `{path}`, `{dir}`, `{name}`, `{ext}`, `{baseUrl}` and more. First match wins, `continue: true` keeps going.
- **Presets.** `static` (a build directory such as `public/` or `dist/`), `wordpress-theme` and `wordpress-plugin`.
- **Static-site aware.** `blog/index.html` also purges `blog/`; `cleanUrls` makes `about.html` also purge `about`.
- **WordPress `?ver=` aware.** WordPress loads assets as `style.css?ver=1.2`, and Cloudflare caches each query
  string separately, so purging `style.css` alone misses them. The WordPress presets also purge each asset as a
  prefix, which clears every query-string variant.
- **Tags, hosts and prefixes.** Emit cache-tags, hostnames and prefixes from rules, or add them with `--tag`,
  `--host`, `--prefix`.
- **Batched to your plan.** 100 URLs per request (500 on Enterprise), 100 tags, hosts or prefixes per request. One
  purge type per request.
- **Purge-everything fallback.** Above a threshold (500 URLs by default), when a `purgeEverything` rule matches (say
  a layout template), or when files match no rule and you asked for that.
- **Retries.** 429, 5xx, Cloudflare error 1134 (rate limit) and network errors are retried with exponential backoff
  and jitter. `Retry-After` is respected.
- **Safe by default.** Dry run unless `--yes`. The token is read from `CF_API_TOKEN` only, refused as a flag, and
  redacted from every message.
- **GitHub Action** with outputs, a **CLI**, and a typed **library**. ESM and CommonJS. No runtime dependencies.

## Install

```bash
npm install --save-dev cf-purge-on-deploy
# or run it without installing
npx cf-purge-on-deploy --help
```

Node.js 20 or newer is required (it uses the built-in `fetch`).

## Quick start

1. **Create an API token** at <https://dash.cloudflare.com/profile/api-tokens> with the permission
   **Zone > Cache Purge > Purge**, limited to the zone you deploy to. Copy the **Zone ID** from the zone's Overview
   page.

2. **Add a config file** named `cf-purge.config.json` in your repository root:

   ```json
   {
     "baseUrl": "https://example.com",
     "presets": [{ "type": "static", "dir": "public" }]
   }
   ```

3. **See the plan** (no token needed, nothing is sent):

   ```bash
   npx cf-purge-on-deploy --base HEAD~1
   ```

4. **Purge for real:**

   ```bash
   export CF_API_TOKEN=...   # from your secret store, not typed into history
   export CF_ZONE_ID=...
   npx cf-purge-on-deploy --base HEAD~1 --yes
   ```

No config file? For a plain build directory, `--dir` and `--base-url` are enough:

```bash
npx cf-purge-on-deploy --dir public --base-url https://example.com --base HEAD~1 --yes
```

## GitHub Action

```yaml
# .github/workflows/deploy.yml
name: Deploy

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0 # the diff needs the previous commit

      # ... build and deploy your site here ...

      - name: Purge changed files from Cloudflare
        id: purge
        uses: saizul/cf-purge-on-deploy@v0.1.0
        with:
          api-token: ${{ secrets.CF_API_TOKEN }}
          zone-id: ${{ secrets.CF_ZONE_ID }}
          yes: 'true' # leave out to get a dry run in the job log
          plan: free

      - run: echo "Purged ${{ steps.purge.outputs.urls }} URLs (${{ steps.purge.outputs.mode }})"
```

By default the action diffs `github.event.before..github.sha`, the commits of the push. On the first push of a new
branch GitHub sends an all-zero `before` SHA, and the tool stops with an explanation instead of guessing. Set `base`
yourself (or pass `args: --purge-everything`) for that case.

| Input | Default | Description |
| --- | --- | --- |
| `api-token` | | Token with Zone > Cache Purge. Use a secret. |
| `zone-id` | | Zone ID. |
| `yes` | `false` | `true` purges. Anything else is a dry run. |
| `base` | `github.event.before` | Base commit. Empty skips git. |
| `head` | `github.sha` | Head commit. |
| `config` | | Config path (default lookup otherwise). |
| `files-from` | | Read changed paths from this file. |
| `plan` | | `free`, `pro`, `business`, `enterprise`. |
| `threshold` | | Purge everything above this many URLs, or `off`. |
| `args` | | Extra CLI flags, space separated, e.g. `--tag blog --verbose`. |
| `working-directory` | `.` | Where the checkout and config are. |

Outputs: `mode` (`nothing`, `selective`, `everything`), `urls`, `requests`, `dry-run`.

The action is a composite action. It runs `npm ci` and builds the tool from the action's own checkout,
then runs it with the runner's Node.js. Inputs reach the script through environment variables, never by
`${{ }}` substitution inside the script, so a crafted ref name cannot inject shell commands.

## Configuration

The config is JSON. The tool looks for `cf-purge.config.json`, then `.cf-purge.json`, or takes `--config <path>`.

```json
{
  "baseUrl": "https://example.com",
  "plan": "free",
  "purgeEverythingThreshold": 500,
  "unmatched": "ignore",
  "ignore": ["**/*.map", "README.md"],
  "rules": [
    { "name": "layouts", "match": ["layouts/**", "config.toml"], "purgeEverything": true },
    {
      "name": "blog posts",
      "match": "content/blog/*.md",
      "urls": ["{baseUrl}/blog/{name}/", "{baseUrl}/blog/"],
      "tags": ["post-{name}"]
    }
  ],
  "presets": [{ "type": "static", "dir": "public", "cleanUrls": true }],
  "always": { "urls": ["https://example.com/sitemap.xml"] }
}
```

### Top-level keys

| Key | Default | Description |
| --- | --- | --- |
| `baseUrl` | | Site origin used by `{baseUrl}`. `--base-url` overrides it. |
| `plan` | `free` | Sets URLs per request: 100, or 500 for `enterprise`. |
| `purgeEverythingThreshold` | `500` | Purge everything when more URLs than this would be purged. `false` turns it off. |
| `unmatched` | `ignore` | Changed files no rule matched: `ignore` (with a warning), `purge-everything`, or `error`. |
| `ignore` | `[]` | Globs dropped before any rule runs. |
| `rules` | `[]` | Your rules, checked before preset rules. |
| `presets` | `[]` | Presets, expanded into rules after yours. |
| `always` | | `urls`, `tags`, `hosts`, `prefixes` purged whenever at least one changed file mapped. |

### Rules

Rules are checked in order. The first matching rule wins unless it sets `continue: true`.

| Key | Description |
| --- | --- |
| `match` | Glob or list of globs, matched against repository-relative paths (`public/css/a.css`). Required. |
| `exclude` | Glob(s) that skip the rule. |
| `name` | Label shown in `--verbose` output. |
| `stripPrefix` | Removed from the start of the path before `{path}` is filled. |
| `baseUrl` | Per-rule origin, e.g. a separate assets host. |
| `urls` | URL template(s). Default `{baseUrl}/{path}` if the rule has no other output. |
| `tags`, `hosts`, `prefixes` | Templates for cache-tags, hostnames and prefixes. |
| `indexHtml` | Default `true`. For `.../index.html` also purge `.../`. |
| `cleanUrls` | Default `false`. For `.../page.html` also purge `.../page`. |
| `queryVariants` | Default `false`. Also purge each URL as a prefix, which clears `?query` variants. |
| `purgeEverything` | A match makes the run purge the whole zone. |
| `ignore` | A match skips the file. |
| `continue` | Keep checking later rules. |

Template placeholders, for the path `public/blog/hello.html` with `stripPrefix: "public/"`:

| Placeholder | Value |
| --- | --- |
| `{path}` | `blog/hello.html` |
| `{file}` | `public/blog/hello.html` |
| `{dir}` | `blog` |
| `{base}` | `hello.html` |
| `{name}` | `hello` |
| `{ext}` | `html` |
| `{baseUrl}` | `https://example.com` (no trailing slash) |

Glob syntax: `*` (within one path segment), `**` (any depth), `?`, `[abc]` / `[!abc]`, `{a,b}`. Dotfiles match like
any other file. Paths with spaces or non-ASCII characters are percent-encoded as UTF-8, which is what Cloudflare
expects.

### Presets

**`static`** maps a build directory onto the site root.

```json
{ "type": "static", "dir": "public", "baseUrl": "https://example.com", "cleanUrls": true }
```

Use `"dir": ""` when the paths are already relative to the build directory, as they are when you pipe rsync's
output into the tool.

> Most projects do not commit their build output, so `git diff` shows source files, not `dist/`. For those, either
> write rules from source paths (see `examples/content-site.config.json`), or list the files your deploy step
> actually uploaded (`rsync --out-format='%n'`, see `examples/rsync-deploy.sh`) and pass them with `--files-from -`.

**`wordpress-theme`** and **`wordpress-plugin`** map theme or plugin assets to
`{baseUrl}/wp-content/themes/<slug>/...` or `{baseUrl}/wp-content/plugins/<slug>/...`.

```json
{ "type": "wordpress-theme", "slug": "acme", "php": "ignore" }
```

| Key | Default | Description |
| --- | --- | --- |
| `slug` | | Theme or plugin directory name. Required. |
| `path` | `wp-content/themes/<slug>` | Where it lives in the repo. `""` if the repo is the theme. |
| `contentPath` | `wp-content` | URL path of wp-content on the site. |
| `queryVariants` | `true` | Also purge each asset as a prefix to clear `?ver=` variants. |
| `php` | `ignore` | `purge-everything` makes a changed PHP file purge the zone. |
| `extensions` | | Extra asset extensions. CSS, JS, images, fonts, media, JSON and maps are included. |

By default Cloudflare does not cache HTML, so a changed PHP template usually does not need a purge. If you cache
HTML with Cache Rules or APO, set `php` to `purge-everything` or emit a tag your pages carry.

## CLI reference

```text
cf-purge-on-deploy [options] [changed-file ...]
```

| Option | Description |
| --- | --- |
| `--base <ref>` | Diff `<ref>` against `--head` with git. |
| `--head <ref>` | Head ref (default `HEAD`). |
| `--files-from <path\|->` | Newline-separated file list, `-` for stdin. Blank lines and `#` comments are skipped. |
| `-c, --config <path>` | Config file. |
| `--base-url <url>` | Overrides `baseUrl`. |
| `--dir <path>` | No config needed: treat files under `<path>` as a static site. |
| `--unmatched <policy>` | `ignore`, `purge-everything`, `error`. |
| `-y, --yes` | Purge. Without it the run is a dry run. |
| `--dry-run` | Force a dry run even with `--yes`. |
| `--zone-id <id>` | Overrides `CF_ZONE_ID`. |
| `--plan <plan>` | `free`, `pro`, `business`, `enterprise`. |
| `--threshold <n\|off>` | Purge-everything threshold. |
| `--purge-everything` | Purge the whole zone. |
| `--url`, `--tag`, `--host`, `--prefix` | Extra items, repeatable. |
| `--max-retries <n>` | Default 5. |
| `--json` | Machine-readable plan and result. |
| `--github-output` | Append `mode`, `urls`, `requests`, `dry-run` to `$GITHUB_OUTPUT`. |
| `-v, --verbose` | Show each changed file, the rule it matched, and every URL. |
| `-q, --quiet` | Errors only. |

Environment: `CF_API_TOKEN` and `CF_ZONE_ID` (`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` also work). Exit
codes: `0` success, `1` purge or git failure, `2` invalid usage or config.

## Library API

```ts
import { CloudflareClient, createPlan, executePlan, getChangedFiles } from 'cf-purge-on-deploy';

const files = await getChangedFiles({ base: 'origin/main~1', head: 'HEAD' });
const plan = createPlan(files, {
  baseUrl: 'https://example.com',
  presets: [{ type: 'static', dir: 'public' }],
});

if (plan.mode !== 'nothing') {
  const client = new CloudflareClient({ apiToken: process.env.CF_API_TOKEN!, zoneId: process.env.CF_ZONE_ID! });
  const result = await executePlan(plan, client, { dryRun: false });
  console.log(result.completed.map((r) => r.id));
}
```

| Export | What it does |
| --- | --- |
| `createPlan(files, config, options?)` | Maps files and returns `{ mode, urls, tags, hosts, prefixes, requests, reasons, warnings, files }`. |
| `executePlan(plan, client, { dryRun })` | Sends the requests in order. `dryRun` defaults to `true`. Throws `PartialPurgeError` (with `completed`) if one fails midway. |
| `CloudflareClient` | `purge(body)` for one request, with retries. Options: `maxRetries`, `minDelayMs`, `maxDelayMs`, `timeoutMs`, `fetch`, `apiBase`, `onRetry`. |
| `getChangedFiles({ base, head, cwd, paths })` | Runs `git diff --name-only --no-renames -z`. |
| `mapFiles`, `mapFile`, `expandPreset` | The mapping steps on their own. |
| `parseConfig`, `validateConfig`, `loadConfig` | Config loading with clear error messages. |
| `normalizeUrl`, `normalizeHost`, `normalizePrefix`, `normalizeTag` | The validation applied to every item. |
| `PLAN_LIMITS`, `matchGlob`, `chunk` | Helpers. |
| `ConfigError`, `GitError`, `CloudflareApiError`, `PartialPurgeError` | Errors. `CloudflareApiError` has `status`, `errors` and `attempts`. |

## Cloudflare limits this tool follows

Checked against the Cloudflare documentation on 2026-11-30:

- Endpoint: `POST https://api.cloudflare.com/client/v4/zones/{zone_id}/purge_cache` with
  `Authorization: Bearer <token>`. The token needs the **Cache Purge** permission.
  ([API reference](https://developers.cloudflare.com/api/resources/cache/methods/purge/))
- Request body: one of `files` (full URLs), `tags`, `hosts`, `prefixes` (hostname plus path, no scheme, query or
  fragment), or `purge_everything: true`. `purge_everything` must be the only field (error 1092). This tool sends
  one purge type per request. ([API reference](https://developers.cloudflare.com/api/resources/cache/methods/purge/))
- Plans: purge by URL, hostname, tag, prefix and purge everything are listed as available on Free, Pro, Business
  and Enterprise.
  ([Availability and limits](https://developers.cloudflare.com/cache/how-to/purge-cache/#availability-and-limits))
- Per request: 100 URLs on Free, Pro and Business, 500 on Enterprise. 100 hostnames, tags or prefixes on every plan.
- Rate limits (per account, shared by all zones on the same plan):

  | | Free | Pro | Business | Enterprise |
  | --- | --- | --- | --- | --- |
  | Tag, host, prefix, purge everything | 5 requests/minute (bucket 25) | 5 requests/second (bucket 25) | 10 requests/second (bucket 50) | 50 requests/second (bucket 500) |
  | Single-file (URL) | 800 URLs/second | 1500 URLs/second | 1500 URLs/second | 3000 URLs/second |

  On Free, tag, host, prefix and purge-everything requests are the scarce ones. A WordPress deploy that uses
  `queryVariants` sends one prefix request per 100 assets, so this is rarely a problem, but it is why prefixes are
  off by default for custom rules.
- Prefixes allow at most 31 path separators; cache-tags in a purge call at most 1,024 characters, printable ASCII,
  no spaces, case-insensitive.
  ([prefix](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/),
  [tags](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-tags/))
- URL purges do not support wildcards, use UTF-8 encoded URLs, ignore host case, and treat each query string as a
  separate entry. A prefix purge also clears query-string variants below it.
  ([single file](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/))
- Rate limiting: error code 1134, and the general API limit (1,200 requests per 5 minutes per user) answers with
  HTTP 429 and `retry-after`. ([API limits](https://developers.cloudflare.com/fundamentals/api/reference/limits/))
- A 200 with `success: true` means Cloudflare accepted the purge, not that every edge has finished. Check with
  `curl -sI <url> | grep -i cf-cache-status`.

## Security

- The API token is read from `CF_API_TOKEN` (or `CLOUDFLARE_API_TOKEN`) only. `--api-token` is rejected so the
  token never ends up in shell history or `ps` output.
- The token is redacted from all output, including error messages Cloudflare sends back, and is not exposed by
  `JSON.stringify(client)`.
- Dry run is the default for the CLI, the action and `executePlan`.
- Give the token only **Zone > Cache Purge** for the zones you deploy. It cannot change DNS or settings then.
- Git refs are validated (no leading `-`) and passed to `git` as separate arguments, never through a shell.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Examples

| File | What it shows |
| --- | --- |
| [`examples/static-site.config.json`](examples/static-site.config.json) | Build directory preset, clean URLs, `always` sitemap purge |
| [`examples/wordpress-theme.config.json`](examples/wordpress-theme.config.json) | Theme and plugin presets, `theme.json` triggers purge everything |
| [`examples/content-site.config.json`](examples/content-site.config.json) | Markdown sources mapped to pretty URLs and cache-tags, `unmatched: error` |
| [`examples/github-workflow.yml`](examples/github-workflow.yml) | Deploy workflow using the action |
| [`examples/rsync-deploy.sh`](examples/rsync-deploy.sh) | Purge exactly the files rsync uploaded |
| [`examples/library.mjs`](examples/library.mjs) | Library use from a deploy script |

## Verification status

Verified against developers.cloudflare.com on 2026-11-30 (links above): the endpoint, auth header, the five body
fields, `purge_everything` exclusivity, per-request limits, purge rate limits, prefix and tag format rules, error
codes 1092 and 1134, and the global 429 / `retry-after` behaviour. Every test runs against a mocked `fetch`; none
calls Cloudflare.

Not verified, or inferred:

- **Mixing purge types in one request.** The API reference lists the bodies as separate variants and does not say
  whether `files` and `tags` can share a request. This tool always sends one type per request, which is safe either
  way.
- **Whether `retry-after` is sent on purge-specific rate limits** (error 1134). It is documented for the global API
  limit. The tool honours it when present and otherwise backs off exponentially.
- **Prefix matching at a non-separator boundary.** Whether `example.com/a.css` as a prefix also clears
  `example.com/a.css.map` is not documented. It can only purge more, never less.
- **Error codes 10000 (authentication) and 7003 (invalid zone)** are used only to add hints to error messages. 7003
  was seen in a live response for an invalid zone ID; 10000 is not confirmed by the purge documentation.
- The tool has not been run against every plan. If you hit a limit that differs from the table, please open an issue
  with the error Cloudflare returned.

## FAQ

**Why not just purge everything?** It is simple and sometimes right, which is why the tool falls back to it above a
threshold. But it empties the cache for every page, not only the ones you changed, and the next visitors all go to
your origin.

**The purge succeeded but I still see old content.** Check that the URL in the plan is the exact URL visitors load,
including `www`, the scheme and any query string. For WordPress assets loaded with `?ver=`, keep `queryVariants` on.
If you use a custom cache key with headers, purge by tag or prefix instead.

**Does it work with Cloudflare Pages?** Pages deployments get new asset URLs and the Pages cache is managed for
you, so you usually do not need it. It is meant for sites behind Cloudflare's CDN with their own origin (VPS, shared
hosting, WordPress, S3, a static server).

**Can I purge multiple zones?** Run it once per zone with a different `--zone-id` and config.

**Does the dry run need the token?** No. The dry run never contacts Cloudflare.

**My CI does a shallow clone.** Set `fetch-depth: 0` (or at least `2`) on `actions/checkout`, otherwise the base
commit is missing and the tool tells you so.

## Roadmap

Ideas that would make good first contributions are marked (good first issue).

- JSON Schema for the config file, for editor autocompletion (good first issue)
- `hugo`, `jekyll`, `astro` and `eleventy` presets that map source files to output URLs (good first issue)
- `--since-tag` to diff against the latest git tag (good first issue)
- Read `.cf-purge.json` from a parent directory in monorepos (good first issue)
- Purge by URL with custom cache-key headers (`files: [{ url, headers }]`)
- `--verify` that requests a sample of purged URLs and reports `CF-Cache-Status`
- Build-output manifest diffing: hash `dist/` and purge only files whose content changed
- Pacing for the Free plan's 5 requests/minute bulk limit when a run has many tag or prefix batches
- Multi-zone configs

## Contributing

Bug reports, presets and documentation fixes are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the dev setup
and a list of beginner-friendly issues. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © Saizul Amin
