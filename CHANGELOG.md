# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-30

### Added

- CLI `cf-purge-on-deploy` that maps changed files to URLs and purges them with the Cloudflare `purge_cache` API.
- Changed files from `git diff --name-only --no-renames` (renames purge both paths), `--files-from` a file or
  stdin, or arguments.
- JSON config with ordered path rules: globs, `exclude`, `stripPrefix`, URL/tag/host/prefix templates,
  `indexHtml`, `cleanUrls`, `queryVariants`, `purgeEverything`, `ignore`, `continue`.
- Presets: `static`, `wordpress-theme`, `wordpress-plugin` (with `?ver=` variants purged by prefix).
- Batching to documented per-request limits (100 URLs, 500 on Enterprise; 100 tags, hosts or prefixes).
- Purge-everything fallback above a threshold (default 500 URLs), on `purgeEverything` rules, or for unmatched
  files.
- Retries with exponential backoff and jitter for 429, 5xx, error 1134 and network errors, honouring `Retry-After`.
- Dry run by default, `--yes` to purge. Token from `CF_API_TOKEN` only and redacted everywhere.
- `--json` and `--github-output` output, and a composite GitHub Action with `mode`, `urls`, `requests`, `dry-run`
  outputs.
- Typed library API (ESM and CommonJS) with no runtime dependencies.

[Unreleased]: https://github.com/saizul/cf-purge-on-deploy/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/saizul/cf-purge-on-deploy/releases/tag/v0.1.0
