# AGENTS.md

Instructions for coding agents working in this repository. Keep this file short: it is loaded into every session.

## Project

BingoStage is a browser-based bingo caller that runs fully offline. An operator window on the laptop drives a projection window on the projector, where each draw plays an animated effect. See [README.md](README.md).

Source layout:

- `src/core/`: draw engine, game state, effect selection
- `src/host/`: operator window, projection window, single-screen mode
- `src/effects/`: draw animations
- `src/i18n/`: UI text dictionaries (English and Japanese), used by `host` and `effects`

Design rules that are easy to break:

- Keep `src/core/` UI-independent: no DOM or browser globals, and no imports from `src/host/`, `src/effects/`, or `src/i18n/`. Inject anything platform-specific (storage, random source) through an interface. A participant card app will reuse this code later
- Cover `src/core/` with unit tests. Every change to it comes with tests
- The draw engine decides the number. Effects only animate the result they are given and must land on exactly it
- User-facing text in `host` and `effects` comes from the `src/i18n/` dictionary, never hard-coded. `core` returns data, not text
- The operator window is the single source of truth. The projection window only renders what it receives; its one exception is forwarded shortcut keys: Space, R, B, and M are posted to the operator window as protocol messages, which it validates and applies, and it never changes game state itself
- No external requests at runtime: no CDNs, web fonts, or analytics. Bundle every asset

## Working on issues

- The maintainer does the final merge. Bring the PR to a mergeable state and report
- Everything posted to GitHub (issues, PRs, commits, code comments, branch names) is in English
- Talk to the person running you in their language
- Effect changes need a short screen recording or screenshots in the PR. Motion cannot be reviewed from code alone

## When you get stuck

- If you repeat the same command, edit, or reasoning without new information (3 times for reasoning, 5 for actions), stop. Do not try a variation of the same thing
- A truncated tool result or file read is not a reason to stop: read it again in smaller chunks first
- If your output was cut off, or the user tells you that you were looping, do not resume the previous line of thought
- When you stop, output only the summary below and wait for the user's decision. Do not start new work in the same message
- Summary (keep it short):
  1. **Current state**: what you tried, in order, and the result of each
  2. **Problem**: why you cannot proceed, with the evidence (logs, errors) and any hypothesis about the cause
  3. **Options**: possible next steps, with the risk or cost of each, and which one you recommend
