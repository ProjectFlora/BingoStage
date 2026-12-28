# BingoStage

BingoStage is a bingo caller for parties and events. It runs in the browser,
works fully offline, and turns every draw into a show on the projector.

The organizer runs the game from a laptop. The audience watches the number
appear on the projector with an animated effect: a slot machine, a lottery
drum, a kusudama, fireworks, and more.

Operator guides: [English](docs/user-guide.md) ·
[日本語](docs/user-guide.ja.md).

## Status

In development toward 1.0. The app is playable at
<https://projectflora.github.io/BingoStage/>, and testing on real event
hardware is still in progress
([#31](https://github.com/ProjectFlora/BingoStage/issues/31)). See the
[issues](https://github.com/ProjectFlora/BingoStage/issues) for the plan.

## Goals

- A fair draw: no repeated numbers, uniform randomness from
  `crypto.getRandomValues`, and the effect never decides the number
- Draws that build suspense: the operator starts the effect, waits as long
  as the room needs, and stops it on cue
- Effects chosen per round: fixed, random, a milestone effect every N
  rounds, and a reach effect the operator can reserve for the next round
- A number board that shows everyone which numbers have been drawn
- Nothing lost on an accidental close: the game is saved after every draw
  and resumes where it left off
- Runs with no network, from any static host or a local build

## How it works: two windows

BingoStage uses two browser windows:

| Window | Shown on | Purpose |
| --- | --- | --- |
| Operator window | The laptop screen | Draw control, effect settings, reach reservation, history |
| Projection window | The projector | The draw effect and the number board, for the audience |

The operator window is the single source of truth. The projection window
only renders what the operator window sends it, so it can be closed or
reloaded mid-game and restores the current display on its own. Its one
exception is a forwarded shortcut key: with the projection window focused,
Space, R, B, and M are posted to the operator window, which validates and
applies them; F fullscreens the projection window itself, because fullscreen
needs a gesture in the window that becomes fullscreen.

Setup at the venue:

1. Connect the projector to the laptop as an extended display
2. Open BingoStage and press **Start** or, when a saved game exists,
   **Resume** or **Start new**. Each also enables sound and opens the
   projection window
3. Move the projection window to the projector and press **F** to
   make it fullscreen
4. Press **Space** to start a draw and **Space** again to stop it. Press
   **R** to reserve the reach effect for the next round

If only one screen is available, use single-screen mode instead.

## Offline use

Venue Wi-Fi cannot be trusted, so BingoStage makes no network requests at
runtime. Sounds are bundled with the app, and text uses the system font
stack, so there are no font files to fetch.

The production build includes a service worker (`sw.js`) that caches every
file of the app on the first visit. After opening the app once online, a
full game runs with the network disabled, including the projection window
and single-screen mode. The dev server (`npm run dev`) does not register
the service worker.

To run a local build:

```sh
npm run build
npm run preview
```

Then open the URL that `npm run preview` prints (`http://localhost:4173/`).
Any static host works the same way, at any path.

A new build is cached on the next visit while online, and takes over once
every BingoStage window is closed, so an update never changes the app in
the middle of a game.

The build fails if its output references another origin (an `http://`,
`https://`, or `//host` URL), so a CDN, web font, or analytics script cannot
slip in. See `tools/offline/`.

Browser limits:

- Service workers need a secure context: `https://`, or `http://localhost`.
  On plain `http://` from another host, the app runs but is not cached for
  offline use (it logs a warning in the console)
- Opening `dist/index.html` directly from the file system (`file://`) does
  not work: browsers block module scripts and service workers there. Serve
  the folder instead, for example with `npm run preview`
- The offline copy lives in the browser profile. Visit the app online in the
  same browser profile you use at the venue; a private window discards it
  when closed
- Browsers that block pop-ups need them allowed for the app so that the
  projection window can open

Tested offline (server stopped after the first visit) in Microsoft Edge 159
on Windows 11, in two-window mode and single-screen mode.

## Non-goals for 1.0

- Participant electronic cards: players use paper cards and call reach
  themselves. Phone cards with automatic reach detection are planned after
  1.0 ([#35](https://github.com/ProjectFlora/BingoStage/issues/35))
- Undoing a draw: a mistaken draw cannot be taken back in 1.0
  ([#33](https://github.com/ProjectFlora/BingoStage/issues/33))

## Contributing

Coding agents and contributors follow the rules in [AGENTS.md](AGENTS.md).
To add a draw effect, see [docs/effects.md](docs/effects.md).
To prepare for a real event, follow the [event checklist](docs/event-checklist.md).

## License

BingoStage is licensed under the [Apache License, Version 2.0](LICENSE).
