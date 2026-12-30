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
 * Tuning: data/tuning.ts `stonework`.
 */
import simData from '../../../data/tuning.js';
import type { SimStonework } from '../../../data/sim.d.js';
import { Building, buildingType, isStanding } from '../building.js';
import { buildingsOf } from '../buildings-by-type.js';
import { footprintFits, takenTiles } from '../built-tiles.js';
import type { CouncilDecision, TownBoardKnowledge } from '../council.js';
import type { Entity } from '../ecs.js';
import { walkOut } from '../flood.js';
import { ItemPile } from '../haul.js';
import { Position } from '../position.js';
import { buildableGround } from '../site-context.js';
import { FOOD_POOL } from '../storage.js';
import { payForSite, supplySite } from '../town-projects.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import type { SavedPart, SimContext, SimSystem, Staffing } from '../town-types.js';
import type { Town } from '../town.js';
import { Villager } from '../villager.js';

const NAME = 'stonework';
const tuning: SimStonework = simData.stonework;
const STONE = 'stone';
const TICKS_PER_HOUR = 60;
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
const canGiveWay = (b: Building): boolean => b.typeId === 'woodenHouse' && isStanding(b.state) && b.repair === null;

export class Stonework implements SimSystem {
  readonly name = NAME;
  private movedOut: readonly MovedOut[] = [];

  constructor(private readonly town: Town) {}

  /** On the hour, before the job round: families whose house is done go home. */
  onTick(ctx: SimContext): void {
    if (this.movedOut.length === 0 || ctx.tick % TICKS_PER_HOUR !== 0) return;
    const { town } = this;
    this.movedOut = this.movedOut.filter(({ x, y, family }) => {
      const house = town.households.houseAt(x, y, 'stoneHouse');
      if (house === null || LOST.has(house.building.state)) return false;
      if (!isStanding(house.building.state)) return true;
      const returning = new Map<Entity, number>();
      for (const id of family) {
        const entity = town.genealogyToEntity.get(id);
        if (entity !== undefined) returning.set(entity, house.home);
      }
      town.rebalanceHomes(returning);
      return false;
    });
  }

  /** Quarries short of stone want a worker, beside the pit; with enough in
   *  store they have no tile to stand on. */
  staffing(): Staffing {
    const resting = this.quarries().filter((entity) => this.isStocked(entity));
    return {
      urgency: STAFF_FIRST.stone,
      first: this.quarries().filter((entity) => !resting.includes(entity)),
      grounds: new Map(resting.map((entity) => [entity, []])),
    };
  }

  restingBecause(entity: Entity): string | null | undefined {
    if (!this.isQuarry(entity)) return undefined;
    return this.isStocked(entity) ? 'enough stone in store: resting' : null;
  }

  /** Only a quarry's loads are stone dug. */
  booked(typeId: string, quantity: number, source: Entity): number | undefined {
    return typeId === STONE && this.isQuarry(source) ? quantity : undefined;
  }

  private isQuarry(entity: Entity): boolean {
    return this.town.world.getComponent(entity, Building)?.typeId === 'quarry';
  }

  /** Whether the town has all the stone it wants, or no room for a stone more
   *  from `quarry`. */
  private isStocked(quarry: Entity): boolean {
    const { economy, workLoads, world, townStockpile } = this.town;
    return economy.getStock(STONE) >= tuning.stockCap || workLoads.roomFor(world, townStockpile, STONE, quarry) < 1;
  }

  private quarries(): Entity[] {
    return buildingsOf(this.town.world, 'quarry')
      .filter(([, b]) => isStanding(b.state))
      .map(([entity]) => entity);
  }

  board(): Partial<TownBoardKnowledge> {
    return { quarrySite: () => this.quarrySite(), oldHouse: () => this.oldHouse() };
  }

  /** The free stone deposit nearest the camp on foot; null when none is in reach. */
  private quarrySite(): Point | null {
    const { map, moveGrid, camp, campPlan, world, state } = this.town;
    if (!map || !moveGrid) return null;
    const isFree = buildableGround(map, takenTiles(world, campPlan), state.roadTiles);
    const { footprint } = buildingType('quarry');
    for (const [x, y] of walkOut(moveGrid, [camp.x, camp.y], tuning.siteReach)) {
      if (map.getTile(x, y)?.deposit === STONE && footprintFits({ x, y, footprint }, isFree)) return { x, y };
    }
    return null;
  }

  /** The most worn of the old wooden houses with no repair under way (ties:
   *  lower x, then lower y); null when there is none. */
  private oldHouse(): Point | null {
    let best: { building: Building; pos: Position } | null = null;
    for (const [, building, pos] of this.town.world.query(Building, Position)) {
      if (!canGiveWay(building) || building.condition >= tuning.wornBelow) continue;
      const order =
        best === null ? -1 : building.condition - best.building.condition || pos.x - best.pos.x || pos.y - best.pos.y;
      if (order < 0) best = { building, pos };
    }
    return best && { x: best.pos.x, y: best.pos.y };
  }

  readonly projects = {
    'rebuild-stoneHouse': {
      apply: (_town: Town, { site }: CouncilDecision): boolean => site !== undefined && this.rebuildInStone(site),
    },
  };

  /** Take down the wooden house at `site` and open a stone house's site there.
   *  False, with nothing changed, without such a house or its materials. */
  private rebuildInStone({ x, y }: Point): boolean {
    const { town } = this;
    const { economy, world, state } = town;
    const house = town.households.houseAt(x, y, 'woodenHouse');
    if (house === null || !canGiveWay(house.building) || !payForSite(town, 'stoneHouse')) return false;

    const family: number[] = [];
    for (const [entity, v] of world.query(Villager)) {
      const id = town.entityToGenealogy.get(entity);
      if (!v.dead && v.home === house.home && id !== undefined) family.push(id);
    }
    const left = town.households.clearHome(house.entity);
    economy.putBack(FOOD_POOL, left.food, 'pile');
    economy.putBack('firewood', left.firewood, 'pile');

    world.addComponent(house.entity, Building, { typeId: 'stoneHouse' });
    if (!world.hasComponent(house.entity, ItemPile)) world.addComponent(house.entity, ItemPile);
    supplySite(town, house.entity, buildingType('stoneHouse').materials);
    state.buildings = state.buildings.map((b) =>
      b.x === x && b.y === y && b.typeId === 'woodenHouse' ? { ...b, typeId: 'stoneHouse', state: 'planned' } : b,
    );
    this.movedOut = [...this.movedOut, { x, y, family }];
    town.rebalanceHomes();
    return true;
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
  const whole = (v: unknown, what: string): number =>
    Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(`${what} must be a whole number of 0 or more`);
  const { movedOut } = (saved ?? fail('must be an object')) as Record<string, unknown>;
  if (!Array.isArray(movedOut)) return fail('movedOut must be a list');
  return Array.from(movedOut as unknown[], (raw) => {
    const { x, y, family } = (raw ?? fail('moved-out family must be an object')) as Record<string, unknown>;
    if (!Array.isArray(family)) return fail('family must be a list');
    if (!Number.isInteger(x) || !Number.isInteger(y)) return fail('house must stand on a tile');
    return {
      x: x as number,
      y: y as number,
      family: Array.from(family as unknown[], (id) => whole(id, 'family member')),
    };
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
  return town.systems.find(Stonework);
}
