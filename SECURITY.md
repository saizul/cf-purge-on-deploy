# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | yes |

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Report privately through
[GitHub private vulnerability reporting](https://github.com/saizul/cf-purge-on-deploy/security/advisories/new).
Include the affected version, a description, steps to reproduce and the impact you expect. You should get a reply
within 7 days. Once a fix is released, the advisory is published with credit to the reporter unless you prefer
otherwise.

Never include a real Cloudflare API token in a report. If a token may have leaked, roll it at
<https://dash.cloudflare.com/profile/api-tokens> before anything else.

## Scope

In scope: anything in this package or `action.yml` that could leak the API token (in logs, errors, JSON output or
the GitHub Actions log), purge when the user did not pass `--yes`, inject shell commands through action inputs or git
refs, or send requests to a host other than the configured API base.

Out of scope: Cloudflare itself, your zone settings, and tokens with more permissions than Cache Purge.

## Hardening notes for users

- Create a token with only **Zone > Cache Purge** for the zones you deploy.
- Store it as a CI secret and pass it with `api-token: ${{ secrets.CF_API_TOKEN }}`, never as a command-line flag.
- Run without `yes` first and read the plan before turning purging on.
