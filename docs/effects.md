# Writing a draw effect

A draw effect is the animation the audience sees on the projector while a
number is drawn. Every effect plugs into the same lifecycle, so effects stay
independent of the host and of each other, and a new effect needs no change
to `src/core/` or `src/host/`.

The types live in [`src/effects/types.ts`](../src/effects/types.ts) and are
exported from `src/effects/`.

## Lifecycle

An effect is an `EffectDefinition`. The host drives each draw through it:

| Step | Called by the host when | What the effect does |
| --- | --- | --- |
| `create(context)` | A draw starts | Builds its elements inside `context.container` |
| `start()` | Right after `create` (the operator pressed Space) | Enters its suspense loop, which may run for as long as the operator waits |
| `requestStop(result)` | The operator pressed Space again, and the minimum spin time has elapsed | Lands on exactly `result`, then resolves the returned promise |
| settled | The promise from `requestStop` resolves | Nothing more: the result is fully visible and stays on screen |
| `dispose()` | The next draw starts, or the window goes away | Removes everything it added and stops its timers |

The host calls each method at most once, in this order. `dispose()` can come
at any point, also before `requestStop` or while the effect is still
landing; the effect must then stop at once without throwing.

## Rules

- **Effects never choose the number.** The draw engine has already decided
  `result.number` and `result.label` before `requestStop`. Show exactly
  that, with no rounding, re-rolling, or "near miss" that ends elsewhere.
  `result.reason` (`normal`, `milestone`, `reach`) may change the
  presentation, never the number
- **The host enforces the minimum spin time.** A stop requested early waits
  in the host until `minSpinMs` (a game setting) has elapsed since
  `start()`. Effects do not time this themselves
- **Reduced motion.** When `context.reducedMotion` is `true`
  (`prefers-reduced-motion: reduce`), show a still waiting state after
  `start()`, skip all motion, and on `requestStop` show the result at once
  and resolve. The minimum spin time still applies: it paces the draw for
  the room, not the motion
- **Remaining numbers.** An effect that shows the numbers still in the
  pool reads them from `context.remaining`, in ascending order; the host
  supplies them from the game state. When the field is absent, the effect
  must fall back to a still waiting state and never show a number the host
  did not confirm as undrawn
- **Pool size.** An effect that sizes its display from the pool (a reel or
  tile per digit, for example) reads the pool's largest number from
  `context.poolMax` and derives its digit count at `create()` time. The
  field is fixed for the whole game and never derived from the drawn
  number, so the display size cannot hint at the result. When the field is
  absent, the effect falls back to its standard two-digit display. The
  supported digit count is capped per effect — `SLOT_MAX_DIGITS` and
  `SPLITFLAP_MAX_DIGITS` are 4, covering pools up to 9,999 — and a result
  that does not fit the display lands on the plain display at once, never
  on a partial result
- **Sound through the host.** Effects declare sound ids in `sounds` and
  never touch audio. The host plays them through the sound manager:

  | Cue | Played |
  | --- | --- |
  | `loop` | On repeat from `start()` until the stop reaches the effect (for example a drum roll) |
  | `stop` | One sound when the operator stops the draw, or timed sounds from the moment the stop reaches the effect (below) |
  | `reveal` | Once, when the effect has settled |

  Leave a cue out to play nothing for it.

  `stop` is either one sound id, played at once when the operator stops the
  draw, or a list of `{ sound, atMs }` entries for a landing with several
  beats, where `atMs` counts from the moment the stop reaches the effect.
  With a projection window, that is the moment the projection window asks
  the effect to land: it reports that moment to the operator window, which
  plays each sound at its time from it. Both windows share the computer's
  clock, so neither a stop request handled late there nor a report that
  arrives late here moves the sounds off the motion. A sound whose time has
  already passed when a late report arrives is skipped, since it would no
  longer match the motion. Time them from the
  effect's own timing constants, so the sound follows the motion. Slot
  clacks once as each reel stops:

  ```ts
  stop: [
    { sound: 'stop', atMs: SLOT_TENS_LAND_MS },
    { sound: 'stop', atMs: SLOT_ONES_LAND_MS },
  ],
  ```

  The host drops timed sounds that have not started when the effect
  settles, when a new game resets the round, and on disposal. Keep every
  `atMs` before the moment the effect settles: a result shown at once
  (reduced motion, or a value the effect cannot animate) settles at once,
  so none of its timed sounds play
- **Stay in the container.** Render only inside `context.container`, and do
  not read or change the rest of the page or any global state
- **Text from i18n.** Any text the effect shows comes from
  `context.messages`, never hard-coded. Numbers and labels come from
  `result`
- **No network.** Bundle every asset (images, fonts, sounds) with the app.
  No CDNs or remote URLs
