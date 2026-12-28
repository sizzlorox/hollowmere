/**
 * The terrain autotile picker: which manifest tile a floor tile draws, from
 * the ground on and around it (corner rule), its terrace level (cliffs) and
 * road neighbours. Pure: a fake grid and a fake key set, no PixiJS.
 */
import { describe, it, expect } from 'vitest';
import {
  ROAD_NEIGHBOURS,
  cornerMask,
  driftShare,
  meltedSnowCover,
  pickTerrain,
  snowLine,
  vertexGround,
  WATER_DEPTH_MAX,
  waterDepth,
  worldGroundGrid,
  type Ground,
  type GroundGrid,
} from '../../src/renderer/terrain-tiles';
import { CLIFF_DROP, LEVEL_STEP, terrainLevels } from '../../src/renderer/terraces';
import type { PlaceEntity } from '../../src/renderer/frame';
import { waterTint } from '../../src/renderer/tile-shade';
import { campOrigin } from '../../src/sim/camp';
import { generateWorld, type Tile, type World } from '../../src/sim/worldgen';
import { OPENING_DRIFTS } from '../../src/sim/climate';
import { readdirSync, readFileSync } from 'node:fs';

/** Grid from rows of letters: g grass, d dirt, w water, s snow, t tilled, p planted; R marks a road on grass. */
function grid(rows: string[], levels?: number[][]): GroundGrid {
  const G: Record<string, Ground> = {
    g: 'grass',
    d: 'dirt',
    w: 'water',
    s: 'snow',
    t: 'tilled',
    p: 'planted',
    R: 'grass',
  };
  return {
    width: rows[0].length,
    height: rows.length,
    ground: (x, y) => (rows[y]?.[x] === undefined ? null : G[rows[y][x]]),
    level: (x, y) => levels?.[y]?.[x] ?? 0,
    road: (x, y) => rows[y]?.[x] === 'R',
  };
}

/** Every key a fully drawn season would have, for the given pairs. */
function keys(season: string, grounds: string[], pairs: string[], extra: string[] = []): (k: string) => boolean {
  const set = new Set<string>(extra);
  for (const g of grounds) set.add(`terrain/${g}/${season}`);
  for (const p of pairs) for (let m = 0; m < 16; m++) set.add(`terrain-edge/${p}/${season}/${m}`);
  return (k) => set.has(k);
}

const SUMMER = keys('Summer', ['grass', 'dirt', 'water'], ['grass-dirt', 'grass-water']);

describe('vertexGround: the ground a tile corner shows', () => {
  it('water wins a corner over any land, so every tile touching water gets a shore', () => {
    const g = grid(['gw', 'dg']);
    expect(vertexGround(g, 1, 1)).toBe('water'); // shared by all four tiles
    expect(vertexGround(g, 0, 0)).toBe('grass'); // only the grass tile (0,0)
  });

  it('dirt wins over grass, so a lone dirt tile is drawn whole', () => {
    const g = grid(['ggg', 'gdg', 'ggg']);
    for (const [vx, vy] of [
      [1, 1],
      [2, 1],
      [1, 2],
      [2, 2],
    ])
      expect(vertexGround(g, vx, vy)).toBe('dirt');
    expect(vertexGround(g, 0, 0)).toBe('grass');
  });

  it('a corner on the map edge reads only the tiles that exist', () => {
    expect(vertexGround(grid(['d']), 0, 0)).toBe('dirt');
    expect(vertexGround(grid(['d']), 1, 1)).toBe('dirt');
  });
});

describe('cornerMask: NW<<3 | NE<<2 | SW<<1 | SE, set bit = the first terrain', () => {
  it('orders the bits as PixelLab does', () => {
    expect(cornerMask(['grass', 'dirt', 'dirt', 'dirt'], 'grass')).toBe(8);
    expect(cornerMask(['dirt', 'grass', 'dirt', 'dirt'], 'grass')).toBe(4);
    expect(cornerMask(['dirt', 'dirt', 'grass', 'dirt'], 'grass')).toBe(2);
    expect(cornerMask(['dirt', 'dirt', 'dirt', 'grass'], 'grass')).toBe(1);
  });
});

