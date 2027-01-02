/**
 * The projection window: the screen the audience sees. It renders only what the operator window
 * sends it and keeps no game state of its own. The one thing it initiates is a forwarded shortcut
 * key (#10): with the window focused, Space, R, B, and M are posted to the operator window as
 * `shortcut` messages, which it validates and applies, and F fullscreens this window itself. The
 * layout lives in {@link createProjectionDom}, which the single-screen mode reuses; the number
 * board sits on the right, and takes the whole screen in the `board` display mode. Each draw plays
 * its effect in place of the current number (see {@link createWindowEffectStage}); in the `board`
 * display mode the effect still runs, hidden, so the round settles with the same timing.
 */
import type { Messages } from '../i18n';
import { boardColorProperties } from './boardColors';
import { createWindowEffectStage } from './effectStage';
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
    stopping: (round) => link.stopping(round),
    settle: (round) => link.settle(round),
    stage: createWindowEffectStage(dom.effectContainer, messages),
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
    // #130: a resumed game opens a projection window of its own, so say that this one is stale.
    onOperatorClosed: () => dom.showNotice(messages.projectionOperatorClosed),
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (id) => window.clearInterval(id as number),
  });

  // #105: Chrome throttles the timers of a hidden page, so its effects settle late. Report the
  // visibility right away (a window opened as a background tab starts hidden) and on every change,
  // so the operator window can warn next to its connection status. The listener lives as long as
  // the page, like the keydown listener below, and needs no cleanup.
  const reportVisibility = () => link.visibility(document.visibilityState === 'hidden');
  document.addEventListener('visibilitychange', reportVisibility);
  reportVisibility();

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

  // Shortcut keys (#10): F fullscreens this window, and fullscreen needs a gesture in the window
  // that becomes fullscreen, so the projection window handles it itself, as the startup hint tells
  // the operator to do. Space, R, B, and M are forwarded to the operator window, which stays the
  // single source of truth: it validates the action and applies it to the game. The window lives
  // as long as this page, so the listener needs no cleanup.
  const onKeyDown = (event: KeyboardEvent) => {
    const action = shortcutFromEvent(event);
    if (action === null) {
      return;
    }
    if (action === 'fullscreen') {
      toggleFullscreen(document);
      return;
    }
    link.shortcut(action);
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
      effect: false,
      reachHighlight: false,
      announcement: messages.projectionNoOperator,
      digits: 2,
      board: null,
      boardPage: null,
      boardGrid: null,
    });
  }
}
