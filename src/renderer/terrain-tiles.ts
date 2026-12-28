/**
 * Terrain autotile picker: which manifest tile a floor tile draws.
 *
 * Ground (assets/manifest.d/terrain-transitions.json, PixelLab connectable
 * tilesets) follows PixelLab's corner rule: every tile CORNER shows one
 * ground, and a tile whose corners differ draws the transition tile with that
 * corner mask, NW<<3 | NE<<2 | SW<<1 | SE (set bit = the pair's first ground).
 * A corner shows the highest-ranked ground of the (up to) four tiles sharing
 * it (GROUND_RANK), so water always gets a shore and a lone dirt or field tile
 * is drawn whole. In a real world natural dirt is patchier than that: grass
 * grows back over some of its corners (bare-ground.ts), so a patch reads as
 * worn ground and only field soil has furrows and straight edges.
 *
 * Keys (game-id.ts convention, extended here):
 *
 *   terrain/<ground>/<season>                  solid tile
 *   terrain-edge/<first>-<second>/<season>/<m>  corner transition, mask m
 *   terrain-cliff/<season>/<m>                  terrace edge, set bit = high corner
 *   terrain-road/<season>/<m>                   road piece, edge bits N1 E2 S4 W8
 *
 * When a pair has no tileset in this season, the lower-ranked mergeable ground
 * folds into its MERGE_INTO target (dirt beside water becomes a grassy bank;
 * snow where the season has no snow tile becomes that season's grass, which
 * in winter already is snow). A transition is never borrowed from another
 * season; a solid tile, cliff or road may fall back to Summer. A cliff or
 * road on snow ground first borrows the (snowy) Winter piece, so a road
 * through spring snow is not a green strip.
 *
 * Elevation is drawn in terraces of LEVEL_STEP (terrainLevels): neighbouring
 * tiles differ by at most one level, and a tile with some corners lower than
 * itself draws the terrace tile for that mask (set bit = high corner). The
 * PixelLab terrace set paints both levels and the bank between them inside
 * one flat diamond, so nothing is lifted on screen. Only an edge where the
 * ground falls CLIFF_DROP or more across the tile is a cliff; a gentler step
 * is a slope and draws as plain ground. A mask the set lacks
 * (PixelLab returned no mask-3 tile) is drawn as plain ground.
 *
 * Pure: no PixiJS, no DOM.
 */
import type { World } from '../sim/worldgen.js';
import { cornerIsBare } from './bare-ground.js';
import type { PlaceEntity } from './frame.js';
import { hash01 } from './tile-noise.js';

export type Ground = 'grass' | 'dirt' | 'water' | 'snow' | 'tilled' | 'planted';

/** Which ground wins a shared corner: higher wins. */
export const GROUND_RANK: Readonly<Record<Ground, number>> = {
  grass: 0,
  dirt: 1,
  tilled: 2,
  planted: 3,
  snow: 4,
  water: 5,
};

/** Where a ground folds when its transition is missing (water and grass never fold). */
export const MERGE_INTO: Readonly<Partial<Record<Ground, Ground>>> = {
  planted: 'tilled',
  tilled: 'grass',
  dirt: 'grass',
  snow: 'grass',
};

/** Elevation (0..1) per terrace level. */
export const LEVEL_STEP = 0.125;

/** Least elevation a terrace edge must fall across one tile to draw as a
 *  cliff: half a level. The cliff art paints a whole bank inside one flat
 *  diamond; on a gentler slope a run of those banks reads as a stone wall
 *  across open grass, so a softer level step is a slope, drawn as plain
 *  ground (there is no slope art). Generated relief is rolling (about 0.04 a
 *  tile at its steepest), so worldgen maps draw no cliffs today. */
export const CLIFF_DROP = LEVEL_STEP / 2;

/** Road edge bits N1 E2 S4 W8 as tile offsets. PixelLab's isometric path set
 *  names its diamond edges by compass with north at the top-right edge, which
 *  is the -ty neighbour on our grid (see the manifest's road entries). */
export const ROAD_NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], // N: top-right edge
  [1, 0], // E: bottom-right edge
  [0, 1], // S: bottom-left edge
  [-1, 0], // W: top-left edge
];

