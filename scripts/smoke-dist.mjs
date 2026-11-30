// Verifies the ESM build loads through the package "exports" map.
import assert from 'node:assert/strict';
import { createPlan, CLOUDFLARE_API_BASE, VERSION } from 'cf-purge-on-deploy';

assert.equal(CLOUDFLARE_API_BASE, 'https://api.cloudflare.com/client/v4');
const plan = createPlan(['public/index.html'], { baseUrl: 'https://example.com', presets: [{ type: 'static', dir: 'public' }] });
assert.deepEqual(plan.urls, ['https://example.com/index.html', 'https://example.com/']);
console.log(`esm ok (${VERSION})`);
