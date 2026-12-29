/**
 * Seen in the watched app sequences (app-day495-work-running,
 * app-follow-selected, seed 42 at 3x): most villagers stood round the tents
 * and stockpile, and the inspector read 'Home: woodenHouse #0' although every
 * villager slept by the camp fire. `Villager.home` was spread over the houses
 * (settlement rebalanceHomes) but `homeTile`, where a villager walks to sleep
 * and idle, stayed the camp spot it arrived on: nobody ever used a house.
 *
 * assignHomeTiles gives every villager the tile of the home it has: beside
 * its house once the house stands, its camp spot while it lives in a tent (or
 * the house it was given is still a building site).
 *
 * Then, as the watched frames see it (seed 42 from day 495 10:00, 30 s at 3x
 * = 5400 game minutes, every tick a frame): most adults walk 3+ tiles, at
 * least two different work animations show, the watched villager carries a
 * load, and at night villagers given a house sleep there, not at the camp.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { Position } from '../../src/sim/position.js';
import { Building, buildingType, type BuildingState } from '../../src/sim/building.js';
import { Villager } from '../../src/sim/villager.js';
import { MindComponent } from '../../src/sim/mind.js';
import { assignHomeTiles, assignJobs } from '../../src/sim/jobs.js';
import { CAMP_CHORE_MIN_DISTANCE, campChoreSites } from '../../src/sim/camp.js';
import { gatheringOf } from '../../src/sim/systems/gathering.js';
import { init, tick, fastForward } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';
import { villagerAgent } from '../../src/worker/agent-detail.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { entityAnimation } from '../../src/renderer/art.js';
import simData from '../../data/sim.json';

type Pt = [number, number];
const TENTS = 3;
const SPOTS: Pt[] = [
  [0, 0],
  [1, 0],
  [2, 0],
];
const open = (): boolean => true;

function addVillager(world: World, home: number | null): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x: 50, y: 50 });
  world.addComponent(e, Villager, {
    name: 'Test',
    sex: 'male',
    ageYears: 30,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
    weightLimitKg: 40,
    home,
    homeTile: [50, 50],
    workplace: null,
  });
  return e;
}

function addBuilding(world: World, typeId: string, x: number, y: number, state: BuildingState): number {
  const e = world.createEntity();
  world.addComponent(e, Position, { x, y });
  world.addComponent(e, Building, { typeId }).state = state;
  return e;
}

/** Chebyshev distance from `tile` to the nearest footprint tile of a building at (x, y). */
function distanceToFootprint(typeId: string, x: number, y: number, tile: readonly number[]): number {
  let best = Infinity;
  for (const f of buildingType(typeId).footprint)
    best = Math.min(best, Math.max(Math.abs(x + f.dx - tile[0]), Math.abs(y + f.dy - tile[1])));
  return best;
}

