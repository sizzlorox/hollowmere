import { ArtManifest, loadManifest, type Manifest } from '../art.js';
import { SEASONS, type DrawCommand } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** Loads the PixelLab art manifest and preloads entity textures (falls back
 *  to the placeholder atlas when the manifest is absent), and keeps the
 *  terrain season in step with the sim's season. */
export class ArtLoadSystem implements RendererSystem {
  readonly name = 'art-load';
  private simSeason: string | null = null;

  onInit(ctx: RendererContext): void {
    void this.loadArt(ctx);
  }

  /** When the sim's season changes, draw terrain in it. The debug season
   *  key (input system) still overrides it until the next sim season. */
  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    const season = ctx.entities[0]?.season;
    if (season === undefined || season === this.simSeason) return;
    this.simSeason = season;
    const index = SEASONS.indexOf(season);
    if (index >= 0) ctx.seasonIndex = index;
  }

  private async loadArt(ctx: RendererContext): Promise<void> {
    let manifest: Manifest;
    try {
      manifest = await loadManifest();
    } catch {
      // No manifest yet: keep drawing coloured placeholders.
      ctx.art = null;
      ctx.artReady = true;
      return;
    }
    ctx.art = new ArtManifest(manifest);

    // Preload every manifest key so render-time first misses are cache hits.
    await ctx.art.preloadAll();
    ctx.artReady = true;
  }
}
