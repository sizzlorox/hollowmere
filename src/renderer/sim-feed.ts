import type { RendererContext, RendererSystem } from './Renderer.js';
import { SEASONS, type DrawCommand, type PlaceEntity } from './frame.js';
import type { RenderTree, RenderTrees, SimRenderState } from '../worker/render-state.js';
import { CHILD_MAX_YEARS } from './game-id.js';
import { hudDateLabel } from '../ui/calendar.js';
import { hudStatus, hudStocks } from './hud.js';
import { standBeside } from './stand-beside.js';

export type { SimRenderState, RenderTree, RenderTrees, RenderField, RenderFire } from '../worker/render-state.js';

/** Building entity ids start at this offset. SimBindings.building() indexes
 *  buildings by array position (0, 1, 2…), so ClickToInspectSystem subtracts
 *  this offset from a building entity's rendered id to recover that index. */
export const BUILDING_ENTITY_ID_OFFSET = 100000;
/** Animal entity ids are this offset plus the ecology animal id;
 *  ClickToInspectSystem subtracts it to recover the animal id the bindings
 *  expect. Sprite keys include the entity kind, so ids only need to be unique
 *  within a kind. */
export const ANIMAL_ENTITY_ID_OFFSET = 200000;
/** Camp structure ids (tents, then the stockpile) start here. They are drawn
 *  as buildings but are not council buildings: ClickToInspectSystem inspects
 *  their tile instead. */
export const CAMP_ENTITY_ID_OFFSET = 300000;
/** The travelling trader's id is this offset plus the index of the trading
 *  post they come for: ClickToInspectSystem opens it (its line says what the
 *  trader is about). One below the offset once the post has fallen. */
export const TRADER_ENTITY_ID_OFFSET = 400000;

/** Ecology tree stage names, indexed by tree stage (0..5). */
export const TREE_STAGE_NAMES: readonly string[] = ['seedling', 'sapling', 'young', 'mature', 'old', 'ancient'];

/** Building state-machine states mapped to manifest stage keys. */
const BUILDING_STAGE_KEYS: Readonly<Record<string, string>> = {
  'materials delivered': 'materials',
  'under construction': 'under-construction',
};

function treeKey(x: number, y: number): number {
  return y * 65536 + x;
}

/** The renderer's copy of the sim's trees: replaced by a full list, patched
 *  by diffs (a stage below 0 removes the tree). */
export class TreeLayer {
  private readonly trees = new Map<number, RenderTree>();

  /** Apply one stream payload. Returns true when the tree set may have changed. */
  apply(trees: RenderTrees): boolean {
    if (trees.full) this.trees.clear();
    for (const t of trees.tiles) {
      const k = treeKey(t.x, t.y);
      if (t.stage < 0) this.trees.delete(k);
      else this.trees.set(k, { x: t.x, y: t.y, stage: t.stage });
    }
    return trees.full || trees.tiles.length > 0;
  }

  /** Tree stage at tile `(x, y)`, or undefined when there is no tree. */
  stageAt(x: number, y: number): number | undefined {
    return this.trees.get(treeKey(x, y))?.stage;
  }

  /** Every tree, in insertion order. */
  list(): RenderTree[] {
    return [...this.trees.values()];
  }
}

/** Feeds the renderer from the sim worker: the drawn entities are exactly the
 *  sim's villagers, buildings, animals and trees. Entities are rebuilt when a
 *  new state arrives (or the season changes), not every frame. */
export class SimFeed implements RendererSystem {
  readonly name = 'sim-feed';
  private state: SimRenderState | null = null;
  readonly trees = new TreeLayer();
  private treeList: RenderTree[] = [];
  private entities: PlaceEntity[] | null = null;
  private entitiesSeason = '';
  /** Sim season last pushed to the renderer's seasonal palette. */
  private appliedSeason = -1;

  accept(s: SimRenderState): void {
    this.state = s;
    if (this.trees.apply(s.trees)) this.treeList = this.trees.list();
    this.entities = null;
  }

  /** The most recent state received from the worker, or null before init. */
  get latest(): SimRenderState | null {
    return this.state;
  }

  onFrame(ctx: RendererContext, _commands: DrawCommand[]): void {
    if (!this.state) return;
    const seasonIndex = this.state.season % SEASONS.length;
    // Seasonal palette (tile tint) follows the sim, but only on a change, so
    // the debug season key still works until the next season begins.
    if (seasonIndex !== this.appliedSeason) {
      ctx.seasonIndex = seasonIndex;
      this.appliedSeason = seasonIndex;
    }
    const season = SEASONS[seasonIndex];
    if (!this.entities || this.entitiesSeason !== season) {
      this.entities = buildEntities(this.state, season, this.treeList);
      this.entitiesSeason = season;
    }
    ctx.entities = this.entities;
    standBeside.tiles = this.state.camp ? [this.state.camp.fire] : [];
  }

