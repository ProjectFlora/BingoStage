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
- [ ] Allow pop-ups for the app's origin, so the projection window can open

## 2. Venue setup: projector

- [ ] Connect the laptop to the projector and choose extended display, not
  mirroring
- [ ] Set the extended display to the projector's resolution, and check
  that text is sharp on the projected screen
- [ ] Open BingoStage and press **Start** or, when a saved game exists,
  **Resume** or **Start new**: each also enables sound and opens the
  projection window. If the browser blocks the pop-up, allow it and press
  **Open projection window**
- [ ] Move the projection window onto the projector screen, and press **F**
  in it to make it fullscreen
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

## 5. Failure and recovery drills

- [ ] Accidental close: close the operator window in the middle of a game,
  reopen the app, and check that it resumes at the last draw. The game is
  saved after every draw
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

One table per tested setup. Mark each section pass or fail, and note
anything unexpected. The results come from running the checks above on real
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

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |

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

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |

### macOS + Firefox

| Section | Result | Date | Tester | Notes |
|---|---|---|---|---|
| 1 Preparation | | | | |
| 2 Venue setup: projector | | | | |
| 3 Sound | | | | |
| 4 Gameplay rehearsal | | | | |
| 5 Failure and recovery drills | | | | |
| 6 Single-screen fallback | | | | |
