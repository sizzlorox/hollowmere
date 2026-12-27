/**
 * Load-relative cost measurement for tests/perf.test.ts.
 *
 * A raw time budget measures the machine as much as the simulation: the
 * seed-42 year cost 6-7 s of CPU alone and 10-10.7 s inside busy merge gates
 * with byte-identical code (shared cores, hyperthreads, caches).
 *
 * So the year is measured against a fixed calibration workload run in the same
 * process, finely *interleaved* with the simulation: every chunk of ticks is cut
 * into `SLICES_PER_CHUNK` slices with a calibration unit after each. Both sides
 * see the same load at the same moments, so load stretches both alike, and the
 * ratio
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
import { keepScore } from '../../scripts/perf-headroom.mjs';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

export function cpuMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

/**
 * Calibration units per full chunk. The scheduler takes the core away for
 * ~15 ms at a time, so the calibration has to run long enough in total to meet
 * its share of those interruptions: ten units per 2000-tick chunk are ~3.5 s a
 * year (tests/perf/interrupted.test.ts, docs/devlog/60).
 */
const SLICES_PER_CHUNK = 10;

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

/** One chunk of ticks and the calibration units that ran between its slices. */
export interface Chunk {
  /** Time (ms) of the chunk's ticks, including anything injected there. */
  simMs: number;
  /** Mean time (ms) of one of its units, including anything injected there. */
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
  /** Sum (ms) of the unit times: `firstUnitMs` and each chunk's mean `unitMs`. */
  calibrationMs: number;
  /** Unit times in that sum: one before setup and one per chunk. */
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
  /** Ticks per chunk; every chunk yields one mean unit time. */
  chunkTicks: number;
  /**
   * Test seam: the clock spans are timed with (ms). Defaults to
   * performance.now. The self-check in tests/perf.test.ts passes a virtual
   * clock so it can prove the measurement without reading real time.
   */
  now?: () => number;
  /** Test seam: the calibration work. Defaults to `calibrationUnit`. */
  unit?: () => void;
  /** Test seam: what takes the score of a whole year on the real clock, the one
   *  tests/perf.test.ts holds to its limit. Defaults to `keepScore`. */
  keep?: (cost: number) => void;
}

/** Simulates `ticks` ticks with calibration units interleaved. */
export function runCalibrated(o: CalibratedRunOptions): CalibratedRun {
  const now = o.now ?? (() => performance.now());
  const unit = o.unit ?? calibrationUnit;
  for (let i = 0; i < 5; i++) calibrationUnit(); // warm up: JIT outside the timed spans
  const startCpu = cpuMs();

  const calibrate = (): number => {
    const t0 = now();
    unit();
    return now() - t0;
  };

  const firstUnitMs = calibrate();
  let t0 = now();
  o.setup();
  const setupMs = now() - t0;
  const chunks: Chunk[] = [];
  const sliceTicks = Math.ceil(o.chunkTicks / SLICES_PER_CHUNK);
  for (let done = 0, k = 0; done < o.ticks; k++) {
    const chunkEnd = Math.min(done + o.chunkTicks, o.ticks);
    let simMs = 0;
    let unitsMs = 0;
    let units = 0;
    for (; done < chunkEnd; units++) {
      const sliceEnd = Math.min(done + sliceTicks, chunkEnd);
      t0 = now();
      for (; done < sliceEnd; done++) o.step(k);
      simMs += now() - t0;
      unitsMs += calibrate();
    }
    chunks.push({ simMs, unitMs: unitsMs / units });
  }

  const simMs = chunks.reduce((s, c) => s + c.simMs, setupMs);
  const calibrationMs = chunks.reduce((s, c) => s + c.unitMs, firstUnitMs);
  const calibrationUnits = chunks.length + 1;
  const cost = simMs / (calibrationMs / calibrationUnits);
  if (o.ticks === TICKS_PER_YEAR && o.now === undefined) (o.keep ?? keepScore)(cost);
  return {
    ticks: o.ticks,
    setupMs,
    firstUnitMs,
    chunks,
    simMs,
    calibrationMs,
    calibrationUnits,
    totalCpuMs: cpuMs() - startCpu,
    cost,
  };
}
