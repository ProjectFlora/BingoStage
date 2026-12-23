/**
 * Finds references to external origins in build output (#30).
 *
 * BingoStage must make no network requests at runtime, so the build fails if an emitted HTML, CSS,
 * or JS file names another origin. Build tooling only: this runs in Node.js during `vite build`.
 */

/**
 * URL prefixes that appear in the output but are never fetched, such as XML namespace URIs (for
 * example `http://www.w3.org/2000/svg` in `createElementNS`). Keep this list short and exact.
 */
export const ALLOWED_NON_FETCHED_PREFIXES: readonly string[] = ['http://www.w3.org/'];

/** The emitted files that are scanned, by extension. */
export function isScannedFile(fileName: string): boolean {
  return /\.(html|css|js|mjs)$/i.test(fileName);
}

/**
 * Absolute `http(s)://` URLs, and protocol-relative `//host` URLs that start a quoted string, a
 * CSS `url(...)`, or an `@import`. A bare `//` is not matched, so JS comments and regexes such as
 * `/\/\//` are not reported.
 */
const URL_PATTERN =
  /\bhttps?:\/\/[^\s"'`()<>\\]+|(?<=["'`(]\s*|@import\s+)\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`()<>\\]*/gi;

/** The external URLs in one file's content, in order of appearance, without the allowed ones. */
export function findExternalReferences(content: string): string[] {
  const found: string[] = [];
  for (const match of content.matchAll(URL_PATTERN)) {
    const url = match[0];
    if (!ALLOWED_NON_FETCHED_PREFIXES.some((prefix) => url.startsWith(prefix))) {
      found.push(url);
    }
  }
  return found;
}

/** One file's external references, for an error report. */
export interface ExternalReferenceReport {
  readonly fileName: string;
  readonly urls: readonly string[];
}

/** A build error message listing every file and URL. */
export function formatExternalReferenceError(reports: readonly ExternalReferenceReport[]): string {
  const lines = reports.flatMap((report) =>
    report.urls.map((url) => `  ${report.fileName}: ${url}`),
  );
  return [
    'The build output references external origins. BingoStage must run offline, so bundle the',
    'resource instead, or add a never-fetched URI to ALLOWED_NON_FETCHED_PREFIXES in',
    'tools/offline/externalOrigins.ts:',
    ...lines,
  ].join('\n');
}
