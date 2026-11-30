import { describe, expect, it, vi } from 'vitest';
import { getChangedFiles, parseNulList, type ExecFn } from '../src/git.js';
import { GitError } from '../src/errors.js';

function fakeExec(diffOutput: string, failRevParse?: string): { exec: ExecFn; calls: string[][] } {
  const calls: string[][] = [];
  const exec: ExecFn = vi.fn(async (_file: string, args: string[]) => {
    calls.push(args);
    if (args[0] === 'rev-parse') {
      if (failRevParse && args.at(-1)?.startsWith(failRevParse)) throw new GitError('fatal');
      return { stdout: 'sha\n' };
    }
    return { stdout: diffOutput };
  });
  return { exec, calls };
}

describe('getChangedFiles', () => {
  it('runs git diff --name-only --no-renames -z and parses NUL output', async () => {
    const { exec, calls } = fakeExec('public/a.css\0public/my file.html\0old/name.js\0');
    const files = await getChangedFiles({ base: 'abc123', exec, cwd: '/repo' });
    expect(files).toEqual(['public/a.css', 'public/my file.html', 'old/name.js']);
    expect(calls.at(-1)).toEqual(['diff', '--name-only', '--no-renames', '-z', 'abc123', 'HEAD']);
  });

  it('passes head and path filters', async () => {
    const { exec, calls } = fakeExec('');
    await getChangedFiles({ base: 'v1.0.0', head: 'v1.1.0', paths: ['public'], exec });
    expect(calls.at(-1)).toEqual(['diff', '--name-only', '--no-renames', '-z', 'v1.0.0', 'v1.1.0', '--', 'public']);
  });

  it('explains the all-zero SHA GitHub sends on a new branch', async () => {
    const { exec } = fakeExec('');
    await expect(getChangedFiles({ base: '0'.repeat(40), exec })).rejects.toThrow(/first push of a branch/);
  });

  it('rejects refs that look like options', async () => {
    const { exec } = fakeExec('');
    await expect(getChangedFiles({ base: '--output=/tmp/x', exec })).rejects.toThrow(GitError);
    await expect(getChangedFiles({ base: 'a..b', exec })).rejects.toThrow(GitError);
  });

  it('suggests fetch-depth when a commit is missing', async () => {
    const { exec } = fakeExec('', 'deadbeef');
    await expect(getChangedFiles({ base: 'deadbeef', exec })).rejects.toThrow(/fetch-depth: 0/);
  });

  it('parseNulList drops empty entries', () => {
    expect(parseNulList('\0a\0\0b\0')).toEqual(['a', 'b']);
  });
});
