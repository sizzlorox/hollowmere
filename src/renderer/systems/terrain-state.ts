/**
 * Hands the terrain autotiler (terrain-tiles.ts) what it reads from the sim:
 * the climate's snow cover and the council's road tiles, from the latest
 * render state. The road set is rebuilt only when the road list changes.
 */
import type { RendererContext, RendererSystem } from '../Renderer.js';
import type { RenderStateSource } from './lighting.js';
import { groundSnowCover } from './weather.js';

export class TerrainStateSystem implements RendererSystem {
  readonly name = 'terrain-state';
  private roadList: ReadonlyArray<string> | null = null;
  private roads: ReadonlySet<string> = new Set();

  constructor(private readonly source: RenderStateSource) {}

  onFrame(ctx: RendererContext): void {
    const s = this.source.latest;
    if (!s) return;
    const list = s.roads ?? [];
    if (list !== this.roadList) {
      this.roadList = list;
      this.roads = new Set(list);
    }
    ctx.ground = { snowCover: groundSnowCover(s.climate), roads: this.roads };
  }
}