describe('pickTerrain: ground transitions', () => {
  it('a tile with one ground all round draws that ground solid', () => {
    expect(pickTerrain(grid(['ggg', 'ggg', 'ggg']), 1, 1, 'Summer', SUMMER)).toEqual({
      key: 'terrain/grass/Summer',
      kind: 'full',
    });
  });

  it('a grass tile beside water draws the grass-to-water edge with water on the shared corners', () => {
    // water east of (0,0): corners NE and SE of (0,0) are water, NW and SW grass.
    const pick = pickTerrain(grid(['gw', 'gw']), 0, 0, 'Summer', SUMMER);
    expect(pick).toEqual({ key: 'terrain-edge/grass-water/Summer/10', kind: 'edge' });
  });

  it('finds a pair registered in the other order and flips the mask', () => {
    const has = keys('Summer', ['grass', 'water'], ['water-grass']);
    expect(pickTerrain(grid(['gw', 'gw']), 0, 0, 'Summer', has)?.key).toBe('terrain-edge/water-grass/Summer/5');
  });

  it('dirt meeting water has no tileset: the dirt folds into grass (a grassy bank)', () => {
    // (1,1) is grass with dirt to its west and water to its east.
    const pick = pickTerrain(grid(['dgw', 'dgw', 'dgw']), 1, 1, 'Summer', SUMMER);
    expect(pick?.key).toBe('terrain-edge/grass-water/Summer/10');
  });

  it('a pair with no tileset in this season folds the mergeable ground (fields keep a hard edge in spring)', () => {
    const spring = keys('Spring', ['grass'], ['grass-dirt']);
    const summerSoil = (k: string) => spring(k) || k === 'terrain/tilled/Summer';
    const g = grid(['ggg', 'gtg', 'ggg']);
    expect(pickTerrain(g, 0, 1, 'Spring', summerSoil)?.key).toBe('terrain/grass/Spring');
    // the field itself borrows summer soil: bare soil looks the same all year.
    expect(pickTerrain(g, 1, 1, 'Spring', summerSoil)?.key).toBe('terrain/tilled/Summer');
  });

  it('never mixes seasons in a transition: a summer edge is not drawn in autumn', () => {
    const has = (k: string) => SUMMER(k) || k === 'terrain/grass/Autumn' || k === 'terrain/water/Autumn';
    // No autumn grass-water set: the bank draws its own ground solid.
    expect(pickTerrain(grid(['gw', 'gw']), 0, 0, 'Autumn', has)?.key).toBe('terrain/grass/Autumn');
  });

  it('snow with no snow tile this season (winter grass already is snow) folds into grass', () => {
    const winter = keys('Winter', ['grass', 'water'], ['grass-water']);
    expect(pickTerrain(grid(['sss', 'sss', 'sss']), 1, 1, 'Winter', winter)?.key).toBe('terrain/grass/Winter');
    expect(pickTerrain(grid(['sw', 'sw']), 0, 0, 'Winter', winter)?.key).toBe('terrain-edge/grass-water/Winter/10');
  });

  it('lying snow frays into bare earth in winter, where snow is drawn as grass, instead of cutting it straight', () => {
    const winter = keys('Winter', ['grass'], ['grass-dirt']);
    const has = (k: string) => winter(k) || k === 'terrain/dirt/Summer';
    // Snow holds the corners it shares with dirt: the dirt tile draws the edge on its own west side.
    const g = grid(['sdd', 'sdd', 'sdd']);
    expect(pickTerrain(g, 1, 1, 'Winter', has)).toEqual({ key: 'terrain-edge/grass-dirt/Winter/10', kind: 'edge' });
    expect(pickTerrain(g, 0, 1, 'Winter', has)?.key).toBe('terrain/grass/Winter');
    expect(pickTerrain(g, 2, 1, 'Winter', has)?.key).toBe('terrain/dirt/Summer');
    // A season with a snow tile of its own keeps drawing snow.
    const spring = keys('Spring', ['grass', 'snow'], ['grass-dirt', 'grass-snow']);
    expect(pickTerrain(g, 1, 1, 'Spring', spring)?.key).toBe('terrain-edge/grass-snow/Spring/5');
  });

  it('dirt near water frays out before the bank, instead of stopping on a straight line beside it', () => {
    // Column 2 touches water, so its dirt folds to grass; column 1 must draw
    // the corners they share as grass too.
    const g = grid(['ddgw', 'ddgw', 'ddgw']);
    expect(vertexGround(g, 2, 1)).toBe('grass');
    expect(pickTerrain(g, 1, 1, 'Summer', SUMMER)).toEqual({ key: 'terrain-edge/grass-dirt/Summer/5', kind: 'edge' });
    expect(pickTerrain(g, 2, 1, 'Summer', SUMMER)?.key).toBe('terrain-edge/grass-water/Summer/10');
    // Dirt further from the water stays bare.
    expect(vertexGround(g, 1, 1)).toBe('dirt');
  });

  it('returns null when nothing at all is registered (the renderer draws its placeholder)', () => {
    expect(pickTerrain(grid(['g']), 0, 0, 'Summer', () => false)).toBeNull();
  });
});

