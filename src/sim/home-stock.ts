/**
 * Home stocks (BRIEF "Genre reference": villagers "carry food and firewood
 * from storage or market into their own home's stock, and go to fetch more
 * when the home runs low").
 *
 * Every lived-in home (a founders' tent, or a standing house) is a household
 * with its own food and firewood. The town's goods stay in the town store
 * until a villager walks to storage, takes some and carries it home: a
 * household `HaulJob` that `HaulSystem` walks (haul.ts). That haul is the only
 * way stock enters a home. Meals and the hearth draw it down once a day.
 *
 * Who does not eat from a home: campers (no home, or one still being built)
 * eat and warm themselves at the camp, straight from the store. So does a
 * household with nobody who walks the map (villagers born in town have no
 * position, lifecycle.ts) for whatever its neighbours have not brought it.
 *
 * Deterministic: carriers are picked by saved state only, never by entity id
 * (ids differ after a load).
 */
import type { Entity, Rows, World } from './ecs.js';
import { Building, buildingType, isStanding } from './building.js';
import { HaulJob, Hauling, type HouseholdGood } from './haul.js';
import { Position } from './position.js';
import { remember } from './remember.js';
import { isStorage } from './store-rooms.js';
import { Villager } from './villager.js';
import simData from '../../data/sim.json';

/** Tuning (data/sim.json `homeStock`). */
export interface HomeStockTuning {
  /** A home with less than this many days of a good sends for more. */
  readonly lowDays: number;
  /** A trip brings the home up to this many days. */
  readonly targetDays: number;
}

export const HOME_STOCK: HomeStockTuning = simData.homeStock;

/** What one villager uses a day, in kg. */
const PER_DAY: Readonly<Record<HouseholdGood, number>> = {
  food: simData.settlement.foodPerPersonPerDay,
  firewood: simData.economy.consumptionPerPersonPerDay.firewoodKg,
};
const GOODS: readonly HouseholdGood[] = ['food', 'firewood'];

/** What one villager living in the tent or house `home` uses a day, in kg:
 *  stone walls hold the warmth, so the hearth in them burns less. */
function perDay(world: World, home: Entity, good: HouseholdGood): number {
  const house = good === 'firewood' ? world.getComponent(home, Building) : undefined;
  return PER_DAY[good] * (house ? buildingType(house.typeId).firewoodShare : 1);
}

/** A home that got at least this share of its day counts as fed, or as lit. */
const ENOUGH_SHARE = 0.5;

/** One home's stock: an ECS component on its tent or house. */
export class HomeStock {
  foodKg = 0;
  firewoodKg = 0;
  /** The household had its meals today. */
  fed = false;
  /** The hearth burned wood today. */
  lit = false;
}

const kgOf = (stock: HomeStock, good: HouseholdGood): number => (good === 'food' ? stock.foodKg : stock.firewoodKg);
function addKg(stock: HomeStock, good: HouseholdGood, kg: number): void {
  const left = kgOf(stock, good) + kg;
  const next = left < 1e-9 ? 0 : left;
  if (good === 'food') stock.foodKg = next;
  else stock.firewoodKg = next;
}

/** Leave `stock` bare, its hearth out; returns what it held. */
function emptyOut(stock: HomeStock): Record<HouseholdGood, number> {
  const held = { food: stock.foodKg, firewood: stock.firewoodKg };
  Object.assign(stock, new HomeStock());
  return held;
}

/** One home in a save, by home index (camp.ts spreadHomes). */
export interface SavedHomeStock {
  home: number;
  foodKg: number;
  firewoodKg: number;
  fed: boolean;
  lit: boolean;
}

/** One home as the inspector and tests see it. */
export interface HomeStockView {
  readonly home: number;
  readonly residents: number;
  readonly foodKg: number;
  readonly firewoodKg: number;
  /** Kg of firewood its residents burn on a heating day. */
  readonly firewoodPerDay: number;
  /** Fire in the hearth, or wood to light one. */
  readonly warm: boolean;
}

/** What the households read from the settlement. */
export interface HouseholdHost {
  /** Tents come first in the home indices; house k is home `tents + k`. */
  readonly tents: number;
  /** '1' or '0' per house: whether it stands (Settlement.homesStanding, saved). */
  standing(): string;
  genealogyOf(entity: Entity): number;
}

interface Household {
  readonly home: number;
  readonly entity: Entity;
  readonly stock: HomeStock;
  readonly residents: Entity[];
  /** Residents who walk the map, so can fetch. */
  readonly walkers: Entity[];
}

/** Where a household trip can start: a storage place and its tile. */
interface Storage {
  readonly entity: Entity;
  readonly pos: Position;
}

