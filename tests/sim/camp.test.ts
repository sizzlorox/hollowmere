import { describe, it, expect } from 'vitest';
import { CAMP_CLEARANCE, campGround, campLayout, type CampTile } from '../../src/sim/camp.js';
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
      // The camp is streamed: fire, a tent per founding home, the stockpile.
      expect(state.camp, label).toEqual({ fire: camp!.fire, tents: camp!.tents, stockpile: camp!.stockpile });
      // Every living settler is streamed and is drawn as an entity, next to
      // tent and stockpile building entities the renderer draws with art.
      const alive = state.villagers.filter((v) => !v.dead);
      expect(alive, label).toHaveLength(8);
      const entities = buildEntities(state, 'spring');
      const drawnVillagers = entities.filter((e) => e.kind === 'villager');
      expect(drawnVillagers.map((e) => e.id).sort(), label).toEqual(alive.map((v) => v.id).sort());
      const drawnCamp = entities.filter((e) => e.kind === 'building' && (e.buildingType === 'tent' || e.buildingType === 'stockpileYard'));
      expect(drawnCamp.filter((e) => e.buildingType === 'tent'), label).toHaveLength(camp!.tents.length);
      expect(drawnCamp.filter((e) => e.buildingType === 'stockpileYard'), label).toHaveLength(1);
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
      const buildingTiles = new Set(state.buildings.flatMap((b) => b.footprint.map((f) => `${b.x + f.dx},${b.y + f.dy}`)));
      for (const v of alive) {
        expect(chebyshev(v, camp!.fire), `${label}: ${v.name} at ${v.x},${v.y}`).toBeLessThanOrEqual(8);
        if (v.action !== 'work at job') expect(buildingTiles.has(key(v)), `${label}: ${v.name} idle on a building`).toBe(false);
      }
    };

    check('tick 0');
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
  const camp = { fire: { x: 100, y: 100 }, tents: [{ x: 98, y: 100 }, { x: 100, y: 98 }], stockpile: { x: 102, y: 100 } };
  const state = (partial: Partial<SimRenderState>): SimRenderState => ({
    tickCount: 0, season: 0, year: 0, month: 0, dayOfMonth: 0, timeOfDay: 600, population: 8, food: 0,
    climate: { sunrise: 360, sunset: 1080, temperature: 5, precipitation: 0, snowCover: 0 },
    villagers: [], buildings: [], animals: [], trees: { full: true, tiles: [] },
    fires: [], fields: [], wind: { dx: 0, dy: 0 },
    ...partial,
  });
  const commandsFor = (s: SimRenderState, cameraX = 100, cameraY = 100): DrawCommand[] =>
    computeVisibleFrame({
      cameraX, cameraY, zoom: ZOOM, world,
      entities: buildEntities(s, 'Spring'), seasonIndex: 0, artReady: false,
      screenW: 1280, screenH: 720, selected: null, renderTime: 0,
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
    expect(campfireEmitters(state({ camp: null }), commands, ZOOM)).toEqual({ fire: [], smoke: [] });
  });

  it('lights the campfire on the fire tile centre, smoke rising above the flames', () => {
    const commands = commandsFor(state({ camp }));
    const { fire, smoke } = campfireEmitters(state({ camp }), commands, ZOOM);
    const floor = commands.find((c) => c.kind === 'floor' && c.tx === 100 && c.ty === 100)!;
    expect(fire).toEqual([{ key: 'campfire', x: floor.x + 32 * ZOOM, y: floor.y + 16 * ZOOM }]);
    expect(smoke).toHaveLength(1);
    expect(smoke[0].x).toBe(fire[0].x);
    expect(smoke[0].y).toBeLessThan(fire[0].y);
  });

  it('has no campfire emitter when the fire tile is off screen', () => {
    const far = state({ camp });
    expect(campfireEmitters(far, commandsFor(far, 10, 10), ZOOM)).toEqual({ fire: [], smoke: [] });
  });
});
