/**
 * Whether the town takes in a migrant group, with the reasons logged in the
 * chronicle (BRIEF: the council accepts or refuses migrants, every decision
 * explained). Pure: the settlement's trade-and-migration system feeds it the
 * town's state once every other month and admits the group on `accept`.
 *
 * A group needs room (free beds for all of it), a food stock that feeds the
 * whole town, newcomers included, for `foodReserveDays`, and the year's intake
 * cap not reached. The stock test makes immigration follow prosperity: a town
 * short of food, or in a famine, stops taking people in. A world founded with
 * no settlers has no town to join and stays wild (BRIEF M1); a town that died
 * out can be resettled.
 */

export interface MigrantIntakeTuning {
  readonly groupSize: number;
  readonly groupsPerYear: number;
  readonly foodReserveDays: number;
}

export interface MigrantIntakeTown {
  /** Someone has lived here: false only in a world founded with no settlers. */
  readonly everSettled: boolean;
  readonly population: number;
  readonly housingCapacity: number;
  readonly food: number;
  readonly foodPerPersonPerDay: number;
  /** Groups already admitted this calendar year. */
  readonly admittedThisYear: number;
}

export interface MigrantIntakeVerdict {
  readonly accept: boolean;
  readonly reasons: string[];
}

export function migrantIntake(town: MigrantIntakeTown, tuning: MigrantIntakeTuning): MigrantIntakeVerdict {
  const { groupSize, groupsPerYear, foodReserveDays } = tuning;
  if (!town.everSettled) return { accept: false, reasons: ['no one has settled here yet'] };
  if (town.admittedThisYear >= groupsPerYear) {
    return { accept: false, reasons: [`annual migrant intake cap of ${groupsPerYear} group(s) reached`] };
  }
  const freeHousing = town.housingCapacity - town.population;
  if (freeHousing < groupSize) {
    return { accept: false, reasons: [`only ${Math.max(0, freeHousing)} free home(s) for ${groupSize} newcomer(s)`] };
  }
  const reasons = [`${freeHousing} free home(s) for ${groupSize} newcomer(s)`];
  const mouths = town.population + groupSize;
  const reserve = mouths * town.foodPerPersonPerDay * foodReserveDays;
  if (town.food < reserve) {
    reasons.push(
      `food stock ${Math.floor(town.food)} kg below the ${Math.floor(reserve)} kg that feeds ${mouths} people ${foodReserveDays} days`,
    );
    return { accept: false, reasons };
  }
  reasons.push(`food stock ${Math.floor(town.food)} kg feeds ${mouths} people ${foodReserveDays} days`);
  return { accept: true, reasons };
}