interface Home {
  readonly entity: Entity;
  readonly stock: HomeStock;
}

/** Home index -> its entity and stock, null where nobody can live yet. */
export type Homes = ReadonlyArray<Home | null>;

const housesAmong = remember((buildings: Rows<[Building]>): Rows<[Building]> => buildings.filter(([, b]) => buildingType(b.typeId).category === 'housing'));

/** The houses of `world`, finished or not, in the order the council ordered
 *  them, which numbers the homes: house k is home `tents + k`. */
export const housesIn = (world: World): Rows<[Building]> => housesAmong(world.query(Building));

/** The homes of `tents` and of the houses `standing` marks '1', by home index. */
const homesOf = remember((world: World, tents: readonly Entity[], standing: string, _structureVersion: number): Homes => {
  return [
    ...tents.map((entity) => ({ entity, stock: world.getComponent(entity, HomeStock)! })),
    ...housesIn(world).map(([entity], k) =>
      standing[k] === '1' ? { entity, stock: world.getComponent(entity, HomeStock) ?? world.addComponent(entity, HomeStock) } : null,
    ),
  ];
});

/** The stock of home `home` among `homes`, or null for a camper (no home, or
 *  an unfinished one). */
export const stockAmong = (homes: Homes, home: number | null): HomeStock | null => (home === null ? null : (homes[home]?.stock ?? null));

/** A house on the map: its building and its home index. */
export interface House {
  readonly entity: Entity;
  readonly building: Building;
  readonly home: number;
}

export class Households {
  private world: World | null = null;
  private tentEntities: Entity[] = [];

  constructor(private readonly host: HouseholdHost) {}

  /** Start over in a new ECS world, with one bare tent per tile. */
  reset(world: World, tentTiles: ReadonlyArray<{ readonly x: number; readonly y: number }>): void {
    this.world = world;
    this.tentEntities = tentTiles.map((t) => {
      const tent = world.createEntity();
      world.addComponent(tent, Position, { x: t.x, y: t.y });
      world.addComponent(tent, HomeStock);
      return tent;
    });
  }

  /** Take over a restored ECS world that already holds the homes and their stocks. */
  adopt(world: World, tents: readonly Entity[]): void {
    this.world = world;
    this.tentEntities = [...tents];
  }

  /** The tents' entities, by home index (construction-save.ts haul ends). */
  tents(): readonly Entity[] {
    return this.tentEntities;
  }

  /** Every home of the town. */
  homes(): Homes {
    return homesOf(this.world!, this.tentEntities, this.host.standing(), this.world!.structureVersion);
  }

  /** The stock of one home (stockAmong). */
  stockOf(home: number | null): HomeStock | null {
    return stockAmong(this.homes(), home);
  }

  /** Whether home `home` is a finished house: no tent, no building site. */
  isHouse(home: number | null): boolean {
    return home !== null && home >= this.host.tents && this.stockOf(home) !== null;
  }

  /** The `typeId` house at (x, y), finished or not; null when there is none. */
  houseAt(x: number, y: number, typeId: string): House | null {
    const world = this.world!;
    const houses = housesIn(world);
    const k = houses.findIndex(([entity, building]) => {
      const pos = building.typeId === typeId ? world.getComponent(entity, Position) : undefined;
      return pos?.x === x && pos.y === y;
    });
    return k < 0 ? null : { entity: houses[k][0], building: houses[k][1], home: this.host.tents + k };
  }

  /** The stock kept in building or tent `entity`, or null when it is no household's home. */
  stockIn(entity: Entity): HomeStock | null {
    return this.homes().find((h) => h?.entity === entity)?.stock ?? null;
  }

  /** Every home someone can live in, with its living residents (maybe none). */
  private households(): Household[] {
    const world = this.world!;
    const byHome = this.homes().map((h, home): Household | null => h && { home, ...h, residents: [], walkers: [] });
    for (const [entity, v] of world.query(Villager)) {
      const household = v.dead || v.home === null ? null : byHome[v.home];
      if (!household) continue;
      household.residents.push(entity);
      if (world.hasComponent(entity, Position) && world.hasComponent(entity, Hauling)) household.walkers.push(entity);
    }
    return byHome.filter((h): h is Household => h !== null);
  }

  view(): HomeStockView[] {
    return this.households().map(({ home, entity, stock, residents }) => ({
      home,
      residents: residents.length,
      foodKg: stock.foodKg,
      firewoodKg: stock.firewoodKg,
      firewoodPerDay: residents.length * perDay(this.world!, entity, 'firewood'),
      warm: stock.lit || stock.firewoodKg > 0,
    }));
  }

  /** Food in every home, kg. */
  foodKg(): number {
    let kg = 0;
    for (const h of this.homes()) kg += h?.stock.foodKg ?? 0;
    return kg;
  }

