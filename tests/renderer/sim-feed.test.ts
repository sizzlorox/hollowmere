import { describe, it, expect } from 'vitest';
import { buildEntities, SimFeed, TreeLayer, type SimRenderState } from '../../src/renderer/sim-feed.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import { entityGameId } from '../../src/renderer/game-id.js';
import { placeholderFrameName, placeholderSpecs } from '../../src/renderer/atlas.js';
import { init } from '../../src/worker/lifecycle.js';
import { streamRenderState } from '../../src/worker/render-state.js';

function state(partial: Partial<SimRenderState>): SimRenderState {
  return {
    tickCount: 0,
    season: 0,
    year: 0,
    month: 0,
    dayOfMonth: 0,
    timeOfDay: 0,
    population: 0,
    food: 0,
    climate: { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 },
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
    ...partial,
  };
}

const VILLAGER = { name: 'Ada', sex: 'female', ageYears: 30, dead: false, action: 'idle', direction: 0 };

describe('buildEntities: the drawn world is the sim world', () => {
  it('returns one entity per living villager, building, tree and animal at their sim tiles', () => {
    const s = state({
      villagers: [
        { ...VILLAGER, id: 3, x: 40, y: 41, prevX: 39, prevY: 41, stepTicks: 1.5 },
        { ...VILLAGER, id: 4, x: 50, y: 52, prevX: 50, prevY: 52, dead: true },
      ],
      buildings: [
        {
          id: 77,
          typeId: 'woodenHouse',
          x: 60,
          y: 61,
          stage: 'under construction',
          footprint: [{ dx: 0, dy: 0 }],
          hearth: false,
          burning: false,
        },
      ],
      animals: [
        { id: 9, species: 'deer', x: 70, y: 71, state: 'feed', direction: 3 },
        { id: 10, species: 'wolf', x: 72, y: 73, state: 'wander', direction: 6 },
      ],
      trees: {
        full: true,
        tiles: [
          { x: 80, y: 81, stage: 3 },
          { x: 82, y: 83, stage: 0 },
        ],
      },
    });
    const es = buildEntities(s, 'Summer');
    const at = (kind: string) => es.filter((e) => e.kind === kind).map((e) => [e.tx, e.ty]);
    expect(at('villager')).toEqual([[40, 41]]);
    expect(at('building')).toEqual([[60, 61]]);
    expect(at('animal')).toEqual([
      [70, 71],
      [72, 73],
    ]);
    expect(at('tree')).toEqual([
      [80, 81],
      [82, 83],
    ]);
    expect(es).toHaveLength(6);

    const v = es.find((e) => e.kind === 'villager')!;
    expect([v.prevTx, v.prevTy]).toEqual([39, 41]);
    expect(v.stepTicks).toBe(1.5);
    const deer = es.find((e) => e.species === 'deer')!;
    expect(deer.direction).toBe(3);
    expect(deer.action).toBe('feed');
    const b = es.find((e) => e.kind === 'building')!;
    expect(b.buildingType).toBe('woodenHouse');
    expect(b.stage).toBe('under-construction');
    const tree = es.find((e) => e.kind === 'tree' && e.tx === 80)!;
    expect(tree.stage).toBe('mature');
  });

  it('a villager carries the age, sex and health that pick its art variant', () => {
    const s = state({
      villagers: [
        { ...VILLAGER, id: 1, x: 1, y: 1, prevX: 1, prevY: 1, ageYears: 5, health: 1 },
        { ...VILLAGER, id: 2, x: 2, y: 2, prevX: 2, prevY: 2, ageYears: 71, health: 1 },
        { ...VILLAGER, id: 3, x: 3, y: 3, prevX: 3, prevY: 3, ageYears: 30, health: 0.1 },
      ],
    });
    const ids = buildEntities(s, 'Summer').map((e) => entityGameId(e, 'walk'));
    expect(ids).toEqual([
      'animation/villager_child/walk',
      'animation/villager_elder/walk',
      'animation/villager_sick/walk',
    ]);
  });

  it('the worker streams each villager health (needs.health) to the renderer', () => {
    init(42);
    const s = streamRenderState();
    expect(s.villagers.length).toBeGreaterThan(0);
    for (const v of s.villagers) {
      expect(v.health).toBeGreaterThanOrEqual(0);
      expect(v.health).toBeLessThanOrEqual(1);
    }
    const e = buildEntities(s, 'Summer').find((x) => x.kind === 'villager')!;
    expect(e.health).toBe(s.villagers.find((v) => v.id === e.id)!.health);
    expect(e.sex).toMatch(/^(male|female)$/);
  });

  it('places nothing at a hard-coded tile: no entity at (0..3, 0) unless the sim put one there', () => {
    init(42);
    const s = streamRenderState();
    const es = buildEntities(s, 'Spring');
    const living = s.villagers.filter((v) => !v.dead).length;
    expect(es.filter((e) => e.kind === 'villager')).toHaveLength(living);
    expect(es.filter((e) => e.kind === 'animal')).toHaveLength(s.animals.length);
    expect(es.filter((e) => e.kind === 'tree')).toHaveLength(s.trees.tiles.length);
    // Council buildings plus the founders' camp tents and stockpile.
    const campStructures = s.camp ? [...s.camp.tents, s.camp.stockpile] : [];
    expect(campStructures.length).toBeGreaterThan(0);
    expect(es.filter((e) => e.kind === 'building')).toHaveLength(s.buildings.length + campStructures.length);
    expect(s.animals.length).toBeGreaterThan(0);
    expect(s.trees.tiles.length).toBeGreaterThan(0);

    const simTiles = new Set([
      ...s.villagers.map((v) => `${v.x},${v.y}`),
      ...s.animals.map((a) => `${a.x},${a.y}`),
      ...s.buildings.map((b) => `${b.x},${b.y}`),
      ...campStructures.map((t) => `${t.x},${t.y}`),
      ...s.trees.tiles.map((t) => `${t.x},${t.y}`),
    ]);
    for (const e of es) expect(simTiles.has(`${e.tx},${e.ty}`)).toBe(true);
    for (let x = 0; x <= 3; x++) {
      if (!simTiles.has(`${x},0`)) expect(es.some((e) => e.tx === x && e.ty === 0)).toBe(false);
    }
  });

  it('gives every entity a distinct (kind, id) so sprites never pool together', () => {
    const s = state({
      villagers: [{ ...VILLAGER, id: 1, x: 5, y: 5, prevX: 5, prevY: 5 }],
      buildings: [
        {
          id: 1,
          typeId: 'storehouse',
          x: 5,
          y: 5,
          stage: 'active',
          footprint: [{ dx: 0, dy: 0 }],
          hearth: false,
          burning: false,
        },
      ],
      animals: [{ id: 1, species: 'boar', x: 5, y: 5, state: 'wander', direction: 0 }],
      trees: { full: true, tiles: [{ x: 5, y: 5, stage: 2 }] },
      fields: [{ index: 0, crop: 'grain', growth: 0.5, stage: 'growing', fallow: false, tiles: [{ x: 5, y: 5 }] }],
    });
    const keys = buildEntities(s, 'Autumn').map((e) => `${e.kind}:${e.id}`);
    expect(new Set(keys).size).toBe(5);
  });

  it('draws one field entity per field tile, keyed crop/<crop>/<stage>, with a field/ placeholder for when art is missing', () => {
    const s = state({
      fields: [
        {
          index: 0,
          crop: 'grain',
          growth: 0.8,
          stage: 'ripe',
          fallow: false,
          tiles: [
            { x: 10, y: 11 },
            { x: 11, y: 11 },
          ],
        },
        { index: 1, crop: null, growth: 0, stage: 'fallow', fallow: true, tiles: [{ x: 20, y: 21 }] },
        { index: 2, crop: 'grain', growth: 0.1, stage: 'sown', fallow: false, tiles: [] },
      ],
    });
    const fields = buildEntities(s, 'Summer').filter((e) => e.kind === 'field');
    expect(fields.map((e) => [e.tx, e.ty])).toEqual([
      [10, 11],
      [11, 11],
      [20, 21],
    ]);
    expect(fields.map((e) => entityGameId(e))).toEqual(['crop/grain/ripe', 'crop/grain/ripe', 'crop/fallow']);
    // Without art each stage has its own placeholder frame, named apart from the art key.
    const names = new Set(placeholderSpecs().map((p) => p.name));
    for (const e of fields) expect(names.has(placeholderFrameName(e)), placeholderFrameName(e)).toBe(true);
    expect(placeholderFrameName(fields[0])).toBe('field/grain/ripe');
    const stages = ['sown', 'sprouting', 'growing', 'ripe'].map((stage) =>
      placeholderFrameName({ ...fields[0], stage }),
    );
    expect(new Set(stages).size).toBe(4);
    for (const n of stages) expect(names.has(n), n).toBe(true);
  });
});

