/**
 * The fireworks particle system of the Fireworks effect (#26), drawn on a canvas
 * overlay.
 *
 * `docs/effects.md` names fireworks as the canvas case: a sky full of rockets
 * and burst sparks is far more independent moving objects than DOM nodes
 * animate smoothly on a venue laptop. The system works in CSS pixels; the
 * caller scales the canvas backing store by `devicePixelRatio` and keeps the
 * final number as DOM text over the canvas.
 *
 * Rockets (the climbing part of a small firework and of the large shell) are
 * time-interpolated, not physics-driven: their climb takes a fixed time, so
 * the burst moment is exact and the test suite can walk it. The shell climbs
 * on the time past its scheduled launch, without a cap: the boom, the result
 * glow, and the settle are wall-clock timers, and a stalled frame must not
 * cost the shell climb time — but the time before the launch, which a frame
 * gap spanning it also carries, must not count either, or the burst beats the
 * boom. The caller reports that time separately (`update`'s `shellElapsed`).
 * Everything else — the suspense, the small rockets, the spark physics —
 * advances in bounded steps, so one frame never does unbounded work. Sparks
 * are physics: gravity, drag, and a fade-out over the last part of their
 * life. The large shell drops white trail sparks while it climbs.
 *
 * During the suspense the system launches small fireworks itself, at
 * rng-driven intervals and positions, until `endSuspense()`; those already in
 * the air finish. The launch position, the burst color, and the burst particle
 * count are all randomized, so a long wait does not look repetitive.
 *
 * A hard particle cap (`FIREWORKS_MAX_PARTICLES`) keeps the frame rate: the
 * suspense skips launches at the cap, and the shell burst trims itself to the
 * room left. Streaks draw batched into one `stroke()` call per
 * (color, width, alpha) bucket: hundreds of individual strokes per frame is
 * what would cost frame rate on a venue laptop.
 *
 * All randomness comes from the injected `rng` (`docs/effects.md` allows no
 * global state), so tests are deterministic.
 */

/** One spark of a burst or of a rocket's trail. Positions in CSS pixels. */
interface Spark {
  x: number;
  y: number;
  /** CSS pixels per second, scaled by the unit at spawn. */
  vx: number;
  vy: number;
  color: string;
  /** The streak width, in CSS pixels, fixed for the spark's life. */
  width: number;
  /** Seconds since the spawn. */
  age: number;
  /** Seconds after which the spark is culled. */
  life: number;
}

/** A climbing rocket: time-interpolated from its launch point to its burst point. */
interface Rocket {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Seconds the climb takes. */
  rise: number;
  age: number;
  /** The head color, and the small rocket's trail color. */
  color: string;
  /** The large shell leaves a white trail; small rockets leave their color. */
  trailColor: string;
  /** Seconds between two trail sparks; the accumulator makes it frame-rate independent. */
  trailInterval: number;
  trailAcc: number;
  trailWidth: number;
  /** The large shell: a bigger head and a bigger flash. */
  shell: boolean;
}

/** The one-shot glow of a burst. */
interface Flash {
  x: number;
  y: number;
  radius: number;
  age: number;
  life: number;
}

/** What the fireworks system needs from outside: only its randomness. */
export interface FireworksSystemDeps {
  /** Uniform random numbers in [0, 1), injected so tests are deterministic. */
  readonly rng: () => number;
}

