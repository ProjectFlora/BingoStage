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
- **Sound through the host.** Effects declare sound ids in `sounds` and
  never touch audio. The host plays them through the sound manager:

  | Cue | Played |
  | --- | --- |
  | `loop` | On repeat from `start()` until the stop reaches the effect (for example a drum roll) |
  | `stop` | Once, when the stop reaches the effect |
  | `reveal` | Once, when the effect has settled |

  Leave a cue out to play nothing for it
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

## Example

A minimal effect that shows the result with no animation:

```ts
import type { EffectDefinition } from '../effects';

export const plainEffect: EffectDefinition = {
  id: 'plain',
  rendering: 'dom',
  sounds: { reveal: 'chime' },
  create({ container }) {
    const number = document.createElement('p');
    return {
      start() {
        // Nothing moves and no text is shown until the stop.
        container.append(number);
      },
      requestStop(result) {
        number.textContent =
          result.label === null ? `${result.number}` : `${result.label} ${result.number}`;
        return Promise.resolve();
      },
      dispose() {
        number.remove();
      },
    };
  },
};
```

The Simple effect ([#17](https://github.com/ProjectFlora/BingoStage/issues/17))
will be the full reference implementation, with motion and reduced motion.
