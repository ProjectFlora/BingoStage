import { describe, expect, it } from 'vitest';
import { cacheVersion, precacheEntries } from './precache.ts';

describe('precacheEntries', () => {
  it('puts the app shell first and sorts the rest', () => {
    expect(precacheEntries(['assets/b.js', 'index.html', 'assets/a.css'])).toEqual([
      'index.html',
      'assets/a.css',
      'assets/b.js',
    ]);
  });

  it('leaves out the service worker and duplicates', () => {
    expect(precacheEntries(['sw.js', 'assets/a.js', 'assets/a.js'])).toEqual(['assets/a.js']);
  });

  it('returns an empty list for no files', () => {
    expect(precacheEntries([])).toEqual([]);
  });
});

describe('cacheVersion', () => {
  const files = [
    { name: 'index.html', content: '<html></html>' },
    { name: 'assets/a.js', content: new Uint8Array([1, 2, 3]) },
  ];

  it('is a 12-character hex string', () => {
    expect(cacheVersion(files)).toMatch(/^[0-9a-f]{12}$/);
  });

  it('does not depend on the file order', () => {
    expect(cacheVersion([...files].reverse())).toBe(cacheVersion(files));
  });

  it('changes when a file content changes', () => {
    const changed = [files[0]!, { name: 'assets/a.js', content: new Uint8Array([1, 2, 4]) }];
    expect(cacheVersion(changed)).not.toBe(cacheVersion(files));
  });

  it('changes when a file is renamed', () => {
    const renamed = [files[0]!, { name: 'assets/b.js', content: new Uint8Array([1, 2, 3]) }];
    expect(cacheVersion(renamed)).not.toBe(cacheVersion(files));
  });

  it('tells apart different splits of the same bytes', () => {
    expect(cacheVersion([{ name: 'a', content: 'bc' }])).not.toBe(
      cacheVersion([{ name: 'ab', content: 'c' }]),
    );
  });
});
