import { describe, expect, it, vi } from 'vitest';
import { type FullscreenDocumentLike, toggleFullscreen } from './fullscreen';

const refused = (): Promise<void> => Promise.reject(new Error('refused'));

describe('toggleFullscreen', () => {
  it('requests fullscreen when the document is not fullscreen', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const exitFullscreen = vi.fn(() => Promise.resolve());
    toggleFullscreen({
      fullscreenElement: null,
      documentElement: { requestFullscreen },
      exitFullscreen,
    });
    expect(requestFullscreen).toHaveBeenCalledOnce();
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('treats an undefined fullscreenElement as not fullscreen', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    toggleFullscreen({
      fullscreenElement: undefined,
      documentElement: { requestFullscreen },
      exitFullscreen: () => Promise.resolve(),
    });
    expect(requestFullscreen).toHaveBeenCalledOnce();
  });

  it('exits fullscreen when the document is fullscreen', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const exitFullscreen = vi.fn(() => Promise.resolve());
    toggleFullscreen({
      fullscreenElement: { fake: 'element' },
      documentElement: { requestFullscreen },
      exitFullscreen,
    });
    expect(exitFullscreen).toHaveBeenCalledOnce();
    expect(requestFullscreen).not.toHaveBeenCalled();
  });

  it('does not throw when the browser refuses', () => {
    expect(() =>
      toggleFullscreen({
        fullscreenElement: null,
        documentElement: { requestFullscreen: refused },
        exitFullscreen: refused,
      }),
    ).not.toThrow();
    expect(() =>
      toggleFullscreen({
        fullscreenElement: { fake: 'element' },
        documentElement: { requestFullscreen: () => Promise.resolve() },
        exitFullscreen: refused,
      }),
    ).not.toThrow();
  });

  it('does not throw when the Fullscreen API is missing', () => {
    expect(() =>
      toggleFullscreen({
        fullscreenElement: null,
        documentElement: {},
        exitFullscreen: () => Promise.resolve(),
      } as FullscreenDocumentLike),
    ).not.toThrow();
  });
});
