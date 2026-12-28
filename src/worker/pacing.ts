/**
 * Tick pacing: the worker's own clock. At speed N the worker runs
 * N × BASE_TICKS_PER_SECOND sim ticks per real second, every one through the
 * full tick() (no tick is ever skipped or merged). The renderer only draws
 * the stream the worker posts, so at high speed it is the renderer that skips
 * frames, never the sim.
 *
 * TickPacer is the pure arithmetic (real elapsed ms -> whole ticks owed);
 * PacedLoop drives tick() from it in time-budgeted slices so the worker stays
 * responsive to messages (save, speed change) even at 100×.
 */
import { SPEEDS, type Speed } from '../ui/types.js';
import { TICKS_PER_DAY } from '../sim/config.js';

/** Sim ticks per real second at 1×: the Banished pace (docs/notes/pace.md).
 *  One tick is one game minute and an unladen villager steps one tile a tick,
 *  so 1× walks villagers 4 tiles a real second and a game day takes 6 real
 *  minutes. Every other speed is an exact multiple (3× is 12 ticks a second). */
export const BASE_TICKS_PER_SECOND = 4;

/** Sim ticks per real second at a control speed (0 when paused). */
export function ticksPerRealSecond(speed: Speed): number {
  assertSpeed(speed);
  return speed * BASE_TICKS_PER_SECOND;
}

/** Real seconds one game day takes at a control speed (Infinity when paused). */
export function realSecondsPerGameDay(speed: Speed): number {
  const rate = ticksPerRealSecond(speed);
  return rate === 0 ? Infinity : TICKS_PER_DAY / rate;
}

/** Real time one pump may account for. A stalled worker (background tab,
 *  debugger) resumes at speed instead of bursting through the missed wall
 *  time. Wall time is dropped, sim ticks are not: the clock just runs late. */
export const MAX_ELAPSED_MS = 1000;

/** Rounding slack for summing fractional frame times (1000/60 ms × 60). */
const EPSILON = 1e-6;

function assertSpeed(speed: unknown): asserts speed is Speed {
  if (!SPEEDS.includes(speed as Speed)) {
    throw new RangeError(`pacing: speed must be one of ${SPEEDS.join(', ')}, got ${String(speed)}`);
  }
}

/** Converts real elapsed time into whole sim ticks owed at the current speed.
 *  Fractions carry over, so the long-run rate is exact. */
export class TickPacer {
  private speed: Speed = 0;
  /** Owed ticks × 1000 (tick-milliseconds), fractional part included. */
  private owed = 0;

  getSpeed(): Speed {
    return this.speed;
  }

  /** Change speed. Any carried debt is dropped so the new speed takes effect
   *  at once (pausing really stops; dropping from 100× to 1× does not keep
   *  running the 100× backlog). */
  setSpeed(speed: Speed): void {
    assertSpeed(speed);
    this.speed = speed;
    this.owed = 0;
  }

  /** Account `elapsedMs` of real time and return the whole ticks to run now.
   *  The caller must run exactly that many, or hand back the rest with
   *  {@link refund}. */
  advance(elapsedMs: number): number {
    if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
      throw new RangeError(`pacing: elapsedMs must be a finite non-negative number, got ${String(elapsedMs)}`);
    }
    if (this.speed === 0) return 0;
    const rate = this.speed * BASE_TICKS_PER_SECOND;
    this.owed += Math.min(elapsedMs, MAX_ELAPSED_MS) * rate;
    // Never carry more than one second of backlog: a sim slower than the
    // requested speed runs slower, it does not snowball.
    this.owed = Math.min(this.owed, MAX_ELAPSED_MS * rate);
    const ticks = Math.floor((this.owed + EPSILON) / 1000);
    this.owed = Math.max(0, this.owed - ticks * 1000);
    return ticks;
  }

  /** Give back ticks that were owed but not run (slice budget ran out); they
   *  run on the next pump. */
  refund(ticks: number): void {
    if (ticks > 0) this.owed += ticks * 1000;
  }
}

/** What a PacedLoop needs from its host. Injected so tests drive it with a
 *  fake clock and the real worker tick(). */
export interface PacedLoopHost {
  /** Real time in ms (performance.now in the worker). */
  now(): number;
  /** Run one sim tick; returns the new tick count. */
  tick(): number;
  /** The tick the sim is at. */
  tickCount(): number;
  /** Called after a pump that ran at least one tick. */
  onAdvanced(ticksRun: number): void;
}

/** Longest a single pump may spend ticking before yielding to messages. */
export const SLICE_BUDGET_MS = 40;

/** A tick to pause at, and who waits for it. */
interface Stop {
  readonly tick: number;
  readonly id: unknown;
  readonly reached: () => void;
  readonly dropped: (why: Error) => void;
}

/** Drives tick() from a TickPacer. Call {@link pump} repeatedly (the worker
 *  schedules it with setTimeout); each pump runs every tick owed since the
 *  last one, up to the slice budget, and carries the rest. */
export class PacedLoop {
  readonly pacer = new TickPacer();
  private last: number | null = null;
  private stop: Stop | null = null;
  /** The stop the sim was last paused at. */
  private heldBy: Stop | null = null;

  constructor(
    private readonly host: PacedLoopHost,
    private readonly budgetMs = SLICE_BUDGET_MS,
  ) {}

  /** Pause once the sim is at `tick`, however fast it runs there; at once when
   *  it is there already. Resolves when it is, after `onAdvanced`; rejects when
   *  another stop takes its place or {@link dropStop} ends the wait.
   *  @param id names the stop to {@link setSpeed} */
  pauseAt(tick: number, id?: unknown): Promise<void> {
    this.dropStop('another stop was set');
    const paused = new Promise<void>((reached, dropped) => (this.stop = { tick, id, reached, dropped }));
    this.holdIfThere();
    return paused;
  }

  /** Forget the stop set, if any, and the one held at. */
  dropStop(why: string): void {
    this.stop?.dropped(new Error(`pacing: will not pause at tick ${this.stop.tick}: ${why}`));
    this.stop = null;
    this.heldBy = null;
  }

  /** Pause and tell who waits, if the sim is at its stop. */
  private holdIfThere(): boolean {
    const { stop } = this;
    if (stop === null || this.host.tickCount() < stop.tick) return false;
    this.setSpeed(0);
    this.stop = null;
    this.heldBy = stop;
    stop.reached();
    return true;
  }

  /** @param toStop the {@link pauseAt} id of the stop this speed is to run to,
   *  if any: a sim already held there stays paused */
  setSpeed(speed: Speed, toStop?: unknown): void {
    const isThere = toStop !== undefined && this.heldBy?.id === toStop;
    this.pacer.setSpeed(isThere ? 0 : speed);
    this.last = this.host.now();
  }

  getSpeed(): Speed {
    return this.pacer.getSpeed();
  }

  /** Run the ticks owed since the previous pump. Returns how many ran. */
  pump(): number {
    if (this.holdIfThere()) return 0;
    const now = this.host.now();
    const elapsed = this.last === null ? 0 : Math.max(0, now - this.last);
    this.last = now;
    const owed = this.pacer.advance(elapsed);
    const stopTick = this.stop?.tick ?? Infinity;
    let ran = 0;
    while (ran < owed) {
      const tick = this.host.tick();
      ran++;
      if (tick >= stopTick) break;
      if (ran < owed && this.host.now() - now >= this.budgetMs) break;
    }
    this.pacer.refund(owed - ran);
    if (ran > 0) this.host.onAdvanced(ran);
    this.holdIfThere();
    return ran;
  }
}
