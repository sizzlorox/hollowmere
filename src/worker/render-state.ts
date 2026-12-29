import { sunAround, type ClimateSnapshot } from '../sim/climate.js';
import { tilesUnder } from '../sim/built-tiles.js';
import type { Ecology } from '../sim/ecology.js';
import { townGround } from '../sim/land.js';
import { campfireState, type CampfireState } from '../sim/systems/campfire.js';
import { gatheringOf } from '../sim/systems/gathering.js';
import { seenOnRounds } from '../sim/systems/rounds.js';
import type { World } from '../sim/worldgen.js';
import { directionOf } from './facing.js';
import { ww } from './state.js';
import { renderBuildings, type RenderBuilding } from './render-buildings.js';
import { herdAnimals, herdCounts, herdGrounds, type HerdAnimal } from './render-livestock.js';
import { renderTrader, type RenderTrader } from './render-trader.js';
import { townPeople, townStocks, type TownPeople, type TownStocks } from './render-town.js';

export type { RenderBuilding };

/** A living or dead villager, with the position the client last received
 *  (`prevX`, `prevY`) and the current one, so the renderer can interpolate. */
export interface RenderVillager {
  id: number;
  name: string;
  sex: string;
  ageYears: number;
  /** needs.health, 0..1: low health draws the sick variant. Absent for whoever
   *  was born in the town, who has no needs (sim/rounds.ts). */
  health?: number;
  dead: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  action: string;
  /** The work done at 'work at job' (game-id WORK_ANIMATION picks the pose):
   *  the skill practised, or 'fishing' and 'foraging' at those huts; absent
   *  while unemployed, which draws idle. Optional so older saved states and
   *  test fakes still type-check. */
  work?: string;
  /** While at work, how far the work is, 0..1: a builder's site, anyone else's
   *  next load (it leaves with the load when that comes due). Absent away from
   *  work. */
  workProgress?: number;
  /** True while carrying a haul load: drawn with the carry walk. */
  carrying?: boolean;
  /** The good it carries (item id, e.g. 'log'): drawn as a load on its back
   *  (renderer effects.ts). Absent while it carries nothing. */
  carry?: string;
  /** Sim ticks a step takes it, while it walks slower than a tile a tick under
   *  its load (MovementSystem.stepTicks): it makes no step on some ticks but is
   *  still walking. Absent for everyone else. */
  stepTicks?: number;
  /** True while it sleeps at home (settlement getVillagers().asleep): it is
   *  indoors, so the renderer does not draw it. Optional so older saved
   *  states and test fakes still type-check. */
  asleep?: boolean;
  /** True while it spends the evening awake in its house (getVillagers().indoors): not drawn either. */
  indoors?: boolean;
  /** 0..7, 0 = screen south, clockwise. */
  direction: number;
}

/** One individual animal from the ecology. */
export interface RenderAnimal {
  id: number;
  species: string;
  x: number;
  y: number;
  state: string;
  /** 0..7, 0 = screen south, clockwise. */
  direction: number;
}

/** One world tile on fire (DisasterSystem burning tiles). */
export interface RenderFire {
  x: number;
  y: number;
}

/** One economy field: what grows, how far, and the world tiles it covers
 *  (empty when the field has no field building yet). `stage` is the crop
 *  growth stage name; 'fallow', and `fallow` true, while nothing is in the
 *  ground (no crop, or the crop waits for the sowing month). */
export interface RenderField {
  index: number;
  crop: string | null;
  growth: number;
  stage: CropStage;
  fallow: boolean;
  tiles: Array<{ x: number; y: number }>;
}

/** Crop growth stages, in order; `fallow` when no crop is planted. */
export const CROP_STAGES = ['sown', 'sprouting', 'growing', 'ripe'] as const;
export type CropStage = (typeof CROP_STAGES)[number] | 'fallow';

/** Growth stage of a crop at growth 0..1: four equal quarters, 'fallow' for
 *  no crop. */
export function cropStage(crop: string | null, growth: number): CropStage {
  if (crop === null) return 'fallow';
  const g = Number.isFinite(growth) ? Math.max(0, Math.min(1, growth)) : 0;
  return CROP_STAGES[Math.min(CROP_STAGES.length - 1, Math.floor(g * CROP_STAGES.length))];
}

