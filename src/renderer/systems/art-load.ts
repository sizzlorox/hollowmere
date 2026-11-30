import { ArtManifest, loadManifest, type Manifest } from '../art.js';
import { SEASONS } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** Loads the PixelLab art manifest and preloads entity textures. Falls back
 *  to the placeholder atlas when the manifest is absent. */
export class ArtLoadSystem implements RendererSystem {
  readonly name = 'art-load';

  onInit(ctx: RendererContext): void {
    void this.loadArt(ctx);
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
    ctx.seasonIndex = manifest.seasons.indexOf(ctx.entities[0]?.season ?? SEASONS[0]);
    if (ctx.seasonIndex < 0) ctx.seasonIndex = 0;

    // Preload every manifest key so render-time first misses are cache hits.
    await ctx.art!.preloadAll();
    ctx.artReady = true;
  }
}
