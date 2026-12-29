/**
 * Save and restore the town's construction world: building entities
 * (construction sites and finished buildings), their site piles, the town
 * stockpile that supplies them, the open haul jobs between the two, and what
 * each hauler is carrying.
 *
 * Without this, a load rebuilt only the villagers. Every site and building
 * vanished, builders lost their jobs, and the next council build crashed on a
 * stale stockpile entity (finding 98f4400f).
 *
 * Entity ids are not saved. References are stored as positions in the saved
 * lists: a haul end is 'stockpile' or a building index, and a hauler is a
 * genealogy id. Restoring recreates entities in the same relative order
 * (stockpile, buildings, haul jobs), so systems that iterate in entity order
 * see them in the order a continuous run does.
 */
import type { Entity, World } from './ecs.js';
import { MAX_SAVED_COORDINATE, Position } from './position.js';
import { Building, BUILDING_TYPES, savedFootprintProblem, type BuildingState } from './building.js';
import { HaulJob, ItemPile, postTrip, savedHaulKind, savedHaulProblem, takeOn, type HaulKind } from './haul.js';
import { STORAGE, Stockpile, savedLoadProblem, savedStackProblem, type StorageType } from './storage.js';
import { isStorage, openStore } from './store-rooms.js';
import { Villager, type Item } from './villager.js';

type Stacks = Array<[string, { quantity: number; spoilageTicks: number }]>;
/** `tent:N` is home N, a founders' tent (home-stock.ts). */
type HaulEnd = 'stockpile' | `tent:${number}` | number;

export interface SavedStockpile {
  x: number;
  y: number;
  type: StorageType;
  capacityKg: number;
  coldStorage: boolean;
  stacks: Stacks;
}

export interface SavedBuilding {
  typeId: string;
  x: number;
  y: number;
  state: BuildingState;
  progress: number;
  condition: number;
  cleared: boolean;
  materialsDelivered: boolean;
  consumed: Array<[string, number]>;
  repair: { materials: Array<[string, number]>; stocked: boolean } | null;
  footprint: Array<{ dx: number; dy: number }>;
  /** The site pile, or null when the building has none. */
  pile: Stacks | null;
  /** The goods in a storehouse or cellar in use (store-rooms.ts); absent for
   *  any other building, and in saves from before stores held any. */
  store?: Stacks;
}

export interface SavedHaul {
  kind: HaulKind;
  source: HaulEnd;
  dest: HaulEnd;
  typeId: string;
  quantity: number;
  state: 'assigned' | 'carrying';
  pickedUp: number;
  /** Genealogy id of the hauler, or null while unassigned. */
  hauler: number | null;
}

export interface ConstructionSave {
  stockpile: SavedStockpile | null;
  buildings: SavedBuilding[];
  hauls: SavedHaul[];
  /** What each hauler carries, by genealogy id. */
  carried: Array<[number, Item[]]>;
  /** Where each living villager stands, by genealogy id: a hauler mid-route
   *  must resume from where it was, not from the camp. */
  positions: Array<[number, number, number]>;
}

const BUILDING_STATES: ReadonlySet<string> = new Set<BuildingState>([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
  'active',
  'damaged',
  'abandoned',
  'ruin',
]);

const stacksOf = (m: Map<string, { quantity: number; spoilageTicks: number }>): Stacks =>
  [...m].map(([k, s]) => [k, { quantity: s.quantity, spoilageTicks: s.spoilageTicks }]);

/** Snapshot the construction world. `genealogyOf` maps a villager entity to its
 *  genealogy id; `tents` are the tents' entities by home index. */
