import { Settlement } from './src/sim/settlement.js';
import { TICKS_PER_DAY } from './src/sim/config.js';

/** Run `days` of ticks, checking the lifecycle sync invariant once per day. */
function runDays(seed: number, days: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < days * TICKS_PER_DAY; t++) {
    s.tick();
    if (t % TICKS_PER_DAY === TICKS_PER_DAY - 1) {
      const state = s.getState();
      const genealogy = state.genealogy as { dead: boolean }[];
      const living = genealogy.filter((g) => !g.dead).length;
      if (state.population !== living) {
        console.log(
          `FAIL: seed ${seed} day ${Math.floor(t / TICKS_PER_DAY) + 1}: pop ${state.population} != living ${living}`,
        );
        process.exit(1);
      }
      const causes = s.getDeathsByCause();
      if (
        state.deathsThisYear !==
        causes.starvation + causes.cold + causes.other
      ) {
        console.log(
          `FAIL: seed ${seed}: deathsThisYear ${state.deathsThisYear} != cause sum`,
        );
        process.exit(1);
      }
    }
  }
  return s;
}

// One seed, two weeks: population must stay in lockstep with the genealogy
// the lifecycle attributes every birth and death to.
const s = runDays(42, 14);
const state = s.getState();
const genealogy = state.genealogy as { dead: boolean }[];
const living = genealogy.filter((g) => !g.dead).length;
console.log(
  'pop:', state.population, 'living:', living, 'sync:', state.population === living,
  'records:', s.snapshot().records.length,
);
