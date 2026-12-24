/**
 * The precache list and cache version for the service worker (#30).
 *
 * Build tooling only: these functions run in Node.js during `vite build`, never in the app.
 */
import { createHash } from 'node:crypto';

/** The file name of the generated service worker. It is never precached itself. */
export const SERVICE_WORKER_FILE = 'sw.js';

/** The app shell, served for every navigation when offline. */
export const APP_SHELL_FILE = 'index.html';

/**
 * The files the service worker precaches, as URLs relative to its own location: the app shell
 * first, then every other emitted file in sorted order. Duplicates and the service worker itself
 * are left out.
 */
export function precacheEntries(fileNames: Iterable<string>): string[] {
  const names = new Set<string>();
  for (const name of fileNames) {
    if (name !== SERVICE_WORKER_FILE) {
      names.add(name);
    }
  }
  const rest = [...names].filter((name) => name !== APP_SHELL_FILE).sort();
  return names.has(APP_SHELL_FILE) ? [APP_SHELL_FILE, ...rest] : rest;
}

/** One emitted file: its name and its content. */
export interface BuildFile {
  readonly name: string;
  readonly content: string | Uint8Array;
}

/**
 * A short version that changes whenever any file's name or content changes, and stays the same for
 * an identical build. The service worker uses it in its cache name, so a new build gets a new
 * cache and the old one is deleted when the new worker activates.
 */
export function cacheVersion(files: Iterable<BuildFile>): string {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const hash = createHash('sha256');
  for (const file of sorted) {
    const content = typeof file.content === 'string' ? Buffer.from(file.content) : file.content;
    // Length-prefix each part so that different splits of the same bytes hash differently.
    hash.update(`${Buffer.byteLength(file.name)}:${file.name}:${content.byteLength}:`);
    hash.update(content);
  }
  return hash.digest('hex').slice(0, 12);
}
