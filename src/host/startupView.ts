/**
 * The startup screen (#27): the first screen of the operator and single-screen views. It shows the
 * app name and the offline note, offers to resume the saved game or start a new one, and starts a
 * session from one user gesture that unlocks audio; single-screen mode also asks for fullscreen.
 *
 * The decisions about what to show and what a choice means live in `startupScreen.ts`; this module
 * builds the DOM and wires the browser services: the game store, the settings store, the
 * sound manager, and fullscreen.
 */
import {
  createGameStore,
  createSettingsStore,
  type LoadResult,
  type SettingsLoadResult,
} from '../core';
import type { Locale, Messages } from '../i18n';
import { mountOperatorView } from './operatorView';
import { saveSettings } from './session';
import { mountSingleView } from './singleView';
import { browserSoundDeps, createSoundManager } from './soundManager';
import { BUNDLED_SOUNDS } from './sounds';
import { getBrowserStorage } from './storage';
import { LOG_PREFIX } from './windowMessaging';
import {
  applyStartupDecision,
  resolveStartupChoice,
  resolveStartupState,
  startupContent,
  type StartupChoice,
  type StartupContent,
} from './startupScreen';

export interface StartupScreenOptions {
  readonly messages: Messages;
  /** What the screen shows about the saved game, from {@link startupContent}. */
  readonly content: StartupContent;
  /** Formats the save time for display, in the screen's language. */
  readonly formatSavedAt: (savedAt: number) => string;
  /** Set when the last "Start new" could not discard the saved game; shows a retry notice. */
  readonly clearFailed?: boolean;
  readonly onStart: (choice: StartupChoice) => void;
}

function startButton(
  label: string,
  choice: StartupChoice,
  onStart: (choice: StartupChoice) => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => onStart(choice));
  return button;
}

/** Builds the startup screen into `root`. */
export function mountStartupScreen(root: HTMLElement, options: StartupScreenOptions): void {
  const { messages, content, formatSavedAt, clearFailed = false, onStart } = options;

  const heading = document.createElement('h1');
  heading.textContent = messages.appName;

  const offline = document.createElement('p');
  offline.className = 'startup-offline';
  offline.textContent = messages.startupOffline;

  const children: HTMLElement[] = [heading, offline];

  if (content.saved !== null) {
    const progress = document.createElement('p');
    progress.className = 'startup-progress';
    progress.textContent = messages.startupProgress(
      content.saved.rounds,
      content.saved.lastNumber,
      formatSavedAt(content.saved.savedAt),
    );
    children.push(progress);
  }

  if (content.reset !== null) {
    const notice = document.createElement('p');
    notice.className = 'notice startup-reset';
    notice.setAttribute('role', 'alert');
    notice.textContent = messages.startupResetNotice;
    children.push(notice);
    if (content.reset.backedUp) {
      const backedUp = document.createElement('p');
      backedUp.className = 'startup-reset-backup';
      backedUp.textContent = messages.startupResetBackedUp;
      children.push(backedUp);
    }
  }

  if (clearFailed) {
    const failed = document.createElement('p');
    failed.className = 'notice startup-clear-failed';
    failed.setAttribute('role', 'alert');
    failed.textContent = messages.startupClearFailed;
    children.push(failed);
  }

  const actions = document.createElement('div');
  actions.className = 'startup-actions';
  if (content.saved !== null) {
    actions.append(
      startButton(messages.startupResume, 'resume', onStart),
      startButton(messages.startupStartNew, 'new', onStart),
    );
  } else {
    actions.append(startButton(messages.startupStart, 'two-window', onStart));
  }
  children.push(actions);

  const hint = document.createElement('p');
  hint.className = 'startup-hint';
  hint.textContent = messages.startupProjectionHint;
  children.push(hint);

  children.push(startButton(messages.startupStartSingle, 'single', onStart));

  root.classList.add('startup');
  root.replaceChildren(...children);
}

/**
 * Asks for fullscreen, best effort: the game runs without it, and the browser may refuse (no API,
 * or no user activation). Called from a start button's click, while the activation is still active.
 */
function requestFullscreenBestEffort(): void {
  try {
    void document.documentElement.requestFullscreen().catch(() => {
      // Fullscreen is best effort.
    });
  } catch {
    // The browser has no Fullscreen API; the game runs without it.
  }
}

/**
 * Mounts the startup screen with the browser services wired: the saved game is read from
 * `localStorage` through the game store, the sound manager is created and preloaded, and a start
 * choice unlocks audio and mounts the operator view — opening the projection window its hint
 * promises (#77) — or the single-screen view with the chosen state, asking for fullscreen. A new
 * game keeps the settings saved in the settings store (#95).
 */
export function mountStartupFlow(root: HTMLElement, messages: Messages, locale: Locale): void {
  const storage = getBrowserStorage();
  const store = storage === null ? null : createGameStore({ storage, now: () => Date.now() });
  const load: LoadResult = store === null ? { status: 'unavailable' } : store.load();
  const settingsStore = storage === null ? null : createSettingsStore({ storage });
  const settingsLoad: SettingsLoadResult =
    settingsStore === null ? { status: 'unavailable' } : settingsStore.load();
  if (store === null) {
    // Without storage there is no saved game to offer; the screen still starts sessions.
    console.warn(LOG_PREFIX, 'Browser storage is unavailable; games cannot be saved or resumed.');
  }

  // The registry is empty until the sound assets land (#29); preloading it now is a no-op, and the
  // unlock on the start gesture is what #27 owes the sound manager.
  const sound = createSoundManager(browserSoundDeps(BUNDLED_SOUNDS));
  void sound.preload();

  const showScreen = (clearFailed: boolean): void => {
    mountStartupScreen(root, {
      messages,
      content: startupContent(load),
      formatSavedAt: (savedAt) => new Date(savedAt).toLocaleString(locale),
      clearFailed,
      onStart: (choice) => {
        // One user gesture unlocks audio, before anything else runs. The unlock does not consume
        // the gesture's activation, so the projection pop-up (#77) still opens.
        void sound.unlock();

        const decision = resolveStartupChoice(choice, load);
        const state = resolveStartupState(decision, load, settingsLoad);
        const services = { store, settingsStore, sound, locale };
        if (decision.cleared) {
          // The saved game may hold the only copy of the settings (it may have been saved before
          // they had their own store), so save them before it is discarded (#95).
          saveSettings(services, state.settings);
        }
        // A "Start new" whose discard failed leaves the old save in storage: starting anyway
        // would offer it as resumable after a reload. Keep the screen and let the choice retry.
        const outcome = applyStartupDecision(decision, () => store === null || store.clear());
        if (outcome === 'clear-failed') {
          showScreen(true);
          return;
        }
        // The session replaces the screen: drop the startup layout before mounting it.
        root.classList.remove('startup');
        if (decision.mode === 'single') {
          // Single-screen mode opens no pop-up, so its start gesture still asks for fullscreen
          // (best effort): this window is the display.
          requestFullscreenBestEffort();
          mountSingleView(root, messages, services, state);
        } else {
          // #77: the screen's hint promises the projection window opens next, so open it from
          // this gesture, while the browser still allows the pop-up. Fullscreen would consume
          // the same gesture's activation and block the pop-up, so the two-window start does not
          // ask for it; the projection window takes fullscreen with F (#10).
          mountOperatorView(root, messages, services, { state, openProjectionOnMount: true });
        }
      },
    });
  };
  showScreen(false);
}
