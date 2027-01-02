#!/usr/bin/env python3
"""Generate the bundled sound assets for BingoStage (#29).

Every sound is synthesized here, in pure Python with a fixed random
seed, so running this script twice produces byte-identical files. No external
dependencies; the output is written to ``assets/sounds/`` next to the
repository root.

Every file is measured after generation and the run fails (exit code 1) if a
loudness target is missed:

- whole-file RMS level: -18 dBFS +/- 1.5 dB for every file
- peak: <= -1 dBFS for every file
- loop boundary (drum-roll, heartbeat): the step from the last sample back
  to the first must not exceed the largest step between interior samples, so
  the loop cannot click
- no leading or trailing silence: a run of zero samples at the start or the
  end of a file may not exceed 5 ms, so every file starts and ends with
  signal and the whole-file RMS reflects the audible level

Usage: python3 scripts/generate-sounds.py
"""

import math
import random
import struct
import sys
import wave
from pathlib import Path

SAMPLE_RATE = 44100
BIT_DEPTH = 16  # 16-bit PCM
CHANNELS = 1

# Loudness targets, from the plan for #29.
TARGET_RMS_DBFS = -18.0
RMS_TOLERANCE_DB = 1.5
PEAK_CEILING_DBFS = -1.0

# Plan criterion: every file starts and ends with signal, so a run of zero
# samples at either end of a file may not exceed this ("a few ms").
MAX_SILENCE_SECONDS = 0.005

OUTPUT_DIR = Path(__file__).resolve().parent.parent / "assets" / "sounds"


def dbfs_to_linear(dbfs: float) -> float:
    return 10.0 ** (dbfs / 20.0)


def linear_to_dbfs(value: float) -> float:
    if value <= 0.0:
        return float("-inf")
    return 20.0 * math.log10(value)


def rms_level(samples: list[float]) -> float:
    if not samples:
        return 0.0
    mean_square = sum(s * s for s in samples) / len(samples)
    return math.sqrt(mean_square)


def peak_level(samples: list[float]) -> float:
    return max((abs(s) for s in samples), default=0.0)


def normalize(samples: list[float]) -> tuple[list[float], float, float]:
    """Scale to the target RMS, then cap the peak. Returns (samples, rms, peak) in dBFS."""
    rms = rms_level(samples)
    if rms > 0.0:
        samples = [s * (dbfs_to_linear(TARGET_RMS_DBFS) / rms) for s in samples]
    peak = peak_level(samples)
    ceiling = dbfs_to_linear(PEAK_CEILING_DBFS)
    if peak > ceiling:
        samples = [s * (ceiling / peak) for s in samples]
    return samples, linear_to_dbfs(rms_level(samples)), linear_to_dbfs(peak_level(samples))


def packed_samples(samples: list[float]) -> list[int]:
    """Clamp to [-1, 1] and round to 16-bit PCM values."""
    return [max(-32768, min(32767, round(s * 32767))) for s in samples]


def quantize(samples: list[float]) -> bytes:
    """Clamp to [-1, 1] and pack as 16-bit little-endian PCM."""
    return b"".join(struct.pack("<h", value) for value in packed_samples(samples))


