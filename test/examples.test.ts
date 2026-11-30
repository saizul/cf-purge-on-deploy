import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { createPlan } from '../src/planner.js';

const dir = fileURLToPath(new URL('../examples', import.meta.url));
const configs = readdirSync(dir).filter((f) => f.endsWith('.config.json'));

describe('example configs', () => {
  it('there are example configs', () => {
    expect(configs.length).toBeGreaterThanOrEqual(3);
  });

  it.each(configs)('%s is valid', (name) => {
    expect(() => parseConfig(readFileSync(join(dir, name), 'utf8'), name)).not.toThrow();
  });

  it('content-site maps a post to its pretty URL, the index and a tag', () => {
    const cfg = parseConfig(readFileSync(join(dir, 'content-site.config.json'), 'utf8'));
    const plan = createPlan(['content/blog/eid-sale.md', 'README.md'], cfg);
    expect(plan.urls).toEqual(['https://blog.example.com/blog/eid-sale/', 'https://blog.example.com/blog/', 'https://blog.example.com/']);
    expect(plan.tags).toEqual(['post-eid-sale']);
  });

  it('wordpress-theme purges everything when theme.json changes', () => {
    const cfg = parseConfig(readFileSync(join(dir, 'wordpress-theme.config.json'), 'utf8'));
    expect(createPlan(['wp-content/themes/acme/theme.json'], cfg).mode).toBe('everything');
    expect(createPlan(['wp-content/plugins/acme-blocks/build/index.js'], cfg).urls).toEqual([
      'https://shop.example.com/wp-content/plugins/acme-blocks/build/index.js',
    ]);
  });
});
