import { readFile } from 'node:fs/promises';
import { ConfigError } from './errors.js';

/** Splits a newline- or NUL-separated file list. Blank lines and `#` comments are dropped. */
export function parseFileList(text: string): string[] {
  return text
    .split(/[\r\n\0]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

/** Reads all of a readable stream as UTF-8. */
export async function readStream(stream: AsyncIterable<unknown>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads a file list from a path, or from `stdin` when the path is `-`. */
export async function readFileList(path: string, stdin: AsyncIterable<unknown>): Promise<string[]> {
  if (path === '-') return parseFileList(await readStream(stdin));
  try {
    return parseFileList(await readFile(path, 'utf8'));
  } catch {
    throw new ConfigError(`Cannot read file list ${path}`);
  }
}
