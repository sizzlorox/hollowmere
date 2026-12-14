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
import { assignHomeTiles } from '../../src/sim/jobs.js';
import { init, tick, fastForward } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';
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
  for (const f of buildingType(typeId).footprint) best = Math.min(best, Math.max(Math.abs(x + f.dx - tile[0]), Math.abs(y + f.dy - tile[1])));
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
      const rs = renderState();
      const entities = buildEntities(rs, 'Summer');
      for (const e of entities) {
        if (e.kind !== 'villager') continue;
        const before = prev.get(e.id);
        const anim = entityAnimation({ ...e, prevTx: before?.x ?? e.tx, prevTy: before?.y ?? e.ty });
        if (!NOT_WORK.has(anim)) workAnimations.add(anim);
      }
      for (const v of rs.villagers) {
        const start = startTile.get(v.id);
        if (start && !v.dead) farthest.set(v.id, Math.max(farthest.get(v.id) ?? 0, Math.max(Math.abs(v.x - start[0]), Math.abs(v.y - start[1]))));
      }
      const watched = view.world.getComponent(view.entityOf(WATCHED)!, Villager)!;
      if (watched.inventory.length > 0) watchedCarried++;

      // 02:00: everyone is asleep. Where?
      if ((START_TICK + t) % TICKS_PER_DAY === 2 * 60) {
        nightSamples++;
        // Home index tents + k is the k-th housing building in entity order.
        const houses: { typeId: string; state: string; x: number; y: number }[] = [];
        for (const [, b, pos] of view.world.query(Building, Position)) {
          if (buildingType(b.typeId).category === 'housing') houses.push({ typeId: b.typeId, state: b.state, x: pos.x, y: pos.y });
        }
        for (const [, v, pos] of view.world.query(Villager, Position)) {
          if (v.dead) continue;
          if (onCampSpot(pos.x, pos.y)) campSleepers++;
          const house = v.home === null ? undefined : houses[v.home - simData.settlement.startingHouses];
          if (house && house.state === 'active') {
            housedSleepers++;
            if (distanceToFootprint(house.typeId, house.x, house.y, [pos.x, pos.y]) === 1) housedSleepersAtHouse++;
          }
        }
      }
      // 06:30: night ended at 06:00 (scorer NIGHT_END); who still sleeps?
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
    expect(campSleepers / nightSamples).toBeLessThanOrEqual(startTile.size - housedSleepers / nightSamples);
  });
});