def write_wav(path: Path, samples: list[float]) -> None:
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(CHANNELS)
        wav.setsampwidth(BIT_DEPTH // 8)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(quantize(samples))


def duration_samples(seconds: float) -> int:
    return round(seconds * SAMPLE_RATE)


def band_limited_noise(count: int, rng: random.Random, low_hz: float, high_hz: float) -> list[float]:
    """White noise shaped by one-pole low- and high-pass filters."""
    raw = [rng.uniform(-1.0, 1.0) for _ in range(count)]
    # One-pole low-pass: y[i] = y[i-1] + a * (x[i] - y[i-1])
    a_low = 1.0 - math.exp(-2.0 * math.pi * low_hz / SAMPLE_RATE)
    low = []
    y = 0.0
    for x in raw:
        y += a_low * (x - y)
        low.append(y)
    # One-pole high-pass: y[i] = b * (y[i-1] + x[i] - x[i-1])
    b_high = 1.0 / (1.0 + 2.0 * math.pi * high_hz / SAMPLE_RATE)
    high = []
    prev_x = 0.0
    prev_y = 0.0
    for x in low:
        y = b_high * (prev_y + x - prev_x)
        high.append(y)
        prev_x = x
        prev_y = y
    peak = peak_level(high)
    if peak > 0.0:
        high = [s / peak for s in high]
    return high


def generate_drum_roll() -> list[float]:
    """A 2.0 s suspense roll that loops seamlessly.

    The amplitude follows a triangle-wave envelope at 11 Hz with exactly 22
    full cycles in the file, so the envelope at the loop boundary is
    continuous. The texture is stationary filtered noise, so nothing clicks
    at the join.
    """
    rng = random.Random(2901)
    seconds = 2.0
    count = duration_samples(seconds)
    envelope_hz = 11.0
    cycles = envelope_hz * seconds  # 22, an integer: env(0) == env(seconds)
    noise = band_limited_noise(count, rng, low_hz=2200.0, high_hz=150.0)
    samples = []
    for i in range(count):
        t = i / SAMPLE_RATE
        frac = (envelope_hz * t) % 1.0
        triangle = 1.0 - abs(2.0 * frac - 1.0)  # 0 -> 1 -> 0 per cycle
        envelope = 0.55 + 0.45 * triangle
        samples.append(noise[i] * envelope)
    return samples


def generate_stop() -> list[float]:
    """A decisive stop cue: a short noise clack plus a fast descending sweep."""
    rng = random.Random(2902)
    seconds = 0.35
    count = duration_samples(seconds)
    clack_count = duration_samples(0.008)
    clack = band_limited_noise(clack_count, rng, low_hz=6000.0, high_hz=400.0)
    sweep_start_hz = 660.0
    sweep_end_hz = 220.0
    # The sweep decays through the end of the file: a shorter sweep would
    # leave a silent tail, against the plan's "starts and ends with signal"
    # criterion and with it the whole-file RMS measurement.
    sweep_seconds = seconds
    decay = 0.09
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        value = 0.0
        if i < clack_count:
            envelope = 1.0 - i / clack_count
            value += clack[i] * envelope * 0.8
        if t < sweep_seconds:
            frac = t / sweep_seconds
            frequency = sweep_start_hz + (sweep_end_hz - sweep_start_hz) * frac
            phase += 2.0 * math.pi * frequency / SAMPLE_RATE
            value += math.sin(phase) * math.exp(-t / decay)
        samples.append(value)
    return samples


def generate_chime() -> list[float]:
    """A pleasant reveal: a struck C6 tone with two decaying partials."""
    seconds = 1.1
    count = duration_samples(seconds)
    attack_count = duration_samples(0.002)
    fundamental_hz = 1046.5  # C6
    partials = [
        (1.0, 1.0, 0.35),  # (multiple, amplitude, decay time constant)
        (2.0, 0.5, 0.25),
        (3.0, 0.25, 0.18),
    ]
    phases = [0.0 for _ in partials]
    samples = []
    for i in range(count):
        t = i / SAMPLE_RATE
        value = 0.0
        for p, (multiple, amplitude, tau) in enumerate(partials):
            phases[p] += 2.0 * math.pi * fundamental_hz * multiple / SAMPLE_RATE
            value += amplitude * math.sin(phases[p]) * math.exp(-t / tau)
        if i < attack_count:
            value *= i / attack_count
        samples.append(value)
    return samples


def generate_heartbeat() -> list[float]:
    """A low heartbeat loop that speeds up across the file (#20).

    "Lub-dub" thump pairs (short low sine bursts with a fast attack and an
    exponential decay) at a tempo that accelerates from 56 to 148 BPM over
    the 10 s file. The host repeats the file as the loop cue, so a suspense
    longer than one pass restarts the acceleration from slow; the first and
    last beats stay away from the file edges so the loop boundary falls in
    the gap between beats.

    A quiet low noise bed runs under the whole file: it keeps the file free
    of silent runs (the edge-silence and RMS criteria) and keeps the loop
    boundary continuous. The thump attacks are the loudest steps in the
    file, so the boundary step (bed only) stays below the largest interior
    step and the loop cannot click.
    """
    rng = random.Random(2903)
    seconds = 10.0
    count = duration_samples(seconds)
    bed = band_limited_noise(count, rng, low_hz=150.0, high_hz=35.0)
    bed_level = 0.04
    samples = [bed_level * value for value in bed]

    start_bpm = 56.0
    end_bpm = 148.0
    lub_hz = 66.0
    dub_hz = 58.0
    attack_samples = duration_samples(0.003)

    def thump(center: int, hz: float, amplitude: float, decay_s: float) -> None:
        # Five decay constants cover the tail; the pitch drops slightly through
        # the thump, as a real heart sound does.
        length = duration_samples(decay_s * 5.0)
        phase = 0.0
        for j in range(length):
            index = center + j
            if index >= count:
                break
            t = j / SAMPLE_RATE
            frequency = hz * (1.0 - 0.22 * min(1.0, t / 0.09))
            phase += 2.0 * math.pi * frequency / SAMPLE_RATE
            envelope = math.exp(-t / decay_s)
            if j < attack_samples:
                envelope *= j / attack_samples
            samples[index] += amplitude * math.sin(phase) * envelope

    # The first beat starts after the loop-edge gap; the loop stops early
    # enough that the last thump's tail ends before the file does.
    t = 0.18
    while t < seconds - 0.6:
        bpm = start_bpm + (end_bpm - start_bpm) * (t / seconds)
        interval = 60.0 / bpm
        thump(int(t * SAMPLE_RATE), lub_hz, 1.0, 0.055)
        # The dub follows the lub at a third of the beat interval: softer,
        # shorter, and lower-pitched than the lub.
        thump(
            int(t * SAMPLE_RATE) + int(0.34 * interval * SAMPLE_RATE),
            dub_hz,
            0.62,
            0.04,
        )
        t += interval
    return samples


def generate_flip() -> list[float]:
    """A card-flip cue (#20): a noise swoosh that swells, passes, and ends in a soft snap.

    The swoosh starts at the file edge (one zero sample at most, within the
    edge-silence criterion) and its decaying tail runs to the last sample, so
    the file ends with signal. The snap is a short high noise clack near the
    end, like the stop cue's clack.
    """
    rng = random.Random(2904)
    seconds = 0.32
    count = duration_samples(seconds)
    swoosh = band_limited_noise(count, rng, low_hz=5500.0, high_hz=700.0)
    clack_count = duration_samples(0.008)
    clack = band_limited_noise(clack_count, rng, low_hz=6000.0, high_hz=500.0)
    peak_at = 0.10
    decay = 0.05
    clack_start = int(0.75 * seconds * SAMPLE_RATE)
    samples = []
    for i in range(count):
        t = i / SAMPLE_RATE
        if t < peak_at:
            envelope = (t / peak_at) ** 1.2
        else:
            envelope = math.exp(-(t - peak_at) / decay)
        value = swoosh[i] * envelope * 0.9
        clack_index = i - clack_start
        if 0 <= clack_index < clack_count:
            value += clack[clack_index] * (1.0 - clack_index / clack_count) * 0.55
        samples.append(value)
    return samples


def loopable_bed(
    count: int,
    rng: random.Random,
    low_hz: float,
    high_hz: float,
    fade: int,
) -> list[float]:
    """A filtered-noise bed that loops without a click: crossfades the tail over the head.

    A plain noise bed has arbitrary values at the two edges, so the wrap-around
    step can exceed every interior step and click at the loop point. Generating
    ``count + fade`` samples and blending the last ``fade`` of them over the
    first makes the bed continue into itself at the scale of the interior
    steps: the first sample keeps growing from the last one, and the blend is
    seamless where it ends.
    """
    noise = band_limited_noise(count + fade, rng, low_hz=low_hz, high_hz=high_hz)
    bed = [0.0] * count
    for i in range(fade):
        w = i / fade
        bed[i] = noise[i] * w + noise[count + i] * (1.0 - w)
    for i in range(fade, count):
        bed[i] = noise[i]
    return bed


def generate_murmur() -> list[float]:
    """An electronic murmur loop (#22): low detuned tones over a quiet noise bed.

    The tones are sine waves whose frequencies complete a whole number of
    cycles in the 6 s file (each is k/6 Hz), and every amplitude LFO runs
    whole cycles too, so all components are phase-continuous at the loop
    boundary. The 110 Hz and 111 Hz pair beats once per second, which gives
    the murmur its slow electronic wobble. The bed is the loopable filtered
    noise from ``loopable_bed``, so its wrap-around step stays within the
    interior steps as well.
    """
    rng = random.Random(2905)
    seconds = 6.0
    count = duration_samples(seconds)
    bed = loopable_bed(count, rng, low_hz=420.0, high_hz=60.0, fade=duration_samples(1.5))
    bed_level = 0.05
    # (frequency Hz, amplitude, LFO frequency Hz, LFO depth); the LFOs multiply
    # the amplitude between 1-depth and 1+depth.
    tones = [
        (55.0, 0.30, 0.5, 0.20),
        (82.5, 0.12, 1.0, 0.10),
        (110.0, 0.22, 1.0 / 3.0, 0.15),
        (111.0, 0.18, 0.0, 0.0),
    ]
    samples = []
    for i in range(count):
        t = i / SAMPLE_RATE
        value = bed_level * bed[i]
        for hz, amplitude, lfo_hz, depth in tones:
            lfo = 1.0 + depth * math.sin(2.0 * math.pi * lfo_hz * t)
            value += amplitude * lfo * math.sin(2.0 * math.pi * hz * t)
        samples.append(value)
    return samples


def generate_whoosh() -> list[float]:
    """A stop cue (#22): a soft noise swoosh that swells, passes, and decays.

    Like the flip cue's swoosh but slower and without its snap: the envelope
    swells to its peak at 40% of the file and decays exponentially to the
    last sample, so the file ends with signal. The first sample is one zero
    (the envelope starts at zero), within the edge-silence criterion.
    """
    rng = random.Random(2906)
    seconds = 0.45
    count = duration_samples(seconds)
    swoosh = band_limited_noise(count, rng, low_hz=3000.0, high_hz=200.0)
    peak_at = 0.4 * seconds
    decay = 0.12
    samples = []
    for i in range(count):
        t = i / SAMPLE_RATE
        if t < peak_at:
            envelope = (t / peak_at) ** 1.5
        else:
            envelope = math.exp(-(t - peak_at) / decay)
        samples.append(swoosh[i] * envelope * 0.95)
    return samples


def generate_pop() -> list[float]:
    """A balloon pop for the Kusudama stop cue (#24, reworked for #80): a
    rubber snap plus a short resonant membrane decay over a soft air tail.

    The snap is the rupture crack: a few milliseconds of bright band-passed
    noise with a near-instant attack. The membrane is the torn rubber and the
    air column ringing together: a fundamental whose pitch relaxes downward
    as the tension releases, a faster overtone, and a little band-passed noise
    for a rubbery texture instead of a pure tone. A low thump and an airy
    noise tail run through the last sample, so the file ends with signal (the
    edge-silence criterion) and the whole-file RMS stays measurable.
    """
    rng = random.Random(2905)
    seconds = 0.3
    count = duration_samples(seconds)
    # The snap: the rupture crack, the loudest transient in the file.
    snap_length = duration_samples(0.003)
    snap_attack = duration_samples(0.0003)
    snap = band_limited_noise(snap_length, rng, low_hz=9000.0, high_hz=1200.0)
    snap_decay = 0.001
    # The membrane: fundamental and overtone relax downward together as the
    # rubber's tension releases over the first 60 ms.
    fundamental_hz = 430.0
    relax_depth = 0.15
    relax_seconds = 0.06
    membrane_decay = 0.045
    overtone_ratio = 2.05
    overtone_decay = 0.02
    membrane_noise = band_limited_noise(count, rng, low_hz=4500.0, high_hz=2000.0)
    # The body: a low thump, and an airy tail that carries the sound to the
    # last sample.
    thump_hz = 160.0
    thump_decay = 0.03
    air = band_limited_noise(count, rng, low_hz=6000.0, high_hz=1500.0)
    air_decay = 0.11
    attack_seconds = 0.001

    samples = []
    membrane_phase = 0.0
    overtone_phase = 0.0
    thump_phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        value = 0.0
        if i < snap_length:
            envelope = math.exp(-t / snap_decay)
            if i < snap_attack:
                envelope *= i / snap_attack
            value += snap[i] * envelope * 0.9
        attack = min(1.0, t / attack_seconds)
        glide = 1.0 - relax_depth * min(1.0, t / relax_seconds)
        membrane_phase += 2.0 * math.pi * fundamental_hz * glide / SAMPLE_RATE
        overtone_phase += 2.0 * math.pi * fundamental_hz * overtone_ratio * glide / SAMPLE_RATE
        thump_phase += 2.0 * math.pi * thump_hz / SAMPLE_RATE
        value += 0.8 * math.sin(membrane_phase) * math.exp(-t / membrane_decay) * attack
        value += 0.35 * math.sin(overtone_phase) * math.exp(-t / overtone_decay) * attack
        value += 0.15 * membrane_noise[i] * math.exp(-t / membrane_decay) * attack
        value += 0.3 * math.sin(thump_phase) * math.exp(-t / thump_decay) * attack
        value += 0.12 * air[i] * math.exp(-t / air_decay)
        samples.append(value)
    return samples


def generate_tick() -> list[float]:
    """A short, bright tick for the Roulette deceleration cue (#21): a click plus a damped pin tone.

    The tone's decay runs through the end of the file, like the stop cue's
    sweep, so the file ends with signal and the whole-file RMS stays
    measurable.
    """
    rng = random.Random(2907)
    seconds = 0.09
    count = duration_samples(seconds)
    click_count = duration_samples(0.005)
    click = band_limited_noise(click_count, rng, low_hz=9000.0, high_hz=1500.0)
    pin_hz = 2500.0
    decay = 0.016
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        value = 0.0
        if i < click_count:
            value += click[i] * (1.0 - i / click_count) * 0.8
        phase += 2.0 * math.pi * pin_hz / SAMPLE_RATE
        value += math.sin(phase) * math.exp(-t / decay)
        samples.append(value)
    return samples


def generate_beep() -> list[float]:
    """A short countdown beep for the Countdown effect (#25): a 660 Hz tone with a fast attack.

    A pure tone needs no noise, so the generator is fully deterministic without a seed. The
    exponential decay runs through the end of the file, like the tick's pin, so the file ends
    with signal and the whole-file RMS stays measurable.
    """
    seconds = 0.12
    count = duration_samples(seconds)
    hz = 660.0
    attack_s = 0.003
    decay_s = 0.05
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / attack_s)
        phase += 2.0 * math.pi * hz / SAMPLE_RATE
        value = math.sin(phase) * attack * math.exp(-t / decay_s)
        samples.append(value)
    return samples