describe('pickTerrain: terraces and cliffs', () => {
  const CLIFFS = (k: string) => SUMMER(k) || /^terrain-cliff\/Summer\/\d+$/.test(k);

  it('a tile whose front corners drop a level draws the cliff tile one level down', () => {
    // (0,0) at level 1, its east and south neighbours at 0: only its NW corner stays high.
    const g = grid(
      ['gg', 'gg'],
      [
        [1, 0],
        [0, 0],
      ],
    );
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)).toEqual({ key: 'terrain-cliff/Summer/8', kind: 'cliff' });
    // the low tiles stay flat at their own level.
    expect(pickTerrain(g, 1, 1, 'Summer', CLIFFS)).toEqual({ key: 'terrain/grass/Summer', kind: 'full' });
  });

  it('a season without cliff art borrows the summer cliff rather than a gap', () => {
    const has = (k: string) => CLIFFS(k) || k === 'terrain/grass/Winter';
    const g = grid(
      ['gg', 'gg'],
      [
        [1, 0],
        [0, 0],
      ],
    );
    expect(pickTerrain(g, 0, 0, 'Winter', has)?.key).toBe('terrain-cliff/Summer/8');
  });

  it('without any cliff art the tile is drawn as plain ground', () => {
    const g = grid(
      ['gg', 'gg'],
      [
        [1, 0],
        [0, 0],
      ],
    );
    expect(pickTerrain(g, 0, 0, 'Summer', SUMMER)).toEqual({ key: 'terrain/grass/Summer', kind: 'full' });
  });

  it('a terrace mask the set lacks (PixelLab gave no mask-3 tile) is drawn as plain ground', () => {
    // (0,1) sits a level above the row behind it: only its SW and SE corners stay high -> mask 3.
    const g = grid(
      ['gg', 'gg', 'gg'],
      [
        [0, 0],
        [1, 1],
        [1, 1],
      ],
    );
    expect(pickTerrain(g, 0, 1, 'Summer', CLIFFS)?.key).toBe('terrain-cliff/Summer/3');
    const noMask3 = (k: string) => CLIFFS(k) && k !== 'terrain-cliff/Summer/3';
    expect(pickTerrain(g, 0, 1, 'Summer', noMask3)).toEqual({ key: 'terrain/grass/Summer', kind: 'full' });
  });
});

