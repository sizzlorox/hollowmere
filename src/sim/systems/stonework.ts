/**
 * Stone in town life (BRIEF: quarry; "the council replaces old ones as
 * materials allow, so the town's look changes as it matures").
 *
 * The quarry stands on a stone deposit. Its workers carry each load to the
 * yard, where it enters the town's books (town-store.ts); while those hold
 * enough stone the quarry posts no job. A stone house goes up where a wooden
 * one stood, out of the stone and planks in the books: the family moves out
 * with its things, lives in another house or a tent, and moves back in once the
 * new house stands. The building keeps its entity, so every other home keeps
 * its index (jobs.ts assignHomeTiles).
 *
 * Tuning: data/sim.json `stonework`.
 */
import simData from '../../../data/sim.json';
import type { SimStonework } from '../../../data/sim.d.js';
import { Building, buildingType } from '../building.js';
import { campGround } from '../camp.js';
import type { CouncilDecision, TownBoardKnowledge } from '../council.js';
import type { Entity } from '../ecs.js';
import { walkOut } from '../flood.js';
import { ItemPile } from '../haul.js';
import type { Pt } from '../pathfind.js';
import { Position } from '../position.js';
import { supplySite } from '../town-projects.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { tuning as settlementTuning, type SavedPart, type SimContext, type SimSystem } from '../town-types.js';
import type { Town } from '../town.js';
import { Villager } from '../villager.js';

const NAME = 'stonework';
const tuning: SimStonework = simData.stonework;
const STONE = 'stone';
const TICKS_PER_HOUR = 60;
const STANDING: ReadonlySet<string> = new Set(['active', 'damaged']);
const LOST: ReadonlySet<string> = new Set(['abandoned', 'ruin']);

interface Point {
  readonly x: number;
  readonly y: number;
}
/** A family waiting for its house to be rebuilt, by genealogy id. */
interface MovedOut extends Point {
  readonly family: readonly number[];
}

/** A wooden house that stands, with no repair materials on their way to it. */
const canGiveWay = (b: Building): boolean => b.typeId === 'woodenHouse' && STANDING.has(b.state) && b.repair === null;

export class Stonework implements SimSystem {
  readonly name = NAME;
  private movedOut: readonly MovedOut[] = [];

  constructor(private readonly town: Town) {}

  /** On the hour, before the job round: families whose house is done go home. */
  onTick(ctx: SimContext): void {
    if (this.movedOut.length === 0 || ctx.tick % TICKS_PER_HOUR !== 0) return;
    const { town } = this;
    this.movedOut = this.movedOut.filter(({ x, y, family }) => {
      const house = this.houseAt(x, y, 'stoneHouse');
      if (house === null || LOST.has(house.building.state)) return false;
      if (!STANDING.has(house.building.state)) return true;
      for (const id of family) {
        const v = town.world.getComponent(town.genealogyToEntity.get(id) ?? -1, Villager);
        if (v && !v.dead) v.home = house.home;
      }
      town.rebalanceHomes();
      return false;
    });
  }

  /** The quarries that have nothing to do, as grounds with no tile to stand on
   *  (jobs.ts assignJobs); the others are worked from beside the pit. */
  settleGrounds(): Map<Entity, Pt[]> {
    return new Map(this.isStocked() ? this.quarries().map((entity) => [entity, []]) : []);
  }

  /** The finished quarries that want a worker now. */
  shortOfStone(): Entity[] {
    return this.isStocked() ? [] : this.quarries();
  }

  /** Why quarry `entity` has no work for anyone, or null while it has. */
  restingBecause(entity: Entity): string | null {
    return this.isStocked() && this.isQuarry(entity) ? 'enough stone in store: resting' : null;
  }

  /** Whether `entity` is a quarry: only its loads are stone dug. */
  isQuarry(entity: Entity): boolean {
    return this.town.world.getComponent(entity, Building)?.typeId === 'quarry';
  }

  private isStocked(): boolean {
    return this.town.economy.getStock(STONE) >= tuning.stockCap;
  }

  private quarries(): Entity[] {
    return [...this.town.world.query(Building)].filter(([, b]) => b.typeId === 'quarry' && STANDING.has(b.state)).map(([entity]) => entity);
  }

  board(): Partial<TownBoardKnowledge> {
    return { quarrySite: () => this.quarrySite(), oldHouse: () => this.oldHouse() };
  }

  /** The free stone deposit nearest the camp on foot; null when none is in reach. */
  private quarrySite(): Point | null {
    const { map, moveGrid, camp, campPlan, world, state } = this.town;
    if (!map || !moveGrid) return null;
    const taken = new Set((campPlan ? campGround(campPlan) : []).map((t) => `${t.x},${t.y}`));
    for (const [, b, pos] of world.query(Building, Position)) for (const f of b.footprint) taken.add(`${pos.x + f.dx},${pos.y + f.dy}`);
    for (const [x, y] of walkOut(moveGrid, [camp.x, camp.y], tuning.siteReach)) {
      if (map.getTile(x, y)?.deposit === STONE && !taken.has(`${x},${y}`) && !state.roadTiles.has(`${x},${y}`)) return { x, y };
    }
    return null;
  }