def generate_beep_high() -> list[float]:
    """The high tone at the Countdown result (#25): a 1320 Hz tone, an octave above the beep.

    Longer than the beep so it reads as the "go" of the countdown. Like the beep, the decay runs
    through the end of the file so the file ends with signal.
    """
    seconds = 0.3
    count = duration_samples(seconds)
    hz = 1320.0
    attack_s = 0.003
    decay_s = 0.12
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / attack_s)
        phase += 2.0 * math.pi * hz / SAMPLE_RATE
        value = math.sin(phase) * attack * math.exp(-t / decay_s)
        samples.append(value)
    return samples


def generate_flap() -> list[float]:
    """A dry flap clack for the Split-flap display stop cue (#23): a soft noise snap over a woody thock.

    The thock's decay runs through the end of the file, like the tick's pin
    tone, so the file ends with signal and the whole-file RMS stays
    measurable.
    """
    rng = random.Random(2908)
    seconds = 0.12
    count = duration_samples(seconds)
    snap_count = duration_samples(0.004)
    snap = band_limited_noise(snap_count, rng, low_hz=5200.0, high_hz=700.0)
    thock_hz = 420.0
    decay = 0.022
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        value = 0.0
        if i < snap_count:
            value += snap[i] * (1.0 - i / snap_count) * 0.7
        phase += 2.0 * math.pi * thock_hz / SAMPLE_RATE
        value += math.sin(phase) * math.exp(-t / decay)
        samples.append(value)
    return samples