describe('pickTerrain: a terrace edge is a cliff only where the ground really drops (else a slope, drawn flat)', () => {
  const CLIFFS = (k: string) => SUMMER(k) || /^terrain-cliff\/Summer\/\d+$/.test(k);
  const levels = [
    [1, 0],
    [0, 0],
  ];
  /** The level grid with raw elevations: (0,0) high, the rest `low`. */
  const withElevation = (high: number, low: number): GroundGrid => ({
    ...grid(['gg', 'gg'], levels),
    elevation: (x, y) => (x === 0 && y === 0 ? high : low),
  });

  it('a level step over a steep drop (at least CLIFF_DROP across the tile) draws the cliff', () => {
    const g = withElevation(LEVEL_STEP + 0.01, LEVEL_STEP + 0.01 - CLIFF_DROP);
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)).toEqual({ key: 'terrain-cliff/Summer/8', kind: 'cliff' });
  });

  it('a level step over a gentle slope draws plain ground, not a line of stone', () => {
    // 0.13 vs 0.12: the terrace boundary falls between them, the ground barely moves.
    const g = withElevation(LEVEL_STEP + 0.005, LEVEL_STEP - 0.005);
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)).toEqual({ key: 'terrain/grass/Summer', kind: 'full' });
  });

  it('a drop just under CLIFF_DROP is still a slope', () => {
    const g = withElevation(LEVEL_STEP + 0.01, LEVEL_STEP + 0.01 - CLIFF_DROP + 0.001);
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)?.kind).toBe('full');
  });

  it('a steep drop to a neighbour on the same level is not a cliff (no terrace edge there)', () => {
    const g: GroundGrid = { ...grid(['gg', 'gg']), elevation: (x, y) => (x === 0 && y === 0 ? 0.11 : 0.0) };
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)?.kind).toBe('full');
  });

  describe('real worlds and the real manifest, Y1 M1 day 2', () => {
    const manifestKeys = new Set<string>();
    for (const f of readdirSync('assets/manifest.d')) {
      if (!f.endsWith('.json')) continue;
      const j = JSON.parse(readFileSync(`assets/manifest.d/${f}`, 'utf8')) as { assets?: Record<string, unknown> };
      for (const k of Object.keys(j.assets ?? {})) manifestKeys.add(k);
    }
    const has = (k: string) => manifestKeys.has(k);
    const NO_ROADS = new Set<string>();
    const open = (world: World, entities: PlaceEntity[] = [], roads: ReadonlySet<string> = NO_ROADS) =>
      worldGroundGrid(world, { season: 'Spring', snowCover: OPENING_DRIFTS, entities, roads });
    /** Cliff tiles within `reach` tiles of the camp, as "x,y". */
    const cliffsNearCamp = (world: World, g: GroundGrid, reach: number): string[] => {
      const camp = campOrigin(world);
      const found: string[] = [];
      for (let y = camp.y - reach; y <= camp.y + reach; y++) {
        for (let x = camp.x - reach; x <= camp.x + reach; x++) {
          if (pickTerrain(g, x, y, 'Spring', has)?.kind === 'cliff') found.push(`${x},${y}`);
        }
      }
      return found;
    };
    const world = generateWorld(42);

    it.each([1, 2, 3, 5, 7, 14, 18, 42, 45, 100])('seed %s has a bank within view of the camp', (seed) => {
      const w = generateWorld(seed);
      // The opening view shows about 20 tiles to each side of the camp.
      expect(cliffsNearCamp(w, open(w), 20).length).toBeGreaterThanOrEqual(5);
    });

    it('gentle terrace edges stay slopes: only the steep hillsides break into banks', () => {
      const g = open(world);
      // With every terrace edge taken as a full-level drop, more tiles would be cliffs.
      const stepsOnly: GroundGrid = { ...g, elevation: undefined, bankCourses: undefined };
      const cliffs = cliffsNearCamp(world, g, 128).length;
      const edges = cliffsNearCamp(world, stepsOnly, 128).length;
      expect(cliffs).toBeGreaterThan(200);
      expect(cliffs).toBeLessThan(edges * 0.8);
    });

    it('a building, a road or a field on a terrace edge has no bank under it', () => {
      const cliffs = cliffsNearCamp(world, open(world), 20);
      const [x, y] = cliffs[Math.floor(cliffs.length / 2)].split(',').map(Number);
      const at = { id: 1, tx: x, ty: y, season: 'Spring', direction: 0, action: '' };
      const kindAt = (g: GroundGrid) => pickTerrain(g, x, y, 'Spring', has)?.kind;
      expect(kindAt(open(world))).toBe('cliff');
      expect(kindAt(open(world, [{ ...at, kind: 'building', buildingType: 'log_house' }]))).not.toBe('cliff');
      expect(kindAt(open(world, [{ ...at, kind: 'field' }]))).not.toBe('cliff');
      expect(kindAt(open(world, [], new Set([`${x},${y}`])))).toBe('road');
      // A tree or a villager standing there levels nothing.
      expect(kindAt(open(world, [{ ...at, kind: 'tree' }]))).toBe('cliff');
    });
  });
});