/** Snow cover (climate units) at which snow reaches elevation 0. */
const SNOW_FULL = 2;

const FALLBACK_SEASON = 'Summer';

export interface GroundGrid {
  readonly width: number;
  readonly height: number;
  /** Ground of a tile, null outside the map. */
  ground(tx: number, ty: number): Ground | null;
  /** Terrace level of a tile (terrainLevels). */
  level(tx: number, ty: number): number;
  /** Raw elevation (0..1) of a tile; without it a level step counts as a
   *  full LEVEL_STEP drop. */
  elevation?(tx: number, ty: number): number;
  road(tx: number, ty: number): boolean;
  /** Whether natural dirt lies bare at vertex (vx, vy), with `dirtAround`
   *  dirt tiles sharing it, or is grown over; without it dirt is always bare. */
  bare?(vx: number, vy: number, dirtAround: number): boolean;
}

/** Every pick is drawn on the flat 2:1 grid: a PixelLab terrace tile draws
 *  both levels and the bank between them inside its own diamond. */
export interface TerrainPick {
  key: string;
  kind: 'full' | 'edge' | 'cliff' | 'road';
}

type Corners = [Ground, Ground, Ground, Ground]; // NW, NE, SW, SE

/** Elevation at or above which snow lies, for the climate's snow cover. */
export function snowLine(snowCover: number): number {
  return snowCover <= 0 ? Infinity : 1 - snowCover / SNOW_FULL;
}

/** Share of the ground below the snow line still under drifts at full cover. */
const DRIFT_SHARE_MAX = 0.3;

/** Share of the ground below the snow line that holds a drift: thin cover is
 *  not only a white hilltop but patches left in hollows and shade everywhere,
 *  so a thaw shows snow wherever the camera is, whatever the camp's height. */
export function driftShare(snowCover: number): number {
  if (!(snowCover > 0)) return 0;
  return DRIFT_SHARE_MAX * Math.min(1, snowCover / SNOW_FULL);
}

/** Drift blobs are DRIFT_CELL tiles across (value noise lattice). */
const DRIFT_CELL = 4;
/** Measured quantiles of driftValue on a 256x256 map: [share above, value]. */
const DRIFT_QUANTILES: ReadonlyArray<readonly [number, number]> = [
  [0, 1.05],
  [0.02, 0.914],
  [0.05, 0.856],
  [0.1, 0.795],
  [0.15, 0.747],
  [0.2, 0.707],
  [0.3, 0.636],
];

/** Smooth value noise in 0..1: clumps of DRIFT_CELL tiles, fixed per tile. */
export function driftNoise(tx: number, ty: number): number {
  const gx = Math.floor(tx / DRIFT_CELL);
  const gy = Math.floor(ty / DRIFT_CELL);
  const fx = (tx - gx * DRIFT_CELL + 0.5) / DRIFT_CELL;
  const fy = (ty - gy * DRIFT_CELL + 0.5) / DRIFT_CELL;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash01(gx, gy) + (hash01(gx + 1, gy) - hash01(gx, gy)) * sx;
  const b = hash01(gx, gy + 1) + (hash01(gx + 1, gy + 1) - hash01(gx, gy + 1)) * sx;
  return a + (b - a) * sy;
}

/** Per-tile jitter on the drift value: frays what is left of a straight rim. */
const DRIFT_JITTER = 0.1;

/** What a drift threshold cuts: driftNoise on a lattice turned 45 degrees,
 *  plus DRIFT_JITTER. Value noise contours follow its lattice; on the tile
 *  grid those are long straight runs of rim, which the flat white snow art
 *  draws as hard white diamonds. Turned, the rims step across the grid and
 *  draw as ragged patches. Fixed per tile, so a shrinking drift only ever
 *  loses tiles. */
export function driftValue(tx: number, ty: number): number {
  const sample = driftNoise((tx - ty) * Math.SQRT1_2, (tx + ty) * Math.SQRT1_2);
  return sample + DRIFT_JITTER * (hash01(tx - 31337, ty + 31337) - 0.5);
}

/** Air temperature (C) above which thin snow starts to melt off the art. */
const MELT_START_C = 0;
/** Air temperature (C) at and above which no thin snow is drawn. */
const MELT_GONE_C = 5;