describe('assignHomeTiles: villagers sleep where their home is', () => {
  it('a villager given a standing house sleeps beside it, not under it', () => {
    const world = new World();
    addBuilding(world, 'woodenHouse', 10, 10, 'active');
    const v = addVillager(world, TENTS); // the first house after the tents
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, open);
    const tile = world.getComponent(v, Villager)!.homeTile;
    expect(distanceToFootprint('woodenHouse', 10, 10, tile)).toBe(1);
  });

  it('houses are matched to home indices in order, skipping non-housing buildings', () => {
    const world = new World();
    addBuilding(world, 'woodenHouse', 10, 10, 'active');
    addBuilding(world, 'woodcutter', 20, 20, 'active');
    addBuilding(world, 'woodenHouse', 30, 30, 'active');
    const v = addVillager(world, TENTS + 1);
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, open);
    expect(distanceToFootprint('woodenHouse', 30, 30, world.getComponent(v, Villager)!.homeTile)).toBe(1);
  });

  it('a house still being built is no home yet: its villager keeps a camp spot', () => {
    const world = new World();
    addBuilding(world, 'woodenHouse', 10, 10, 'under construction');
    const v = addVillager(world, TENTS);
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, open);
    expect(SPOTS).toContainEqual(world.getComponent(v, Villager)!.homeTile);
  });

  it('tent dwellers take the camp spots in entity order, one each', () => {
    const world = new World();
    const a = addVillager(world, 0);
    const b = addVillager(world, 1);
    const c = addVillager(world, null);
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, open);
    expect([a, b, c].map((e) => world.getComponent(e, Villager)!.homeTile)).toEqual(SPOTS);
  });

  it('housemates sleep on different tiles round the house', () => {
    const world = new World();
    addBuilding(world, 'woodenHouse', 10, 10, 'active');
    const mates = [addVillager(world, TENTS), addVillager(world, TENTS), addVillager(world, TENTS)];
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, open);
    const tiles = new Set(mates.map((e) => world.getComponent(e, Villager)!.homeTile.join(',')));
    expect(tiles.size).toBe(3);
  });

  it('a house tile that cannot be walked on is not a sleeping place', () => {
    const world = new World();
    addBuilding(world, 'woodenHouse', 10, 10, 'active');
    const v = addVillager(world, TENTS);
    const southRow = new Set<string>();
    for (const f of buildingType('woodenHouse').footprint) southRow.add(String(10 + f.dy + 1));
    assignHomeTiles(world, { tents: TENTS, spots: SPOTS }, (_x, y) => !southRow.has(String(y)));
    const tile = world.getComponent(v, Villager)!.homeTile;
    expect(southRow.has(String(tile[1]))).toBe(false);
    expect(distanceToFootprint('woodenHouse', 10, 10, tile)).toBe(1);
  });
});

const SEED = 42;
/** The workshop watch's town: one whose fields and dairy both have hands, so
 *  the watch sees a farmer and a dairy hand with other trades beside them.
 *  Every change to what the council orders moves that date (fields take their
 *  farmers first, jobs.ts tendedFields). Seed 9 has both, and nobody changing
 *  trades in the watch, from day 95 to 99; an earlier date saves simulating the
 *  days between in test-fast's 600 s. */
const WORKSHOP_SEED = 9;
const WORKSHOP_DAY = 95;
/** The watched step's date: day 495, 10:00 (wololo.config.json app-day495-work-running). */
const START_TICK = 495 * TICKS_PER_DAY + 10 * 60;
/** 30 real seconds at 3x: 3 x 60 game minutes per second (src/worker/pacing.ts). */
const WINDOW_TICKS = 30 * 3 * 60;
/** The villager the watched step selects (select=villager:0). */
const WATCHED = 0;
const ADULT_YEARS: number = simData.lifecycle.childMaxYears;
const NOT_WORK = new Set(['idle', 'walk', 'carry', 'sleep']);