describe('pickTerrain: roads', () => {
  const ROADS = (k: string) => SUMMER(k) || /^terrain-road\/Summer\/\d+$/.test(k);

  it('a road tile picks the piece joining its road neighbours (edge bits N1 E2 S4 W8)', () => {
    const g = grid(['gRg', 'RRR', 'gRg']);
    expect(pickTerrain(g, 1, 1, 'Summer', ROADS)).toEqual({ key: 'terrain-road/Summer/15', kind: 'road' });
    const bits = ROAD_NEIGHBOURS.map(([dx, dy], i) => (g.road(1 + dx, 1 + dy) ? 1 << i : 0));
    expect(bits.reduce((a, b) => a | b, 0)).toBe(15);
  });

  it('a straight road and a dead end get different pieces', () => {
    const g = grid(['gRg', 'gRg', 'gRg']);
    const mid = pickTerrain(g, 1, 1, 'Summer', ROADS)!.key;
    const end = pickTerrain(g, 1, 0, 'Summer', ROADS)!.key;
    expect(mid).not.toBe(end);
  });

  it('a road in a season without road art borrows the summer road', () => {
    const has = (k: string) => ROADS(k) || k === 'terrain/grass/Winter';
    expect(pickTerrain(grid(['R']), 0, 0, 'Winter', has)?.key).toBe('terrain-road/Summer/0');
  });
});

describe('pickTerrain: roads and cliffs under spring snow', () => {
  // Spring has snow ground but no road or cliff art; Summer's are green.
  const has = (k: string) =>
    k === 'terrain/snow/Spring' ||
    k === 'terrain/grass/Spring' ||
    /^terrain-(road|cliff)\/(Summer|Winter)\/\d+$/.test(k);
  const snowy = (ground: Ground, levels?: number[][]): GroundGrid => ({
    ...grid(['RR', 'RR'], levels),
    ground: (x, y) => (x >= 0 && y >= 0 && x < 2 && y < 2 ? ground : null),
  });

  it('a road on snow ground borrows the snowy winter road, not the green summer one', () => {
    expect(pickTerrain(snowy('snow'), 0, 0, 'Spring', has)?.key).toBe('terrain-road/Winter/6');
    // Bare spring ground keeps the summer road.
    expect(pickTerrain(snowy('grass'), 0, 0, 'Spring', has)?.key).toBe('terrain-road/Summer/6');
  });

  it('a terrace edge on snow ground borrows the snowy winter cliff', () => {
    const levels = [
      [1, 0],
      [0, 0],
    ];
    const roadless = (ground: Ground): GroundGrid => ({ ...snowy(ground, levels), road: () => false });
    expect(pickTerrain(roadless('snow'), 0, 0, 'Spring', has)?.key).toBe('terrain-cliff/Winter/8');
    expect(pickTerrain(roadless('grass'), 0, 0, 'Spring', has)?.key).toBe('terrain-cliff/Summer/8');
  });

  it('a road climbs a terrace edge as a road, not under a bank', () => {
    const levels = [
      [1, 0],
      [0, 0],
    ];
    expect(pickTerrain(snowy('grass', levels), 0, 0, 'Spring', has)?.key).toBe('terrain-road/Summer/6');
  });
});

