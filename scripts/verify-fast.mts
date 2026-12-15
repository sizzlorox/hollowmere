/**
 * scripts/verify-fast.mts: lifecycle wiring across a few seeds (npm run verify-fast).
 *
 * Proves: for seeds 1, 2, 3 and 42 over 14 days, population stays in step
 * with the living genealogy and deaths with their causes, every day; seeds
 * 1 and 42 are deterministic (two runs, identical state); and a child born
 * in seed 42's first 28 days has a mother and no age at death.
 * Gate step "verify-fast" in wololo.config.json; body in ./lifecycle-checks.mts.
 */
import { runLifecycleChecks } from './lifecycle-checks.mts';

runLifecycleChecks({ syncSeeds: [1, 2, 3, 42], determinismSeeds: [1, 42], newborn: true });