/** A tree tile. `stage` is the ecology tree stage (0..5); in a diff, a stage
 *  below 0 means the tree at that tile is gone. */
export interface RenderTree {
  x: number;
  y: number;
  stage: number;
}

/** Trees are sent in full (`full: true`, every tree) when the client has no
 *  baseline, then as diffs of changed tiles: at the day's turn, when the
 *  forest grows, and whenever a tree is felled. Each diff entry carries the
 *  tile's absolute current stage, so applying it in order keeps the client
 *  copy equal to the ecology. */
export interface RenderTrees {
  full: boolean;
  tiles: RenderTree[];
}

/** Today's sky and weather from the climate system, for lighting and
 *  weather particles. Sunrise and sunset are game minutes of the day
 *  (0..1440), symmetric about noon, from the season-varying day length. */
export interface RenderClimate {
  sunrise: number;
  sunset: number;
  /** Degrees C. */
  temperature: number;
  /** Mm today; 0 when dry. */
  precipitation: number;
  /** Snow on the ground, 0..unbounded. */
  snowCover: number;
}

/** Sky before the climate exists (no world yet): an equinox day, mild, dry. */
const DEFAULT_CLIMATE: RenderClimate = { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 };

/** The render view of a climate snapshot (or the default when there is none). */
export function renderClimate(snap: ClimateSnapshot | null): RenderClimate {
  if (!snap) return { ...DEFAULT_CLIMATE };
  return {
    ...sunAround(snap.daylightTicks),
    temperature: snap.temperature,
    precipitation: snap.precipitation,
    snowCover: snap.snowCover,
  };
}

/** Renderable snapshot of the live sim: the single source of truth for every
 *  entity the renderer draws (villagers, animals, buildings, trees), plus the
 *  time of day and today's climate for lighting and weather. */
export interface SimRenderState {
  tickCount: number;
  season: number;
  year: number;
  month: number;
  dayOfMonth: number;
  /** Game minute of the day, 0..TICKS_PER_DAY-1. */
  timeOfDay: number;
  population: number;
  food: number;
  /** Who `population` is, and the town's stocks by group, for the HUD.
   *  Optional so older saved states and test fakes still type-check. */
  people?: TownPeople;
  stocks?: TownStocks;
  climate: RenderClimate;
  villagers: RenderVillager[];
  buildings: RenderBuilding[];
  animals: RenderAnimal[];
  trees: RenderTrees;
  /** Burning world tiles. */
  fires: RenderFire[];
  /** Every economy field, in economy order. */
  fields: RenderField[];
  /** Road tiles laid by the council, as "x,y", sorted. Optional so older
   *  saved states and test fakes without roads still type-check. */
  roads?: string[];
  /** Today's wind in world tiles (each component -1..1; 0,0 = calm): smoke
   *  drifts along it. */
  wind: { dx: number; dy: number };
  /** Goods lying in the town stockpile (all types, whole units): rises as
   *  workers haul loads in. Optional so test fakes without it type-check. */
  stockpileGoods?: number;
  /** The founders' camp (tents, stockpile, fire), drawn from Y1 M1 on; null
   *  for a world with no settlers. Optional so older saved states and test
   *  fakes without it still type-check. */
  camp?: RenderCamp | null;
  /** The travelling trader on the map now; null when there is none. Optional
   *  so test fakes without it still type-check. */
  trader?: RenderTrader | null;
}

/** The founders' camp: the fire pit, a tent per founding home, the stockpile. */
export interface RenderCamp {
  fire: { x: number; y: number };
  /** Lit while anyone camps, then embers, then a cold pit. */
  fireState: CampfireState;
  tents: Array<{ x: number; y: number }>;
  stockpile: { x: number; y: number };
}

/** The render view of a camp layout and its fire (null without a camp). */
export function renderCamp(
  camp: { fire: RenderCamp['fire']; tents: ReadonlyArray<RenderCamp['fire']>; stockpile: RenderCamp['fire'] } | null,
  fireState: CampfireState,
): RenderCamp | null {
  if (!camp) return null;
  return {
    fire: { x: camp.fire.x, y: camp.fire.y },
    fireState,
    tents: camp.tents.map((t) => ({ x: t.x, y: t.y })),
    stockpile: { x: camp.stockpile.x, y: camp.stockpile.y },
  };
}