/** Snow cover the ground art shows on a day of `temperature` C: in Spring and
 *  Autumn the cover fades from full at MELT_START_C to none at MELT_GONE_C, so
 *  a mild rainy spring day is green, not green with white diamonds. Winter
 *  keeps its snow through a thaw day (the sim's cover is the deep pack). */
export function meltedSnowCover(cover: number, temperature: number, season: string): number {
  if (!(cover > 0)) return 0;
  if (season === 'Winter' || !(temperature > MELT_START_C)) return cover;
  if (temperature >= MELT_GONE_C) return 0;
  return cover * (1 - (temperature - MELT_START_C) / (MELT_GONE_C - MELT_START_C));
}

/** driftValue above which `share` of the tiles lie. */
function driftThreshold(share: number): number {
  if (share <= 0) return Infinity;
  for (let i = 1; i < DRIFT_QUANTILES.length; i++) {
    const [s1, v1] = DRIFT_QUANTILES[i];
    if (share <= s1) {
      const [s0, v0] = DRIFT_QUANTILES[i - 1];
      return v0 + ((v1 - v0) * (share - s0)) / (s1 - s0);
    }
  }
  return DRIFT_QUANTILES[DRIFT_QUANTILES.length - 1][1];
}

/** Terrace level per tile: elevation / LEVEL_STEP, then cut down so no two
 *  neighbours (diagonals included) differ by more than one level. */
export function terrainLevels(elevation: ArrayLike<number>, width: number, height: number): Int8Array {
  const lv = new Int8Array(width * height);
  for (let i = 0; i < lv.length; i++) lv[i] = Math.max(0, Math.floor(elevation[i] / LEVEL_STEP));
  // Lowering only: repeat forward and backward sweeps until stable (two
  // passes settle any map whose relief is a few levels).
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < lv.length; k++) {
        const i = pass === 0 ? k : lv.length - 1 - k;
        const x = i % width;
        const y = (i - x) / width;
        let cap: number = lv[i];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            cap = Math.min(cap, lv[ny * width + nx] + 1);
          }
        }
        if (cap < lv[i]) {
          lv[i] = cap;
          changed = true;
        }
      }
    }
  }
  return lv;
}

/** Field soil: fenced, so it never spills onto the tiles around a field. */
const FIELD_SOIL: ReadonlySet<Ground> = new Set(['tilled', 'planted']);

/** Ground shown at vertex (vx, vy), the top (NW) corner of tile (vx, vy).
 *  `soil` false: as a tile outside a field sees it, ignoring field soil (a
 *  field's soil ends at its fence; the field tile itself draws it whole).
 *  Natural dirt is grown over with grass where the grid says so (`bare`). */
export function vertexGround(g: GroundGrid, vx: number, vy: number, soil = true): Ground {
  let best: Ground | null = null;
  let dirt = 0;
  for (const [tx, ty] of [
    [vx - 1, vy - 1],
    [vx, vy - 1],
    [vx - 1, vy],
    [vx, vy],
  ]) {
    const ground = g.ground(tx, ty);
    if (!ground || (!soil && FIELD_SOIL.has(ground))) continue;
    if (ground === 'dirt') dirt++;
    if (best === null || GROUND_RANK[ground] > GROUND_RANK[best]) best = ground;
  }
  if (best === 'dirt' && (nearWater(g, vx, vy) || (g.bare && !g.bare(vx, vy, dirt)))) return 'grass';
  return best ?? 'grass';
}

/** Whether a tile sharing vertex (vx, vy) has water on a corner. There is no
 *  dirt-water art, so that tile draws its dirt as grass; the vertex must then
 *  be grass to its neighbours too, or their earth ends on a straight line. */
function nearWater(g: GroundGrid, vx: number, vy: number): boolean {
  for (let ty = vy - 2; ty <= vy + 1; ty++) {
    for (let tx = vx - 2; tx <= vx + 1; tx++) if (g.ground(tx, ty) === 'water') return true;
  }
  return false;
}

/** Corner mask with a set bit wherever `first` is: NW<<3 | NE<<2 | SW<<1 | SE. */
export function cornerMask(corners: readonly Ground[], first: Ground): number {
  return corners.reduce((m, c, i) => (c === first ? m | (8 >> i) : m), 0);
}

