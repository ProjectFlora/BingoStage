/**
 * The Vite plugin that makes the production build work offline (#30).
 *
 * On `vite build` it:
 * - fails the build if an emitted HTML, CSS, or JS file references an external origin
 * - emits `sw.js`, a service worker that precaches every emitted file
 *
 * It does nothing in the dev server, where no service worker is registered.
 */
import type { Plugin } from 'vite';
import {
  findExternalReferences,
  formatExternalReferenceError,
  isScannedFile,
  type ExternalReferenceReport,
} from './externalOrigins.ts';
import { type BuildFile, cacheVersion, precacheEntries, SERVICE_WORKER_FILE } from './precache.ts';
import { serviceWorkerSource } from './serviceWorkerSource.ts';

export function offlinePlugin(): Plugin {
  return {
    name: 'bingostage-offline',
    apply: 'build',
    // Run after Vite has emitted index.html and every asset, so the bundle is complete.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files: BuildFile[] = Object.values(bundle).map((item) => ({
        name: item.fileName,
        content: item.type === 'chunk' ? item.code : item.source,
      }));

      const reports: ExternalReferenceReport[] = [];
      for (const file of files) {
        if (isScannedFile(file.name)) {
          const content =
            typeof file.content === 'string'
              ? file.content
              : Buffer.from(file.content).toString('utf8');
          const urls = findExternalReferences(content);
          if (urls.length > 0) {
            reports.push({ fileName: file.name, urls });
          }
        }
      }
      if (reports.length > 0) {
        this.error(formatExternalReferenceError(reports));
      }

      this.emitFile({
        type: 'asset',
        fileName: SERVICE_WORKER_FILE,
        source: serviceWorkerSource({
          version: cacheVersion(files),
          entries: precacheEntries(files.map((file) => file.name)),
        }),
      });
    },
  };
}
