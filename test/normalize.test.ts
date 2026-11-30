import { describe, expect, it } from 'vitest';
import { normalizeHost, normalizePrefix, normalizeTag, normalizeUrl, unique } from '../src/normalize.js';

describe('normalizeUrl', () => {
  it('lowercases the host, encodes the path, drops the fragment', () => {
    expect(normalizeUrl(' https://EXAMPLE.com/My File.css#top ')).toBe('https://example.com/My%20File.css');
  });
  it('keeps query strings (they are separate cache entries)', () => {
    expect(normalizeUrl('https://example.com/a.css?ver=1')).toBe('https://example.com/a.css?ver=1');
  });
  it('rejects relative URLs and wildcards', () => {
    expect(() => normalizeUrl('/a.css')).toThrow(/absolute/);
    expect(() => normalizeUrl('https://example.com/*.css')).toThrow(/Wildcards/);
  });
});

describe('normalizeHost', () => {
  it('accepts hostnames and URLs', () => {
    expect(normalizeHost('WWW.Example.com.')).toBe('www.example.com');
    expect(normalizeHost('https://cdn.example.com/x')).toBe('cdn.example.com');
  });
  it('rejects paths and junk', () => {
    expect(() => normalizeHost('example.com/a')).toThrow(/Invalid host/);
    expect(() => normalizeHost('exa mple.com')).toThrow(/Invalid host/);
  });
});

describe('normalizePrefix', () => {
  it('strips the scheme and lowercases the host but not the path', () => {
    expect(normalizePrefix('https://Example.com/Blog')).toBe('example.com/Blog');
  });
  it('accepts a bare hostname', () => {
    expect(normalizePrefix('example.com')).toBe('example.com');
  });
  it('rejects query strings, fragments and wildcards', () => {
    expect(() => normalizePrefix('example.com/foo?a=b')).toThrow(/query string/);
    expect(() => normalizePrefix('example.com/foo#x')).toThrow(/query string/);
    expect(() => normalizePrefix('example.com/foo/*')).toThrow(/wildcards/);
  });
  it('enforces the 31 path separator limit', () => {
    const ok = `example.com${'/a'.repeat(31)}`;
    expect(normalizePrefix(ok)).toBe(ok);
    expect(() => normalizePrefix(`example.com${'/a'.repeat(32)}`)).toThrow(/at most 31/);
  });
});

describe('normalizeTag', () => {
  it('trims and accepts printable ASCII', () => {
    expect(normalizeTag('  product-42 ')).toBe('product-42');
  });
  it('rejects empty, spaces, non-ASCII, commas and long tags', () => {
    expect(() => normalizeTag(' ')).toThrow(/empty/);
    expect(() => normalizeTag('a b')).toThrow(/printable ASCII/);
    expect(() => normalizeTag('ট্যাগ')).toThrow(/printable ASCII/);
    expect(() => normalizeTag('a,b')).toThrow(/commas/);
    expect(normalizeTag('x'.repeat(1024))).toHaveLength(1024);
    expect(() => normalizeTag('x'.repeat(1025))).toThrow(/at most 1024/);
  });
});

describe('unique', () => {
  it('keeps first-seen order and supports a key', () => {
    expect(unique(['b', 'a', 'b'])).toEqual(['b', 'a']);
    expect(unique(['Tag', 'tag', 'x'], (v) => v.toLowerCase())).toEqual(['Tag', 'x']);
  });
});
