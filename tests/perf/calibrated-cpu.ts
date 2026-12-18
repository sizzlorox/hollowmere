/**
 * Load-relative cost measurement for tests/perf.test.ts.
 *
 * A raw time budget measures the machine as much as the simulation: the
 * seed-42 year cost 6-7 s of CPU alone and 10-10.7 s inside busy merge gates
 * with byte-identical code (shared cores, hyperthreads, caches).
 *
 * So the year is measured against a fixed calibration workload run in the same
 * process, finely *interleaved* with the simulation: after every `chunkTicks`
 * ticks one calibration unit runs. Both sides see the same load at the same
 * moments, so load stretches both alike, and the ratio
 *
 *     cost = time in the simulation / time of one calibration unit
 *
 * (the run's cost in "calibration units") stays put. A slower simulation
 * stretches the sim side only, so the ratio rises with it.
 *
 * Spans are timed with performance.now(), not process CPU time: on Windows
 * process CPU time advances in ~15.6 ms steps, far coarser than a chunk.
 * Wall time also counts time the OS gives to other processes, but with fine
 * interleaving that lands on both sides in proportion and cancels in the ratio.
 *
 * The calibration unit does what the simulation does most: allocate small
 * short-lived objects and arrays, sort, build string keys, Map get/set and a
 * little float math. Chosen by measurement (2026-12-16, seven seed-42 years on
 * a machine under varying real load, sim wall 8.6-14.5 s): this workload's
 * cost stayed within 1942-2088 units (+-4%), while a cache-resident pointer
 * walk drifted +-9%, an 8 MB random-access walk +-12% and a pure float loop
 * +-15%. The sim is allocation- and GC-bound, so load stretches it the way it
 * stretches this, not the way it stretches arithmetic or memory latency.
 */

export function cpuMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

/**
 * Busy-works (burns CPU, never sleeps) for `ms` of wall time: the test seam
 * for "this code got slower". It allocates like the sim does, because an
 * idle spin lets V8's concurrent GC finish and hands the pause to whatever
 * allocates next, which made the unit after a spin ~1.4x dearer.
 */
export function spin(ms: number): void {
  if (ms <= 0) return;
  const end = performance.now() + ms;
  let junk: { x: number; y: number }[] = [];
  while (performance.now() < end) {
    for (let i = 0; i < 16; i++) junk.push({ x: i, y: junk.length });
    if (junk.length > 1024) junk = [];
  }
  calibrationSink += junk.length;
}

const STEPS_PER_UNIT = 7_500;

/** Kept so the optimiser cannot drop the calibration work. */
export let calibrationSink = 0;

/**
 * One calibration unit: a fixed, deterministic amount of sim-like work (the
 * same seed every unit, so every unit does identical work).
 */
export function calibrationUnit(): void {
  let s = 1;
  let acc = 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < STEPS_PER_UNIT; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const pair = [
      { x: s & 63, y: (s >>> 6) & 63 },
      { x: (s >>> 12) & 63, y: (s >>> 18) & 63 },
    ];
    pair.sort((a, b) => a.x - b.x);
    const key = `${pair[0].x},${pair[0].y}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    acc += Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
  }
  calibrationSink = acc + counts.size;
}

/** One chunk of ticks and the calibration unit that ran right after it. */
export interface Chunk {
  /** Time (ms) of the chunk's ticks, including anything injected there. */
  simMs: number;
  /** Time (ms) of the unit after it, including anything injected there. */
  unitMs: number;
}

export interface CalibratedRun {
  ticks: number;
  /** Time (ms) of `setup`. */
  setupMs: number;
  /** Time (ms) of the unit that ran before `setup`. */
  firstUnitMs: number;
  chunks: Chunk[];
  /** Time (ms) spent in setup and ticks. */
  simMs: number;
  /** Time (ms) spent in calibration units. */
  calibrationMs: number;
  calibrationUnits: number;
  /** Process CPU time (ms) of the whole run, both sides: for the log. */
  totalCpuMs: number;
  /** The run's cost in calibration units: simMs / (calibrationMs per unit). */
  cost: number;
}

export interface CalibratedRunOptions {
  /** Ticks to simulate (after `setup`). */
  ticks: number;
  /** Simulation setup, counted on the sim side (e.g. `() => init(42)`). */
  setup: () => void;
  /** One simulation tick; gets the index of the chunk it belongs to. */
  step: (chunk: number) => void;
  /** Run one calibration unit after this many ticks (and one before setup). */
  chunkTicks: number;
  /**
   * Test seam: runs inside each calibration unit's timed span, with the index
   * of the chunk the unit follows (-1 for the unit before setup) and the ms
   * the unit itself took.
   */
  calibrationHook?: (chunk: number, unitMs: number) => void;
  /**
   * Test seam, the sim-side twin of `calibrationHook`: runs inside each
   * chunk's timed span, after its ticks, with the chunk's index and the ms
   * its ticks took. Both sides inject a delay the same way, so a delay that
   * scales both alike reads as no change in cost.
   */
  chunkHook?: (chunk: number, simMs: number) => void;
}

/** Simulates `ticks` ticks with calibration units interleaved. */
export function runCalibrated(o: CalibratedRunOptions): CalibratedRun {
  for (let i = 0; i < 5; i++) calibrationUnit(); // warm up: JIT outside the timed spans
  const startCpu = cpuMs();

  const calibrate = (chunk: number): number => {
    const t0 = performance.now();
    calibrationUnit();
    if (o.calibrationHook) o.calibrationHook(chunk, performance.now() - t0);
    return performance.now() - t0;
  };

  const firstUnitMs = calibrate(-1);
  let t0 = performance.now();
  o.setup();
  const setupMs = performance.now() - t0;
  const chunks: Chunk[] = [];
  for (let done = 0, k = 0; done < o.ticks; k++) {
    const n = Math.min(o.chunkTicks, o.ticks - done);
    t0 = performance.now();
    for (let i = 0; i < n; i++) o.step(k);
    if (o.chunkHook) o.chunkHook(k, performance.now() - t0);
    const simMs = performance.now() - t0;
    done += n;
    chunks.push({ simMs, unitMs: calibrate(k) });
  }

  const simMs = chunks.reduce((s, c) => s + c.simMs, setupMs);
  const calibrationMs = chunks.reduce((s, c) => s + c.unitMs, firstUnitMs);
  const calibrationUnits = chunks.length + 1;
  return {
    ticks: o.ticks,
    setupMs,
    firstUnitMs,
    chunks,
    simMs,
    calibrationMs,
    calibrationUnits,
    totalCpuMs: cpuMs() - startCpu,
    cost: simMs / (calibrationMs / calibrationUnits),
  };
}
