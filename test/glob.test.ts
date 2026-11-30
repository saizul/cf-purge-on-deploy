import { describe, expect, it } from 'vitest';
import { globToRegExp, matchGlob, normalizePath } from '../src/glob.js';

describe('matchGlob', () => {
  it.each([
    ['public/**', 'public/index.html', true],
    ['public/**', 'public/a/b/c.css', true],
    ['public/**', 'src/index.html', false],
    ['*.css', 'site.css', true],
    ['*.css', 'css/site.css', false],
    ['**/*.css', 'site.css', true],
    ['**/*.css', 'a/b/site.css', true],
    ['assets/*/logo.png', 'assets/img/logo.png', true],
    ['assets/*/logo.png', 'assets/img/x/logo.png', false],
    ['file?.txt', 'file1.txt', true],
    ['file?.txt', 'file12.txt', false],
    ['**/*.{css,js}', 'theme/app.js', true],
    ['**/*.{css,js}', 'theme/app.ts', false],
    ['img/[abc].png', 'img/b.png', true],
    ['img/[!abc].png', 'img/d.png', true],
    ['img/[!abc].png', 'img/a.png', false],
    ['a/**/b', 'a/b', true],
    ['a/**/b', 'a/x/y/b', true],
    ['{docs,site}/**/*.{md,html}', 'site/blog/post.html', true],
    ['content/{blog/*,pages}/*.md', 'content/blog/2026/x.md', true],
  ])('%s vs %s -> %s', (glob, path, expected) => {
    expect(matchGlob(path, glob)).toBe(expected);
  });

  it('treats regex characters in globs literally', () => {
    expect(matchGlob('a+b(1).css', 'a+b(1).css')).toBe(true);
    expect(matchGlob('aab1.css', 'a+b(1).css')).toBe(false);
  });

  it('matches dotfiles', () => {
    expect(matchGlob('public/.well-known/security.txt', 'public/**')).toBe(true);
  });

  it('accepts an array of globs', () => {
    expect(matchGlob('x.js', ['*.css', '*.js'])).toBe(true);
    expect(matchGlob('x.md', ['*.css', '*.js'])).toBe(false);
  });

  it('normalizes Windows paths and a leading ./', () => {
    expect(normalizePath('.\\public\\a.css')).toBe('public/a.css');
    expect(matchGlob('./public/a.css', 'public/*.css')).toBe(true);
    expect(matchGlob('public/a.css', './public/*.css')).toBe(true);
  });

  it('caches compiled patterns', () => {
    expect(globToRegExp('a/**')).toBe(globToRegExp('a/**'));
  });
});