  /** Larders rot as the town's food pool does: `lossKg(kg)` of what each holds. */
  spoilFood(lossKg: (kg: number) => number): void {
    for (const h of this.homes()) if (h) addKg(h.stock, 'food', -lossKg(h.stock.foodKg));
  }

  /** The day's meals: each home eats `ration` of its share from its larder.
   *  Returns the kg that the rest of the `population` eats at the store. */
  eatDay(population: number, ration: number): number {
    return this.useDay('food', population, ration);
  }

  /** Kg of firewood the whole `population` burns on a heating day. */
  hearthKgPerDay(population: number): number {
    const homes = this.view();
    const campers = population - homes.reduce((n, h) => n + h.residents, 0);
    return homes.reduce((kg, h) => kg + h.firewoodPerDay, Math.max(0, campers) * PER_DAY.firewood);
  }

  /** The day's heating: each home burns its share of its own wood. Returns
   *  the kg that the rest of the `population` burns from the store. */
  burnDay(population: number): number {
    return this.useDay('firewood', population, 1);
  }

  /** No heating today: the hearths are out. */
  hearthsOut(): void {
    for (const h of this.homes()) if (h) h.stock.lit = false;
  }

  private useDay(good: HouseholdGood, population: number, ration: number): number {
    let campers = population;
    let fromStore = 0;
    for (const { entity, stock, residents, walkers } of this.households()) {
      campers -= residents.length;
      const want = residents.length * (perDay(this.world!, entity, good) * ration);
      const used = Math.min(kgOf(stock, good), want);
      addKg(stock, good, -used);
      const atStore = walkers.length === 0 ? want - used : 0;
      fromStore += atStore;
      const had = want > 0 && used + atStore >= want * ENOUGH_SHARE;
      if (good === 'food') stock.fed = had;
      else stock.lit = had;
    }
    return fromStore + Math.max(0, campers) * (PER_DAY[good] * ration);
  }

  /** Take what an emptied home left behind, for the town store. */
  clearEmptyHomes(): Record<HouseholdGood, number> {
    const left: Record<HouseholdGood, number> = { food: 0, firewood: 0 };
    for (const { stock, residents } of this.households()) {
      if (residents.length > 0) continue;
      const taken = emptyOut(stock);
      for (const good of GOODS) left[good] += taken[good];
    }
    return left;
  }

  /** Take all that the home in `entity` holds, for the town store. */
  clearHome(entity: Entity): Record<HouseholdGood, number> {
    return emptyOut(this.stockIn(entity) ?? new HomeStock());
  }

  /**
   * Send for what each home is running low on, when the store `has` it: a
   * resident walks to the storage nearest the home that `holds` it and carries
   * it back. A household with nobody to send gets a neighbour's help. One trip
   * per home and good at a time. Returns the villagers who set off.
   */
  sendForGoods(has: (good: HouseholdGood) => boolean, yard: () => Entity, holds: (storage: Entity, good: HouseholdGood) => boolean): Entity[] {
    const low: Array<{ household: Household; good: HouseholdGood }> = [];
    for (const household of this.households()) {
      for (const good of GOODS) {
        const need = household.residents.length * perDay(this.world!, household.entity, good) * HOME_STOCK.lowDays;
        if (need > 0 && kgOf(household.stock, good) < need && has(good)) low.push({ household, good });
      }
    }
    if (low.length === 0) return [];

    const world = this.world!;
    const underway = new Set<string>();
    for (const [, job] of world.query(HaulJob)) {
      if (job.household && job.state !== 'delivered') underway.add(`${job.destEntity} ${job.typeId}`);
    }
    const sent: Entity[] = [];
    for (const { household, good } of low) {
      if (underway.has(`${household.entity} ${good}`)) continue;
      const source = nearestStorage(world, yard(), world.getComponent(household.entity, Position)!, (storage) => holds(storage, good));
      const helpers = household.walkers.length > 0 ? household.walkers : this.walkers();
      const carrier = this.pickCarrier(helpers, world.getComponent(source, Position)!);
      if (carrier === null) continue; // all busy: asked again next hour
      const wantKg = household.residents.length * perDay(world, household.entity, good) * HOME_STOCK.targetDays - kgOf(household.stock, good);
      const v = world.getComponent(carrier, Villager)!;
      const quantity = Math.min(Math.ceil(wantKg), Math.floor(v.weightLimitKg - v.carriedWeightKg()));
      if (quantity < 1) continue;
      const jobEntity = world.createEntity();
      world.addComponent(jobEntity, HaulJob, {
        sourceEntity: source,
        destEntity: household.entity,
        typeId: good,
        quantity,
        household: true,
      });
      world.getComponent(jobEntity, HaulJob)!.assignedVillager = carrier;
      world.getComponent(carrier, Hauling)!.jobEntity = jobEntity;
      sent.push(carrier);
    }
    return sent;
  }

