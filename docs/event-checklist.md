# Pre-event checklist

Run through this checklist before the event day, and again during setup at
the venue. Each item is a step the operator performs on a real setup. Record
the result of every section for every tested setup in
[Recording results](#recording-results) at the end.

BingoStage runs in the browser and makes no network requests at runtime. See
the [README](../README.md) for the two-window model and the offline design
this checklist verifies.

## 1. Preparation (before the event day)

- [ ] Build the app: `npm run build`, then serve `dist/` with any static
  server; `npm run preview` works locally. Opening `dist/index.html` from
  the file system (`file://`) does not work: browsers block module scripts
  and service workers there
- [ ] Serve it from a secure context: `https://`, or `http://localhost`.
  On plain `http://` from another host the app runs, but the service worker
  cannot cache it for offline use
- [ ] Open the app once while online, in the same browser profile you will
  use at the venue, so the service worker caches every file of the app. A
  private window discards the cache when it closes
- [ ] Reopen the app after an update: the first visit after an update still
  runs the previous version, and the new version takes over once every
  BingoStage window is closed. If the app was updated since the last visit,
  open it online, close every BingoStage window, and open it again
- [ ] Allow pop-ups for the app's origin, so the projection window can open

## 2. Venue setup: projector

- [ ] Connect the laptop to the projector and choose extended display, not
  mirroring: a mirrored display is not a second screen the browser can
  place the projection window on
- [ ] Set the extended display to the projector's resolution, and check
  that text is sharp on the projected screen
- [ ] Open BingoStage and press **Start** or, when a saved game exists,
  **Resume** or **Start new**: each also enables sound and opens the
  projection window. If the browser blocks the pop-up, allow it and press
  **Open projection window**
- [ ] On the first open, allow the browser's request to manage windows on
  your screens (Chrome and Edge): the projection window then opens on the
  projector screen and fills it. If the window permission is denied or the
  browser does not support this, the window opens as before and must be
  moved by hand
- [ ] If Chrome opened the projection window as a tab, drag the tab out
  into its own window: a tab cannot be moved onto the projector or made
  fullscreen on its own
- [ ] Check that the projection window is on the projector screen; if it is
  not, move it there, and press **F** in it to make it fullscreen
- [ ] Keep the projection window visible during the game: while it is
  covered or in a background tab, its throttled timers make the effects
  take much longer to stop, and the operator window shows "Projection
  window hidden"
- [ ] From the back of the room, check that the drawn number and its label
  are readable at the projected size

## 3. Sound

- [ ] Play one draw and check that the reveal sound and the effect sounds
  are audible through the venue speakers
- [ ] Set a working volume on the venue speakers and on the laptop
- [ ] Press **M** to mute, then press it again: sound returns

## 4. Gameplay rehearsal: a full 75-draw run

- [ ] Draw all 75 numbers: **Space** starts a draw and **Space** stops it.
  No number repeats, and every draw lands on the number the operator window
  shows
- [ ] Press **R** to reserve the reach effect for the next round, and check
  that the reserved effect plays on that round
- [ ] Press **B** to toggle the display mode, and back
- [ ] Try the settings the event will use: fixed effect, random effect, and
  the milestone effect every N rounds
- [ ] Check that the number board updates after every draw
- [ ] Undo a draw: press **Undo** in the operator window and check that the
  dialog names the last round and number. **Cancel** changes nothing;
  **Undo the draw** removes the number from the history and the board, and
  the projection window goes back to the previous number without an effect or
  a sound. Draw again: the same round number is used

## 5. Failure and recovery drills

- [ ] Accidental close: close the operator window in the middle of a game,
  reopen the app, and check that it resumes at the last draw. The game is
  saved after every draw. The old projection window stays open and says "Not
  connected", and **Resume** opens a new one: close the old window; the new
  one opens on the projector when the browser allows it — move it there if
  it does not, press **F**, and check that the next draw shows there
- [ ] Projection window reload: reload it during a draw and check that it
  reconnects and shows the current display again on its own
- [ ] Projection window close: close it during a draw and check that the
  operator window shows "Not connected". The window does not reopen by
  itself: open it again with **Open projection window** and check that the
  current display returns
- [ ] Offline start: disable the network, open the app fresh, and check
  that draws play with no connection, in two-window mode and in
  single-screen mode
- [ ] Power: the laptop is plugged in, or fully charged, for the whole
  event

## 6. Single-screen fallback

- [ ] With only one screen available, open the app in single-screen mode
  and play a game: draws, effects, and the reach reservation work
- [ ] In single-screen mode, show the number board and switch back, once
  with **B** and once with the toolbar button (**Show number board** /
  **Show draw effect**)

## Recording results

One table per tested setup. Mark each section pass or fail, or partial when
some of its items were not checked, and note anything unexpected. The results come from running the checks above on real
hardware: at least one Windows and one macOS laptop, in Chrome or Edge, and
in Safari or Firefox where possible. If a check ran without a projector,
for example on an external monitor or a TV, say so in the notes.

### Windows + Edge

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |

### Windows + Chrome

Windows 11, Chrome 159, the GitHub Pages build of `a327f0d`, with an external
monitor as the second screen.

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | Pass | 2026-12-28 | Claude | The service worker cached the app, and the pop-up was not blocked |
| 2 Venue setup: projector | Partial | 2026-12-28 | saitomarch, Claude | Projection window fullscreen on a 2560×1440 external monitor, text readable. Projector, its resolution, and the view from the back of a room not tested |
| 3 Sound | Partial | 2026-12-28 | saitomarch | Sounds audible on the computer. Venue speakers not tested |
| 4 Gameplay rehearsal | Pass | 2026-12-28 | Claude | 75 draws, no repeats, and every number matched on the operator window, the projection window, and the board. Minimum spin time 0.5 s. While another window covered the projection window (rounds 2–34), draws became slow ([#105](https://github.com/ProjectFlora/BingoStage/issues/105)): one effect took 18 s to stop, and the next draw started about a minute after it. Rounds 35–73, with the window visible, stopped within about 4 s |
| 5 Failure and recovery drills | Partial | 2026-12-28 | saitomarch, Claude | Accidental close, projection window reload and close, and offline start in both modes passed. **Start new** on the startup screen reset the settings to the defaults ([#95](https://github.com/ProjectFlora/BingoStage/issues/95)). Power not checked |
| 6 Single-screen fallback | Pass | 2026-12-28 | Claude | 5 draws, reach reservation, and the number board with **B** and the toolbar button |

### macOS + Safari

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |

### macOS + Chrome

macOS 27.3, Chrome 159, the GitHub Pages build of `a327f0d`, with an iPad
(Sidecar) as the second screen.

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | Pass | 2026-12-28 | Claude | The app cached by an earlier version was still used on the first visit; the new version took over after every BingoStage window was closed |
| 2 Venue setup: projector | Partial | 2026-12-28 | saitomarch, Claude | Projection window fullscreen on the iPad as an extended display, text readable. Projector, its resolution, and the view from the back of a room not tested |
| 3 Sound | Partial | 2026-12-28 | saitomarch | Sounds audible on the computer. Venue speakers not tested |
| 4 Gameplay rehearsal | Pass | 2026-12-28 | saitomarch, Claude | 75 draws, no repeats, and every number matched on the operator window, the projection window, and the board. Minimum spin time 0.5 s. Rounds 42–75 on the iPad, animations smooth |
| 5 Failure and recovery drills | Partial | 2026-12-28 | saitomarch, Claude | Accidental close, projection window reload and close, and offline start in both modes passed. Power not checked |
| 6 Single-screen fallback | Pass | 2026-12-28 | Claude | 10 draws, reach reservation, milestone effect, and the number board with **B** and the toolbar button. After Fireworks, switching from the board back to the effect hides the number for about 1.4 s ([#106](https://github.com/ProjectFlora/BingoStage/issues/106)) |

### macOS + Chrome (1.1.0)

macOS 27.3, Chrome 159, the GitHub Pages build of 1.1.0, with an iPad
(Sidecar) as the second screen. Japanese interface.

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | Pass | 2026-12-31 | saitomarch, Claude | The app cached by an earlier version was still used on the first visit; 1.1.0 took over after every BingoStage window was closed. The pop-up was not blocked |
| 2 Venue setup: projector | Partial | 2026-12-31 | saitomarch, Claude | Projection window fullscreen on the iPad as an extended display, text readable. Projector, its resolution, and the view from the back of a room not tested |
| 3 Sound | Partial | 2026-12-31 | saitomarch | Sounds audible on the computer, and mute works. Venue speakers not tested |
| 4 Gameplay rehearsal | Pass | 2026-12-31 | saitomarch, Claude | 75 draws on the iPad, no repeats, and every number matched on the operator window, the projection window, and the board. Most draws were started and stopped by a script pressing the **Draw** button, the others with **Space**. Minimum spin time 0.5 s, animations smooth. All ten effects, fixed and random mode, the milestone effect, and the reach reservation worked. Undo passed, also twice in a row and for a reach round, which restored the reservation |
| 5 Failure and recovery drills | Pass | 2026-12-31 | saitomarch, Claude | Accidental close, projection window reload and close during a draw, offline start with draws in both modes, and power. After the operator window was closed, the old projection window stayed open with the last number, and **Resume** opened a second one: close the old window and move the new one to the projector |
| 6 Single-screen fallback | Pass | 2026-12-31 | Claude | 3 draws, reach reservation, the number board with **B** and the toolbar button, and the return to two screens |

### macOS + Firefox

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |
