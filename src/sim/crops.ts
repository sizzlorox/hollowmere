/**
 * What the fields grow (data/tuning.ts `agriculture`). Grain is the staple: it
 * feeds the mill and the herd. A table crop (vegetables) goes onto the plates
 * as it is, for its share of every meal, on a few fields that change each year.
 */
import simData from '../../data/tuning.js';
import type { SimAgriculture } from '../../data/sim.d.js';
import { DAYS_PER_MONTH, MONTHS_PER_YEAR } from './config.js';

const agriculture = simData.agriculture as unknown as SimAgriculture;

/** What a field grows unless it is a table crop's turn. */
const STAPLE_CROP = 'grain';
/** Every crop a field can grow, by its id among the goods. */
export const CROPS: readonly string[] = Object.keys(agriculture.growingDegreeDaysToMature);
/** Each table crop, and the share of a meal it makes up. */
export const TABLE_CROPS: ReadonlyArray<readonly [crop: string, mealShare: number]> = Object.entries(
  agriculture.tableCrops,
);

/** Kilograms of table crop `crop` that `population` eats in a year, times the
 *  council's field margin for rot and bad harvests; undefined for the staple. */
export function tableCropWantedKg(crop: string, population: number): number | undefined {
  const mealShare = agriculture.tableCrops[crop];
  if (mealShare === undefined) return undefined;
  const mealsKg = population * simData.settlement.foodPerPersonPerDay * DAYS_PER_MONTH * MONTHS_PER_YEAR;
  return mealsKg * mealShare * simData.council.foodFieldMargin;
}

/** A field as the council plans it: its crop, or until the sowing the one it
 *  bore last (null: fallow), and whether that is in the ground. */
export interface FieldTurn {
  readonly crop: string | null;
  readonly sown: boolean;
}

/**
 * What each of `fields` is to grow this year for `population` people. The turn
 * of each table crop moves on to the fields after the ones that bore it last,
 * round and round, so none bears it two years running; the staple grows on the
 * rest. A town that is `hungry` sows only the staple, which keeps for years.
 * Fallow and sown fields stay as they are.
 */
export function planSowing(fields: readonly FieldTurn[], population: number, hungry = false): (string | null)[] {
  const plan = fields.map(({ crop, sown }) => (crop === null || sown ? crop : STAPLE_CROP));
  if (hungry) return plan;
  const under = (crop: string): number => plan.filter((planned) => planned === crop).length;
  const farmed = plan.filter((crop) => crop !== null).length;
  const mostUnderTableCrops = farmed < 2 ? 0 : Math.max(1, Math.floor(farmed * agriculture.tableFieldShare));
  let free = mostUnderTableCrops - TABLE_CROPS.reduce((sum, [crop]) => sum + under(crop), 0);
  for (const [crop] of TABLE_CROPS) {
    const wanted = Math.ceil(tableCropWantedKg(crop, population)! / agriculture.fieldYieldKg);
    let turns = Math.min(free, wanted - under(crop));
    const bore = (i: number): boolean => fields[i % fields.length].crop === crop;
    const lastTurn = fields.findIndex((_, i) => bore(i) && !bore(i + 1));
    for (let step = 1; step <= fields.length && turns > 0; step++) {
      const i = (lastTurn + step) % fields.length;
      if (fields[i].sown || plan[i] !== STAPLE_CROP || bore(i)) continue;
      plan[i] = crop;
      turns--;
      free--;
    }
  }
  return plan;
}
