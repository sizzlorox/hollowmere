import type { DrawCommand } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** What the fps counter reports (and `window.Hollowmere.fps()` returns). */
export interface FpsSnapshot {
  /** Frames per second over the last second. */
  readonly current: number;
  /** Frames per second since the window opened (construction or reset). */
  readonly average: number;
  /** Frame intervals counted in the window. */
  readonly frames: number;
  /** Length of the window in seconds. */
  readonly seconds: number;
  /** Longest single frame interval in the window, ms. */
  readonly worstFrameMs: number;
}

/** Recent fps is measured over this span. */
const CURRENT_WINDOW_MS = 1000;

/**
 * Frame-rate meter fed one timestamp per rendered frame. Pure: the caller
 * supplies the clock, so it is testable without a browser. The average is
 * frame intervals over elapsed time since the window opened, so a 30 s bench
 * reports the true mean rate, stalls included.
 */
export class FpsMeter {
  private first = -1;
  private last = -1;
  private count = 0;
  private worst = 0;
  /** Timestamps within the last CURRENT_WINDOW_MS, oldest first. */
  private recent: number[] = [];

  frame(nowMs: number): void {
    if (this.first < 0) {
      this.first = nowMs;
    } else {
      this.count++;
      this.worst = Math.max(this.worst, nowMs - this.last);
    }
    this.last = nowMs;
    this.recent.push(nowMs);
    let drop = 0;
    while (drop < this.recent.length - 1 && nowMs - this.recent[drop] > CURRENT_WINDOW_MS + 1e-6) drop++;
    if (drop > 0) this.recent.splice(0, drop);
  }

  /** Open a new averaging window at the next frame. */
  reset(): void {
    this.first = -1;
    this.last = -1;
    this.count = 0;
    this.worst = 0;
    this.recent = [];
  }

  snapshot(): FpsSnapshot {
    const elapsed = this.last - this.first;
    const r = this.recent;
    const span = r.length > 1 ? r[r.length - 1] - r[0] : 0;
    return {
      current: span > 0 ? ((r.length - 1) * 1000) / span : 0,
      average: this.count > 0 && elapsed > 0 ? (this.count * 1000) / elapsed : 0,
      frames: this.count,
      seconds: Math.max(0, elapsed) / 1000,
      worstFrameMs: this.worst,
    };
  }
}

/**
 * The bench fps counter: one meter tick per rendered frame, a line in the
 * overlay, and `window.Hollowmere.fps()` / `fpsReset()` so
 * `npm run screenshot -- --bench 500 --fps 30` can record a 30 s average.
 */
export class FpsSystem implements RendererSystem {
  readonly name = 'fps';
  readonly meter = new FpsMeter();

  constructor(private readonly label: string) {}

  onInit(): void {
    if (typeof window === 'undefined') return;
    const w = window as unknown as { Hollowmere?: Record<string, unknown> };
    w.Hollowmere = Object.assign(w.Hollowmere ?? {}, {
      fps: (): FpsSnapshot => this.meter.snapshot(),
      fpsReset: (): void => this.meter.reset(),
    });
  }

  onFrame(_ctx: RendererContext, _commands: DrawCommand[]): void {
    this.meter.frame(performance.now());
  }

  onOverlay(ctx: RendererContext, commands: DrawCommand[]): string[] {
    const s = this.meter.snapshot();
    const villagers = ctx.entities.reduce((n, e) => (e.kind === 'villager' ? n + 1 : n), 0);
    return [
      `${this.label}: fps ${s.current.toFixed(1)}  avg ${s.average.toFixed(1)} over ${s.seconds.toFixed(0)} s  worst ${s.worstFrameMs.toFixed(0)} ms`,
      `villagers ${villagers}  entities ${ctx.entities.length}  sprites ${commands.length}`,
    ];
  }
}
