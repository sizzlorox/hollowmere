/**
 * Wild food (BRIEF: fisher's and forager's huts; "over-fishing depletes local
 * stocks"). A fisher works from the bank near the hut, a forager in the
 * meadow, on wild-food patches or beside old trees. Each load comes out of
 * the tiles round where they stand: the fuller those are the bigger the load,
 * and ground too thin for one fish is left alone until it recovers, while the
 * worker moves on. With no ground left in reach the hut posts no job. The
 * catch enters the town's books when it reaches the yard (town-store.ts), and
 * the town eats it before its dry stores (food-draw.ts drawFreshFood).
 *
 * Where everyone stands is settled by the hourly job round (jobs.ts) from the
 * land, the buildings and the stocks alone, so only what was picked and which
 * huts rest is saved.
 * Tuning: data/tuning.ts `gathering`.
 */
import simData from '../../../data/tuning.js';
import type { SimGathering, SimGatheringHut } from '../../../data/sim.d.js';
import { Building, buildingType, isStanding } from '../building.js';
import { footprintFits, takenTiles } from '../built-tiles.js';
import type { TownBoardKnowledge } from '../council.js';
import type { Forest } from '../ecology-trees.js';
import type { Entity } from '../ecs.js';
import { SIDES, walkOut } from '../flood.js';
import { itemType } from '../items.js';
import { WORKERS_PER_WORKPLACE, type Job } from '../jobs.js';
import type { CostGrid, Pt } from '../pathfind.js';
import { Position, tileKey } from '../position.js';
import { remember } from '../remember.js';
import { buildableGround } from '../site-context.js';
import { registerTownSystem, STAFF_FIRST, TICK_ORDER } from '../town-registry.js';
import type { SavedPart, SimContext, SimSystem, Staffing } from '../town-types.js';
import type { Town } from '../town.js';
import { WildGreens, type WildStock } from '../wild-stock.js';
import type { WorkerAtWork } from '../work-loads.js';
import type { World as GameWorld } from '../worldgen.js';

const NAME = 'gathering';
const tuning: SimGathering = simData.gathering;
const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
/** Ecology tree stage from which wild food grows round a tree ('old'). */
const OLD_STAGE = 4;
/** Trees up to this stage are too low to be in a fisher's way. */
const SAPLING_STAGE = 1;
/** Tiles each way a fisher likes clear of trees. */
const CAST_ROOM = 2;

/** One hut's kind of ground: where its workers stand, and what they draw on. */
interface Ground {
  readonly tuning: SimGatheringHut;
  readonly good: string;
  readonly stock: WildStock;
  /** Whether a worker can stand on (x, y) to work. */
  isStand(x: number, y: number): boolean;
  /** What is in the way at a stand; the least crowded are taken first, the
   *  nearest of those equally so. Without it, simply the nearest. */
  crowd?(x: number, y: number): number;
  /** Stands that will still be there when the forest is logged. The same test
   *  as `isStand` where the land alone decides. */
  isLasting(x: number, y: number): boolean;
  /** Whether tile (x, y) holds the good. */
  holds(x: number, y: number): boolean;
  /** The share of a usual load a year's weather leaves; without it, all of it. */
  yearShare?(year: number): number;
}

interface SavedGathering {
  readonly picked: ReadonlyArray<readonly [number, number]>;
  readonly brought: Readonly<Record<string, number>>;
  readonly resting: readonly number[];
}

export class Gathering implements SimSystem {
  readonly name = NAME;
  private readonly greens = new WildGreens(tuning.regrowPerDay);
  private readonly grounds: Readonly<Record<string, Ground>>;
  /** Kilograms gathered so far, by good. */
  readonly brought: Record<string, number> = {};
  /** Huts left alone until their ground recovers, by tile index. */
  private resting: ReadonlySet<number> = new Set();