/** Building states before a building stands: the renderer draws these as a
 *  site (outline, frame), not as a building. */
export const SITE_STAGES: ReadonlySet<string> = new Set([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
]);

/** The structures a render state draws, by what they read as on screen:
 *  standing buildings (including damaged and ruined ones), construction
 *  sites, and the camp's tents and stockpile yard (drawn as buildings but
 *  not council buildings). */
export interface TownStructures {
  buildings: number;
  sites: number;
  tents: number;
  stockpile: boolean;
}

export function townStructures(s: Pick<SimRenderState, 'buildings' | 'camp'>): TownStructures {
  const sites = s.buildings.filter((b) => SITE_STAGES.has(b.stage)).length;
  return {
    buildings: s.buildings.length - sites,
    sites,
    tents: s.camp?.tents.length ?? 0,
    stockpile: s.camp != null,
  };
}

/** No tree present at a tile (ecology treeStage sentinel). */
const TREE_NONE = -1;

/** What the client was last sent: positions and facings (for prev/direction)
 *  and the tree baseline the next diff is computed against. */
interface StreamBaseline {
  world: World | null;
  ecology: Ecology | null;
  treesRevision: number;
  treeStage: Int8Array | null;
  villagers: Map<number, { x: number; y: number; direction: number }>;
  animals: Map<number, { x: number; y: number; direction: number }>;
}

const sent: StreamBaseline = {
  world: null,
  ecology: null,
  treesRevision: -1,
  treeStage: null,
  villagers: new Map(),
  animals: new Map(),
};

function emptyState(): SimRenderState {
  return {
    tickCount: 0,
    season: 0,
    year: 0,
    month: 0,
    dayOfMonth: 0,
    timeOfDay: 0,
    population: 0,
    food: 0,
    climate: renderClimate(null),
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
  };
}

/** Every tree in `stages` as a full list. */
function allTrees(stages: ArrayLike<number>, width: number): RenderTree[] {
  const out: RenderTree[] = [];
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    if (stage !== TREE_NONE) out.push({ x: i % width, y: Math.floor(i / width), stage });
  }
  return out;
}

/** Tiles whose stage differs between `before` and `after`, with the new stage. */
function changedTrees(before: Int8Array, after: ArrayLike<number>, width: number): RenderTree[] {
  const out: RenderTree[] = [];
  for (let i = 0; i < after.length; i++) {
    if (before[i] !== after[i]) out.push({ x: i % width, y: Math.floor(i / width), stage: after[i] });
  }
  return out;
}

/** The plan action a villager is drawn doing: its plan's action, 'idle' with
 *  no plan. 'work at job' only while it stands working at its job: a worker
 *  still on the way, waiting behind a blocked path or at a stale tile is
 *  drawn idle (walking, when it moves), never hammering away from work. */
export function drawnAction(plan: readonly string[], atWork: boolean): string {
  const action = plan.length > 0 ? plan[0] : 'idle';
  return action === 'work at job' && !atWork ? 'idle' : action;
}

/** The live settlement's herd at `tick`, from its pastures' head counts
 *  (WorldState.economy.pastures: callers already hold the state), penned by
 *  the first standing pasture, else by the camp fire (render-livestock.ts).
 *  Empty before init or without room for a pen. */
export function liveHerd(
  pastures: ReadonlyArray<{ animals: ReadonlyMap<string, number> }>,
  tick: number,
): HerdAnimal[] {
  const { settlement, currentWorld: world, ecology } = ww;
  if (!settlement || !world) return [];
  const herd = herdCounts(pastures);
  if (herd.size === 0) return [];
  const occupied = tilesUnder([...townGround(settlement), ...settlement.getCampTiles()]);
  const pasture = settlement.getBuildingSites().find((b) => b.typeId === 'pasture' && b.state === 'active');
  const stages = ecology?.treeStages();
  const tree = (x: number, y: number): boolean => stages !== undefined && stages[y * world.width + x] >= 0;
  const anchor = pasture ?? settlement.getCampLayout()?.fire ?? settlement.getCamp();
  const { herd: last } = ww;
  const kept = last?.settlement === settlement && last.x === anchor.x && last.y === anchor.y ? last.grounds : null;
  const grounds = herdGrounds(kept, anchor, { world, occupied, tree });
  ww.herd = { settlement, x: anchor.x, y: anchor.y, grounds };
  return grounds ? herdAnimals(herd, grounds, tick) : [];
}

