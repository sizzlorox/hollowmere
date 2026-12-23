/**
 * The loading screen of the first open. index.html ships it switched on
 * (<body data-loading>), so it is there from the first paint, over the canvas,
 * the HUD and the panels; it lifts once the finished world can be drawn.
 */
import { HUD_REFRESH_MS, type RendererSystem } from './Renderer.js';

/** What the finished world needs. */
export interface WorldInputs {
  /** The sim is at its start date and that state has arrived. */
  readonly simReady: boolean;
  /** The art has finished loading (whether or not it was there). */
  readonly artReady: boolean;
  /** At least one picture loaded; without any, every entity is a placeholder. */
  readonly hasArt: boolean;
}

/** Frames with everything in before the screen lifts: the first hands the
 *  sim's entities to the renderer, the next draws them and frames the town,
 *  and the one after draws the town through the framed camera. */
export const SETTLE_FRAMES = 3;

/** Decides, frame by frame, when the finished world is what a viewer would
 *  see: the inputs are in, the town has been drawn and framed, and the HUD
 *  (rewritten every HUD_REFRESH_MS) has dropped its debug lines. */
export class WorldReadiness {
  private since: { readonly at: number; frames: number } | null = null;

  /** One frame at `now` (ms). True when the loading screen may lift. */
  frame(s: WorldInputs, now: number): boolean {
    if (!s.simReady || !s.artReady || !s.hasArt) {
      this.since = null;
      return false;
    }
    if (!this.since) {
      this.since = { at: now, frames: 0 };
      return false;
    }
    this.since.frames += 1;
    return this.since.frames >= SETTLE_FRAMES && now - this.since.at >= HUD_REFRESH_MS;
  }
}

/** The loading screen as the bootstrap drives it. */
export class LoadingScreen {
  private readonly readiness = new WorldReadiness();
  private state: 'loading' | 'lifted' | 'failed' = 'loading';

  /** The finished world is on screen. */
  get lifted(): boolean {
    return this.state === 'lifted';
  }

  /** The world cannot be shown: say so in place of the loading line. */
  fail(message: string): void {
    if (this.state !== 'loading') return;
    this.state = 'failed';
    const line = document.getElementById('loading-text');
    if (line) line.textContent = message;
  }

  /** The renderer system that watches the frames for the finished world. */
  system(simReady: () => boolean): RendererSystem {
    return {
      name: 'loading-screen',
      onFrame: (ctx) => {
        if (this.state !== 'loading') return;
        // No manifest, or a manifest whose every picture failed.
        const hasArt = ctx.art?.hasTextures === true;
        if (ctx.artReady && !hasArt) {
          this.fail('The art could not be loaded. Reload the page to try again.');
          return;
        }
        const inputs = { simReady: simReady(), artReady: ctx.artReady, hasArt };
        if (!this.readiness.frame(inputs, performance.now())) return;
        this.state = 'lifted';
        document.body.removeAttribute('data-loading');
      },
    };
  }
}
