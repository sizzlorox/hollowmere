/** The land a river covers when it floods (BRIEF: "floods along the river"). */
import { tileKey } from './position.js';
import { remember } from './remember.js';
import type { World } from './worldgen.js';

/** How far from its bed a river in flood spreads, in tiles. */
const FLOOD_REACH = 6;
/** How far above its bed it rises, in elevation (0..1): banks higher than that stay dry. */
const FLOOD_RISE = 0.03;

/** The tiles, as tileKeys, under water when the rivers of `map` flood: their
 *  beds and the low ground along them. A lake keeps to its shore. */
export const floodplain = remember((map: World): ReadonlySet<number> => {
  const wet = new Set<number>();
  for (const bed of map.tiles) {
    if (!bed.river) continue;
    for (let dy = -FLOOD_REACH; dy <= FLOOD_REACH; dy++) {
      for (let dx = -FLOOD_REACH; dx <= FLOOD_REACH; dx++) {
        if (Math.hypot(dx, dy) > FLOOD_REACH) continue;
        const bank = map.getTile(bed.x + dx, bed.y + dy);
        if (bank && !bank.lake && bank.elevation <= bed.elevation + FLOOD_RISE) wet.add(tileKey(bank.x, bank.y));
      }
    }
  }
  return wet;
});
