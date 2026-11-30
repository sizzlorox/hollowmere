/**
 * Seeds the balance tests pin, chosen by measurement (docs/devlog/04-test-budget.md).
 * The sim is deterministic, so a seed's history is fixed until the sim itself changes;
 * the tests assert the property these seeds were chosen for, so a sim change that
 * moves it fails loudly instead of silently testing nothing.
 */

/** Loses a villager (fire) in year one and none in year two. */
export const DEATH_IN_FIRST_YEAR_SEED = 1;