def generate_applause() -> list[float]:
    """Applause for the Kusudama reveal cue (#24, reworked for #80): layered
    crowds of varied claps over a quiet bed.

    The main crowd is a dense stream of claps whose density swells toward the
    middle of the file. Every clap draws its own length, bandwidth, decay,
    amplitude, and attack from the seeded rng, so no two claps are alike and
    individual claps stay audible instead of summing to a uniform hiss. A
    sparser, darker back layer with a flatter density runs under it for depth,
    as if the back of the room keeps clapping after the front thins. Each
    clap's window is several decay constants long, so every tail dies softly
    inside the window instead of being cut off. The overall level swells in
    over the first 0.4 s and sustains; the claps thin toward the end and their
    tails die into a quiet noise bed that runs under the whole file, so the
    file fades gently to that bed and still starts and ends with signal (the
    edge-silence criterion), with the whole-file RMS measurable.
    """
    rng = random.Random(2906)
    seconds = 2.4
    count = duration_samples(seconds)
    bed = band_limited_noise(count, rng, low_hz=3500.0, high_hz=450.0)
    samples = [0.055 * value for value in bed]

    def level_at(t: float) -> float:
        """The swell applied to every clap; the bed carries the level to the end."""
        if t < 0.4:
            return 0.6 + 0.4 * (t / 0.4)
        return 1.0

    def add_claps(
        onsets: tuple[float, float],
        density: tuple[float, float],
        length: tuple[float, float],
        decay_ratio: tuple[float, float],
        band_low: tuple[float, float],
        band_high: tuple[float, float],
        amplitude: tuple[float, float],
        last_onset: float,
    ) -> None:
        """Adds one clap layer to ``samples``.

        Onsets sit on a jittered grid: the step comes from ``onsets`` and
        shrinks where the density is higher, and a clap fires when the rng
        beats the density. The density falls from ``density[0]`` at the file
        middle to ``density[1]`` at the edges. Every clap draws its own length
        (``length``), decay (``length`` divided by a factor from
        ``decay_ratio``, so the window is several decay constants long and the
        tail dies softly inside it), bandwidth (``band_low``/``band_high``),
        amplitude (``amplitude``), and attack (1-2 ms). No onset starts after
        ``last_onset``, so even the longest window ends inside the file.
        """
        t = rng.uniform(0.02, 0.06)
        while t < last_onset:
            center = t / seconds
            level = density[0] - (density[0] - density[1]) * abs(2.0 * center - 1.0)
            if rng.random() < level:
                length_seconds = rng.uniform(*length)
                length_samples = duration_samples(length_seconds)
                decay = length_seconds / rng.uniform(*decay_ratio)
                clap = band_limited_noise(
                    length_samples,
                    rng,
                    low_hz=rng.uniform(*band_high),
                    high_hz=rng.uniform(*band_low),
                )
                clap_amplitude = rng.uniform(*amplitude)
                attack = rng.randint(duration_samples(0.001), duration_samples(0.002))
                swell = level_at(t)
                start = int(t * SAMPLE_RATE)
                for j in range(length_samples):
                    index = start + j
                    if index >= count:
                        break
                    if j < attack:
                        envelope = j / attack
                    else:
                        envelope = math.exp(-(j - attack) / SAMPLE_RATE / decay)
                    samples[index] += clap_amplitude * swell * clap[j] * envelope
            t += rng.uniform(*onsets) / max(level, 0.25)

    # The main crowd: dense, bright, and swelled toward the middle of the file.
    add_claps(
        onsets=(0.008, 0.020),
        density=(1.0, 0.35),
        length=(0.035, 0.075),
        decay_ratio=(4.0, 5.5),
        band_low=(650.0, 1300.0),
        band_high=(3200.0, 6800.0),
        amplitude=(0.45, 1.0),
        last_onset=seconds - 0.12,
    )
    # The back layer: sparser, darker, longer-ringing, flatter across the file.
    add_claps(
        onsets=(0.045, 0.110),
        density=(0.75, 0.55),
        length=(0.045, 0.095),
        decay_ratio=(3.8, 5.0),
        band_low=(300.0, 700.0),
        band_high=(1800.0, 3000.0),
        amplitude=(0.25, 0.55),
        last_onset=seconds - 0.14,
    )
    return samples