describe(`seed ${SEED} from day 495 10:00, 30 s at 3x: villagers go to work, work and carry`, () => {
  const startTile = new Map<number, Pt>();
  const farthest = new Map<number, number>();
  const workAnimations = new Set<string>();
  let watchedCarried = 0;
  let sleepers = 0;
  let housedSleepers = 0;
  let housedSleepersAtHouse = 0;
  let campSleepers = 0;
  let nightSamples = 0;
  let morningSamples = 0;
  let lateSleepers = 0;

  beforeAll(() => {
    init(SEED);
    fastForward(START_TICK);
    const view = ww.settlement!.agentView();
    let prev = new Map(renderState().villagers.map((v) => [v.id, v] as const));
    for (const v of prev.values()) if (!v.dead && v.ageYears >= ADULT_YEARS) startTile.set(v.id, [v.x, v.y]);
    const spots = ww.settlement!.getCampLayout()!.spots;
    const onCampSpot = (x: number, y: number): boolean => spots.some((s) => s.x === x && s.y === y);

    for (let t = 1; t <= WINDOW_TICKS; t++) {
      tick();
      // Only villagers are read: no trees, or each of the 5400 frames builds thousands.
      const rs = renderState({ trees: false });
      const entities = buildEntities(rs, 'Summer', []);
      for (const e of entities) {
        if (e.kind !== 'villager') continue;
        const before = prev.get(e.id);
        const anim = entityAnimation({ ...e, prevTx: before?.x ?? e.tx, prevTy: before?.y ?? e.ty });
        if (!NOT_WORK.has(anim)) workAnimations.add(anim);
      }
      for (const v of rs.villagers) {
        const start = startTile.get(v.id);
        if (start && !v.dead)
          farthest.set(
            v.id,
            Math.max(farthest.get(v.id) ?? 0, Math.max(Math.abs(v.x - start[0]), Math.abs(v.y - start[1]))),
          );
      }
      const watched = view.world.getComponent(view.entityOf(WATCHED)!, Villager)!;
      if (watched.inventory.length > 0) watchedCarried++;

      // 02:00: everyone is asleep. Where?
      if ((START_TICK + t) % TICKS_PER_DAY === 2 * 60) {
        nightSamples++;
        // Home index tents + k is the k-th housing building in entity order.
        const houses: { typeId: string; state: string; x: number; y: number }[] = [];
        for (const [, b, pos] of view.world.query(Building, Position)) {
          if (buildingType(b.typeId).category === 'housing')
            houses.push({ typeId: b.typeId, state: b.state, x: pos.x, y: pos.y });
        }
        for (const [, v, pos] of view.world.query(Villager, Position)) {
          if (v.dead) continue;
          sleepers++; // the children too
          if (onCampSpot(pos.x, pos.y)) campSleepers++;
          const house = v.home === null ? undefined : houses[v.home - simData.settlement.startingHouses];
          if (house && house.state === 'active') {
            housedSleepers++;
            if (distanceToFootprint(house.typeId, house.x, house.y, [pos.x, pos.y]) === 1) housedSleepersAtHouse++;
          }
        }
      }
      // 06:30: the summer night is over by 05:00 (climate.ts dayHours); who still sleeps?
      if ((START_TICK + t) % TICKS_PER_DAY === 6 * 60 + 30) {
        for (const [, v, mind] of view.world.query(Villager, MindComponent)) {
          if (v.dead) continue;
          morningSamples++;
          if (mind.currentGoalId === 'sleep') lateSleepers++;
        }
      }
      prev = new Map(rs.villagers.map((v) => [v.id, v] as const));
    }
  }, 300_000);

  it('there are adults to watch (not vacuous)', () => {
    expect(startTile.size).toBeGreaterThanOrEqual(6);
  });

  it('at least half the adults walk 3+ tiles from where they stood', () => {
    const walkers = [...farthest.values()].filter((d) => d >= 3).length;
    expect(walkers, JSON.stringify([...farthest])).toBeGreaterThanOrEqual(Math.ceil(startTile.size / 2));
  });

  it('at least two different work animations show', () => {
    expect([...workAnimations].length, [...workAnimations].join(',')).toBeGreaterThanOrEqual(2);
  });

  it('the watched villager carries goods at least once (inspector Carrying)', () => {
    expect(watchedCarried).toBeGreaterThan(0);
  });

  it('villagers wake at dawn: nobody still sleeps half an hour after night ends', () => {
    expect(morningSamples).toBeGreaterThan(0);
    expect(lateSleepers, `${lateSleepers}/${morningSamples} asleep at 06:30`).toBe(0);
  });

  it('at night villagers given a house sleep at it, not at the camp', () => {
    expect(nightSamples).toBeGreaterThan(0);
    expect(housedSleepers).toBeGreaterThan(0);
    expect(housedSleepersAtHouse / housedSleepers).toBeGreaterThanOrEqual(0.75);
    // Only the tent dwellers sleep by the fire, not the whole town.
    expect(campSleepers).toBeLessThanOrEqual(sleepers - housedSleepers);
  });
});

/**
 * Seen in app.png (Y1 M1 day 1) and the watched 1x frames: all 8 settlers
 * stood in one clump at the tents all day. Day 1 posts two building sites,
 * one builder each, so six settlers had no job and took leisure by the fire.
 *
 * While the camp stands, a settler with no job takes a camp chore: chopping
 * at the treeline groves or gathering in the meadow, each at its own site
 * out past the clearing, spread round the camp.
 */
