/** Towns with a trading post, for the trader tests. */
import { Building, type BuildingState } from '../../src/sim/building.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../../src/sim/config.js';
import type { Entity } from '../../src/sim/ecs.js';
import { Position } from '../../src/sim/position.js';
import type { Settlement } from '../../src/sim/settlement.js';
import { traderOf } from '../../src/sim/systems/trader.js';

export const MONTH = DAYS_PER_MONTH * TICKS_PER_DAY;

/** Put a trading post up on the nearest open ground east of the camp. */
export function raisePost(town: Settlement, state: BuildingState = 'active'): Entity {
  const { world, moveGrid } = town;
  const camp = town.getCamp();
  const taken = new Set(
    [...world.query(Building, Position)].flatMap(([, b, p]) => b.footprint.map((f) => `${p.x + f.dx},${p.y + f.dy}`)),
  );
  const open = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 3; dy++) {
      for (let dx = -1; dx <= 3; dx++) {
        if (taken.has(`${x + dx},${y + dy}`) || moveGrid?.cost(x + dx, y + dy).walkable === false) return false;
      }
    }
    return true;
  };
  for (let r = 4; r < 25; r++) {
    for (let d = -r; d <= r; d++) {
      if (!open(camp.x + r, camp.y + d)) continue;
      const post = world.createEntity();
      world.addComponent(post, Position, { x: camp.x + r, y: camp.y + d });
      world.addComponent(post, Building, { typeId: 'tradingPost', state });
      return post;
    }
  }
  throw new Error('no open ground for a trading post');
}

/** Pass game minutes with only the traders' system running, so nothing but a
 *  trader can move the town's goods, until `done` (or `ticks` have passed). */
export function passTime(town: Settlement, ticks: number, done: () => boolean = () => false): boolean {
  const traders = traderOf(town);
  for (let t = 0; t < ticks; t++) {
    town.clock.step();
    traders.onTick(town.buildContext());
    if (done()) return true;
  }
  return false;
}

/** Pass time until a trader is on the map. */
export function awaitTrader(town: Settlement): void {
  if (!passTime(town, 48 * MONTH, () => traderOf(town).seen() !== null)) throw new Error('no trader in four years');
}