  constructor(
    private readonly town: Town,
    private readonly map: GameWorld,
    private readonly grid: CostGrid,
    private readonly forest: Forest,
    waters: WildStock,
  ) {
    const isWater = (x: number, y: number): boolean => map.getTile(x, y)?.terrain === 'water';
    const onBank = (x: number, y: number): boolean =>
      !isWater(x, y) && SIDES.some(([dx, dy]) => isWater(x + dx, y + dy));
    const inMeadow = (x: number, y: number): boolean => {
      const t = map.getTile(x, y);
      return t !== undefined && t.terrain !== 'water' && (t.meadow || t.wildFood);
    };
    const stageAt = (x: number, y: number): number => (grid.inBounds(x, y) ? forest.treeStages()[grid.idx(x, y)] : -1);
    const byOldTree = (x: number, y: number): boolean =>
      !isWater(x, y) && stageAt(x, y) < 0 && SIDES.some(([dx, dy]) => stageAt(x + dx, y + dy) >= OLD_STAGE);
    /** Trees whose branches would catch the line, and hide the fisher from the watcher. */
    const treesInTheWay = (x: number, y: number): number => {
      let trees = 0;
      for (let dy = -CAST_ROOM; dy <= CAST_ROOM; dy++)
        for (let dx = -CAST_ROOM; dx <= CAST_ROOM; dx++) if (stageAt(x + dx, y + dy) > SAPLING_STAGE) trees++;
      return trees;
    };
    const hut = (id: string): Pick<Ground, 'tuning' | 'good'> => ({ tuning: tuning.huts[id], good: PRODUCTS[id] });
    const forage = (x: number, y: number): boolean => inMeadow(x, y) || byOldTree(x, y);
    this.grounds = {
      fisherHut: {
        ...hut('fisherHut'),
        stock: waters,
        isStand: onBank,
        crowd: treesInTheWay,
        isLasting: onBank,
        holds: isWater,
      },
      foragerHut: {
        ...hut('foragerHut'),
        stock: this.greens,
        isStand: forage,
        isLasting: inMeadow,
        holds: forage,
        yearShare: (year) => town.disasters.wildFoodShare(year),
      },
    };
  }

  onDay(ctx: SimContext): void {
    this.greens.advanceDay(ctx.clock.season);
  }

  /** `workGrounds` for the hourly job round. A hut whose ground has run out
   *  rests until a load of `resumeUnits` can be had: what grows back overnight
   *  is one load, and its workers would change jobs twice a day for it. */
  staffing(): Staffing {
    const grounds = this.workGrounds();
    this.resting = new Set([...grounds].flatMap(([hut, stands]) => (stands.length === 0 ? [this.tileOf(hut)] : [])));
    return { urgency: STAFF_FIRST.wildFood, first: [...grounds.keys()], grounds };
  }

  /** The tile index of a hut: the same in a save, unlike its entity. */
  private tileOf(hut: Entity): number {
    const { x, y } = this.town.world.getComponent(hut, Position)!;
    return this.grid.idx(x, y);
  }

  /** Every finished hut and the tiles its workers stand on this hour, nearest
   *  first; none while there is nothing to gather in reach, or not yet enough. */
  workGrounds(): Map<Entity, readonly Pt[]> {
    const out = new Map<Entity, readonly Pt[]>();
    for (const [entity, b, pos] of this.town.world.query(Building, Position)) {
      const ground = this.groundOf(b.typeId);
      if (!ground || !isStanding(b.state)) continue;
      const enough = this.resting.has(this.tileOf(entity)) ? tuning.resumeUnits : 1;
      const land = `${this.forest.revision} ${ground.stock.revision} ${this.town.civic.crossings()}`;
      out.set(entity, this.standsOf(b, pos, enough, this.town.clock.season, this.builtOn(), land));
    }
    return out;
  }