  /** The viewer's HUD rows (hud.ts): the status, then the town's stocks. */
  onStatus(_ctx: RendererContext): string[] {
    if (!this.state) return [];
    const stocks = hudStocks(this.state);
    return [hudStatus(this.state, this.treeList.length), ...(stocks === null ? [] : [stocks])];
  }

  onOverlay(_ctx: RendererContext, _commands: DrawCommand[]): string[] {
    if (!this.state) return [];
    return [
      `sim tick ${this.state.tickCount}  ${hudDateLabel(this.state.year, this.state.month, this.state.dayOfMonth)}  season ${SEASONS[this.state.season % SEASONS.length]}`,
      `population ${this.state.population}  food ${Math.round(this.state.food)}`,
      `animals ${this.state.animals.length}  trees ${this.treeList.length}  buildings ${this.state.buildings.length}`,
    ];
  }
}

/** One PlaceEntity per living villager, building, animal and tree in the sim
 *  state, at the tile the sim gives it. `trees` defaults to the state's own
 *  tree payload (a full list); SimFeed passes its accumulated TreeLayer. */
export function buildEntities(
  state: SimRenderState,
  season: string,
  trees: ReadonlyArray<RenderTree> = state.trees.tiles,
): PlaceEntity[] {
  const entities: PlaceEntity[] = [];
  for (const v of state.villagers) {
    if (v.dead) continue;
    entities.push({
      id: v.id,
      kind: 'villager',
      tx: v.x,
      ty: v.y,
      prevTx: v.prevX,
      prevTy: v.prevY,
      season,
      direction: v.direction,
      action: v.action,
      work: v.work,
      carrying: v.carrying,
      stepTicks: v.stepTicks,
      asleep: v.asleep,
      indoors: v.indoors,
      child: v.ageYears < CHILD_MAX_YEARS,
      ageYears: v.ageYears,
      sex: v.sex,
      health: v.health,
    });
  }
  state.buildings.forEach((b, index) => {
    entities.push({
      id: BUILDING_ENTITY_ID_OFFSET + index,
      kind: 'building',
      tx: b.x,
      ty: b.y,
      season,
      direction: 0,
      action: '',
      buildingType: b.typeId,
      stage: BUILDING_STAGE_KEYS[b.stage] ?? b.stage,
    });
  });
  // The founders' camp: pitched tents and the stockpile yard, drawn with the
  // tent and stockpileYard building art (the fire is an effect, effects.ts).
  const camp = state.camp;
  if (camp) {
    const structures = [
      ...camp.tents.map((t) => ({ ...t, type: 'tent' })),
      { ...camp.stockpile, type: 'stockpileYard' },
    ];
    structures.forEach((s, i) => {
      entities.push({
        id: CAMP_ENTITY_ID_OFFSET + i,
        kind: 'building',
        tx: s.x,
        ty: s.y,
        season,
        direction: 0,
        action: '',
        buildingType: s.type,
        stage: 'active',
      });
    });
  }
  for (const a of state.animals) {
    entities.push({
      id: ANIMAL_ENTITY_ID_OFFSET + a.id,
      kind: 'animal',
      tx: a.x,
      ty: a.y,
      season,
      direction: a.direction,
      action: a.state,
      species: a.species,
    });
  }
  if (state.trader) {
    const { x, y, direction, action, post } = state.trader;
    entities.push({ id: TRADER_ENTITY_ID_OFFSET + post, kind: 'trader', tx: x, ty: y, season, direction, action });
  }
  // One ground-cover entity per field tile, keyed crop/<crop>/<stage>
  // ('crop/fallow' when nothing grows); art in assets/manifest.d/crops-fire-smoke.json.
  for (const f of state.fields) {
    for (const t of f.tiles) {
      entities.push({
        id: treeKey(t.x, t.y),
        kind: 'field',
        tx: t.x,
        ty: t.y,
        season,
        direction: 0,
        action: '',
        crop: f.crop ?? undefined,
        stage: f.stage,
      });
    }
  }
  for (const t of trees) {
    if (t.stage < 0) continue;
    entities.push({
      id: treeKey(t.x, t.y),
      kind: 'tree',
      tx: t.x,
      ty: t.y,
      season,
      direction: 0,
      action: '',
      stage: TREE_STAGE_NAMES[t.stage] ?? `stage-${t.stage}`,
    });
  }
  return entities;
}