/** Villager entity -> the id the renderer and the Observer UI share: the
 *  genealogy record id (inspector, entity picker, ?select=villager:N,
 *  chronicle). A villager without a record (none in practice) gets a negative
 *  id that cannot collide with one. */
function villagerIdOf(settlement: NonNullable<typeof ww.settlement>): (entity: number) => number {
  const view = settlement.agentView();
  return (entity) => view.genealogyOf(entity) ?? -1 - entity;
}

/** Build the snapshot. `trees` is decided by the caller (full list or diff). */
function build(trees: RenderTrees): SimRenderState {
  const settlement = ww.settlement;
  if (!settlement) return emptyState();
  const state = settlement.getState();
  const positions = new Map(settlement.getVillagerPositions().map((p) => [p.entity, p] as const));
  const genealogyId = villagerIdOf(settlement);
  const villagers = [...settlement.getVillagers(), ...seenOnRounds(settlement)].map((v): RenderVillager => {
    const id = genealogyId(v.entity);
    const pos = positions.get(v.entity);
    const x = pos?.x ?? 0;
    const y = pos?.y ?? 0;
    const last = sent.villagers.get(id);
    const prevX = last?.x ?? x;
    const prevY = last?.y ?? y;
    const facing = directionOf(x - prevX, y - prevY, last?.direction ?? 0);
    const pose = gatheringOf(settlement)?.poseOf(v.entity);
    // A logger faces the tree, a fisher the water.
    const faces = settlement.treeBeingFelled(v.entity) ?? (v.atWork ? pose?.faces : null);
    return {
      id,
      name: v.name,
      sex: v.sex,
      ageYears: v.ageYears,
      health: 'health' in v ? v.health : undefined,
      dead: v.dead,
      x,
      y,
      prevX,
      prevY,
      action: drawnAction(v.currentPlan, v.atWork),
      work: pose?.work ?? v.workSkill ?? undefined,
      workProgress: settlement.workProgress(v.entity) ?? undefined,
      carrying: v.carrying,
      carry: v.carryingItem ?? undefined,
      stepTicks: settlement.movement?.stepTicks(settlement.world, v.entity),
      asleep: v.asleep,
      indoors: v.indoors,
      direction: faces ? directionOf(faces[0] - x, faces[1] - y, facing) : facing,
    };
  });
  const fires = settlement.getBurningTiles();
  const fireTiles = new Set(fires.map((f) => `${f.x},${f.y}`));
  const buildings = renderBuildings(settlement, fireTiles);
  const fields = settlement.getFields().map((f, index): RenderField => ({
    index,
    crop: f.crop,
    growth: f.growth,
    stage: f.sown ? cropStage(f.crop, f.growth) : 'fallow',
    fallow: !f.sown,
    tiles: f.tiles,
  }));
  // Wild animals from the ecology, then the settlers' herd in its pen.
  const wild: ReadonlyArray<{ id: number; species: string; x: number; y: number; state: string }> =
    ww.ecology?.animals() ?? [];
  const herd = liveHerd(state.economy.pastures, state.tickCount);
  const animals = [...wild, ...herd].map((a): RenderAnimal => {
    const last = sent.animals.get(a.id);
    return {
      id: a.id,
      species: a.species,
      x: a.x,
      y: a.y,
      state: a.state,
      direction: directionOf(a.x - (last?.x ?? a.x), a.y - (last?.y ?? a.y), last?.direction ?? 0),
    };
  });
  return {
    tickCount: state.tickCount,
    season: state.season,
    year: state.year,
    month: state.month,
    dayOfMonth: state.dayOfMonth,
    timeOfDay: state.timeOfDay,
    population: state.population,
    food: settlement.state.food,
    people: townPeople(settlement.getGenealogyRecords()),
    stocks: townStocks(
      new Map(state.economy.stocks),
      state.population,
      settlement.households.hearthKgPerDay(state.population),
    ),
    climate: renderClimate(ww.climate?.snapshot() ?? null),
    villagers,
    buildings,
    animals,
    trees,
    fires,
    wind: settlement.getWind(),
    stockpileGoods: Math.round([...settlement.getStockpileGoods().values()].reduce((a, b) => a + b, 0)),
    fields,
    roads: [...settlement.getRoadTiles()].sort(),
    camp: renderCamp(settlement.getCampLayout(), campfireState(settlement)),
    trader: renderTrader(settlement),
  };
}

