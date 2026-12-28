import { describe, it, expect } from 'vitest';
import {
  CAMP_CLEARANCE,
  campGround,
  campLayout,
  pitchedTents,
  spreadHomes,
  type CampTile,
} from '../../src/sim/camp.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';
import { buildEntities, CAMP_ENTITY_ID_OFFSET, type SimRenderState } from '../../src/renderer/sim-feed.js';
import { computeVisibleFrame, type DrawCommand } from '../../src/renderer/frame.js';
import { campfireEmitters } from '../../src/renderer/systems/effects.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const key = (t: CampTile): string => `${t.x},${t.y}`;
const chebyshev = (a: CampTile, b: CampTile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const everywhere = (): boolean => true;

describe('campLayout: the founders pitch a camp around a fire', () => {
  it('puts the fire on the origin, one tent per home, a stockpile, and a spot per settler', () => {
    const camp = campLayout({ x: 50, y: 40 }, { tents: 3, settlers: 8, campable: everywhere });
    expect(camp.fire).toEqual({ x: 50, y: 40 });
    expect(camp.tents).toHaveLength(3);
    expect(camp.spots).toHaveLength(8);
    const structures = [camp.fire, camp.stockpile, ...camp.tents].map(key);
    expect(new Set(structures).size).toBe(structures.length);
    // Settlers stand around the fire, each on its own tile, never inside a tent.
    expect(new Set(camp.spots.map(key)).size).toBe(8);
    for (const s of camp.spots) {
      expect(structures).not.toContain(key(s));
      expect(chebyshev(s, camp.fire)).toBeLessThanOrEqual(2);
    }
    for (const t of [...camp.tents, camp.stockpile]) expect(chebyshev(t, camp.fire)).toBeLessThanOrEqual(3);
  });

  it('only uses campable tiles (no tent or settler in the river)', () => {
    // A river along x = 51 and everything with y < 40 is water.
    const campable = (x: number, y: number): boolean => x !== 51 && y >= 40;
    const camp = campLayout({ x: 50, y: 40 }, { tents: 3, settlers: 8, campable });
    for (const t of [camp.stockpile, ...camp.tents, ...camp.spots]) expect(campable(t.x, t.y)).toBe(true);
    expect(new Set(camp.spots.map(key)).size).toBe(8);
  });

  it('keeps building ground clear around the fire and over every camp tile', () => {
    // Water to the west pushes some of the camp beyond the clearance square.
    const campable = (x: number): boolean => x >= 49;
    const camp = campLayout({ x: 50, y: 40 }, { tents: 3, settlers: 8, campable });
    const ground = campGround(camp);
    const set = new Set(ground.map(key));
    expect(set.size).toBe(ground.length);
    for (let dy = -CAMP_CLEARANCE; dy <= CAMP_CLEARANCE; dy++) {
      for (let dx = -CAMP_CLEARANCE; dx <= CAMP_CLEARANCE; dx++) expect(set.has(`${50 + dx},${40 + dy}`)).toBe(true);
    }
    for (const t of [camp.stockpile, ...camp.tents, ...camp.spots]) expect(set.has(key(t))).toBe(true);
    expect(set.has(`${50 + CAMP_CLEARANCE + 1},40`)).toBe(false);
  });

  it('is a pure function of its inputs', () => {
    const a = campLayout({ x: 9, y: 9 }, { tents: 3, settlers: 8, campable: (x) => x % 3 !== 0 });
    const b = campLayout({ x: 9, y: 9 }, { tents: 3, settlers: 8, campable: (x) => x % 3 !== 0 });
    expect(a).toEqual(b);
  });

  it('shares spots when the land is too small for one each, rather than failing', () => {
    const land = new Set(['5,5', '6,5']);
    const camp = campLayout({ x: 5, y: 5 }, { tents: 3, settlers: 8, campable: (x, y) => land.has(`${x},${y}`) });
    expect(camp.spots).toHaveLength(8);
    for (const s of camp.spots) expect(land.has(key(s))).toBe(true);
  });
});

describe('Y1 M1 seed 42: the camp and all settlers are in the render state, on screen together', () => {
  it('streams the camp and all 8 settlers at tick 0 and keeps idle settlers at camp through day 2', () => {
    init(42);
    const settlement = ww.settlement!;
    const camp = settlement.getCampLayout();
    expect(camp).not.toBeNull();

    const check = (label: string): void => {
      const state = renderState();
      // The camp is streamed: fire, a tent per founding home still lived in
      // (all three at tick 0; the first house empties one), the stockpile.
      const now = settlement.getCampLayout()!;
      expect(state.camp, label).toEqual({
        fire: now.fire,
        fireState: 'lit',
        tents: now.tents,
        stockpile: now.stockpile,
      });
      expect(now.tents.length, label).toBeGreaterThan(0);
      // Every living settler is streamed and is drawn as an entity, next to
      // tent and stockpile building entities the renderer draws with art.
      const alive = state.villagers.filter((v) => !v.dead);
      expect(alive, label).toHaveLength(8);
      const entities = buildEntities(state, 'spring');
      const drawnVillagers = entities.filter((e) => e.kind === 'villager');
      expect(drawnVillagers.map((e) => e.id).sort(), label).toEqual(alive.map((v) => v.id).sort());
      const drawnCamp = entities.filter(
        (e) => e.kind === 'building' && (e.buildingType === 'tent' || e.buildingType === 'stockpileYard'),
      );
      expect(
        drawnCamp.filter((e) => e.buildingType === 'tent'),
        label,
      ).toHaveLength(now.tents.length);
      expect(
        drawnCamp.filter((e) => e.buildingType === 'stockpileYard'),
        label,
      ).toHaveLength(1);
      // No council building is put up on the camp ground, nor does its
      // footprint reach a tent, the fire or a settler's spot.
      const campTiles = new Set([camp!.fire, camp!.stockpile, ...camp!.tents, ...camp!.spots].map(key));
      for (const b of state.buildings) {
        expect(chebyshev(b, camp!.fire), `${label}: ${b.typeId} at ${b.x},${b.y}`).toBeGreaterThan(CAMP_CLEARANCE);
        for (const f of b.footprint) {
          expect(campTiles.has(key({ x: b.x + f.dx, y: b.y + f.dy })), `${label}: ${b.typeId} on the camp`).toBe(false);
        }
      }
      // Nobody is hidden under a building: a settler not working there stands
      // off every building tile, and all of them are within view of the camp.
      const buildingTiles = new Set(
        state.buildings.flatMap((b) => b.footprint.map((f) => `${b.x + f.dx},${b.y + f.dy}`)),
      );
      for (const v of alive) {
        expect(chebyshev(v, camp!.fire), `${label}: ${v.name} at ${v.x},${v.y}`).toBeLessThanOrEqual(8);
        if (v.action !== 'work at job')
          expect(buildingTiles.has(key(v)), `${label}: ${v.name} idle on a building`).toBe(false);
      }
    };

    check('tick 0');
    expect(camp!.tents).toHaveLength(3);
    // Founders start on their own camp spots, not stacked or in a line.
    const start = renderState().villagers.map(key);
    expect(new Set(start).size).toBe(8);
    expect(new Set(start)).toEqual(new Set(camp!.spots.map(key)));

    for (let t = 0; t < 2 * TICKS_PER_DAY; t++) tick();
    check('day 2');
    // Settlers with no work drift back home: their spot by the fire, or
    // beside the finished house they were given (src/sim/jobs.ts assignHomeTiles).
    const state = renderState();
    const idle = state.villagers.filter((v) => !v.dead && v.action !== 'work at job');
    expect(idle.length).toBeGreaterThan(0);
    const spots = new Set(camp!.spots.map(key));
    const houses = state.buildings.filter((b) => b.typeId === 'woodenHouse' && b.stage === 'active');
    const besideHouse = (v: CampTile): boolean =>
      houses.some((h) => Math.min(...h.footprint.map((f) => chebyshev(v, { x: h.x + f.dx, y: h.y + f.dy }))) === 1);
    for (const v of idle) expect(spots.has(key(v)) || besideHouse(v), `${v.name} idle at ${v.x},${v.y}`).toBe(true);
  }, 120000);
});

describe('the camp is drawn: tents, stockpile and a lit campfire', () => {
  const world = generateWorld(42);
  const ZOOM = 2;
  const camp = {
    fire: { x: 100, y: 100 },
    fireState: 'lit' as const,
    tents: [
      { x: 98, y: 100 },
      { x: 100, y: 98 },
    ],
    stockpile: { x: 102, y: 100 },
  };
  const state = (partial: Partial<SimRenderState>): SimRenderState => ({
    tickCount: 0,
    season: 0,
    year: 0,
    month: 0,
    dayOfMonth: 0,
    timeOfDay: 600,
    population: 8,
    food: 0,
    climate: { sunrise: 360, sunset: 1080, temperature: 5, precipitation: 0, snowCover: 0 },
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
    ...partial,
  });
  const commandsFor = (s: SimRenderState, cameraX = 100, cameraY = 100): DrawCommand[] =>
    computeVisibleFrame({
      cameraX,
      cameraY,
      zoom: ZOOM,
      world,
      entities: buildEntities(s, 'Spring'),
      seasonIndex: 0,
      artReady: false,
      screenW: 1280,
      screenH: 720,
      selected: null,
      renderTime: 0,
    }).commands;

  it('draws each tent and the stockpile as a building sprite of its own type', () => {
    const commands = commandsFor(state({ camp }));
    const drawn = commands.filter((c) => c.entityKind === 'building' && (c.id ?? 0) >= CAMP_ENTITY_ID_OFFSET);
    expect(drawn.map((c) => key({ x: c.tx, y: c.ty })).sort()).toEqual(['100,98', '102,100', '98,100']);
    expect(drawn.filter((c) => c.texture.includes('tent'))).toHaveLength(2);
    expect(drawn.filter((c) => c.texture.includes('stockpileYard'))).toHaveLength(1);
  });

  it('draws nothing for a world with no camp', () => {
    const commands = commandsFor(state({ camp: null }));
    expect(commands.some((c) => (c.id ?? 0) >= CAMP_ENTITY_ID_OFFSET && c.entityKind === 'building')).toBe(false);
    expect(campfireEmitters(state({ camp: null }), commands, ZOOM)).toEqual({ pit: [], fire: [], smoke: [] });
  });

  it('lights the campfire on the fire tile centre, smoke rising above the flames', () => {
    const commands = commandsFor(state({ camp }));
    const { pit, fire, smoke } = campfireEmitters(state({ camp }), commands, ZOOM);
    const floor = commands.find((c) => c.kind === 'floor' && c.tx === 100 && c.ty === 100)!;
    expect(fire).toEqual([{ key: 'campfire', x: floor.x + 32 * ZOOM, y: floor.y + 16 * ZOOM }]);
    expect(pit).toEqual(fire);
    expect(smoke).toHaveLength(1);
    expect(smoke[0].x).toBe(fire[0].x);
    expect(smoke[0].y).toBeLessThan(fire[0].y);
  });

  it('embers have no flame and smoke from the coals, below where the flames smoked', () => {
    const lit = state({ camp });
    const commands = commandsFor(lit);
    const embers = campfireEmitters(state({ camp: { ...camp, fireState: 'embers' } }), commands, ZOOM);
    const { pit, smoke } = campfireEmitters(lit, commands, ZOOM);
    expect(embers.fire).toEqual([]);
    expect(embers.pit).toEqual(pit);
    expect(embers.smoke).toHaveLength(1);
    expect(embers.smoke[0].y).toBeGreaterThan(smoke[0].y);
    expect(embers.smoke[0].y).toBeLessThanOrEqual(pit[0].y);
  });

  it('a cold pit has no flame and no smoke, and is still there', () => {
    const commands = commandsFor(state({ camp }));
    const cold = campfireEmitters(state({ camp: { ...camp, fireState: 'cold' } }), commands, ZOOM);
    expect(cold).toEqual({ pit: campfireEmitters(state({ camp }), commands, ZOOM).pit, fire: [], smoke: [] });
    expect(cold.pit).toHaveLength(1);
  });

  it('has no campfire emitter when the fire tile is off screen', () => {
    const far = state({ camp });
    expect(campfireEmitters(far, commandsFor(far, 10, 10), ZOOM)).toEqual({ pit: [], fire: [], smoke: [] });
  });
});

describe('spreadHomes: the town moves out of the tents as houses stand', () => {
  const count = (homes: ReadonlyArray<number | null>, home: number): number => homes.filter((h) => h === home).length;

  it('with no house standing, spreads the founders over the tents', () => {
    const homes = spreadHomes({ tents: 3, houses: [], capacity: 4, residents: 8 });
    expect(homes).toHaveLength(8);
    expect([0, 1, 2].map((t) => count(homes, t))).toEqual([3, 3, 2]);
  });

  it('fills standing houses before tents: tents take only who the houses cannot hold', () => {
    // 3 tents (homes 0..2), then 3 houses (homes 3..5): 3 and 5 stand, 4 is being built.
    const homes = spreadHomes({ tents: 3, houses: [true, false, true], capacity: 4, residents: 10 });
    expect(count(homes, 3)).toBe(4);
    expect(count(homes, 5)).toBe(4);
    // The two the houses cannot hold camp in tents, not in the unfinished house.
    expect(homes.filter((h) => h !== null && h < 3)).toHaveLength(2);
    expect(count(homes, 4)).toBe(0);
  });

  it('empties every tent once the standing houses hold everyone, spread evenly', () => {
    const homes = spreadHomes({ tents: 3, houses: [true, true, true, true, true], capacity: 4, residents: 17 });
    expect(homes.filter((h) => h !== null && h < 3)).toHaveLength(0);
    // 17 over 5 houses: 4,4,3,3,3, so most homes keep a free slot for a baby.
    expect([3, 4, 5, 6, 7].map((h) => count(homes, h)).sort()).toEqual([3, 3, 3, 4, 4]);
  });

  it('moves nobody it does not have to: a death or birth does not shuffle the town between houses', () => {
    const houses = [true, true, true];
    const before = spreadHomes({ tents: 3, houses, capacity: 4, residents: 9 });
    // Resident 1 dies: the rest keep the house they had.
    const survivors = before.filter((_, i) => i !== 1);
    expect(spreadHomes({ tents: 3, houses, capacity: 4, residents: 8, current: survivors })).toEqual(survivors);
    // A baby arrives at the end: still nobody moves.
    const after = spreadHomes({ tents: 3, houses, capacity: 4, residents: 9, current: [...survivors, null] });
    expect(after.slice(0, 8)).toEqual(survivors);
    expect(after[8]).not.toBeNull();
    // A finished house takes campers out of the tents, not people already housed.
    const camped = spreadHomes({ tents: 3, houses: [true, false], capacity: 4, residents: 6 });
    const moved = spreadHomes({ tents: 3, houses: [true, true], capacity: 4, residents: 6, current: camped });
    // House 3 held 4; with two houses for 6 it keeps 3 and gives one up to even out.
    expect(camped.filter((h) => h === 3)).toHaveLength(4);
    expect(camped.filter((h, i) => h === 3 && moved[i] === 3)).toHaveLength(3);
    expect(moved.filter((h) => h !== null && h < 3)).toHaveLength(0);
    expect(count(moved, 4)).toBe(3);
  });

  it('empties the emptiest tents first as people move into houses, so tents are struck', () => {
    // 8 founders in 3 tents (3, 3, 2); the first house stands and takes 4.
    const founders = spreadHomes({ tents: 3, houses: [], capacity: 4, residents: 8 });
    const moved = spreadHomes({ tents: 3, houses: [true], capacity: 4, residents: 8, current: founders });
    expect(count(moved, 3)).toBe(4);
    // The 4 left in camp pack into 1 tent (a full tent holds 4), not 2 or 3:
    // nobody is left alone in a tent (no company at night, needs-day.test).
    expect(new Set(moved.filter((h) => h !== null && h < 3))).toEqual(new Set([0]));
    expect(count(moved, 0)).toBe(4);
    // The fullest tent stays pitched and its dwellers keep their place.
    founders.forEach((h, i) => {
      if (h === 0) expect(moved[i]).toBe(0);
    });
  });

  it('still evens out homes it keeps: a full house gives up a resident to an empty one', () => {
    const homes = spreadHomes({ tents: 0, houses: [true, true], capacity: 4, residents: 4, current: [0, 0, 0, 0] });
    expect([0, 1].map((h) => count(homes, h))).toEqual([2, 2]);
  });

  it('evens out the camp after deaths while no house stands, moving as few as it can', () => {
    const camp = (current: number[]): { spread: number[]; moved: number } => {
      const homes = spreadHomes({ tents: 3, houses: [false], capacity: 4, residents: current.length, current });
      return {
        spread: [0, 1, 2].map((t) => count(homes, t)),
        moved: homes.filter((h, i) => h !== current[i]).length,
      };
    };
    // Tent 1 loses three of its four: each full tent sends one over.
    expect(camp([0, 0, 0, 0, 1, 2, 2, 2, 2])).toEqual({ spread: [3, 3, 3], moved: 2 });
    // 10 over 3 tents is 4, 3, 3: only one tent may stay full.
    expect(camp([0, 0, 0, 0, 1, 1, 1, 1, 2, 2])).toEqual({ spread: [4, 3, 3], moved: 1 });
    // Already even: nobody moves.
    expect(camp([0, 0, 1, 1, 1, 2, 2, 2])).toEqual({ spread: [2, 3, 3], moved: 0 });
  });

  it('puts overflow past the tents into unfinished houses, and nobody past full capacity', () => {
    expect(spreadHomes({ tents: 1, houses: [false], capacity: 2, residents: 5 })).toEqual([0, 0, 1, 1, null]);
  });
});

describe('pitchedTents: an emptied tent is struck', () => {
  const camp = campLayout({ x: 50, y: 40 }, { tents: 3, settlers: 8, campable: everywhere });

  it('keeps only the tents someone still lives in; fire, stockpile and spots stay', () => {
    const pitched = pitchedTents(camp, [3, 1, null, 1, 4]);
    expect(pitched.tents).toEqual([camp.tents[1]]);
    expect(pitched.fire).toEqual(camp.fire);
    expect(pitched.stockpile).toEqual(camp.stockpile);
    expect(pitched.spots).toEqual(camp.spots);
  });

  it('keeps every tent while the founders live in them', () => {
    expect(pitchedTents(camp, [0, 1, 2, 0]).tents).toEqual(camp.tents);
  });
});

describe('seed 42, Y1: the founders move into the first house the hour it stands', () => {
  it('plans housing without the tents, fills the house, and strikes an emptied tent', () => {
    init(42);
    const settlement = ww.settlement!;
    // The council plans houses for everyone: tents are not housing to it.
    expect(settlement.getBoardKnowledge().housingCapacity).toBe(0);
    const standingHouses = (): number =>
      renderState().buildings.filter((b) => b.typeId === 'woodenHouse' && b.stage === 'active').length;
    // Day by day until the first house stands (it is ordered in Y1 M1).
    let day = 0;
    while (standingHouses() === 0 && day < 90) {
      for (let t = 0; t < TICKS_PER_DAY; t++) tick();
      day++;
    }
    const houses = standingHouses();
    expect(houses, 'no house stood within 90 days').toBeGreaterThan(0);
    // Within the day it stood (homes re-spread on the hour), the house is full
    // and only the rest are left in tents, packed into fewer tents.
    const housing = settlement.getHousing();
    expect(housing.inHouses).toBe(Math.min(housing.living, houses * 4));
    expect(housing.inTents).toBe(housing.living - housing.inHouses);
    expect(renderState().camp!.tents).toHaveLength(housing.tentsLivedIn);
    expect(housing.tentsLivedIn).toBeLessThan(3);
  }, 120_000);
});
