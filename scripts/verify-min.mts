/**
 * scripts/verify-min.mts: the quickest lifecycle smoke check (npm run verify-min).
 *
 * Proves: for seed 42 over 14 days, every day the population equals the
 * living people in the genealogy and deathsThisYear equals the sum of
 * deaths by cause. One seed, about a second: the first gate step to fail
 * when births or deaths stop being mirrored into the genealogy.
 * Gate step "verify-min" in wololo.config.json; body in ./lifecycle-checks.mts.
 */
import { runLifecycleChecks } from './lifecycle-checks.mts';

runLifecycleChecks({ syncSeeds: [42], determinismSeeds: [], newborn: false });
