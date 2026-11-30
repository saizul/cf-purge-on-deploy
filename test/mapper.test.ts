import { describe, expect, it } from 'vitest';
import { mapFile, mapFiles, resolveRules, urlToPrefix } from '../src/mapper.js';
import { ConfigError } from '../src/errors.js';
import type { PurgeConfig } from '../src/config.js';

const base = 'https://example.com';

describe('mapFile', () => {
  it('uses {baseUrl}/{path} when a rule has no outputs', () => {
    const m = mapFile('public/css/a.css', [{ match: 'public/**', stripPrefix: 'public/' }], { baseUrl: base });
    expect(m).toMatchObject({ status: 'matched', urls: ['https://example.com/css/a.css'], rules: ['rules[0]'] });
  });

  it('adds the directory URL for index.html', () => {
    const m = mapFile('public/blog/index.html', [{ match: 'public/**', stripPrefix: 'public/' }], { baseUrl: base });
    expect(m.urls).toEqual(['https://example.com/blog/index.html', 'https://example.com/blog/']);
  });

  it('can turn the index.html variant off', () => {
    const m = mapFile('public/index.html', [{ match: 'public/**', stripPrefix: 'public/', indexHtml: false }], { baseUrl: base });
    expect(m.urls).toEqual(['https://example.com/index.html']);
  });

  it('adds clean URLs for .html pages', () => {
    const m = mapFile('out/about.html', [{ match: 'out/**', stripPrefix: 'out/', cleanUrls: true }], { baseUrl: base });
    expect(m.urls).toEqual(['https://example.com/about.html', 'https://example.com/about']);
  });

  it('maps content files to pretty URLs with tags', () => {
    const rules = [{ name: 'posts', match: 'content/blog/*.md', urls: ['{baseUrl}/blog/{name}/', '{baseUrl}/blog/'], tags: 'post-{name}' }];
    const m = mapFile('content/blog/hello-world.md', rules, { baseUrl: base });
    expect(m.urls).toEqual(['https://example.com/blog/hello-world/', 'https://example.com/blog/']);
    expect(m.tags).toEqual(['post-hello-world']);
    expect(m.rules).toEqual(['posts']);
  });

  it('stops at the first matching rule unless continue is set', () => {
    const rules = [
      { name: 'a', match: '**/*.css', tags: 'css', continue: true },
      { name: 'b', match: 'public/**', stripPrefix: 'public/' },
      { name: 'c', match: '**', hosts: 'example.com' },
    ];
    const m = mapFile('public/x.css', rules, { baseUrl: base });
    expect(m.rules).toEqual(['a', 'b']);
    expect(m.tags).toEqual(['css']);
    expect(m.urls).toEqual(['https://example.com/x.css']);
    expect(m.hosts).toEqual([]);
  });

  it('honours exclude', () => {
    const rules = [{ match: 'public/**', exclude: 'public/drafts/**', stripPrefix: 'public/' }];
    expect(mapFile('public/drafts/x.html', rules, { baseUrl: base }).status).toBe('unmatched');
  });

  it('marks top-level ignore globs and ignore rules as ignored', () => {
    expect(mapFile('README.md', [{ match: '**' }], { baseUrl: base, ignore: ['*.md'] }).status).toBe('ignored');
    expect(mapFile('src/a.ts', [{ match: 'src/**', ignore: true }], { baseUrl: base }).status).toBe('ignored');
  });

  it('uses a per-rule baseUrl and requires one when {baseUrl} is used', () => {
    const m = mapFile('cdn/a.js', [{ match: 'cdn/**', stripPrefix: 'cdn/', baseUrl: 'https://cdn.example.com/' }], { baseUrl: base });
    expect(m.urls).toEqual(['https://cdn.example.com/a.js']);
    expect(() => mapFile('a.js', [{ match: '**' }], {})).toThrow(ConfigError);
  });

  it('emits prefixes, hosts and query-variant prefixes', () => {
    const rules = [{ match: 'x/**', stripPrefix: 'x/', urls: '{baseUrl}/{path}', queryVariants: true, prefixes: 'example.com/{dir}', hosts: 'static.example.com' }];
    const m = mapFile('x/js/app.js', rules, { baseUrl: base });
    expect(m.prefixes).toEqual(['example.com/js/app.js', 'example.com/js']);
    expect(m.hosts).toEqual(['static.example.com']);
  });

  it('flags purgeEverything rules', () => {
    const m = mapFile('layouts/base.html', [{ match: 'layouts/**', purgeEverything: true }], {});
    expect(m.purgeEverything).toBe(true);
    expect(m.urls).toEqual([]);
  });
});

describe('mapFiles / resolveRules', () => {
  it('de-duplicates and skips empty paths', () => {
    const cfg: PurgeConfig = { baseUrl: base, rules: [{ match: '**' }] };
    expect(mapFiles(['a.css', './a.css', '', '  '], cfg).map((m) => m.file)).toEqual(['a.css']);
  });

  it('puts user rules before preset rules', () => {
    const rules = resolveRules({ rules: [{ name: 'mine', match: '**' }], presets: [{ type: 'static', dir: 'dist' }] });
    expect(rules.map((r) => r.name)).toEqual(['mine', 'static:dist']);
  });

  it('urlToPrefix strips scheme, query and fragment', () => {
    expect(urlToPrefix('https://Example.com/a/b.css?ver=2#x')).toBe('Example.com/a/b.css');
  });
});