const chebyshev = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

describe('campChoreSites: where settlers without a job go to chop and gather', () => {
  const origin = { x: 50, y: 50 };
  // A ring of grove 9..11 tiles out (Chebyshev), meadow elsewhere.
  const grove = (x: number, y: number): boolean => {
    const d = chebyshev(origin, { x, y });
    return d >= 9 && d <= 11;
  };

  it('gives distinct sites past the clearing, chop sites in the groves and some gathering', () => {
    const sites = campChoreSites(origin, { count: 8, campable: open, grove });
    expect(sites).toHaveLength(8);
    expect(new Set(sites.map((s) => `${s.x},${s.y}`)).size).toBe(8);
    for (const s of sites) expect(chebyshev(origin, s), JSON.stringify(s)).toBeGreaterThan(CAMP_CHORE_MIN_DISTANCE - 1);
    expect(CAMP_CHORE_MIN_DISTANCE).toBeGreaterThan(6);
    const chop = sites.filter((s) => s.chore === 'chop');
    const gather = sites.filter((s) => s.chore === 'gather');
    expect(chop.length).toBeGreaterThanOrEqual(2);
    expect(gather.length).toBeGreaterThanOrEqual(2);
    for (const s of chop) expect(grove(s.x, s.y), JSON.stringify(s)).toBe(true);
    for (const s of gather) expect(grove(s.x, s.y), JSON.stringify(s)).toBe(false);
  });

  it('spreads the sites round the camp, not to one side', () => {
    const sites = campChoreSites(origin, { count: 8, campable: open, grove });
    const octant = (s: { x: number; y: number }): number =>
      Math.round((Math.atan2(s.y - origin.y, s.x - origin.x) / (2 * Math.PI)) * 8 + 8) % 8;
    expect(new Set(sites.map(octant)).size).toBeGreaterThanOrEqual(6);
  });

  it('keeps off land it cannot use: every site is campable, water to the east is skipped', () => {
    const land = (x: number): boolean => x <= origin.x + 2;
    const sites = campChoreSites(origin, { count: 6, campable: (x) => land(x), grove });
    expect(sites.length).toBeGreaterThan(0);
    for (const s of sites) expect(land(s.x), JSON.stringify(s)).toBe(true);
  });
});

describe('assignJobs: a settler with no job takes a camp chore', () => {
  const sites = [
    { x: 70, y: 50, chore: 'chop' as const },
    { x: 30, y: 50, chore: 'gather' as const },
    { x: 50, y: 70, chore: 'chop' as const },
  ];

  function camp(): { world: World; yard: number; adults: number[]; child: number } {
    const world = new World();
    addBuilding(world, 'woodenHouse', 54, 50, 'planned');
    const yard = world.createEntity();
    world.addComponent(yard, Position, { x: 50, y: 52 });
    const adults = [addVillager(world, 0), addVillager(world, 0), addVillager(world, 1)];
    const child = addVillager(world, 1);
    world.getComponent(child, Villager)!.ageYears = 5;
    return { world, yard, adults, child };
  }

  it('without chores the jobless stay jobless (the day-1 clump)', () => {
    const { world, adults } = camp();
    const jobs = assignJobs(world, open);
    expect(adults.filter((e) => jobs.has(e))).toHaveLength(1);
  });

  it('with chores the builder builds, the other adults each take a different chore site, the child none', () => {
    const { world, yard, adults, child } = camp();
    const jobs = assignJobs(world, open, { workplace: yard, sites });
    expect(adults.every((e) => jobs.has(e))).toBe(true);
    expect(jobs.has(child)).toBe(false);
    const chores = adults.map((e) => jobs.get(e)!).filter((j) => j.workplace === yard);
    expect(chores).toHaveLength(2);
    expect(new Set(chores.map((j) => j.tile.join(','))).size).toBe(2);
    for (const j of chores) {
      const site = sites.find((s) => s.x === j.tile[0] && s.y === j.tile[1])!;
      expect(site).toBeDefined();
      expect(j.skill).toBe(site.chore === 'chop' ? 'woodcutting' : 'farming');
      // What the worker carries to the stockpile (haul.ts work loads).
      expect(j.good).toBe(site.chore === 'chop' ? 'log' : 'wildFood');
    }
    for (const e of adults) expect(world.getComponent(e, Villager)!.workplace).toBe(jobs.get(e)!.workplace);
  });

  it('skips a chore site under a building or on ground it cannot walk', () => {
    const { world, yard } = camp();
    addBuilding(world, 'woodenHouse', 70, 50, 'active');
    const jobs = assignJobs(world, (x, y) => !(x === 30 && y === 50), { workplace: yard, sites });
    const tiles = [...jobs.values()].filter((j) => j.workplace === yard).map((j) => j.tile.join(','));
    expect(tiles).toEqual(['50,70']);
  });
});

