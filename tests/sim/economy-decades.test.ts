import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';

// The 60-year economy soak from tests/sim/fuzz-economy.test.ts, moved here unchanged.
// It looks for slow drift (NaN, negative or unbounded stocks) over six decades, ~12 min
// at full fidelity, far past what `npm run test` can spend, so this file is opt-in:
//
//   npx vitest run --mode decades tests/sim/economy-decades.test.ts
//
// fuzz-economy.test.ts keeps the same checks over one year on every run. Whether this
// belongs in the merge gate is a human call (docs/devlog/04-test-budget.md).
const DECADES = process.env.MODE === 'decades';
const LONG = 30 * 60_000;

describe.runIf(DECADES)('economy: 60-year settlement run stays bounded', () => {
  it(
    'runs 60 years with no crashes, NaN, or unbounded stocks',
    () => {
      const settlement = new Settlement(42);
      const years = 60;
      for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
        // Settlement.tick must not throw, and the economy must stay sane.
        settlement.tick();
      }
      // The simulation must still be in a sane state.
      expect(Number.isFinite(settlement.getPopulation())).toBe(true);
      expect(settlement.getPopulation()).toBeGreaterThanOrEqual(0);
      expect(settlement.getFood()).toBeGreaterThanOrEqual(0);
      const board = settlement.getBoardKnowledge();
      for (const [, qty] of board.stocks) {
        expect(Number.isFinite(qty)).toBe(true);
        expect(qty).toBeGreaterThanOrEqual(0);
      }
    },
    LONG,
  );
});
