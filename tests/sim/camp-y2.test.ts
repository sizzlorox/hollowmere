import { describe, it, expect } from 'vitest';
import { DAYS_PER_MONTH, TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';

// Slow (~3 min: 16 game months through the worker), so it runs in the full
// `test` suite, not test-fast. The many-seed evidence (fewer than 20% in
// tents by Y2 in at least 80% of seeds) is docs/devlog/camp-to-houses.md.
describe('seed 42 at Y2 M5: the town lives in houses, not tents', () => {
  it('has fewer than 20% of the living in tents and draws only tents still lived in', () => {
    init(42);
    const until = TICKS_PER_YEAR + 4 * DAYS_PER_MONTH * TICKS_PER_DAY;
    for (let t = 0; t < until; t++) tick();
    const housing = ww.settlement!.getHousing();
    expect(housing.living).toBeGreaterThan(8);
    expect(housing.inHouses).toBeGreaterThan(housing.living / 2);
    expect(housing.inTents / housing.living).toBeLessThan(0.2);
    expect(renderState().camp!.tents).toHaveLength(housing.tentsLivedIn);
  }, 400_000);
});
