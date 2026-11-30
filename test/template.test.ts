import { describe, expect, it } from 'vitest';
import { buildVars, encodeUrlPath, renderTemplate, unknownPlaceholders } from '../src/template.js';
import { ConfigError } from '../src/errors.js';

describe('templates', () => {
  it('builds path variables', () => {
    expect(buildVars('public/css/site.min.css', 'css/site.min.css', 'https://example.com/')).toEqual({
      path: 'css/site.min.css',
      file: 'public/css/site.min.css',
      dir: 'css',
      base: 'site.min.css',
      name: 'site.min',
      ext: 'css',
      baseUrl: 'https://example.com',
    });
  });

  it('handles top-level files and files without extension', () => {
    const v = buildVars('LICENSE', 'LICENSE', 'https://x.test');
    expect(v.dir).toBe('');
    expect(v.name).toBe('LICENSE');
    expect(v.ext).toBe('');
    expect(buildVars('.htaccess', '.htaccess', '').name).toBe('.htaccess');
  });

  it('renders placeholders', () => {
    const v = buildVars('content/blog/hello.md', 'blog/hello.md', 'https://example.com');
    expect(renderTemplate('{baseUrl}/{dir}/{name}/', v)).toBe('https://example.com/blog/hello/');
  });

  it('rejects unknown placeholders', () => {
    const v = buildVars('a', 'a', '');
    expect(() => renderTemplate('{baseUrl}/{slug}', v)).toThrow(ConfigError);
    expect(unknownPlaceholders('{path}/{slug}/{x}')).toEqual(['slug', 'x']);
  });

  it('percent-encodes path segments as UTF-8', () => {
    expect(encodeUrlPath('https://example.com/img/my photo.jpg')).toBe('https://example.com/img/my%20photo.jpg');
    expect(encodeUrlPath('https://example.com/বাংলা/ছবি.png')).toBe('https://example.com/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/%E0%A6%9B%E0%A6%AC%E0%A6%BF.png');
  });

  it('does not double-encode and keeps the query string', () => {
    expect(encodeUrlPath('https://example.com/a%20b.css?ver=1.2')).toBe('https://example.com/a%20b.css?ver=1.2');
  });
});
