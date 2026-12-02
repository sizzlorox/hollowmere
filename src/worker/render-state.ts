import { ww } from './state.js';
import { animals } from './handlers.js';

/** Renderable snapshot of the live sim. The renderer draws its own
 *  (deterministic, same-seed) world for the tiles; this supplies the moving
 *  entities — villagers and buildings — that the renderer draws each tick.
 */
export interface SimRenderState {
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
  /** Species-level animal herds from the ecology (aggregate counts; no
   *  per-animal positions). `id` is the species index. */
  animals: ReadonlyArray<{ id: number; species: string; count: number }>;
}

/** Current renderable snapshot of the live simulation, for the renderer to
 *  draw each tick. Pure read: mutates nothing. Returns empty collections
 *  until init() has been called. */
export function renderState(): SimRenderState {
  const settlement = ww.settlement;
  if (!settlement) {
    return { tickCount: 0, season: 0, year: 0, month: 0, dayOfMonth: 0, timeOfDay: 0, population: 0, food: 0, villagers: [], buildings: [], animals: [] };
  }
  const state = settlement.getState();
  const villagers = settlement.getVillagers();
  const positions = new Map(settlement.getVillagerPositions().map((p) => [p.entity, p] as const));
  const vList = villagers.map((v) => {
    const pos = positions.get(v.entity);
    return {
      id: v.entity,
      name: v.name,
      sex: v.sex,
      ageYears: v.ageYears,
      dead: v.dead,
      x: pos?.x ?? 0,
      y: pos?.y ?? 0,
      action: v.currentPlan.length > 0 ? v.currentPlan[0] : 'idle',
      direction: 0,
    };
  });
  const buildings = settlement.getBuildings().map((b) => ({
    x: b.x,
    y: b.y,
    typeId: b.typeId,
    stage: 'active',
  }));
  const herds = ww.ecology ? animals() : [];

  return {
    tickCount: state.tickCount,
    season: state.season,
    year: state.year,
    month: state.month,
    dayOfMonth: state.dayOfMonth,
    timeOfDay: state.timeOfDay,
    population: state.population,
    food: state.food,
    villagers: vList,
    buildings,
    animals: herds,
  };
}

/** The world tile `(x, y)` of a villager, or null when the villager has no
 *  known position (not yet initialised, dead, or off-map). Used by the
 *  Observer UI to follow the camera on a selected villager. */
export function villagerPosition(id: number): { x: number; y: number } | null {
  const v = renderState().villagers.find((villager) => villager.id === id);
  return v ? { x: v.x, y: v.y } : null;
}

/** Find the villager at world tile `(x, y)`, if any, using the worker's
 *  current villager positions. Used for click-to-inspect hit tests.
 */
export function hitVillager(x: number, y: number): number | undefined {
  return renderState().villagers.find((v) => v.x === x && v.y === y)?.id;
}