/**
 * Seen in app-day495-work-t5s/t30s (seed 42, Y2 M5): Alden, 'Work: dairy',
 * stood on the road tile off the dairy's corner, beside it rather than at
 * it. The front row of a workshop's ring started at its corner, so the first
 * worker of every workshop took a tile that only touches it diagonally.
 *
 * A worker stands where it shares a side with its workshop (at the door or
 * the wall), and only takes a corner when every side tile is taken.
 */
/** True when `tile` shares a side with a footprint tile of a building at (x, y). */
function sharesSide(typeId: string, x: number, y: number, tile: readonly number[]): boolean {
  return buildingType(typeId).footprint.some((f) => Math.abs(x + f.dx - tile[0]) + Math.abs(y + f.dy - tile[1]) === 1);
}

describe('assignJobs: workers stand at their workshop, not off its corner', () => {
  it('both workers of a 2x2 dairy share a side with it', () => {
    const world = new World();
    addBuilding(world, 'dairy', 10, 10, 'active');
    const workers = [addVillager(world, null), addVillager(world, null)];
    const jobs = assignJobs(world, open);
    for (const e of workers) {
      const tile = jobs.get(e)!.tile;
      expect(sharesSide('dairy', 10, 10, tile), JSON.stringify(tile)).toBe(true);
    }
  });

  it('the front (south) row still comes first', () => {
    const world = new World();
    addBuilding(world, 'dairy', 10, 10, 'active');
    const e = addVillager(world, null);
    const maxY = Math.max(...buildingType('dairy').footprint.map((f) => 10 + f.dy));
    expect(assignJobs(world, open).get(e)!.tile[1]).toBe(maxY + 1);
  });

  it('a corner is used only when the side tiles are taken or unwalkable', () => {
    const world = new World();
    addBuilding(world, 'hunterLodge', 10, 10, 'active'); // 1x1: four sides
    const workers = [addVillager(world, null), addVillager(world, null)];
    // Only (11, 11), a corner, and the south side (10, 11) can be walked.
    const jobs = assignJobs(world, (x, y) => (x === 11 && y === 11) || (x === 10 && y === 11));
    const tiles = workers.map((e) => jobs.get(e)!.tile.join(','));
    expect(tiles).toEqual(['10,11', '11,11']);
  });
});

/**
 * The watched sequence on the sim feed (seed 42 from day 495 10:00, 30 s at
 * 3x, every tick): every worker of a workshop is either moving (to work, to
 * the yard with a load, back), or drawn working on a tile at its workshop,
 * and that work comes out as loads of the workshop's own product.
 */
