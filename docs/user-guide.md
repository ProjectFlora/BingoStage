# BingoStage User Guide

BingoStage is a bingo caller for parties and events. The organizer runs the
game from a laptop (the **operator window**), and the audience watches each
draw as an animation on the projector (the **projection window**). The game
draws from a configurable number pool — 1 through 75 by default — and works
fully offline once it has been opened online once.

[日本語のユーザーガイドはこちら](user-guide.ja.md)

## Overview

- **Two windows**: the operator window has every control; the projection
  window only shows the current effect, the number board, and the drawn
  numbers. You can also run everything in one window with
  **single-screen mode**.
- **Fair draws**: no number repeats, and the animation never decides the
  number — it only presents the number the game has already drawn.
- **Offline**: the app caches itself on the first online visit, so a full
  game runs with no network at the venue.
- **Saved automatically**: the game is saved after every draw. If a window is
  closed by accident, you can resume where you left off.
- **Language**: the interface follows the browser's language (English or
  Japanese). See [Language](#language).

## Before the event

1. **Open the app** at <https://projectflora.github.io/BingoStage/>. As a
   backup, a local build works the same way: run `npm run build` and then
   `npm run preview` (see the [README](../README.md)).
2. **Visit it online once, in the browser profile you will use at the
   venue.** The first online visit downloads the app for offline use. A
   private or incognito window forgets it when closed.
3. **Reopen the app after an update.** The first visit after an update still
   runs the previous version: the new version takes over once every
   BingoStage window is closed. If the app was updated since your last
   visit, open it online, close every BingoStage window, and open it again.
4. **Verify it works offline.** While you still have a reliable connection,
   disconnect from the network, reopen the URL in that browser profile, and
   confirm that the game and the projection window load in the layout you
   plan to use. The offline download keeps running in the background after
   the first visit, and if any single part of it fails the whole download is
   rejected — this check catches that before the event, not at the venue.
5. **Allow pop-ups for the site.** The projection window opens as a pop-up;
   if the browser blocks it, the app tells you to allow pop-ups and try again.
6. **Connect the projector** to the laptop as an extended display.
7. **Start the game** with the **Start** button or, when a saved game
   exists, with **Resume** or **Start new**. Pressing any of them also
   unlocks sound and opens the projection window, because browsers require
   one deliberate click first. If the browser blocks the window, allow
   pop-ups and press **Open projection window**.
8. **Move the projection window** onto the projector, and press **F** in it
   to make it fullscreen. If Chrome opened it as a tab, drag the tab out
   into its own window first: a tab cannot be moved onto the projector or
   made fullscreen on its own.
9. With only one screen available, use **single-screen mode** instead
   (the **Single-screen mode** button, or **Start in single-screen mode** on
   the startup screen).

## Running the game

### The startup screen

- **Resume** continues a saved game and shows its progress (round, last
  number, save time).
- **Start new** discards the saved game and starts a fresh one. The settings
  are kept.
- **Start** begins a new game when none is saved.
- **Start in single-screen mode** (always shown) runs the game in the
  one-window layout: it continues the saved game when there is one, and
  starts a new game otherwise.

### Drawing numbers

- Press **Space** or click **Draw** to start a draw. The effect spins while
  you build suspense — wait as long as the room needs.
- Press **Space** again (or click **Stop**) on cue. The effect then lands on
  the number and reveals it. If the **Minimum spin time** setting has not
  elapsed yet, the effect keeps spinning until it has.
- The status line shows **Waiting**, **Spinning**, or **Revealing**, and the
  projection window shows the round and how many numbers are left.
- When every number has been drawn, the game tells you so and no further
  draws are possible.

### The number board and history

- **B** (or the **Show number board** button) switches the projection window
  to the number board: every number of the pool is shown, the drawn ones are
  highlighted, and the latest drawn number stands out from the rest. Before
  the first draw every number is unmarked. **Show draw effect** switches
  back. In single-screen mode the same key and button switch that window.
- The operator window keeps a **History** table: round, number, effect, and
  time of every draw, including whether it was normal, a milestone, or a
  reserved reach.

### The scrolling recap

- **Start recap** scrolls the drawn numbers on the projection like end credits,
  so the host can read them aloud and people at the back can check their cards.
  The number at the center of the read band is the one to read, shown larger
  than the number board's. It does not replace the number board and does not
  change the game or the draw history.
- **Order** chooses draw order or ascending, and is fixed when the recap starts.
- While it runs: **Pause recap** / **Resume recap**, a **Speed** slider, and
  **Step back** / **Step forward** — step one number at a time only while
  paused. The recap shows every drawn number once per pass, then repeats until
  it ends.
- Starting a draw or **Start new game** ends the recap and returns to the
  previous display. The recap cannot start during a draw or before the first
  number is drawn. Single-screen mode carries the same controls in its toolbar.

### Other controls

- **Start new game** asks for confirmation, then clears the drawn numbers and
  starts over; **Cancel** in the dialog closes it without changing the game.
- **Undo** takes back the last draw, after a confirmation that names its round
  and number. The number leaves the history and the board and can be drawn
  again, and the projection window goes back to the previous number without
  announcing anything. If the draw used a reserved reach, the reservation is
  back too. Press it again to take back the draw before. It is not available
  during a draw. Single-screen mode has no **Undo**, because the audience would
  see the confirmation: use **Back to two screens** first.
- **M** toggles mute at any time.

## Settings

Open them with the **Settings** button in the operator window. The browser
saves them, so you can prepare them before the event: a new game keeps them,
also after you close and reopen the app.

- **Lowest number** and **Highest number**: the range the game draws from,
  1 through 75 by default. While no number has been drawn yet, a change
  applies to the current game as well. Once a number has been drawn, the
  range is fixed for that game: start a new game to play a different range.
- **Show B I N G O column labels**: on, the board shows the numbers in five
  columns under the letters B, I, N, G, and O; off, it shows a plain grid,
  which suits raffles and lucky draws where the column letters mean nothing.
  The numbers must split into five equal columns: 1 through 100, for example,
  gives every column 20 numbers. A range too large for one readable board is
  shown as pages you step through with the board's page buttons.
- **Effect mode**: **Fixed** always plays the effect you pick; **Random**
  picks an effect each round from the ones you check, and with two or more
  checked it never plays the same effect in two rounds in a row. These rules
  describe normal rounds: a milestone round always plays the **Milestone
  effect** — it can be the same effect as the round before — and a round
  with a reserved reach always plays the **Reach effect**, even on a
  milestone round (see [Reach reservation](#reach-reservation)).
- **Effect** (fixed mode): choose the effect. Some effects show a short
  description — for example, Countdown reveals the result about 3 seconds
  after you stop.
- **Effects to pick at random** (random mode): check the effects each round
  may use.
- **Use a milestone effect**: turn this on to play a special effect every
  **Milestone interval** rounds (every 5, 10, or 25 rounds), chosen with
  **Milestone effect**.
- **Reach effect**: the effect played on a round where you reserved a reach
  (see below).
- **Volume** and **Mute**: set the sound level, or silence the app.
- **Minimum spin time (seconds)**: how long an effect must spin before a stop
  takes effect. It paces the draws; a stop requested earlier waits.
- **Board text size**: how large the numbers of the full-screen number board
  appear. **Standard** shows the board as it is; **Large** shows fewer numbers
  per page at a larger text, for a bigger screen or a longer viewing distance.
- **Reset settings to defaults** asks for confirmation, then sets everything
  in this list back to its default. The numbers drawn so far are kept.

Available effects: Simple, Slot, Lottery drum, Card flip, Roulette, Number
shuffle, Split-flap display, Kusudama, Countdown, Fireworks.

## Reach reservation

In bingo, a player who is one number away from a win calls "reach". BingoStage
lets you reserve a special effect for the round right after:

- Press **R** or click **Reserve reach effect** to reserve it for the next
  round. The operator window shows that the reach effect is reserved, and the
  next draw plays your chosen **Reach effect**.
- Press **R** again or click **Cancel reach effect** to give the reservation
  up.
- The history marks the draw with the reason **Reach**, and in
  single-screen mode a small dot in the toolbar shows the reservation is on
  (without spelling it out to the audience).

## Recovering from problems

- **"The browser blocked the projection window."** Allow pop-ups for the
  site, then try again: in the operator window, press **Open projection
  window** again; in single-screen mode, press **Back to two screens** again
  (the game stays in single-screen mode until the window opens).
- **The projection window was closed, or the operator window says "Not
  connected".** Open it again from the operator window. It restores the
  current display on its own; the game state is never in the projection
  window.
- **The operator window was closed by accident.** The game is saved after
  every draw. The projection window that is still open shows the last number
  and, after a moment, "Not connected. Close this window and use the new
  projection window."
  1. Open the app again and press **Resume**. A new projection window opens
  2. Close the old projection window, the one that shows the message
  3. Move the new projection window onto the projector, and press **F** in it
- **The projection window says "Open this window from the operator
  window."** It was opened directly (for example from a bookmark) instead of
  from the operator window. Close it and use the button.
- **Effects run slowly while the projection window is hidden.** While the
  projection window is covered or in a background tab, the browser
  throttles its timers and the effects take much longer to stop. The
  operator window shows "Projection window hidden" while this happens.
  Keep the projection window visible and uncovered during the game.
- **The app does not work offline.** The first visit must happen online, in
  the same browser profile you use at the venue (private windows discard the
  cache). The app needs `https://` (or `localhost`); opening the build files
  directly from disk (`file://`) does not work — serve the folder or use the
  deployed URL.
- **No sound.** Sound is unlocked by the buttons on the startup screen, so
  start or resume the game from there; check **Mute** (**M**), the
  **Volume** slider, and the system volume.
- **"The game could not be saved."** You can keep playing, but a failed save
  leaves the previous save in place. After closing the window, **Resume** can
  then offer that older round: the draws since the last successful save are
  missing, and numbers already called can come up again. Keep the current
  window open while the problem persists. If you close the window and resume
  anyway, compare the resumed round with the numbers already called before
  continuing. Free up browser storage or check the browser's site-data
  settings, and start a new game if needed.
- **"The saved game could not be read."** A copy of the unreadable data is
  kept only when the separate notice **"A copy of the data was kept."**
  appears. Without that notice, the unreadable data is still in the
  browser's storage as its only copy, and the next successful save — the
  first draw, or even a settings change — replaces it for good: if you need
  that data, stop before playing or changing settings. Otherwise, start a
  new game.
- **A shortcut does nothing.** Shortcuts are ignored while the focus is in a
  text field or a dropdown, and browser combinations such as Ctrl/Cmd+R
  belong to the browser. **Space** also activates a focused button or
  checkbox instead of drawing. After changing settings, click outside those
  controls and try again.
- **The projection window will not go fullscreen.** Press **F** while the
  projection window itself is focused: fullscreen needs a key press in the
  window that becomes fullscreen.

## Control reference

Every control in the app. Shortcuts work unless the focus is in a text field
or a dropdown; **Space** instead activates a focused button or checkbox.

| Control | Where | What it does |
| --- | --- | --- |
| **Resume** | Startup screen | Continues the saved game; unlocks sound and opens the projection window |
| **Start new** | Startup screen | Discards the saved game, starts a new one; unlocks sound and opens the projection window |
| **Start** | Startup screen | Starts a new game; unlocks sound and opens the projection window |
| **Start in single-screen mode** | Startup screen | Runs the game in the one-window layout; continues the saved game when there is one |
| **Space** | Keyboard | Starts a draw, or stops it on cue |
| **Draw** / **Stop** | Operator, single-screen | The same action as Space |
| **R** | Keyboard | Reserves, then cancels, the reach effect for the next round |
| **Reserve reach effect** / **Cancel reach effect** | Operator | The same action as R |
| **B** | Keyboard | Shows the number board, then the effect again |
| **Show number board** / **Show draw effect** | Operator, single-screen | The same action as B |
| **Start recap** / **End recap** | Operator, single-screen | Scrolls the drawn numbers on the projection, then ends the recap |
| **Order** (Draw order / Ascending) | Operator, single-screen | The recap's listing order, fixed when it starts |
| **Pause recap** / **Resume recap** | Operator, single-screen | Holds or continues the recap scroll while it runs |
| **Step back** / **Step forward** | Operator, single-screen | Moves the centered number one place, only while paused |
| **Speed** | Operator, single-screen | The recap scroll speed slider |
| **M** | Keyboard | Toggles mute |
| **Mute** | Settings | The same switch as M |
| **Volume** | Settings | Sound level slider |
| **F** | Keyboard (projection / single-screen window) | Toggles fullscreen of that window |
| **Open projection window** | Operator | Opens (or focuses) the projection window |
| Projection status | Operator | Shows connected, not connected, the blocked pop-up notice, or that the projection window is hidden |
| Draw status, next effect | Operator | Shows Waiting / Spinning / Revealing and the next round's effect |
| Projection preview | Operator | A small live mirror of the projection window |
| **Single-screen mode** | Operator | Switches this window to the one-window layout |
| **Settings** | Operator | Shows or hides the settings |
| **Lowest number** / **Highest number** | Settings | The range the game draws from |
| **Show B I N G O column labels** | Settings | Shows the board in columns under the letters B, I, N, G, and O |
| **Effect mode** (Fixed / Random) | Settings | Always the chosen effect, or a random pick each round |
| **Effect** | Settings | The fixed effect, with its description |
| **Effects to pick at random** | Settings | Checkboxes for random mode |
| **Use a milestone effect** | Settings | Turns milestone rounds on |
| **Milestone interval** | Settings | Every 5, 10, or 25 rounds |
| **Milestone effect** | Settings | The effect milestone rounds play |
| **Reach effect** | Settings | The effect a reserved reach round plays |
| **Minimum spin time (seconds)** | Settings | How long an effect must spin before a stop takes effect |
| **Board text size** | Settings | Standard, or fewer numbers per page at a larger text |
| **Start new game** | Operator | Opens the confirmation dialog; its **Start new game** button clears the numbers and starts over |
| **Cancel** | New-game and undo confirmation dialogs | Closes the dialog; the game is unchanged |
| **Undo** | Operator | Opens a confirmation dialog; its **Undo the draw** button takes back the last draw |
| History | Operator | Round, number, effect, and time of every draw |
| **Draw** | Single-screen toolbar | Starts or stops the draw |
| **Back to two screens** | Single-screen toolbar | Returns to the two-window layout |
| Toolbar marks | Single-screen | A dot while a reach is reserved; a **Muted** badge while muted |
| Display only | Projection window | Effect, number board, scrolling recap, round and remaining count, recent numbers |

**Space**, **R**, **B**, and **M** also work while the projection window has
focus: it forwards them to the operator window, which applies them, so you can
draw without clicking back into the operator window first.

The single-screen toolbar hides after a moment without input and reappears on
mouse movement.

## Language

The interface language follows the browser's preferred language: English or
Japanese. The app has no in-app language switcher — to change the
interface language, move the target language to the top of the browser's
language settings (for example, in Chrome: Settings → Languages) and reload
the app. This guide is available in
[English](user-guide.md) and [日本語](user-guide.ja.md).