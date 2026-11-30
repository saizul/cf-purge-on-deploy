import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ConfigError } from './errors.js';
import { isPlan, type CloudflarePlan } from './limits.js';
import { unknownPlaceholders } from './template.js';

/** One path-to-URL mapping rule. Rules are checked in order; the first match wins unless `continue` is set. */
export interface Rule {
  /** Optional label shown in the plan output. */
  name?: string;
  /** Glob(s) matched against repository-relative POSIX paths. */
  match: string | string[];
  /** Glob(s) that exclude a path from this rule. */
  exclude?: string | string[];
  /** Removed from the start of the path before `{path}` is filled, e.g. `public/`. */
  stripPrefix?: string;
  /** Overrides the top-level `baseUrl` for this rule. */
  baseUrl?: string;
  /** URL templates. Defaults to `{baseUrl}/{path}` when the rule has no other output. */
  urls?: string | string[];
  /** Cache-tag templates to purge. */
  tags?: string | string[];
  /** Hostname templates to purge. */
  hosts?: string | string[];
  /** Prefix templates to purge (hostname + path, no scheme). */
  prefixes?: string | string[];
  /** For `.../index.html`, also purge the directory URL `.../`. Default true. */
  indexHtml?: boolean;
  /** For `.../page.html`, also purge `.../page`. Default false. */
  cleanUrls?: boolean;
  /** Also purge each URL as a prefix so `?ver=` query-string variants are cleared. Default false. */
  queryVariants?: boolean;
  /** A matching change triggers purge everything. */
  purgeEverything?: boolean;
  /** A matching change is skipped (nothing purged for it). */
  ignore?: boolean;
  /** Keep checking later rules after this one matched. */
  continue?: boolean;
}

export interface StaticPreset {
  type: 'static';
  /** Build output directory as it appears in the changed paths, e.g. `dist` or `public`. Use `""` when paths are already relative to it. */
  dir: string;
  baseUrl?: string;
  cleanUrls?: boolean;
  indexHtml?: boolean;
}

export interface WordPressPreset {
  type: 'wordpress-theme' | 'wordpress-plugin';
  /** Theme or plugin directory name, e.g. `my-theme`. */
  slug: string;
  /** Where the theme/plugin lives in the repository. Defaults to `wp-content/themes/<slug>` or `wp-content/plugins/<slug>`. Use `""` if the repository is the theme. */
  path?: string;
  baseUrl?: string;
  /** URL path of wp-content on the site. Default `wp-content`. */
  contentPath?: string;
  /** Also purge each asset as a prefix to clear `?ver=` variants. Default true. */
  queryVariants?: boolean;
  /** What a changed PHP template should do. Default `ignore`. */
  php?: 'ignore' | 'purge-everything';
  /** Extra asset extensions to purge by URL. */
  extensions?: string[];
}

export type Preset = StaticPreset | WordPressPreset;

export interface AlwaysPurge {
  urls?: string[];
  tags?: string[];
  hosts?: string[];
  prefixes?: string[];
}

export type UnmatchedPolicy = 'ignore' | 'purge-everything' | 'error';

export interface PurgeConfig {
  /** Default site origin used by `{baseUrl}`, e.g. `https://example.com`. */
  baseUrl?: string;
  /** Your Cloudflare plan. Sets the per-request URL limit (100, or 500 on Enterprise). Default `free`. */
  plan?: CloudflarePlan;
  /** Purge everything when more than this many URLs would be purged. `false` disables. Default 500. */
  purgeEverythingThreshold?: number | false;
  /** What to do with changed files no rule matched. Default `ignore`. */
  unmatched?: UnmatchedPolicy;
  /** Globs that are dropped before any rule is checked. */
  ignore?: string[];
  rules?: Rule[];
  presets?: Preset[];
  /** Purged on every run that has at least one mapped change (e.g. sitemap, home page). */
  always?: AlwaysPurge;
}

export const DEFAULT_CONFIG_FILES = ['cf-purge.config.json', '.cf-purge.json'];

