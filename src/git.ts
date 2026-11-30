import { execFile } from 'node:child_process';
import { GitError } from './errors.js';

export type ExecFn = (file: string, args: string[], options: { cwd: string }) => Promise<{ stdout: string }>;

export const defaultExec: ExecFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { cwd: options.cwd, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || err.message).trim();
        reject(new GitError(detail));
        return;
      }
      resolve({ stdout });
    });
  });

const ZERO_SHA = /^0{40}$|^0{64}$/;

function checkRef(ref: string, label: string): void {
  if (!ref || ref.startsWith('-') || /\s/.test(ref) || ref.includes('..')) {
    throw new GitError(`Invalid ${label} ref "${ref}"`);
  }
  if (ZERO_SHA.test(ref)) {
    throw new GitError(
      `The ${label} ref is the all-zero SHA, which GitHub sends for the first push of a branch. There is no previous commit to diff against; pass --base explicitly or use --purge-everything.`,
    );
  }
}

export interface ChangedFilesOptions {
  base: string;
  head?: string;
  cwd?: string;
  /** Limit the diff to these paths. */
  paths?: string[];
  exec?: ExecFn;
}

/** Splits NUL-separated git output into paths. */
export function parseNulList(output: string): string[] {
  return output.split('\0').map((s) => s.trim()).filter(Boolean);
}

/**
 * Lists files that changed between two commits with
 * `git diff --name-only --no-renames -z <base> <head>`. Renames are reported as
 * the old and the new path so both URLs are purged. Deleted files are included.
 */
export async function getChangedFiles(options: ChangedFilesOptions): Promise<string[]> {
  const head = options.head ?? 'HEAD';
  checkRef(options.base, 'base');
  checkRef(head, 'head');
  const exec = options.exec ?? defaultExec;
  const cwd = options.cwd ?? process.cwd();
  for (const [ref, label] of [[options.base, 'base'], [head, 'head']] as const) {
    try {
      await exec('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd });
    } catch {
      throw new GitError(
        `Cannot find the ${label} commit "${ref}". In GitHub Actions, check out with fetch-depth: 0 (or at least 2) so the previous commit is available.`,
      );
    }
  }
  const args = ['diff', '--name-only', '--no-renames', '-z', options.base, head];
  if (options.paths && options.paths.length > 0) args.push('--', ...options.paths);
  const { stdout } = await exec('git', args, { cwd });
  return parseNulList(stdout);
}
