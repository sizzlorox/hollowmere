/** The town as played: nobody lends seed 42 a trading post or a trader. */
import { expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { fastForward, init, townEvents } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

it('seed 42 orders a post and has a trader barter there within 12 years', () => {
  init(42);
  const barter = () => townEvents().find((e) => e.kind === 'trade' && / barters /.test(e.text));
  // Day by day, and no longer than it takes (year 3 when this was written).
  for (let day = 1; day * TICKS_PER_DAY <= 12 * TICKS_PER_YEAR && !barter(); day++) fastForward(day * TICKS_PER_DAY);
  expect(barter()?.text).toMatch(/^Trader \w+ of \w+ barters at the trading post: Hollowmere gives .+ for .+/);
  expect([barter()!.x, barter()!.y].every(Number.isInteger)).toBe(true);
  expect(ww.settlement!.getBuildingSites().some((b) => b.typeId === 'tradingPost')).toBe(true);
}, 300_000);
