/**
 * The projection window: the screen the audience sees. It renders only what the operator window
 * sends it and keeps no game state of its own. The layout lives in {@link createProjectionDom},
 * which the single-screen mode reuses; the number board sits on the right, and takes the whole
 * screen in the `board` display mode. The draw effects come later.
 */
import type { Messages } from '../i18n';
import { boardColorProperties } from './boardColors';
import { toggleFullscreen } from './fullscreen';
import { createProjectionDom } from './projectionDom';
import { createProjectionLink } from './projectionLink';
import { createProjectionRenderer } from './projectionRenderer';
import { shortcutFromEvent } from './shortcuts';

/**
 * Mounts the projection view. `operator` is the window that drives it: the opener for the
 * projection window, or the parent for the operator screen's preview frame.
 */
export function mountProjectionView(
  root: HTMLElement,
  messages: Messages,
  operator: Window | null = (window.opener as Window | null) ?? null,
): void {
  document.title = messages.projectionWindowTitle;
  root.classList.add('projection');
  // The board's state colors, as CSS custom properties for the stylesheet.
  for (const [name, value] of boardColorProperties()) {
    root.style.setProperty(name, value);
  }

  const dom = createProjectionDom(root, messages);

  const renderer = createProjectionRenderer({
    messages,
    show: dom.show,
    onDisplayMode: dom.setDisplayMode,
    settle: (round) => link.settle(round),
  });

  const link = createProjectionLink({
    origin: window.location.origin,
    opener: operator,
    addMessageListener: (listener) => {
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    logger: console,
    onMessage: (message) => renderer.render(message),
  });

  // Closing or reloading this window: let the operator window know at once. A page restored from
  // the back/forward cache asks for the state again, since it may have missed messages. The
  // operator window settled any effect that was running when this window left, so drop it first.
  window.addEventListener('pagehide', () => link.goodbye());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      renderer.reconnect();
      link.hello();
    }
  });

  // F toggles this window's fullscreen (#10): fullscreen needs a gesture in the window that
  // becomes fullscreen, so the projection window handles the key itself, as the startup hint
  // tells the operator to do. The window lives as long as this page, so the listener needs no
  // cleanup.
  const onKeyDown = (event: KeyboardEvent) => {
    if (shortcutFromEvent(event) === 'fullscreen') {
      toggleFullscreen(document);
    }
  };
  window.addEventListener('keydown', onKeyDown);

  if (link.hasOperator) {
    renderer.showWaiting();
  } else {
    dom.show({
      current: null,
      message: messages.projectionNoOperator,
      status: '',
      recent: [],
      displayMode: '',
      digits: 2,
      board: null,
    });
  }
}