def generate_distant_pops() -> list[float]:
    """Distant firework pops for the Fireworks loop cue (#26): a quiet night bed
    under a handful of muffled pops.

    Each pop is a low-passed noise burst with a fast attack plus a low sine
    thump whose pitch drops slightly, like a firework bursting far away. The
    bed carries enough level, and the attacks enough softness, that the file's
    crest factor stays inside the loudness targets. The pops sit away from both
    file edges, so the loop boundary falls in bed only, like the heartbeat's
    beat gap; the bed is the loopable filtered noise from ``loopable_bed``, so
    the wrap-around step stays within the interior steps.
    """
    rng = random.Random(2908)
    seconds = 5.0
    count = duration_samples(seconds)
    bed = loopable_bed(count, rng, 380.0, 45.0, fade=duration_samples(1.5))
    samples = [0.18 * value for value in bed]

    attack = duration_samples(0.004)
    for _ in range(14):
        # Pops stay at least 0.4 s from the edges: their longest tail is 0.12 s.
        t = rng.uniform(0.4, seconds - 0.5)
        start = int(t * SAMPLE_RATE)
        # The muffled burst: dark noise with a fast attack and a short decay.
        burst_length = duration_samples(0.05)
        burst = band_limited_noise(burst_length, rng, 500.0, 60.0)
        burst_decay = 0.016
        amplitude = rng.uniform(0.2, 0.34)
        for j in range(burst_length):
            index = start + j
            if index >= count:
                break
            tt = j / SAMPLE_RATE
            envelope = math.exp(-tt / burst_decay)
            if j < attack:
                envelope *= j / attack
            samples[index] += amplitude * burst[j] * envelope
        # The thump under the burst: a low sine dropping as it decays.
        thump_length = duration_samples(0.12)
        hz = rng.uniform(65.0, 105.0)
        thump_decay = 0.045
        phase = 0.0
        for j in range(thump_length):
            index = start + j
            if index >= count:
                break
            tt = j / SAMPLE_RATE
            frequency = hz * (1.0 - 0.25 * min(1.0, tt / 0.05))
            phase += 2.0 * math.pi * frequency / SAMPLE_RATE
            envelope = math.exp(-tt / thump_decay)
            if j < attack:
                envelope *= j / attack
            samples[index] += 0.8 * amplitude * math.sin(phase) * envelope
    return samples


