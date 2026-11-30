import type { RendererContext, RendererSystem } from './Renderer.js';
import { SEASONS, type DrawCommand, type PlaceEntity } from './frame.js';

/** Building entity ids start at this offset so they cannot collide with
 *  villager genealogy ids. SimBindings.building() indexes buildings by array
 *  position (0, 1, 2…), so ClickToInspectSystem must subtract this offset from
 *  a building entity's rendered id to recover the index the bindings expect. */
export const BUILDING_ENTITY_ID_OFFSET = 100000;
/** Animal entity ids start at this offset so they cannot collide with
 *  villager genealogy ids (which begin at 0) in the draw-command sprite key
 *  `${LAYER_ENTITY}:${tx}:${ty}:${id}`. Herds sit at convention tiles
 *  `(speciesIndex, 0)`, so an un-offset id would share a key with a villager
 *  of the same genealogy id standing on that tile and the renderer would pool
 *  both onto one sprite. Mirrors `BUILDING_ENTITY_ID_OFFSET`. */
export const ANIMAL_ENTITY_ID_OFFSET = 200000;

export type SimRenderState = {
  tickCount: number;
  season: number;
  year: number;
  month: number;
  dayOfMonth: number;
  timeOfDay: number;
  population: number;
  food: number;
  villagers: Array<{
    id: number;
    name: string;
    sex: string;
    ageYears: number;
    dead: boolean;
    x: number;
    y: number;
    action: string;
    direction: number;
  }>;
  buildings: Array<{ x: number; y: number; typeId: string; stage: string }>;
  /** Species-level animal herds from the ecology (aggregate counts). */
  animals: ReadonlyArray<{ id: number; species: string; count: number }>;
};

/** Feeds the renderer from the sim worker: swaps the drawn entities each tick.
 *  The renderer keeps its own (same-seed) world for the tiles; this feed only
 *  supplies the moving villagers and buildings. */
export class SimFeed implements RendererSystem {
  readonly name = 'sim-feed';
  private state: SimRenderState | null = null;

  accept(s: SimRenderState): void {
    this.state = s;
  }

  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    if (!this.state) return;
    const season = SEASONS[this.state.season % SEASONS.length];
    ctx.entities = buildEntities(this.state, season);
  }

  onOverlay(_ctx: RendererContext, _commands: DrawCommand[]): string[] {
    if (!this.state) return [];
    return [
      `sim tick ${this.state.tickCount}  day ${this.state.dayOfMonth}/${this.state.month}  season ${SEASONS[this.state.season]}`,
      `population ${this.state.population}  food ${Math.round(this.state.food)}`,
    ];
  }
}

export function buildEntities(state: SimRenderState, season: string): PlaceEntity[] {
  const entities: PlaceEntity[] = [];
  for (const v of state.villagers) {
    if (v.dead) continue;
    entities.push({
      id: v.id,
      kind: 'villager',
      tx: v.x,
      ty: v.y,
      season,
      direction: v.direction,
      action: v.action,
    });
  }
  let bid = BUILDING_ENTITY_ID_OFFSET;
  for (const b of state.buildings) {
    entities.push({
      id: bid++,
      kind: 'building',
      tx: b.x,
      ty: b.y,
      season,
      direction: 0,
      action: '',
      buildingType: b.typeId,
      stage: b.stage,
    });
  }
  for (const a of state.animals) {
    if (a.count <= 0) continue;
    // Herds are species-level aggregates with no per-animal positions, so
    // each herd gets a stable renderer-convention tile for hit testing.
    entities.push({
      id: ANIMAL_ENTITY_ID_OFFSET + a.id,
      kind: 'animal',
      tx: a.id,
      ty: 0,
      season,
      direction: 0,
      action: '',
      species: a.species,
    });
  }
  return entities;
}