/** Current renderable snapshot of the live simulation with the full tree
 *  list. Pure read: mutates nothing (not even the stream baseline). Returns
 *  empty collections until init() has been called.
 *  `trees: false` sends no tree changes instead: listing every tree scans the
 *  whole map, most of a frame's cost, wasted on a caller that reads a frame
 *  every tick for its villagers or animals. */
export function renderState({ trees = true }: { trees?: boolean } = {}): SimRenderState {
  if (!trees) return build({ full: false, tiles: [] });
  const { ecology, currentWorld } = ww;
  const tiles = ecology && currentWorld ? allTrees(ecology.treeStages(), currentWorld.width) : [];
  return build({ full: true, tiles });
}

/** The next message of the render stream to the client. Sends the full tree
 *  list when the client has no baseline for the current world (first call,
 *  new world after init/load), otherwise only the tiles whose tree changed,
 *  computed only when the forest has (TreeLayer.revision). Remembers what it sent so the next
 *  message carries previous positions and facings. Each returned message must
 *  reach the client, in order. */
export function streamRenderState(): SimRenderState {
  const { ecology, currentWorld } = ww;
  let trees: RenderTrees = { full: false, tiles: [] };
  if (ecology && currentWorld) {
    const fresh = sent.ecology !== ecology || sent.world !== currentWorld || !sent.treeStage;
    const { revision } = ecology.trees;
    if (fresh) {
      const stages = Int8Array.from(ecology.treeStages());
      trees = { full: true, tiles: allTrees(stages, currentWorld.width) };
      sent.treeStage = stages;
      sent.villagers.clear();
      sent.animals.clear();
    } else if (revision !== sent.treesRevision) {
      const stages = Int8Array.from(ecology.treeStages());
      trees = { full: false, tiles: changedTrees(sent.treeStage!, stages, currentWorld.width) };
      sent.treeStage = stages;
    }
    sent.world = currentWorld;
    sent.ecology = ecology;
    sent.treesRevision = revision;
  }
  const out = build(trees);
  sent.villagers = new Map(out.villagers.map((v) => [v.id, { x: v.x, y: v.y, direction: v.direction }]));
  sent.animals = new Map(out.animals.map((a) => [a.id, { x: a.x, y: a.y, direction: a.direction }]));
  return out;
}

/** Villagers or animals as a diff against the receiver's copy: the entries
 *  that differ from what was last sent, plus the full id order when the set
 *  or order of ids changed (absent: same ids, same order). */
export interface ListDelta<T> {
  ids?: number[];
  changed: T[];
}

type StreamBase = Omit<SimRenderState, 'villagers' | 'animals'>;

/** One render-stream message on the wire: every list in full (the first
 *  message of a world), or villagers and animals as diffs. */
export type StreamPacket =
  SimRenderState | (StreamBase & { villagerDelta: ListDelta<RenderVillager>; animalDelta: ListDelta<RenderAnimal> });

/** Shallow equality of two flat records (render entries hold primitives). */
function sameEntry(a: object, b: object): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

/** Sender side of one entity list's diff. */
class ListEncoder<T extends { id: number }> {
  private last = new Map<number, T>();
  private order: number[] = [];

  reset(list: readonly T[]): void {
    this.last = new Map(list.map((e) => [e.id, e]));
    this.order = list.map((e) => e.id);
  }