def generate_whistle() -> list[float]:
    """A rocket whistle for the Fireworks stop cue (#26): a rising whine with a
    breathy noise edge.

    The tone climbs from 650 Hz to 1450 Hz over the first 0.5 s and eases back
    down, with a slight vibrato; band-passed noise gives it the breath of a real
    whistle. The envelope decays exponentially through the end of the file, so
    the file ends with signal and the whole-file RMS stays measurable.
    """
    rng = random.Random(2909)
    seconds = 0.85
    count = duration_samples(seconds)
    noise = band_limited_noise(count, rng, 4200.0, 950.0)
    start_hz = 650.0
    peak_hz = 1450.0
    rise_seconds = 0.5
    attack_samples = duration_samples(0.004)
    decay = 0.3
    samples = []
    phase = 0.0
    for i in range(count):
        t = i / SAMPLE_RATE
        if t < rise_seconds:
            frequency = start_hz + (peak_hz - start_hz) * (t / rise_seconds)
        else:
            frequency = peak_hz - 260.0 * ((t - rise_seconds) / (seconds - rise_seconds))
        frequency *= 1.0 + 0.012 * math.sin(2.0 * math.pi * 26.0 * t)
        phase += 2.0 * math.pi * frequency / SAMPLE_RATE
        tone = math.sin(phase) + 0.35 * noise[i]
        envelope = math.exp(-t / decay)
        if i < attack_samples:
            envelope *= i / attack_samples
        samples.append(tone * envelope * 0.55)
    return samples