describe('water reads as water: never a grass terrace, never snow or ice outside winter', () => {
  const CLIFFS = (k: string) => SUMMER(k) || /^terrain-cliff\/(Summer|Winter)\/\d+$/.test(k);

  it('a river tile stepping down a terrace draws water, not the grass cliff', () => {
    // A river running east drops a level between x=1 and x=2.
    const g = grid(
      ['wwww', 'wwww', 'wwww'],
      [
        [1, 1, 0, 0],
        [1, 1, 0, 0],
        [1, 1, 0, 0],
      ],
    );
    const pick = pickTerrain(g, 1, 1, 'Summer', CLIFFS);
    expect(pick?.key).toBe('terrain/water/Summer');
  });

  it('a bank tile whose low corners touch water draws the shore, not a dry terrace', () => {
    // Grass at level 1 above a lake at level 0: (0,0)'s east corners are water.
    const g = grid(
      ['gw', 'gw'],
      [
        [1, 0],
        [1, 0],
      ],
    );
    expect(pickTerrain(g, 0, 0, 'Summer', CLIFFS)).toEqual({ key: 'terrain-edge/grass-water/Summer/10', kind: 'edge' });
  });

  it('spring water under heavy snow never picks a snow, ice-shore or winter frame', () => {
    // Spring art plus every winter piece, so a wrong borrow is possible.
    const has = (k: string) =>
      keys('Spring', ['grass', 'water', 'snow'], ['grass-water', 'grass-snow'])(k) ||
      keys('Winter', ['grass', 'water'], ['snow-water', 'grass-water'])(k) ||
      /^terrain-cliff\/(Summer|Winter)\/\d+$/.test(k);
    const rows = ['sssss', 'swwws', 'swwws', 'swwws', 'sssss'];
    const levels = [
      [1, 1, 1, 1, 1],
      [1, 1, 1, 0, 1],
      [1, 1, 0, 0, 1],
      [1, 0, 0, 0, 1],
      [1, 1, 1, 1, 1],
    ];
    const g = grid(rows, levels);
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 3; x++) {
        const key = pickTerrain(g, x, y, 'Spring', has)?.key ?? '';
        expect(key, `(${x},${y})`).toMatch(/water/);
        expect(key, `(${x},${y})`).not.toMatch(/snow|Winter/);
      }
    }
  });

  describe('seed 42 with the real manifest, Y1 M1 day 2 (opening drifts on the ground)', () => {
    const manifestKeys = new Set<string>();
    for (const f of readdirSync('assets/manifest.d')) {
      if (!f.endsWith('.json')) continue;
      const j = JSON.parse(readFileSync(`assets/manifest.d/${f}`, 'utf8')) as { assets?: Record<string, unknown> };
      for (const k of Object.keys(j.assets ?? {})) manifestKeys.add(k);
    }
    const has = (k: string) => manifestKeys.has(k);
    const world = generateWorld(42);
    const cover = OPENING_DRIFTS; // at least the day-2 cover, so drifts lie beside the water

    it('every spring water tile draws real water art, never a snow or ice frame', () => {
      const g = worldGroundGrid(world, { season: 'Spring', snowCover: cover, entities: [], roads: new Set() });
      let water = 0;
      const wrong: string[] = [];
      for (let y = 0; y < world.height; y++) {
        for (let x = 0; x < world.width; x++) {
          if (g.ground(x, y) !== 'water') continue;
          water += 1;
          const key = pickTerrain(g, x, y, 'Spring', has)?.key ?? 'none';
          if (!/water/.test(key) || /snow|Winter/.test(key)) wrong.push(`${x},${y}:${key}`);
        }
      }
      expect(water).toBeGreaterThan(100);
      expect(wrong.slice(0, 5)).toEqual([]);
    });

    it('every land tile with a water corner draws a shore', () => {
      const g = worldGroundGrid(world, { season: 'Spring', snowCover: cover, entities: [], roads: new Set() });
      const dry: string[] = [];
      for (let y = 0; y < world.height; y++) {
        for (let x = 0; x < world.width; x++) {
          const own = g.ground(x, y);
          if (own === null || own === 'water' || g.road(x, y)) continue;
          const wet = [
            [x, y],
            [x + 1, y],
            [x, y + 1],
            [x + 1, y + 1],
          ].some(([vx, vy]) => vertexGround(g, vx, vy) === 'water');
          if (!wet) continue;
          const key = pickTerrain(g, x, y, 'Spring', has)?.key ?? 'none';
          if (!/water/.test(key)) dry.push(`${x},${y}:${key}`);
        }
      }
      expect(dry.slice(0, 5)).toEqual([]);
    });
  });
});

describe('waterDepth and waterTint: deep water is darker and ripples, shores stay as painted', () => {
  it('depth counts tiles to the nearest land, capped, and is -1 off the water', () => {
    const g = grid(['gwwwwwww', 'gwwwwwww', 'gwwwwwww', 'gwwwwwww', 'gwwwwwww']);
    expect(waterDepth(g, 0, 2)).toBe(-1);
    expect(waterDepth(g, 1, 2)).toBe(1);
    expect(waterDepth(g, 2, 2)).toBe(2);
    expect(waterDepth(g, 3, 2)).toBe(3);
    expect(waterDepth(g, 7, 2)).toBe(WATER_DEPTH_MAX);
  });

  it('the map edge is not a shore', () => {
    expect(waterDepth(grid(['www', 'www', 'www']), 0, 0)).toBe(WATER_DEPTH_MAX);
  });

  const lum = (c: number) => ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255);

  it('a shore tile (depth 0) is drawn untinted: its grass must keep its colour', () => {
    expect(waterTint(0, 5, 5, 0)).toBe(0xffffff);
    expect(waterTint(0, 5, 5, 1234)).toBe(0xffffff);
    expect(waterTint(-1, 5, 5, 1234)).toBe(0xffffff);
  });

  it('deeper water is darker on average over a ripple cycle', () => {
    const mean = (d: number) => {
      let s = 0;
      for (let t = 0; t < 8000; t += 50) s += lum(waterTint(d, 3, 4, t));
      return s / 160;
    };
    expect(mean(1)).toBeGreaterThan(mean(2));
    expect(mean(2)).toBeGreaterThan(mean(WATER_DEPTH_MAX));
  });

  it('ripples: a water tile changes over time, and neighbours are out of phase', () => {
    const seen = new Set<number>();
    for (let t = 0; t < 4000; t += 100) seen.add(waterTint(2, 3, 4, t));
    expect(seen.size).toBeGreaterThan(3);
    expect(waterTint(2, 3, 4, 0)).not.toBe(waterTint(2, 6, 4, 0));
  });

  it('the ripple is subtle: no step brightens water to white or darkens it to black', () => {
    for (let t = 0; t < 8000; t += 37) {
      for (const d of [1, 2, WATER_DEPTH_MAX]) {
        const c = waterTint(d, 7, 2, t);
        expect(lum(c)).toBeGreaterThan(lum(0x999999));
        expect(lum(c)).toBeLessThan(lum(0xffffff));
      }
    }
  });
});

