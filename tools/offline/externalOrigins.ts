/**
 * Finds references to external origins in build output (#30).
 *
 * BingoStage must make no network requests at runtime, so the build fails if an emitted HTML, CSS,
 * or JS file names another origin. Build tooling only: this runs in Node.js during `vite build`.
 */

/**
 * URLs that appear in the output but are never fetched: the XML namespace identifiers (for example
 * `http://www.w3.org/2000/svg` in `createElementNS`). A reference is allowed only when it equals one
 * of these exactly, so a real resource on the same host, such as `http://www.w3.org/x.css`, is
 * still reported. Keep this list short.
 */
export const ALLOWED_NON_FETCHED_URLS: ReadonlySet<string> = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/2000/xmlns/',
]);

/** The emitted files that are scanned, by extension. */
export function isScannedFile(fileName: string): boolean {
  return /\.(html|css|js|mjs)$/i.test(fileName);
}

/**
 * Absolute `http(s)://` URLs, and protocol-relative `//host` URLs that start a quoted string, a
 * CSS `url(...)`, an `@import`, an unquoted HTML attribute value inside a tag (such as
 * `<link href=//cdn/a.css>`), or a later candidate of a `srcset` or `imagesrcset` attribute (such as
 * `srcset="./a.png 1x, //cdn/b.png 2x"`). The host may be a single label, such as `//cdn/a.woff2`,
 * or a bracketed IPv6 address, such as `//[2001:db8::1]/a.png`. A bare `//` is not matched, so JS
 * comments and regexes such as `/\/\//` are not reported.
 */
const URL_PATTERN =
  /\bhttps?:\/\/[^\s"'`()<>\\]+|(?<=["'`(]\s*|@import\s+|<[a-z][^<>]*\s[\w:.-]+\s*=\s*|srcset\s*=\s*["']?[^"'<>]*,\s*)\/\/(?:[a-z0-9]|\[[0-9a-f:.]*:[0-9a-f:.]*\])[^\s"'`()<>\\]*/gi;

/** The external URLs in one file's content, in order of appearance, without the allowed ones. */
export function findExternalReferences(content: string): string[] {
  const found: string[] = [];
  for (const match of content.matchAll(URL_PATTERN)) {
    const url = match[0];
    if (!ALLOWED_NON_FETCHED_URLS.has(url)) {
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
    'resource instead, or add a never-fetched URI to ALLOWED_NON_FETCHED_URLS in',
    'tools/offline/externalOrigins.ts:',
    ...lines,
  ].join('\n');
}