  /** The most worn of the old wooden houses with no repair under way (ties:
   *  lower x, then lower y); null when there is none. */
  private oldHouse(): Point | null {
    let best: { building: Building; pos: Position } | null = null;
    for (const [, building, pos] of this.town.world.query(Building, Position)) {
      if (!canGiveWay(building) || building.condition >= tuning.wornBelow) continue;
      const order = best === null ? -1 : building.condition - best.building.condition || pos.x - best.pos.x || pos.y - best.pos.y;
      if (order < 0) best = { building, pos };
    }
    return best && { x: best.pos.x, y: best.pos.y };
  }

  readonly projects = {
    'rebuild-stoneHouse': ({ site }: CouncilDecision): boolean => site !== undefined && this.rebuildInStone(site),
  };

  /** Take down the wooden house at `site` and open a stone house's site there.
   *  False, with nothing changed, without such a house or its materials. */
  private rebuildInStone({ x, y }: Point): boolean {
    const { town } = this;
    const { economy, world, state } = town;
    const house = this.houseAt(x, y, 'woodenHouse');
    const { materials } = buildingType('stoneHouse');
    if (house === null || !canGiveWay(house.building)) return false;
    if ([...materials].some(([id, qty]) => economy.getStock(id) < qty)) return false;
    for (const [id, qty] of materials) economy.withdraw(id, qty);

    const family: number[] = [];
    for (const [entity, v] of world.query(Villager)) {
      const id = town.entityToGenealogy.get(entity);
      if (!v.dead && v.home === house.home && id !== undefined) family.push(id);
    }
    const left = town.households.clearHome(house.entity);
    state.food += left.food;
    economy.putBack('firewood', left.firewood);

    Object.assign(house.building, new Building({ typeId: 'stoneHouse' }));
    if (!world.hasComponent(house.entity, ItemPile)) world.addComponent(house.entity, ItemPile);
    supplySite(town, house.entity, materials);
    state.buildings = state.buildings.map((b) => (b.x === x && b.y === y && b.typeId === 'woodenHouse' ? { ...b, typeId: 'stoneHouse', state: 'planned' } : b));
    this.movedOut = [...this.movedOut, { x, y, family }];
    town.rebalanceHomes();
    return true;
  }

  /** The `typeId` house at (x, y) and its home index (camp.ts spreadHomes). */
  private houseAt(x: number, y: number, typeId: string): { entity: Entity; building: Building; home: number } | null {
    let home = settlementTuning.startingHouses;
    for (const [entity, building, pos] of this.town.world.query(Building, Position)) {
      if (buildingType(building.typeId).category !== 'housing') continue;
      if (building.typeId === typeId && pos.x === x && pos.y === y) return { entity, building, home };
      home++;
    }
    return null;
  }

  readonly saved: SavedPart = {
    key: NAME,
    take: () => ({ movedOut: this.movedOut.map(({ x, y, family }) => ({ x, y, family: [...family] })) }),
    read: (saved) => {
      const movedOut = saved === undefined ? [] : checkMovedOut(saved);
      return () => {
        this.movedOut = movedOut;
      };
    },
  };
}

/** A checked copy of a save's part. */
function checkMovedOut(saved: unknown): MovedOut[] {
  const fail = (what: string): never => {
    throw new RangeError(`settlement.setState: stonework ${what}`);
  };
  const whole = (v: unknown, what: string): number => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(`${what} must be a whole number of 0 or more`));
  const { movedOut } = (saved ?? fail('must be an object')) as Record<string, unknown>;
  if (!Array.isArray(movedOut)) return fail('movedOut must be a list');
  return Array.from(movedOut as unknown[], (raw) => {
    const { x, y, family } = (raw ?? fail('moved-out family must be an object')) as Record<string, unknown>;
    if (!Array.isArray(family)) return fail('family must be a list');
    if (!Number.isInteger(x) || !Number.isInteger(y)) return fail('house must stand on a tile');
    return { x: x as number, y: y as number, family: Array.from(family as unknown[], (id) => whole(id, 'family member')) };
  });
}

registerTownSystem({
  name: NAME,
  // Before the job round, which gives everyone the tile of their home.
  order: TICK_ORDER.jobs - 5,
  create: (town) => new Stonework(town),
});

/** The stonework of a running town. */
export function stoneworkOf(town: Town): Stonework | undefined {
  return town.systems.named(NAME) as Stonework | undefined;
}
