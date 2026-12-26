/**
 * window.Hollowmere.pauseAt: let the town run to a tick, pause it there, and
 * say when the page shows that moment. The wait for the frame ends with an
 * error when the frame can no longer come: the town left the tick, or the page
 * is hidden and the browser draws nothing.
 */
import type { Renderer, RendererSystem } from './Renderer.js';
import type { SimClient } from './sim-client.js';

export interface PausedPage {
  readonly sim: Pick<SimClient, 'pauseAt' | 'refresh'>;
  readonly renderer: Pick<Renderer, 'drawnAtRest' | 'dropWait'>;
  /** The tick of the state the renderer draws. */
  shownTick(): number;
  /** Redraw the observer panels from the data they have. */
  drawPanels(): void;
}

const isHidden = (): boolean => typeof document !== 'undefined' && document.hidden;
const HIDDEN = 'the page is hidden, so the browser draws no frames';

export class PauseSystem implements RendererSystem {
  readonly name = 'pause-at';
  /** The tick whose frame is waited for. */
  private awaited: number | null = null;

  constructor(private readonly page: PausedPage) {}

  onInit(): void {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  onDestroy(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  onFrame(): void {
    const shown = this.page.shownTick();
    if (this.awaited !== null && shown !== this.awaited) this.page.renderer.dropWait(movedOn(this.awaited, shown));
  }

  /** Let the town run to `tick` and pause it there; on that tick already, it
   *  stays. Resolves with the tick the page then shows: the frame, the HUD, the
   *  speed and the panels. */
  async pauseAt(tick: number): Promise<number> {
    const { sim, renderer } = this.page;
    const paused = await sim.pauseAt(tick);
    await sim.refresh();
    const shown = this.page.shownTick();
    if (shown !== paused) throw new Error(`pauseAt: ${movedOn(paused, shown)}`);
    if (isHidden()) throw new Error(`pauseAt: ${HIDDEN}`);
    this.page.drawPanels();
    this.awaited = paused;
    try {
      await renderer.drawnAtRest();
    } finally {
      this.awaited = null;
    }
    return paused;
  }

  private readonly onVisibility = (): void => {
    if (isHidden()) this.page.renderer.dropWait(HIDDEN);
  };
}

function movedOn(paused: number, shown: number): string {
  return `the town was paused at tick ${paused} and is now at tick ${shown}`;
}
