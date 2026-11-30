import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, parseConfig, validateConfig } from '../src/config.js';
import { ConfigError } from '../src/errors.js';

const minimal = { baseUrl: 'https://example.com', rules: [{ match: 'public/**', stripPrefix: 'public/' }] };

describe('validateConfig', () => {
  it('accepts a minimal config', () => {
    expect(validateConfig(minimal)).toEqual(minimal);
  });

  it('accepts a full config', () => {
    const cfg = {
      $schema: './schema.json',
      baseUrl: 'https://example.com',
      plan: 'enterprise',
      purgeEverythingThreshold: false,
      unmatched: 'error',
      ignore: ['**/*.md'],
      rules: [{ name: 'css', match: ['a/**', 'b/**'], exclude: 'a/x/**', urls: ['{baseUrl}/{path}'], tags: 'assets', cleanUrls: true, continue: true }],
      presets: [{ type: 'wordpress-theme', slug: 'twentytwentysix', php: 'purge-everything' }, { type: 'static', dir: 'dist' }],
      always: { urls: ['https://example.com/'], tags: ['home'] },
    };
    expect(() => validateConfig(cfg)).not.toThrow();
  });

  it.each([
    [[], 'must be a JSON object'],
    [{ rules: [] }, 'needs at least one entry'],
    [{ ...minimal, foo: 1 }, 'unknown key "foo"'],
    [{ ...minimal, baseUrl: 'example.com' }, 'absolute http(s) URL'],
    [{ ...minimal, plan: 'starter' }, 'plan must be one of'],
    [{ ...minimal, purgeEverythingThreshold: 0 }, 'positive integer or false'],
    [{ ...minimal, unmatched: 'warn' }, 'unmatched must be one of'],
    [{ rules: [{}] }, 'rules[0].match is required'],
    [{ rules: [{ match: [] }] }, 'must not be empty'],
    [{ rules: [{ match: 'a', url: 'x' }] }, 'unknown key "url"'],
    [{ rules: [{ match: 'a', urls: '{baseUrl}/{slug}' }] }, 'unknown placeholder {slug}'],
    [{ rules: [{ match: 'a', ignore: true, urls: 'x' }] }, 'pick one'],
    [{ rules: [{ match: 'a', cleanUrls: 'yes' }] }, 'must be true or false'],
    [{ presets: [{ type: 'hugo' }] }, 'type must be'],
    [{ presets: [{ type: 'static' }] }, 'dir is required'],
    [{ presets: [{ type: 'wordpress-plugin', slug: 'bad slug' }] }, 'slug must be'],
    [{ presets: [{ type: 'wordpress-theme', slug: 'x', php: 'purge' }] }, 'php must be'],
    [{ ...minimal, always: { files: [] } }, 'always has unknown key'],
    [{ ...minimal, always: { urls: 'x' } }, 'always.urls must be an array'],
  ])('rejects %j', (raw, message) => {
    expect(() => validateConfig(raw)).toThrow(ConfigError);
    expect(() => validateConfig(raw)).toThrow(message);
  });
});

describe('parseConfig / loadConfig', () => {
  it('reports invalid JSON with the file name', () => {
    expect(() => parseConfig('{ nope', 'my.json')).toThrow(/my\.json is not valid JSON/);
  });

  it('finds cf-purge.config.json in the working directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfp-'));
    writeFileSync(join(dir, 'cf-purge.config.json'), JSON.stringify(minimal));
    await expect(loadConfig(undefined, dir)).resolves.toEqual(minimal);
  });

  it('falls back to .cf-purge.json and returns undefined when nothing exists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfp-'));
    await expect(loadConfig(undefined, dir)).resolves.toBeUndefined();
    writeFileSync(join(dir, '.cf-purge.json'), JSON.stringify(minimal));
    await expect(loadConfig(undefined, dir)).resolves.toEqual(minimal);
  });

  it('throws a ConfigError for a missing explicit file', async () => {
    await expect(loadConfig('missing.json', tmpdir())).rejects.toThrow(/Cannot read config file missing\.json/);
  });
});