/** Lowest corner level of the vertex (vx, vy). */
function vertexLevel(g: GroundGrid, vx: number, vy: number): number {
  let low = Infinity;
  for (const [tx, ty] of [
    [vx - 1, vy - 1],
    [vx, vy - 1],
    [vx - 1, vy],
    [vx, vy],
  ]) {
    if (g.ground(tx, ty) !== null) low = Math.min(low, g.level(tx, ty));
  }
  return low;
}

/** Largest elevation fall from (tx, ty) to a neighbour (diagonals included)
 *  on a lower terrace level: the drop its terrace edge stands for. */
function steepestDrop(g: GroundGrid, tx: number, ty: number): number {
  const level = g.level(tx, ty);
  const elev = (x: number, y: number) => g.elevation?.(x, y) ?? g.level(x, y) * LEVEL_STEP;
  let drop = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (g.ground(nx, ny) === null || g.level(nx, ny) >= level) continue;
      drop = Math.max(drop, elev(tx, ty) - elev(nx, ny));
    }
  }
  return drop;
}

/** Season whose road and cliff art lies under snow: a snow-covered tile in a
 *  season without its own piece borrows this before the green fallback. */
const SNOW_SEASON = 'Winter';

function seasonal(
  has: (key: string) => boolean,
  season: string,
  make: (s: string) => string,
  snowy = false,
): string | null {
  const order = [season];
  if (snowy && !order.includes(SNOW_SEASON)) order.push(SNOW_SEASON);
  if (!order.includes(FALLBACK_SEASON)) order.push(FALLBACK_SEASON);
  for (const s of order) {
    if (has(make(s))) return make(s);
  }
  return null;
}

/** Solid tile of a ground, folding it while the season has no tile for it. */
function solid(has: (key: string) => boolean, ground: Ground, season: string): string | null {
  for (let g: Ground | undefined = ground; g; g = MERGE_INTO[g]) {
    const key = seasonal(has, season, (s) => `terrain/${g}/${s}`);
    if (key) return key;
  }
  return null;
}

function groundPick(has: (key: string) => boolean, own: Ground, start: Corners, season: string): TerrainPick | null {
  // Without a snow tile this season, snow is drawn as grass: folded before any
  // pair is sought, or the dirt would fold first and end on a straight line.
  const snowTile = seasonal(has, season, (s) => `terrain/snow/${s}`) !== null;
  const corners = start.map((c) => (c === 'snow' && !snowTile ? 'grass' : c)) as Corners;
  for (;;) {
    const kinds = [...new Set(corners)];
    if (kinds.length === 1) {
      const key = solid(has, kinds[0], season);
      return key ? { key, kind: 'full' } : null;
    }
    if (kinds.length === 2) {
      const [a, b] = kinds;
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        const key = `terrain-edge/${first}-${second}/${season}/${cornerMask(corners, first)}`;
        if (has(key)) return { key, kind: 'edge' };
      }
    }
    // Fold the lowest-ranked ground that can fold, then try again.
    const foldable = kinds.filter((k) => MERGE_INTO[k]).sort((x, y) => GROUND_RANK[x] - GROUND_RANK[y]);
    if (foldable.length === 0) {
      const key = solid(has, own, season);
      return key ? { key, kind: 'full' } : null;
    }
    const from = foldable[0];
    const to = MERGE_INTO[from]!;
    for (let i = 0; i < 4; i++) if (corners[i] === from) corners[i] = to;
  }
}

