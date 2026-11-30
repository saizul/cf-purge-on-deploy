// Use cf-purge-on-deploy as a library from your own deploy script.
// Run: node examples/library.mjs            (dry run, prints the plan)
//      CF_API_TOKEN=... CF_ZONE_ID=... node examples/library.mjs --yes
import { CloudflareClient, createPlan, executePlan } from 'cf-purge-on-deploy';

const changed = ['public/index.html', 'public/css/site.css', 'public/blog/hello/index.html'];
const plan = createPlan(changed, {
  baseUrl: 'https://example.com',
  presets: [{ type: 'static', dir: 'public' }],
});

console.log(plan.mode, plan.urls);

if (process.argv.includes('--yes')) {
  const client = new CloudflareClient({ apiToken: process.env.CF_API_TOKEN, zoneId: process.env.CF_ZONE_ID });
  const result = await executePlan(plan, client, { dryRun: false });
  console.log(`purged in ${result.completed.length} request(s)`);
}