  /** Where the workers of `hut` on `at` stand while a load of `enough` units is
   *  worth the walk. `_land` tells of every change to the trees, the stock and
   *  the bridges: most hours, and all night, there is none. */
  private readonly standsOf = remember(
    (
      hut: Building,
      at: Position,
      enough: number,
      season: number,
      taken: ReadonlySet<number>,
      _land: string,
    ): readonly Pt[] => {
      const ground = this.groundOf(hut.typeId)!;
      const stands: Pt[] = [];
      if (ground.tuning.seasonShare[season] === 0) return stands;
      for (const [x, y] of this.freeStands(ground, hut, [at.x, at.y], taken)) {
        if (stands.length === WORKERS_PER_WORKPLACE) break;
        // Workers keep apart, each with its own ground.
        if (stands.some(([sx, sy]) => Math.max(Math.abs(sx - x), Math.abs(sy - y)) <= ground.tuning.castReach))
          continue;
        if (this.unitsAt(ground, [x, y]) >= enough) stands.push([x, y]);
      }
      return stands;
    },
  );

  /** The stands a worker of the hut on `at` can take, best first, found one by
   *  one: usually the first few will do. */
  private *freeStands(ground: Ground, hut: Building, at: Pt, taken: ReadonlySet<number>): Generator<Pt> {
    const isFree = ([x, y]: Pt): boolean => !taken.has(tileKey(x, y)) && ground.isStand(x, y);
    const tiles = this.inReach(hut, ground, ...at, this.town.civic.crossings());
    if (!ground.crowd) {
      for (const tile of tiles) if (isFree(tile)) yield tile;
      return;
    }
    // A stand with nothing in the way cannot be bettered, so it goes at once:
    // counting trees round every stand in reach, every hour, is slow.
    const crowded: { tile: Pt; crowd: number }[] = [];
    for (const tile of tiles) {
      if (!isFree(tile)) continue;
      const crowd = ground.crowd(...tile);
      if (crowd === 0) yield tile;
      else crowded.push({ tile, crowd });
    }
    for (const { tile } of crowded.sort((a, b) => a.crowd - b.crowd)) yield tile;
  }

  /** The tiles within a worker's walk of a hut on (x, y), nearest first, less
   *  those the land itself rules out. The bridges open (`crossings`) are the
   *  only change of the way over the land; the round asks hourly. */
  private readonly inReach = remember(
    (_hut: Building, ground: Ground, x: number, y: number, _crossings: string): readonly Pt[] => {
      const walked = [...walkOut(this.grid, [x, y], tuning.groundReach)];
      return ground.isStand === ground.isLasting ? walked.filter((tile) => ground.isStand(...tile)) : walked;
    },
  );

  /** The work `entity` does at a gathering hut, its load bounded by the ground
   *  it stands on; null for the hut's builder, undefined for any other job. */
  workOf(entity: Entity): WorkerAtWork | null | undefined {
    const job = this.town.jobs.get(entity);
    const ground = job && this.groundAt(job);
    if (!ground) return undefined;
    if (job.skill === 'building') return null;
    const stand = job.tile;
    return {
      entity,
      workplace: job.workplace,
      source: { units: this.unitsAt(ground, stand), take: (units) => this.gather(ground, stand, units) },
    };
  }

  /** What `entity` is seen doing at a gathering hut ('fishing', 'foraging')
   *  and the tile it faces; null for any other job. */
  poseOf(entity: Entity): { work: string; faces: Pt | null } | null {
    const job = this.town.jobs.get(entity);
    const ground = job && this.groundAt(job);
    if (!ground || job.skill === 'building') return null;
    const [x, y] = job.tile;
    const side =
      ground.isStand(x, y) && !ground.holds(x, y) ? SIDES.find(([dx, dy]) => ground.holds(x + dx, y + dy)) : undefined;
    return { work: ground.tuning.work, faces: side ? [x + side[0], y + side[1]] : null };
  }

