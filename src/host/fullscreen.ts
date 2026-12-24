/**
 * The fullscreen toggle of the projection window and the single-screen mode (#10), best effort
 * like the startup screen's request: the game runs without fullscreen, the browser may refuse (no
 * API, or no user activation), and a refusal is not an error. The document is injected, so the
 * toggle is tested without a DOM.
 */

/** The parts of a `Document` the toggle uses. A real `Document` fits. */
export interface FullscreenDocumentLike {
  /** The element that is fullscreen, or `null` when the document is not fullscreen. */
  readonly fullscreenElement: unknown;
  readonly documentElement: { requestFullscreen(): Promise<void> };
  exitFullscreen(): Promise<void>;
}

const ignore = (): void => {};

/**
 * Enters fullscreen when the document is not fullscreen, and leaves it when it is. Never throws: a
 * browser without the Fullscreen API, or a call the browser refuses, leaves the page as it is.
 */
export function toggleFullscreen(doc: FullscreenDocumentLike): void {
  try {
    const result =
      doc.fullscreenElement === null || doc.fullscreenElement === undefined
        ? doc.documentElement.requestFullscreen()
        : doc.exitFullscreen();
    void Promise.resolve(result).catch(ignore);
  } catch {
    // The browser has no Fullscreen API, or the call threw: fullscreen is best effort.
  }
}
