import { Settlement } from './src/sim/settlement.js';
import { TICKS_PER_DAY } from './src/sim/config.js';

function causeSum(s: Settlement): number {
  const c = s.getDeathsByCause();
  // Sum every death-cause bucket, not just {starvation, cold, other}. The
  // settlement now attributes deaths to the full DeathCause schema
  // (oldAge, fire, disease, wolf, accident, ...), so the 3-cause sum is no
  // longer equal to deathsThisYear once any other cause kills a villager.
  return Object.values(c).reduce((a, b) => a + b, 0);
}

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
      if (state.deathsThisYear !== causeSum(s)) {
        console.log(
          `FAIL: seed ${seed}: deathsThisYear ${state.deathsThisYear} != cause sum`,
        );
        process.exit(1);
      }
    }
  }
  return s;
}

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) {
    failures += 1;
    console.log('FAIL:', msg);
  }
}

// 1. population sync across seeds (2 weeks each)
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const s = runDays(seed, 14);
  const state = s.getState();
  const genealogy = state.genealogy as { dead: boolean }[];
  const living = genealogy.filter((g) => !g.dead).length;
  check(state.population === living, `seed ${seed}: pop ${state.population} != living ${living}`);
}

// 2. determinism: same seed + ticks => identical snapshot
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const a = JSON.stringify(runDays(seed, 14).getState());
  const b = JSON.stringify(runDays(seed, 14).getState());
  check(a === b, `seed ${seed} not deterministic`);
}

// 3. newborn mirrored into genealogy with parents (42 seed, 4 weeks)
const s42 = runDays(42, 28);
const genealogy = s42.getState().genealogy as { bornTick: number; mother: number | null; ageAtDeath: number | null }[];
const children = genealogy.filter((g) => g.bornTick !== 0);
if (children.length > 0) {
  check(children[0].mother !== null, 'child missing mother');
  check(children[0].ageAtDeath === null, 'child has ageAtDeath');
} else {
  console.log('NOTE: no children born in 4 weeks for seed 42 (housing-capped conception, plausible)');
}

if (failures === 0) {
  console.log('ALL CHECKS PASSED');
} else {
  console.log(`${failures} CHECK(S) FAILED`);
  process.exit(1);
}