/** A running fireworks system: suspense launches, the shell, physics, and drawing. */
export interface FireworksSystem {
  /** Sets the drawing area in CSS pixels and the unit scale (`min(width, height) / 600`). Call before suspensing. */
  resize(width: number, height: number, unit: number): void;
  /** Begins the suspense: small fireworks launch at rng-driven intervals until {@link endSuspense}. */
  startSuspense(): void;
  /** Ends the suspense: no new launches; those in the air finish. */
  endSuspense(): void;
  /**
   * Launches the large shell from the bottom center toward the burst anchor.
   * `climbS` seconds into its climb it starts at, `0` for a normal launch by
   * the launch timer at the shell's scheduled moment. The effect passes the
   * elapsed climb when the canvas initializes after the stop, so the shell
   * starts at the position the wall-clock schedule has reached. A shell that
   * starts at or past its rise time bursts on the next update that advances
   * time.
   */
  launchShell(climbS?: number): void;
  /**
   * Advance the world by `dt` seconds: the bounded parts (the suspense, the
   * small rockets, sparks, flashes) in steps past a catch-up cap advance only
   * the cap, and every climbing shell advances by `shellElapsed` (the frame's
   * elapsed time by default), on the wall-clock schedule of the boom and the
   * result and never limited by `dt` or the cap: the first frame after a
   * canvas that initialized without frames carries `dt` 0, yet its launch
   * timer has already started the climb, so the shell counts the time since
   * the scheduled launch. The caller passes a smaller `shellElapsed` when
   * part of the frame's time is before the shell's scheduled launch, so the
   * climb excludes the time the shell has not flown yet. Burst and cull as
   * their time comes.
   */
  update(dt: number, shellElapsed?: number): void;
  /** Draw the flashes, the spark streaks, and the rocket heads with the 2D context, in CSS pixels. */
  draw(ctx: CanvasRenderingContext2D): void;
  /** The number of live sparks and rockets. */
  readonly live: number;
  /** Whether any rocket is still climbing. */
  readonly climbing: boolean;
  /** Removes everything, so a later draw starts clean. */
  clear(): void;
}

/** The hard particle cap: sparks plus rockets never exceed this many. */
export const FIREWORKS_MAX_PARTICLES = 480;
/** How long the large shell climbs before it bursts, in seconds. */
export const FIREWORKS_SHELL_RISE_S = 0.9;
/**
 * The normalized height (a fraction of the drawing area) the large shell
 * bursts at. The effect hands the same value to the CSS as
 * `--fireworks-burst-anchor`, so the result panel glows in the center of the
 * burst instead of at the slot's center.
 */
export const FIREWORKS_SHELL_ANCHOR_Y = 0.3;
/** The smallest and largest particle count a small burst spawns. */
export const FIREWORKS_SMALL_BURST_MIN = 40;
export const FIREWORKS_SMALL_BURST_MAX = 80;
/** How many particles the large shell's burst spawns, trimmed to the room left under the cap. */
export const FIREWORKS_SHELL_BURST_COUNT = 220;
/** The longest any spark lives: the shell burst's 0.9 s plus up to 0.4 s. */
export const FIREWORKS_MAX_SPARK_LIFE_S = 1.3;

/** Downward acceleration in CSS pixels per second squared, times the unit. */
const GRAVITY = 420;
/** Velocity kept per second: `v *= DRAG_PER_SECOND ** dt`. Sparks slow and hang like real ones. */
const DRAG_PER_SECOND = 0.3;
/** The spark fades out over the last part of its life, from this fraction on. */
const FADE_FROM = 0.65;
/** The streak of a spark: its velocity over this many seconds, so a spark draws as a comet tail. */
const TRAIL_S = 0.06;
/**
 * The largest physics step, in seconds: a slow frame is split into steps this
 * small, so the spark physics stays stable and no single step does more work.
 */
const MAX_STEP_S = 0.05;
/**
 * The largest total time one `update()` advances the bounded parts of the
 * world (the suspense, the small rockets' climb, the spark physics) by, in
 * seconds: a gap longer than this (a hidden tab resuming) advances only the
 * cap, so one frame never does unbounded work. It is well above a low frame
 * rate's frame time (10 FPS is 0.1 s), so the stop timeline stays in sync
 * there. The climbing shells are the exception: they advance by
 * `shellElapsed`, so their burst never loses time to the cap.
 */
const MAX_CATCH_UP_S = 0.25;
/**
 * The burst check tolerates this much float error: the climb accumulates in
 * float steps, and ten 100 ms steps of 0.1 s sum to 0.8999999999999999 s —
 * past the 0.9 s rise by any wall-clock reading, but not by `>=`. Without the
 * tolerance, float error costs the burst a whole frame, which is exactly the
 * frame the wall-clock schedule (the boom, the result glow) cannot afford.
 */
const BURST_EPSILON_S = 1e-6;

/** The burst colors: festive, bright on the night sky, and not user-facing text. */
const COLORS = [
  '#ffd166',
  '#f4a261',
  '#ef476f',
  '#06d6a0',
  '#4cc9f0',
  '#f72585',
  '#ffffff',
] as const;

