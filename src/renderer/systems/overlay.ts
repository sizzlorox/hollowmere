import type { DrawCommand } from '../frame.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';

/** Builds the debug overlay text each frame. It prints no season: the one
 *  season on the HUD is the sim's, printed by SimFeed (sim-feed.ts), which
 *  also sets ctx.seasonIndex, the season the frame is drawn in. */
export class OverlaySystem implements RendererSystem {
  readonly name = 'overlay';

  onOverlay(ctx: RendererContext, commands: DrawCommand[]): string[] {
    const s = ctx.camera.state;
    const tile = ctx.selected ? ctx.world.getTile(ctx.selected.tx, ctx.selected.ty) : undefined;
    const artMode = ctx.artReady ? 'loaded' : 'placeholder';
    // Count visible tiles from the commands.
    let visibleTiles = 0;
    for (const c of commands) {
      if (c.kind === 'floor') visibleTiles++;
    }
    const lines = [
      'Hollowmere — isometric render (PixiJS v8)',
      `seed ${ctx.world.seed}  ${ctx.world.width}x${ctx.world.height}`,
      `art ${artMode}`,
      `camera (${s.x.toFixed(0)},${s.y.toFixed(0)}) zoom ${s.zoom}x`,
      `visible tiles ${visibleTiles}`,
      `sprites ${ctx.worldContainer.children.length}`,
      '',
      'Controls: drag to pan, wheel to zoom, click to inspect, F to toggle follow',
    ];
    if (tile) {
      lines.push(
        `selected tile (${ctx.selected!.tx},${ctx.selected!.ty}) terrain=${tile.terrain} elev=${tile.elevation.toFixed(2)}`,
      );
    } else {
      lines.push('selected tile: none');
    }
    return lines;
  }
}
