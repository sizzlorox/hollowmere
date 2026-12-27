/**
 * `npm run balance` judges the towns the player gets. Seed 5's balance town
 * once left the game's on day 96, over a tree felled a day late, and by year 25
 * had 17 people where the game had 102.
 */
import { expect, it } from 'vitest';
import { foundTownOnLand } from '../../src/sim/balance-land.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { init, tick } from '../../src/worker/lifecycle.js';
import { ww } from '../../src/worker/state.js';

const SEED = 5;
const DAYS = 110;

it('a balance town is the town the game plays, day for day', () => {
  const town = foundTownOnLand(SEED, generateWorld(SEED));
  init(SEED);
  for (let day = 1; day <= DAYS; day++) {
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      town.tick();
      town.meet();
      tick();
    }
    expect(town.settlement.getState(), `day ${day}`).toEqual(ww.settlement!.getState());
  }
}, 120_000);