/** When the first small firework launches after `startSuspense()`, in seconds. */
const FIRST_LAUNCH_S = 0.2;
/** The gap between two small launches: `LAUNCH_MIN_S + rng() * LAUNCH_SPAN_S`. */
const LAUNCH_MIN_S = 0.3;
const LAUNCH_SPAN_S = 0.5;
/** A small rocket's climb: `SMALL_RISE_MIN_S + rng() * SMALL_RISE_SPAN_S`. */
const SMALL_RISE_MIN_S = 0.5;
const SMALL_RISE_SPAN_S = 0.25;
/** Trail sparks per small rocket and per second of climbing... the interval between them. */
const SMALL_TRAIL_INTERVAL_S = 0.03;
const SHELL_TRAIL_INTERVAL_S = 0.016;

export function createFireworksSystem(deps: FireworksSystemDeps): FireworksSystem {
  const { rng } = deps;
  const sparks: Spark[] = [];
  const rockets: Rocket[] = [];
  const flashes: Flash[] = [];

  let width = 0;
  let height = 0;
  let unit = 1;
  let suspensing = false;
  let suspenseTime = 0;
  let nextLaunchAt = FIRST_LAUNCH_S;

  const pickColor = (): string => COLORS[Math.floor(rng() * COLORS.length)] as string;

  /** The rocket's position `age` seconds into its climb: linear across, eased up. */
  const rocketPos = (rocket: Rocket): { x: number; y: number } => {
    const t = Math.min(1, rocket.age / rocket.rise);
    const ease = 1 - (1 - t) ** 2;
    return {
      x: rocket.x0 + (rocket.x1 - rocket.x0) * t,
      y: rocket.y0 + (rocket.y1 - rocket.y0) * ease,
    };
  };

  const spawnSpark = (
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    sparkWidth: number,
    life: number,
  ): void => {
    sparks.push({
      x,
      y,
      vx,
      vy,
      color,
      width: sparkWidth,
      age: 0,
      life,
    });
  };

  /** A burst at (x, y): `count` sparks in every direction, trimmed to the cap, plus a flash. */
  const burst = (
    x: number,
    y: number,
    count: number,
    speedMin: number,
    speedMax: number,
    lifeMin: number,
    lifeMax: number,
    sparkWidth: number,
    flashRadius: number,
    flashLife: number,
  ): void => {
    const room = Math.max(0, FIREWORKS_MAX_PARTICLES - (sparks.length + rockets.length));
    const spawned = Math.min(count, room);
    for (let i = 0; i < spawned; i++) {
      const angle = rng() * Math.PI * 2;
      const speed = (speedMin + rng() * (speedMax - speedMin)) * unit;
      spawnSpark(
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        pickColor(),
        sparkWidth * unit,
        lifeMin + rng() * (lifeMax - lifeMin),
      );
    }
    flashes.push({ x, y, radius: flashRadius * unit, age: 0, life: flashLife });
  };

  /** One small firework: a colored rocket from the bottom toward a random burst point. */
  const launchSmall = (): void => {
    if (width <= 0 || height <= 0) {
      return;
    }
    if (sparks.length + rockets.length >= FIREWORKS_MAX_PARTICLES) {
      // At the cap: skip this launch, so the frame rate holds.
      return;
    }
    const x = width * (0.08 + rng() * 0.84);
    const burstY = height * (0.14 + rng() * 0.32);
    const drift = (rng() - 0.5) * width * 0.05;
    const color = pickColor();
    rockets.push({
      x0: x,
      y0: height,
      x1: x + drift,
      y1: burstY,
      rise: SMALL_RISE_MIN_S + rng() * SMALL_RISE_SPAN_S,
      age: 0,
      color,
      trailColor: color,
      trailInterval: SMALL_TRAIL_INTERVAL_S,
      trailAcc: 0,
      trailWidth: 1.8,
      shell: false,
    });
  };

  /** The trail sparks a climbing rocket drops, at a frame-rate-independent rate. */
  const dropTrail = (rocket: Rocket, dt: number): void => {
    rocket.trailAcc += dt;
    while (rocket.trailAcc >= rocket.trailInterval) {
      rocket.trailAcc -= rocket.trailInterval;
      const pos = rocketPos(rocket);
      const jitter = 24 * unit;
      spawnSpark(
        pos.x,
        pos.y,
        (rng() - 0.5) * jitter,
        (rng() - 0.5) * jitter,
        rocket.trailColor,
        rocket.trailWidth,
        (rocket.shell ? 0.3 : 0.25) + rng() * (rocket.shell ? 0.3 : 0.2),
      );
    }
  };

  /**
   * One bounded physics step: the suspense, the small rockets' climb, the
   * spark physics, and the flashes advance by `step` seconds. The climbing
   * shells are skipped here; {@link advanceShells} moves them.
   */
  const advance = (step: number): void => {
    // The suspense: launch small fireworks at rng-driven intervals. The
    // reschedule happens whether the launch happened or the cap skipped it.
    if (suspensing) {
      suspenseTime += step;
      if (suspenseTime >= nextLaunchAt) {
        launchSmall();
        nextLaunchAt = suspenseTime + LAUNCH_MIN_S + rng() * LAUNCH_SPAN_S;
      }
    }

    for (let i = rockets.length - 1; i >= 0; i--) {
      const rocket = rockets[i] as Rocket;
      if (rocket.shell) {
        // The shell climbs on the frame's real elapsed time, in its own pass
        // after the bounded steps: a gap past the cap must not cost it climb
        // time, because the boom and the result glow are wall-clock timers.
        continue;
      }
      rocket.age += step;
      dropTrail(rocket, step);
      if (rocket.age >= rocket.rise - BURST_EPSILON_S) {
        const pos = rocketPos(rocket);
        rockets.splice(i, 1);
        burst(
          pos.x,
          pos.y,
          FIREWORKS_SMALL_BURST_MIN +
            Math.floor(rng() * (FIREWORKS_SMALL_BURST_MAX - FIREWORKS_SMALL_BURST_MIN + 1)),
          110,
          260,
          0.7,
          1.15,
          2,
          26,
          0.1,
        );
      }
    }

    const gravity = GRAVITY * unit * step;
    const drag = DRAG_PER_SECOND ** step;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i] as Spark;
      spark.age += step;
      if (spark.age >= spark.life) {
        sparks.splice(i, 1);
        continue;
      }
      spark.vy += gravity;
      spark.vx *= drag;
      spark.vy *= drag;
      spark.x += spark.vx * step;
      spark.y += spark.vy * step;
    }

    for (let i = flashes.length - 1; i >= 0; i--) {
      const flash = flashes[i] as Flash;
      flash.age += step;
      if (flash.age >= flash.life) {
        flashes.splice(i, 1);
      }
    }
  };

  /**
   * Advances every climbing shell by `elapsed` — the time past its launch that
   * the frame carries — without the catch-up cap: the boom, the result glow,
   * and the settle are wall-clock timers, so a stalled frame must not leave
   * the shell climbing while they have already run. The trail sparks spawn at
   * the bounded rate.
   */
  const advanceShells = (elapsed: number, trailDt: number): void => {
    for (let i = rockets.length - 1; i >= 0; i--) {
      const rocket = rockets[i] as Rocket;
      if (!rocket.shell) {
        continue;
      }
      rocket.age += elapsed;
      dropTrail(rocket, trailDt);
      if (rocket.age >= rocket.rise - BURST_EPSILON_S) {
        const pos = rocketPos(rocket);
        rockets.splice(i, 1);
        burst(pos.x, pos.y, FIREWORKS_SHELL_BURST_COUNT, 240, 500, 0.9, 1.3, 2.4, 90, 0.14);
      }
    }
  };

  return {
    resize(w, h, u) {
      width = w;
      height = h;
      unit = u;
    },
    startSuspense() {
      suspensing = true;
      suspenseTime = 0;
      nextLaunchAt = FIRST_LAUNCH_S;
    },
    endSuspense() {
      suspensing = false;
    },
    launchShell(climbS = 0) {
      if (width <= 0 || height <= 0) {
        return;
      }
      rockets.push({
        x0: width / 2,
        y0: height,
        x1: width / 2,
        y1: height * FIREWORKS_SHELL_ANCHOR_Y,
        rise: FIREWORKS_SHELL_RISE_S,
        age: Math.max(0, climbS),
        color: '#ffffff',
        trailColor: '#ffffff',
        trailInterval: SHELL_TRAIL_INTERVAL_S,
        trailAcc: 0,
        trailWidth: 2,
        shell: true,
      });
    },
    update(dt, shellElapsed) {
      // The caller reports the frame's real elapsed time. The bounded parts of
      // the world (the suspense, the small rockets' climb, the spark physics)
      // split into small steps, and a gap longer than the catch-up cap
      // (a hidden tab resuming) advances only the cap, so one frame never does
      // unbounded work. The climbing shells are the exception: they advance by
      // `shellElapsed` (the frame's elapsed time by default), because the boom,
      // the result glow, and the settle are timers and the burst has to stay on
      // their schedule. A caller reporting time that spans the shell's launch
      // passes the time past the launch as `shellElapsed`, so the shell does
      // not climb time it has not flown. The shells advance even when the
      // bounded parts have nothing to do: the first frame after a canvas that
      // initialized without frames carries `dt` 0, yet the launch timer has
      // already started the climb, and the burst keeps the boom's moment.
      const elapsed = Math.max(0, dt);
      const total = Math.min(elapsed, MAX_CATCH_UP_S);
      if (total > 0) {
        const steps = Math.ceil(total / MAX_STEP_S);
        const step = total / steps;
        for (let i = 0; i < steps; i++) {
          advance(step);
        }
      }
      advanceShells(shellElapsed === undefined ? elapsed : Math.max(0, shellElapsed), total);
    },
    draw(ctx) {
      // The burst glows behind the sparks.
      for (const flash of flashes) {
        const alpha = Math.max(0, 1 - flash.age / flash.life) * 0.85;
        const gradient = ctx.createRadialGradient(
          flash.x,
          flash.y,
          0,
          flash.x,
          flash.y,
          flash.radius,
        );
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalAlpha = alpha;
        ctx.fillStyle = gradient;
        ctx.fillRect(
          flash.x - flash.radius,
          flash.y - flash.radius,
          flash.radius * 2,
          flash.radius * 2,
        );
      }

      // The streaks, batched per (color, width, alpha) bucket: one path and one
      // stroke per bucket instead of one stroke per spark.
      const buckets = new Map<
        string,
        { color: string; width: number; alpha: number; segs: number[] }
      >();
      for (const spark of sparks) {
        const remaining = spark.life - spark.age;
        const alpha = Math.min(1, remaining / (spark.life * (1 - FADE_FROM)));
        const bucket = Math.max(0.1, Math.round(alpha * 10) / 10);
        const key = `${spark.color}|${spark.width}|${bucket}`;
        let entry = buckets.get(key);
        if (!entry) {
          entry = { color: spark.color, width: spark.width, alpha: bucket, segs: [] };
          buckets.set(key, entry);
        }
        entry.segs.push(
          spark.x - spark.vx * TRAIL_S,
          spark.y - spark.vy * TRAIL_S,
          spark.x,
          spark.y,
        );
      }
      ctx.lineCap = 'round';
      for (const entry of buckets.values()) {
        ctx.globalAlpha = entry.alpha;
        ctx.strokeStyle = entry.color;
        ctx.lineWidth = entry.width;
        ctx.beginPath();
        for (let i = 0; i < entry.segs.length; i += 4) {
          ctx.moveTo(entry.segs[i] as number, entry.segs[i + 1] as number);
          ctx.lineTo(entry.segs[i + 2] as number, entry.segs[i + 3] as number);
        }
        ctx.stroke();
      }

      // The rocket heads, bright over everything.
      for (const rocket of rockets) {
        const pos = rocketPos(rocket);
        ctx.globalAlpha = 1;
        ctx.fillStyle = rocket.color;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, (rocket.shell ? 3 : 2.2) * unit, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
    get live() {
      return sparks.length + rockets.length;
    },
    get climbing() {
      return rockets.length > 0;
    },
    clear() {
      sparks.length = 0;
      rockets.length = 0;
      flashes.length = 0;
      suspensing = false;
      suspenseTime = 0;
      nextLaunchAt = FIRST_LAUNCH_S;
    },
  };
}
