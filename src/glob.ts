/**
 * A small glob matcher with no dependencies. Paths are matched as POSIX,
 * repository-relative strings (for example `public/css/site.css`).
 *
 * Supported syntax:
 * - `*` matches any run of characters except `/`
 * - `**` matches any number of path segments (including none) when it is a whole segment
 * - `?` matches one character except `/`
 * - `[abc]`, `[a-z]`, `[!abc]` character classes
 * - `{a,b,c}` alternatives (may contain other glob syntax, may nest)
 *
 * Dotfiles are matched like any other file.
 */

const cache = new Map<string, RegExp>();

function escapeRegExp(ch: string): string {
  return /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch;
}

function findClosingBrace(glob: string, start: number): number {
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitAlternatives(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    if (ch === '\\') {
      current += ch + (body[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function translate(glob: string): string {
  let out = '';
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i] as string;
    if (ch === '\\') {
      const next = glob[i + 1];
      if (next !== undefined) out += escapeRegExp(next);
      i += 2;
      continue;
    }
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const prevIsBoundary = i === 0 || glob[i - 1] === '/';
        const after = glob[i + 2];
        if (prevIsBoundary && after === '/') {
          // `**/` -> zero or more whole segments
          out += '(?:[^/]*/)*';
          i += 3;
          continue;
        }
        if (prevIsBoundary && after === undefined) {
          // trailing `**` -> anything, including nested paths
          out += '.*';
          i += 2;
          continue;
        }
        // `**` inside a segment behaves like `*`
        out += '[^/]*';
        i += 2;
        continue;
      }
      out += '[^/]*';
      i++;
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      i++;
      continue;
    }
    if (ch === '[') {
      const end = glob.indexOf(']', i + 2);
      if (end === -1) {
        out += '\\[';
        i++;
        continue;
      }
      let body = glob.slice(i + 1, end);
      let negate = false;
      if (body.startsWith('!') || body.startsWith('^')) {
        negate = true;
        body = body.slice(1);
      }
      body = body.replace(/\\/g, '\\\\').replace(/]/g, '\\]');
      out += negate ? `[^/${body}]` : `[${body}]`;
      i = end + 1;
      continue;
    }
    if (ch === '{') {
      const end = findClosingBrace(glob, i);
      if (end === -1) {
        out += '\\{';
        i++;
        continue;
      }
      const alternatives = splitAlternatives(glob.slice(i + 1, end)).map(translate);
      out += `(?:${alternatives.join('|')})`;
      i = end + 1;
      continue;
    }
    out += escapeRegExp(ch);
    i++;
  }
  return out;
}

/** Compiles a glob into an anchored regular expression. Results are cached. */
export function globToRegExp(glob: string): RegExp {
  const cached = cache.get(glob);
  if (cached) return cached;
  const normalized = glob.startsWith('./') ? glob.slice(2) : glob;
  const re = new RegExp(`^${translate(normalized)}$`);
  cache.set(glob, re);
  return re;
}

/** Returns true when `path` matches `glob` (or any glob in the list). */
export function matchGlob(path: string, glob: string | readonly string[]): boolean {
  const normalized = normalizePath(path);
  const globs = typeof glob === 'string' ? [glob] : glob;
  return globs.some((g) => globToRegExp(g).test(normalized));
}

/** Converts Windows separators to `/` and removes a leading `./`. */
export function normalizePath(path: string): string {
  let p = path.trim().replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}