def generate_boom() -> list[float]:
    """An explosion for the Fireworks stop cue (#26): a low pitch-drop thump under
    a noise burst.

    The thump's pitch drops from 95 Hz to 38 Hz as it decays, like a firework
    burst heard across the room; the noise burst carries the crack. A quiet
    noise bed runs under the whole file, so the file starts and ends with signal
    (the edge-silence criterion) and the whole-file RMS stays measurable.
    """
    rng = random.Random(2910)
    seconds = 1.2
    count = duration_samples(seconds)
    bed = band_limited_noise(count, rng, 900.0, 120.0)
    samples = [0.035 * value for value in bed]

    # The crack: bright-ish noise with a fast attack and a short decay.
    burst_length = duration_samples(0.4)
    burst = band_limited_noise(burst_length, rng, 2600.0, 250.0)
    attack = duration_samples(0.003)
    burst_decay = 0.1
    for j in range(burst_length):
        tt = j / SAMPLE_RATE
        envelope = math.exp(-tt / burst_decay)
        if j < attack:
            envelope *= j / attack
        samples[j] += 0.9 * burst[j] * envelope

    # The thump: a low sine dropping from 95 Hz to 38 Hz as it decays.
    thump_length = duration_samples(0.5)
    start_hz = 95.0
    end_hz = 38.0
    drop_seconds = 0.16
    decay = 0.24
    thump_attack = duration_samples(0.004)
    phase = 0.0
    for j in range(thump_length):
        tt = j / SAMPLE_RATE
        frequency = end_hz + (start_hz - end_hz) * max(0.0, 1.0 - tt / drop_seconds)
        phase += 2.0 * math.pi * frequency / SAMPLE_RATE
        envelope = math.exp(-tt / decay)
        if j < thump_attack:
            envelope *= j / thump_attack
        samples[j] += 0.85 * math.sin(phase) * envelope
    return samples


