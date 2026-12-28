/**
 * Banks: the walls of terrace edges (terraces.ts) as whole runs. Only a long
 * unbroken wall is drawn, and it runs out into the ground at both ends.
 *
 * Pure: no PixiJS, no DOM.
 */
import { BANK_COURSES, type Terraces } from './terraces.js';

/** Fewest tiles in a row that read as a bank. Where a terrace edge runs down
 *  the screen, only short stretches of it face the viewer: slabs lying apart
 *  on the grass, not a hillside. */
export const MIN_RUN = 6;

/** Height of the bank on a tile, in courses where it enters on the left and
 *  where it leaves on the right. */
export type BankHeights = readonly [left: number, right: number];

export const NO_BANK: BankHeights = [0, 0];

/** The neighbour a wall goes on into from the left (or right) half of a tile
 *  with corner mask `mask` (NW<<3 | NE<<2 | SW<<1 | SE, set bit = high), as an
 *  offset; null where that half has no wall facing the viewer. */
function wallOnward(mask: number, left: boolean): readonly [number, number] | null {
  const behind = mask & 8;
  const beside = mask & (left ? 2 : 4);
  const before = mask & 1;
  if (behind && !beside) return left ? [-1, 0] : [0, -1];
  if (beside && !before) return left ? [0, 1] : [1, 0];
  return null;
}

/** Every unbroken wall, as its tiles from the left end to the right end. */
function wallRuns(walls: Uint8Array, width: number): number[][] {
  const height = walls.length / width;
  const next = (i: number, left: boolean): number | null => {
    const step = wallOnward(walls[i], left);
    if (!step) return null;
    const x = (i % width) + step[0];
    const y = Math.floor(i / width) + step[1];
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const back = wallOnward(walls[y * width + x], !left);
    return back && back[0] === -step[0] && back[1] === -step[1] ? y * width + x : null;
  };
  const runs: number[][] = [];
  for (let start = 0; start < walls.length; start++) {
    if (walls[start] === 0 || next(start, true) !== null) continue;
    const run: number[] = [];
    for (let i: number | null = start; i !== null; i = next(i, false)) run.push(i);
    runs.push(run);
  }
  return runs;
}

/** Heights where the tiles of a run meet: 0 at both ends, and a course a tile
 *  up to what every tile allows. */
function runHeights(allowed: readonly number[]): number[] {
  const joints = [0];
  for (let k = 1; k < allowed.length; k++) {
    joints.push(Math.min(joints[k - 1] + 1, allowed[k - 1], allowed[k]));
  }
  joints.push(0);
  for (let k = allowed.length - 1; k > 0; k--) joints[k] = Math.min(joints[k], joints[k + 1] + 1);
  return joints;
}

/** Tiles in front of a bank that lie in its shade. */
const SHADE_REACH = 4;

/** How deep the low ground at (tx, ty) lies in the shade of the banks behind
 *  it: 1 at the foot of the highest bank, fading to 0 SHADE_REACH tiles out
 *  and toward the ends of the bank. A tile of a bank is shaded only by another
 *  bank: its own runs on along x or y, never through a tile behind on both. */
export function bankShade(bank: (tx: number, ty: number) => BankHeights, tx: number, ty: number): number {
  const nearest = bank(tx, ty) === NO_BANK ? 0 : 1;
  let shade = 0;
  for (let dy = nearest; dy <= SHADE_REACH; dy++) {
    for (let dx = nearest; dx <= SHADE_REACH; dx++) {
      const [left, right] = bank(tx - dx, ty - dy);
      if (left + right === 0) continue;
      const away = Math.max(dx, dy);
      shade = Math.max(shade, ((left + right) / (2 * BANK_COURSES)) * (1 - (away - 1) / SHADE_REACH));
    }
  }
  return shade;
}

/** The banks to draw, by tile (ty * width + tx), once the town has capped them
 *  ("x,y" -> most courses allowed, 0 for none). */
export function banksUnder(
  { width, walls, steepness }: Pick<Terraces, 'width' | 'walls' | 'steepness'>,
  caps: ReadonlyMap<string, number> = new Map(),
): Map<number, BankHeights> {
  const open = walls.slice();
  const allowed = steepness.slice();
  for (const [key, cap] of caps) {
    const [x, y] = key.split(',').map(Number);
    if (x < 0 || y < 0 || x >= width || y * width + x >= open.length) continue;
    const i = y * width + x;
    allowed[i] = Math.min(allowed[i], cap);
    if (cap === 0) open[i] = 0;
  }
  const banks = new Map<number, BankHeights>();
  for (const run of wallRuns(open, width)) {
    if (run.length < MIN_RUN) continue;
    const joints = runHeights(run.map((i) => allowed[i]));
    run.forEach((i, k) => banks.set(i, [joints[k], joints[k + 1]]));
  }
  return banks;
}