  encode(list: readonly T[]): ListDelta<T> {
    const changed: T[] = [];
    for (const e of list) {
      const before = this.last.get(e.id);
      if (!before || !sameEntry(before, e)) changed.push(e);
    }
    const ids = list.map((e) => e.id);
    const sameOrder = ids.length === this.order.length && ids.every((id, i) => id === this.order[i]);
    this.reset(list);
    return sameOrder ? { changed } : { ids, changed };
  }
}

/** Receiver side of one entity list's diff. */
class ListDecoder<T extends { id: number }> {
  private byId = new Map<number, T>();
  private order: number[] = [];

  reset(list: readonly T[]): T[] {
    this.byId = new Map(list.map((e) => [e.id, e]));
    this.order = list.map((e) => e.id);
    return [...list];
  }

  apply(delta: ListDelta<T>): T[] {
    for (const e of delta.changed) this.byId.set(e.id, e);
    if (delta.ids) {
      this.order = delta.ids;
      const keep = new Set(delta.ids);
      for (const id of [...this.byId.keys()]) if (!keep.has(id)) this.byId.delete(id);
    }
    return this.order.map((id) => {
      const e = this.byId.get(id);
      if (!e) throw new Error(`render stream: no entry for id ${id}`);
      return e;
    });
  }
}

/**
 * Worker side of the render stream's wire format. The worker posts a state
 * up to 60 times a second; with 500 villagers and hundreds of animals the
 * full lists were ~170 KB per message to structured-clone, though most
 * entries are unchanged from the previous message. `encode(state, true)`
 * sends everything and makes it the baseline (a new world, load,
 * fast-forward); `encode(state, false)` sends villagers and animals as diffs.
 * Packets must reach the StreamDecoder in order.
 */
export class StreamEncoder {
  private readonly villagers = new ListEncoder<RenderVillager>();
  private readonly animals = new ListEncoder<RenderAnimal>();
  private primed = false;

  encode(state: SimRenderState, full: boolean): StreamPacket {
    if (full || !this.primed) {
      this.villagers.reset(state.villagers);
      this.animals.reset(state.animals);
      this.primed = true;
      return state;
    }
    const { villagers, animals, ...rest } = state;
    return { ...rest, villagerDelta: this.villagers.encode(villagers), animalDelta: this.animals.encode(animals) };
  }
}

/** Client side of the render stream: turns packets back into full states. */
export class StreamDecoder {
  private readonly villagers = new ListDecoder<RenderVillager>();
  private readonly animals = new ListDecoder<RenderAnimal>();
  private primed = false;

  decode(packet: StreamPacket): SimRenderState {
    if ('villagers' in packet) {
      this.primed = true;
      return {
        ...packet,
        villagers: this.villagers.reset(packet.villagers),
        animals: this.animals.reset(packet.animals),
      };
    }
    if (!this.primed) throw new Error('render stream: a diff arrived before any full state');
    const { villagerDelta, animalDelta, ...rest } = packet;
    return { ...rest, villagers: this.villagers.apply(villagerDelta), animals: this.animals.apply(animalDelta) };
  }
}

/** The render stream encoder of this worker (router.ts posts through it). */
const streamEncoder = new StreamEncoder();

/** The next render-stream message as a wire packet: `full` for the first
 *  message of a world (init, load, fast-forward), diffs otherwise. */
export function streamPacket(full: boolean): StreamPacket {
  return streamEncoder.encode(streamRenderState(), full);
}

/** The world tile `(x, y)` of a villager, or null when the villager has no
 *  known position (not yet initialised, dead, or off-map). Used by the
 *  Observer UI to follow the camera on a selected villager. */
export function villagerPosition(id: number): { x: number; y: number } | null {
  const settlement = ww.settlement;
  if (!settlement) return null;
  const entity = settlement.agentView().entityOf(id);
  const p = settlement.getVillagerPositions().find((v) => v.entity === entity);
  return p ? { x: p.x, y: p.y } : null;
}

/** Find the villager at world tile `(x, y)`, if any, using the worker's
 *  current villager positions. Used for click-to-inspect hit tests.
 */
export function hitVillager(x: number, y: number): number | undefined {
  const settlement = ww.settlement;
  const p = settlement?.getVillagerPositions().find((v) => v.x === x && v.y === y);
  return p && settlement ? villagerIdOf(settlement)(p.entity) : undefined;
}
