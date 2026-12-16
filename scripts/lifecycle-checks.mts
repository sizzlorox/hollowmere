/**
 * scripts/lifecycle-checks.mts: the shared body of the verify-*.mts gate checks.
 *
 * Each scripts/verify-*.mts picks seeds and calls runLifecycleChecks. The
 * checks run the real Settlement headlessly (no renderer, no worker) and
 * exit 1 on the first broken invariant, so `wololo verify` and `npm run verify`
 * fail loudly when births, deaths and the genealogy drift apart.
 */
import { Settlement } from '../src/sim/settlement.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';

type GenealogyRow = { dead: boolean; bornTick: number; mother: number | null; ageAtDeath: number | null };

function genealogy(s: Settlement): GenealogyRow[] {
  return s.getState().genealogy as GenealogyRow[];
}

function livingCount(s: Settlement): number {
  return genealogy(s).filter((g) => !g.dead).length;
}

/** Sum every death-cause bucket (the full DeathCause schema, not just starvation/cold/other). */
function causeSum(s: Settlement): number {
  return Object.values(s.getDeathsByCause()).reduce((a, b) => a + b, 0);
}

/**
 * Run `days` of ticks. Once per day, population must equal the living
 * genealogy and deathsThisYear must equal the sum of death causes; on a
 * mismatch it prints FAIL and exits 1 at once.
 */
export function runDays(seed: number, days: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < days * TICKS_PER_DAY; t++) {
    s.tick();
    if (t % TICKS_PER_DAY !== TICKS_PER_DAY - 1) continue;
    const day = Math.floor(t / TICKS_PER_DAY) + 1;
    const state = s.getState();
    const living = livingCount(s);
    if (state.population !== living) {
      console.log(`FAIL: seed ${seed} day ${day}: pop ${state.population} != living ${living}`);
      process.exit(1);
    }
    if (state.deathsThisYear !== causeSum(s)) {
      console.log(`FAIL: seed ${seed} day ${day}: deathsThisYear ${state.deathsThisYear} != cause sum ${causeSum(s)}`);
      process.exit(1);
    }
  }
  return s;
}

export interface LifecycleCheckOptions {
  /** Seeds run for 14 days with the daily sync and cause-sum invariants. */
  syncSeeds: number[];
  /** Seeds run twice for 14 days; the two final states must be identical. */
  determinismSeeds: number[];
  /** Run seed 42 for 28 days and check a newborn has a mother and no death age. */
  newborn: boolean;
}

/** Run the chosen checks, print a summary and exit 1 if any failed. */
export function runLifecycleChecks(opts: LifecycleCheckOptions): void {
  let failures = 0;
  const check = (cond: boolean, msg: string): void => {
    if (!cond) {
      failures += 1;
      console.log('FAIL:', msg);
    }
  };

  for (const seed of opts.syncSeeds) {
    const s = runDays(seed, 14);
    const pop = s.getState().population;
    const living = livingCount(s);
    console.log(`seed ${seed}: pop ${pop} living ${living} records ${s.snapshot().records.length}`);
    check(pop === living, `seed ${seed}: pop ${pop} != living ${living}`);
  }

  for (const seed of opts.determinismSeeds) {
    const a = JSON.stringify(runDays(seed, 14).getState());
    const b = JSON.stringify(runDays(seed, 14).getState());
    check(a === b, `seed ${seed} not deterministic`);
  }

  if (opts.newborn) {
    const children = genealogy(runDays(42, 28)).filter((g) => g.bornTick !== 0);
    if (children.length > 0) {
      check(children[0].mother !== null, 'child missing mother');
      check(children[0].ageAtDeath === null, 'child has ageAtDeath');
    } else {
      console.log('NOTE: no children born in 4 weeks for seed 42 (housing-capped conception, plausible)');
    }
  }

  if (failures > 0) {
    console.log(`${failures} CHECK(S) FAILED`);
    process.exit(1);
  }
  console.log('ALL CHECKS PASSED');
}