  restingBecause(entity: Entity): string | null | undefined {
    const b = this.town.world.getComponent(entity, Building);
    const ground = b && this.groundOf(b.typeId);
    if (!ground) return undefined;
    if (this.workGrounds().get(entity)?.length !== 0) return null;
    return ground.tuning.seasonShare[this.town.clock.season] === 0
      ? 'nothing to gather until spring'
      : `${ground.tuning.ground} worked out: waiting for it to recover`;
  }

  /** The huts' fish and wild food are booked in kg, like all food; a camp
   *  chore's show of one is no catch. */
  booked(typeId: string, quantity: number, source: Entity): number | undefined {
    const isCatch = source !== this.town.townStockpile && Object.values(this.grounds).some((g) => g.good === typeId);
    return isCatch ? quantity * itemType(typeId).weightKg : undefined;
  }

  /** Posts where a hut the town lacks could stand. The search can take
   *  milliseconds and the inspector reads the board too, so it waits until the
   *  council asks. */
  board(): Partial<TownBoardKnowledge> {
    const found = new Map<string, { x: number; y: number } | null>();
    return {
      gatheringSite: (hut) => {
        if (!found.has(hut)) found.set(hut, this.siteOf(hut));
        return found.get(hut)!;
      },
    };
  }

  private siteOf(hut: string): { x: number; y: number } | null {
    const ground = this.groundOf(hut);
    if (!ground) return null;
    for (const [, b] of this.town.world.query(Building))
      if (b.typeId === hut && b.state !== 'ruin' && b.state !== 'abandoned') return null;
    const site = this.siteFor(hut, ground, this.builtOn());
    return site && { x: site[0], y: site[1] };
  }

