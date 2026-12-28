/**
 * Terraces: worldgen's rolling heightmap as stepped ground. A hillside rises
 * about 0.01 a tile, far too little to see on a flat 2:1 grid, so the renderer
 * cuts it into levels: a bank of earth and rock where a hill is steep, a slope
 * (plain ground) where it is gentle. Presentation only: the sim walks, builds
 * and farms on the heightmap as it is.
 *
 * Pure: no PixiJS, no DOM.
 */
import type { World } from '../sim/worldgen.js';
import { buildingFootprint } from './atlas.js';
import type { PlaceEntity } from './frame.js';

/** Elevation (0..1) per terrace level. */
export const LEVEL_STEP = 0.125;

/** Least elevation a terrace edge must fall across one tile to draw as a
 *  cliff: half a level. A softer level step is a slope, drawn as plain ground:
 *  a run of banks on it would read as a wall across open grass. */
export const CLIFF_DROP = LEVEL_STEP / 2;

/** Height of the highest bank, in courses of wall (scripts/cliff-tiles.js). */
export const BANK_COURSES = 3;

/** Rise per tile of a hillside from which its terrace edges break into banks. */
export const CLIFF_GRADE = 0.007;
/** Extra rise per tile for each further course of bank. */
const COURSE_GRADE = 0.0015;

/** Tiles either side the ground is averaged over: once for where the terrace
 *  edges run (they wander with the ground, but skip its one-tile knolls), twice
 *  for how steep the hill is. */
const HILL_RADIUS = 2;

export interface Terraces {
  /** Terrace level per tile (terrainLevels of the hill shape). */
  readonly level: Int8Array;
  /** Elevation per tile, steep hillsides cut to the flat of their level. */
  readonly elevation: Float64Array;
  /** Height of the bank drawn on this tile of open country: 1..BANK_COURSES,
   *  or 0 where there is none or it would be too short to read as one. */
  readonly courses: Int8Array;
  readonly width: number;
  /** Corner mask of the wall a tile could draw, or 0. */
  readonly walls: Uint8Array;
  /** Courses the hill's steepness gives a bank on this tile. */
  readonly steepness: Int8Array;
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

/** Mean of the values within HILL_RADIUS tiles (a square, cut at the map edge). */
function smooth(values: ArrayLike<number>, width: number, height: number): Float64Array {
  const along = (src: ArrayLike<number>, length: number, step: number, lines: number, lineStep: number) => {
    const out = new Float64Array(src.length);
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < length; i++) {
        const from = Math.max(0, i - HILL_RADIUS);
        const to = Math.min(length - 1, i + HILL_RADIUS);
        let sum = 0;
        for (let k = from; k <= to; k++) sum += src[line * lineStep + k * step];
        out[line * lineStep + i * step] = sum / (to - from + 1);
      }
    }
    return out;
  };
  return along(along(values, width, 1, height, width), height, width, width, 1);
}

/** A value per tile, null outside the map. */
type TileValue = (tx: number, ty: number) => number | null;

/** Which corners of a tile stand on its own terrace level or higher, NW<<3 |
 *  NE<<2 | SW<<1 | SE: a corner is as low as the lowest tile sharing it. */
export function terraceMask(level: TileValue, tx: number, ty: number): number {
  const own = level(tx, ty) ?? 0;
  let mask = 0;
  for (let corner = 0; corner < 4; corner++) {
    const vx = tx + (corner % 2);
    const vy = ty + (corner >> 1);
    let low = Infinity;
    for (let i = 0; i < 4; i++) low = Math.min(low, level(vx - (i % 2), vy - (i >> 1)) ?? Infinity);
    if (low >= own) mask |= 8 >> corner;
  }
  return mask;
}

/** Largest elevation fall from (tx, ty) to a neighbour (diagonals included)
 *  on a lower terrace level: the drop its terrace edge stands for. */
function steepestDrop(level: TileValue, elevation: TileValue, tx: number, ty: number): number {
  const own = level(tx, ty) ?? 0;
  let drop = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((level(tx + dx, ty + dy) ?? own) >= own) continue;
      drop = Math.max(drop, (elevation(tx, ty) ?? 0) - (elevation(tx + dx, ty + dy) ?? 0));
    }
  }
  return drop;
}

/** Corner mask of the cliff on a tile, or 0: no terrace edge, a slope gentler
 *  than CLIFF_DROP, or a one-tile knoll (all corners lower). */
export function cliffMask(level: TileValue, elevation: TileValue, tx: number, ty: number): number {
  const mask = terraceMask(level, tx, ty);
  return mask !== 15 && mask !== 0 && steepestDrop(level, elevation, tx, ty) >= CLIFF_DROP ? mask : 0;
}

/** Fewest tiles in a row that read as a bank. Where a terrace edge runs
 *  straight down the screen, only every other tile side faces the viewer:
 *  single teeth, not a wall. */
const MIN_RUN = 3;

/** Tile sides a bank crosses to the next tile: [high corner, low corner, dx, dy]. */
const BANK_SIDES: ReadonlyArray<readonly [number, number, number, number]> = [
  [8, 2, -1, 0], // top-left side
  [8, 4, 0, -1], // top-right side
  [2, 1, 0, 1], // bottom-left side
  [4, 1, 1, 0], // bottom-right side
];

/** Corner masks with a wall facing the viewer: the banks there is art for
 *  (scripts/cliff-tiles.js). */
const WALL_MASKS: ReadonlySet<number> = new Set([2, 4, 6, 8, 9, 10, 11, 12, 13, 14]);

