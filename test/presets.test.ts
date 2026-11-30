import { describe, expect, it } from 'vitest';
import { expandPreset, expandPresets } from '../src/presets.js';
import { mapFile } from '../src/mapper.js';

describe('presets', () => {
  it('expands a static preset', () => {
    expect(expandPreset({ type: 'static', dir: './dist/' })).toEqual([
      { name: 'static:dist', match: 'dist/**', stripPrefix: 'dist/', urls: '{baseUrl}/{path}', indexHtml: true, cleanUrls: false },
    ]);
  });

  it('a static preset with an empty dir matches everything', () => {
    const [rule] = expandPreset({ type: 'static', dir: '', baseUrl: 'https://example.com', cleanUrls: true });
    expect(rule?.match).toBe('**');
    expect(rule?.stripPrefix).toBeUndefined();
    const m = mapFile('about.html', [rule!], {});
    expect(m.urls).toEqual(['https://example.com/about.html', 'https://example.com/about']);
  });

  it('maps WordPress theme assets with query-variant prefixes', () => {
    const rules = expandPreset({ type: 'wordpress-theme', slug: 'acme' });
    const m = mapFile('wp-content/themes/acme/assets/css/main.css', rules, { baseUrl: 'https://shop.example.com' });
    expect(m.urls).toEqual(['https://shop.example.com/wp-content/themes/acme/assets/css/main.css']);
    expect(m.prefixes).toEqual(['shop.example.com/wp-content/themes/acme/assets/css/main.css']);
  });

  it('ignores WordPress PHP templates by default', () => {
    const rules = expandPreset({ type: 'wordpress-theme', slug: 'acme' });
    const m = mapFile('wp-content/themes/acme/functions.php', rules, { baseUrl: 'https://x.test' });
    expect(m.status).toBe('ignored');
    expect(m.urls).toEqual([]);
  });

  it('can make PHP changes purge everything', () => {
    const rules = expandPreset({ type: 'wordpress-plugin', slug: 'acme-forms', php: 'purge-everything' });
    const m = mapFile('wp-content/plugins/acme-forms/includes/x.php', rules, { baseUrl: 'https://x.test' });
    expect(m.purgeEverything).toBe(true);
  });

  it('supports a repository that is the plugin itself, custom content path and extra extensions', () => {
    const rules = expandPreset({ type: 'wordpress-plugin', slug: 'acme-forms', path: '', contentPath: '/app/', extensions: ['.xml'], queryVariants: false });
    const css = mapFile('build/forms.css', rules, { baseUrl: 'https://x.test' });
    expect(css.urls).toEqual(['https://x.test/app/plugins/acme-forms/build/forms.css']);
    expect(css.prefixes).toEqual([]);
    expect(mapFile('data/feed.xml', rules, { baseUrl: 'https://x.test' }).status).toBe('matched');
    expect(mapFile('readme.md', rules, { baseUrl: 'https://x.test' }).status).toBe('unmatched');
  });

  it('expandPresets handles undefined', () => {
    expect(expandPresets(undefined)).toEqual([]);
  });
});