const RULE_KEYS = new Set([
  'name', 'match', 'exclude', 'stripPrefix', 'baseUrl', 'urls', 'tags', 'hosts', 'prefixes',
  'indexHtml', 'cleanUrls', 'queryVariants', 'purgeEverything', 'ignore', 'continue',
]);
const TOP_KEYS = new Set(['$schema', 'baseUrl', 'plan', 'purgeEverythingThreshold', 'unmatched', 'ignore', 'rules', 'presets', 'always']);
const UNMATCHED: readonly UnmatchedPolicy[] = ['ignore', 'purge-everything', 'error'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkStringList(value: unknown, where: string, { allowEmpty = true } = {}): void {
  if (typeof value === 'string') return;
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    throw new ConfigError(`${where} must be a string or an array of strings`);
  }
  if (!allowEmpty && value.length === 0) throw new ConfigError(`${where} must not be empty`);
}

function checkTemplates(value: unknown, where: string): void {
  if (value === undefined) return;
  checkStringList(value, where);
  const list = typeof value === 'string' ? [value] : (value as string[]);
  for (const t of list) {
    const unknown = unknownPlaceholders(t);
    if (unknown.length > 0) {
      throw new ConfigError(`${where} uses unknown placeholder {${unknown[0]}}. Supported: {path}, {file}, {dir}, {base}, {name}, {ext}, {baseUrl}`);
    }
  }
}

function checkBool(value: unknown, where: string): void {
  if (value !== undefined && typeof value !== 'boolean') throw new ConfigError(`${where} must be true or false`);
}

export function checkBaseUrl(value: unknown, where: string): void {
  if (value === undefined) return;
  if (typeof value !== 'string' || !/^https?:\/\/[^/\s]+/i.test(value)) {
    throw new ConfigError(`${where} must be an absolute http(s) URL such as https://example.com`);
  }
  try {
    new URL(value);
  } catch {
    throw new ConfigError(`${where} is not a valid URL: ${value}`);
  }
}

function validateRule(rule: unknown, where: string): void {
  if (!isObject(rule)) throw new ConfigError(`${where} must be an object`);
  for (const key of Object.keys(rule)) {
    if (!RULE_KEYS.has(key)) throw new ConfigError(`${where} has unknown key "${key}"`);
  }
  if (rule.match === undefined) throw new ConfigError(`${where}.match is required`);
  checkStringList(rule.match, `${where}.match`, { allowEmpty: false });
  if (rule.exclude !== undefined) checkStringList(rule.exclude, `${where}.exclude`);
  if (rule.name !== undefined && typeof rule.name !== 'string') throw new ConfigError(`${where}.name must be a string`);
  if (rule.stripPrefix !== undefined && typeof rule.stripPrefix !== 'string') throw new ConfigError(`${where}.stripPrefix must be a string`);
  checkBaseUrl(rule.baseUrl, `${where}.baseUrl`);
  for (const key of ['urls', 'tags', 'hosts', 'prefixes'] as const) checkTemplates(rule[key], `${where}.${key}`);
  for (const key of ['indexHtml', 'cleanUrls', 'queryVariants', 'purgeEverything', 'ignore', 'continue'] as const) {
    checkBool(rule[key], `${where}.${key}`);
  }
  if (rule.ignore === true && (rule.urls || rule.tags || rule.hosts || rule.prefixes || rule.purgeEverything)) {
    throw new ConfigError(`${where} sets ignore: true together with purge outputs; pick one`);
  }
}

function validatePreset(preset: unknown, where: string): void {
  if (!isObject(preset)) throw new ConfigError(`${where} must be an object`);
  const type = preset.type;
  if (type === 'static') {
    if (typeof preset.dir !== 'string') throw new ConfigError(`${where}.dir is required (use "" if paths are already relative to the build directory)`);
    checkBaseUrl(preset.baseUrl, `${where}.baseUrl`);
    checkBool(preset.cleanUrls, `${where}.cleanUrls`);
    checkBool(preset.indexHtml, `${where}.indexHtml`);
    return;
  }
  if (type === 'wordpress-theme' || type === 'wordpress-plugin') {
    if (typeof preset.slug !== 'string' || !/^[A-Za-z0-9._-]+$/.test(preset.slug)) {
      throw new ConfigError(`${where}.slug must be the theme or plugin directory name, e.g. "my-theme"`);
    }
    if (preset.path !== undefined && typeof preset.path !== 'string') throw new ConfigError(`${where}.path must be a string`);
    if (preset.contentPath !== undefined && typeof preset.contentPath !== 'string') throw new ConfigError(`${where}.contentPath must be a string`);
    checkBaseUrl(preset.baseUrl, `${where}.baseUrl`);
    checkBool(preset.queryVariants, `${where}.queryVariants`);
    if (preset.php !== undefined && preset.php !== 'ignore' && preset.php !== 'purge-everything') {
      throw new ConfigError(`${where}.php must be "ignore" or "purge-everything"`);
    }
    if (preset.extensions !== undefined) checkStringList(preset.extensions, `${where}.extensions`);
    return;
  }
  throw new ConfigError(`${where}.type must be "static", "wordpress-theme" or "wordpress-plugin"`);
}