  /** Every living villager who walks the map. */
  walkers(): Entity[] {
    const out: Entity[] = [];
    for (const [entity, v] of this.world!.query(Villager, Position, Hauling)) if (!v.dead) out.push(entity);
    return out;
  }

  /** Of the free `candidates`, one with no job before one with work to leave
   *  and a builder last (its site stands still without it), then the nearest
   *  to the storage, then the eldest record. */
  pickCarrier(candidates: readonly Entity[], to: Position): Entity | null {
    const world = this.world!;
    let best: { entity: Entity; rank: readonly [number, number, number] } | null = null;
    for (const entity of candidates) {
      if (world.getComponent(entity, Hauling)!.jobEntity !== null) continue;
      const workplace = world.getComponent(entity, Villager)!.workplace;
      const builds = workplace !== null && (world.getComponent(workplace, Building)?.wantsBuilder() ?? false);
      const rank = [workplace === null ? 0 : builds ? 2 : 1, distance(world.getComponent(entity, Position)!, to), this.host.genealogyOf(entity)] as const;
      if (best === null || isBefore(rank, best.rank)) best = { entity, rank };
    }
    return best?.entity ?? null;
  }

  snapshot(): SavedHomeStock[] {
    const out: SavedHomeStock[] = [];
    this.homes().forEach((h, home) => {
      if (h) out.push({ home, foodKg: h.stock.foodKg, firewoodKg: h.stock.firewoodKg, fed: h.stock.fed, lit: h.stock.lit });
    });
    return out;
  }

  /** Put saved stocks back (after the tents and buildings are). */
  restore(saved: readonly SavedHomeStock[]): void {
    for (const s of saved) {
      const stock = this.stockOf(s.home);
      if (stock === null) continue;
      stock.foodKg = s.foodKg;
      stock.firewoodKg = s.firewoodKg;
      stock.fed = s.fed;
      stock.lit = s.lit;
    }
  }
}

const distance = (a: Position, b: Position): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Lexicographic order of two ranks. */
function isBefore(a: readonly number[], b: readonly number[]): boolean {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] < b[i];
}

/** The town stockpile and every standing storehouse or cellar. */
function storagesOf(world: World, yard: Entity): Storage[] {
  const out: Storage[] = [{ entity: yard, pos: world.getComponent(yard, Position)! }];
  for (const [entity, b, pos] of world.query(Building, Position)) {
    if (isStanding(b.state) && isStorage(b.typeId)) out.push({ entity, pos });
  }
  return out;
}

/** The storage nearest to `to`, the town stockpile `yard` or a storehouse or
 *  cellar, among those that `holds` what is wanted; the yard when none does. */
export function nearestStorage(world: World, yard: Entity, to: Position, holds: (storage: Entity) => boolean): Entity {
  const stocked = storagesOf(world, yard).filter((s) => holds(s.entity));
  return stocked.length > 0 ? nearest(stocked, to).entity : yard;
}

/** The storage nearest to `to` (the first on a tie). */
function nearest(storages: readonly Storage[], to: Position): Storage {
  return storages.reduce((best, s) => (distance(s.pos, to) < distance(best.pos, to) ? s : best));
}

/** Validate a saved `homeStocks` field: absent (older saves) means bare homes.
 *  Throws a RangeError before any mutation. */
export function readHomeStocks(value: unknown): SavedHomeStock[] {
  if (value === undefined) return [];
  const fail = (what: string): never => {
    throw new RangeError(`settlement.setState: homeStocks ${what}`);
  };
  if (!Array.isArray(value)) return fail('must be an array');
  // Array.from, not map: a gap in the list must be read, and refused.
  return Array.from(value, (raw: unknown, i): SavedHomeStock => {
    if (typeof raw !== 'object' || raw === null) return fail(`entry ${i} must be an object`);
    const { home, foodKg, firewoodKg, fed, lit } = raw as Record<string, unknown>;
    if (typeof home !== 'number' || !Number.isInteger(home) || home < 0) return fail(`entry ${i} home must be a non-negative integer`);
    const kg = (v: unknown, what: string): number =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fail(`entry ${i} ${what} must be a finite number >= 0`);
    if (typeof fed !== 'boolean' || typeof lit !== 'boolean') return fail(`entry ${i} fed and lit must be booleans`);
    return { home, foodKg: kg(foodKg, 'foodKg'), firewoodKg: kg(firewoodKg, 'firewoodKg'), fed, lit };
  });
}
