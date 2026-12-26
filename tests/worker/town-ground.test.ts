/** Imports lifecycle.ts alone: the town it builds is the whole town, whatever
 *  else of the worker is loaded. */
import { expect, it } from 'vitest';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { townGround } from '../../src/sim/land.js';
import { init, tick } from '../../src/worker/lifecycle.js';
import { ww } from '../../src/worker/state.js';

it('fells the trees on the ground the town takes', () => {
  init(42);
  for (let t = 0; t < 60 * TICKS_PER_DAY; t++) tick();
  const { trees } = ww.ecology!;
  const stages = trees.treeStages();
  const before = stages.filter((stage) => stage >= 0).length;
  trees.clearGround(townGround(ww.settlement!));
  expect(stages.filter((stage) => stage >= 0).length).toBe(before);
});