def generate_reach() -> list[float]:
    """A bright two-tone reach call for the light highlight mode (#120).

    Two ascending struck tones (E5 then B5, a perfect fourth apart), the second
    entering as the first decays, each with a fast attack and partials like the
    chime. Both tones decay through the end of the file, so it starts and ends
    with signal (the edge-silence criterion) without a noise bed.
    """
    seconds = 0.85
    count = duration_samples(seconds)
    attack_count = duration_samples(0.002)
    # (start seconds, fundamental Hz, decay time constant)
    notes = [
        (0.0, 659.25, 0.30),  # E5
        (0.16, 987.77, 0.40),  # B5, ringing to the end of the file
    ]
    # (multiple of the fundamental, amplitude), like the chime's struck tone.
    partials = [(1.0, 1.0), (2.0, 0.4), (3.0, 0.2)]
    samples = [0.0] * count
    for start, fundamental_hz, tau in notes:
        start_index = duration_samples(start)
        phases = [0.0] * len(partials)
        for i in range(count - start_index):
            t = i / SAMPLE_RATE
            value = 0.0
            for p, (multiple, amplitude) in enumerate(partials):
                phases[p] += 2.0 * math.pi * fundamental_hz * multiple / SAMPLE_RATE
                value += amplitude * math.sin(phases[p]) * math.exp(-t / tau)
            if i < attack_count:
                value *= i / attack_count
            samples[start_index + i] += value
    return samples


def loop_boundary_ok(samples: list[float]) -> bool:
    """The wrap-around step must not exceed the largest interior step."""
    boundary_step = abs(samples[0] - samples[-1])
    max_interior_step = max(
        abs(samples[i + 1] - samples[i]) for i in range(len(samples) - 1)
    )
    return boundary_step <= max_interior_step


def edge_silence_samples(packed: list[int]) -> tuple[int, int]:
    """Length of the leading and trailing runs of zero samples."""
    lead = 0
    for value in packed:
        if value != 0:
            break
        lead += 1
    trail = 0
    for value in reversed(packed):
        if value != 0:
            break
        trail += 1
    return lead, trail


def check(name: str, samples: list[float], rms_dbfs: float, peak_dbfs: float) -> bool:
    ok = True
    if not (TARGET_RMS_DBFS - RMS_TOLERANCE_DB <= rms_dbfs <= TARGET_RMS_DBFS + RMS_TOLERANCE_DB):
        print(f"FAIL {name}: RMS {rms_dbfs:.1f} dBFS is outside "
              f"{TARGET_RMS_DBFS:+.1f} +/- {RMS_TOLERANCE_DB} dBFS")
        ok = False
    if peak_dbfs > PEAK_CEILING_DBFS + 1e-9:
        print(f"FAIL {name}: peak {peak_dbfs:.1f} dBFS exceeds {PEAK_CEILING_DBFS:.1f} dBFS")
        ok = False
    return ok


def main() -> int:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    sounds = [
        ("drum-roll.wav", generate_drum_roll(), True),
        ("stop.wav", generate_stop(), False),
        ("chime.wav", generate_chime(), False),
        ("heartbeat.wav", generate_heartbeat(), True),
        ("flip.wav", generate_flip(), False),
        ("murmur.wav", generate_murmur(), True),
        ("whoosh.wav", generate_whoosh(), False),
        ("pop.wav", generate_pop(), False),
        ("tick.wav", generate_tick(), False),
        ("beep.wav", generate_beep(), False),
        ("beep-high.wav", generate_beep_high(), False),
        ("applause.wav", generate_applause(), False),
        ("flap.wav", generate_flap(), False),
        ("distant-pops.wav", generate_distant_pops(), True),
        ("whistle.wav", generate_whistle(), False),
        ("boom.wav", generate_boom(), False),
        ("reach.wav", generate_reach(), False),
    ]
    all_ok = True
    print(f"{'file':<16} {'seconds':>8} {'peak dBFS':>10} {'RMS dBFS':>9}  status")
    for name, samples, is_loop in sounds:
        normalized, rms_dbfs, peak_dbfs = normalize(samples)
        write_wav(OUTPUT_DIR / name, normalized)
        ok = check(name, normalized, rms_dbfs, peak_dbfs)
        lead, trail = edge_silence_samples(packed_samples(normalized))
        max_silence = duration_samples(MAX_SILENCE_SECONDS)
        if lead > max_silence or trail > max_silence:
            print(f"FAIL {name}: {lead} leading / {trail} trailing zero samples "
                  f"exceed {MAX_SILENCE_SECONDS * 1000:.0f} ms of silence")
            ok = False
        if is_loop:
            if not loop_boundary_ok(normalized):
                print(f"FAIL {name}: loop boundary step exceeds the largest interior step")
                ok = False
        status = "ok" if ok else "FAILED"
        all_ok = all_ok and ok
        print(f"{name:<16} {len(normalized) / SAMPLE_RATE:>8.3f} {peak_dbfs:>10.1f} "
              f"{rms_dbfs:>9.1f}  {status}")
    if not all_ok:
        print("Sound generation failed the loudness targets")
        return 1
    print(f"Wrote {len(sounds)} files to {OUTPUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
