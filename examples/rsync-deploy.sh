#!/usr/bin/env bash
# Deploy a build directory with rsync and purge exactly the files rsync transferred.
# The config only needs: { "baseUrl": "https://example.com", "presets": [{ "type": "static", "dir": "" }] }
set -euo pipefail

: "${CF_API_TOKEN:?set CF_API_TOKEN}"
: "${CF_ZONE_ID:?set CF_ZONE_ID}"

rsync -a --delete --out-format='%n' dist/ deploy@server:/var/www/site/ \
  | grep -v '/$' \
  | npx cf-purge-on-deploy --files-from - --yes
