/**
 * scripts/verify-lifecycle.mts: the full lifecycle check (npm run verify-lifecycle).
 *
 * Proves: for seeds 1 to 5 and 42 over 14 days, population stays in step
 * with the living genealogy and deaths with their causes, every day; all six
 * seeds are deterministic (two runs, identical state); and a child born in
 * seed 42's first 28 days has a mother and no age at death.
 * Gate step "verify-lifecycle" in wololo.config.json; body in ./lifecycle-checks.mts.
 */
import { runLifecycleChecks } from './lifecycle-checks.mts';

const seeds = [1, 2, 3, 4, 5, 42];
runLifecycleChecks({ syncSeeds: seeds, determinismSeeds: seeds, newborn: true });