describe('terrainLevels: elevation in terrace steps', () => {
  it('quantises elevation by LEVEL_STEP', () => {
    const lv = terrainLevels([0, LEVEL_STEP * 1.5, LEVEL_STEP * 2.2], 3, 1);
    expect([...lv]).toEqual([0, 1, 2]);
  });

  it('never lets two neighbours (diagonals too) differ by more than one level', () => {
    const elev = [0, 0, 0, 0, 0.99, 0, 0, 0, 0];
    const lv = terrainLevels(elev, 3, 3);
    expect(lv[4]).toBe(1); // a spike is cut down to one step above its neighbours
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++)
        for (const [dx, dy] of [
          [1, 0],
          [0, 1],
          [1, 1],
          [-1, 1],
        ]) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx > 2 || ny > 2) continue;
          expect(Math.abs(lv[y * 3 + x] - lv[ny * 3 + nx])).toBeLessThanOrEqual(1);
        }
  });
});

describe('snowLine: where snow lies, from the climate snow cover', () => {
  it('no snow cover means no snow anywhere; deep cover reaches the valleys', () => {
    expect(snowLine(0)).toBeGreaterThan(1);
    expect(snowLine(0.5)).toBeLessThan(1);
    expect(snowLine(0.5)).toBeGreaterThan(snowLine(1.5));
    expect(snowLine(100)).toBeLessThanOrEqual(0);
  });
});

