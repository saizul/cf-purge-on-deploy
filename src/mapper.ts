import type { PurgeConfig, Rule } from './config.js';
import { ConfigError } from './errors.js';
import { matchGlob, normalizePath } from './glob.js';
import { expandPresets } from './presets.js';
import { buildVars, renderTemplate } from './template.js';

export interface FileMapping {
  /** The changed path, normalized to POSIX form. */
  file: string;
  /** `matched`: at least one rule produced output; `ignored`: an ignore rule or top-level ignore glob; `unmatched`: no rule matched. */
  status: 'matched' | 'ignored' | 'unmatched';
  /** Names (or `rules[i]`) of the rules that matched. */
  rules: string[];
  urls: string[];
  tags: string[];
  hosts: string[];
  prefixes: string[];
  purgeEverything: boolean;
}

function toList(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : value;
}

/** Combines user rules (first) with rules expanded from presets (after). */
export function resolveRules(config: PurgeConfig): Rule[] {
  return [...(config.rules ?? []), ...expandPresets(config.presets)];
}

function ruleLabel(rule: Rule, index: number): string {
  return rule.name ?? `rules[${index}]`;
}

function hasOutput(rule: Rule): boolean {
  return Boolean(rule.urls || rule.tags || rule.hosts || rule.prefixes || rule.purgeEverything || rule.ignore);
}

/** Turns a URL into a prefix (host + path, no scheme, query or fragment). */
export function urlToPrefix(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '');
}

function applyRule(rule: Rule, file: string, defaultBaseUrl: string | undefined, label: string, out: FileMapping): void {
  if (rule.ignore) return;
  if (rule.purgeEverything) out.purgeEverything = true;

  let path = file;
  if (rule.stripPrefix) {
    const strip = normalizePath(rule.stripPrefix);
    if (path.startsWith(strip)) path = path.slice(strip.length);
  }
  const baseUrl = rule.baseUrl ?? defaultBaseUrl ?? '';
  const vars = buildVars(file, path, baseUrl);
  const urlTemplates = hasOutput(rule) ? toList(rule.urls) : ['{baseUrl}/{path}'];
  const needsBase = [...urlTemplates, ...toList(rule.prefixes)].some((t) => t.includes('{baseUrl}'));
  if (needsBase && !baseUrl) {
    throw new ConfigError(`Rule "${label}" uses {baseUrl} but no baseUrl is set (top-level, on the rule, or with --base-url)`);
  }

  const urls: string[] = [];
  for (const template of urlTemplates) {
    const url = renderTemplate(template, vars);
    urls.push(url);
    if (rule.indexHtml !== false && /(^|\/)index\.html?$/i.test(url.replace(/[?#].*$/, ''))) {
      urls.push(url.replace(/index\.html?(?=$|[?#])/i, ''));
    }
    if (rule.cleanUrls && /\.html?$/i.test(url) && !/(^|\/)index\.html?$/i.test(url)) {
      urls.push(url.replace(/\.html?$/i, ''));
    }
  }
  out.urls.push(...urls);
  if (rule.queryVariants) {
    for (const url of urls) out.prefixes.push(urlToPrefix(url));
  }
  for (const t of toList(rule.tags)) out.tags.push(renderTemplate(t, vars));
  for (const t of toList(rule.hosts)) out.hosts.push(renderTemplate(t, vars));
  for (const t of toList(rule.prefixes)) out.prefixes.push(renderTemplate(t, vars));
}

/** Maps one changed file through the rules. */
export function mapFile(fileInput: string, rules: readonly Rule[], config: Pick<PurgeConfig, 'baseUrl' | 'ignore'>): FileMapping {
  const file = normalizePath(fileInput);
  const out: FileMapping = { file, status: 'unmatched', rules: [], urls: [], tags: [], hosts: [], prefixes: [], purgeEverything: false };
  if (config.ignore && config.ignore.length > 0 && matchGlob(file, config.ignore)) {
    out.status = 'ignored';
    return out;
  }
  let matchedAny = false;
  let onlyIgnored = true;
  for (const [index, rule] of rules.entries()) {
    if (!matchGlob(file, toList(rule.match))) continue;
    if (rule.exclude && matchGlob(file, toList(rule.exclude))) continue;
    const label = ruleLabel(rule, index);
    matchedAny = true;
    out.rules.push(label);
    if (!rule.ignore) onlyIgnored = false;
    applyRule(rule, file, config.baseUrl, label, out);
    if (!rule.continue) break;
  }
  if (matchedAny) out.status = onlyIgnored ? 'ignored' : 'matched';
  return out;
}

/** Maps every changed file. Duplicate and empty paths are removed. */
export function mapFiles(files: readonly string[], config: PurgeConfig): FileMapping[] {
  const rules = resolveRules(config);
  const seen = new Set<string>();
  const result: FileMapping[] = [];
  for (const raw of files) {
    const file = normalizePath(raw);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    result.push(mapFile(file, rules, config));
  }
  return result;
}