/** The tile to draw at (tx, ty), or null to draw the placeholder. */
export function pickTerrain(
  g: GroundGrid,
  tx: number,
  ty: number,
  season: string,
  has: (key: string) => boolean,
): TerrainPick | null {
  const own = g.ground(tx, ty);
  if (own === null) return null;
  const level = g.level(tx, ty);
  const snowy = own === 'snow';

  // Terraces: a tile with some corners lower than itself is a terrace edge.
  // (All corners lower is a one-tile knoll: drawn as plain ground.)
  // Water and its shore never draw a terrace: the cliff art is dry grass on
  // both levels, so a river stepping down a terrace, or a lake below a bank,
  // would read as a green band across the water.
  const vertices: [number, number][] = [
    [tx, ty],
    [tx + 1, ty],
    [tx, ty + 1],
    [tx + 1, ty + 1],
  ];
  const corners = vertices.map(([vx, vy]) => vertexGround(g, vx, vy, FIELD_SOIL.has(own))) as Corners;
  const wet = corners.includes('water');
  const high = vertices.map(([vx, vy]) => vertexLevel(g, vx, vy) >= level);
  const cliffMask = high.reduce((m, h, i) => (h ? m | (8 >> i) : m), 0);
  if (!wet && cliffMask !== 0 && cliffMask !== 15 && steepestDrop(g, tx, ty) >= CLIFF_DROP) {
    const key = seasonal(has, season, (s) => `terrain-cliff/${s}/${cliffMask}`, snowy);
    if (key) return { key, kind: 'cliff' };
  }

  if (g.road(tx, ty)) {
    const mask = ROAD_NEIGHBOURS.reduce((m, [dx, dy], i) => (g.road(tx + dx, ty + dy) ? m | (1 << i) : m), 0);
    const key = seasonal(has, season, (s) => `terrain-road/${s}/${mask}`, snowy);
    if (key) return { key, kind: 'road' };
  }

  return groundPick(has, own, corners, season);
}

/** Depth steps the renderer shades open water by (waterTint). */
export const WATER_DEPTH_MAX = 3;

/** How far open water lies from land: 1 for water beside a shore tile, up
 *  to WATER_DEPTH_MAX; -1 for a tile that is not water. The map edge is not
 *  a shore. Measured in tile rings (diagonals count as adjacent). */
export function waterDepth(g: GroundGrid, tx: number, ty: number): number {
  if (g.ground(tx, ty) !== 'water') return -1;
  for (let d = 1; d < WATER_DEPTH_MAX; d++) {
    for (let dy = -d; dy <= d; dy++) {
      for (let dx = -d; dx <= d; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
        const n = g.ground(tx + dx, ty + dy);
        if (n !== null && n !== 'water') return d;
      }
    }
  }
  return WATER_DEPTH_MAX;
}

/** Terrace levels per world, computed once (worlds are immutable terrain). */
const LEVELS = new WeakMap<World, Int8Array>();

function worldLevels(world: World): Int8Array {
  let lv = LEVELS.get(world);
  if (!lv) {
    const elev = new Float64Array(world.width * world.height);
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) elev[y * world.width + x] = world.getTile(x, y)?.elevation ?? 0;
    }
    lv = terrainLevels(elev, world.width, world.height);
    LEVELS.set(world, lv);
  }
  return lv;
}

export interface WorldGroundOptions {
  season: string;
  /** Climate snow cover (render state); snow lies above snowLine(snowCover)
   *  and in drift patches (driftShare) below it. */
  snowCover: number;
  /** Field tiles: fallow fields are tilled soil, sown ones planted. */
  entities: ReadonlyArray<PlaceEntity>;
  /** Road tiles as "x,y". */
  roads: ReadonlySet<string>;
}

/** The ground grid the renderer draws for a world, its fields, roads and snow. */
export function worldGroundGrid(world: World, opts: WorldGroundOptions): GroundGrid {
  const lv = worldLevels(world);
  const fields = new Map<string, Ground>();
  for (const e of opts.entities) {
    if (e.kind === 'field') fields.set(`${e.tx},${e.ty}`, !e.crop || e.stage === 'fallow' ? 'tilled' : 'planted');
  }
  const summer = opts.season === 'Summer';
  const line = summer ? Infinity : snowLine(opts.snowCover);
  const drift = summer ? Infinity : driftThreshold(driftShare(opts.snowCover));
  return {
    width: world.width,
    height: world.height,
    ground(tx, ty) {
      const tile = world.getTile(tx, ty);
      if (!tile) return null;
      if (tile.terrain === 'water') return 'water';
      if (tile.elevation >= line || driftValue(tx, ty) >= drift) return 'snow';
      return fields.get(`${tx},${ty}`) ?? tile.terrain;
    },
    level: (tx, ty) => (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height ? 0 : lv[ty * world.width + tx]),
    elevation: (tx, ty) => world.getTile(tx, ty)?.elevation ?? 0,
    road: (tx, ty) => opts.roads.has(`${tx},${ty}`),
    bare: cornerIsBare,
  };
}