/** Validates an untrusted value (usually parsed JSON) and returns it typed. */
export function validateConfig(raw: unknown, source = 'config'): PurgeConfig {
  if (!isObject(raw)) throw new ConfigError(`${source} must be a JSON object`);
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.has(key)) throw new ConfigError(`${source} has unknown key "${key}"`);
  }
  checkBaseUrl(raw.baseUrl, `${source}.baseUrl`);
  if (raw.plan !== undefined && (typeof raw.plan !== 'string' || !isPlan(raw.plan))) {
    throw new ConfigError(`${source}.plan must be one of free, pro, business, enterprise`);
  }
  const threshold = raw.purgeEverythingThreshold;
  if (threshold !== undefined && threshold !== false && (typeof threshold !== 'number' || !Number.isInteger(threshold) || threshold < 1)) {
    throw new ConfigError(`${source}.purgeEverythingThreshold must be a positive integer or false`);
  }
  if (raw.unmatched !== undefined && !UNMATCHED.includes(raw.unmatched as UnmatchedPolicy)) {
    throw new ConfigError(`${source}.unmatched must be one of ${UNMATCHED.join(', ')}`);
  }
  if (raw.ignore !== undefined) checkStringList(raw.ignore, `${source}.ignore`);
  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules)) throw new ConfigError(`${source}.rules must be an array`);
    raw.rules.forEach((r, i) => validateRule(r, `${source}.rules[${i}]`));
  }
  if (raw.presets !== undefined) {
    if (!Array.isArray(raw.presets)) throw new ConfigError(`${source}.presets must be an array`);
    raw.presets.forEach((p, i) => validatePreset(p, `${source}.presets[${i}]`));
  }
  if (raw.always !== undefined) {
    if (!isObject(raw.always)) throw new ConfigError(`${source}.always must be an object`);
    for (const key of Object.keys(raw.always)) {
      if (!['urls', 'tags', 'hosts', 'prefixes'].includes(key)) throw new ConfigError(`${source}.always has unknown key "${key}"`);
      const list = raw.always[key];
      if (!Array.isArray(list) || list.some((v) => typeof v !== 'string')) throw new ConfigError(`${source}.always.${key} must be an array of strings`);
    }
  }
  const rules = (raw.rules as unknown[] | undefined) ?? [];
  const presets = (raw.presets as unknown[] | undefined) ?? [];
  if (rules.length === 0 && presets.length === 0) {
    throw new ConfigError(`${source} needs at least one entry in "rules" or "presets"`);
  }
  return raw as PurgeConfig;
}

/** Parses JSON text into a validated config. */
export function parseConfig(text: string, source = 'config'): PurgeConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new ConfigError(`${source} is not valid JSON: ${(err as Error).message}`);
  }
  return validateConfig(raw, source);
}

/**
 * Loads a config file. With no explicit path, looks for `cf-purge.config.json`
 * then `.cf-purge.json` in `cwd`. Returns `undefined` if none exists.
 */
export async function loadConfig(path: string | undefined, cwd = process.cwd()): Promise<PurgeConfig | undefined> {
  if (path) {
    const full = resolve(cwd, path);
    let text: string;
    try {
      text = await readFile(full, 'utf8');
    } catch {
      throw new ConfigError(`Cannot read config file ${path}`);
    }
    return parseConfig(text, path);
  }
  for (const name of DEFAULT_CONFIG_FILES) {
    const full = resolve(cwd, name);
    if (existsSync(full)) return parseConfig(await readFile(full, 'utf8'), name);
  }
  return undefined;
}
