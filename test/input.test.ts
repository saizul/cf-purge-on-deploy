import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parseFileList, readFileList } from '../src/input.js';

describe('file lists', () => {
  it('parses newline, CRLF and NUL separated lists, skipping comments', () => {
    expect(parseFileList('a.css\r\n\n# comment\n  b.js  \0c.html')).toEqual(['a.css', 'b.js', 'c.html']);
  });

  it('reads stdin for "-"', async () => {
    await expect(readFileList('-', Readable.from(['public/a.css\n', 'public/b.css\n']))).resolves.toEqual(['public/a.css', 'public/b.css']);
  });

  it('reads a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfp-'));
    const p = join(dir, 'list.txt');
    writeFileSync(p, 'x\ny\n');
    await expect(readFileList(p, Readable.from([]))).resolves.toEqual(['x', 'y']);
  });

  it('reports a missing file', async () => {
    await expect(readFileList('/nope/list.txt', Readable.from([]))).rejects.toThrow(/Cannot read file list/);
  });
});
