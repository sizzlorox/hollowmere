/** Villagers walk, one tile a minute, to where their plan takes them (movement.ts).
 *  A town without a map has nowhere to walk. */
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';

registerTownSystem({
  name: 'movement',
  order: TICK_ORDER.movement,
  create: (town) => {
    const { movement } = town;
    return movement && { name: 'movement', onTick: () => movement.tick(town.world) };
  },
});
