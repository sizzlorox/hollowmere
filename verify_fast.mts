import { Settlement } from './src/sim/settlement.js';
import { TICKS_PER_YEAR } from './src/sim/config.js';

function runYears(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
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

// Sync across seeds (2 years each) - the critical wiring check
for (const seed of [1, 2, 3, 4, 5, 42]) {
  const s = runYears(seed, 2);
  const state = s.getState();
  const genealogy = state.genealogy as { dead: boolean }[];
  const living = genealogy.filter((g) => !g.dead).length;
  check(state.population === living, `seed ${seed}: pop ${state.population} != living ${living}`);
}

// Determinism
for (const seed of [1, 42]) {
  const a = JSON.stringify(runYears(seed, 2).snapshot().records);
  const b = JSON.stringify(runYears(seed, 2).snapshot().records);
  check(a === b, `seed ${seed} not deterministic`);
}

// Deaths-by-cause sums
for (const seed of [1, 42]) {
  for (const r of runYears(seed, 2).snapshot().records) {
    check(r.deathsByCause.starvation + r.deathsByCause.cold + r.deathsByCause.other === r.deaths, `seed ${seed}: cause sum`);
  }
}

// Newborn mirrored into genealogy with parents (42 seed, 4 years)
const s42 = runYears(42, 4);
const genealogy = s42.getState().genealogy as { bornTick: number; mother: number | null; ageAtDeath: number | null }[];
const children = genealogy.filter((g) => g.bornTick !== 0);
if (children.length > 0) {
  check(children[0].mother !== null, 'child missing mother');
  check(children[0].ageAtDeath === null, 'child has ageAtDeath');
} else {
  console.log('NOTE: no children born in 4 years for seed 42 (may be plausible - slow courtship)');
}

if (failures === 0) {
  console.log('ALL CHECKS PASSED');
} else {
  console.log(`${failures} CHECK(S) FAILED`);
  process.exit(1);
}
