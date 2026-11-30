import { ConfigError } from './errors.js';

/** Values available to URL, tag, host and prefix templates. */
export interface TemplateVars {
  /** The path after `stripPrefix` was removed, e.g. `css/site.css`. */
  path: string;
  /** The original repository-relative path, e.g. `public/css/site.css`. */
  file: string;
  /** Directory of `path` without a trailing slash (empty for top-level files). */
  dir: string;
  /** File name with extension, e.g. `site.css`. */
  base: string;
  /** File name without its last extension, e.g. `site`. */
  name: string;
  /** Last extension without the dot, e.g. `css`. */
  ext: string;
  /** The configured `baseUrl` without a trailing slash. */
  baseUrl: string;
}

const PLACEHOLDER = /\{([a-zA-Z]+)\}/g;

export const TEMPLATE_KEYS: ReadonlyArray<keyof TemplateVars> = ['path', 'file', 'dir', 'base', 'name', 'ext', 'baseUrl'];

export function buildVars(file: string, path: string, baseUrl: string): TemplateVars {
  const slash = path.lastIndexOf('/');
  const dir = slash === -1 ? '' : path.slice(0, slash);
  const base = slash === -1 ? path : path.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  const name = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot + 1) : '';
  return { path, file, dir, base, name, ext, baseUrl: baseUrl.replace(/\/+$/, '') };
}

/** Fills `{placeholder}` values. Unknown placeholders are a configuration error. */
export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(PLACEHOLDER, (whole, key: string) => {
    if (!(TEMPLATE_KEYS as readonly string[]).includes(key)) {
      throw new ConfigError(`Unknown placeholder ${whole} in "${template}". Use one of: ${TEMPLATE_KEYS.map((k) => `{${k}}`).join(', ')}`);
    }
    return vars[key as keyof TemplateVars];
  });
}

/** Lists placeholders used in a template that are not supported. */
export function unknownPlaceholders(template: string): string[] {
  const unknown: string[] = [];
  for (const m of template.matchAll(PLACEHOLDER)) {
    const key = m[1] as string;
    if (!(TEMPLATE_KEYS as readonly string[]).includes(key)) unknown.push(key);
  }
  return unknown;
}

/**
 * Percent-encodes each path segment of a URL so file names with spaces or
 * non-ASCII characters become valid UTF-8 encoded URLs. Characters that are
 * already percent-encoded are left alone.
 */
export function encodeUrlPath(url: string): string {
  const match = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?(.*)$/i.exec(url);
  if (!match) return url;
  const origin = match[1] as string;
  const path = match[2] ?? '';
  const rest = match[3] ?? '';
  const encoded = path
    .split('/')
    .map((segment) => encodeURIComponent(safeDecode(segment)).replace(/%40/g, '@').replace(/%3A/gi, ':').replace(/%2B/gi, '+'))
    .join('/');
  return origin + encoded + rest;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
