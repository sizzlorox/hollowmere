/**
 * Seeds the balance tests pin, chosen by measurement (docs/devlog/04-test-budget.md).
 * The sim is deterministic, so a seed's history is fixed until the sim itself changes;
 * the tests assert the property these seeds were chosen for, so a sim change that
 * moves it fails loudly instead of silently testing nothing.
 */

/**
 * Loses a villager in year one, so a tally wiped at the year boundary shows.
 * Re-measured when the settlers' mixed herd (M5, docs/devlog/22-acceptance-m4-m6.md)
 * changed the sim: seeds 0-17 over two years, only 1 (1,2), 8 (1,1) and 14 (1,2) lose
 * anyone in year one; seed 7 went to 0,0. Seed 8 is the lowest not already in FIVE_SEEDS.
 * Re-measured after the M4 life-expectancy merge (57cb947, fewer early deaths) moved
 * seed 8 to 0,0: seeds 0-17 over two years, only 5 (1,0) and 17 (1,1) lose anyone in
 * year one. Seed 5 is the lowest not already in FIVE_SEEDS.
 */
export const DEATH_IN_FIRST_YEAR_SEED = 5;