describe('SimFeed: the seasonal palette follows the sim season', () => {
  function ctx(seasonIndex: number): RendererContext {
    return { seasonIndex, entities: [] } as unknown as RendererContext;
  }

  it('switches the renderer season when the sim season changes, keeping a manual toggle in between', () => {
    const feed = new SimFeed();
    const c = ctx(0);
    feed.accept(state({ season: 3 }));
    feed.onFrame(c, []);
    expect(c.seasonIndex).toBe(3); // winter tiles in winter
    c.seasonIndex = 1; // the debug season key
    feed.accept(state({ season: 3, tickCount: 5 }));
    feed.onFrame(c, []);
    expect(c.seasonIndex).toBe(1);
    feed.accept(state({ season: 0, tickCount: 6 }));
    feed.onFrame(c, []);
    expect(c.seasonIndex).toBe(0);
  });
});

describe('TreeLayer: keeps the client tree copy from a full list and per-day diffs', () => {
  it('replaces on a full list, patches on a diff, removes on stage < 0', () => {
    const layer = new TreeLayer();
    layer.apply({
      full: true,
      tiles: [
        { x: 1, y: 2, stage: 1 },
        { x: 3, y: 4, stage: 2 },
      ],
    });
    expect(layer.stageAt(1, 2)).toBe(1);
    layer.apply({
      full: false,
      tiles: [
        { x: 1, y: 2, stage: 2 },
        { x: 3, y: 4, stage: -1 },
        { x: 5, y: 6, stage: 0 },
      ],
    });
    expect(layer.stageAt(1, 2)).toBe(2);
    expect(layer.stageAt(3, 4)).toBeUndefined();
    expect(layer.stageAt(5, 6)).toBe(0);
    expect(layer.list()).toHaveLength(2);
    layer.apply({ full: true, tiles: [{ x: 9, y: 9, stage: 4 }] });
    expect(layer.list()).toEqual([{ x: 9, y: 9, stage: 4 }]);
  });

  it('reports whether a message changed anything', () => {
    const layer = new TreeLayer();
    expect(layer.apply({ full: true, tiles: [] })).toBe(true);
    expect(layer.apply({ full: false, tiles: [] })).toBe(false);
  });
});