export function snapshotConstruction(
  world: World,
  stockpileEntity: Entity | null,
  genealogyOf: (entity: Entity) => number | undefined,
  tents: readonly Entity[] = [],
): ConstructionSave {
  let stockpile: SavedStockpile | null = null;
  if (stockpileEntity !== null) {
    const s = world.getComponent(stockpileEntity, Stockpile);
    const pos = world.getComponent(stockpileEntity, Position);
    if (s && pos) {
      stockpile = {
        x: pos.x,
        y: pos.y,
        type: s.type,
        capacityKg: s.capacityKg,
        coldStorage: s.coldStorage,
        stacks: stacksOf(s.stacks),
      };
    }
  }
  const buildingIndex = new Map<Entity, number>();
  const buildings: SavedBuilding[] = [];
  for (const [entity, b, pos] of world.query(Building, Position)) {
    buildingIndex.set(entity, buildings.length);
    const pile = world.getComponent(entity, ItemPile);
    const store = world.getComponent(entity, Stockpile);
    buildings.push({
      typeId: b.typeId,
      x: pos.x,
      y: pos.y,
      state: b.state,
      progress: b.progress,
      condition: b.condition,
      cleared: b.cleared,
      materialsDelivered: b.materialsDelivered,
      consumed: [...b.consumed],
      repair: b.repair === null ? null : { materials: [...b.repair.materials], stocked: b.repair.stocked },
      footprint: b.footprint.map((f) => ({ dx: f.dx, dy: f.dy })),
      pile: pile ? stacksOf(pile.stacks) : null,
      ...(store ? { store: stacksOf(store.stacks) } : {}),
    });
  }
  const endOf = (entity: Entity): HaulEnd | null => {
    if (stockpileEntity !== null && entity === stockpileEntity) return 'stockpile';
    const tent = tents.indexOf(entity);
    return tent >= 0 ? `tent:${tent}` : (buildingIndex.get(entity) ?? null);
  };
  const hauls: SavedHaul[] = [];
  const haulers = new Set<Entity>();
  for (const [, job] of world.query(HaulJob)) {
    // A delivered job is finished for good: nothing reads it again.
    if (job.state === 'delivered') continue;
    const source = endOf(job.sourceEntity);
    const dest = endOf(job.destEntity);
    if (source === null || dest === null) {
      throw new Error(
        `construction save: haul job ${job.typeId} has an end that is neither the stockpile nor a building`,
      );
    }
    const hauler = job.assignedVillager === null ? null : (genealogyOf(job.assignedVillager) ?? null);
    if (job.assignedVillager !== null && hauler === null) {
      throw new Error(
        `construction save: haul job ${job.typeId} is assigned to entity ${job.assignedVillager}, which is not a villager`,
      );
    }
    if (job.assignedVillager !== null) haulers.add(job.assignedVillager);
    hauls.push({
      kind: job.kind,
      source,
      dest,
      typeId: job.typeId,
      quantity: job.quantity,
      state: job.state,
      pickedUp: job.pickedUp,
      hauler,
    });
  }
  const carried: Array<[number, Item[]]> = [];
  for (const entity of [...haulers].sort((a, b) => a - b)) {
    const v = world.getComponent(entity, Villager);
    if (v && v.inventory.length > 0) carried.push([genealogyOf(entity)!, v.inventory.map((i) => ({ ...i }))]);
  }
  const positions: Array<[number, number, number]> = [];
  for (const [entity, v, pos] of world.query(Villager, Position)) {
    const gid = genealogyOf(entity);
    if (!v.dead && gid !== undefined) positions.push([gid, pos.x, pos.y]);
  }
  return { stockpile, buildings, hauls, carried, positions };
}

// ---- validation -------------------------------------------------------------

