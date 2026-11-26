import { Settlement } from './src/sim/settlement.js';
import { TICKS_PER_YEAR } from './src/sim/config.js';

function runYears(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

function livingCount(state: { genealogy: unknown }): number {
  const genealogy = state.genealogy as { dead: boolean }[];
  return genealogy.filter((g) => !g.dead).length;
}

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) {
    failures += 1;
    console.log('FAIL:', msg);
  }
}

// 1. population sync across seeds/years
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const s = runYears(seed, 3);
  const state = s.getState();
  check(state.population === livingCount(state), `seed ${seed}: pop ${state.population} != living ${livingCount(state)}`);
}

// 2. deaths-by-cause sums
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const s = runYears(seed, 3);
  for (const r of s.snapshot().records) {
    check(r.births >= 0 && r.deaths >= 0 && r.population >= 0, 'negative record field');
    check(r.deathsByCause.starvation + r.deathsByCause.cold + r.deathsByCause.other === r.deaths, 'deaths by cause sum');
  }
}

// 3. determinism
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const a = JSON.stringify(runYears(seed, 3).snapshot().records);
  const b = JSON.stringify(runYears(seed, 3).snapshot().records);
  check(a === b, `seed ${seed} not deterministic`);
}

// 4. newborn mirrored into genealogy with parents
const s42 = runYears(42, 4);
const genealogy = s42.getState().genealogy as { bornTick: number; mother: number | null; ageAtDeath: number | null }[];
const children = genealogy.filter((g) => g.bornTick !== 0);
if (children.length > 0) {
  check(children[0].mother !== null, 'child missing mother');
  check(children[0].ageAtDeath === null, 'child has ageAtDeath');
}

if (failures === 0) {
  console.log('ALL CHECKS PASSED');
} else {
  console.log(`${failures} CHECK(S) FAILED`);
  process.exit(1);
}
