/**
 * The confetti burst of the Kusudama effect (#24), drawn on a canvas overlay.
 *
 * `docs/effects.md` names confetti as the canvas case: a burst of small paper
 * squares is far more independent moving objects than DOM nodes animate
 * smoothly on a venue laptop. The system works in CSS pixels; the caller
 * scales the canvas backing store by `devicePixelRatio` and keeps the final
 * number as DOM text over the canvas.
 *
 * A burst spawns every particle at one point with an outward velocity biased
 * upward. Particles then fall under gravity with a little drag, spin, and fade
 * out near the end of their life. All randomness comes from the injected `rng`
 * (`docs/effects.md` allows no global state), so tests are deterministic.
 */

/** One piece of confetti. Positions and velocities are in CSS pixels. */
export interface ConfettiParticle {
  x: number;
  y: number;
  /** CSS pixels per second. */
  vx: number;
  vy: number;
  /** Radians. */
  rotation: number;
  /** Radians per second. */
  spin: number;
  width: number;
  height: number;
  color: string;
  /** Seconds since the burst. */
  age: number;
  /** Seconds after which the particle is culled. */
  life: number;
}

/** What the confetti system needs from outside: only its randomness. */
export interface ConfettiDeps {
  /** Uniform random numbers in [0, 1), injected so tests are deterministic. */
  readonly rng: () => number;
}

/** A running confetti system: burst, advance, draw, and ask when it is over. */
export interface ConfettiSystem {
  /** Spawn a burst of {@link CONFETTI_BURST_COUNT} particles at (x, y), in CSS pixels. */
  burst(x: number, y: number): void;
  /** Advance every particle by `dt` seconds and cull the ones whose life ended. */
  update(dt: number): void;
  /** Draw every live particle with the 2D context, in CSS pixels. */
  draw(ctx: CanvasRenderingContext2D): void;
  /** Whether any particle is still alive. */
  readonly done: boolean;
  /** The number of live particles. */
  readonly count: number;
  /** Removes every particle, so a later burst starts clean. */
  clear(): void;
}

/** How many pieces one burst spawns. */
export const CONFETTI_BURST_COUNT = 80;

/** Downward acceleration in CSS pixels per second squared. */
const GRAVITY = 900;
/** Velocity kept per second: `v *= DRAG_PER_SECOND ** dt`. Terminal speed is about 560 px/s. */
const DRAG_PER_SECOND = 0.2;
/** The particle fades out over the last part of its life, from this fraction on. */
const FADE_FROM = 0.7;

/** The paper colors of the burst: festive, and not user-facing text. */
const COLORS = ['#e63946', '#f4a261', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585'] as const;

export function createConfettiSystem(deps: ConfettiDeps): ConfettiSystem {
  const { rng } = deps;
  const particles: ConfettiParticle[] = [];

  return {
    burst(x, y) {
      for (let i = 0; i < CONFETTI_BURST_COUNT; i++) {
        // A full circle of directions, biased upward: the burst erupts from the ball.
        const angle = rng() * Math.PI * 2;
        const speed = 260 + rng() * 460;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 180,
          rotation: rng() * Math.PI,
          spin: (rng() - 0.5) * 14,
          width: 6 + rng() * 7,
          height: 4 + rng() * 5,
          color: COLORS[Math.floor(rng() * COLORS.length)] as string,
          age: 0,
          life: 1.4 + rng(),
        });
      }
    },
    update(dt) {
      const drag = DRAG_PER_SECOND ** dt;
      for (let i = particles.length - 1; i >= 0; i--) {
        const particle = particles[i] as ConfettiParticle;
        particle.age += dt;
        if (particle.age >= particle.life) {
          particles.splice(i, 1);
          continue;
        }
        particle.vy += GRAVITY * dt;
        particle.vx *= drag;
        particle.vy *= drag;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.rotation += particle.spin * dt;
      }
    },
    draw(ctx) {
      for (const particle of particles) {
        const remaining = particle.life - particle.age;
        ctx.globalAlpha = Math.min(1, remaining / (particle.life * (1 - FADE_FROM)));
        ctx.fillStyle = particle.color;
        ctx.save();
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.rotation);
        ctx.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
    get done() {
      return particles.length === 0;
    },
    get count() {
      return particles.length;
    },
    clear() {
      particles.length = 0;
    },
  };
}
