# Contributing

Thanks for helping improve cf-purge-on-deploy. Bug reports, presets, documentation fixes and pull requests are all
welcome, including from first-time contributors.

## Development setup

```bash
git clone https://github.com/saizul/cf-purge-on-deploy.git
cd cf-purge-on-deploy
npm ci
npm run typecheck
npm run lint
npm test
npm run build && npm run test:dist
```

Node.js 20 or newer is required. You do not need a Cloudflare account: every test uses a fake `fetch`, and the git
tests use a fake `exec`. Try the CLI against your own repository without a token:

```bash
npm run build
node dist/esm/bin.js --dir public --base-url https://example.com --base HEAD~1 --verbose
```

## Project layout

| Path | Purpose |
| --- | --- |
| `src/cli.ts`, `src/bin.ts` | Argument parsing, output, exit codes |
| `src/config.ts` | Config types, validation and loading |
| `src/presets.ts` | `static`, `wordpress-theme`, `wordpress-plugin` presets |
| `src/glob.ts` | Dependency-free glob matcher |
| `src/template.ts` | `{placeholder}` templates and URL encoding |
| `src/mapper.ts` | Changed file to URLs, tags, hosts, prefixes |
| `src/normalize.ts` | Validation of URLs, hosts, prefixes and tags against Cloudflare's rules |
| `src/planner.ts` | Thresholds, batching, purge-everything fallback |
| `src/cloudflare.ts` | `purge_cache` client with retries and token redaction |
| `src/run.ts` | Sends a plan, reports partial failures |
| `src/git.ts`, `src/input.ts` | Changed files from git, files or stdin |
| `src/limits.ts` | Plan limits, with the documentation link |
| `action.yml` | Composite GitHub Action |
| `test/` | Vitest tests, `test/helpers/fake-fetch.ts` is the fake Cloudflare API |

## Ground rules

- **Do not invent API details.** Any new Cloudflare field, limit or error code needs a link to
  developers.cloudflare.com in the pull request. If you cannot find one, add it to "Verification status" in the
  README.
- **Dry run stays the default** everywhere: CLI, action and `executePlan`.
- **No secrets.** Never commit tokens or real zone IDs. Never log the token; use `redact()` for any text that could
  contain it. Fake tokens in tests are built from pieces so secret scanners stay quiet.
- **No network in tests.** Mock `fetch` with `test/helpers/fake-fetch.ts`.
- **Zero runtime dependencies.** Dev dependencies are fine.
- **Tests for every change.** `npm test` must pass on Node 20, 22 and 24.
- **Changelog.** Add a line under `[Unreleased]` in `CHANGELOG.md`.

## Good first issues

Each of these fits in an evening. Comment on the issue (or open one) before you start.

1. **JSON Schema for the config.** Write `schema/cf-purge.config.schema.json` from the types in `src/config.ts`, and a
   test that every file in `examples/` validates against it.
2. **Hugo preset.** Map `content/<section>/<slug>.md` to `/<section>/<slug>/` and the section list page.
3. **Jekyll preset.** Map `_posts/YYYY-MM-DD-slug.md` to the default permalink.
4. **`--since-tag`.** Diff against the most recent tag (`git describe --tags --abbrev=0`).
5. **`{slug}` placeholder.** A lowercase, dash-separated version of `{name}`, with tests for Bangla and other
   non-ASCII names.
6. **More WordPress asset extensions.** Check what popular themes enqueue and extend the list, with tests.
7. **Colour output.** Optional colours when stdout is a TTY, off with `NO_COLOR`.
8. **`--output-urls <file>`.** Write the planned URLs to a file for other tools.
9. **Parent-directory config lookup.** Find the config in a parent directory for monorepos.
10. **Example for GitLab CI.** A `.gitlab-ci.yml` snippet in `examples/` and the README.

## Commit messages

Short imperative subject line (`Add Hugo preset`, `Fix prefix encoding for spaces`), with details in the body when
needed.

## Releasing (maintainers)

1. Update the version in `package.json` and `src/version.ts`, and move `[Unreleased]` entries in `CHANGELOG.md`.
2. Tag `vX.Y.Z` and publish a GitHub release. The `Release` workflow tests, builds and attaches the `npm pack`
   tarball. Users of the action reference the tag (`saizul/cf-purge-on-deploy@vX.Y.Z`).