describe(`seed ${WORKSHOP_SEED} from day ${WORKSHOP_DAY} 10:00, 30 s at 3x: workshop workers work at their workshop`, () => {
  const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
  /** What a workshop makes while it cannot make its product (no tree to fell). */
  const MEANWHILE: Readonly<Record<string, string>> = simData.workLoads.meanwhile;
  /** Ticks a worker may stand still, away from work and empty-handed (a
   *  wait behind someone on the path), before it counts as idling at the door. */
  const MAX_STALL_TICKS = 10;
  interface Seen {
    typeId: string;
    workFrames: number;
    workFramesAway: number;
    workFramesOffCorner: number;
    loads: number;
    stall: number;
    longestStall: number;
    tiles: Set<string>;
    /** Working frames right after a working frame: progress rose on each? */
    progressSteps: number;
    progressStalled: number;
    /** Working frames with no progress on the feed, or progress off work. */
    progressMissing: number;
    /** Loads that set off straight from work, and those of them that left
     *  before progress had reached its last step. */
    loadsFromWork: number;
    loadsEarly: number;
    lastProgress: number | undefined;
  }
  const seen = new Map<number, Seen>();
  const LAST_STEP = 1 - 1 / simData.workLoads.ticksPerLoad;

  beforeAll(() => {
    init(WORKSHOP_SEED);
    fastForward(WORKSHOP_DAY * TICKS_PER_DAY + 10 * 60);
    const view = ww.settlement!.agentView();
    const last = new Map<number, string>();
    const wasCarrying = new Map<number, boolean>();
    for (let t = 1; t <= WINDOW_TICKS; t++) {
      tick();
      const feed = new Map(renderState({ trees: false }).villagers.map((v) => [v.id, v] as const));
      for (const [entity, v, mind] of view.world.query(Villager, MindComponent)) {
        if (v.dead || v.workplace === null || mind.currentGoalId !== 'work') {
          // Away on a break: its next working frame does not follow this one.
          const away = seen.get(entity);
          if (away) away.lastProgress = undefined;
          continue;
        }
        const b = view.world.getComponent(v.workplace, Building);
        const at = view.world.getComponent(v.workplace, Position);
        if (!b || !at || PRODUCTS[b.typeId] === undefined) continue;
        const drawn = feed.get(view.genealogyOf(entity)!)!;
        let s = seen.get(entity);
        if (!s) {
          s = {
            typeId: b.typeId,
            workFrames: 0,
            workFramesAway: 0,
            workFramesOffCorner: 0,
            loads: 0,
            stall: 0,
            longestStall: 0,
            tiles: new Set(),
            progressSteps: 0,
            progressStalled: 0,
            progressMissing: 0,
            loadsFromWork: 0,
            loadsEarly: 0,
            lastProgress: undefined,
          };
          seen.set(entity, s);
        }
        const tile = [drawn.x, drawn.y];
        // A woodcutter with a tree to fell works beside that tree, a fisher or
        // forager on its own stretch of bank or meadow, any other at its workshop.
        const tree = ww.settlement!.treeBeingFelled(entity);
        const stand = gatheringOf(ww.settlement!)!.poseOf(entity) && ww.settlement!.jobs.get(entity)!.tile;
        const touching = stand
          ? tile.join() === stand.join()
          : tree
            ? Math.abs(tree[0] - drawn.x) + Math.abs(tree[1] - drawn.y) === 1
            : distanceToFootprint(b.typeId, at.x, at.y, tile) === 1;
        if (drawn.action === 'work at job') {
          s.workFrames++;
          if (!touching) s.workFramesAway++;
          else if (!stand && !tree && !sharesSide(b.typeId, at.x, at.y, tile)) s.workFramesOffCorner++;
        }
        const working = drawn.action === 'work at job';
        if (working !== (drawn.workProgress !== undefined)) s.progressMissing++;
        if (working && drawn.workProgress !== undefined && s.lastProgress !== undefined) {
          s.progressSteps++;
          if (drawn.workProgress <= s.lastProgress) s.progressStalled++;
        }
        if (
          drawn.carrying &&
          !wasCarrying.get(entity) &&
          (drawn.carry === PRODUCTS[b.typeId] || drawn.carry === MEANWHILE[b.typeId])
        ) {
          s.loads++;
          // A load straight from work (not another haul, such as a
          // woodcutter's daily log run while idle) must come at full progress.
          if (s.lastProgress !== undefined) {
            s.loadsFromWork++;
            if (s.lastProgress < LAST_STEP) s.loadsEarly++;
          }
        }
        s.lastProgress = working ? drawn.workProgress : undefined;
        wasCarrying.set(entity, drawn.carrying === true);
        const key = tile.join(',');
        const moved = last.get(entity) !== key;
        last.set(entity, key);
        s.tiles.add(key);
        const busy = moved || drawn.carrying === true || (drawn.action === 'work at job' && touching);
        s.stall = busy ? 0 : s.stall + 1;
        s.longestStall = Math.max(s.longestStall, s.stall);
      }
    }
  }, 300_000);

  const report = (): string => JSON.stringify([...seen.values()].map((s) => ({ ...s, tiles: s.tiles.size })));

  it('there are workshop workers to watch, the dairy and a field among them (not vacuous)', () => {
    expect(seen.size).toBeGreaterThanOrEqual(6);
    expect([...seen.values()].some((s) => s.typeId === 'dairy')).toBe(true);
    expect([...seen.values()].some((s) => s.typeId === 'field')).toBe(true);
  });

  it('every worker is drawn working at some point, and only on a tile at its workshop', () => {
    for (const s of seen.values()) {
      expect(s.workFrames, report()).toBeGreaterThan(0);
      expect(s.workFramesAway, report()).toBe(0);
    }
  });

  it('the feed carries work progress exactly while a worker is drawn working', () => {
    for (const s of seen.values()) expect(s.progressMissing, report()).toBe(0);
  });

  it('the work action advances progress: it rises every tick at work, and the load leaves when it is full', () => {
    for (const s of seen.values()) {
      expect(s.progressSteps, report()).toBeGreaterThan(100);
      expect(s.progressStalled, report()).toBe(0);
      expect(s.loadsFromWork, report()).toBeGreaterThanOrEqual(2);
      expect(s.loadsEarly, report()).toBe(0);
    }
  });

  it('workers work from a side of their workshop, not off its corner', () => {
    for (const s of seen.values()) expect(s.workFramesOffCorner, report()).toBe(0);
  });

  it("the work advances: every worker carries out its workshop's product, more than once", () => {
    for (const s of seen.values()) expect(s.loads, report()).toBeGreaterThanOrEqual(2);
  });

  it('nobody stands idle away from work: still, empty-handed and not working for at most a few ticks', () => {
    for (const s of seen.values()) expect(s.longestStall, report()).toBeLessThanOrEqual(MAX_STALL_TICKS);
  });

  it('every worker moves between its workshop and the yard (3+ tiles visited)', () => {
    for (const s of seen.values()) expect(s.tiles.size, report()).toBeGreaterThanOrEqual(3);
  });
});