  /** The free tile nearest the camp on foot that borders this kind of ground,
   *  with enough of it in reach. Ground that outlasts the loggers comes first. */
  private siteFor(hut: string, ground: Ground, taken: ReadonlySet<number>): Pt | null {
    const { grid } = this;
    const camp: Pt = [this.town.camp.x, this.town.camp.y];
    const { footprint } = buildingType(hut);
    const isFree = buildableGround(this.map, taken, this.town.state.roadTiles);
    const near = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (taken.has(tileKey(x + dx, y + dy))) return true;
      return false;
    };
    for (const isGround of new Set([ground.isLasting, ground.isStand])) {
      for (const [x, y] of walkOut(grid, camp, tuning.siteReach)) {
        if (isGround(x, y) || !SIDES.some(([dx, dy]) => isGround(x + dx, y + dy))) continue;
        if (near(x, y) || !footprintFits({ x, y, footprint }, isFree)) continue;
        let stands = 0;
        for (const [sx, sy] of walkOut(grid, [x, y], tuning.groundReach)) {
          if (isGround(sx, sy) && !taken.has(tileKey(sx, sy)) && ++stands === tuning.minStands) return [x, y];
        }
      }
    }
    return null;
  }

  /** Tiles under buildings, ordered ones too, and the camp (tileKey). */
  private builtOn(): ReadonlySet<number> {
    return takenTiles(this.town.world, this.town.campPlan);
  }

  private groundOf(typeId: string): Ground | undefined {
    return Object.hasOwn(this.grounds, typeId) ? this.grounds[typeId] : undefined;
  }

  private groundAt(job: Job): Ground | undefined {
    const typeId = this.town.world.getComponent(job.workplace, Building)?.typeId;
    return typeId === undefined ? undefined : this.groundOf(typeId);
  }

  /** The tiles a worker on `stand` draws on. */
  private castFrom(ground: Ground, [sx, sy]: Readonly<Pt>): number[] {
    const { castReach } = ground.tuning;
    const out: number[] = [];
    for (let y = sy - castReach; y <= sy + castReach; y++) {
      for (let x = sx - castReach; x <= sx + castReach; x++) {
        if (this.grid.inBounds(x, y) && ground.holds(x, y)) out.push(this.grid.idx(x, y));
      }
    }
    return out;
  }

  /** Whole fish, or baskets, the ground round `stand` gives for one load. */
  private unitsAt(ground: Ground, stand: Readonly<Pt>): number {
    const cast = this.castFrom(ground, stand);
    if (cast.length === 0) return 0;
    const full = cast.reduce((sum, i) => sum + ground.stock.shareAt(i), 0);
    const { unitsPerLoad, seasonShare, kgPerTile } = ground.tuning;
    const { season, year } = this.town.clock;
    const offered = unitsPerLoad * (full / cast.length) * seasonShare[season] * (ground.yearShare?.(year) ?? 1);
    return Math.floor(Math.min(offered, (full * kgPerTile) / itemType(ground.good).weightKg));
  }

  /** Take `units` out of the ground round `stand`, most where there is most. */
  private gather(ground: Ground, stand: Readonly<Pt>, units: number): void {
    const cast = this.castFrom(ground, stand).map((i) => [i, ground.stock.shareAt(i)] as const);
    const full = cast.reduce((sum, [, share]) => sum + share, 0);
    const kg = units * itemType(ground.good).weightKg;
    this.brought[ground.good] = (this.brought[ground.good] ?? 0) + kg;
    for (const [i, share] of cast) ground.stock.take(i, ((kg / ground.tuning.kgPerTile) * share) / full);
  }

  readonly saved: SavedPart = {
    key: NAME,
    take: (): SavedGathering => ({
      picked: this.greens.getState(),
      brought: { ...this.brought },
      resting: [...this.resting],
    }),
    read: (saved) => {
      const { picked, brought, resting } =
        saved === undefined ? { picked: [], brought: {}, resting: [] } : this.check(saved);
      return () => {
        this.greens.restore(picked);
        this.resting = new Set(resting);
        for (const good of Object.keys(this.brought)) delete this.brought[good];
        Object.assign(this.brought, brought);
      };
    },
  };

  /** A checked copy of a save's part. */
  private check(saved: unknown): SavedGathering {
    const fail = (what: string): never => {
      throw new RangeError(`settlement.setState: gathering ${what}`);
    };
    const { picked, brought, resting } = (saved ?? fail('must be an object')) as Record<string, unknown>;
    const tile = (i: unknown, what: string): number =>
      Number.isInteger(i) && (i as number) >= 0 && (i as number) < this.map.tiles.length
        ? (i as number)
        : fail(`${what} is off the map`);
    if (!Array.isArray(picked)) return fail('picked must be a list');
    if (!Array.isArray(resting)) return fail('resting must be a list');
    if (typeof brought !== 'object' || brought === null) return fail('brought must be an object');
    const goods = new Set(Object.values(this.grounds).map((g) => g.good));
    return {
      picked: Array.from(picked as unknown[], (raw): [number, number] => {
        const [i, share] = Array.isArray(raw) ? (raw as unknown[]) : fail('picked tile must be a pair');
        if (typeof share !== 'number' || !(share > 0 && share <= 1)) fail('picked share must be above 0 and at most 1');
        return [tile(i, 'picked tile'), share as number];
      }),
      resting: Array.from(resting as unknown[], (i) => tile(i, 'resting hut')),
      brought: Object.fromEntries(
        Object.entries(brought).map(([good, kg]: [string, unknown]) => {
          if (!goods.has(good) || typeof kg !== 'number' || !Number.isFinite(kg) || kg < 0)
            fail('brought must be kilograms by good');
          return [good, kg as number];
        }),
      ),
    };
  }
}

registerTownSystem({
  name: NAME,
  // Before the job round, which asks it where everyone stands.
  order: TICK_ORDER.jobs - 10,
  create: (town, { waters } = {}) => {
    const { map, moveGrid, forest } = town;
    return map && moveGrid && forest && waters ? new Gathering(town, map, moveGrid, forest, waters) : null;
  },
});

/** The gathering of a running town; undefined in one founded without its
 *  land's fish and forest. */
export function gatheringOf(town: Town): Gathering | undefined {
  return town.systems.find(Gathering);
}