describe('snow drifts: thin cover leaves patches below the snow line, not just white hilltops', () => {
  /** A flat lowland N x N, every tile far below any thin-cover snow line. */
  function lowland(n: number): World {
    const tiles: Tile[] = [];
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        tiles.push({
          x,
          y,
          elevation: 0.3,
          terrain: 'grass',
          river: false,
          lake: false,
          fertility: 0.5,
          moisture: 0.5,
          forestDensity: 0,
          forestAge: 0,
          deposit: 'none',
          meadow: false,
          wildFood: false,
        });
      }
    return {
      seed: 0,
      width: n,
      height: n,
      tiles,
      getTile: (x, y) => (x >= 0 && y >= 0 && x < n && y < n ? tiles[y * n + x] : undefined),
    };
  }
  const N = 96;
  const world = lowland(N);
  const snowAt = (season: string, snowCover: number) => {
    const g = worldGroundGrid(world, { season, snowCover, entities: [], roads: new Set() });
    return (x: number, y: number) => g.ground(x, y) === 'snow';
  };
  const share = (season: string, snowCover: number) => {
    const at = snowAt(season, snowCover);
    let n = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (at(x, y)) n += 1;
    return n / (N * N);
  };

  it('a thaw (cover 0.7) leaves drifts on about a tenth of the lowland', () => {
    expect(0.7).toBeLessThan(2 * (1 - 0.3)); // the snow line itself stays above this lowland
    const s = share('Spring', 0.7);
    expect(s).toBeGreaterThan(0.05);
    expect(s).toBeLessThan(0.2);
  });

  it('drifts grow with the cover and vanish with it, and never lie in Summer', () => {
    expect(share('Spring', 0)).toBe(0);
    expect(share('Summer', 1)).toBe(0);
    expect(share('Autumn', 0.3)).toBeLessThan(share('Autumn', 0.7));
    expect(share('Autumn', 0.7)).toBeLessThan(share('Autumn', 1.2));
    expect(driftShare(0)).toBe(0);
    expect(driftShare(1)).toBeLessThan(driftShare(2));
  });

  it('drifts are clumped patches, not scattered single tiles', () => {
    const at = snowAt('Spring', 0.7);
    let snow = 0;
    let withNeighbour = 0;
    for (let y = 1; y < N - 1; y++)
      for (let x = 1; x < N - 1; x++) {
        if (!at(x, y)) continue;
        snow += 1;
        if (at(x + 1, y) || at(x - 1, y) || at(x, y + 1) || at(x, y - 1)) withNeighbour += 1;
      }
    expect(snow).toBeGreaterThan(0);
    expect(withNeighbour / snow).toBeGreaterThan(0.85);
  });

  it('a drift stays put from day to day as it shrinks: thinner cover is a subset', () => {
    const thick = snowAt('Spring', 0.85);
    const thin = snowAt('Spring', 0.57);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (thin(x, y)) expect(thick(x, y)).toBe(true);
  });

  it('drift rims are ragged, not long straight diamond edges', () => {
    // Each grid axis is a screen diagonal: a run of snow tiles whose
    // neighbour on the same side is all grass draws one straight white edge
    // (the "missing texture" diamonds of the Y1 M1 frame).
    // Drifts on the grid-aligned noise lattice had ~30% of their rim in
    // straight runs of 4+ tiles and runs up to 12 long.
    for (const cover of [0.3, 0.7, 1.2]) {
      const at = snowAt('Spring', cover);
      let longest = 0;
      let rim = 0;
      let inLongRuns = 0;
      for (const [dx, dy] of [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
      ]) {
        for (let a = 1; a < N - 1; a++) {
          let run = 0;
          for (let b = 1; b < N; b++) {
            const [x, y] = dy !== 0 ? [b, a] : [a, b];
            if (b < N - 1 && at(x, y) && !at(x + dx, y + dy)) {
              run += 1;
              rim += 1;
              longest = Math.max(longest, run);
            } else {
              if (run >= 4) inLongRuns += run;
              run = 0;
            }
          }
        }
      }
      expect(rim, `cover ${cover}`).toBeGreaterThan(50);
      expect(inLongRuns / rim, `cover ${cover}: rim in straight runs of 4+`).toBeLessThan(0.1);
      expect(longest, `cover ${cover}`).toBeLessThanOrEqual(8);
    }
  });

  it('a warmer day draws fewer snow tiles on the same ground', () => {
    const tiles = (t: number) => {
      const at = snowAt('Spring', meltedSnowCover(0.7, t, 'Spring'));
      let n = 0;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (at(x, y)) n += 1;
      return n;
    };
    expect(tiles(1)).toBeGreaterThan(tiles(3));
    expect(tiles(3)).toBeGreaterThan(tiles(4.5));
    expect(tiles(6)).toBe(0);
  });
});

describe('meltedSnowCover: snow the ground art shows falls as the day warms', () => {
  it('thin spring and autumn snow fades from full at 0 C to none above 5 C', () => {
    for (const season of ['Spring', 'Autumn']) {
      expect(meltedSnowCover(0.6, -3, season)).toBe(0.6);
      expect(meltedSnowCover(0.6, 0, season)).toBe(0.6);
      let last = Infinity;
      for (let t = 0; t <= 8; t += 0.5) {
        const c = meltedSnowCover(0.6, t, season);
        expect(c, `${season} ${t} C`).toBeLessThanOrEqual(last);
        last = c;
      }
      expect(meltedSnowCover(0.6, 3, season)).toBeGreaterThan(0);
      expect(meltedSnowCover(0.6, 3, season)).toBeLessThan(0.6);
      expect(meltedSnowCover(0.6, 5.1, season)).toBe(0);
      expect(meltedSnowCover(0.6, 9, season)).toBe(0);
    }
  });

  it('winter keeps its snow through a thaw day; no cover stays no cover', () => {
    expect(meltedSnowCover(3, 6, 'Winter')).toBe(3);
    expect(meltedSnowCover(0, -10, 'Spring')).toBe(0);
  });
});