/** 9:00 to 11:00 on day 1, every 5 minutes: the settlers woke at 06:00. Now and
 *  then one is on its way back to the camp with a load, so one look says little. */
const DAY1_LOOKS = Array.from({ length: 25 }, (_, i) => 9 * 60 + 5 * i);

describe('day 1 morning: the settlers split up to work, not one clump at the tents', () => {
  for (const seed of [42, 1, 7]) {
    it(`seed ${seed}: at least 4 settlers are more than 6 tiles from the camp fire, at different sites`, () => {
      init(seed);
      let now = 0;
      const farPerLook = DAY1_LOOKS.map((minute) => {
        for (; now < minute; now++) tick();
        const fire = ww.settlement!.getCampLayout()!.fire;
        const villagers = renderState().villagers.filter((v) => !v.dead);
        expect(villagers).toHaveLength(8);
        const far = villagers.filter((v) => chebyshev(fire, v) > 6);
        // Two on the way may pass each other; no two work on one tile.
        const atWork = far.filter((v) => v.action === 'work at job').map((v) => `${v.x},${v.y}`);
        expect(new Set(atWork).size).toBe(atWork.length);
        // The inspector names the chore, not a bare entity number.
        const work = far.map((v) => villagerAgent(v.id)?.workplace);
        expect(work, JSON.stringify(work)).toContain('camp chores');
        expect(work.some((w) => w?.startsWith('#'))).toBe(false);
        return far.length;
      });
      const spreadOut = farPerLook.filter((far) => far >= 4).length;
      expect(spreadOut, farPerLook.join()).toBeGreaterThanOrEqual(DAY1_LOOKS.length * 0.75);
    }, 120_000);
  }
});
