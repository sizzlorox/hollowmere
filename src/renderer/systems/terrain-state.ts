/**
 * Hands the terrain autotiler (terrain-tiles.ts) what it reads from the sim:
 * the snow cover the ground art shows and the council's road tiles, from the
 * latest render state. The road set is rebuilt only when the road list changes.
 */
import type { RendererContext, RendererSystem } from '../Renderer.js';
import type { RenderStateSource } from './lighting.js';
import type { RenderClimate } from '../../worker/render-state.js';
import { SEASONS } from '../frame-types.js';
import { meltedSnowCover } from '../terrain-tiles.js';
import { groundSnowCover } from './weather.js';

/** Snow cover the ground art draws for today's climate in `season`: the
 *  climate's cover (a dusting while snow falls), melted off thin spring and
 *  autumn snow as the day warms past freezing. */
export function drawnSnowCover(c: RenderClimate, season: string): number {
  return meltedSnowCover(groundSnowCover(c), c.temperature, season);
}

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
    ctx.ground = { snowCover: drawnSnowCover(s.climate, SEASONS[ctx.seasonIndex]), roads: this.roads };
  }
}