/** Every tile of a bank shorter than MIN_RUN. */
function shortBanks(mask: Uint8Array, width: number): number[] {
  const height = mask.length / width;
  const seen = new Uint8Array(mask.length);
  const short: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || seen[start]) continue;
    seen[start] = 1;
    const run = [start];
    for (const i of run) {
      const x = i % width;
      const y = (i - x) / width;
      for (const [high, low, dx, dy] of BANK_SIDES) {
        if (!(mask[i] & high) || mask[i] & low) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (mask[next] === 0 || seen[next]) continue;
        seen[next] = 1;
        run.push(next);
      }
    }
    if (run.length < MIN_RUN) short.push(...run);
  }
  return short;
}

/** Course of bank per tile once the town has capped them ("x,y" -> highest
 *  allowed, 0 for none): what is left of a cut bank must still be a run of
 *  MIN_RUN. */
export function bankCoursesUnder(terraces: Terraces, caps: ReadonlyMap<string, number>): Int8Array {
  const { width } = terraces;
  const walls = terraces.walls.slice();
  const courses = terraces.steepness.slice();
  for (const [key, cap] of caps) {
    const [x, y] = key.split(',').map(Number);
    if (x < 0 || y < 0 || x >= width || y * width + x >= walls.length) continue;
    const i = y * width + x;
    courses[i] = Math.min(courses[i], cap);
    if (cap === 0) walls[i] = 0;
  }
  for (const i of shortBanks(walls, width)) walls[i] = 0;
  for (let i = 0; i < courses.length; i++) if (walls[i] === 0) courses[i] = 0;
  return courses;
}

/** Whether (x, y) or a tile beside it is water. */
function onShore(water: ArrayLike<number>, width: number, x: number, y: number): boolean {
  for (let ny = y - 1; ny <= y + 1; ny++) {
    for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
      if (water[ny * width + nx]) return true;
    }
  }
  return false;
}

/** Where a hill rises CLIFF_GRADE or more a tile, its ground is cut to the
 *  flat of its terrace, so the whole LEVEL_STEP falls across the edge tile (a
 *  cliff, higher the steeper the hill); gentler ground keeps rolling. */
export function terraceRelief(
  heightmap: ArrayLike<number>,
  width: number,
  height: number,
  water: ArrayLike<number> = [],
): Terraces {
  const ground = smooth(heightmap, width, height);
  const hills = smooth(ground, width, height);
  const level = terrainLevels(ground, width, height);
  const elevation = new Float64Array(hills.length);
  const steepness = new Int8Array(hills.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const dx = hills[y * width + Math.min(width - 1, x + 1)] - hills[y * width + Math.max(0, x - 1)];
      const dy = hills[Math.min(height - 1, y + 1) * width + x] - hills[Math.max(0, y - 1) * width + x];
      const steep = Math.hypot(dx, dy) / 2 - CLIFF_GRADE;
      elevation[i] = steep >= 0 ? level[i] * LEVEL_STEP : hills[i];
      steepness[i] = Math.min(BANK_COURSES, 1 + Math.max(0, Math.floor(steep / COURSE_GRADE)));
    }
  }
  const at =
    (values: ArrayLike<number>): TileValue =>
    (x, y) =>
      x < 0 || y < 0 || x >= width || y >= height ? null : values[y * width + x];
  const walls = new Uint8Array(hills.length);
  for (let i = 0; i < walls.length; i++) {
    const x = i % width;
    const y = (i - x) / width;
    const mask = cliffMask(at(level), at(elevation), x, y);
    const front = x === width - 1 || y === height - 1;
    if (!front && WALL_MASKS.has(mask) && !onShore(water, width, x, y)) walls[i] = mask;
  }
  const terraces = { width, level, elevation, walls, steepness };
  return { ...terraces, courses: bankCoursesUnder({ ...terraces, courses: steepness }, new Map()) };
}

/** Terraces per world, computed once (worlds are immutable terrain). */
const TERRACES = new WeakMap<World, Terraces>();

export function worldTerraces(world: World): Terraces {
  let terraces = TERRACES.get(world);
  if (!terraces) {
    const elevation = new Float64Array(world.width * world.height);
    const water = new Uint8Array(elevation.length);
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const tile = world.getTile(x, y);
        elevation[y * world.width + x] = tile?.elevation ?? 0;
        water[y * world.width + x] = tile?.terrain === 'water' ? 1 : 0;
      }
    }
    terraces = terraceRelief(elevation, world.width, world.height, water);
    TERRACES.set(world, terraces);
  }
  return terraces;
}

/** Tiles around a building's footprint that are level ground. */
const PLOT_MARGIN = 2;

/** Highest bank (in courses) allowed on each tile ("x,y") around the
 *  buildings and fields: none on a plot, rising a course per tile away from it. Tiles not
 *  listed are free. */
export function levelledPlots(entities: ReadonlyArray<PlaceEntity>): Map<string, number> {
  const caps = new Map<string, number>();
  const reach = PLOT_MARGIN + BANK_COURSES - 1;
  for (const e of entities) {
    if (e.kind !== 'building' && e.kind !== 'field') continue;
    const { w, h } = buildingFootprint(e.buildingType);
    for (let dy = -reach; dy < h + reach; dy++) {
      for (let dx = -reach; dx < w + reach; dx++) {
        const away = Math.max(-dx, dx - w + 1, -dy, dy - h + 1);
        const key = `${e.tx + dx},${e.ty + dy}`;
        caps.set(key, Math.min(caps.get(key) ?? BANK_COURSES, Math.max(0, away - PLOT_MARGIN)));
      }
    }
  }
  return caps;
}