- **Never break the draw.** If `requestStop` rejects, the host logs a
  warning and goes on as if the effect had settled, so a broken effect
  cannot block the game. Still, resolve whenever you can
- **Rest in a static settled state.** The host may hide and show the effect's
  slot again after the result is on screen: a display-mode switch hides the
  main column with `display: none`, which cancels CSS animations, and showing
  it again restarts them. When the stop sequence completes, drop or replace
  the animation classes so nothing is left to replay, writing an animation's
  end state as static styles where the fill mode carried it (the `--settled`
  classes of Card flip and Lottery drum do this). The settled effect then
  looks the same whenever it is shown

## DOM/CSS or canvas

Each definition declares `rendering: 'dom' | 'canvas'`, so reviewers see the
choice.

**Use DOM and CSS by default.** Text stays sharp at any projector
resolution, the bundled fonts and translated labels work with no extra
code, CSS `transform` and `opacity` animations run on the GPU compositor,
and the result stays in the DOM, where screen readers and `aria-live` can
reach it. Animate `transform` and `opacity` only; avoid animating layout
properties such as `width`, `top`, or `font-size`.

**Use canvas only when the effect draws many independent moving objects**
(roughly 50 or more at once) or per-pixel and particle work: fireworks,
falling or bouncing balls, confetti. Thousands of DOM nodes cannot keep up
with that on a venue laptop. When you use canvas:

- Scale the backing store by `devicePixelRatio` so it is not blurry on the
  projector
- Draw the final number as DOM text over the canvas, so it lands exactly
  on the result and stays readable and accessible
- Stop the `requestAnimationFrame` loop in `dispose()`

Canvas for everything was rejected: text is blurry without extra scaling
work, layout and fonts must be re-implemented, and the number is invisible
to assistive technology. DOM for everything was rejected: particle effects
need far more nodes than the browser can animate smoothly.

## Testing

`createTestDoubleEffect()` from `src/effects/` is a test double of the
interface. It renders nothing, records every lifecycle call in `calls`, and
settles only when the test calls `settle()` (at once in reduced motion). Use
it to test host code that drives effects without a DOM; see
[`src/host/effectRunner.test.ts`](../src/host/effectRunner.test.ts).

## Example: the Simple effect

The Simple effect, [`src/effects/simple/simpleEffect.ts`](../src/effects/simple/simpleEffect.ts),
is the default effect and the reference implementation. Copy it as the
starting point for a new effect. It shows each rule above:

- **Build in `create`, show in `start`.** `create` builds the elements
  (three dots, and a hidden result with the label badge and the number);
  `start()` only appends them to `context.container`
- **Suspense in CSS.** The dots pulse with a CSS animation of `transform`
  and `opacity` in [`simple.css`](../src/effects/simple/simple.css); no
  script runs during the suspense loop
- **Land on exactly the result.** `requestStop(result)` writes
  `result.label` and `result.number` as they are, hides the badge when the
  label is `null`, and starts the landing animation
- **Settle on a timer.** The returned promise resolves after
  `SIMPLE_LAND_MS`, the same duration the CSS animation reads from the
  `--simple-land-ms` custom property. `animationend` is not used: it never
  fires in a hidden tab, which would block the draw. The timers are injected
  (`createSimpleEffect({ setTimeout, clearTimeout })`) so the tests control
  time
- **Reduced motion.** With `context.reducedMotion`, the root gets the
  `simple--reduced` class, which stops every animation, and `requestStop`
  resolves at once
- **Dispose at any time.** `dispose()` clears the timer, removes the root,
  and resolves a pending stop, whether it comes before `start()`, during
  the suspense loop, while landing, or after settling
- **Sound and text.** It declares `sounds: { reveal: 'chime' }` and never
  touches audio; the only text, the accessible name of the dots, comes from
  `messages.effectDrawing`

The core of its lifecycle:

```ts
return {
  start() {
    container.append(root);
  },
  requestStop(result) {
    label.textContent = result.label ?? '';
    label.hidden = result.label === null;
    number.textContent = String(result.number);
    dots.hidden = true;
    shown.hidden = false;
    if (reducedMotion) {
      return Promise.resolve();
    }
    shown.style.setProperty('--simple-land-ms', `${SIMPLE_LAND_MS}ms`);
    shown.className = 'simple-result simple-result--landing';
    return new Promise<void>((resolve) => {
      finish = resolve;
      timer = deps.setTimeout(settle, SIMPLE_LAND_MS);
    });
  },
  dispose() {
    if (timer !== null) {
      deps.clearTimeout(timer);
    }
    root.remove();
    settle();
  },
};
```

Its tests, [`simpleEffect.test.ts`](../src/effects/simple/simpleEffect.test.ts),
show how to test an effect without a browser: a small fake element and
fake timers cover every lifecycle path.
