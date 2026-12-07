/**
 * Seeds the balance tests pin, chosen by measurement (docs/devlog/04-test-budget.md).
 * The sim is deterministic, so a seed's history is fixed until the sim itself changes;
 * the tests assert the property these seeds were chosen for, so a sim change that
 * moves it fails loudly instead of silently testing nothing.
 */

/**
 * Loses a villager in year one and none in year two. Re-measured after the M0-M3
 * merge changed the sim: seed 1 went to 1,2 deaths; seed 7 is the lowest with 1,0.
 */
export const DEATH_IN_FIRST_YEAR_SEED = 7;