const fail = (msg: string): never => {
  throw new RangeError(`settlement.setState: construction ${msg}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, what: string, min = -Infinity, max = Infinity): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
    ? v
    : fail(`${what} must be a number in ${min}..${max}, got ${String(v)}`);
const int = (v: unknown, what: string, min: number, max: number): number =>
  Number.isInteger(num(v, what, min, max)) ? (v as number) : fail(`${what} must be an integer, got ${String(v)}`);
const bool = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : fail(`${what} must be a boolean`));
const str = (v: unknown, what: string): string => (typeof v === 'string' ? v : fail(`${what} must be a string`));
/** A copy with any gap filled by undefined, so that the reader of each entry sees it. */
const arr = (v: unknown, what: string): unknown[] =>
  Array.isArray(v) ? Array.from(v) : fail(`${what} must be an array`);

function stacks(v: unknown, what: string): Stacks {
  return arr(v, what).map((e, i) => {
    const pair = arr(e, `${what}[${i}]`);
    const s = isObj(pair[1]) ? pair[1] : fail(`${what}[${i}] must be [typeId, stack]`);
    const problem = savedStackProblem(pair[0], s);
    if (problem !== undefined) fail(`${what}[${i}] ${problem}`);
    return [pair[0] as string, { quantity: s.quantity as number, spoilageTicks: s.spoilageTicks as number }];
  });
}
function counts(v: unknown, what: string): Array<[string, number]> {
  return arr(v, what).map((e, i) => {
    const pair = arr(e, `${what}[${i}]`);
    return [str(pair[0], `${what}[${i}] typeId`), num(pair[1], `${what}[${i}] quantity`, 0)];
  });
}

/** Parse and check a saved construction world against `villagers` genealogy
 *  records and the town's `tents`, before any mutation. */
export function readConstructionSave(value: unknown, villagers: number, tents = 0): ConstructionSave {
  if (!isObj(value)) return fail('must be an object');
  let stockpile: SavedStockpile | null = null;
  if (value.stockpile !== null) {
    const s = isObj(value.stockpile) ? value.stockpile : fail('stockpile must be an object or null');
    const type = str(s.type, 'stockpile type');
    if (!Object.hasOwn(STORAGE, type)) fail(`stockpile type "${type}" is unknown`);
    stockpile = {
      x: int(s.x, 'stockpile x', -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
      y: int(s.y, 'stockpile y', -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
      type: type as StorageType,
      capacityKg: num(s.capacityKg, 'stockpile capacityKg', 0),
      coldStorage: bool(s.coldStorage, 'stockpile coldStorage'),
      stacks: stacks(s.stacks, 'stockpile stacks'),
    };
  }
  const buildings = arr(value.buildings, 'buildings').map((raw, i): SavedBuilding => {
    const b = isObj(raw) ? raw : fail(`building ${i} must be an object`);
    const typeId = str(b.typeId, `building ${i} typeId`);
    if (!BUILDING_TYPES.has(typeId)) fail(`building ${i} type "${typeId}" is unknown`);
    const state = str(b.state, `building ${i} state`);
    if (!BUILDING_STATES.has(state)) fail(`building ${i} state "${state}" is unknown`);
    let repair: SavedBuilding['repair'] = null;
    if (b.repair !== null) {
      const r = isObj(b.repair) ? b.repair : fail(`building ${i} repair must be an object or null`);
      repair = {
        materials: counts(r.materials, `building ${i} repair materials`),
        stocked: bool(r.stocked, `building ${i} repair stocked`),
      };
    }
    return {
      typeId,
      state: state as BuildingState,
      x: int(b.x, `building ${i} x`, -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
      y: int(b.y, `building ${i} y`, -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
      progress: num(b.progress, `building ${i} progress`, 0, 1),
      condition: num(b.condition, `building ${i} condition`, 0, 1),
      cleared: bool(b.cleared, `building ${i} cleared`),
      materialsDelivered: bool(b.materialsDelivered, `building ${i} materialsDelivered`),
      consumed: counts(b.consumed, `building ${i} consumed`),
      repair,
      footprint: arr(b.footprint, `building ${i} footprint`).map((f, k) => {
        const problem = savedFootprintProblem(f);
        if (problem !== undefined) fail(`building ${i} tile ${k}: ${problem}`);
        const { dx, dy } = f as { dx: number; dy: number };
        return { dx, dy };
      }),
      pile: b.pile === null ? null : stacks(b.pile, `building ${i} pile`),
      ...(b.store === undefined
        ? {}
        : {
            store: isStorage(typeId)
              ? stacks(b.store, `building ${i} store`)
              : fail(`building ${i} is a ${typeId}, which stores no goods`),
          }),
    };
  });
  const end = (v: unknown, what: string): HaulEnd => {
    if (v === 'stockpile')
      return stockpile === null ? fail(`${what} is the stockpile, but there is none`) : 'stockpile';
    if (typeof v === 'string' && /^tent:\d+$/.test(v))
      return `tent:${int(Number(v.slice('tent:'.length)), what, 0, tents - 1)}`;
    return int(v, what, 0, buildings.length - 1);
  };
  const hauls = arr(value.hauls, 'hauls').map((raw, i): SavedHaul => {
    const h = isObj(raw) ? raw : fail(`haul ${i} must be an object`);
    const state =
      h.state === 'assigned' || h.state === 'carrying' ? h.state : fail(`haul ${i} state must be assigned or carrying`);
    const quantity = num(h.quantity, `haul ${i} quantity`, 0);
    const typeId = str(h.typeId, `haul ${i} typeId`);
    const source = end(h.source, `haul ${i} source`);
    const dest = end(h.dest, `haul ${i} dest`);
    if (h.household !== undefined) bool(h.household, `haul ${i} household`);
    const destTypeId = typeof dest === 'number' ? buildings[dest].typeId : undefined;
    const kind = savedHaulKind(h, source === dest, destTypeId) ?? fail(`haul ${i} kind "${String(h.kind)}" is unknown`);
    const problem = savedHaulProblem({ kind, typeId, quantity, pickedUp: h.pickedUp, hauler: h.hauler }, destTypeId);
    if (problem !== undefined) fail(`haul ${i} ${problem}`);
    return {
      kind,
      source,
      dest,
      typeId,
      quantity,
      state,
      pickedUp: h.pickedUp as number,
      hauler: h.hauler === null ? null : int(h.hauler, `haul ${i} hauler`, 0, villagers - 1),
    };
  });
  const carried = arr(value.carried, 'carried').map((raw, i): [number, Item[]] => {
    const pair = arr(raw, `carried ${i}`);
    const items = arr(pair[1], `carried ${i} items`).map((it, k) => {
      const problem = savedLoadProblem(it);
      if (problem !== undefined) fail(`carried ${i} item ${k} ${problem}`);
      const { type, quantity, weightKg } = it as Item;
      return { type, quantity, weightKg };
    });
    return [int(pair[0], `carried ${i} hauler`, 0, villagers - 1), items];
  });
  const positions = arr(value.positions, 'positions').map((raw, i): [number, number, number] => {
    const t = arr(raw, `position ${i}`);
    return [
      int(t[0], `position ${i} villager`, 0, villagers - 1),
      int(t[1], `position ${i} x`, -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
      int(t[2], `position ${i} y`, -MAX_SAVED_COORDINATE, MAX_SAVED_COORDINATE),
    ];
  });
  return { stockpile, buildings, hauls, carried, positions };
}

// ---- restore ----------------------------------------------------------------

const toMap = (s: Stacks): Map<string, { quantity: number; spoilageTicks: number }> =>
  new Map(s.map(([k, v]) => [k, { ...v }]));

/** Recreate the construction world. Returns the town stockpile entity (null when there is none). */
export function restoreConstruction(
  world: World,
  save: ConstructionSave,
  entityOf: (genealogyId: number) => Entity | undefined,
  tents: readonly Entity[] = [],
): Entity | null {
  let stockpile: Entity | null = null;
  if (save.stockpile !== null) {
    const s = save.stockpile;
    stockpile = world.createEntity();
    world.addComponent(stockpile, Position, { x: s.x, y: s.y });
    world.addComponent(stockpile, Stockpile, { type: s.type, capacityKg: s.capacityKg, coldStorage: s.coldStorage });
    world.getComponent(stockpile, Stockpile)!.stacks = toMap(s.stacks);
  }
  const buildingEntities: Entity[] = [];
  for (const b of save.buildings) {
    const e = world.createEntity();
    buildingEntities.push(e);
    world.addComponent(e, Position, { x: b.x, y: b.y });
    if (b.pile !== null) {
      world.addComponent(e, ItemPile);
      world.getComponent(e, ItemPile)!.stacks = toMap(b.pile);
    }
    world.addComponent(e, Building, {
      typeId: b.typeId,
      footprint: b.footprint,
      condition: b.condition,
      state: b.state,
    });
    const c = world.getComponent(e, Building)!;
    if (b.store !== undefined) openStore(world, e, b.typeId).stacks = toMap(b.store);
    c.progress = b.progress;
    c.cleared = b.cleared;
    c.materialsDelivered = b.materialsDelivered;
    c.consumed = new Map(b.consumed);
    c.repair = b.repair === null ? null : { materials: new Map(b.repair.materials), stocked: b.repair.stocked };
  }
  const endEntity = (end: HaulEnd): Entity => {
    if (end === 'stockpile') return stockpile!;
    return typeof end === 'string' ? tents[Number(end.slice('tent:'.length))] : buildingEntities[end];
  };
  for (const h of save.hauls) {
    const job = postTrip(world, {
      kind: h.kind,
      sourceEntity: endEntity(h.source),
      destEntity: endEntity(h.dest),
      typeId: h.typeId,
      quantity: h.quantity,
    });
    Object.assign(world.getComponent(job, HaulJob)!, { state: h.state, pickedUp: h.pickedUp });
    if (h.hauler !== null) {
      const v = entityOf(h.hauler);
      if (v === undefined)
        throw new RangeError(`settlement.setState: construction haul hauler ${h.hauler} has no villager`);
      takeOn(world, v, job);
    }
  }
  for (const [gid, items] of save.carried) {
    const v = entityOf(gid);
    const villager = v === undefined ? undefined : world.getComponent(v, Villager);
    if (villager) villager.inventory = items.map((i) => ({ ...i }));
  }
  for (const [gid, x, y] of save.positions) {
    const v = entityOf(gid);
    const pos = v === undefined ? undefined : world.getComponent(v, Position);
    if (pos) {
      pos.x = x;
      pos.y = y;
    }
  }
  return stockpile;
}

/** An empty construction world (a fresh town, or a state saved before construction was saved). */
export const NO_CONSTRUCTION: ConstructionSave = {
  stockpile: null,
  buildings: [],
  hauls: [],
  carried: [],
  positions: [],
};
